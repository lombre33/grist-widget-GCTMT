import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { collectAll } from '../console/collect.mjs';
import { makeDemoFetch } from '../console/demo.mjs';
import { DEFAULT_POLICY } from '../shared/rules.js';

test('collecte de démonstration : 6 documents, des alertes de chaque gravité, aucune donnée', async () => {
  const { docs, alerts } = await collectAll(makeDemoFetch(), { gristUrl: 'https://grist.exemple.fr', policy: DEFAULT_POLICY });
  assert.equal(docs.length, 6);
  assert.ok(alerts.some(a => a.severity === 'critical') && alerts.some(a => a.severity === 'warn') && alerts.some(a => a.severity === 'info'));
  assert.ok(docs.every(d => d.collectedBy === 'console'));
  assert.ok(!JSON.stringify(docs).includes('linkId'));
});

async function startServer(port, env = {}) {
  const dir = await import('node:fs/promises').then(f => f.mkdtemp('/tmp/gc-test-'));
  const child = spawn(process.execPath, ['console/server.mjs'], { env: { ...process.env, DEMO: '1', PORT: String(port), PROBE_SECRET: 's3cret', DATA_DIR: dir, ...env }, stdio: 'pipe' });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://localhost:${port}/api/state`); return child; } catch { await new Promise(r => setTimeout(r, 100)); } }
  child.kill(); throw new Error('serveur non démarré');
}

test('serveur : la probe doit présenter la clé, la fiche est filtrée et fusionnée', async () => {
  const port = 8791; const child = await startServer(port);
  try {
    const url = p => `http://localhost:${port}${p}`;
    assert.equal((await fetch(url('/api/probe'), { method: 'POST', body: '{}' })).status, 401);
    const bad = await fetch(url('/api/probe'), { method: 'POST', headers: { 'X-Probe-Secret': 'faux' }, body: '{}' });
    assert.equal(bad.status, 401);
    const fiche = { docId: 'docNouveau', name: 'Nouveau', widgets: [{ title: 'W', url: 'http://x.io/w', host: 'x.io', protocol: 'http:', access: 'full', page: 'P' }], access: { users: [], publicRole: null }, donnees: [['secret']], collectedBy: 'probe' };
    const ok = await fetch(url('/api/probe'), { method: 'POST', headers: { 'X-Probe-Secret': 's3cret' }, body: JSON.stringify(fiche) });
    assert.equal(ok.status, 200);
    const answer = await ok.json();
    assert.ok(answer.alerts.some(a => a.rule === 'widget-insecure-url'));
    const state = await (await fetch(url('/api/state'))).json();
    const stored = state.docs.find(d => d.docId === 'docNouveau');
    assert.equal(stored.source, 'probe');
    assert.ok(!('donnees' in stored), 'les champs inconnus sont écartés');
    const policy = await (await fetch(url('/api/probe/policy?docId=docNouveau'), { headers: { 'X-Probe-Secret': 's3cret' } })).json();
    assert.ok(policy.policy.rules && policy.known === true);
    // Politique : la DSI change une gravité, la probe la voit.
    const next = structuredClone(state.policy); next.rules['widget-insecure-url'].severity = 'info';
    assert.equal((await fetch(url('/api/policy'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) })).status, 200);
    const again = await (await fetch(url('/api/probe/policy?docId=docNouveau'), { headers: { 'X-Probe-Secret': 's3cret' } })).json();
    assert.equal(again.alerts.find(a => a.rule === 'widget-insecure-url').severity, 'info');
  } finally { child.kill(); }
});

test('serveur : le jeton de la console protège l’interface quand il est défini', async () => {
  const port = 8792; const child = await startServer(port, { CONSOLE_TOKEN: 'abc' });
  try {
    const url = p => `http://localhost:${port}${p}`;
    assert.equal((await fetch(url('/api/state'))).status, 401);
    const ok = await fetch(url('/api/state'), { headers: { Authorization: 'Bearer abc' } });
    assert.equal(ok.status, 200);
  } finally { child.kill(); }
});

test('adresse de l’instance : tapée à la main, avec ou sans https, avec /api ou « / » de trop', async () => {
  const { normalizeBaseUrl } = await import('../console/collect.mjs');
  assert.equal(normalizeBaseUrl('grist.exemple.fr'), 'https://grist.exemple.fr');
  assert.equal(normalizeBaseUrl(' https://grist.exemple.fr/api/ '), 'https://grist.exemple.fr');
  assert.equal(normalizeBaseUrl('http://localhost:8484/o/docs'), 'http://localhost:8484/o/docs');
});

test('connexion : réseau, clé refusée, erreur HTTP, ok', async () => {
  const { makeApiFetch, diagnoseConnection } = await import('../console/collect.mjs');
  const run = fetchFn => diagnoseConnection(makeApiFetch({ baseUrl: 'grist.exemple.fr', apiKey: 'k', fetchFn }));
  assert.deepEqual(await run(async () => { throw new TypeError('NetworkError when attempting to fetch resource.'); }), { kind: 'network', url: 'https://grist.exemple.fr' });
  assert.deepEqual(await run(async () => ({ ok: false, status: 401, text: async () => '' })), { kind: 'auth', status: 401 });
  assert.deepEqual(await run(async () => ({ ok: false, status: 404, text: async () => '' })), { kind: 'http', status: 404 });
  assert.deepEqual(await run(async () => ({ ok: true, json: async () => ({ email: 'a@x.fr' }) })), { kind: 'ok', who: 'a@x.fr' });
});

test('collecte : un compte lecteur ne voit que lui dans /access (personal) : la liste n’est pas prise pour celle du document', async () => {
  const fetchJson = async path => {
    if (path === '/api/orgs') return [{ id: 1, name: 'Org', domain: 'org' }];
    if (path === '/api/orgs/1/workspaces') return [{ id: 2, name: 'Espace', docs: [{ id: 'docA', name: 'Doc A' }] }];
    if (path.endsWith('/access')) return { public: false, personal: true, maxInheritedRole: 'owners', users: [{ email: 'inventaire@dsi.gouv.fr', access: 'viewers', parentAccess: null }] };
    throw Object.assign(new Error('403'), { status: 403 });
  };
  const { docs } = await collectAll(fetchJson, { gristUrl: 'https://g.example', policy: DEFAULT_POLICY });
  assert.equal(docs[0].access, null);
  assert.ok(docs[0].missing.includes('access'));
});
