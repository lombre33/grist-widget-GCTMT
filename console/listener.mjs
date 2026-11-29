#!/usr/bin/env node
// Écoute en direct (facultative) : le compte d'inventaire reste connecté à quelques documents, comme le fait l'interface de Grist, et note à la seconde
// qui change leur structure, leurs règles, leurs pages ou leurs partages. Il rafraîchit alors la fiche du document, et voit tout de suite une mise à la corbeille
// ou un accès retiré (Grist ferme la connexion). Constaté sur un vrai Grist (test/explore-ecoute.mjs) :
//  - un compte aveuglé par ses règles ne reçoit PAS les changements de données (Grist les filtre) : rien d'autre que la structure ne passe ;
//  - chaque message porte l'adresse de l'auteur et l'heure exacte.
// Ce qui est écrit : le type de changement, l'auteur, l'heure, et les noms des tables et colonnes touchées. Jamais une valeur de cellule.
// Chaque document écouté reste ouvert sur le serveur Grist : à réserver à quelques documents (20 par défaut), et à en parler à l'hébergeur.
//
//   DSI_DOC_URL=… DSI_DOC_KEY=… GRIST_SERVICE_KEY=… node console/listener.mjs [--docs id1,id2] [--max 20] [--for 3600]
//
// Sans dépendance : le WebSocket de Node 22 accepte l'en-tête Authorization.
import { createGristBackend } from './public/backend-grist.js';
import { parseDocUrl, restGrist } from './collector.mjs';

// Le type d'un changement, d'après les tables touchées. Rend null pour un changement sans intérêt (les options d'un widget, que la probe écrit elle-même).
export function classifyActions(docActions = []) {
  const tables = new Set(); const parts = [];
  let options = 0;
  for (const a of docActions) {
    const [kind, tableId] = a;
    if (typeof tableId !== 'string') continue;
    if (tableId === '_grist_Views_section' && kind === 'UpdateRecord' && a[3] && Object.keys(a[3]).every(k => k === 'options')) { options++; continue; }
    tables.add(tableId);
    if (['AddTable', 'RemoveTable'].includes(kind)) parts.push(`${kind} ${tableId}`);
    else if (kind === 'RenameTable') parts.push(`RenameTable ${tableId} → ${a[2]}`);
    else if (['AddColumn', 'RemoveColumn', 'ModifyColumn'].includes(kind)) parts.push(`${kind} ${tableId}.${a[2]}`);
    else if (kind === 'RenameColumn') parts.push(`RenameColumn ${tableId}.${a[2]} → ${a[3]}`);
  }
  const has = re => [...tables].some(t => re.test(t));
  let type = null;
  if (has(/^_grist_ACL/)) type = 'rules';
  else if (has(/^_grist_Shares$/)) type = 'share';
  else if (parts.length || has(/^_grist_Tables/)) type = 'structure';
  else if (has(/^_grist_(Views|Pages|TabBar)/)) type = 'widgets';
  if (!type) return null;
  // Les tables de métadonnées touchées, comptées, sans leurs valeurs.
  const meta = [...tables].filter(t => t.startsWith('_grist_')).map(t => t.replace(/^_grist_/, ''));
  const detail = [...new Set(parts)].slice(0, 6).join(', ') || meta.slice(0, 4).join(', ');
  return { type, detail: detail.slice(0, 300), options };
}

export function wsUrlFor(gristUrl, orgDomain) {
  const u = new URL(gristUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = orgDomain ? `/o/${encodeURIComponent(orgDomain)}/` : '/';
  u.search = new URLSearchParams({ clientId: '', counter: '0', newClient: '1', browserSettings: JSON.stringify({ timezone: 'Europe/Paris' }) }).toString();
  return u.toString();
}

// Une connexion à un document. `on.event({ type, by, at, detail, actionNum })`, `on.closed(reason)`.
export function listenDoc({ gristUrl, orgDomain, docId, key, accountEmail = '', on, WebSocketImpl = globalThis.WebSocket }) {
  const ws = new WebSocketImpl(wsUrlFor(gristUrl, orgDomain), { headers: { Authorization: `Bearer ${key}` } });
  let reqId = 0; let opened = false; let closed = false; let lastNum = -1;
  const finish = reason => { if (closed) return; closed = true; try { ws.close(); } catch { /* déjà fermé */ } on.closed?.(reason); };
  ws.onmessage = msg => {
    let m; try { m = JSON.parse(String(msg.data)); } catch { return; }
    if (m.type === 'clientConnect') { ws.send(JSON.stringify({ reqId: reqId++, method: 'openDoc', args: [docId] })); return; }
    if (m.reqId === 0 && !opened) {
      if (m.error) { finish(`openDoc: ${m.error}`); return; }
      opened = true; on.opened?.(); return;
    }
    if (m.type === 'docUserAction') {
      const ag = m.data?.actionGroup || {};
      // Grist peut renvoyer le même groupe d'actions (constaté) : un numéro déjà vu est ignoré.
      if (Number.isFinite(ag.actionNum)) { if (ag.actionNum <= lastNum) return; lastNum = ag.actionNum; }
      if (accountEmail && String(ag.user || '').toLowerCase() === accountEmail.toLowerCase()) return;
      const c = classifyActions(m.data?.docActions || []);
      if (!c) { if (c === null) on.quiet?.(); return; }
      on.event({ type: c.type, detail: c.detail, by: ag.user || '', at: ag.time ? new Date(ag.time).toISOString() : new Date().toISOString(), actionNum: ag.actionNum ?? null });
    }
    if (m.type === 'docShutdown') finish('docShutdown');
  };
  ws.onclose = ev => finish(`fermée (${ev?.code ?? '?'})`);
  ws.onerror = () => finish('erreur réseau');
  return { close: () => finish('arrêt'), get opened() { return opened; } };
}

export async function runListener({ docUrl, key, serviceKey, docs: only = null, max = 20, forSeconds = 0, fetchFn = fetch, log = console.log, WebSocketImpl = globalThis.WebSocket, refreshDelay = 10000 }) {
  if (!key) throw new Error('clé du document de la DSI absente (variable DSI_DOC_KEY)');
  if (!serviceKey) throw new Error('clé du compte de service absente (variable GRIST_SERVICE_KEY)');
  if (!WebSocketImpl) throw new Error('WebSocket indisponible : Node 22 ou plus récent est requis');
  const { api, docId: dsiDocId } = parseDocUrl(docUrl);
  const backend = createGristBackend({ grist: restGrist({ api, docId: dsiDocId, key, fetchFn }), fetchFn });
  const state = await backend.load();
  if (state.setup?.missing?.length) throw new Error('le document n’est pas préparé : ouvrez la console et cliquez sur « Créer les tables »');
  const gristUrl = state.settings.gristUrl;
  if (!gristUrl || gristUrl === 'demo') throw new Error('adresse de l’instance absente (vue Probes de la console)');
  const accountEmail = await fetchFn(`${gristUrl.replace(/\/+$/, '')}/api/profile/user`, { headers: { Authorization: `Bearer ${serviceKey}` } }).then(r => r.json()).then(u => u.email || '').catch(() => '');

  const pending = []; const refresh = new Map(); const sockets = new Map(); const retries = new Map();
  let stopping = false;
  const flush = async () => { if (!pending.length) return; const list = pending.splice(0); await backend.addEvents(list).catch(e => log(`  écriture des événements : ${e.message}`)); };
  const flushTimer = setInterval(flush, 3000);
  // Un changement de structure : la fiche du document est relue (une fois, après une courte pause pour regrouper les changements).
  const scheduleRefresh = id => {
    clearTimeout(refresh.get(id));
    refresh.set(id, setTimeout(async () => {
      refresh.delete(id);
      const r = await backend.collectOne(id, { apiKey: serviceKey }).catch(e => ({ error: e }));
      if (r.gone) log(`  ${id} : ${r.gone}`); else if (r.error) log(`  ${id} : relecture impossible (${r.error.message})`);
    }, refreshDelay));
  };
  const record = (id, e) => pending.push({ DocId: id, Le: e.at, Type: e.type, Auteur: e.by || '', Detail: e.detail || '' });

  const pick = list => {
    const alive = list.filter(f => f.source !== 'probe' && !f.gone && f.docId !== dsiDocId);
    const chosen = only?.length ? alive.filter(f => only.includes(f.docId)) : alive.slice(0, max);
    return chosen;
  };

  const start = f => {
    if (stopping || sockets.has(f.docId)) return;
    const s = listenDoc({
      gristUrl, orgDomain: f.orgDomain, docId: f.docId, key: serviceKey, accountEmail, WebSocketImpl,
      on: {
        opened: () => { log(`  écoute : ${f.name || f.docId}`); },
        event: e => { log(`  ${f.name || f.docId} : ${e.type} par ${e.by || '?'} (${e.detail})`); record(f.docId, e); scheduleRefresh(f.docId); },
        closed: async reason => {
          sockets.delete(f.docId);
          if (stopping) return;
          // Grist ferme la connexion quand le document part (corbeille, suppression) ou que l'accès est retiré : on relit tout de suite.
          const r = await backend.collectOne(f.docId, { apiKey: serviceKey }).catch(e => ({ error: e }));
          if (r.gone) { record(f.docId, { type: 'gone', at: new Date().toISOString(), by: '', detail: r.gone }); log(`  ${f.name || f.docId} : ${r.gone}`); return; }
          // Un changement de règles ne passe pas par un message : Grist recharge le document pour les comptes qui n'en sont pas propriétaires (constaté).
          // On le note (sans auteur, Grist ne le donne pas), et la fiche vient d'être relue avec les nouvelles règles.
          if (reason === 'docShutdown') record(f.docId, { type: 'reload', at: new Date().toISOString(), by: '', detail: '' });
          const n = (retries.get(f.docId) || 0) + 1; retries.set(f.docId, n);
          const wait = reason === 'docShutdown' ? 2 : Math.min(600, 15 * 2 ** (n - 1));
          log(`  ${f.name || f.docId} : connexion ${reason}, nouvel essai dans ${wait} s`);
          setTimeout(() => start(f), wait * 1000);
        },
      },
    });
    sockets.set(f.docId, s);
  };

  const chosen = pick(state.docs);
  log(`Écoute de ${chosen.length} document(s)${chosen.length < state.docs.length ? ` sur ${state.docs.length}` : ''}.`);
  chosen.forEach(start);
  // La liste se relit toutes les 10 minutes : un document nouvellement collecté est écouté à son tour.
  const reload = setInterval(async () => { try { (pick((await backend.load()).docs)).forEach(start); } catch { /* on réessaiera */ } }, 600000);

  const stop = async () => {
    stopping = true; clearInterval(reload); clearInterval(flushTimer);
    for (const t of refresh.values()) clearTimeout(t);
    for (const s of sockets.values()) s.close();
    await flush();
  };
  if (forSeconds > 0) await new Promise(r => setTimeout(r, forSeconds * 1000)).then(stop);
  return { stop, sockets };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
  const docs = (arg('docs') || process.env.LISTEN_DOCS || '').split(',').map(s => s.trim()).filter(Boolean);
  runListener({
    docUrl: arg('doc') || process.env.DSI_DOC_URL, key: process.env.DSI_DOC_KEY, serviceKey: process.env.GRIST_SERVICE_KEY,
    docs: docs.length ? docs : null, max: Number(arg('max') || process.env.LISTEN_MAX || 20), forSeconds: Number(arg('for') || 0),
  }).catch(e => { console.error(`Échec : ${e.message}`); process.exit(1); });
}
