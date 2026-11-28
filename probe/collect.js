// La collecte de la probe : lit les tables de métadonnées par grist-plugin-api et les routes REST du document avec le jeton du widget.
// `grist` est injecté (le vrai objet en production, un faux dans les essais). Aucune table de données n'est lue.
import { buildFiche, columnsToRecords, widgetsFromSections, accessFromViewAs, aclFromTables, sharesFromTable } from '../shared/fiche.js';

export const PROBE_VERSION = '0.5.0';

async function attempt(errors, part, fn) {
  try { return await fn(); } catch (e) { errors.push({ part, message: String(e?.message || e).slice(0, 160) }); return null; }
}

async function rest(fetchFn, base, token, route) {
  const res = await fetchFn(`${base}${route}${route.includes('?') ? '&' : '?'}auth=${encodeURIComponent(token)}`);
  if (!res.ok) { const err = new Error(`HTTP ${res.status}`); err.status = res.status; throw err; }
  return res.json();
}

export function docIdFromBase(baseUrl) {
  // L'adresse de l'API est `…/o/<org>/api/docs/<id>` : l'organisation peut elle-même s'appeler « docs ».
  const m = /\/api\/docs\/([^/?#]+)/.exec(baseUrl || '') || /\/docs\/([^/?#]+)\/?$/.exec(baseUrl || '');
  return m ? decodeURIComponent(m[1]) : null;
}

// Le jeton d'un widget porte l'identifiant complet du document ; l'adresse de l'API n'en garde qu'un préfixe (Grist y met l'identifiant court).
export function docIdFromToken(token) {
  try {
    const payload = JSON.parse(atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.docId === 'string' ? payload.docId : null;
  } catch (error) { return null; }
}

// Rend { fiche, owner, docId, raw } où raw garde les lignes brutes des règles (pour planifier les règles du compte).
export async function collect({ grist, fetchFn = fetch, now = () => new Date() }) {
  const errors = [];
  const table = name => grist.docApi.fetchTable(name).then(columnsToRecords);
  const token = await attempt(errors, 'token', () => grist.docApi.getAccessToken({ readOnly: false }));
  const base = token?.baseUrl || null;
  const docId = docIdFromToken(token?.token) || docIdFromBase(base);

  const [sections, views, gristTables, columns, resources, rules, shares] = await Promise.all([
    attempt(errors, 'widgets', () => table('_grist_Views_section')),
    attempt(errors, 'pages', () => table('_grist_Views')),
    attempt(errors, 'tables', () => table('_grist_Tables')),
    attempt([], 'columns', () => table('_grist_Tables_column')),
    attempt(errors, 'acl', () => table('_grist_ACLResources')),
    attempt(errors, 'acl', () => table('_grist_ACLRules')),
    attempt(errors, 'shares', () => table('_grist_Shares')),
  ]);

  let viewAs = null, owner = false, states = null, webhooks = null, snapshotAt = null;
  if (token) {
    // La liste des personnes (usersForViewAs) est refusée au jeton d'un widget sur Grist (403, constaté) : on ne l'appelle pas, la console l'obtient par le compte de service.
    // Être propriétaire se voit autrement : /webhooks est réservé aux propriétaires et accepte le jeton.
    webhooks = await attempt([], 'webhooks', () => rest(fetchFn, base, token.token, '/webhooks'));
    owner = Boolean(webhooks);
    states = await attempt(errors, 'states', () => rest(fetchFn, base, token.token, '/states'));
    // La date de la dernière sauvegarde du document (sans stockage externe, l'instantané « current » en donne la date).
    const snaps = await attempt([], 'snapshots', () => rest(fetchFn, base, token.token, '/snapshots'));
    snapshotAt = (snaps?.snapshots || []).find(x => x.snapshotId === 'current')?.lastModified || null;
  }

  const columnCount = new Map();
  for (const c of columns || []) if (!String(c.colId).startsWith('gristHelper_')) columnCount.set(c.parentId, (columnCount.get(c.parentId) || 0) + 1);
  const tables = gristTables ? gristTables.map(t => ({ tableId: t.tableId, columns: columnCount.get(t.id) ?? null })) : null;
  const docName = await attempt([], 'name', () => grist.docApi.getDocName());

  const fiche = buildFiche({
    docId,
    name: docName,
    tables,
    pages: views ? views.map(v => v.name).filter(Boolean) : null,
    widgets: sections && views && gristTables ? widgetsFromSections(sections, views, gristTables) : null,
    access: viewAs ? accessFromViewAs(viewAs) : null,
    acl: resources && rules ? aclFromTables(resources, rules) : null,
    shares: shares ? sharesFromTable(shares) : null,
    lastAction: states?.states?.[0] ? { n: states.states[0].n, h: states.states[0].h } : null,
    webhooks: webhooks ? (Array.isArray(webhooks.webhooks) ? webhooks.webhooks : []).map(w => ({ url: w.fields?.url || '', table: w.fields?.tableId || '', enabled: w.fields?.enabled !== false })) : null,
    collectedAt: now().toISOString(),
    collectedBy: 'probe',
    errors,
  });
  fiche.probeVersion = PROBE_VERSION;
  fiche.viewerRole = owner ? 'owners' : null;
  return { fiche, owner, docId, snapshotAt, raw: { resources, rules } };
}

// La date de dernière action : l'API ne donne que le numéro de l'action. On garde le dernier numéro vu et l'heure à laquelle il est apparu.
export function dateLastAction(previous, current, nowIso) {
  if (!current) return previous || null;
  if (previous && previous.n === current.n) return previous;
  return { n: current.n, h: current.h, at: nowIso, first: !previous };
}
