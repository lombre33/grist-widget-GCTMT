// Console Ground Control (POC V0.5) : un petit serveur Node sans dépendance.
//  - collecte par l'API REST avec la clé du compte de service (GRIST_URL, GRIST_API_KEY) ou le jeu de démonstration (DEMO=1) ;
//  - garde les fiches et la politique dans console/data/ ;
//  - sert l'interface (console/public/) et reçoit les fiches des probes (POST /api/probe) ;
//  - donne aux probes la politique et leurs alertes (GET /api/probe/policy).
// Lancer : `DEMO=1 node console/server.mjs` puis ouvrir http://localhost:8787
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectAll, makeApiFetch } from './collect.mjs';
import { makeDemoFetch } from './demo.mjs';
import { evaluate, mergePolicy, DEFAULT_POLICY, RULE_IDS, SEVERITIES } from '../shared/rules.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const dataDir = process.env.DATA_DIR || path.join(here, 'data');
const PORT = Number(process.env.PORT || 8787);
const DEMO = process.env.DEMO === '1';
const GRIST_URL = process.env.GRIST_URL || '';
const API_KEY = process.env.GRIST_API_KEY || '';
// Secret partagé avec les probes : sans lui, n'importe qui pourrait déposer une fiche. À changer.
const PROBE_SECRET = process.env.PROBE_SECRET || 'changez-moi';
const CONSOLE_TOKEN = process.env.CONSOLE_TOKEN || '';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(path.join(dataDir, file), 'utf8')); } catch { return fallback; }
}
async function writeJson(file, value) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(dataDir, file), JSON.stringify(value, null, 2));
}

// L'état : les fiches par document (la plus récente d'abord par source), l'historique des alertes connues pour ne signaler « nouvelle » que la première fois.
const state = { docs: {}, probes: {}, collectedAt: null, collecting: false, progress: null, error: null, ackedAlerts: {} };

async function load() {
  const saved = await readJson('state.json', null);
  if (saved) Object.assign(state, saved, { collecting: false, progress: null });
}
async function save() { await writeJson('state.json', { docs: state.docs, probes: state.probes, collectedAt: state.collectedAt, error: state.error, ackedAlerts: state.ackedAlerts }); }

async function getPolicy() { return mergePolicy(await readJson('policy.json', DEFAULT_POLICY)); }

// Pour un document, la console préfère sa propre fiche (le compte de service voit le nom, le workspace, la date) et complète avec celle de la probe (sa date de dernière action, ce que le compte n'a pas pu lire).
function mergedFiche(docId) {
  const entry = state.docs[docId];
  if (!entry) return null;
  const { console: c, probe: p } = entry;
  if (!c) return { ...p, source: 'probe' };
  if (!p) return { ...c, source: 'console' };
  const out = { ...c, source: 'console+probe' };
  for (const key of ['widgets', 'access', 'acl', 'shares', 'tables', 'pages']) if (out[key] == null && p[key] != null) out[key] = p[key];
  out.probe = { collectedAt: p.collectedAt, lastAction: p.lastAction, lastActionAt: p.lastActionAt || null, collectedBy: p.collectedBy };
  out.lastActionAt = p.lastActionAt || null;
  if (out.missing?.length) out.missing = out.missing.filter(k => out[k] == null);
  return out;
}

async function snapshot() {
  const policy = await getPolicy();
  const docs = Object.keys(state.docs).map(mergedFiche).filter(Boolean);
  const alerts = docs.flatMap(f => evaluate(f, policy));
  const now = new Date().toISOString();
  for (const a of alerts) {
    const key = `${a.docId}|${a.rule}|${JSON.stringify(a.params)}`;
    if (!state.ackedAlerts[key]) state.ackedAlerts[key] = { firstSeen: now, ignored: false };
    a.firstSeen = state.ackedAlerts[key].firstSeen;
    a.ignored = state.ackedAlerts[key].ignored;
    a.key = key;
  }
  return { docs, alerts, policy, collectedAt: state.collectedAt, collecting: state.collecting, progress: state.progress, error: state.error, demo: DEMO, configured: DEMO || Boolean(GRIST_URL && API_KEY), probeCount: Object.keys(state.probes).length };
}

async function runCollect() {
  if (state.collecting) return;
  if (!DEMO && !(GRIST_URL && API_KEY)) { state.error = 'GRIST_URL et GRIST_API_KEY ne sont pas définis (ou lancer avec DEMO=1).'; return; }
  state.collecting = true; state.error = null; state.progress = { done: 0, total: 0 };
  try {
    const fetchJson = DEMO ? makeDemoFetch() : makeApiFetch({ baseUrl: GRIST_URL, apiKey: API_KEY });
    const result = await collectAll(fetchJson, {
      gristUrl: GRIST_URL || 'https://grist.exemple.fr',
      policy: await getPolicy(),
      onProgress: (done, total) => { state.progress = { done, total }; },
    });
    const seen = new Set();
    for (const f of result.docs) {
      seen.add(f.docId);
      state.docs[f.docId] = { ...(state.docs[f.docId] || {}), console: f };
    }
    state.collectedAt = result.collectedAt;
    await save();
  } catch (e) {
    state.error = `${e.message}${e.detail ? ' : ' + e.detail : ''}`;
  } finally {
    state.collecting = false; state.progress = null;
  }
}

function send(res, status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

async function body(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 2e6) throw Object.assign(new Error('trop gros'), { status: 413 }); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

// La probe tourne dans une iframe d'une autre origine : CORS ouvert, sans cookie, le secret passe dans l'en-tête X-Probe-Secret.
const probeCors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Probe-Secret', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true' };

function consoleAuthorized(req) { return !CONSOLE_TOKEN || req.headers.authorization === `Bearer ${CONSOLE_TOKEN}`; }

function cleanProbeFiche(f) {
  if (!f || typeof f !== 'object' || typeof f.docId !== 'string' || f.docId.length > 64) throw Object.assign(new Error('fiche invalide'), { status: 400 });
  // La probe ne doit jamais envoyer de donnée : on ne garde que les champs connus de la fiche.
  const keep = ['version', 'docId', 'name', 'collectedAt', 'collectedBy', 'tables', 'pages', 'widgets', 'access', 'acl', 'shares', 'webhooks', 'lastAction', 'lastActionAt', 'updatedAt', 'missing', 'errors', 'viewerRole', 'probeVersion'];
  return Object.fromEntries(keep.filter(k => k in f).map(k => [k, f[k]]));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/probe')) {
      if (req.method === 'OPTIONS') { res.writeHead(204, probeCors); return res.end(); }
      if (req.headers['x-probe-secret'] !== PROBE_SECRET) return send(res, 401, { error: 'secret invalide' }, probeCors);
      if (url.pathname === '/api/probe/policy' && req.method === 'GET') {
        const policy = await getPolicy();
        const docId = url.searchParams.get('docId');
        const fiche = docId ? mergedFiche(docId) : null;
        const alerts = fiche ? evaluate(fiche, policy) : [];
        return send(res, 200, { policy, alerts, known: Boolean(fiche), consoleSeen: Boolean(state.docs[docId]?.console) }, probeCors);
      }
      if (url.pathname === '/api/probe' && req.method === 'POST') {
        const fiche = cleanProbeFiche(await body(req));
        state.docs[fiche.docId] = { ...(state.docs[fiche.docId] || {}), probe: fiche };
        state.probes[fiche.docId] = { lastSeen: new Date().toISOString() };
        await save();
        const policy = await getPolicy();
        const merged = mergedFiche(fiche.docId);
        return send(res, 200, { ok: true, alerts: evaluate(merged, policy), consoleSeen: Boolean(state.docs[fiche.docId]?.console) }, probeCors);
      }
      return send(res, 404, { error: 'inconnu' }, probeCors);
    }

    if (url.pathname.startsWith('/api/')) {
      if (!consoleAuthorized(req)) return send(res, 401, { error: 'jeton requis' });
      if (url.pathname === '/api/state' && req.method === 'GET') return send(res, 200, await snapshot());
      if (url.pathname === '/api/collect' && req.method === 'POST') { runCollect(); return send(res, 202, { started: true }); }
      if (url.pathname === '/api/policy' && req.method === 'PUT') {
        const incoming = await body(req);
        const policy = mergePolicy(incoming);
        for (const id of RULE_IDS) if (!SEVERITIES.includes(policy.rules[id].severity)) policy.rules[id].severity = DEFAULT_POLICY.rules[id].severity;
        await writeJson('policy.json', policy);
        return send(res, 200, await snapshot());
      }
      if (url.pathname === '/api/alerts/ignore' && req.method === 'POST') {
        const { key, ignored } = await body(req);
        if (state.ackedAlerts[key]) { state.ackedAlerts[key].ignored = Boolean(ignored); await save(); }
        return send(res, 200, await snapshot());
      }
      return send(res, 404, { error: 'inconnu' });
    }

    // Fichiers statiques : l'interface de la console, la probe (pour l'essayer en local), les modules partagés et le kit commun (en lecture seule, chemins bornés).
    let file;
    if (url.pathname === '/' ) file = path.join(here, 'public', 'index.html');
    else if (url.pathname.startsWith('/shared/')) file = path.join(root, url.pathname);
    else if (url.pathname.startsWith('/kit/') || url.pathname.startsWith('/probe/') || url.pathname.startsWith('/maquette/') || url.pathname.startsWith('/console/public/')) file = path.join(root, url.pathname);
    else file = path.join(here, 'public', url.pathname);
    const resolved = path.resolve(file);
    const allowed = [path.join(here, 'public'), path.join(root, 'shared'), path.join(root, 'probe'), path.join(root, 'maquette'), path.join(root, 'kit', 'js'), path.join(root, 'kit', 'css')].some(d => resolved.startsWith(d + path.sep));
    if (!allowed || !existsSync(resolved)) return send(res, 404, 'introuvable');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(await readFile(resolved));
  } catch (e) {
    send(res, e.status || 500, { error: e.message }, url.pathname.startsWith('/api/probe') ? probeCors : {});
  }
});

await load();
if (DEMO && !state.collectedAt) await runCollect();
server.listen(PORT, () => {
  console.log(`Ground Control : http://localhost:${PORT}  (${DEMO ? 'démonstration' : GRIST_URL ? 'instance ' + GRIST_URL : 'non configuré'})`);
  if (PROBE_SECRET === 'changez-moi') console.log('Attention : PROBE_SECRET est la valeur par défaut. À changer avant de brancher des probes.');
});
