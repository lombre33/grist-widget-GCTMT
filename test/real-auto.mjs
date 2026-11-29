// Essai réel n°4 (0.9) : tout ce qui remonte automatiquement, dans un vrai Grist à plusieurs utilisateurs, avec le vrai grist-plugin-api.js.
//  - la probe, ouverte par le propriétaire : « Activer l'inventaire » pose aussi l'exception « colonne d'adresses », et la probe voit seule le public en écriture ;
//  - la collecte avec la clé du compte : public (lecteur / éditeur) vu sans clé, adresses de la table d'appairage relues par le compte, adresses citées, propriétaire personnel ;
//  - la console ouverte : elle voit d'elle-même, sans clé, un public retiré et un document supprimé ;
//  - l'écoute en direct : auteur et heure d'un changement de structure et de règles, corbeille vue aussitôt ;
//  - le compte de service natif de Grist ;
//  - jamais une donnée : la ligne « confidentielle » n'apparaît dans aucune fiche ni aucun événement.
// Prérequis : le Grist de test/explore-pistes.mjs (port 8485, GRIST_ENABLE_SERVICE_ACCOUNTS=true) et Playwright.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serveFiles } from './csp-files.mjs';
import { planBlindRules, EMAIL_RULE_MARK } from '../probe/acl.js';
import { restGrist } from '../console/collector.mjs';
import { createGristBackend } from '../console/public/backend-grist.js';
import { collectDoc, makeApiFetch, makeAnonFetch } from '../console/collect.mjs';
import { runListener } from '../console/listener.mjs';
import { createServiceAccount } from '../console/service-account.mjs';
import { tracking } from '../shared/tracking.js';
import { policyHash } from '../shared/policy-url.js';

const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
const FILES_PORT = Number(process.env.FILES_PORT || 8789);
const FILES = `http://localhost:${FILES_PORT}`;
const RUN = Date.now().toString(36);
const OWNER = 'owner@test.gouv.fr', SERVICE = 'inventaire@test.gouv.fr', ALICE = `alice-${RUN}@test.gouv.fr`, PAUL = `paul-${RUN}@test.gouv.fr`;
const SECRET = 'donnée confidentielle';
const step = msg => console.log(`✓ ${msg}`);
const wait = ms => new Promise(r => setTimeout(r, ms));
const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));

async function userClient(email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  const withCookie = (path, init = {}) => fetch(`${GRIST}${path}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  const api = async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(`${GRIST}/api${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`${email} ${method} ${path} -> ${r.status} ${await r.text()}`);
    return r.json();
  };
  return { api, key };
}

const owner = await userClient(OWNER), service = await userClient(SERVICE), alice = await userClient(ALICE), paul = await userClient(PAUL);
const org = (await owner.api('/orgs')).find(o => o.domain) || (await owner.api('/orgs'))[0];
const wsId = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Auto ${RUN}` } });

const files = await serveFiles({ port: FILES_PORT, gristOrigin: new URL(GRIST).origin });

const probeUrl = `${FILES}/probe/index.html?grist=${encodeURIComponent(GRIST)}&share=cle&account=${encodeURIComponent(SERVICE)}`;
const addWidget = async (docId, tableId, url, title) => {
  const tableRef = flat(await owner.api(`/docs/${docId}/tables/_grist_Tables/records`)).find(t => t.tableId === tableId).id;
  const res = await owner.api(`/docs/${docId}/apply`, { method: 'POST', body: [['CreateViewSection', tableRef, 0, 'custom', null, null]] });
  await owner.api(`/docs/${docId}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', res.retValues[0].sectionRef, { title, options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url, access: 'full', pluginId: '', sectionId: '' }) }) }]] });
  return res.retValues[0];
};
const newDoc = async (name, client = owner, ws = wsId) => {
  const id = await client.api(`/workspaces/${ws}/docs`, { method: 'POST', body: { name: `${name} ${RUN}` } });
  await client.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Texte', type: 'Text' }]]] });
  await client.api(`/docs/${id}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: SECRET } }] } });
  return id;
};
const blind = async (id, email = SERVICE, client = owner) => {
  const plan = planBlindRules(flat(await client.api(`/docs/${id}/tables/_grist_ACLResources/records`)), flat(await client.api(`/docs/${id}/tables/_grist_ACLRules/records`)), email);
  await client.api(`/docs/${id}/apply`, { method: 'POST', body: plan.actions });
};
const share = (id, users, client = owner) => client.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users } } });

// ---------- Les documents ----------
// 1. Règles avancées avec table d'appairage, et une règle qui cite deux adresses. La probe y est posée ; les règles du compte seront posées PAR la probe.
const dAttr = await newDoc('Appairage');
await owner.api(`/docs/${dAttr}/apply`, { method: 'POST', body: [['AddTable', 'Equipes', [{ id: 'Courriel', type: 'Text' }, { id: 'Equipe', type: 'Text' }, { id: 'Remarque', type: 'Text' }]]] });
await owner.api(`/docs/${dAttr}/tables/Equipes/records`, { method: 'POST', body: { records: [
  { fields: { Courriel: 'alice@ministere.gouv.fr', Equipe: 'RH', Remarque: `${SECRET} 1` } },
  { fields: { Courriel: 'bob@prestataire.fr', Equipe: 'Achats', Remarque: `${SECRET} 2` } },
] } });
await owner.api(`/docs/${dAttr}/apply`, { method: 'POST', body: [
  ['AddRecord', '_grist_ACLResources', -1, { tableId: '*', colIds: '*' }],
  ['AddRecord', '_grist_ACLResources', -2, { tableId: 'Notes', colIds: '*' }],
  ['AddRecord', '_grist_ACLRules', null, { resource: -1, userAttributes: JSON.stringify({ name: 'Equipe', tableId: 'Equipes', lookupColId: 'Courriel', charId: 'Email' }) }],
  ['AddRecord', '_grist_ACLRules', null, { resource: -2, aclFormula: "user.Equipe.Equipe == 'RH'", permissionsText: '+R', rulePos: 1 }],
  ['AddRecord', '_grist_ACLRules', null, { resource: -2, aclFormula: "user.Email in ['chef@ministere.gouv.fr', 'externe@cabinet-conseil.fr']", permissionsText: 'all', rulePos: 2 }],
] });
const probeView = (await addWidget(dAttr, 'Notes', probeUrl, 'Probe Major Tom')).viewRef;
await share(dAttr, { [SERVICE]: 'viewers', [ALICE]: 'editors' });
// 2. Public en écriture, 3. public en lecture, 4. à supprimer, 5. à mettre à la corbeille pendant l'écoute.
const dPubE = await newDoc('Public écriture'); await blind(dPubE); await share(dPubE, { [SERVICE]: 'viewers', 'everyone@getgrist.com': 'editors' });
const dPubV = await newDoc('Public lecture'); await blind(dPubV); await share(dPubV, { [SERVICE]: 'viewers', 'everyone@getgrist.com': 'viewers' });
const dDel = await newDoc('À supprimer'); await blind(dDel); await share(dDel, { [SERVICE]: 'viewers' });
const dTrash = await newDoc('Corbeille pendant l’écoute'); await blind(dTrash); await share(dTrash, { [SERVICE]: 'viewers', [ALICE]: 'editors' });
// 6. Dans l'espace personnel de Paul.
const persoOrg = (await paul.api('/orgs')).find(o => o.owner);
const [persoWs] = await paul.api(`/orgs/${persoOrg.id}/workspaces`);
const dPerso = await newDoc('Perso', paul, persoWs.id); await blind(dPerso, SERVICE, paul); await share(dPerso, { [SERVICE]: 'viewers' }, paul);
step('documents créés : appairage + adresses citées, public écriture, public lecture, à supprimer, corbeille, espace personnel');

// ---------- La probe, ouverte par le propriétaire dans le vrai Grist ----------
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const problems = [];
const pluginSource = await (await fetch(`${GRIST}/grist-plugin-api.js`)).text();
const context = async email => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, extraHTTPHeaders: { 'X-Forwarded-User': email } });
  await ctx.route('https://docs.getgrist.com/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: pluginSource }));
  await ctx.addInitScript(() => { try { localStorage.setItem('gc_lang', 'fr'); } catch {} });
  return ctx;
};
const watch = page => {
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource.*(404|401|403)/.test(m.text())) problems.push(`console: ${m.text().slice(0, 200)}`); });
};
// Grist peut ouvrir une bulle d'accueil par-dessus la page : on la ferme comme le ferait la personne.
const open = async (ctx, url) => { const page = await ctx.newPage(); watch(page); await page.goto(url); await page.waitForTimeout(2000); await page.keyboard.press('Escape'); await page.waitForTimeout(300); return page; };
const ownerCtx = await context(OWNER);
{
  const page = await open(ownerCtx, `${GRIST}/o/${org.domain}/doc/${dAttr}/p/${probeView}`);
  const probe = page.frameLocator('iframe').first();
  await probe.getByRole('tab', { name: 'Installation' }).click({ timeout: 30000 });
  await probe.getByText('Lire la table d’appairage des règles d’accès').waitFor({ timeout: 20000 });
  await probe.getByText(/2 adresses lues dans Equipes/).waitFor();
  await probe.getByRole('button', { name: 'Activer l’inventaire' }).click();
  await probe.getByText('Le compte d’inventaire relit cette colonne d’adresses à chaque collecte, et seulement elle.').waitFor({ timeout: 20000 });
  await page.screenshot({ path: '/tmp/shots/real-auto-probe.png' }).catch(() => {});
  await page.close();
}
const rulesAfter = flat(await owner.api(`/docs/${dAttr}/tables/_grist_ACLRules/records`));
const resAfter = flat(await owner.api(`/docs/${dAttr}/tables/_grist_ACLResources/records`));
const exc = rulesAfter.find(r => r.memo === EMAIL_RULE_MARK);
assert.ok(exc, 'exception posée par la probe');
assert.deepEqual(resAfter.find(r => r.id === exc.resource), { id: exc.resource, tableId: 'Equipes', colIds: 'Courriel' });
step('probe (vrai Grist, propriétaire) : « Activer l’inventaire » pose les deux règles ET l’exception sur Equipes.Courriel');

// La probe d'un document public en écriture : elle le voit seule (appel anonyme depuis son cadre) et le montre au propriétaire.
{
  const view = (await addWidget(dPubE, 'Notes', probeUrl, 'Probe Major Tom')).viewRef;
  const page = await open(ownerCtx, `${GRIST}/o/${org.domain}/doc/${dPubE}/p/${view}`);
  const probe = page.frameLocator('iframe').first();
  await probe.getByRole('tab', { name: 'Alertes' }).click({ timeout: 30000 });
  await probe.getByText('Le document est ouvert au public (Éditeur).').first().waitFor({ timeout: 30000 }).catch(async e => { await page.screenshot({ path: '/tmp/shots/real-auto-probe-public.png' }); throw e; });
  await page.close();
}
step('probe (vrai Grist) : un public en écriture est vu sans clé et affiché au propriétaire');
await wait(5500);

// ---------- Le document de la DSI et la collecte avec la clé du compte ----------
const dsiId = await owner.api(`/workspaces/${wsId}/docs`, { method: 'POST', body: { name: `Supervision DSI ${RUN}` } });
const backend = createGristBackend({ grist: restGrist({ api: `${GRIST}/api`, docId: dsiId, key: owner.key }) });
await backend.prepare();
await backend.saveSettings({ gristUrl: GRIST });
const consoleView = (await addWidget(dsiId, 'Fiches', `${FILES}/console/public/widget.html`, 'Ground Control')).viewRef;
const first = await backend.collect(null, { apiKey: service.key });
const ficheOf = (data, id) => data.docs.find(f => f.docId === id);
const fa = ficheOf(first, dAttr);
assert.deepEqual(fa.attributeUsers?.[0]?.emails, ['alice@ministere.gouv.fr', 'bob@prestataire.fr']);
assert.equal(fa.attributeUsers[0].via, 'account');
assert.deepEqual(fa.ruleEmails, ['chef@ministere.gouv.fr', 'externe@cabinet-conseil.fr']);
assert.deepEqual(fa.account.rules.emailColumns, [{ tableId: 'Equipes', colId: 'Courriel' }]);
assert.equal(ficheOf(first, dPubE).publicAccess.role, 'editors');
assert.equal(ficheOf(first, dPubV).publicAccess.role, 'viewers');
assert.equal(ficheOf(first, dDel).publicAccess.state, 'private');
assert.equal(ficheOf(first, dPerso).personalOwner?.name, PAUL.split('@')[0]);
const alertsOf = id => first.alerts.filter(a => a.docId === id).map(a => `${a.rule}:${a.severity}${a.params.email ? `:${a.params.email}` : ''}`);
assert.ok(alertsOf(dPubE).includes('public-link:critical'));
assert.ok(alertsOf(dPubV).includes('public-link:warn'));
for (const e of ['bob@prestataire.fr', 'externe@cabinet-conseil.fr']) assert.ok(alertsOf(dAttr).includes(`external-guest:warn:${e}`), `${e} externe`);
const fichesText = JSON.stringify(flat(await owner.api(`/docs/${dsiId}/tables/Fiches/records`)));
assert.ok(!fichesText.includes('confidentielle') && !fichesText.includes('CENSORED') && !fichesText.includes('Achats'), 'aucune donnée dans les fiches');
step('collecte (clé du compte) : appairage relu par le compte, adresses citées, public lecture/écriture, propriétaire personnel, alertes ; aucune donnée');

// ---------- La console ouverte : public retiré et document supprimé, vus sans clé ----------
await share(dPubE, { 'everyone@getgrist.com': null });
await owner.api(`/docs/${dDel}`, { method: 'DELETE' });
await wait(5500);
const consoleCtx = await context(OWNER);
const cpage = await open(consoleCtx, `${GRIST}/o/${org.domain}/doc/${dsiId}/p/${consoleView}`);
const con = cpage.frameLocator('iframe').first();
await con.getByRole('button', { name: /Probes/ }).click({ timeout: 30000 });
// La vérification part 3 secondes après l'ouverture ; la relecture des tables, toutes les 30 secondes.
await con.locator('tr[data-track="deleted"]', { hasText: 'À supprimer' }).first().waitFor({ timeout: 60000 });
await con.getByText(/Accès public et suppressions vérifiés sans clé depuis cette console/).waitFor();
const after = await backend.load();
assert.equal(ficheOf(after, dPubE).publicAccess.state, 'private', 'public retiré vu sans clé');
assert.equal(ficheOf(after, dDel).gone.status, 'deleted');
assert.equal(after.alerts.some(a => a.docId === dPubE && a.rule === 'public-link'), false);
step('console (vrai Grist, sans clé) : public retiré et document supprimé repérés seuls, alerte « public » levée');

// ---------- L'écoute en direct ----------
const listening = await runListener({ docUrl: `${GRIST}/o/${org.domain}/doc/${dsiId}`, key: owner.key, serviceKey: service.key, docs: [dAttr, dTrash], log: m => console.log(`  [écoute] ${m}`), refreshDelay: 1500 });
await wait(3000);
assert.equal(listening.sockets.size, 2);
await alice.api(`/docs/${dAttr}/apply`, { method: 'POST', body: [['AddVisibleColumn', 'Notes', 'Montant', { type: 'Numeric' }]] });
await alice.api(`/docs/${dAttr}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: `${SECRET} écrite pendant l’écoute` } }] } });
await owner.api(`/docs/${dAttr}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_ACLRules', rulesAfter.find(r => r.aclFormula === "user.Equipe.Equipe == 'RH'").id, { permissionsText: '+CRUD' }]] });
await owner.api(`/docs/${dTrash}/remove`, { method: 'POST' });
await wait(9000);
await listening.stop();
const events = flat(await owner.api(`/docs/${dsiId}/tables/Evenements/records`));
console.log('  événements :', JSON.stringify(events.map(e => [e.Type, e.Auteur, e.Detail])));
assert.ok(events.some(e => e.DocId === dAttr && e.Type === 'structure' && e.Auteur === ALICE && e.Detail.includes('AddColumn Notes.Montant')), 'changement de structure par Alice');
// Constat : un changement de règles n'arrive pas comme un message au compte (lecteur), Grist recharge le document : « reload », sans auteur.
assert.ok(events.some(e => e.DocId === dAttr && (e.Type === 'reload' || e.Type === 'rules')), 'changement de règles vu (rechargement)');
assert.ok(events.some(e => e.DocId === dTrash && e.Type === 'gone' && e.Detail === 'trash'), 'corbeille vue aussitôt');
assert.equal(events.filter(e => e.DocId === dAttr && e.Type === 'structure').length, 1, 'un seul événement pour la colonne, aucun pour la ligne de données');
assert.ok(!JSON.stringify(events).includes('confidentielle'));
const live = await backend.load();
assert.ok(ficheOf(live, dAttr).collectedAt > ficheOf(first, dAttr).collectedAt, 'fiche relue après le changement');
assert.equal(ficheOf(live, dTrash).gone.status, 'trash');
step('écoute en direct : auteur et heure des changements de structure et de règles, corbeille vue aussitôt, fiche relue, aucune donnée');

// La console ouverte montre l'activité du document (relecture des tables toutes les 30 secondes).
await con.getByRole('button', { name: /Documents/ }).first().click();
await con.locator('tr.row', { hasText: `Appairage ${RUN}` }).first().click({ timeout: 45000 });
await con.locator('#drawer').getByText('Activité en direct').waitFor({ timeout: 45000 });
await con.locator('#drawer').getByText(ALICE).first().waitFor();
await con.locator('#drawer').screenshot({ path: '/tmp/shots/real-auto-drawer.png' }).catch(() => {});
await con.locator('#drawer').getByRole('tab', { name: /Accès/ }).click();
await con.locator('#drawer').getByText('Adresses citées dans les règles').waitFor();
await con.locator('#drawer').getByText(/relues par le compte d’inventaire/).waitFor();
await con.locator('#drawer').screenshot({ path: '/tmp/shots/real-auto-access.png' }).catch(() => {});
step('console : activité en direct, adresses citées et adresses relues par le compte affichées');

// ---------- Compte de service natif ----------
const sa = await createServiceAccount({ gristUrl: GRIST, userKey: owner.key, label: `inventaire-${RUN}`, days: 30 });
assert.match(sa.login, /@serviceaccounts\.invalid$/);
const dNat = await newDoc('Compte natif'); await blind(dNat, sa.login); await share(dNat, { [sa.login]: 'viewers' });
await wait(5500);
const nat = await collectDoc(makeApiFetch({ baseUrl: GRIST, apiKey: sa.key }), { doc: { id: dNat, name: 'Compte natif' }, workspace: { name: 'x' }, org: { name: org.name, domain: org.domain }, accountEmail: sa.login, anonFetch: makeAnonFetch({ baseUrl: GRIST }) });
assert.equal(nat.account.role, 'viewers');
assert.equal(nat.account.rules.complete, true);
assert.ok((nat.tables || []).some(t => t.id === 'Notes'));
assert.ok(!JSON.stringify(nat).includes('confidentielle'));
step(`compte de service natif créé (${sa.login.slice(0, 8)}…) : invité en lecteur, aveugle, collecte complète`);

const tr = tracking(ficheOf(live, dAttr), live.policy, Date.now(), policyHash(live.policy));
assert.notEqual(tr.state, 'account-open');
await browser.close(); files.close();
console.log(problems.length ? `\nProblèmes dans la console du navigateur :\n${problems.join('\n')}` : '\nAucune erreur dans la console du navigateur.');
assert.deepEqual(problems, []);
