// Essai de bout en bout, console dans un document Grist : la console (widget.html) lit et écrit un faux document, la probe dépose sa fiche par le « formulaire publié ».
// Demande Playwright et le serveur de démonstration pour servir les fichiers : DEMO=1 PROBE_SECRET=x node console/server.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { installMock, makeScenario } from './mock-grist.mjs';
import { makeFakeDoc } from './fake-doc.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = process.env.GC_URL || 'http://localhost:8787';
const doc = makeFakeDoc();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
const problems = [];
const watch = page => { page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource.*(401|403|404)/.test(m.text())) problems.push(m.text()); }); page.on('pageerror', e => problems.push(e.message)); };

const stub = `window.grist = { ready() {}, docApi: { fetchTable: n => window.__fetchTable(n), applyUserActions: a => window.__apply(a), getAccessToken: async () => ({ baseUrl: 'https://dsi.example/api/docs/docDSI' }) } };`;
async function openConsole() {
  const page = await ctx.newPage(); watch(page);
  await page.exposeFunction('__fetchTable', n => doc.fetchTable(n));
  await page.exposeFunction('__apply', a => doc.applyUserActions(a));
  await page.route('https://docs.getgrist.com/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: stub }));
  await page.addInitScript(() => localStorage.setItem('gc_lang', 'fr'));
  await page.goto(`${base}/console/public/widget.html`);
  return page;
}

// 1. La console prépare le document et se règle.
const con = await openConsole();
await con.getByText('pas encore préparé').waitFor();
await con.getByRole('button', { name: 'Créer les tables' }).click();
// Le widget crée et publie lui-même le formulaire ; Grist n'en donne la clé que sur sa page Partager : la personne copie le lien et le colle.
await con.getByText('Formulaire créé et publié').waitFor();
assert.equal(await con.locator('#s-form').inputValue(), '', 'le lien n’est pas inventé');
await con.locator('#s-form').fill('https://dsi.example/forms/CLEdeLaPage123/20');
await con.getByRole('button', { name: 'Enregistrer le lien' }).click();
await con.getByText('Dépôt reconnu : https://dsi.example').waitFor();
// Par défaut, pas de compte d'inventaire : ni champ de clé ni bouton de collecte, et l'adresse de la probe ne nomme aucun compte.
assert.equal(await con.locator('#s-key').count(), 0, 'pas de champ de clé par défaut');
assert.equal(await con.locator('.btn-primary', { hasText: 'Lancer la collecte' }).count(), 0, 'pas de collecte par défaut');
const probeUrl = await con.locator('.copy-details code').first().textContent();
assert.match(probeUrl, /\/probe\/index\.html\?grist=https%3A%2F%2Fdsi\.example&share=CLEdeLaPage123&table=Depots&policy=/);
assert.ok(!/account=/.test(probeUrl), 'adresse de la probe sans compte');
console.log('console : tables créées, lien enregistré, adresse de la probe générée (sans compte)');
// Plan Z : le compte d'inventaire, allumé à la main, ramène l'adresse de l'instance, la clé et la collecte.
await con.locator('details.is-advanced summary').click();
await con.locator('#s-account').check();
await con.locator('#s-api').waitFor();
await con.locator('#s-api').fill('demo');
await con.getByRole('button', { name: 'Enregistrer les réglages' }).click();
// « Réglages enregistrés » est déjà affiché depuis l'enregistrement du lien : on attend la marque du mode démonstration.
await con.getByText('Données de démonstration').waitFor();

// « Tester la connexion » dit ce qui bloque : adresse injoignable, clé refusée, ou connexion établie.
await con.route('https://unreachable.example/**', r => r.abort());
await con.route('https://refuse.example/**', r => r.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
await con.route('https://ok.example/**', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"email":"inventaire@dsi.example"}' }));
const tryUrl = async (url, expected) => {
  await con.locator('#s-api').fill(url); await con.locator('#s-key').fill('cle');
  await con.getByRole('button', { name: 'Tester la connexion' }).click();
  await con.getByText(expected).waitFor({ timeout: 5000 });
};
await tryUrl('unreachable.example', /n’a pas pu joindre https:\/\/unreachable\.example/);
await tryUrl('https://refuse.example/api/', /refuse la clé \(HTTP 401\)/);
await tryUrl('https://ok.example', /Connexion établie \(inventaire@dsi\.example\)/);
problems.length = 0;
await con.locator('#s-api').fill('demo');
console.log('console : « Tester la connexion » distingue adresse, clé et connexion');

// 2. La collecte (démonstration) remplit le document.
await con.locator('.btn-primary', { hasText: 'Lancer la collecte' }).click();
await con.getByText('Suivi des marchés 2026').first().waitFor();
await con.getByRole('button', { name: /Documents/ }).first().click();
assert.equal(await con.locator('tr.row').count(), 6);
console.log('console : 6 documents collectés dans le document Grist');
await con.getByRole('button', { name: /Alertes/ }).first().click();
await con.locator('.alert-row').first().waitFor();
assert.ok(!(await con.locator('main, body').first().innerText()).includes('[object'), 'la vue Alertes ne montre pas d’objet brut');
console.log('console : la vue Alertes liste les alertes');

// 3. La probe dépose sa fiche dans le formulaire.
const probe = await ctx.newPage(); watch(probe);
const scenario = makeScenario({ owner: true });
await installMock(probe, scenario);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type', 'access-control-allow-methods': 'POST, OPTIONS' };
let posts = 0;
await probe.route(/^https:\/\/dsi\.example\/api\/s\/CLEdeLaPage123\/tables\/Depots\/records$/, r => {
  if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
  const { records } = JSON.parse(r.request().postData()); posts++;
  for (const rec of records) doc.submit('Depots', rec.fields);
  return r.fulfill({ contentType: 'application/json', headers: cors, body: '{"records":[{"id":1}]}' });
});
await probe.addInitScript(() => localStorage.setItem('gc_lang', 'fr'));
await probe.goto(probeUrl);
await probe.getByText('Alertes (').waitFor();
await probe.getByText('Alertes (').click();
await probe.waitForFunction(() => document.body.textContent.includes('Widget en HTTP'));
assert.equal(posts, 0, 'rien ne part avant le premier geste');
await probe.locator('.p-tab').nth(1).click();
await probe.getByText(/La fiche part vers dsi\.example/).waitFor();
await probe.getByRole('button', { name: 'Envoyer maintenant' }).click();
await probe.getByText(/^Envoyée le/).waitFor();
assert.equal(posts, 1);
await probe.reload(); await probe.getByText('Alertes (').waitFor(); await probe.waitForTimeout(500);
assert.equal(posts, 1, 'fiche inchangée : pas de nouveau dépôt');
console.log('probe : fiche déposée une seule fois, alertes affichées avec la politique de l’adresse');

// 4. La console voit la probe.
await con.reload();
await con.getByRole('button', { name: /Probes/ }).click();
await con.locator('section[data-group="ok"] tr[data-track="ok"]').first().waitFor();
await con.locator('section[data-group="ok"] .count-pill', { hasText: '1' }).waitFor();
// Les documents de démonstration sans les règles du compte sont « à traiter » (compte non aveugle).
assert.ok(await con.locator('section[data-group="act"] tr[data-track="account-open"]').count() >= 1, 'compte non aveugle signalé');
await con.screenshot({ path: '/tmp/shots/ui-suivi.png', fullPage: true }).catch(() => {});
console.log('console : la probe est listée dans le suivi');
await con.getByRole('button', { name: /Documents/ }).first().click();
await con.locator('tr.row', { hasText: 'Probe seule' }).first().click();
for (const tab of ['Résumé', 'Accès', 'Widgets', 'Règles et partages', 'Structure']) await con.locator('.tab', { hasText: tab }).first().click();
await con.locator('.tab', { hasText: 'Widgets' }).first().click();
await con.getByText('Probe Major Tom').waitFor();
const drawerText = await con.locator('#drawer').innerText();
assert.ok(!drawerText.includes('share=') && !drawerText.includes('policy='), 'le tiroir ne montre pas l’adresse de la probe');
console.log('console : la fiche du document (onglets, probe présente sans son adresse)');
assert.deepEqual(problems, []);
await browser.close();
