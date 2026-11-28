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
