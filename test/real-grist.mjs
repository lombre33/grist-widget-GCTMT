// Essai réel : un vrai Grist (image Docker gristlabs/grist), le vrai grist-plugin-api.js, un vrai navigateur.
// Prérequis : Docker et Playwright ; l'essai sert lui-même les pages du dépôt (port 8788). Voir docs/tests.md.
//   docker run -d --name grist-test -p 8484:8484 -e GRIST_SANDBOX_FLAVOR=unsandboxed -e GRIST_DEFAULT_EMAIL=antoine@test.gouv.fr \
//     -e GRIST_ADMIN_EMAIL=antoine@test.gouv.fr -e GRIST_IN_SERVICE=true -e APP_HOME_URL=http://localhost:8484 gristlabs/grist:latest
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const GRIST = process.env.GRIST || 'http://localhost:8484';
const FILES_PORT = Number(process.env.GC_TEST_PORT || 8788);
const FILES = `http://localhost:${FILES_PORT}`;
const step = msg => console.log(`✓ ${msg}`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
const SERVICE_ACCOUNT = 'inventaire@dsi.example';
const problems = [];
let current = null;
const onFail = async e => { console.error(e.message); if (current) { await current.screenshot({ path: '/tmp/shots/real-fail.png' }).catch(() => {}); console.error('problèmes :', problems.join('\n')); } process.exit(1); };
process.on('unhandledRejection', onFail); process.on('uncaughtException', onFail);
const watch = page => {
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource.*(404|401|403)/.test(m.text())) problems.push(`console: ${m.text().replace(/\?[^ ']*/g, '?…').slice(0, 300)} @ ${m.location().url}`); });
};

// Le vrai script du plugin, servi par ce Grist, à la place de docs.getgrist.com (inaccessible depuis l'environnement d'essai).
const pluginSource = await (await fetch(`${GRIST}/grist-plugin-api.js`)).text();
await ctx.route('https://docs.getgrist.com/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: pluginSource }));
// Les pages publiées n'ouvrent que https: pour les appels sortants ; le Grist d'essai est en http://localhost.
// Seul cet ajout est fait à la politique des pages pendant l'essai, le reste est celui du dépôt.
const { readFileSync } = await import('node:fs');
for (const file of ['probe/index.html', 'console/public/widget.html']) {
  const csp = /Content-Security-Policy" content="([^"]*)"/.exec(readFileSync(file, 'utf8'))[1];
  assert.match(csp, /connect-src 'self' https:;/, `${file} : connect-src 'self' https: seulement`);
  assert.match(csp, /script-src 'self' 'unsafe-eval' https:\/\/docs\.getgrist\.com\/grist-plugin-api\.js;/, `${file} : script d'API nommé par son adresse entière`);
  assert.match(csp, /object-src 'none'/);
}
// Les pages sont servies par un petit serveur de l'essai qui ajoute à connect-src l'origine du Grist d'essai, et rien d'autre.
// (Réécrire la page dans le navigateur la ferait passer pour une page publique : Chromium refuserait alors les appels vers localhost.)
const http = await import('node:http');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const files = http.createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
  if (path.includes('..')) { res.writeHead(400).end(); return; }
  let body;
  try { body = readFileSync(path); } catch { res.writeHead(404).end(); return; }
  const ext = path.slice(path.lastIndexOf('.'));
  if (ext === '.html') body = body.toString('utf8').replace("connect-src 'self' https:;", `connect-src 'self' https: ${new URL(GRIST).origin};`);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' }).end(body);
});
await new Promise(r => files.listen(FILES_PORT, r));

// Connexion (utilisateur par défaut du Grist d'essai), puis une clé API pour piloter par REST.
const login = await ctx.newPage();
await login.goto(`${GRIST}/login`); await login.waitForTimeout(1500);
const apiKey = await login.evaluate(async g => {
  const call = (method, body) => fetch(`${g}/api/profile/apikey`, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json' }, body }).then(r => r.text());
  const existing = (await call('GET')).replace(/"/g, '');
  return existing && !existing.startsWith('{') ? existing : (await call('POST', '{}')).replace(/"/g, '');
}, GRIST);
assert.ok(apiKey.length > 10, 'clé API');
await login.close();
const api = async (path, { method = 'GET', body } = {}) => {
  const res = await fetch(`${GRIST}/api${path}`, { method, headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return res.json();
};
const orgs = await api('/orgs'); const org = orgs[0];
const [ws] = await api(`/orgs/${org.id}/workspaces`);
// Le Grist d'essai est jetable : on retire les documents des essais précédents (sinon la collecte s'allonge à chaque passage).
for (const d of ws.docs || []) await fetch(`${GRIST}/api/docs/${d.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${apiKey}` } });
step(`connecté, org ${org.domain}, espace ${ws.name}`);

async function newDoc(name, { widgets }) {
  const docId = await api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name } });
  await api(`/docs/${docId}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Titre', type: 'Text' }, { id: 'Texte', type: 'Text' }]]] });
  await api(`/docs/${docId}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Titre: 'Secret', Texte: 'donnée confidentielle' } }] } });
  const tables = (await api(`/docs/${docId}/tables/_grist_Tables/records`)).records;
  const tableRef = tables.find(t => t.fields.tableId === 'Notes').id;
  let viewRef = 0;
  for (const w of widgets) {
    // Tous les widgets sur la même page : le premier crée la page, les suivants s'y ajoutent.
    const res = await api(`/docs/${docId}/apply`, { method: 'POST', body: [['CreateViewSection', tableRef, viewRef, 'custom', null, null]] });
    const sectionRef = res.retValues[0].sectionRef; viewRef = res.retValues[0].viewRef;
    const options = JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: w.url, access: w.access, pluginId: '', sectionId: '' }) });
    await api(`/docs/${docId}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', sectionRef, { title: w.title, options }]] });
  }
  return { docId, viewRef };
}
// Les visites guidées de Grist (une fenêtre par-dessus la page) bloquent les clics : on les ferme.
async function dismissTours(p) {
  for (let i = 0; i < 6; i++) {
    const close = p.locator('[class*="tour"], [class*="Tour"]').locator('svg, [class*="close"]').first();
    if (await p.keyboard.press('Escape').then(() => false)) break;
    await p.waitForTimeout(200);
    if (!(await p.getByRole('button', { name: 'Next' }).count())) break;
    await p.getByRole('button', { name: 'Next' }).click({ timeout: 2000 }).catch(() => {});
  }
}
const docUrl = ({ docId, viewRef }) => `${GRIST}/o/${org.domain}/doc/${docId}/p/${viewRef}`;

// 1. Le Grist dédié de la DSI : la console.
const dsi = await newDoc('Supervision DSI', { widgets: [{ title: 'Ground Control', url: `${FILES}/console/public/widget.html`, access: 'full' }] });
const page = await ctx.newPage(); watch(page); current = page;
await page.addInitScript(() => { try { localStorage.setItem('gc_lang', 'fr'); } catch {} });
await page.goto(docUrl(dsi));
await page.waitForTimeout(1500); await dismissTours(page);
const con = page.frameLocator('iframe').first();
await con.getByText('pas encore préparé').waitFor({ timeout: 30000 });
step('console chargée dans un vrai Grist (le vrai grist-plugin-api.js, la politique de sécurité passe)');
await con.getByRole('button', { name: 'Créer les tables' }).click();
await Promise.race([con.getByText('Formulaire créé et publié').waitFor({ timeout: 30000 }), con.getByText('Grist a refusé de créer le formulaire').waitFor({ timeout: 30000 }).then(async () => { throw new Error(`formulaire : ${await con.locator('.help, .muted').allTextContents()}`); })]);
step('tables créées, formulaire créé et publié par le widget');
// Grist n'attribue la clé du lien qu'à sa propre page : on fait ce que fait la personne (Partager, copier le lien).
const share = (await api(`/docs/${dsi.docId}/tables/_grist_Shares/records`)).records.at(-1);
const formSection = (await api(`/docs/${dsi.docId}/tables/_grist_Views_section/records`)).records.find(r => r.fields.parentKey === 'form');
const remote = await page.evaluate(linkId => window.gristDocPageModel.gristDoc.get().docComm.getShare(linkId), share.fields.linkId);
assert.ok(remote?.key, 'Grist connaît le partage (clé attribuée par le serveur)');
const formLink = `${GRIST}/o/${org.domain}/forms/${remote.key}/${formSection.id}`;
console.log('  lien du formulaire :', formLink);
await con.locator('#s-form').fill(formLink);

// Plan Z : le compte d'inventaire s'allume à la main (replié par défaut) ; son adresse va dans l'adresse de la probe.
assert.equal(await con.locator('#s-key').count(), 0, 'par défaut, pas de champ de clé');
await con.locator('details.is-advanced summary').click();
await con.locator('#s-dsi').fill(SERVICE_ACCOUNT);
await con.locator('#s-account').check();
await con.locator('#s-api').waitFor({ timeout: 20000 });
await con.locator('#s-api').fill(GRIST); await con.locator('#s-key').fill(apiKey);
await con.getByRole('button', { name: 'Enregistrer les réglages' }).click();
await con.getByText('Réglages enregistrés').waitFor();
const reglages = await api(`/docs/${dsi.docId}/tables/Reglages/records`);
assert.ok(!JSON.stringify(reglages).includes(apiKey), 'la clé du compte de service n’est pas écrite dans le document');
assert.equal(JSON.parse(formSection.fields.shareOptions || '{}').publish, true);
const depotsRef = (await api(`/docs/${dsi.docId}/tables/_grist_Tables/records`)).records.find(r => r.fields.tableId === 'Depots').id;
assert.equal(formSection.fields.tableRef, depotsRef, 'le formulaire est sur la table Depots');
step('réglages enregistrés sans la clé ; formulaire sur la table Depots');
// Avec le lien du formulaire, sans compte : ajouter une ligne à Depots passe, écrire dans Fiches est refusé.
const anon = (table, fields) => fetch(`${GRIST}/o/${org.domain}/api/s/${remote.key}/tables/${table}/records`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records: [{ fields }] }) });
const forged = { DocId: 'docFaux', RecuLe: new Date().toISOString(), Fiche: JSON.stringify({ docId: 'docFaux', name: 'Fiche forgée', source: 'console' }) };
const toFiches = await anon('Fiches', { ...forged, Source: 'console' });
console.log('  lien du formulaire vers Fiches :', toFiches.status);
assert.ok(!toFiches.ok, 'le lien du formulaire ne peut pas écrire dans Fiches');
const toDepots = await anon('Depots', forged);
assert.ok(toDepots.ok, `dépôt dans Depots : ${toDepots.status}`);
step(`lien du formulaire : Fiches refusée (${toFiches.status}), Depots acceptée`);
const probeUrl = (await con.locator('.copy-details code').first().textContent()).trim();
assert.match(probeUrl, /probe\/index\.html\?grist=/);
assert.match(probeUrl, /account=/, 'compte allumé : l’adresse de la probe le porte');
console.log('  adresse de la probe :', probeUrl.slice(0, 110) + '…');

// 2. Un document existant, avec un autre widget, et la probe.
const other = await newDoc('Document agent', { widgets: [
  { title: 'Score IA', url: 'http://scoring.exemple-startup.io/widget', access: 'full' },
  { title: 'Major Tom', url: probeUrl.replace(/^https?:\/\/[^/]+/, FILES), access: 'full' },
] });
// Une table d'appairage et la règle « attribut utilisateur » qui s'en sert : la probe doit en lire la colonne d'adresses, et elle seule.
await api(`/docs/${other.docId}/apply`, { method: 'POST', body: [['AddTable', 'Equipes', [{ id: 'Email', type: 'Text' }, { id: 'Equipe', type: 'Text' }, { id: 'Secret', type: 'Text' }]]] });
await api(`/docs/${other.docId}/tables/Equipes/records`, { method: 'POST', body: { records: [
  { fields: { Email: 'julie@rh.gouv.fr', Equipe: 'RH', Secret: 'mot-de-passe-1' } }, { fields: { Email: 'prestataire@gmail.com', Equipe: 'Ext', Secret: 'mot-de-passe-2' } }] } });
const defaultResource = (await api(`/docs/${other.docId}/tables/_grist_ACLResources/records`)).records.find(r => !r.fields.tableId || r.fields.tableId === '*')?.id ?? 1;
await api(`/docs/${other.docId}/apply`, { method: 'POST', body: [
  ['AddRecord', '_grist_ACLRules', null, { resource: defaultResource, aclFormula: '', permissionsText: '', rulePos: 1, userAttributes: JSON.stringify({ name: 'Equipe', tableId: 'Equipes', lookupColId: 'Email', charId: 'Email' }) }],
] });
const agent = await ctx.newPage(); watch(agent); current = agent;
agent.on('request', r => { if (r.url().includes('usersForViewAs') && !globalThis.__viewAs) { globalThis.__viewAs = r.url(); console.log('  usersForViewAs :', r.url().slice(0, 100)); } });
agent.on('response', async r => { if (r.url().includes('/api/s/')) console.log('  dépôt :', r.status(), r.url().slice(0, 100)); });
await agent.addInitScript(() => { try { localStorage.setItem('gc_lang', 'fr'); } catch {} });
await agent.goto(docUrl(other));
const probe = agent.frameLocator('iframe').nth(1);
await probe.getByText('Alertes (').waitFor({ timeout: 30000 });
step('probe chargée dans un vrai Grist');
await probe.getByText('Alertes (').click();
await probe.getByText('Widget en HTTP').first().waitFor({ timeout: 20000 });
step('probe : alertes affichées (widget en HTTP détecté dans le vrai document)');

// Grist ne donne pas le nom du document à un widget : la personne le saisit dans la probe.
await probe.getByText('Installation').click();
await probe.locator('#p-name').fill('Document agent');
await probe.getByRole('button', { name: 'Enregistrer' }).click();
await probe.locator('#p-name').waitFor();
step('probe : nom du document saisi');

// 3. Le dépôt dans le Grist de la DSI : rien ne part avant le premier clic.
const depositOf = async () => (await api(`/docs/${dsi.docId}/tables/Depots/records`)).records.find(r => JSON.parse(r.fields.Fiche).name === 'Document agent');
await agent.waitForTimeout(3000);
assert.equal(await depositOf(), undefined, 'aucun dépôt sans geste');
await probe.getByText(/La fiche part vers localhost:8484/).waitFor();
step('probe : rien n’est déposé avant le premier « Envoyer maintenant », la destination est dite');
await probe.getByRole('button', { name: 'Envoyer maintenant' }).click();
let deposit = null;
for (let i = 0; i < 20 && !deposit; i++) {
  deposit = await depositOf();
  if (!deposit) await new Promise(r => setTimeout(r, 1000));
}
if (!deposit) {
  await probe.getByText('Installation').click();
  console.log('--- ce que dit la probe ---\n' + (await probe.locator('body').innerText()).slice(-500));
}
assert.ok(deposit, 'la probe a déposé sa fiche dans Depots');
assert.equal(deposit.fields.Source, undefined);
const fiche = JSON.parse(deposit.fields.Fiche);
assert.equal(fiche.docId, other.docId);
const probeWidget = fiche.widgets.find(w => w.probe);
assert.ok(probeWidget && !probeWidget.url.includes('?'), 'la probe est notée sans son adresse à paramètres (clé du formulaire, politique)');
assert.ok(!deposit.fields.Fiche.includes('share='), 'la clé du formulaire n’est pas dans la fiche');
// La liste des personnes : lue avec la session de la personne (la probe et Grist sont du même site ici).
if (!fiche.access) {
  const info = await agent.frames().find(f => f.url().includes('/probe/index.html'))?.evaluate(async () => { const t = await window.grist.docApi.getAccessToken({ readOnly: false }); try { const r = await fetch(`${t.baseUrl}/access`, { credentials: 'include' }); return `${r.status} ${(await r.text()).slice(0, 120)} | base=${t.baseUrl} | origin=${location.origin}`; } catch (e) { return `ERR ${e.message} | base=${t.baseUrl} | origin=${location.origin}`; } });
  console.log('  lecture par la session :', info);
}
assert.ok(fiche.access && fiche.access.via === 'session' && fiche.access.users.some(u => u.email === 'antoine@test.gouv.fr' && u.role === 'owners'), 'la probe lit les personnes avec la session');
assert.deepEqual(fiche.attributeUsers?.map(a => [a.table, a.column, a.emails.sort()]), [['Equipes', 'Email', ['julie@rh.gouv.fr', 'prestataire@gmail.com']]], 'adresses de la table d’appairage');
assert.ok(!deposit.fields.Fiche.includes('mot-de-passe') && !deposit.fields.Fiche.includes('"Equipe":'), 'les autres colonnes ne sont pas déposées');
step('probe : adresses de la table d’appairage lues (colonne e-mail seulement)');
step(`probe : personnes lues avec la session (${fiche.access.users.length})`);
assert.equal(fiche.name, 'Document agent', 'le nom du document est dans la fiche');
assert.ok(fiche.widgets.some(w => w.host === 'scoring.exemple-startup.io' && w.access === 'full'), 'le widget existant est dans la fiche');
assert.ok(!deposit.fields.Fiche.includes('confidentielle'), 'aucune donnée dans la fiche');
step(`fiche déposée dans le Grist de la DSI : ${fiche.widgets.length} widgets, ${fiche.tables.length} table(s), pas de donnée`);

// 4. Les règles du compte d'inventaire, créées par la probe.
await probe.getByText('Installation').click();
await probe.getByRole('button', { name: 'Activer l’inventaire' }).click();
await probe.getByText('Règles en place').waitFor({ timeout: 20000 });
const rules = (await api(`/docs/${other.docId}/tables/_grist_ACLRules/records`)).records.filter(r => r.fields.memo?.startsWith('Ground Control'));
// Les deux règles du compte, et (0.9) l'exception qui lui laisse lire la seule colonne d'adresses de la table d'appairage.
assert.equal(rules.filter(r => !r.fields.memo.includes('colonne d’adresses')).length, 2);
assert.equal(rules.filter(r => r.fields.memo.includes('colonne d’adresses') && r.fields.permissionsText === '+R').length, 1);
console.log('  règles créées :', rules.map(r => `${r.fields.aclFormula} -> ${r.fields.permissionsText}`).join(' | '));
step('probe : « Activer l’inventaire » a créé les deux règles et l’exception « colonne d’adresses » dans le vrai document');

// 5. La console voit tout, y compris par la collecte API depuis le navigateur.
await page.reload();
const con2 = page.frameLocator('iframe').first();
await con2.getByText('Document agent').first().waitFor({ timeout: 30000 }).catch(() => {});
await con2.getByRole('button', { name: /Probes/ }).click();
await con2.locator('section[data-group="ok"] tr[data-track="ok"]').first().waitFor({ timeout: 20000 });
step('console : la probe est listée dans le suivi');
// Après un rechargement, la clé (gardée en mémoire seulement) est à saisir de nouveau, et l'écran le dit.
await con2.locator('#rail').getByRole('button', { name: /Réglages/ }).click();
assert.equal(await con2.locator('#s-key').inputValue(), '');
await con2.getByText('Aucune clé saisie').waitFor();
await con2.locator('.btn-primary', { hasText: 'Lancer la collecte' }).click();
await con2.getByText(/Saisissez la clé du compte de service/).first().waitFor({ timeout: 10000 });
await con2.locator('#s-key').fill(apiKey);
await con2.locator('.btn-primary', { hasText: 'Lancer la collecte' }).click();
await con2.getByText(/Dernière collecte/).waitFor({ timeout: 120000 });
await page.waitForTimeout(3000);
const cdocs = await con2.getByRole('button', { name: /Documents/ }).first().click().then(() => con2.locator('tr.row').count());
console.log('  documents vus par la console après collecte API :', cdocs);
assert.ok(cdocs >= 1);
step('console : collecte par l’API depuis le navigateur');
// La fiche du document dans le vrai Grist : le nom saisi dans la probe, la probe présente, les onglets.
await con2.locator('tr.row', { hasText: 'Document agent' }).first().click();
await con2.locator('#drawer h2').getByText('Document agent').waitFor();
await con2.locator('.tab', { hasText: 'Accès' }).first().click();
await con2.getByText('Personnes désignées par les règles d’accès').waitFor();
await con2.getByText('prestataire@gmail.com').waitFor();
await con2.locator('.tab', { hasText: 'Widgets' }).first().click();
await con2.getByText('Probe Major Tom').waitFor();
assert.ok(!(await con2.locator('#drawer').innerText()).includes('share='), 'l’adresse de la probe n’est pas affichée');
await con2.locator('#drawer').screenshot({ path: '/tmp/shots/real-drawer-widgets.png' }).catch(() => {});
await con2.locator('.tab', { hasText: 'Résumé' }).first().click();
await con2.locator('#drawer').screenshot({ path: '/tmp/shots/real-drawer-summary.png' }).catch(() => {});
step('console : fiche du document (nom, probe présente sans son adresse)');
// La probe est retirée du document par son propriétaire ; le collecteur (hors navigateur, comme pour un Grist qui refuse le CORS) lance la collecte, la console doit le voir.
const sections = (await api(`/docs/${other.docId}/tables/_grist_Views_section/records`)).records;
const probeSection = sections.find(r => r.fields.parentKey === 'custom' && String(r.fields.options).includes('/probe/index.html'));
assert.ok(probeSection, 'la section de la probe existe');
await api(`/docs/${other.docId}/apply`, { method: 'POST', body: [['RemoveViewSection', probeSection.id]] });
const { execFileSync } = await import('node:child_process');
const out = execFileSync('node', ['console/collector.mjs', '--doc', `${GRIST}/o/${org.domain}/doc/${dsi.docId}`], { env: { ...process.env, DSI_DOC_KEY: apiKey, GRIST_SERVICE_KEY: apiKey }, encoding: 'utf8' });
console.log('  collecteur :', out.trim().split('\n').pop());
assert.match(out, /Collecte terminée/);
await page.reload(); await page.waitForTimeout(1500);
await con2.getByRole('button', { name: /Probes/ }).click();
// La clé de cet essai est celle du propriétaire : le compte « trop puissant » passe avant la probe retirée dans l'état affiché ; l'alerte, elle, est là.
await con2.locator('section[data-group="act"] tr.row').first().waitFor({ timeout: 20000 });
await con2.getByRole('button', { name: /Alertes/ }).first().click();
await con2.getByText('La probe a été retirée du document').first().waitFor({ timeout: 20000 });
step('console : « probe retirée » détectée après la collecte du collecteur');
await con2.getByRole('button', { name: /Probes/ }).click();
await con2.locator('section[data-group="act"] tr.row').first().click();
await con2.locator('#drawer').getByText('La probe a été retirée').first().waitFor();
await con2.locator('#drawer').screenshot({ path: '/tmp/shots/real-drawer-removed.png' }).catch(() => {});
// 6. Les restes d'une version d'avant : une clé dans Reglages, un formulaire publié sur Fiches.
await api(`/docs/${dsi.docId}/tables/Reglages/records`, { method: 'POST', body: { records: [{ fields: { Cle: 'apiKey', Valeur: 'ancienne-cle-essai' } }] } });
const fichesRef = (await api(`/docs/${dsi.docId}/tables/_grist_Tables/records`)).records.find(r => r.fields.tableId === 'Fiches').id;
const old = (await api(`/docs/${dsi.docId}/apply`, { method: 'POST', body: [['CreateViewSection', fichesRef, 0, 'form', null, null]] })).retValues[0];
const oldShare = (await api(`/docs/${dsi.docId}/apply`, { method: 'POST', body: [['AddRecord', '_grist_Shares', null, { linkId: 'ancien-formulaire', options: JSON.stringify({ publish: true }) }]] })).retValues[0];
const oldPage = (await api(`/docs/${dsi.docId}/tables/_grist_Pages/records`)).records.find(p => p.fields.viewRef === old.viewRef);
await api(`/docs/${dsi.docId}/apply`, { method: 'POST', body: [
  ['UpdateRecord', '_grist_Pages', oldPage.id, { shareRef: oldShare }],
  ['UpdateRecord', '_grist_Views_section', old.sectionRef, { shareOptions: JSON.stringify({ form: true, publish: true }) }]] });
await page.reload(); await page.waitForTimeout(1500);
const oldKey = (await page.evaluate(id => window.gristDocPageModel.gristDoc.get().docComm.getShare(id), 'ancien-formulaire'))?.key;
assert.ok(oldKey, 'clé de l’ancien formulaire');
const oldPost = () => fetch(`${GRIST}/o/${org.domain}/api/s/${oldKey}/tables/Fiches/records`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records: [{ fields: { DocId: 'x', Source: 'console', RecuLe: 'z', Fiche: '{}' } }] }) });
const before = await oldPost();
console.log('  ancien formulaire sur Fiches, avant :', before.status);
assert.ok(before.ok, 'l’ancien formulaire laissait bien écrire dans Fiches');
await con2.locator('#rail').getByRole('button', { name: /Réglages/ }).click();
await con2.getByText(/encore enregistrée dans la table Reglages/).waitFor({ timeout: 20000 });
// Avant d'effacer, la clé est montrée pour être copiée ; l'effacement demande une seconde confirmation.
await con2.getByRole('button', { name: 'Voir la clé pour la copier, puis l’effacer' }).click();
await con2.locator('.key-reveal code', { hasText: 'ancienne-cle-essai' }).waitFor();
await con2.getByRole('button', { name: 'J’ai copié la clé, l’effacer' }).click();
await con2.getByText(/encore enregistrée dans la table Reglages/).waitFor({ state: 'detached', timeout: 20000 });
assert.ok(!JSON.stringify(await api(`/docs/${dsi.docId}/tables/Reglages/records`)).includes('ancienne-cle-essai'), 'clé effacée');
step('console : une ancienne clé dans Reglages est signalée et effacée');
await con2.getByText(/Un ancien formulaire publié dépose dans la table Fiches/).waitFor({ timeout: 20000 });
await con2.getByRole('button', { name: 'Dépublier l’ancien formulaire' }).click();
await con2.getByText(/Un ancien formulaire publié dépose dans la table Fiches/).waitFor({ state: 'detached', timeout: 20000 });
await page.waitForTimeout(1000);
const after = await oldPost();
console.log('  ancien formulaire sur Fiches, après dépublication :', after.status);
assert.ok(!after.ok, 'l’ancien formulaire n’écrit plus dans Fiches');
assert.ok((await anon('Depots', forged)).ok, 'le nouveau formulaire marche toujours');
const viewsLeft = (await api(`/docs/${dsi.docId}/tables/_grist_Views_section/records`)).records.filter(r => r.fields.parentId === old.viewRef);
assert.equal(viewsLeft.length, 0, 'la page de l’ancien formulaire est retirée');
assert.ok((await api(`/docs/${dsi.docId}/tables/Fiches/records`)).records.length > 0, 'les fiches restent');
step(`console : l’ancien formulaire est dépublié (${before.status} → ${after.status}), le nouveau reste ouvert`);

const err = await con2.locator('#notice').textContent().catch(() => '');
if (err) console.log('  bandeau de la console :', err);

console.log(problems.length ? `\nProblèmes dans la console du navigateur :\n${problems.join('\n')}` : '\nAucune erreur dans la console du navigateur.');
await browser.close();
files.close();
