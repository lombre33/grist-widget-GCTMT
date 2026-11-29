import test from 'node:test';
import assert from 'node:assert/strict';
import { planBlindRules, blindRulesStatus, ruleFormulas, validAccountEmail, RULE_MARK } from '../probe/acl.js';
import { collect, dateLastAction, docIdFromBase, docIdFromToken, readAccessBySession, parseAccessImport } from '../probe/collect.js';

const EMAIL = 'inventaire@dsi.gouv.fr';
const defaults = { resources: [{ id: 1, tableId: '*', colIds: '*' }], rules: [{ id: 1, resource: 1, aclFormula: '', permissionsText: '+CRUDS', rulePos: 1 }] };

test('adresse du compte : refuse ce qui casserait la formule', () => {
  assert.ok(validAccountEmail(EMAIL));
  for (const bad of ['', 'a', "a'b@x.fr", 'a@x', 'a b@x.fr', 'a"@x.fr']) assert.ok(!validAccountEmail(bad), bad);
  assert.throws(() => planBlindRules([], [], "x' or 1=1 --@a.fr"));
});

test('planBlindRules : deux règles, avant la règle par défaut, la ressource spéciale est créée', () => {
  const { actions, status } = planBlindRules(defaults.resources, defaults.rules, EMAIL);
  assert.equal(status.complete, false);
  const rules = actions.filter(a => a[1] === '_grist_ACLRules');
  assert.equal(rules.length, 2);
  assert.deepEqual(rules.map(r => r[3].permissionsText), ['-R', '+R']);
  assert.ok(rules[0][3].rulePos < defaults.rules[0].rulePos, 'passe avant la règle par défaut');
  assert.equal(rules[0][3].aclFormula, ruleFormulas(EMAIL).hideRows);
  assert.match(rules[0][3].aclFormula, /rec\.id > 0/);
  const res = actions.filter(a => a[1] === '_grist_ACLResources');
  assert.equal(res.length, 1);
  assert.deepEqual([res[0][3].tableId, res[0][3].colIds], ['*SPECIAL', 'AccessRules']);
  assert.ok(res[0][2] < 0 && rules[1][3].resource === res[0][2], 'la règle reprend l’identifiant temporaire');
  assert.ok(rules.every(r => r[3].memo === RULE_MARK));
});

test('planBlindRules : idempotent, ne propose rien quand tout est en place', () => {
  const first = planBlindRules(defaults.resources, defaults.rules, EMAIL).actions;
  // On rejoue les actions dans un document simulé.
  const resources = [...defaults.resources, { id: 2, tableId: '*SPECIAL', colIds: 'AccessRules' }];
  const rules = [...defaults.rules];
  first.filter(a => a[1] === '_grist_ACLRules').forEach((a, i) => rules.push({ id: 10 + i, ...a[3], resource: a[3].resource < 0 ? 2 : a[3].resource }));
  assert.equal(blindRulesStatus(resources, rules, EMAIL).complete, true);
  assert.deepEqual(planBlindRules(resources, rules, EMAIL).actions, []);
});

test('planBlindRules : ne complète que la règle manquante', () => {
  const resources = [...defaults.resources, { id: 2, tableId: '*SPECIAL', colIds: 'AccessRules' }];
  const rules = [...defaults.rules, { id: 5, resource: 2, aclFormula: ruleFormulas(EMAIL).seeRules, permissionsText: '+R', rulePos: 1, memo: RULE_MARK }];
  const { actions, status } = planBlindRules(resources, rules, EMAIL);
  assert.deepEqual([status.hideRows, status.seeRules], [false, true]);
  assert.equal(actions.length, 1);
  assert.equal(actions[0][3].permissionsText, '-R');
});

test('docIdFromBase', () => {
  assert.equal(docIdFromBase('https://g.example/api/docs/abc123'), 'abc123');
  assert.equal(docIdFromBase('http://localhost:8484/o/docs/api/docs/abc123'), 'abc123', "l'organisation peut s'appeler docs");
});
test('docIdFromToken : l\'identifiant complet est dans le jeton', () => {
  const jwt = `x.${Buffer.from(JSON.stringify({ docId: 'abcdefLONGid' })).toString('base64url')}.y`;
  assert.equal(docIdFromToken(jwt), 'abcdefLONGid');
  assert.equal(docIdFromToken('pas-un-jeton'), null);
});

test('dateLastAction : garde la date tant que le numéro ne change pas', () => {
  const a = dateLastAction(null, { n: 5, h: 'x' }, 'T1');
  assert.deepEqual([a.n, a.at, a.first], [5, 'T1', true]);
  assert.equal(dateLastAction(a, { n: 5, h: 'x' }, 'T2'), a);
  const b = dateLastAction(a, { n: 6, h: 'y' }, 'T3');
  assert.deepEqual([b.n, b.at, b.first], [6, 'T3', false]);
});

function fakeGrist(tables, { owner = true } = {}) {
  return { docApi: {
    fetchTable: async name => { if (!tables[name]) throw new Error('refusé'); return tables[name]; },
    getAccessToken: async () => ({ token: 'tok', baseUrl: 'https://g.example/api/docs/doc1' }),
    getDocName: async () => 'Mon document',
  } };
}
const fakeFetch = ({ owner, people = true }) => async url => {
  const route = new URL(url).pathname.split('/doc1')[1];
  if (route === '/usersForViewAs') return owner && people ? { ok: true, json: async () => ({ users: [{ email: 'a@x.gouv.fr', access: 'owners' }], exampleUsers: [] }) } : { ok: false, status: 403 };
  if (route === '/states') return { ok: true, json: async () => ({ states: [{ n: 9, h: 'h9' }] }) };
  if (route === '/webhooks') return owner ? { ok: true, json: async () => ({ webhooks: [] }) } : { ok: false, status: 403 };
  if (route === '/snapshots') return { ok: true, json: async () => ({ snapshots: [{ snapshotId: 'current', lastModified: '2026-11-20T09:00:00.000Z' }] }) };
  return { ok: false, status: 404 };
};
const meta = {
  _grist_Views_section: { id: [1], parentKey: ['custom'], parentId: [1], tableRef: [1], title: ['W'], options: [JSON.stringify({ customView: JSON.stringify({ url: 'https://gristlabs.github.io/x', access: 'full' }) })] },
  _grist_Views: { id: [1], name: ['P'] }, _grist_Tables: { id: [1], tableId: ['T'] },
  _grist_Tables_column: { id: [1, 2], parentId: [1, 1], colId: ['A', 'gristHelper_X'] },
  _grist_ACLResources: { id: [], tableId: [], colIds: [] }, _grist_ACLRules: { id: [], resource: [], aclFormula: [], permissionsText: [], rulePos: [], memo: [] },
  _grist_Shares: { id: [], label: [], options: [] },
};

test('collect (propriétaire) : fiche complète et aucune table de données lue', async () => {
  const read = [];
  const grist = fakeGrist(meta); const orig = grist.docApi.fetchTable;
  grist.docApi.fetchTable = async n => { read.push(n); return orig(n); };
  const { fiche, owner, docId } = await collect({ grist, fetchFn: fakeFetch({ owner: true }) });
  assert.equal(owner, true); assert.equal(docId, 'doc1');
  assert.ok(read.every(n => n.startsWith('_grist_')), `tables lues : ${read}`);
  assert.deepEqual(fiche.tables, [{ id: 'T', columns: 1 }]);
  assert.equal(fiche.widgets[0].host, 'gristlabs.github.io');
  assert.deepEqual(fiche.lastAction, { n: 9, h: 'h9' });
  assert.equal(fiche.collectedBy, 'probe'); assert.deepEqual(fiche.missing, ['access'], 'seule la liste des personnes manque : la console la lit');
});

test('collect (non propriétaire) : accès et règles manquants, le reste est là', async () => {
  const noAcl = { ...meta }; delete noAcl._grist_ACLRules; delete noAcl._grist_ACLResources;
  const { fiche, owner } = await collect({ grist: fakeGrist(noAcl), fetchFn: fakeFetch({ owner: false }) });
  assert.equal(owner, false);
  assert.deepEqual(fiche.missing.sort(), ['access', 'acl']);
  assert.equal(fiche.widgets.length, 1);
});

test('collect : sur Grist, usersForViewAs est refusé au jeton mais le propriétaire se reconnaît à /webhooks', async () => {
  const { fiche, owner, snapshotAt } = await collect({ grist: fakeGrist(meta), fetchFn: fakeFetch({ owner: true, people: false }) });
  assert.equal(owner, true);
  assert.ok(fiche.missing.includes('access'), 'la liste des personnes manque, la console la fournit');
  assert.equal(fiche.acl.rules.length, 0);
  assert.equal(snapshotAt, '2026-11-20T09:00:00.000Z');
});

test('planBlindRules : une règle propre à une table passe avant la règle par défaut, la nôtre doit donc aussi y être (constaté en réel : fuite sinon)', () => {
  const resources = [...defaults.resources, { id: 7, tableId: 'Notes', colIds: '*' }, { id: 8, tableId: 'Notes', colIds: 'Titre' }, { id: 9, tableId: '*SPECIAL', colIds: 'FullCopies' }];
  const rules = [...defaults.rules, { id: 20, resource: 7, aclFormula: 'True', permissionsText: '+R', rulePos: 3 }, { id: 21, resource: 8, aclFormula: 'True', permissionsText: '+R', rulePos: 2 }, { id: 22, resource: 9, aclFormula: 'True', permissionsText: '+R', rulePos: 4 }];
  const { actions, status } = planBlindRules(resources, rules, EMAIL);
  assert.equal(status.hideRows, false);
  const hides = actions.filter(a => a[1] === '_grist_ACLRules' && a[3].permissionsText === '-R');
  assert.deepEqual(hides.map(a => a[3].resource).sort(), [1, 7, 8], 'une règle sur la ressource par défaut, sur la table, sur la colonne');
  assert.equal(hides.length, 3, 'défaut + table + colonne, rien sur *SPECIAL');
  const onTable = hides.find(a => a[3].resource === 7)[3];
  assert.ok(onTable.rulePos < 3, 'avant la règle existante de la table');
  assert.ok(hides.find(a => a[3].resource === 8)[3].rulePos < 2, 'avant la règle existante de la colonne');
});

const ACCESS_BODY = { maxInheritedRole: 'owners', users: [
  { email: 'julie@rh.gouv.fr', name: 'Julie', access: 'owners', parentAccess: 'owners', isMember: true },
  { email: 'stagiaire@gmail.com', name: 'Stagiaire', access: 'viewers', parentAccess: null, isMember: false },
  { email: 'everyone@getgrist.com', name: 'Everyone', access: 'viewers', parentAccess: null }] };

test('personnes : lues avec la session de la personne (cookie), le jeton n’y donne pas droit', async () => {
  const seen = [];
  const fetchFn = async (url, init = {}) => { seen.push([url, init.credentials]); return url.endsWith('/access') ? { ok: true, json: async () => ACCESS_BODY } : fakeFetch({ owner: true })(url, init); };
  const { fiche } = await collect({ grist: fakeGrist(meta), fetchFn });
  assert.equal(fiche.access.via, 'session');
  assert.deepEqual(fiche.access.users.map(u => u.email), ['julie@rh.gouv.fr', 'stagiaire@gmail.com']);
  assert.equal(fiche.access.publicRole, 'viewers');
  assert.ok(!fiche.missing.includes('access'));
  assert.ok(seen.some(([u, c]) => u.endsWith('/access') && c === 'include'), 'la session est envoyée');
});

test('personnes : refus ou liste partielle (un lecteur ne voit que lui) : on garde l’import, sinon rien', async () => {
  const refused = async (url, init) => (url.endsWith('/access') ? { ok: false, status: 401 } : fakeFetch({ owner: true })(url, init));
  const partial = async (url, init) => (url.endsWith('/access') ? { ok: true, json: async () => ({ personal: true, users: [{ email: 'x@y.fr', access: 'viewers' }] }) } : fakeFetch({ owner: true })(url, init));
  for (const fetchFn of [refused, partial]) {
    const bare = await collect({ grist: fakeGrist(meta), fetchFn });
    assert.equal(bare.fiche.access, null);
    assert.ok(bare.accessError);
    const imported = parseAccessImport(JSON.stringify(ACCESS_BODY), new Date('2026-11-28T10:00:00Z'));
    const kept = await collect({ grist: fakeGrist(meta), fetchFn, imported });
    assert.equal(kept.fiche.access.via, 'import');
    assert.equal(kept.fiche.access.importedAt, '2026-11-28T10:00:00.000Z');
  }
});

test('personnes : import manuel, erreurs lisibles', () => {
  assert.equal(parseAccessImport(JSON.stringify(ACCESS_BODY)).users.length, 2);
  assert.throws(() => parseAccessImport('pas du json'), /json/);
  assert.throws(() => parseAccessImport('{"a":1}'), /format/);
  assert.throws(() => parseAccessImport('{"personal":true,"users":[]}'), /partial/);
});

test('table d’appairage des règles : seule la colonne d’adresses est gardée, les autres colonnes ne sortent pas', async () => {
  const attr = JSON.stringify({ name: 'Equipe', tableId: 'Equipes', lookupColId: 'Email', charId: 'Email' });
  const withAttr = { ...meta,
    _grist_ACLResources: { id: [5], tableId: ['*SPECIAL'], colIds: ['UserAttributes'] },
    _grist_ACLRules: { id: [9], resource: [5], aclFormula: [''], permissionsText: [''], rulePos: [1], memo: [''], userAttributes: [attr] },
    Equipes: { id: [1, 2, 3, 4], Email: ['Julie@RH.gouv.fr', 'julie@rh.gouv.fr', 'ext@gmail.com', 'pas un mail'], Equipe: ['RH', 'RH', 'X', 'Y'], Secret: ['s1', 's2', 's3', 's4'] } };
  const read = [];
  const grist = fakeGrist(withAttr); const orig = grist.docApi.fetchTable;
  grist.docApi.fetchTable = async n => { read.push(n); return orig(n); };
  const { fiche } = await collect({ grist, fetchFn: fakeFetch({ owner: true }) });
  assert.deepEqual(read.filter(n => !n.startsWith('_grist_')), ['Equipes'], 'seule la table d’appairage est lue');
  assert.deepEqual(fiche.attributeUsers.map(a => [a.table, a.column, a.emails]), [['Equipes', 'Email', ['julie@rh.gouv.fr', 'ext@gmail.com']]]);
  assert.ok(!JSON.stringify(fiche).includes('Secret') && !JSON.stringify(fiche).includes('s1'), 'les autres colonnes ne sont pas dans la fiche');
  // désactivable par la personne
  read.length = 0;
  const off = await collect({ grist, fetchFn: fakeFetch({ owner: true }), readAttributes: false });
  assert.equal(off.fiche.attributeUsers, null);
  assert.ok(!read.includes('Equipes'));
  // sans règle d'attribut : rien n'est lu
  const none = await collect({ grist: fakeGrist(meta), fetchFn: fakeFetch({ owner: true }) });
  assert.equal(none.fiche.attributeUsers, null);
});

test('table d’appairage : une adresse externe désignée par une règle donne l’alerte « invité externe »', async () => {
  const { evaluate, mergePolicy } = await import('../shared/rules.js');
  const fiche = { docId: 'd', widgets: [], access: { users: [{ email: 'julie@rh.gouv.fr', role: 'owners' }], publicRole: null }, attributeUsers: [{ table: 'Equipes', column: 'Email', emails: ['julie@rh.gouv.fr', 'ext@gmail.com', 'int@rh.gouv.fr'] }] };
  const alerts = evaluate(fiche, mergePolicy({ internalEmailDomains: ['.gouv.fr'] })).filter(a => a.rule === 'external-guest');
  assert.deepEqual(alerts.map(a => [a.params.email, a.params.role]), [['ext@gmail.com', 'rule']]);
});

test('import de la liste : texte copié depuis le visionneur JSON de Firefox (arbre, sans JSON)', () => {
  const tree = [
    'maxInheritedRole:\t"owners"', 'users:', '0:', 'id:\t5', 'name:\t"Antoine"', 'email:\t"antoine@exemple.fr"', 'access:\t"owners"', 'parentAccess:\t"owners"', 'isMember:\ttrue',
    '1:', 'id:\t7', 'name:\t"Camille"', 'email:\t"camille@exemple.fr"', 'access:\tnull', 'parentAccess:\t"editors"', 'isMember:\ttrue',
  ].join('\n');
  const a = parseAccessImport(tree);
  assert.equal(a.users.length, 2);
  assert.equal(a.users[0].email, 'antoine@exemple.fr');
  assert.equal(a.users[0].role, 'owners');
  assert.equal(a.users[1].role, 'editors');
  // JSON précédé d'une ligne parasite
  assert.equal(parseAccessImport('Voici :\n' + JSON.stringify(ACCESS_BODY)).users.length, 2);
  assert.throws(() => parseAccessImport('rien d’utile ici'), /json/);
});

test('dépôt : la table Depots ne reçoit que la fiche, l’ancienne table Fiches garde la source', async () => {
  const { depotFields } = await import('../probe/persist.js');
  const fiche = { docId: 'd1', name: 'N' };
  assert.deepEqual(Object.keys(depotFields('Depots', fiche, 'T')).sort(), ['DocId', 'Fiche', 'RecuLe']);
  assert.equal(depotFields('Fiches', fiche, 'T').Source, 'probe');
});

test('persist : écrit aux deux endroits et relit le plus récent (une option non enregistrée se perd au rechargement)', async () => {
  const { createPersist } = await import('../probe/persist.js');
  const mem = new Map(); const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  let option = null; const grist = { getOption: async () => option, setOption: async (_k, v) => { option = structuredClone(v); } };
  const p = createPersist({ grist, storage });
  assert.equal(await p.write({ name: 'A' }), 'les deux');
  option = null; // Grist recharge le document : le brouillon d'option est perdu
  assert.equal((await p.read()).name, 'A');
  option = { name: 'vieux', _at: '2020-01-01T00:00:00Z' };
  assert.equal((await p.read()).name, 'A', 'le plus récent gagne');
});
