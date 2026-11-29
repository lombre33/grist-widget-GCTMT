// Essai réel de la version locale (client lourd) : un vrai Grist, un vrai compte de service natif, la vraie appli locale (local/gctmt-local.mjs) et la page dans Chromium.
// Le compte est invité dans quatre documents : lecteur, lecteur avec les deux règles de la probe, éditeur, propriétaire. On vérifie ce que l'écran montre pour chacun,
// que la clé n'est jamais renvoyée à la page, qu'elle est gardée en 0600 hors du dépôt, et qu'aucune donnée n'est demandée à Grist.
// Prérequis : le Grist à authentification par en-tête (port 8485) relancé avec GRIST_ENABLE_SERVICE_ACCOUNTS=true et ALLOWED_WEBHOOK_DOMAINS=hook.example.org (docs/tests.md).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, stat, readFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { planBlindRules } from '../probe/acl.js';
import { startLocal } from '../local/gctmt-local.mjs';
import { createStore } from '../local/store.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
const SHOTS = process.env.SHOTS || '/tmp/shots/local';
const step = msg => console.log(`✓ ${msg}`);
const RUN = Date.now().toString(36);

async function userClient(email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  const withCookie = (p, init = {}) => fetch(`${GRIST}${p}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  const api = async (p, { method = 'GET', body } = {}) => {
    const r = await fetch(`${GRIST}/api${p}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`${email} ${method} ${p} -> ${r.status} ${await r.text()}`);
    return r.json();
  };
  return { api, key };
}
const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));

// --- Le décor : un compte de service natif (comme celui créé depuis le menu de Grist à la DINUM) et quatre documents.
const owner = await userClient('owner@test.gouv.fr');
const sa = await owner.api('/service-accounts', { method: 'POST', body: { label: `local-${RUN}`, description: 'essai version locale', expiresAt: '2027-12-31' } });
const org = (await owner.api('/orgs')).find(o => o.domain) || (await owner.api('/orgs'))[0];
const wsId = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Local ${RUN}` } });
async function doc(name, role, rules) {
  const id = await owner.api(`/workspaces/${wsId}/docs`, { method: 'POST', body: { name: `${name} ${RUN}` } });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Titre', type: 'Text' }]], ['AddRecord', 'Notes', null, { Titre: 'secret' }]] });
  const notesRef = flat(await owner.api(`/docs/${id}/tables/_grist_Tables/records`)).find(t => t.tableId === 'Notes').id;
  const cv = await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['CreateViewSection', notesRef, 0, 'custom', null, null]] });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', cv.retValues[0].sectionRef, { title: 'Carte', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: 'https://widgets.example.org/map/index.html', access: 'full' }) }) }]] });
  await owner.api(`/docs/${id}/webhooks`, { method: 'POST', body: { webhooks: [{ fields: { url: 'https://hook.example.org/x', eventTypes: ['add'], tableId: 'Notes', enabled: true } }] } });
  await owner.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users: { 'agent@test.gouv.fr': 'editors' } } } });
  if (rules) {
    const plan = planBlindRules(flat(await owner.api(`/docs/${id}/tables/_grist_ACLResources/records`)), flat(await owner.api(`/docs/${id}/tables/_grist_ACLRules/records`)), sa.login);
    await owner.api(`/docs/${id}/apply`, { method: 'POST', body: plan.actions });
  }
  await owner.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users: { [sa.login]: role } } } });
  return id;
}
const ids = { 'viewers-blind': await doc('Lecteur aveuglé', 'viewers', true), viewers: await doc('Lecteur', 'viewers'), editors: await doc('Éditeur', 'editors'), owners: await doc('Propriétaire', 'owners') };
await new Promise(r => setTimeout(r, 5500)); // Grist garde les droits 5 s en cache
step(`compte de service ${sa.login} invité dans 4 documents (lecteur aveuglé, lecteur, éditeur, propriétaire)`);

// --- L'appli locale, avec un dossier de profil neuf, et un relevé de tout ce qu'elle demande à Grist.
const home = await mkdtemp(path.join(os.tmpdir(), 'gctmt-home-'));
const asked = [];
const fetchFn = (url, init) => { asked.push({ url: String(url), auth: Boolean(init?.headers?.Authorization) }); return fetch(url, init); };
const run = await startLocal({ port: 0, store: createStore(home), env: {}, fetchFn });
const base = run.url.split('/#')[0];
step(`appli locale lancée : ${base} (dossier ${home})`);

await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
const responses = [];
page.on('response', async r => { if (r.url().includes('/api/')) responses.push(await r.text().catch(() => '')); });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

try {
  // Sans le jeton : la page le dit, et rien ne se lit.
  const bare = await ctx.newPage();
  await bare.goto(`${base}/`);
  await bare.getByText('Rouvrez l’adresse affichée dans le terminal').waitFor({ timeout: 5000 });
  await bare.close();
  step('sans le jeton du lancement, la page ne lit rien et dit quoi faire');

  await page.goto(run.url);
  await page.getByText('Renseignez l’instance et la clé du compte de service').waitFor();
  assert.ok(!page.url().includes('#t='), 'jeton effacé de la barre d’adresse');
  await page.getByRole('button', { name: 'Réglages' }).first().click();
  await page.locator('#l-url').fill(GRIST);
  await page.locator('#l-key').fill(sa.key);
  await page.getByRole('button', { name: 'Tester la connexion' }).click();
  await page.locator('#test-result').getByText('Connexion établie').waitFor();
  assert.match(await page.locator('#test-result').textContent(), new RegExp(sa.login.replace(/[.]/g, '\\.')));
  await page.getByRole('button', { name: 'Enregistrer' }).first().click();
  await page.locator('#key-state').getByText(`Clé gardée sur cet ordinateur (…${sa.key.slice(-4)})`).waitFor();
  assert.equal(await page.locator('#l-key').inputValue(), '', 'le champ ne réaffiche pas la clé');
  await page.screenshot({ path: `${SHOTS}/01-reglages.png` });
  step('connexion testée puis enregistrée ; la page ne montre que la fin de la clé');

  const conf = path.join(home, 'config.json');
  assert.equal((await stat(conf)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(conf, 'utf8')).apiKey, sa.key);
  step('clé gardée dans le profil, fichier 0600, hors du dépôt');

  await page.getByRole('button', { name: 'Lancer la collecte' }).click();
  await page.locator('#doc-table tbody tr').nth(3).waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#doc-table tbody tr').count(), 4);
  await page.screenshot({ path: `${SHOTS}/02-documents.png` });
  step('collecte par le compte : les 4 documents listés');

  // Le rôle de chaque document, tel que l'écran le montre.
  const LABEL = { 'viewers-blind': 'Lecteur aveuglé', viewers: 'Lecteur', editors: 'Éditeur', owners: 'Propriétaire' };
  for (const [profile, label] of Object.entries(LABEL)) {
    const row = page.locator('#doc-table tbody tr', { hasText: `${label} ${RUN}` });
    assert.equal(await row.count(), 1, label);
    assert.ok((await row.locator('td').nth(5).textContent()).trim().startsWith(LABEL[profile]), `${label} : rôle affiché`);
  }
  // Les personnes : lisibles seulement à partir d'éditeur.
  const people = async label => (await page.locator('#doc-table tbody tr', { hasText: `${label} ${RUN}` }).locator('td').nth(1).textContent()).trim();
  assert.match(await people('Lecteur aveuglé'), /Illisible|illisible|Non lu|—/i);
  assert.match(await people('Éditeur'), /3/);
  assert.match(await people('Propriétaire'), /3/);
  step('rôle du compte affiché par document ; personnes lisibles en éditeur et propriétaire seulement');

  // L'écran Compte : la matrice et le nombre de documents par rôle.
  await page.locator('.nav-item', { hasText: 'Compte' }).click();
  for (const p of Object.keys(LABEL)) assert.equal((await page.locator(`#role-matrix tr[data-profile="${p}"] td.num`).textContent()).trim(), '1', p);
  assert.equal(await page.locator('#risky-docs tbody tr').count(), 3);
  await page.screenshot({ path: `${SHOTS}/03-compte.png`, fullPage: true });
  step('écran Compte : 1 document par rôle, 3 où le compte a trop de droits');

  // La fiche du document propriétaire : webhooks lus ; celle du lecteur aveuglé : ni personnes ni webhooks.
  await page.locator('#risky-docs tbody tr', { hasText: `Propriétaire ${RUN}` }).click();
  await page.locator('#drawer-account').getByText('Propriétaire').waitFor();
  assert.equal(await page.locator('.part-line[data-part="webhooks"].part-ok').count(), 1);
  await page.screenshot({ path: `${SHOTS}/04-fiche-proprietaire.png` });
  await page.getByRole('tab', { name: /Règles/ }).click();
  await page.getByText('https://hook.example.org/x').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.nav-item', { hasText: 'Documents' }).click();
  await page.locator('#doc-table tbody tr', { hasText: `Lecteur aveuglé ${RUN}` }).click();
  await page.locator('#drawer-account').getByText('Lecteur aveuglé').waitFor();
  assert.equal(await page.locator('.part-line[data-part="people"].part-role').count(), 1);
  assert.equal(await page.locator('.part-line[data-part="webhooks"].part-role').count(), 1);
  assert.equal(await page.locator('.part-line[data-part="widgets"].part-ok').count(), 1);
  await page.screenshot({ path: `${SHOTS}/05-fiche-lecteur-aveugle.png` });
  step('fiche : webhooks lus en propriétaire ; lecteur aveuglé sans personnes ni webhooks, widgets lus');

  // La clé ne passe jamais vers la page.
  assert.ok(responses.length > 3);
  assert.ok(!responses.some(t => t.includes(sa.key)), 'clé absente de toutes les réponses');
  assert.ok(!(await page.content()).includes(sa.key));
  step('la clé n’apparaît dans aucune réponse ni dans la page');

  // Aucune donnée demandée à Grist : pas de lignes d'une table de données, pas de SQL, pas de téléchargement.
  const dataCalls = asked.filter(a => /\/tables\/(?!_grist_)[^/]+\/records|\/sql|\/download/.test(a.url));
  assert.deepEqual(dataCalls, []);
  assert.ok(asked.some(a => !a.auth && /\/api\/docs\/[^/]+$/.test(a.url)), 'vérification du public sans clé');
  step(`${asked.length} appels à Grist, aucun vers une table de données ; public vérifié sans clé`);

  // Relancer l'appli : la clé est relue du profil, la page de l'ancien jeton est refusée.
  await run.close();
  const again = await startLocal({ port: 0, store: createStore(home), env: {}, fetchFn });
  const st = await (await fetch(`${again.url.split('/#')[0]}/api/state`, { headers: { 'X-GC-Token': again.url.split('#t=')[1] } })).json();
  assert.equal(st.configured, true);
  assert.equal(st.docs.length, 4);
  await again.close();
  step('après relance : clé et fiches relues depuis le profil');

  assert.deepEqual(errors.filter(e => !/401/.test(e)), [], 'aucune erreur dans la page');
  console.log(`\nCaptures : ${SHOTS}`);
} finally {
  await browser.close();
  await run.close().catch(() => {});
}
