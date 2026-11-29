// Collecte par formule (option A) : la liste blanche des routes, les actions d'installation, la lecture des réponses, le regroupement des appels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedPath, requestFormula, planFormulaSetup, parseFormulaReply, makeFormulaFetch, formulaBase, REQ_TABLE, KEY_TABLE, FORMULA_MARK } from '../console/public/formula-collect.js';
import { collectAll } from '../console/collect.mjs';

test('liste blanche : les routes de la collecte passent, la clé et les autres hôtes non', () => {
  for (const ok of ['/api/orgs', '/api/orgs/3/workspaces', '/api/profile/user', '/api/docs/abc123', '/o/docs/api/docs/abc/access',
    '/o/mon-espace.1/api/docs/abc/states', '/api/docs/abc/webhooks', '/api/docs/abc/tables', '/api/docs/abc/tables/_grist_ACLRules/records', '/api/docs/abc/tables/Notes/columns']) {
    assert.ok(isAllowedPath(ok), ok);
  }
  for (const no of ['/api/profile/apikey', '/api/profile/apikey?x=1', 'https://exemple.invalid/api/orgs', '//exemple.invalid/api/orgs', '/api/orgs/../profile/apikey',
    '/api/docs/abc/sql', '/api/docs/abc/download', '/api/docs/abc/tables/Notes/records?x=1', '/api/service-accounts', '/api/docs/abc/access/../../profile/apikey', '', null]) {
    assert.ok(!isAllowedPath(no), String(no));
  }
});

test('la formule : hôte en dur, même liste blanche, la clé lue dans sa table', () => {
  const f = requestFormula('https://grist.numerique.gouv.fr/o/docs/');
  assert.match(f, /BASE = "https:\/\/grist\.numerique\.gouv\.fr"\n/);
  assert.ok(f.includes(`for r in ${KEY_TABLE}.all`));
  assert.ok(f.includes('re.match(ROUTE, url)'));
  assert.ok(!/method/.test(f), 'jamais autre chose qu’un GET');
  assert.equal(formulaBase('http://localhost:8486/api'), 'http://localhost:8486');
  assert.throws(() => formulaBase('javascript:alert(1)'));
});

test('installation : tables, deux règles devant les autres, la clé remplacée', () => {
  const resources = [{ id: 1, tableId: '*', colIds: '*' }];
  const rules = [{ id: 1, resource: 1, rulePos: 5, aclFormula: 'user.Access == EDITOR', permissionsText: '+S', memo: '' }];
  const actions = planFormulaSetup({ gristUrl: 'https://g.example', apiKey: 'K', tables: ['Fiches'], resources, rules, keyRows: [] });
  assert.deepEqual(actions.filter(a => a[0] === 'AddTable').map(a => a[1]), [KEY_TABLE, REQ_TABLE]);
  const newRules = actions.filter(a => a[0] === 'AddRecord' && a[1] === '_grist_ACLRules').map(a => a[3]);
  const keyRule = newRules.find(r => r.permissionsText === '-CRUD');
  const schemaRule = newRules.find(r => r.permissionsText === '-S');
  assert.equal(keyRule.aclFormula, 'user.Access != OWNER');
  assert.ok(keyRule.resource < 0, 'nouvelle ressource pour la table de la clé');
  assert.equal(schemaRule.resource, 1, 'la règle de structure va sur la ressource par défaut');
  assert.equal(schemaRule.rulePos, 4, 'devant la règle qui autorise les éditeurs');
  assert.ok(newRules.every(r => r.memo === FORMULA_MARK));
  assert.deepEqual(actions.at(-1), ['AddRecord', KEY_TABLE, null, { Cle: 'K' }]);

  // Déjà installée : seule la clé change, l'ancienne est effacée ; une formule d'une autre adresse est réécrite.
  const res2 = [...resources, { id: 2, tableId: KEY_TABLE, colIds: '*' }];
  const rules2 = [...rules, { resource: 2, rulePos: 1, permissionsText: '-CRUD', memo: FORMULA_MARK }, { resource: 1, rulePos: 4, permissionsText: '-S', memo: FORMULA_MARK }];
  const again = planFormulaSetup({ gristUrl: 'https://g.example', apiKey: 'K2', tables: ['Fiches', KEY_TABLE, REQ_TABLE], columns: [{ colId: 'Reponse', formula: requestFormula('https://autre.example') }], resources: res2, rules: rules2, keyRows: [7] });
  assert.deepEqual(again.map(a => a[0]), ['ModifyColumn', 'BulkRemoveRecord', 'AddRecord']);
  assert.deepEqual(again[1], ['BulkRemoveRecord', KEY_TABLE, [7]]);
});

test('réponses : statut et texte, rien tant que le calcul n’est pas fini', () => {
  assert.deepEqual(parseFormulaReply('200 {"a":1}'), { status: 200, text: '{"a":1}' });
  assert.deepEqual(parseFormulaReply('0 Error: REQUEST is not enabled'), { status: 0, text: 'Error: REQUEST is not enabled' });
  assert.equal(parseFormulaReply(null), null);
  assert.equal(parseFormulaReply(['P']), null);
  assert.equal(parseFormulaReply(''), null);
});

// Un faux document : la « formule » répond au tour de lecture suivant, d'après une table de routes.
function fakeDoc(routes, { replyAfter = 1 } = {}) {
  const rows = new Map(); let next = 1; const writes = [];
  return {
    writes,
    docApi: {
      async applyUserActions(actions) {
        writes.push(actions);
        const [a] = actions;
        if (a[0] === 'BulkAddRecord') {
          const ids = a[3].Url.map((url, i) => { const id = next++; rows.set(id, { url, tic: a[3].Tic[i], reads: 0 }); return id; });
          return { retValues: [ids] };
        }
        if (a[0] === 'BulkRemoveRecord') a[2].forEach(id => rows.delete(id));
        return { retValues: [null] };
      },
      async fetchTable() {
        const ids = [...rows.keys()];
        return {
          id: ids,
          Reponse: ids.map(id => {
            const r = rows.get(id); r.reads++;
            if (r.reads < replyAfter) return ['P'];
            const v = routes[r.url];
            return typeof v === 'function' ? v() : v ?? '404 {"error":"absent"}';
          }),
        };
      },
    },
    rows,
  };
}

test('fetch par formule : les appels simultanés partent ensemble, les lignes sont effacées', async () => {
  const doc = fakeDoc({ '/api/orgs': '200 [{"id":1}]', '/api/profile/user': '200 {"email":"x@y.fr"}' }, { replyAfter: 2 });
  const fetchJson = makeFormulaFetch({ docApi: doc.docApi, poll: 1, batchDelay: 1 });
  const [orgs, user] = await Promise.all([fetchJson('/api/orgs'), fetchJson('/api/profile/user')]);
  assert.deepEqual(orgs, [{ id: 1 }]);
  assert.equal(user.email, 'x@y.fr');
  const adds = doc.writes.filter(w => w[0][0] === 'BulkAddRecord');
  assert.equal(adds.length, 1, 'une seule écriture pour les deux appels');
  assert.equal(new Set(adds[0][0][3].Tic).size, 1);
  assert.equal(doc.rows.size, 0, 'lignes effacées');
});

test('fetch par formule : erreurs comme l’appel direct (statut HTTP, REQUEST coupée, route refusée, délai)', async () => {
  const doc = fakeDoc({ '/api/docs/a': '403 {"error":"No view access"}', '/api/docs/b': '0 Error: REQUEST is not enabled', '/api/docs/c': ['E', 'TypeError', 'boom'], '/api/docs/d': () => ['P'] });
  const fetchJson = makeFormulaFetch({ docApi: doc.docApi, poll: 1, batchDelay: 1, timeout: 50 });
  await assert.rejects(fetchJson('/api/docs/a'), e => e.status === 403);
  await assert.rejects(fetchJson('/api/docs/b'), e => e.network && e.formula === 'disabled');
  await assert.rejects(fetchJson('/api/docs/c'), e => e.network && e.formula === 'error' && /boom/.test(e.message));
  await assert.rejects(fetchJson('/api/docs/d'), e => e.formula === 'timeout');
  await assert.rejects(fetchJson('/api/profile/apikey'), e => e.status === 403 && /refusée/.test(e.message));
  assert.equal(doc.writes.filter(w => w[0][0] === 'BulkAddRecord').flatMap(w => w[0][3].Url).includes('/api/profile/apikey'), false, 'une route refusée n’est jamais écrite');
  assert.equal(doc.rows.size, 0);
});

test('fetch par formule : collectAll marche sans changement', async () => {
  const doc = fakeDoc({
    '/api/orgs': '200 [{"id":1,"domain":null,"name":"Org"}]',
    '/api/profile/user': '200 {"email":"inventaire@dsi.gouv.fr"}',
    '/api/orgs/1/workspaces': '200 [{"id":2,"name":"Ws","docs":[{"id":"d1","name":"Doc 1"}]}]',
    '/api/docs/d1/access': '200 {"users":[{"email":"inventaire@dsi.gouv.fr","access":"viewers"}]}',
    '/api/docs/d1/tables': '200 {"tables":[{"id":"Notes"}]}',
    '/api/docs/d1/tables/Notes/columns': '200 {"columns":[{"id":"Texte","fields":{"type":"Text"}}]}',
    '/api/docs/d1/states': '200 {"states":[{"n":3,"h":"x"}]}',
  });
  const r = await collectAll(makeFormulaFetch({ docApi: doc.docApi, poll: 1, batchDelay: 1 }), { gristUrl: 'https://g.example' });
  assert.equal(r.docs.length, 1);
  assert.equal(r.docs[0].docId, 'd1');
  assert.ok(JSON.stringify(r.docs[0]).includes('Notes'));
  assert.equal(r.accountEmail, 'inventaire@dsi.gouv.fr');
  assert.equal(doc.rows.size, 0);
});
