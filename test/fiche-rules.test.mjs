import test from 'node:test';
import assert from 'node:assert/strict';
import { widgetsFromSections, accessFromDocAccess, accessFromViewAs, aclFromTables, sharesFromTable, buildFiche, columnsToRecords } from '../shared/fiche.js';
import { evaluate, hostMatches, urlIsUnpinned, DEFAULT_POLICY, mergePolicy } from '../shared/rules.js';

const cv = o => JSON.stringify({ customView: JSON.stringify(o) });

test('widgetsFromSections lit l’adresse, l’hôte et l’accès dans le JSON imbriqué', () => {
  const w = widgetsFromSections(
    [{ id: 5, parentKey: 'custom', parentId: 2, tableRef: 1, title: 'Score', options: cv({ url: 'http://x.example.io/w', access: 'full', mode: 'url' }) }, { id: 6, parentKey: 'record', parentId: 2, tableRef: 1 }],
    [{ id: 2, name: 'Tri' }], [{ id: 1, tableId: 'Candidats' }]);
  assert.equal(w.length, 1);
  assert.deepEqual([w[0].host, w[0].protocol, w[0].access, w[0].page, w[0].table], ['x.example.io', 'http:', 'full', 'Tri', 'Candidats']);
});

test('accès : le partage public ne devient pas une personne', () => {
  const a = accessFromDocAccess({ users: [{ email: 'a@x.gouv.fr', access: 'owners' }, { email: 'everyone@getgrist.com', access: 'editors' }] });
  assert.equal(a.publicRole, 'editors');
  assert.deepEqual(a.users.map(u => u.email), ['a@x.gouv.fr']);
});

test('accès hérité plafonné par maxInheritedRole', () => {
  const a = accessFromDocAccess({ maxInheritedRole: 'viewers', users: [{ email: 'p@x.gouv.fr', access: null, parentAccess: 'owners' }] });
  assert.equal(a.users[0].role, 'viewers');
  assert.equal(a.users[0].source, 'inherited');
});

test('usersForViewAs : le niveau du public vient de l’utilisateur inconnu', () => {
  const a = accessFromViewAs({ users: [{ email: 'a@x.gouv.fr', access: 'owners' }], exampleUsers: [{ email: 'unknown@example.com', access: 'viewers' }] });
  assert.equal(a.publicRole, 'viewers');
});

test('règles avancées et partages : le linkId n’est pas gardé', () => {
  const acl = aclFromTables([{ id: 1, tableId: 'T', colIds: '*' }], [{ resource: 1, aclFormula: 'user.Email == "a"', permissionsText: '-R' }, { userAttributes: '{"name":"x"}' }]);
  assert.equal(acl.rules.length, 1); assert.equal(acl.userAttributes, 1);
  const shares = sharesFromTable([{ label: 'Form', linkId: 'SECRET', options: '{"publish":true}' }]);
  assert.deepEqual(shares, [{ label: 'Form', published: true }]);
  assert.ok(!JSON.stringify(shares).includes('SECRET'));
});

test('buildFiche : les parties illisibles sont listées dans missing', () => {
  const f = buildFiche({ docId: 'd', tables: [{ tableId: 'A', columns: 2 }, { tableId: 'GristHidden_x', columns: 1 }], widgets: [] });
  assert.deepEqual(f.tables, [{ id: 'A', columns: 2 }]);
  assert.ok(f.missing.includes('access') && f.missing.includes('acl') && !f.missing.includes('widgets'));
});

test('columnsToRecords convertit les colonnes du plugin en lignes', () => {
  assert.deepEqual(columnsToRecords({ id: [1, 2], a: ['x', 'y'] }), [{ id: 1, a: 'x' }, { id: 2, a: 'y' }]);
  assert.deepEqual(columnsToRecords(null), []);
});

test('hostMatches : un point en tête couvre les sous-domaines', () => {
  assert.ok(hostMatches('a.exemple.fr', ['.exemple.fr']));
  assert.ok(hostMatches('exemple.fr', ['exemple.fr']));
  assert.ok(!hostMatches('evilexemple.fr', ['.exemple.fr']));
  assert.ok(!hostMatches(null, ['exemple.fr']));
});

test('urlIsUnpinned : jsdelivr sans version, raw GitHub sur main', () => {
  assert.ok(urlIsUnpinned('https://cdn.jsdelivr.net/gh/a/b/index.html'));
  assert.ok(!urlIsUnpinned('https://cdn.jsdelivr.net/gh/a/b@1.2.0/index.html'));
  assert.ok(urlIsUnpinned('https://raw.githubusercontent.com/a/b/main/x.html'));
});

const base = { docId: 'd', widgets: [], access: { users: [{ email: 'a@x.gouv.fr', role: 'owners' }, { email: 'b@x.gouv.fr', role: 'owners' }], publicRole: null }, shares: [], missing: [] };

test('evaluate : document propre, aucune alerte', () => {
  assert.deepEqual(evaluate(base, DEFAULT_POLICY), []);
});

test('evaluate : widget HTTP hors liste en accès complet, tri critique d’abord', () => {
  const f = { ...base, widgets: [{ title: 'W', page: 'P', url: 'http://evil.io/w', host: 'evil.io', protocol: 'http:', access: 'full' }] };
  const a = evaluate(f, DEFAULT_POLICY);
  assert.deepEqual(a.map(x => x.rule).sort(), ['widget-full-untrusted', 'widget-insecure-url']);
  assert.ok(a.every(x => x.severity === 'critical'));
});

test('evaluate : lien public en édition est critique, en lecture suit la politique', () => {
  const edit = evaluate({ ...base, access: { ...base.access, publicRole: 'editors' } }, DEFAULT_POLICY);
  assert.equal(edit[0].severity, 'critical');
  const view = evaluate({ ...base, access: { ...base.access, publicRole: 'viewers' } }, DEFAULT_POLICY);
  assert.equal(view[0].severity, 'warn');
});

test('evaluate : invité externe, sauf le compte de la DSI', () => {
  const f = { ...base, access: { ...base.access, users: [...base.access.users, { email: 'x@gmail.com', role: 'viewers' }, { email: 'inventaire@dsi.fr', role: 'viewers' }] } };
  const a = evaluate(f, { ...DEFAULT_POLICY, dsiAccountEmail: 'inventaire@dsi.fr' });
  assert.deepEqual(a.filter(x => x.rule === 'external-guest').map(x => x.params.email), ['x@gmail.com']);
});

test('evaluate : une règle désactivée ne produit rien', () => {
  const policy = mergePolicy({ rules: { 'public-link': { enabled: false, severity: 'warn' } } });
  assert.deepEqual(evaluate({ ...base, access: { ...base.access, publicRole: 'editors' } }, policy), []);
});

test('evaluate : inactif au-delà du seuil, collecte partielle', () => {
  const old = new Date(Date.now() - 400 * 864e5).toISOString();
  const a = evaluate({ ...base, updatedAt: old, missing: ['acl'] }, DEFAULT_POLICY);
  assert.deepEqual(a.map(x => x.rule).sort(), ['inactive', 'partial-collect']);
});

test('la probe : son adresse (clé du formulaire, politique) n’entre pas dans la fiche', async () => {
  const { probeUrl } = await import('../shared/fiche.js');
  assert.equal(probeUrl('https://lombre33.github.io/grist-widget-GCTMT/probe/index.html?grist=https%3A%2F%2Fg&share=cle&policy=xxxx'), 'https://lombre33.github.io/grist-widget-GCTMT/probe/index.html');
  assert.equal(probeUrl('https://x.example/probe/index.html'), null, 'sans paramètre de probe ce n’est pas la nôtre');
  assert.equal(probeUrl('https://x.example/autre/index.html?share=1'), null);
  const custom = JSON.stringify({ url: 'https://h.example/probe/index.html?console=https%3A%2F%2Fc&key=secret', access: 'full' });
  const [w] = widgetsFromSections([{ id: 1, parentKey: 'custom', parentId: 1, tableRef: 1, title: 'probe', options: JSON.stringify({ customView: custom }) }], [{ id: 1, name: 'P' }], [{ id: 1, tableId: 'T' }]);
  assert.equal(w.probe, true);
  assert.ok(!JSON.stringify(w).includes('secret') && !w.url.includes('?'));
});
