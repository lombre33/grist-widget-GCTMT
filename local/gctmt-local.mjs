#!/usr/bin/env node
// Ground Control, version locale (client lourd). Option « plan Z » : le chemin principal reste 100 % dans Grist (probe + formulaire + console en widget).
// La même interface que la console, mais tout passe par le compte de service et l'API de Grist, depuis cet ordinateur : pas de blocage CORS ici.
//
//   npm run local                 (ouvre le navigateur sur http://127.0.0.1:8686)
//   npm run local -- --no-open    (n'ouvre rien, affiche l'adresse)
//
// Sécurité : n'écoute que sur 127.0.0.1 ; chaque lancement tire un jeton, exigé à chaque appel (une autre page ouverte dans le navigateur ne peut rien demander) ;
// l'en-tête Host est vérifié (pas de « DNS rebinding ») ; la clé est gardée dans le profil de la personne (fichier 0600, voir local/store.mjs), jamais renvoyée à la page.
// GRIST_URL et GRIST_API_KEY, s'ils sont définis, passent avant le fichier et ne sont pas enregistrés.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectAll, makeApiFetch, makeAnonFetch, normalizeBaseUrl, diagnoseConnection } from '../console/collect.mjs';
import { mergePolicy, DEFAULT_POLICY, RULE_IDS, SEVERITIES } from '../shared/rules.js';
import { buildSnapshot } from '../shared/snapshot.js';
import { configDir, createStore, keyHint } from './store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
// Ce que la page peut charger : l'interface de la console, les modules partagés et le kit (rien d'autre du disque).
const STATIC_DIRS = [path.join(root, 'console', 'public'), path.join(root, 'shared'), path.join(root, 'kit', 'js'), path.join(root, 'kit', 'css')];

export function createLocalApp({ store, env = process.env, fetchFn = fetch, token = randomBytes(24).toString('hex'), now = () => new Date() } = {}) {
  const state = { docs: {}, collectedAt: null, collecting: false, progress: null, error: null, ackedAlerts: {}, lastCollectInfo: null, accountEmail: null };
  let config = { gristUrl: '', apiKey: '', autoMinutes: 60 };
  let timer = null;

  const fromEnv = () => Boolean(env.GRIST_API_KEY);
  const gristUrl = () => normalizeBaseUrl(env.GRIST_URL || config.gristUrl);
  const apiKey = () => env.GRIST_API_KEY || config.apiKey;
  const configured = () => Boolean(gristUrl() && apiKey());

  async function load() {
    config = { ...config, ...(await store.read('config.json', {})) };
    const saved = await store.read('state.json', null);
    if (saved) Object.assign(state, saved, { collecting: false, progress: null });
    schedule();
  }
  const saveState = () => store.write('state.json', { docs: state.docs, collectedAt: state.collectedAt, error: state.error, ackedAlerts: state.ackedAlerts, lastCollectInfo: state.lastCollectInfo, accountEmail: state.accountEmail });
  const saveConfig = () => store.write('config.json', config);
  const getPolicy = async () => mergePolicy(await store.read('policy.json', DEFAULT_POLICY));

  async function snapshot() {
    const policy = await getPolicy();
    // Le compte est celui de la console : la politique le connaît sans qu'on le saisisse (règles « rôle du compte », « règles du compte »).
    if (state.accountEmail && !policy.dsiAccountEmail) policy.dsiAccountEmail = state.accountEmail;
    const { docs, alerts, added } = buildSnapshot({ entries: state.docs, policy, acked: state.ackedAlerts, now: now().toISOString() });
    if (added.length) await saveState();
    return {
      docs, alerts, policy, collectedAt: state.collectedAt, collecting: state.collecting, progress: state.progress, error: state.error,
      lastCollectInfo: state.lastCollectInfo, configured: configured(), probeCount: 0, accountEmail: state.accountEmail,
      connection: { gristUrl: gristUrl(), keyHint: keyHint(apiKey()), fromEnv: fromEnv(), autoMinutes: config.autoMinutes, dir: store.dir },
    };
  }

  async function runCollect() {
    if (state.collecting) return;
    if (!configured()) { state.error = 'config'; return; }
    state.collecting = true; state.error = null; state.progress = { done: 0, total: 0 };
    try {
      const base = gristUrl();
      const result = await collectAll(makeApiFetch({ baseUrl: base, apiKey: apiKey(), fetchFn }), {
        gristUrl: base,
        anonFetch: makeAnonFetch({ baseUrl: base, fetchFn }),
        policy: await getPolicy(),
        onProgress: (done, total) => { state.progress = { done, total }; },
        known: Object.entries(state.docs).filter(([, e]) => e.console).map(([docId, e]) => ({ docId, orgDomain: e.console.orgDomain || null })),
      });
      for (const f of result.docs) state.docs[f.docId] = { ...(state.docs[f.docId] || {}), console: f };
      for (const g of result.gone) {
        const old = state.docs[g.docId]?.console;
        if (old) state.docs[g.docId].console = { ...old, gone: { status: g.status, since: old.gone?.status === g.status ? old.gone.since : result.collectedAt, checkedAt: result.collectedAt } };
      }
      state.collectedAt = result.collectedAt;
      state.accountEmail = result.accountEmail || state.accountEmail;
      state.lastCollectInfo = { complete: result.complete, docs: result.docs.length, gone: result.gone.length };
      await saveState();
    } catch (e) {
      state.error = e.network ? `network:${e.url}` : e.status === 401 || e.status === 403 ? `auth:${e.status}` : `${e.message}${e.detail ? ' : ' + e.detail : ''}`;
    } finally {
      state.collecting = false; state.progress = null;
    }
  }

  // La collecte automatique, tant que l'application tourne (0 : jamais).
  function schedule() {
    clearInterval(timer); timer = null;
    const m = Number(config.autoMinutes) || 0;
    if (m > 0) { timer = setInterval(() => { if (configured()) runCollect(); }, m * 60000); timer.unref?.(); }
  }

  function send(res, status, body, headers = {}) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', ...headers,
    });
    res.end(text);
  }
  async function body(req) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 1e6) throw Object.assign(new Error('trop gros'), { status: 413 }); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('JSON invalide'), { status: 400 }); }
  }
  const tokenOk = req => {
    const got = Buffer.from(String(req.headers['x-gc-token'] || ''));
    const want = Buffer.from(token);
    return got.length === want.length && timingSafeEqual(got, want);
  };

  async function handle(req, res, port) {
    // Seulement l'adresse locale tapée par la personne : un autre nom (DNS rebinding) est refusé.
    const host = String(req.headers.host || '');
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) return send(res, 421, 'hôte refusé');
    const url = new URL(req.url, `http://${host}`);
    try {
      if (url.pathname.startsWith('/api/')) {
        // Une autre page du navigateur ne connaît pas le jeton (et ne peut pas le lire : pas de CORS ici).
        if (!tokenOk(req)) return send(res, 401, { error: 'jeton' });
        const route = `${req.method} ${url.pathname}`;
        if (route === 'GET /api/state') return send(res, 200, await snapshot());
        if (route === 'POST /api/collect') { runCollect(); return send(res, 202, { started: true }); }
        if (route === 'PUT /api/policy') {
          const policy = mergePolicy(await body(req));
          for (const id of RULE_IDS) if (!SEVERITIES.includes(policy.rules[id].severity)) policy.rules[id].severity = DEFAULT_POLICY.rules[id].severity;
          await store.write('policy.json', policy);
          return send(res, 200, await snapshot());
        }
        if (route === 'POST /api/alerts/ignore') {
          const { key, ignored } = await body(req);
          if (state.ackedAlerts[key]) { state.ackedAlerts[key].ignored = Boolean(ignored); await saveState(); }
          return send(res, 200, await snapshot());
        }
        // L'instance, la clé (jamais relue par la page) et la collecte automatique. Une clé vide garde l'ancienne.
        if (route === 'PUT /api/connection') {
          const b = await body(req);
          if (typeof b.gristUrl === 'string') config.gristUrl = normalizeBaseUrl(b.gristUrl);
          if (typeof b.apiKey === 'string' && b.apiKey.trim()) config.apiKey = b.apiKey.trim();
          if (b.autoMinutes != null) config.autoMinutes = Math.max(0, Math.min(Number(b.autoMinutes) || 0, 24 * 60));
          await saveConfig(); schedule();
          return send(res, 200, await snapshot());
        }
        if (route === 'DELETE /api/connection/key') { config.apiKey = ''; await saveConfig(); return send(res, 200, await snapshot()); }
        // « Tester la connexion » : avec ce qui est saisi (sans l'enregistrer), sinon avec ce qui est gardé.
        if (route === 'POST /api/connection/test') {
          const b = await body(req);
          const base = normalizeBaseUrl(b.gristUrl || gristUrl());
          const key = (b.apiKey || '').trim() || apiKey();
          if (!base || !key) return send(res, 200, { kind: base ? 'nokey' : 'nourl' });
          return send(res, 200, { ...(await diagnoseConnection(makeApiFetch({ baseUrl: base, apiKey: key, fetchFn }))), url: base });
        }
        return send(res, 404, { error: 'inconnu' });
      }
      if (req.method !== 'GET') return send(res, 405, 'méthode refusée');
      let file;
      if (url.pathname === '/') file = path.join(root, 'console', 'public', 'local.html');
      else if (url.pathname.startsWith('/shared/') || url.pathname.startsWith('/kit/') || url.pathname.startsWith('/console/public/')) file = path.join(root, url.pathname);
      else file = path.join(root, 'console', 'public', url.pathname);
      const resolved = path.resolve(file);
      if (!STATIC_DIRS.some(d => resolved.startsWith(d + path.sep)) || !existsSync(resolved)) return send(res, 404, 'introuvable');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
      res.end(await readFile(resolved));
    } catch (e) {
      send(res, e.status || 500, { error: e.message });
    }
  }

  return { state, token, load, runCollect, snapshot, handle, stop: () => clearInterval(timer), get config() { return config; } };
}

export async function startLocal({ port = 8686, store = createStore(configDir()), env = process.env, fetchFn = fetch, token } = {}) {
  const app = createLocalApp({ store, env, fetchFn, token });
  await app.load();
  const server = http.createServer((req, res) => app.handle(req, res, server.address().port));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/#t=${app.token}`;
  return { app, server, url, close: () => { app.stop(); return new Promise(r => server.close(r)); } };
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* rien pour ouvrir : l'adresse est affichée */ }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('gctmt-local.mjs')) {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
  const { url, app } = await startLocal({ port: Number(arg('port') || process.env.PORT || 8686) });
  console.log(`Ground Control (version locale) : ${url}`);
  console.log(`Fichiers (clé, fiches, réglages) : ${app.snapshot && (await app.snapshot()).connection.dir}`);
  console.log('Ctrl+C pour arrêter.');
  if (!process.argv.includes('--no-open')) openBrowser(url);
}
