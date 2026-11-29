// Parcours réel (0.10) : la console et la probe telles qu'une personne les découvre, dans un vrai Grist, avec des captures de chaque écran.
// A. Un document de la DSI tout neuf. B. Un document d'une version d'avant 0.8 (clé enregistrée, formulaire sur Fiches, pages en double) à mettre à niveau.
// Prérequis : le Grist de test/real-grist.mjs (port 8484). Captures dans SHOTS (par défaut /tmp/shots/parcours).
//   docker run -d --name grist-test -p 8484:8484 -e GRIST_SANDBOX_FLAVOR=unsandboxed -e GRIST_DEFAULT_EMAIL=antoine@test.gouv.fr \
//     -e GRIST_ADMIN_EMAIL=antoine@test.gouv.fr -e GRIST_IN_SERVICE=true -e APP_HOME_URL=http://localhost:8484 gristlabs/grist:latest
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const GRIST = process.env.GRIST || 'http://localhost:8484';
const FILES_PORT = Number(process.env.GC_TEST_PORT || 8790);
const FILES = `http://localhost:${FILES_PORT}`;
const SHOTS = process.env.SHOTS || '/tmp/shots/parcours';
(await import('node:fs')).mkdirSync(SHOTS, { recursive: true });
const step = msg => console.log(`✓ ${msg}`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const SERVICE_ACCOUNT = 'inventaire@dsi.example';
const problems = [];
let current = null;
const onFail = async e => { console.error(e.message); if (current) { await current.screenshot({ path: `${SHOTS}/echec.png` }).catch(() => {}); console.error('problèmes :', problems.join('\n')); } process.exit(1); };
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

// ---------- Outils ----------
let shotN = 0;
const shot = async (target, name) => { const file = `${SHOTS}/${String(++shotN).padStart(2, '0')}-${name}.png`; await target.screenshot({ path: file }); return file; };
// Les pages de la barre de gauche (dans l'ordre) : ce que la personne voit dans le document.
const leftBar = async docId => {
  const pages = (await api(`/docs/${docId}/tables/_grist_Pages/records`)).records.sort((a, b) => a.fields.pagePos - b.fields.pagePos);
  const views = (await api(`/docs/${docId}/tables/_grist_Views/records`)).records;
  return pages.map(pg => views.find(v => v.id === pg.fields.viewRef)?.fields.name);
};
const tableIds = async docId => (await api(`/docs/${docId}/tables/_grist_Tables/records`)).records.map(r => r.fields.tableId);
const shareKeyOf = (page, linkId) => page.evaluate(id => window.gristDocPageModel.gristDoc.get().docComm.getShare(id), linkId).then(r => r?.key);
async function openConsole(dsi) {
  const page = await ctx.newPage(); watch(page); current = page;
  await page.addInitScript(() => { try { localStorage.setItem('gc_lang', 'fr'); } catch {} });
  await page.goto(docUrl(dsi)); await page.waitForTimeout(1500); await dismissTours(page);
  return { page, con: page.frameLocator('iframe').first() };
}
const rail = (con, name) => con.locator('#rail').getByRole('button', { name: new RegExp(name) }).click();
const docUrl = ({ docId, viewRef }) => `${GRIST}/o/${org.domain}/doc/${docId}/p/${viewRef}`;
// Le lien du formulaire, comme le copie la personne dans Partager (Grist n'en donne la clé qu'à sa propre page).
async function formLinkOf(page, docId) {
  const sections = (await api(`/docs/${docId}/tables/_grist_Views_section/records`)).records;
  const depots = (await api(`/docs/${docId}/tables/_grist_Tables/records`)).records.find(r => r.fields.tableId === 'Depots').id;
  const form = sections.find(r => r.fields.parentKey === 'form' && r.fields.tableRef === depots);
  const pages = (await api(`/docs/${docId}/tables/_grist_Pages/records`)).records;
  const shareRef = pages.find(pg => pg.fields.viewRef === form.fields.parentId).fields.shareRef;
  const share = (await api(`/docs/${docId}/tables/_grist_Shares/records`)).records.find(r => r.id === shareRef);
  return `${GRIST}/o/${org.domain}/forms/${await shareKeyOf(page, share.fields.linkId)}/${form.id}`;
}

// ======================= A. Un document de la DSI tout neuf =======================
const dsiId = await api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name: 'Supervision DSI (neuf)' } });
const t1 = (await api(`/docs/${dsiId}/tables/_grist_Tables/records`)).records.find(r => r.fields.tableId === 'Table1');
const cv = (await api(`/docs/${dsiId}/apply`, { method: 'POST', body: [['CreateViewSection', t1.id, 0, 'custom', null, null]] })).retValues[0];
await api(`/docs/${dsiId}/apply`, { method: 'POST', body: [
  ['UpdateRecord', '_grist_Views_section', cv.sectionRef, { title: 'Ground Control', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: `${FILES}/console/public/widget.html`, access: 'full', pluginId: '', sectionId: '' }) }) }],
  ['UpdateRecord', '_grist_Views', cv.viewRef, { name: 'Ground Control' }]] });
const dsi = { docId: dsiId, viewRef: cv.viewRef };
console.log('  barre de gauche au départ :', (await leftBar(dsiId)).join(' | '));
let { page, con } = await openConsole(dsi);
await con.getByRole('button', { name: 'Créer les tables' }).waitFor({ timeout: 30000 });
await shot(page, 'neuf-reglages-depart');
step('A. document neuf : la console s’ouvre sur Réglages, une seule action proposée');

await con.getByRole('button', { name: 'Créer les tables' }).click();
await con.getByText('Formulaire créé et publié').first().waitFor({ timeout: 30000 });
const barA = await leftBar(dsiId);
console.log('  barre de gauche après « Créer les tables » :', barA.join(' | '));
assert.deepEqual(barA.filter(n => n !== 'Table1'), ['Ground Control', 'Dépôt des fiches'], 'pas de page en trop');
for (const tb of ['Fiches', 'Depots', 'Politique', 'Alertes', 'Reglages']) assert.ok((await tableIds(dsiId)).includes(tb), `table ${tb}`);
await shot(page, 'neuf-formulaire-cree');
step('A. tables créées (Données brutes), formulaire publié ; la barre de gauche ne garde que la console et le formulaire');

// La personne part sur la page du formulaire copier le lien, puis revient : la console doit être restée sur Réglages.
await page.goto(`${GRIST}/o/${org.domain}/doc/${dsiId}`); await page.waitForTimeout(800);
await page.goto(docUrl(dsi)); await page.waitForTimeout(1500);
await con.locator('#s-form').waitFor({ timeout: 30000 });
step('A. aller-retour vers une autre page du document : la console revient sur Réglages');

// Un second clic sur « Créer et publier » ne recrée rien.
await con.getByRole('button', { name: 'Créer et publier le formulaire' }).click();
await page.waitForTimeout(1500);
assert.equal((await leftBar(dsiId)).filter(n => n === 'Dépôt des fiches').length, 1, 'un seul formulaire');
step('A. « Créer et publier le formulaire » une seconde fois : rien de recréé');

const link = await formLinkOf(page, dsiId);
await con.locator('#s-form').fill(link);
await con.getByRole('button', { name: 'Enregistrer le lien' }).click();
await con.getByText(/Dépôt reconnu/).waitFor();
step('A. lien du formulaire enregistré : « Dépôt reconnu »');

// Par défaut, pas de compte d'inventaire : ni champ de clé, ni test de connexion, ni bouton de collecte ; le lien du formulaire suffit.
await con.locator('#notice').waitFor({ state: 'hidden', timeout: 10000 });
assert.equal(await con.locator('#s-key').count(), 0, 'pas de champ de clé');
assert.equal(await con.locator('#s-api').count(), 0, 'pas d’adresse d’instance à saisir');
assert.equal(await con.getByRole('button', { name: 'Tester la connexion' }).count(), 0);
assert.equal(await con.getByRole('button', { name: 'Lancer la collecte' }).count(), 0, 'rien à collecter sans le compte');
await con.getByText('Les fiches arrivent des probes').waitFor();
assert.equal(await con.locator('details.is-advanced').evaluate(e => e.open), false, 'le plan Z est replié');
await rail(con, 'Règles de sécurité');
assert.equal(await con.locator('#r-dsi').count(), 0, 'l’adresse du compte n’est plus dans les règles');
await rail(con, 'Réglages');
await page.setViewportSize({ width: 1440, height: 1500 });
await shot(page, 'neuf-reglages-faits');
await page.setViewportSize({ width: 1440, height: 900 });
const probeTodo = await con.locator('.todo-list').first().locator('li').allTextContents();
assert.equal(probeTodo.length, 2, `deux gestes pour le propriétaire (${probeTodo.length})`);
assert.ok(!probeTodo.join(' ').includes('Activer'), 'pas d’« Activer l’inventaire »');
const probeUrl = (await con.locator('.copy-details code').first().textContent()).trim();
assert.ok(!/account=/.test(probeUrl), 'l’adresse de la probe ne nomme aucun compte');
console.log('  Reglages :', (await api(`/docs/${dsiId}/tables/Reglages/records`)).records.map(r => `${r.fields.Cle}=${String(r.fields.Valeur).slice(0, 30)}`).join(' | '));
step('A. réglages par défaut : formulaire seul, pas de clé ni de collecte, adresse de la probe sans compte');

// Un document d'agent avec la probe.
const agentId = await api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name: 'Candidatures stages' } });
await api(`/docs/${agentId}/apply`, { method: 'POST', body: [['AddTable', 'Candidats', [{ id: 'Nom', type: 'Text' }]]] });
const candRef = (await api(`/docs/${agentId}/tables/_grist_Tables/records`)).records.find(r => r.fields.tableId === 'Candidats').id;
const pv = (await api(`/docs/${agentId}/apply`, { method: 'POST', body: [['CreateViewSection', candRef, 0, 'custom', null, null]] })).retValues[0];
await api(`/docs/${agentId}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', pv.sectionRef, { title: 'Probe Major Tom', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: probeUrl.replace(/^https?:\/\/[^/]+/, FILES), access: 'full', pluginId: '', sectionId: '' }) }) }]] });
const agent = await ctx.newPage(); watch(agent); current = agent;
await agent.addInitScript(() => { try { localStorage.setItem('gc_lang', 'fr'); } catch {} });
await agent.goto(`${GRIST}/o/${org.domain}/doc/${agentId}/p/${pv.viewRef}`); await agent.waitForTimeout(1500); await dismissTours(agent);
const probe = agent.frameLocator('iframe').first();
await probe.getByRole('button', { name: 'Envoyer maintenant' }).waitFor({ timeout: 30000 });
assert.equal(await probe.getByRole('button', { name: 'Activer l’inventaire' }).count(), 0, 'pas d’« Activer l’inventaire »');
assert.equal(await probe.getByRole('button', { name: 'J’ai invité le compte' }).count(), 0, 'pas d’invitation du compte');
await shot(agent, 'probe-installation-depart');
await probe.locator('#p-name').fill('Candidatures stages');
await probe.getByRole('button', { name: 'Enregistrer' }).click();
await probe.getByRole('heading', { name: 'Candidatures stages' }).waitFor({ timeout: 20000 });
await agent.waitForTimeout(1500);
const optsOf = async () => (await api(`/docs/${agentId}/tables/_grist_Views_section/records`)).records.find(r => r.id === pv.sectionRef).fields.options;
console.log('  options du widget après le nom :', String(await optsOf()).includes('Candidatures stages') ? 'nom enregistré dans le document' : 'nom PAS enregistré dans le document');
await probe.getByRole('button', { name: 'Envoyer maintenant' }).click();
await probe.getByText(/^Envoyée le/).waitFor({ timeout: 20000 });
const rulesAfter = (await api(`/docs/${agentId}/tables/_grist_ACLRules/records`)).records.filter(r => r.fields.aclFormula);
assert.equal(rulesAfter.length, 0, 'aucune règle d’accès posée dans le document de l’agent');
await shot(agent, 'probe-installation-faite');
await probe.getByRole('tab', { name: /Alertes/ }).click();
await shot(agent, 'probe-alertes');
step('A. probe : ajoutée puis « Envoyer maintenant », sans règle ni invitation ; fiche envoyée');

await page.bringToFront(); current = page;
const deposits = (await api(`/docs/${dsiId}/tables/Depots/records`)).records.map(r => JSON.parse(r.fields.Fiche).name);
console.log('  fiches déposées :', deposits.join(' | '));
assert.ok(deposits.includes('Candidatures stages'), 'la fiche porte le nom saisi');
// Une fiche d'un autre document, vieille de 20 jours : la date passe en orange et l'alerte s'affiche.
const oldAt = new Date(Date.now() - 20 * 864e5).toISOString();
await api(`/docs/${dsiId}/tables/Depots/records`, { method: 'POST', body: { records: [{ fields: { DocId: 'docOublie', RecuLe: oldAt, Fiche: JSON.stringify({ docId: 'docOublie', name: 'Registre oublié', collectedAt: oldAt, collectedBy: 'probe', probeVersion: '0.9.0', widgets: [] }) } }] } });
await rail(con, 'Probes');
await con.locator('tr[data-track]', { hasText: 'Candidatures stages' }).first().waitFor({ timeout: 45000 });
await con.locator('tr[data-track]', { hasText: 'Registre oublié' }).first().waitFor({ timeout: 45000 });
assert.equal(await con.locator('tr[data-track]', { hasText: 'Candidatures stages' }).locator('[data-age]').getAttribute('data-age'), 'ok');
assert.match(await con.locator('tr[data-track]', { hasText: 'Candidatures stages' }).locator('[data-age]').textContent(), /aujourd’hui/);
assert.equal(await con.locator('tr[data-track]', { hasText: 'Registre oublié' }).locator('[data-age]').getAttribute('data-age'), 'stale');
assert.match(await con.locator('tr[data-track]', { hasText: 'Registre oublié' }).locator('[data-age]').textContent(), /il y a 20 j/);
await shot(page, 'console-probes');
await rail(con, 'Documents');
await con.getByRole('columnheader', { name: 'Dernier envoi de la probe' }).waitFor();
await con.locator('.stat', { hasText: 'Envois de probe trop vieux' }).getByText('1', { exact: true }).waitFor();
await shot(page, 'console-documents');
await con.locator('tr.row', { hasText: 'Registre oublié' }).first().click();
await con.locator('#drawer .callout[data-age="stale"]').getByText(/il y a 20 jours.*dépassées/).waitFor();
await con.locator('#drawer').getByText('Dernier envoi de la probe trop vieux').first().waitFor();
await shot(page, 'console-fiche-envoi-vieux');
await page.keyboard.press('Escape');
await con.locator('tr.row', { hasText: 'Candidatures stages' }).first().click();
await con.locator('#drawer h2').getByText('Candidatures stages').waitFor();
await con.locator('#drawer .callout[data-age="ok"]').getByText(/dernier envoi de la probe/).waitFor();
await shot(page, 'console-fiche-document');
await page.keyboard.press('Escape');
await rail(con, 'Alertes');
await con.getByText('Dernier envoi de la probe trop vieux').filter({ visible: true }).first().waitFor();
await shot(page, 'console-alertes');
step('A. console : date du dernier envoi visible (suivi, documents, fiche), envoi de 20 jours en orange avec son alerte');

// ======================= A bis. Plan Z : le compte d'inventaire, rallumé à la main =======================
await rail(con, 'Réglages');
await con.locator('details.is-advanced summary').click();
await con.locator('#s-dsi').fill(SERVICE_ACCOUNT);
await con.locator('#s-account').check();
await con.getByText('Allumé', { exact: true }).waitFor({ timeout: 20000 });
// Le test de connexion dit toujours quelque chose, et le garde affiché.
await con.locator('#s-api').fill('');
await con.getByRole('button', { name: 'Tester la connexion' }).click();
await con.getByText('Indiquez d’abord l’adresse de l’instance').waitFor();
await con.locator('#s-api').fill(GRIST);
await con.getByRole('button', { name: 'Tester la connexion' }).click();
await con.getByText('Saisissez la clé du compte de service pour tester la connexion.').waitFor();
await con.getByText('Aucune clé saisie').waitFor();
await con.locator('#s-key').fill(apiKey);
await con.getByRole('button', { name: 'Tester la connexion' }).click();
await con.getByText(/Connexion établie/).waitFor({ timeout: 20000 });
await con.getByText('Saisie pour cet onglet').waitFor();
await con.getByRole('button', { name: 'Enregistrer les réglages' }).click();
// « Réglages enregistrés » est déjà affiché depuis l'enregistrement du lien : on attend l'adresse dans le document.
for (let i = 0; i < 40 && !(await api(`/docs/${dsiId}/tables/Reglages/records`)).records.some(r => r.fields.Cle === 'gristUrl' && r.fields.Valeur === GRIST); i++) await page.waitForTimeout(250);
assert.ok((await api(`/docs/${dsiId}/tables/Reglages/records`)).records.some(r => r.fields.Cle === 'gristUrl' && r.fields.Valeur === GRIST), 'adresse de l’instance enregistrée');
await page.waitForTimeout(800);
assert.ok(!JSON.stringify(await api(`/docs/${dsiId}/tables/Reglages/records`)).includes(apiKey), 'clé jamais écrite');
await con.getByRole('button', { name: 'Lancer la collecte' }).waitFor();
const probeTodoZ = await con.locator('.todo-list').first().locator('li').allTextContents();
assert.equal(probeTodoZ.length, 4, 'compte allumé : les quatre gestes reviennent');
assert.match((await con.locator('.copy-details code').first().textContent()).trim(), /account=inventaire%40dsi\.example/);
await page.setViewportSize({ width: 1440, height: 1700 });
await shot(page, 'planz-compte-allume');
await page.setViewportSize({ width: 1440, height: 900 });
await con.locator('#s-account').uncheck();
await con.getByText('Coupé', { exact: true }).waitFor({ timeout: 20000 });
assert.ok(!/account=/.test((await con.locator('.copy-details code').first().textContent()).trim()), 'recoupé : l’adresse de la probe redevient sans compte');
assert.equal(await con.locator('#s-dsi').inputValue(), SERVICE_ACCOUNT, 'l’adresse du compte reste enregistrée');
step('A bis. plan Z : compte allumé (clé, test de connexion, collecte, quatre gestes), puis recoupé ; l’adresse reste enregistrée');

// ======================= B. Un document d'avant 0.8 à mettre à niveau =======================
const oldId = await api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name: 'Supervision DSI (ancienne version)' } });
// Ce que créait l'ancienne console : quatre tables (sans Depots), une page par table, la clé dans Reglages, un formulaire publié sur Fiches.
await api(`/docs/${oldId}/apply`, { method: 'POST', body: [
  ['AddTable', 'Fiches', ['DocId', 'Source', 'RecuLe', 'Fiche'].map(id => ({ id, type: 'Text' }))],
  ['AddTable', 'Politique', ['Cle', 'Valeur'].map(id => ({ id, type: 'Text' }))],
  ['AddTable', 'Alertes', ['Cle', 'VueLe', 'Ignoree'].map(id => ({ id, type: 'Text' }))],
  ['AddTable', 'Reglages', ['Cle', 'Valeur'].map(id => ({ id, type: 'Text' }))],
  // Deux copies numérotées par Grist : une vide (à supprimer), une avec une ligne (jamais supprimée).
  ['AddTable', 'Depots2', ['DocId'].map(id => ({ id, type: 'Text' }))],
  ['AddTable', 'Fiches2', ['DocId'].map(id => ({ id, type: 'Text' }))]] });
await api(`/docs/${oldId}/tables/Fiches2/records`, { method: 'POST', body: { records: [{ fields: { DocId: 'à garder' } }] } });
await api(`/docs/${oldId}/tables/Reglages/records`, { method: 'POST', body: { records: [{ fields: { Cle: 'apiKey', Valeur: 'ancienne-cle-a-garder' } }, { fields: { Cle: 'gristUrl', Valeur: GRIST } }] } });
await api(`/docs/${oldId}/tables/Fiches/records`, { method: 'POST', body: { records: [{ fields: { DocId: 'docAncien', Source: 'console', RecuLe: new Date().toISOString(), Fiche: JSON.stringify({ docId: 'docAncien', name: 'Fiche gardée', source: 'console' }) } }] } });
const oldTables = (await api(`/docs/${oldId}/tables/_grist_Tables/records`)).records;
const ofiches = oldTables.find(r => r.fields.tableId === 'Fiches').id;
const oform = (await api(`/docs/${oldId}/apply`, { method: 'POST', body: [['CreateViewSection', ofiches, 0, 'form', null, null]] })).retValues[0];
const oshare = (await api(`/docs/${oldId}/apply`, { method: 'POST', body: [['AddRecord', '_grist_Shares', null, { linkId: 'ancien-form', options: JSON.stringify({ publish: true }) }]] })).retValues[0];
const opage = (await api(`/docs/${oldId}/tables/_grist_Pages/records`)).records.find(pg => pg.fields.viewRef === oform.viewRef);
const ot1 = oldTables.find(r => r.fields.tableId === 'Table1').id;
const ocv = (await api(`/docs/${oldId}/apply`, { method: 'POST', body: [['CreateViewSection', ot1, 0, 'custom', null, null]] })).retValues[0];
await api(`/docs/${oldId}/apply`, { method: 'POST', body: [
  ['UpdateRecord', '_grist_Pages', opage.id, { shareRef: oshare }],
  ['UpdateRecord', '_grist_Views_section', oform.sectionRef, { shareOptions: JSON.stringify({ form: true, publish: true }) }],
  ['UpdateRecord', '_grist_Views', oform.viewRef, { name: 'Formulaire des probes' }],
  ['UpdateRecord', '_grist_Views_section', ocv.sectionRef, { title: 'Ground Control', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: `${FILES}/console/public/widget.html`, access: 'full', pluginId: '', sectionId: '' }) }) }],
  ['UpdateRecord', '_grist_Views', ocv.viewRef, { name: 'Ground Control' }]] });
console.log('  B. barre de gauche au départ :', (await leftBar(oldId)).join(' | '));
const old = { docId: oldId, viewRef: ocv.viewRef };
({ page, con } = await openConsole(old));
await con.getByRole('button', { name: 'Ajouter Depots' }).waitFor({ timeout: 30000 });
await con.getByText('seule Depots manque').waitFor();
await shot(page, 'migre-depart');
step('B. ancienne version : « Ajouter Depots » (et pas « Créer les tables »), rien n’est recréé');
await con.getByRole('button', { name: 'Ajouter Depots' }).click();
await con.locator('#upgrade').waitFor({ timeout: 30000 });
await page.setViewportSize({ width: 1440, height: 1400 });
await shot(page, 'migre-liste');
// 1. Dépublier l'ancien formulaire (sa page part avec).
await con.getByRole('button', { name: 'Dépublier l’ancien formulaire' }).click();
await con.getByRole('button', { name: 'Dépublier l’ancien formulaire' }).waitFor({ state: 'detached', timeout: 20000 });
// 2. La clé : montrée, copiée, puis effacée.
await con.getByRole('button', { name: 'Voir la clé pour la copier, puis l’effacer' }).click();
await con.locator('.key-reveal code', { hasText: 'ancienne-cle-a-garder' }).waitFor();
await shot(page, 'migre-cle');
await con.getByRole('button', { name: 'J’ai copié la clé, l’effacer' }).click();
await con.locator('.key-reveal').waitFor({ state: 'detached', timeout: 20000 });
// La clé reste utilisable dans l'onglet (plan Z) ; sans le compte, son état n'est pas affiché.
// 3. Ranger ce qui reste.
const tidyBtn = con.getByRole('button', { name: 'Ranger', exact: true });
if (await tidyBtn.count()) { await tidyBtn.click(); await tidyBtn.waitFor({ state: 'detached', timeout: 20000 }); }
await con.locator('#upgrade').waitFor({ state: 'detached', timeout: 20000 });
await shot(page, 'migre-fini');
await page.setViewportSize({ width: 1440, height: 900 });
const barB = await leftBar(oldId);
console.log('  B. barre de gauche après la mise à niveau :', barB.join(' | '));
assert.deepEqual(barB.filter(n => n !== 'Fiches2'), ['Ground Control', 'Dépôt des fiches'], 'barre de gauche rangée');
const tablesB = await tableIds(oldId);
assert.ok(!tablesB.includes('Depots2'), 'la copie vide Depots2 est supprimée');
assert.ok(tablesB.includes('Table1'), 'Table1 porte le widget de la console : gardée');
assert.ok(tablesB.includes('Fiches2'), 'une copie qui contient des lignes est gardée');
console.log('  B. tables restantes :', tablesB.join(' | '));
for (const tb of ['Fiches', 'Depots', 'Politique', 'Alertes', 'Reglages']) assert.ok((await tableIds(oldId)).includes(tb), `table ${tb} gardée`);
assert.equal((await api(`/docs/${oldId}/tables/Fiches/records`)).records.length, 1, 'la fiche est gardée');
assert.ok(!JSON.stringify(await api(`/docs/${oldId}/tables/Reglages/records`)).includes('ancienne-cle-a-garder'), 'clé effacée du document');
const oldKey = await shareKeyOf(page, 'ancien-form');
const post = await fetch(`${GRIST}/o/${org.domain}/api/s/${oldKey}/tables/Fiches/records`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records: [{ fields: { DocId: 'x' } }] }) });
assert.ok(!post.ok, `ancien formulaire fermé (${post.status})`);
step(`B. mise à niveau en une liste : ancien formulaire fermé (${post.status}), clé copiée puis effacée, barre rangée ; tables et fiches gardées`);

console.log(problems.length ? `\nProblèmes dans la console du navigateur :\n${problems.join('\n')}` : '\nAucune erreur dans la console du navigateur.');
console.log(`Captures : ${SHOTS}`);
await browser.close(); files.close();
assert.deepEqual(problems, []);
