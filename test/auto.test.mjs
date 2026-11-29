// Ce qui remonte tout seul (0.9) : accès public vu sans clé, adresses des règles, table d'appairage relue par le compte, propriétaire d'un espace personnel, écoute en direct.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emailsFromRules, publicFromAnonymous } from '../shared/fiche.js';
import { evaluate, publicRoleOf } from '../shared/rules.js';
import { mergedFiche } from '../shared/snapshot.js';
import { planBlindRules, blindRulesStatus, planEmailRulesRemoval, EMAIL_RULE_MARK, RULE_MARK } from '../probe/acl.js';
import { collectDoc, checkPublic, makeAnonFetch } from '../console/collect.mjs';
import { classifyActions, wsUrlFor } from '../console/listener.mjs';
import { expiryDate, createServiceAccount } from '../console/service-account.mjs';
import { createGristBackend } from '../console/public/backend-grist.js';
import { makeFakeDoc } from './fake-doc.mjs';
import { readPublicAccess } from '../probe/collect.js';

const SERVICE = 'inventaire@dsi.gouv.fr';

test('adresses citées dans les formules, sans le compte ni les adresses publiques', () => {
  const rules = [
    { aclFormula: "user.Email == 'inventaire@dsi.gouv.fr' and rec.id > 0" },
    { aclFormula: "user.Email in ['Chef@Ministere.gouv.fr', 'adjoint@ministere.gouv.fr']" },
    { aclFormula: "user.Email == 'everyone@getgrist.com'" },
    { aclFormula: "user.Access in [EDITOR]" },
    { userAttributes: '{}' },
  ];
  assert.deepEqual(emailsFromRules(rules, [SERVICE]), ['adjoint@ministere.gouv.fr', 'chef@ministere.gouv.fr']);
});

test('réponse anonyme : public lecteur, public éditeur, privé, supprimé', () => {
  assert.deepEqual(publicFromAnonymous(200, { access: 'viewers' }, 'T'), { state: 'public', role: 'viewers', checkedAt: 'T' });
  assert.equal(publicFromAnonymous(200, { access: 'editors' }).role, 'editors');
  assert.equal(publicFromAnonymous(403, null).state, 'private');
  assert.equal(publicFromAnonymous(404, null).state, 'gone');
  assert.equal(publicFromAnonymous(500, null).state, 'unknown');
});

test('alerte « public » sans liste des personnes : critique en écriture, avertissement en lecture', () => {
  const base = { docId: 'd1', widgets: [], tables: [], missing: ['access'] };
  const editors = evaluate({ ...base, publicAccess: { state: 'public', role: 'editors', checkedAt: 'T' } });
  assert.equal(editors.find(a => a.rule === 'public-link').severity, 'critical');
  const viewers = evaluate({ ...base, publicAccess: { state: 'public', role: 'viewers', checkedAt: 'T' } });
  assert.equal(viewers.find(a => a.rule === 'public-link').severity, 'warn');
  assert.equal(evaluate({ ...base, publicAccess: { state: 'private', role: null } }).some(a => a.rule === 'public-link'), false);
  assert.equal(publicRoleOf({ access: { users: [], publicRole: 'viewers' }, publicAccess: { state: 'private' } }), 'viewers', 'la liste des personnes passe avant');
});

test('les adresses citées dans les règles comptent comme personnes désignées (invité externe)', () => {
  const alerts = evaluate({ docId: 'd', widgets: [], ruleEmails: ['x@prestataire.fr', 'a@ministere.gouv.fr'] });
  assert.deepEqual(alerts.filter(a => a.rule === 'external-guest').map(a => a.params.email), ['x@prestataire.fr']);
});

test('fusion : la vérification du public la plus récente l’emporte, les événements suivent', () => {
  const m = mergedFiche({
    console: { docId: 'd', publicAccess: { state: 'private', checkedAt: '2026-11-29T10:00:00Z' } },
    probe: { docId: 'd', collectedAt: 'x', publicAccess: { state: 'public', role: 'editors', checkedAt: '2026-11-29T11:00:00Z' } },
    events: [{ at: 'T', type: 'rules', by: 'a@b.fr' }],
  });
  assert.equal(m.publicAccess.role, 'editors');
  assert.equal(m.events.length, 1);
});

// ---------- Exception « colonne d'adresses » ----------
const flatPlan = actions => {
  // Applique le plan à des tables en mémoire (ressources négatives remplacées) pour vérifier l'état obtenu.
  const resources = [{ id: 1, tableId: '*', colIds: '*' }]; const rules = [];
  const map = new Map(); let next = 10, nextRule = 100;
  for (const [, table, id, fields] of actions) {
    if (table === '_grist_ACLResources') { const real = next++; map.set(id, real); resources.push({ id: real, ...fields }); }
    else rules.push({ id: nextRule++, ...fields, resource: map.get(fields.resource) ?? fields.resource });
  }
  return { resources, rules };
};

test('la probe ajoute l’exception sur la seule colonne d’adresses, sans en faire une ressource à masquer', () => {
  const { actions } = planBlindRules([{ id: 1, tableId: '*', colIds: '*' }], [], SERVICE, { emailColumns: [{ tableId: 'Equipes', colId: 'Courriel' }] });
  const exc = actions.filter(a => a[1] === '_grist_ACLRules' && a[3].memo === EMAIL_RULE_MARK);
  assert.equal(exc.length, 1);
  assert.equal(exc[0][3].permissionsText, '+R');
  assert.equal(exc[0][3].aclFormula, `user.Email == '${SERVICE}'`);
  const state = flatPlan(actions);
  const status = blindRulesStatus(state.resources, state.rules, SERVICE);
  assert.equal(status.complete, true, 'l’exception ne casse pas « règles complètes »');
  assert.deepEqual(status.emailColumns.map(({ tableId, colId }) => [tableId, colId]), [['Equipes', 'Courriel']]);
  assert.deepEqual(planBlindRules(state.resources, state.rules, SERVICE, { emailColumns: [{ tableId: 'Equipes', colId: 'Courriel' }] }).actions, [], 'rien à refaire');
  assert.deepEqual(planEmailRulesRemoval(state.resources, state.rules, SERVICE), [['BulkRemoveRecord', '_grist_ACLRules', [state.rules.find(r => r.memo === EMAIL_RULE_MARK).id]]]);
});

test('sur une colonne qui porte déjà une règle, l’exception passe devant la règle qui masque', () => {
  const resources = [{ id: 1, tableId: '*', colIds: '*' }, { id: 2, tableId: 'Equipes', colIds: 'Courriel' }];
  const rules = [{ id: 5, resource: 2, aclFormula: 'user.Access == EDITOR', permissionsText: '+R', rulePos: 3 }];
  const { actions } = planBlindRules(resources, rules, SERVICE, { emailColumns: [{ tableId: 'Equipes', colId: 'Courriel' }] });
  const onCol = actions.filter(a => a[1] === '_grist_ACLRules' && a[3].resource === 2);
  const hide = onCol.find(a => a[3].memo === RULE_MARK); const exc = onCol.find(a => a[3].memo === EMAIL_RULE_MARK);
  assert.ok(hide && exc);
  assert.ok(exc[3].rulePos < hide[3].rulePos && hide[3].rulePos < 3, `exception ${exc[3].rulePos} < masque ${hide[3].rulePos} < règle existante 3`);
});

test('pas d’exception sur une table de métadonnées ni sur plusieurs colonnes', () => {
  const { actions } = planBlindRules([], [], SERVICE, { emailColumns: [{ tableId: '_grist_ACLRules', colId: 'x' }, { tableId: 'T', colId: 'a,b' }, { tableId: 'T', colId: '*' }] });
  assert.equal(actions.some(a => a[3]?.memo === EMAIL_RULE_MARK), false);
});

// ---------- Collecte ----------
function fakeApi({ withException = true, hide = true } = {}) {
  const resources = [{ id: 1, tableId: '*', colIds: '*' }, { id: 2, tableId: '*SPECIAL', colIds: 'AccessRules' }, { id: 3, tableId: 'Equipes', colIds: 'Courriel' }];
  const rules = [
    ...(hide ? [{ id: 10, resource: 1, aclFormula: `user.Email == '${SERVICE}' and rec.id > 0`, permissionsText: '-R', memo: RULE_MARK, rulePos: 1 }] : []),
    { id: 11, resource: 2, aclFormula: `user.Email == '${SERVICE}'`, permissionsText: '+R', memo: RULE_MARK, rulePos: 1 },
    ...(withException ? [{ id: 12, resource: 3, aclFormula: `user.Email == '${SERVICE}'`, permissionsText: '+R', memo: EMAIL_RULE_MARK, rulePos: 1 }] : []),
    { id: 13, resource: 1, userAttributes: JSON.stringify({ name: 'Equipe', tableId: 'Equipes', lookupColId: 'Courriel', charId: 'Email' }) },
    { id: 14, resource: 1, aclFormula: "user.Email == 'chef@ministere.gouv.fr'", permissionsText: 'all', rulePos: 2 },
  ];
  const rec = rows => ({ records: rows.map(({ id, ...fields }) => ({ id, fields })) });
  const calls = [];
  const fetchJson = async path => {
    calls.push(path);
    if (path.endsWith('/access')) return { users: [{ email: SERVICE, access: 'viewers' }], personal: true };
    if (path.endsWith('/tables')) return { tables: [{ id: 'Equipes' }] };
    if (path.endsWith('/columns')) return { columns: [{ id: 'Courriel' }, { id: 'Equipe' }] };
    if (path.endsWith('/_grist_ACLResources/records')) return rec(resources);
    if (path.endsWith('/_grist_ACLRules/records')) return rec(rules);
    if (path.endsWith('/Equipes/records')) return rec([{ id: 1, Courriel: 'Alice@ministere.gouv.fr', Equipe: 'CENSORED' }, { id: 2, Courriel: 'bob@prestataire.fr', Equipe: 'CENSORED' }]);
    if (path.endsWith('/states')) return { states: [{ n: 4, h: 'x' }] };
    if (/_grist_/.test(path)) return { records: [] };
    throw Object.assign(new Error('403'), { status: 403 });
  };
  return { fetchJson, calls };
}

test('collecte : adresses de la table d’appairage relues par le compte, adresses citées, public, propriétaire personnel', async () => {
  const { fetchJson } = fakeApi();
  const anon = async path => { assert.match(path, /^\/o\/docs-7\/api\/docs\/D1$/); return { status: 200, body: { access: 'editors' } }; };
  const fiche = await collectDoc(fetchJson, { doc: { id: 'D1', name: 'Doc' }, workspace: { name: 'Home' }, org: { name: 'Personal', domain: 'docs-7', owner: { name: 'Paul Martin', id: 7 } }, accountEmail: SERVICE, anonFetch: anon });
  assert.deepEqual(fiche.attributeUsers[0].emails, ['alice@ministere.gouv.fr', 'bob@prestataire.fr']);
  assert.equal(fiche.attributeUsers[0].via, 'account');
  assert.ok(!JSON.stringify(fiche).includes('CENSORED'), 'seule la colonne d’adresses est gardée');
  assert.deepEqual(fiche.ruleEmails, ['chef@ministere.gouv.fr']);
  assert.equal(fiche.publicAccess.role, 'editors');
  assert.deepEqual(fiche.personalOwner, { name: 'Paul Martin' });
  assert.deepEqual(fiche.account.rules.emailColumns, [{ tableId: 'Equipes', colId: 'Courriel' }]);
});

test('collecte : sans exception, ou sans masquage complet, la table d’appairage n’est pas lue', async () => {
  for (const opts of [{ withException: false }, { hide: false }]) {
    const { fetchJson, calls } = fakeApi(opts);
    const fiche = await collectDoc(fetchJson, { doc: { id: 'D1' }, workspace: {}, org: {}, accountEmail: SERVICE });
    assert.equal(fiche.attributeUsers, null);
    assert.equal(calls.some(c => c.endsWith('/Equipes/records')), false, JSON.stringify(opts));
  }
});

test('appel anonyme : pas d’en-tête Authorization ni de cookie', async () => {
  let seen;
  const anon = makeAnonFetch({ baseUrl: 'grist.exemple.fr/', fetchFn: async (url, init) => { seen = { url, init }; return { status: 403, ok: false }; } });
  const pub = await checkPublic(anon, { docId: 'D1', orgDomain: 'dsi' }, 'T');
  assert.equal(seen.url, 'https://grist.exemple.fr/o/dsi/api/docs/D1');
  assert.equal(seen.init.credentials, 'omit');
  assert.equal(seen.init.headers.Authorization, undefined);
  assert.deepEqual(pub, { state: 'private', role: null, checkedAt: 'T' });
  const failing = makeAnonFetch({ baseUrl: 'https://x', fetchFn: async () => { throw new Error('réseau'); } });
  assert.equal(await checkPublic(failing, { docId: 'D1' }), null);
});

test('probe : le public lu sur l’adresse de l’API du widget, sans jeton', async () => {
  let url, init;
  const r = await readPublicAccess(async (u, i) => { url = u; init = i; return { status: 200, ok: true, json: async () => ({ access: 'viewers' }) }; }, 'https://g.fr/o/dsi/api/docs/abc', 'T');
  assert.equal(url, 'https://g.fr/o/dsi/api/docs/abc');
  assert.equal(init.credentials, 'omit');
  assert.equal(r.role, 'viewers');
});

// ---------- Console : vérification continue ----------
test('console : vérification sans clé, seuls les changements sont écrits, suppression vue', async () => {
  const doc = makeFakeDoc();
  const answers = { A: 403, B: 200, C: 404 };
  const fetchFn = async url => { const id = url.split('/').pop(); const status = answers[id]; return { status, ok: status === 200, json: async () => ({ access: 'editors' }) }; };
  const b = createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } }, fetchFn });
  await b.prepare(); await b.saveSettings({ gristUrl: 'https://grist.exemple.fr' });
  const fiche = id => JSON.stringify({ docId: id, name: id, collectedAt: '2026-11-29T10:00:00Z', widgets: [] });
  await doc.applyUserActions([['BulkAddRecord', 'Fiches', [null, null, null], { DocId: ['A', 'B', 'C'], Source: ['console', 'console', 'console'], RecuLe: ['x', 'x', 'x'], Fiche: ['A', 'B', 'C'].map(fiche) }]]);
  const r1 = await b.checkPublicAll({ now: '2026-11-29T11:00:00Z' });
  assert.deepEqual(r1, { checked: 3, changed: 3 });
  const state = await b.load();
  const by = id => state.docs.find(f => f.docId === id);
  assert.equal(by('B').publicAccess.role, 'editors');
  assert.equal(by('A').publicAccess.state, 'private');
  assert.equal(by('C').gone.status, 'deleted');
  assert.ok(state.alerts.some(a => a.docId === 'B' && a.rule === 'public-link' && a.severity === 'critical'));
  const r2 = await b.checkPublicAll({ now: '2026-11-29T11:05:00Z' });
  assert.deepEqual(r2, { checked: 2, changed: 0 }, 'le supprimé n’est plus vérifié, rien n’a changé');
  assert.equal(state.lastPublicCheck.checked, 3);
});

test('console : les événements de l’écoute sont rattachés à leur document', async () => {
  const doc = makeFakeDoc();
  const b = createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } } });
  await b.prepare();
  await doc.applyUserActions([['BulkAddRecord', 'Fiches', [null], { DocId: ['A'], Source: ['console'], RecuLe: ['x'], Fiche: [JSON.stringify({ docId: 'A' })] }]]);
  assert.equal((await b.load()).listening, false);
  await b.addEvents([{ DocId: 'A', Le: '2026-11-29T12:00:00Z', Type: 'rules', Auteur: 'alice@x.fr', Detail: 'ACLRules' }, { DocId: 'A', Le: '2026-11-29T12:01:00Z', Type: 'structure', Auteur: 'bob@x.fr', Detail: 'AddTable T' }]);
  const s = await b.load();
  assert.equal(s.listening, true);
  assert.deepEqual(s.docs[0].events.map(e => e.type), ['structure', 'rules'], 'le plus récent d’abord');
});

// ---------- Écoute en direct ----------
test('écoute : type de changement, sans valeur, et options de widget ignorées', () => {
  assert.equal(classifyActions([['UpdateRecord', '_grist_Views_section', 3, { options: '{}' }]]), null, 'la probe qui écrit ses options');
  assert.equal(classifyActions([['BulkAddRecord', '_grist_ACLRules', [1], {}]]).type, 'rules');
  const s = classifyActions([['AddColumn', 'Notes', 'Montant', { type: 'Numeric' }], ['AddRecord', '_grist_Tables_column', 9, { colId: 'Montant' }]]);
  assert.equal(s.type, 'structure');
  assert.equal(s.detail, 'AddColumn Notes.Montant');
  assert.equal(classifyActions([['AddRecord', '_grist_Views_section', 4, { parentKey: 'custom' }]]).type, 'widgets');
  assert.equal(classifyActions([['UpdateRecord', '_grist_Shares', 1, { options: '' }]]).type, 'share');
  assert.equal(classifyActions([['AddRecord', 'Notes', 5, { Texte: 'secret' }]]), null, 'une action de données (ne devrait pas arriver) ne donne rien');
  assert.ok(!JSON.stringify(classifyActions([['RenameTable', 'A', 'B'], ['UpdateRecord', '_grist_Tables', 1, { tableId: 'B' }]])).includes('secret'));
});

test('écoute : adresse du WebSocket avec l’organisation', () => {
  assert.match(wsUrlFor('https://grist.numerique.gouv.fr/', 'dsi'), /^wss:\/\/grist\.numerique\.gouv\.fr\/o\/dsi\/\?clientId=&counter=0&newClient=1&browserSettings=/);
  assert.match(wsUrlFor('http://localhost:8485', null), /^ws:\/\/localhost:8485\/\?/);
});

// ---------- Compte de service natif ----------
test('compte de service : date d’expiration bornée, requête et refus lisibles', async () => {
  assert.equal(expiryDate(365, new Date('2026-11-29T00:00:00Z')), '2027-11-29');
  assert.equal(expiryDate(99999, new Date('2026-01-01T00:00:00Z')).slice(0, 4), '2035');
  let seen;
  const sa = await createServiceAccount({ gristUrl: 'https://g.fr/', userKey: 'k', fetchFn: async (url, init) => { seen = { url, init }; return { ok: true, status: 200, text: async () => JSON.stringify({ id: 3, login: 'u@serviceaccounts.invalid', key: 'K', expiresAt: '2027-01-01T00:00:00Z' }) }; } });
  assert.equal(seen.url, 'https://g.fr/api/service-accounts');
  assert.equal(JSON.parse(seen.init.body).label, 'inventaire-dsi');
  assert.equal(sa.login, 'u@serviceaccounts.invalid');
  await assert.rejects(createServiceAccount({ gristUrl: 'https://g.fr', userKey: 'k', fetchFn: async () => ({ ok: false, status: 404, text: async () => '' }) }), /GRIST_ENABLE_SERVICE_ACCOUNTS/);
});

test('probe : l’heure d’une vérification ne déclenche pas de nouveau dépôt, son résultat oui', async () => {
  const { ficheHash } = await import('../probe/persist.js');
  const a = { docId: 'd', publicAccess: { state: 'private', role: null, checkedAt: '1' }, attributeUsers: [{ table: 'E', emails: ['a@b.fr'], readAt: '1' }] };
  assert.equal(ficheHash(a), ficheHash({ ...a, publicAccess: { ...a.publicAccess, checkedAt: '2' }, attributeUsers: [{ ...a.attributeUsers[0], readAt: '2' }] }));
  assert.notEqual(ficheHash(a), ficheHash({ ...a, publicAccess: { state: 'public', role: 'editors', checkedAt: '2' } }));
});
