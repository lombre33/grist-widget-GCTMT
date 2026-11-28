// Collecte de Ground Control : parcourt les orgs, workspaces et documents visibles par le compte de service, et bâtit une fiche par document.
// Ne lit jamais une table de données : seulement la liste d'accès, la structure et les tables de métadonnées _grist_*.
// `fetchJson(path)` est injecté : la vraie API (clé du compte de service) ou le jeu de démonstration (console/demo.mjs).
import {
  buildFiche, restRecords, widgetsFromSections, accessFromDocAccess, aclFromTables, sharesFromTable,
} from '../shared/fiche.js';
import { evaluate, mergePolicy } from '../shared/rules.js';

// L'adresse de l'instance telle qu'on la tape : avec ou sans https://, avec un « / » ou « /api » de trop.
export function normalizeBaseUrl(input) {
  let url = String(input || '').trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url;
}

export function makeApiFetch({ baseUrl, apiKey, fetchFn = fetch }) {
  const root = normalizeBaseUrl(baseUrl);
  return async function fetchJson(path) {
    let res;
    try {
      res = await fetchFn(root + path, { headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } });
    } catch (cause) {
      // Le navigateur ne dit pas pourquoi (adresse fausse, certificat, filtrage, ou l'instance refuse les appels d'un autre site : CORS).
      const err = new Error(`network ${root}`);
      err.network = true; err.url = root; err.cause = cause;
      throw err;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`${res.status} ${path}`);
      err.status = res.status;
      err.detail = text.slice(0, 200);
      throw err;
    }
    return res.json();
  };
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

// Lit une partie ; un refus (403, 404) n'arrête pas la fiche : la partie reste vide et l'erreur est notée.
async function attempt(errors, part, fn) {
  try { return await fn(); } catch (e) { errors.push({ part, status: e.status || null, message: e.message }); return null; }
}

export async function collectDoc(fetchJson, { doc, workspace, org, gristUrl }) {
  const errors = [];
  // Sur une instance à plusieurs orgs, les routes d'un document passent par /o/{domaine}.
  const prefix = org.domain ? `/o/${encodeURIComponent(org.domain)}` : '';
  const api = `${prefix}/api/docs/${encodeURIComponent(doc.id)}`;
  const records = table => fetchJson(`${api}/tables/${table}/records`).then(restRecords);

  const [accessBody, tablesBody, sections, views, gristTables, aclResources, aclRules, shares, states, webhooks] = await Promise.all([
    attempt(errors, 'access', () => fetchJson(`${prefix}/api/docs/${encodeURIComponent(doc.id)}/access`)),
    attempt(errors, 'tables', () => fetchJson(`${api}/tables`)),
    attempt(errors, 'widgets', () => records('_grist_Views_section')),
    attempt(errors, 'pages', () => records('_grist_Views')),
    attempt(errors, 'tables-meta', () => records('_grist_Tables')),
    attempt(errors, 'acl', () => records('_grist_ACLResources')),
    attempt(errors, 'acl', () => records('_grist_ACLRules')),
    attempt(errors, 'shares', () => records('_grist_Shares')),
    attempt(errors, 'states', () => fetchJson(`${api}/states`)),
    // Réservé aux owners : un compte lecteur reçoit un refus, attendu.
    attempt([], 'webhooks', () => fetchJson(`${api}/webhooks`)),
  ]);

  let tables = null;
  if (tablesBody?.tables) {
    tables = await pool(tablesBody.tables, 4, async t => {
      const cols = await attempt([], 'columns', () => fetchJson(`${api}/tables/${encodeURIComponent(t.id)}/columns`));
      return { tableId: t.id, columns: cols?.columns ? cols.columns.length : null };
    });
  }

  const docUrl = gristUrl ? `${gristUrl.replace(/\/+$/, '')}${prefix}/doc/${encodeURIComponent(doc.urlId || doc.id)}` : null;
  return buildFiche({
    docId: doc.id,
    name: doc.name,
    workspace: workspace.name,
    org: org.name,
    url: docUrl,
    updatedAt: doc.updatedAt || null,
    lastAction: states?.states?.[0] ? { n: states.states[0].n, h: states.states[0].h } : null,
    collectedBy: 'console',
    tables,
    pages: views ? views.map(v => v.name).filter(Boolean) : null,
    widgets: sections ? widgetsFromSections(sections, views || [], gristTables || []) : null,
    // Un compte lecteur (le compte d'inventaire) ne voit que lui-même dans la liste (`personal: true`, constaté) : ce n'est pas la liste du document, on ne s'en sert pas (sinon « aucun propriétaire »).
    access: accessBody && !accessBody.personal ? accessFromDocAccess(accessBody) : null,
    acl: aclResources && aclRules ? aclFromTables(aclResources, aclRules) : null,
    shares: shares ? sharesFromTable(shares) : null,
    webhooks: webhooks ? (Array.isArray(webhooks.webhooks) ? webhooks.webhooks : []).map(w => ({ url: w.fields?.url || '', table: w.fields?.tableId || '', enabled: w.fields?.enabled !== false })) : null,
    errors,
  });
}

export async function collectAll(fetchJson, { gristUrl, policy, onProgress } = {}) {
  const startedAt = new Date().toISOString();
  const orgs = await fetchJson('/api/orgs');
  const jobs = [];
  const seen = new Set();
  for (const org of orgs) {
    const workspaces = await fetchJson(`/api/orgs/${org.id}/workspaces`).catch(() => []);
    for (const workspace of workspaces) {
      for (const doc of workspace.docs || []) {
        if (seen.has(doc.id)) continue;
        seen.add(doc.id);
        jobs.push({ doc, workspace, org });
      }
    }
  }
  let done = 0;
  const docs = await pool(jobs, 3, async job => {
    const fiche = await collectDoc(fetchJson, { ...job, gristUrl });
    onProgress?.(++done, jobs.length);
    return fiche;
  });
  const merged = mergePolicy(policy);
  const alerts = docs.flatMap(f => evaluate(f, merged));
  return { startedAt, collectedAt: new Date().toISOString(), docs, alerts };
}

// « Tester la connexion » : dit en une phrase ce qui bloque. kind : ok | network | auth | http.
export async function diagnoseConnection(fetchJson) {
  try {
    const user = await fetchJson('/api/profile/user');
    return { kind: 'ok', who: user?.email || user?.name || '' };
  } catch (e) {
    if (e.network) return { kind: 'network', url: e.url };
    if (e.status === 401 || e.status === 403) return { kind: 'auth', status: e.status };
    return { kind: 'http', status: e.status || 0 };
  }
}
