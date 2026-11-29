// Collecte de Ground Control : parcourt les orgs, workspaces et documents visibles par le compte de service, et bâtit une fiche par document.
// Ne lit jamais une table de données : seulement la liste d'accès, la structure et les tables de métadonnées _grist_*.
// `fetchJson(path)` est injecté : la vraie API (clé du compte de service) ou le jeu de démonstration (console/demo.mjs).
import {
  buildFiche, restRecords, widgetsFromSections, accessFromDocAccess, aclFromTables, sharesFromTable,
  emailsFromRules, emailsFromColumn, publicFromAnonymous,
} from '../shared/fiche.js';
import { evaluate, mergePolicy } from '../shared/rules.js';
import { goneStatus } from '../shared/tracking.js';
import { blindRulesStatus } from '../probe/acl.js';

// Les adresses de la table d'appairage, relues par le compte : seulement si ses règles le rendent aveugle (masquage complet) ET si la probe a posé
// l'exception sur cette colonne. Les autres colonnes arrivent alors « CENSORED » (constaté) et ne sont de toute façon pas gardées.
async function attributeUsersByAccount(fetchJson, api, acl, status, nowIso) {
  if (!status?.hideRows || !status.emailColumns?.length) return null;
  const out = [];
  for (const def of acl?.attributes || []) {
    const allowed = status.emailColumns.find(c => c.tableId === def.tableId && c.colId === def.lookupColId);
    if (!allowed) continue;
    const rows = await fetchJson(`${api}/tables/${encodeURIComponent(def.tableId)}/records`).then(restRecords).catch(() => null);
    if (!rows) continue;
    const emails = emailsFromColumn({ [def.lookupColId]: rows.map(r => r[def.lookupColId]) }, def.lookupColId);
    out.push({ name: def.name, table: def.tableId, column: def.lookupColId, emails, readAt: nowIso, via: 'account' });
  }
  return out.length ? out : null;
}

// Le compte d'inventaire dans la réponse de /access : un lecteur n'y voit que lui-même (`personal: true`), un éditeur voit plus. Son rôle effectif : direct ou hérité de l'espace ou de l'organisation.
export function accountFromAccess(body, email) {
  if (!body || !email) return null;
  const me = (body.users || []).find(u => (u.email || '').toLowerCase() === email.toLowerCase());
  if (!me) return null;
  return { email: email.toLowerCase(), role: me.access || me.parentAccess || null, inherited: !me.access && Boolean(me.parentAccess) };
}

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

// Les appels d'un visiteur anonyme (sans clé ni cookie) : la seule chose qu'on en tire est la fiche d'un document, pour savoir s'il est public et à quel niveau.
// Un navigateur peut les faire depuis n'importe quel site (Grist répond aux origines inconnues tant qu'il n'y a pas d'identifiants, constaté sur le Grist de la DINUM).
// Rend { status, body } ; status 0 si le réseau a échoué.
export function makeAnonFetch({ baseUrl, fetchFn = fetch }) {
  const root = normalizeBaseUrl(baseUrl);
  return async function anonFetch(path) {
    try {
      const res = await fetchFn(root + path, { credentials: 'omit', headers: { Accept: 'application/json' } });
      return { status: res.status, body: res.ok ? await res.json().catch(() => null) : null };
    } catch (error) { return { status: 0, body: null }; }
  };
}

// Le niveau du public d'un document, par un appel anonyme. null si on ne sait pas faire l'appel.
export async function checkPublic(anonFetch, { docId, orgDomain }, nowIso = new Date().toISOString()) {
  if (!anonFetch) return null;
  const prefix = orgDomain ? `/o/${encodeURIComponent(orgDomain)}` : '';
  const { status, body } = await anonFetch(`${prefix}/api/docs/${encodeURIComponent(docId)}`);
  return status ? publicFromAnonymous(status, body, nowIso) : null;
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

export async function collectDoc(fetchJson, { doc, workspace, org, gristUrl, accountEmail = null, anonFetch = null }) {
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

  // Le compte d'inventaire : son rôle, et ses deux règles (celle qui masque les lignes, celle qui laisse lire les règles). Sans la seconde, Grist rend une liste de règles VIDE
  // (constaté : 200 et zéro ligne) : « aucune règle visible » ne veut donc pas dire « aucune règle ».
  const account = accountFromAccess(accessBody, accountEmail);
  const blind = aclResources && aclRules && accountEmail ? blindRulesStatus(aclResources, aclRules, accountEmail) : null;
  if (account && blind) {
    const { emailColumns, ...status } = blind;
    account.rules = { ...status, emailColumns: emailColumns.map(({ tableId, colId }) => ({ tableId, colId })), visible: aclRules.length > 0 };
  }
  const acl = aclResources && aclRules ? aclFromTables(aclResources, aclRules) : null;
  const nowIso = new Date().toISOString();
  const [attributeUsers, publicAccess] = await Promise.all([
    attributeUsersByAccount(fetchJson, api, acl, blind, nowIso),
    checkPublic(anonFetch, { docId: doc.id, orgDomain: org.domain || null }, nowIso),
  ]);

  const docUrl = gristUrl ? `${gristUrl.replace(/\/+$/, '')}${prefix}/doc/${encodeURIComponent(doc.urlId || doc.id)}` : null;
  return buildFiche({
    docId: doc.id,
    name: doc.name,
    workspace: workspace.name,
    org: org.name,
    orgDomain: org.domain || null,
    url: docUrl,
    account,
    updatedAt: doc.updatedAt || null,
    lastAction: states?.states?.[0] ? { n: states.states[0].n, h: states.states[0].h } : null,
    collectedBy: 'console',
    tables,
    pages: views ? views.map(v => v.name).filter(Boolean) : null,
    widgets: sections ? widgetsFromSections(sections, views || [], gristTables || []) : null,
    // Un compte lecteur (le compte d'inventaire) ne voit que lui-même dans la liste (`personal: true`, constaté) : ce n'est pas la liste du document, on ne s'en sert pas (sinon « aucun propriétaire »).
    // Un éditeur reçoit aussi `personal: true`, mais avec toute la liste du document (constaté, test/explore-roles.mjs) : elle sert.
    access: accessBody && (!accessBody.personal || ['editors', 'owners'].includes(account?.role)) ? accessFromDocAccess(accessBody) : null,
    acl,
    attributeUsers,
    ruleEmails: aclRules ? emailsFromRules(aclRules, [accountEmail]) : null,
    publicAccess,
    // Dans un espace personnel, la seule personne que le compte peut nommer : le propriétaire de l'espace (son nom affiché, pas son adresse).
    personalOwner: org.owner?.name ? { name: org.owner.name } : null,
    shares: shares ? sharesFromTable(shares) : null,
    webhooks: webhooks ? (Array.isArray(webhooks.webhooks) ? webhooks.webhooks : []).map(w => ({ url: w.fields?.url || '', table: w.fields?.tableId || '', enabled: w.fields?.enabled !== false })) : null,
    errors,
  });
}

// `known` : les documents déjà connus de la console ({ docId, orgDomain }). Ceux que la collecte ne voit plus sont classés un par un (corbeille, supprimé, accès retiré).
// `complete` est faux si une organisation n'a pas pu être lue : on ne conclut alors à aucune disparition.
export async function collectAll(fetchJson, { gristUrl, policy, onProgress, known = [], anonFetch = null } = {}) {
  const startedAt = new Date().toISOString();
  const orgs = await fetchJson('/api/orgs');
  const accountEmail = await fetchJson('/api/profile/user').then(u => u?.email || null).catch(() => null);
  const jobs = [];
  const seen = new Set();
  let complete = true;
  for (const org of orgs) {
    const workspaces = await fetchJson(`/api/orgs/${org.id}/workspaces`).catch(() => { complete = false; return []; });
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
    const fiche = await collectDoc(fetchJson, { ...job, gristUrl, accountEmail, anonFetch });
    onProgress?.(++done, jobs.length);
    return fiche;
  });
  const gone = [];
  if (complete) {
    const lost = known.filter(k => k?.docId && !seen.has(k.docId));
    await pool(lost, 3, async k => {
      const prefix = k.orgDomain ? `/o/${encodeURIComponent(k.orgDomain)}` : '';
      let error = null;
      try { await fetchJson(`${prefix}/api/docs/${encodeURIComponent(k.docId)}/states`); } catch (e) { error = e; }
      // Lisible par un appel direct mais absent des listes, ou réseau coupé : on ne conclut rien.
      if (!error || error.network) return;
      gone.push({ docId: k.docId, status: goneStatus(error) });
    });
  }
  const merged = mergePolicy(policy);
  const alerts = docs.flatMap(f => evaluate(f, merged));
  return { startedAt, collectedAt: new Date().toISOString(), docs, alerts, gone, complete, accountEmail };
}

// « Tester la connexion » : dit en une phrase ce qui bloque. kind : ok | network | auth | http.
export async function diagnoseConnection(fetchJson) {
  try {
    const user = await fetchJson('/api/profile/user');
    return { kind: 'ok', who: user?.email || user?.name || '' };
  } catch (e) {
    if (e.network) return { kind: 'network', url: e.url, ...(e.formula ? { formula: e.formula, detail: e.detail || '' } : {}) };
    if (e.status === 401 || e.status === 403) return { kind: 'auth', status: e.status };
    return { kind: 'http', status: e.status || 0 };
  }
}
