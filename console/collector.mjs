#!/usr/bin/env node
// Collecteur hors navigateur : la même collecte que le bouton « Lancer la collecte » de la console, lancée depuis une machine (cron, tâche planifiée, Docker, GitHub Actions).
// Pourquoi : un navigateur ne peut pas appeler l'API d'une instance Grist depuis un autre site avec une clé (Grist refuse Authorization aux origines non fiables, constaté),
// alors qu'un programme n'a pas cette contrainte. Les résultats sont écrits dans le même document Grist de la DSI : la console les affiche comme d'habitude.
//
//   DSI_DOC_KEY=<clé API qui peut écrire dans le document de la DSI> GRIST_SERVICE_KEY=<clé API du compte de service> \
//     node console/collector.mjs --doc https://grist.exemple.fr/o/dsi/doc/ID
//
// L'instance à inventorier est lue dans la table Reglages de ce document (vue « Probes » de la console).
// Les deux clés ne viennent que de l'environnement (secret de la tâche planifiée) : aucune n'est écrite dans un document ni dans le dépôt.
// Aucune donnée n'est lue dans les documents inventoriés.
import { createGristBackend } from './public/backend-grist.js';

// « https://hôte/o/org/doc/ID/p/1 », « https://hôte/doc/ID » ou « https://hôte/o/org/api/docs/ID ».
export function parseDocUrl(input) {
  let url;
  try { url = new URL(String(input || '').trim()); } catch (error) { throw new Error('adresse du document invalide'); }
  const org = /\/o\/([^/]+)/.exec(url.pathname)?.[1] || null;
  const id = /\/(?:doc|docs)\/([^/?#]+)/.exec(url.pathname)?.[1];
  if (!id) throw new Error('l’adresse doit contenir /doc/<identifiant>');
  return { api: `${url.origin}${org ? `/o/${org}` : ''}/api`, docId: decodeURIComponent(id) };
}

// Le document de la DSI vu comme l'API de widget que la console attend (fetchTable en colonnes, applyUserActions).
export function restGrist({ api, docId, key, fetchFn = fetch }) {
  const call = async (path, init = {}) => {
    const res = await fetchFn(`${api}/docs/${encodeURIComponent(docId)}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${path}${res.status === 404 ? ' (table absente ?)' : ''}`);
    return res.json();
  };
  return { docApi: {
    async fetchTable(name) {
      const { records } = await call(`/tables/${encodeURIComponent(name)}/records`);
      const cols = { id: records.map(r => r.id) };
      for (const r of records) for (const k of Object.keys(r.fields)) if (!(k in cols)) cols[k] = [];
      for (const k of Object.keys(cols)) if (k !== 'id') cols[k] = records.map(r => r.fields[k] ?? '');
      return cols;
    },
    applyUserActions: actions => call('/apply', { method: 'POST', body: JSON.stringify(actions) }),
  } };
}

export async function runCollector({ docUrl, key, serviceKey, fetchFn = fetch, log = console.log }) {
  if (!key) throw new Error('clé du document de la DSI absente (variable DSI_DOC_KEY)');
  const { api, docId } = parseDocUrl(docUrl);
  const grist = restGrist({ api, docId, key, fetchFn });
  const backend = createGristBackend({ grist, fetchFn });
  const before = await backend.load();
  if (before.setup?.missing?.length) throw new Error('le document n’est pas préparé : ouvrez la console dans ce document et cliquez sur « Créer les tables »');
  if (before.storedKey) log('Attention : une clé est encore enregistrée dans la table Reglages. Elle n’est plus utilisée : effacez-la depuis la console (vue Probes).');
  const data = await backend.collect(progress => { if (progress?.progress) log(`  ${progress.progress.done}/${progress.progress.total} documents`); }, { apiKey: serviceKey })
    .catch(e => { throw e.message === 'key' ? new Error('clé du compte de service absente (variable GRIST_SERVICE_KEY)') : e; });
  const probes = data.docs.filter(d => d.source !== 'console').length;
  log(`Collecte terminée : ${data.docs.length} documents, ${probes} avec une probe, ${data.alerts.filter(a => !a.ignored).length} alertes.`);
  return data;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
  runCollector({ docUrl: arg('doc') || process.env.DSI_DOC_URL, key: process.env.DSI_DOC_KEY, serviceKey: process.env.GRIST_SERVICE_KEY })
    .catch(e => { console.error(`Échec : ${e.message}`); process.exit(1); });
}
