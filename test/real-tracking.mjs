// Essai réel n°3 : le suivi en temps réel. Un vrai Grist à deux utilisateurs (propriétaire + compte d'inventaire), la vraie collecte par l'API avec la clé du compte,
// puis on casse le suivi de toutes les façons possibles et on vérifie ce que la console en dit, dans le vrai widget (vrai grist-plugin-api.js), sans recharger la page.
// Prérequis : le Grist à authentification par en-tête de test/real-acl.mjs (port 8485). Les pages sont servies par l'essai (test/csp-files.mjs).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { planBlindRules } from '../probe/acl.js';
import { restGrist } from '../console/collector.mjs';
import { createGristBackend } from '../console/public/backend-grist.js';
import { tracking, PROBE_VERSION } from '../shared/tracking.js';
import { policyHash } from '../shared/policy-url.js';
import { mergePolicy } from '../shared/rules.js';

const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
// Les pages, avec leur politique de sécurité (la console appelle le Grist d'essai sans clé : il faut son origine dans connect-src).
const { serveFiles } = await import('./csp-files.mjs');
const filesServer = process.env.GC_URL ? null : await serveFiles({ port: Number(process.env.FILES_PORT || 8790), gristOrigin: new URL(GRIST).origin });
const FILES = process.env.GC_URL || filesServer.url;
const OWNER = 'owner@test.gouv.fr', SERVICE = 'inventaire@test.gouv.fr';
const step = msg => console.log(`✓ ${msg}`);
const wait = ms => new Promise(r => setTimeout(r, ms));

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

const owner = await userClient(OWNER), service = await userClient(SERVICE);
const org = (await owner.api('/orgs')).find(o => o.domain) || (await owner.api('/orgs'))[0];
// Un espace neuf : le compte n'y hérite d'aucun droit (un accès hérité de l'espace survit au retrait de l'accès au document, constaté).
const wsId = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Suivi ${Date.now()}` } });
const ws = { id: wsId };
const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));
const probeOptions = access => JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: `${FILES}/probe/index.html?grist=${encodeURIComponent(GRIST)}&share=cle`, access, pluginId: '', sectionId: '' }) });

// Un document « installé » comme le fait la probe : une table de données, la probe en widget, les deux règles du compte, le compte invité en lecteur.
const RUN = `#${Date.now().toString(36)}`; // les documents d'essais précédents restent dans ce Grist : on ne compte que ceux de cet essai
async function installed(name, { probe = true, rules = true } = {}) {
  const id = await owner.api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name: `${name} ${RUN}` } });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Titre', type: 'Text' }]]] });
  let section = null;
  if (probe) {
    const tableRef = flat(await owner.api(`/docs/${id}/tables/_grist_Tables/records`)).find(t => t.tableId === 'Notes').id;
    const res = await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['CreateViewSection', tableRef, 0, 'custom', null, null]] });
    section = res.retValues[0].sectionRef;
    await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', section, { title: 'Probe Major Tom', options: probeOptions('full') }]] });
  }
  if (rules) {
    const plan = planBlindRules(flat(await owner.api(`/docs/${id}/tables/_grist_ACLResources/records`)), flat(await owner.api(`/docs/${id}/tables/_grist_ACLRules/records`)), SERVICE);
    await owner.api(`/docs/${id}/apply`, { method: 'POST', body: plan.actions });
  }
  await owner.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers' } } } });
  return { id, section };
}

// Le document de la DSI : la console en widget, ses tables, la clé du compte d'inventaire dans les réglages.
const dsiId = await owner.api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name: 'Supervision DSI (suivi)' } });
const dsiGrist = restGrist({ api: `${GRIST}/api`, docId: dsiId, key: owner.key });
const backend = createGristBackend({ grist: dsiGrist });
await backend.prepare();
await backend.saveSettings({ gristUrl: GRIST });
{
  const tableRef = flat(await owner.api(`/docs/${dsiId}/tables/_grist_Tables/records`)).find(t => t.tableId === 'Fiches').id;
  const res = await owner.api(`/docs/${dsiId}/apply`, { method: 'POST', body: [['CreateViewSection', tableRef, 0, 'custom', null, null]] });
  await owner.api(`/docs/${dsiId}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', res.retValues[0].sectionRef, { title: 'Ground Control', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: `${FILES}/console/public/widget.html`, access: 'full', pluginId: '', sectionId: '' }) }) }]] });
  var consoleView = res.retValues[0].viewRef;
}
step('document de la DSI préparé (tables, réglages, widget de la console)');

const docs = {
  ok: await installed('Suivi OK'),
  removed: await installed('Probe retirée'),
  disabled: await installed('Probe désactivée'),
  trash: await installed('Mis à la corbeille'),
  deleted: await installed('Supprimé'),
  revoked: await installed('Accès retiré'),
  editor: await installed('Compte éditeur'),
  owner: await installed('Compte propriétaire'),
  noSee: await installed('Règle de lecture retirée'),
  noHide: await installed('Règle de masquage retirée'),
  never: await installed('Jamais installé', { probe: false, rules: false }),
  outdated: await installed('Probe ancienne'),
};
await wait(6000); // Grist garde les droits en mémoire 5 secondes

// Une fiche de probe pour chaque document qui a une probe, comme le dépôt du formulaire (ligne de Depots). Le dépôt réel par formulaire est couvert par test/real-grist.mjs.
const policy = mergePolicy({});
const probeFiche = (docId, over = {}) => ({ version: 1, docId, name: null, collectedAt: new Date().toISOString(), collectedBy: 'probe', widgets: null, lastAction: { n: 0 }, probeVersion: PROBE_VERSION, policyHash: policyHash(policy), ...over });
// Les probes déposent dans la table Depots (formulaire public), sans champ Source.
const deposit = fiches => owner.api(`/docs/${dsiId}/apply`, { method: 'POST', body: [['BulkAddRecord', 'Depots', fiches.map(() => null), { DocId: fiches.map(f => f.docId), RecuLe: fiches.map(f => f.collectedAt), Fiche: fiches.map(f => JSON.stringify(f)) }]] });
await deposit(Object.entries(docs).filter(([k]) => k !== 'never').map(([k, d]) => probeFiche(d.id, k === 'outdated' ? { probeVersion: '0.5.0' } : {})));

// Première collecte : tout est en ordre.
const first = await backend.collect(null, { apiKey: service.key });
const state = (data, d) => { const f = data.docs.find(x => x.docId === d.id); return f ? tracking(f, data.policy, Date.now(), policyHash(data.policy)) : null; };
for (const k of ['ok', 'removed', 'disabled', 'trash', 'deleted', 'revoked', 'editor', 'owner', 'noSee', 'noHide']) assert.equal(state(first, docs[k]).state, 'ok', `${k} suivi avant les changements`);
assert.equal(state(first, docs.never).state, 'account-open', 'compte invité sans règles : il lit les données');
assert.equal(state(first, docs.outdated).state, 'outdated');
assert.equal(first.docs.find(f => f.docId === docs.ok.id).account.role, 'viewers');
step('1re collecte avec la clé du compte : 10 documents suivis, compte sans règles et probe ancienne signalés');

// La console, ouverte dans le vrai Grist : elle doit voir les changements sans qu'on recharge la page.
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 }, extraHTTPHeaders: { 'X-Forwarded-User': OWNER } });
const pluginSource = await (await fetch(`${GRIST}/grist-plugin-api.js`)).text();
await ctx.route('https://docs.getgrist.com/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: pluginSource }));
const problems = [];
const page = await ctx.newPage();
page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource.*(404|401|403)/.test(m.text())) problems.push(`console: ${m.text().slice(0, 160)}`); });
await page.addInitScript(() => { try { localStorage.setItem('gc_lang', 'fr'); } catch {} });
await page.goto(`${GRIST}/o/${org.domain}/doc/${dsiId}/p/${consoleView}`);
await page.waitForTimeout(2000); await page.keyboard.press('Escape');
const con = page.frameLocator('iframe').first();
await con.getByRole('button', { name: /Probes/ }).click();
await con.locator('section[data-group="ok"] tr[data-track="ok"]').first().waitFor({ timeout: 30000 });
const okBefore = await con.locator('section[data-group="ok"] tr.row').count();
step(`console ouverte dans le vrai Grist : ${okBefore} documents « suivis »`);

// On casse tout.
await owner.api(`/docs/${docs.removed.id}/apply`, { method: 'POST', body: [['RemoveViewSection', docs.removed.section]] });
await owner.api(`/docs/${docs.disabled.id}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', docs.disabled.section, { options: probeOptions('read table') }]] });
await owner.api(`/docs/${docs.trash.id}/remove`, { method: 'POST' });
await owner.api(`/docs/${docs.deleted.id}`, { method: 'DELETE' });
await owner.api(`/docs/${docs.revoked.id}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: null } } } });
await owner.api(`/docs/${docs.editor.id}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'editors' } } } });
await owner.api(`/docs/${docs.owner.id}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'owners' } } } });
for (const [k, pred] of [['noSee', r => /^\+R/.test(r.permissionsText)], ['noHide', r => /^-R/.test(r.permissionsText)]]) {
  const rules = flat(await owner.api(`/docs/${docs[k].id}/tables/_grist_ACLRules/records`)).filter(r => r.memo && pred(r));
  await owner.api(`/docs/${docs[k].id}/apply`, { method: 'POST', body: rules.map(r => ['RemoveRecord', '_grist_ACLRules', r.id]) });
}
await wait(6000);
step('changements faits par le propriétaire : probe retirée, probe passée en « lecture de la table », corbeille, suppression, accès retiré, rôles éditeur et propriétaire, règles retirées');

// La collecte suivante (le collecteur ou le bouton) : chaque cas doit être reconnu.
const second = await backend.collect(null, { apiKey: service.key });
const expected = { ok: 'ok', removed: 'removed', disabled: 'disabled', trash: 'trash', deleted: 'deleted', revoked: 'account-lost', editor: 'ok', owner: 'account-open', noSee: 'account-open', noHide: 'account-open', never: 'account-open', outdated: 'outdated' };
const seen = {};
for (const [k, want] of Object.entries(expected)) { seen[k] = state(second, docs[k])?.state; }
console.log('  états après la 2e collecte :', JSON.stringify(seen));
assert.deepEqual(seen, expected);
const alertsOf = k => second.alerts.filter(a => a.docId === docs[k].id).map(a => `${a.rule}${a.params.variant ? `/${a.params.variant}` : ''}:${a.severity}`);
const checks = {
  removed: 'probe-removed:warn', disabled: 'probe-disabled:warn', trash: 'doc-gone/trash:warn', deleted: 'doc-gone/deleted:warn', revoked: 'account-lost/refused:warn',
  editor: 'account-role:warn', owner: 'account-role:critical', noSee: 'account-rules/none:critical', noHide: 'account-rules/hide-missing:critical', never: 'account-rules/hide-missing:critical', outdated: 'probe-outdated/version:info',
};
for (const [k, a] of Object.entries(checks)) assert.ok(alertsOf(k).includes(a), `${k} : ${a} attendu, vu ${alertsOf(k).join(', ')}`);
// La probe de l'essai est servie en http://localhost (hôte hors liste) : seules les alertes du suivi comptent ici.
assert.deepEqual(alertsOf('ok').filter(a => !a.startsWith('widget-')), []);
step('2e collecte : les 11 cas reconnus, chacun avec son alerte (et rien sur le document resté en ordre)');
// Constat : sans sa règle de lecture des règles, le compte voit une liste VIDE (200) — d'où « aucune règle visible », et non « tout va bien ».
console.log('  règle de lecture retirée -> règles vues par le compte :', JSON.stringify(second.docs.find(f => f.docId === docs.noSee.id).account.rules));

// Le document accès retiré : la probe dépose encore (le document vit) -> toujours « accès retiré », avec la preuve de la probe.
await deposit([probeFiche(docs.revoked.id)]);

// La console ouverte se met à jour toute seule (relecture toutes les 30 s).
await con.locator('section[data-group="act"] tr[data-track="removed"]').first().waitFor({ timeout: 45000 });
const grid = {};
for (const st of ['removed', 'disabled', 'trash', 'deleted', 'account-lost', 'account-open', 'outdated']) grid[st] = await con.locator(`tr[data-track="${st}"]`, { hasText: RUN }).count();
console.log('  console (sans rechargement) :', JSON.stringify(grid));
assert.deepEqual(grid, { removed: 1, disabled: 1, trash: 1, deleted: 1, 'account-lost': 1, 'account-open': 4, outdated: 1 });
await page.waitForTimeout(500);
await page.setViewportSize({ width: 1500, height: 2000 }); await page.waitForTimeout(500);
await page.screenshot({ path: '/tmp/shots/real-tracking-probes.png' }).catch(() => {});
step('console : la vue Probes s’est mise à jour d’elle-même avec les 7 états');

await con.locator('tr[data-track="account-lost"]', { hasText: RUN }).first().click();
await con.locator('#drawer').getByText('Accès retiré').first().waitFor();
await con.locator('#drawer').screenshot({ path: '/tmp/shots/real-tracking-drawer.png' }).catch(() => {});
await con.getByRole('button', { name: /Alertes/ }).first().click();
await con.getByText('Grist refuse l’accès au compte d’inventaire').first().waitFor();
await con.getByText('La règle qui masque les données au compte d’inventaire manque').first().waitFor();
await con.getByText('Le document est à la corbeille').first().waitFor();
await con.locator('#view').screenshot({ path: '/tmp/shots/real-tracking-alerts.png', fullPage: true }).catch(() => {});
step('console : fiche et alertes lisibles');

// Le document revient de la corbeille : il sort de « disparu » à la collecte suivante.
await owner.api(`/docs/${docs.trash.id}/unremove`, { method: 'POST' });
await wait(1000);
const third = await backend.collect(null, { apiKey: service.key });
assert.equal(state(third, docs.trash).state, 'ok');
step('document restauré : de nouveau suivi à la collecte suivante');

console.log(problems.length ? `\nProblèmes dans la console du navigateur :\n${problems.join('\n')}` : '\nAucune erreur dans la console du navigateur.');
await browser.close(); filesServer?.close();
assert.deepEqual(problems, []);
