// La version locale (client lourd) : rangement de la clé, serveur local (hôte, jeton, clé jamais renvoyée), collecte par le compte, et ce que voit le compte selon son rôle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, stat, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { configDir, createStore, keyHint } from '../local/store.mjs';
import { startLocal } from '../local/gctmt-local.mjs';
import { profileOf, visibilityOf, accountSummary } from '../shared/account-view.js';
import { RULE_MARK } from '../probe/acl.js';

test('dossier de la version locale : dans le profil, selon le système', () => {
  assert.equal(configDir({ GCTMT_HOME: '/x/y' }), '/x/y');
  assert.equal(configDir({ APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'win32', 'C:\\Users\\a'), path.join('C:\\Users\\a\\AppData\\Roaming', 'gctmt'));
  assert.equal(configDir({}, 'darwin', '/Users/a'), '/Users/a/Library/Application Support/gctmt');
  assert.equal(configDir({}, 'linux', '/home/a'), '/home/a/.config/gctmt');
  assert.equal(configDir({ XDG_CONFIG_HOME: '/cfg' }, 'linux', '/home/a'), '/cfg/gctmt');
  assert.equal(keyHint('abcdef123456'), '…3456');
  assert.equal(keyHint(''), null);
});

test('fichiers écrits lisibles par la seule personne (0600, dossier 0700)', { skip: process.platform === 'win32' }, async () => {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'gc-')), 'conf');
  const store = createStore(dir);
  await store.write('config.json', { apiKey: 'secret' });
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal((await stat(store.path('config.json'))).mode & 0o777, 0o600);
  assert.deepEqual(await store.read('config.json', null), { apiKey: 'secret' });
  assert.equal(await store.read('absent.json', 7), 7);
});

// Un faux Grist : une org, un document où le compte est `role`, avec ou sans les deux règles.
function fakeGrist({ role = 'viewers', blind = false, key = 'K' } = {}) {
  const email = 'inv@serviceaccounts.invalid';
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const rules = blind
    ? { res: [{ id: 1, tableId: '*', colIds: '*' }, { id: 2, tableId: '*SPECIAL', colIds: 'AccessRules' }],
      rules: [{ id: 1, resource: 1, aclFormula: `user.Email == '${email}'`, permissionsText: '-R', rulePos: 1, memo: RULE_MARK }, { id: 2, resource: 2, aclFormula: `user.Email == '${email}'`, permissionsText: '+R', rulePos: 2, memo: RULE_MARK }] }
    : { res: [{ id: 1, tableId: '', colIds: '' }], rules: [{ id: 1, resource: 1, aclFormula: '', permissionsText: '', rulePos: 1, memo: '' }] };
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url); const p = u.pathname; calls.push({ p, auth: init.headers?.Authorization || null });
    const authed = init.headers?.Authorization === `Bearer ${key}`;
    if (p === '/o/org/api/docs/d1' && !authed) return json(403, { error: 'private' });
    if (!authed) return json(401, { error: 'no' });
    if (p === '/api/orgs') return json(200, [{ id: 1, name: 'Org', domain: 'org' }]);
    if (p === '/api/profile/user') return json(200, { email, name: 'inv' });
    if (p === '/api/orgs/1/workspaces') return json(200, [{ id: 1, name: 'Espace', docs: [{ id: 'd1', name: 'Doc 1', updatedAt: '2026-11-01T00:00:00Z' }] }]);
    const base = '/o/org/api/docs/d1';
    if (p === `${base}/access`) return json(200, role === 'owners' ? { users: [{ email: 'a@x.fr', access: 'owners' }, { email, access: 'owners' }] }
      : role === 'editors' ? { personal: true, users: [{ email: 'a@x.fr', access: 'owners' }, { email, access: 'editors' }] } : { personal: true, users: [{ email, access: 'viewers' }] });
    if (p === `${base}/tables`) return json(200, { tables: [{ id: 'Notes' }] });
    if (p === `${base}/tables/Notes/columns`) return json(200, { columns: [{ id: 'A' }] });
    if (p === `${base}/tables/_grist_ACLResources/records`) return json(200, { records: rules.res.map(({ id, ...fields }) => ({ id, fields })) });
    if (p === `${base}/tables/_grist_ACLRules/records`) return json(200, { records: rules.rules.map(({ id, ...fields }) => ({ id, fields })) });
    if (p.startsWith(`${base}/tables/_grist_`)) return json(200, { records: [] });
    if (p === `${base}/states`) return json(200, { states: [{ n: 3, h: 'h' }] });
    if (p === `${base}/webhooks`) return role === 'owners' ? json(200, { webhooks: [{ fields: { url: 'https://hook.example.org', tableId: 'Notes' } }] }) : json(403, { error: 'owner only' });
    if (p.includes('/records') || p.includes('/sql')) throw new Error(`donnée demandée : ${p}`);
    return json(404, { error: p });
  };
  return { fetchFn, calls, email };
}

async function launch(opts = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'gc-local-'));
  const g = fakeGrist(opts);
  const run = await startLocal({ port: 0, store: createStore(dir), env: {}, fetchFn: g.fetchFn, token: 'a'.repeat(32) });
  const base = run.url.split('/#')[0];
  const api = (p, init = {}) => fetch(base + p, { ...init, headers: { 'X-GC-Token': 'a'.repeat(32), 'Content-Type': 'application/json', ...(init.headers || {}) } });
  return { ...run, base, api, dir, g };
}

test('serveur local : 127.0.0.1, jeton exigé, hôte vérifié, page servie', async () => {
  const r = await launch();
  try {
    assert.match(r.url, /^http:\/\/127\.0\.0\.1:\d+\/#t=a{32}$/);
    assert.equal(r.server.address().address, '127.0.0.1');
    assert.equal((await fetch(`${r.base}/api/state`)).status, 401, 'sans jeton');
    assert.equal((await fetch(`${r.base}/api/state`, { headers: { 'X-GC-Token': 'b'.repeat(32) } })).status, 401, 'mauvais jeton');
    const port = new URL(r.base).port;
    const rebind = await new Promise(resolve => {
      import('node:http').then(({ request }) => request({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: `evil.example:${port}`, 'X-GC-Token': 'a'.repeat(32) } }, res => resolve(res.statusCode)).end());
    });
    assert.equal(rebind, 421, 'autre nom d’hôte refusé');
    const page = await fetch(`${r.base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /data-mode="local"/);
    assert.equal((await fetch(`${r.base}/../local/store.mjs`)).status, 404);
    assert.equal((await fetch(`${r.base}/console/collect.mjs`)).status, 404, 'rien hors de l’interface');
  } finally { await r.close(); }
});

test('la clé est gardée hors du dépôt et jamais renvoyée à la page', async () => {
  const r = await launch();
  try {
    let s = await (await r.api('/api/state')).json();
    assert.equal(s.configured, false);
    s = await (await r.api('/api/connection', { method: 'PUT', body: JSON.stringify({ gristUrl: 'grist.test/api/', apiKey: 'K' }) })).json();
    assert.equal(s.configured, true);
    assert.equal(s.connection.gristUrl, 'https://grist.test');
    assert.equal(s.connection.keyHint, '…K');
    assert.ok(!JSON.stringify(s).includes('"K"'), 'clé absente de la réponse');
    const saved = JSON.parse(await readFile(path.join(r.dir, 'config.json'), 'utf8'));
    assert.equal(saved.apiKey, 'K');
    // Une clé vide garde l'ancienne.
    s = await (await r.api('/api/connection', { method: 'PUT', body: JSON.stringify({ gristUrl: 'https://grist.test', apiKey: '' }) })).json();
    assert.equal(s.connection.keyHint, '…K');
    s = await (await r.api('/api/connection/key', { method: 'DELETE' })).json();
    assert.equal(s.configured, false);
    assert.equal(JSON.parse(await readFile(path.join(r.dir, 'config.json'), 'utf8')).apiKey, '');
  } finally { await r.close(); }
});

async function collected(opts) {
  const r = await launch(opts);
  await r.api('/api/connection', { method: 'PUT', body: JSON.stringify({ gristUrl: 'https://grist.test', apiKey: 'K' }) });
  await r.app.runCollect();
  const s = await (await r.api('/api/state')).json();
  await r.close();
  return { s, r };
}

test('collecte par le compte : lecteur aveuglé, sans aucune donnée lue', async () => {
  const { s, r } = await collected({ role: 'viewers', blind: true });
  assert.equal(s.error, null);
  assert.equal(s.docs.length, 1);
  const f = s.docs[0];
  assert.equal(s.accountEmail, r.g.email);
  assert.equal(profileOf(f), 'viewers-blind');
  assert.equal(f.access, null, 'un lecteur ne voit pas les personnes');
  assert.equal(visibilityOf(f).parts.people, 'role');
  assert.equal(visibilityOf(f).parts.webhooks, 'role');
  assert.ok(r.g.calls.some(c => c.p === '/o/org/api/docs/d1' && !c.auth), 'vérification du public sans clé');
  assert.ok(!r.g.calls.some(c => /\/tables\/Notes\/records|\/sql/.test(c.p)), 'aucune donnée demandée');
});

test('éditeur : la liste des personnes sert ; propriétaire : les webhooks en plus', async () => {
  const ed = (await collected({ role: 'editors' })).s.docs[0];
  assert.equal(profileOf(ed), 'editors');
  assert.equal(ed.access.users.length, 2);
  assert.deepEqual(visibilityOf(ed).risk, ['readData', 'writeData']);
  const ow = (await collected({ role: 'owners' })).s;
  const f = ow.docs[0];
  assert.equal(profileOf(f), 'owners');
  assert.equal(f.webhooks.length, 1);
  assert.equal(visibilityOf(f).parts.webhooks, 'ok');
  assert.ok(ow.alerts.some(a => a.rule === 'account-role' && a.severity === 'critical'), 'propriétaire signalé');
});

test('erreurs de collecte codées : clé refusée, réseau', async () => {
  const r = await launch();
  try {
    await r.api('/api/connection', { method: 'PUT', body: JSON.stringify({ gristUrl: 'https://grist.test', apiKey: 'mauvaise' }) });
    await r.app.runCollect();
    assert.equal((await (await r.api('/api/state')).json()).error, 'auth:401');
    const t = await (await r.api('/api/connection/test', { method: 'POST', body: JSON.stringify({ apiKey: 'K' }) })).json();
    assert.equal(t.kind, 'ok');
    assert.equal(t.who, r.g.email);
  } finally { await r.close(); }
});

test('résumé par rôle', () => {
  const doc = (role, hideRows, extra = {}) => ({ docId: Math.random().toString(), account: { role, rules: { hideRows } }, tables: [], widgets: [], acl: {}, ...extra });
  const sum = accountSummary([doc('viewers', true), doc('viewers', false), doc('editors', false, { access: { users: [] } }), doc('owners', false, { access: { users: [] }, webhooks: [] }), { docId: 'x' }, doc('owners', false, { gone: { status: 'deleted' } })]);
  assert.equal(sum.byProfile['viewers-blind'].count, 1);
  assert.equal(sum.byProfile.viewers.count, 1);
  assert.equal(sum.byProfile.editors.parts.people, 1);
  assert.equal(sum.byProfile.owners.parts.webhooks, 1);
  assert.equal(sum.unknown, 1);
  assert.equal(sum.risky, 3);
});
