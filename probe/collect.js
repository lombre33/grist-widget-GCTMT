// La collecte de la probe : lit les tables de métadonnées par grist-plugin-api et les routes REST du document avec le jeton du widget.
// `grist` est injecté (le vrai objet en production, un faux dans les essais). Aucune table de données n'est lue.
import { emailsFromColumn, emailsFromRules, publicFromAnonymous, buildFiche, columnsToRecords, widgetsFromSections, accessFromDocAccess, aclFromTables, sharesFromTable } from '../shared/fiche.js';

import { PROBE_VERSION } from '../shared/tracking.js';

export { PROBE_VERSION };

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
// La liste des personnes : le jeton d'un widget n'y donne pas droit (403), mais la session de la personne qui a ouvert le document, si le navigateur l'envoie, oui.
// Le navigateur n'envoie le cookie de Grist (SameSite=Lax) que si la probe est servie depuis le même site que Grist (par exemple un sous-domaine) ; sinon la réponse est refusée et on garde l'import.
// Constaté sur un vrai Grist : lecture par cookie depuis une autre origine du même site = liste complète.
export async function readAccessBySession(fetchFn, base) {
  const res = await fetchFn(`${base}/access`, { credentials: 'include', headers: { Accept: 'application/json' } });
  if (!res.ok) { const err = new Error(`HTTP ${res.status}`); err.status = res.status; throw err; }
  const body = await res.json();
  if (!Array.isArray(body?.users) || body.personal) throw new Error('liste partielle');
  return { ...accessFromDocAccess(body), via: 'session' };
}

// Import manuel : la personne ouvre l'adresse de la liste des accès dans Grist (elle y est connectée) et colle le résultat. Rend l'objet access, ou lève une erreur lisible.
// Le visionneur JSON de Firefox copie, avec Ctrl+A, un arbre en texte (« email  "a@b.fr" ») et non du JSON : on sait aussi lire ce texte, en ne gardant que les champs utiles.
const USER_KEYS = ['id', 'name', 'email', 'access', 'parentAccess', 'isMember'];

function bodyFromTreeText(text) {
  const keys = [...USER_KEYS, 'maxInheritedRole', 'personal'];
  const re = new RegExp(`(?:^|[\\s{,"])(${keys.join('|')})"?\\s*[:\\t ]\\s*(?:"((?:[^"\\\\\\n]|\\\\.)*)"|([^\\s,}\\]]+))`, 'g');
  const users = []; let current = null; const top = {};
  for (const m of text.matchAll(re)) {
    const key = m[1]; const value = m[2] !== undefined ? m[2] : m[3];
    if (key === 'maxInheritedRole') { top.maxInheritedRole = value; continue; }
    if (key === 'personal') { top.personal = value === 'true'; continue; }
    // Un champ déjà vu ouvre la personne suivante.
    if (!current || key in current) { current = {}; users.push(current); }
    current[key] = key === 'isMember' ? value === 'true' : value;
  }
  return users.some(u => u.email) ? { ...top, users: users.filter(u => u.email) } : null;
}

export function parseAccessImport(text, now = new Date()) {
  const raw = String(text || '').trim();
  let body = null;
  try { body = JSON.parse(raw); } catch (error) {
    // Du texte autour du JSON (une ligne d'en-tête, un espace) : on garde de la première accolade à la dernière.
    const from = raw.indexOf('{'); const to = raw.lastIndexOf('}');
    if (from >= 0 && to > from) { try { body = JSON.parse(raw.slice(from, to + 1)); } catch (e) { body = null; } }
    body ||= bodyFromTreeText(raw);
    if (!body) throw new Error('json');
  }
  if (!Array.isArray(body?.users)) throw new Error('format');
  if (body.personal) throw new Error('partial');
  return { ...accessFromDocAccess(body), via: 'import', importedAt: now.toISOString() };
}

// Le niveau du public, vu comme un visiteur anonyme : la fiche du document sans jeton ni cookie (l'adresse de l'API du widget, sans « auth »).
export async function readPublicAccess(fetchFn, base, nowIso) {
  if (!base) return null;
  try {
    const res = await fetchFn(base, { credentials: 'omit', headers: { Accept: 'application/json' } });
    return publicFromAnonymous(res.status, res.ok ? await res.json().catch(() => null) : null, nowIso);
  } catch (error) { return null; }
}

export async function collect({ grist, fetchFn = fetch, now = () => new Date(), imported = null, trySession = true, readAttributes = true, accountEmail = null }) {
  const errors = [];
  const table = name => grist.docApi.fetchTable(name).then(columnsToRecords);
  const table0 = name => grist.docApi.fetchTable(name);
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

  let access = null, accessError = null, owner = false, states = null, webhooks = null, snapshotAt = null, publicAccess = null;
  if (token) {
    // usersForViewAs est refusé au jeton d'un widget sur Grist (403, constaté) : on ne l'appelle pas ; voir readAccessBySession.
    // Être propriétaire se voit autrement : /webhooks est réservé aux propriétaires et accepte le jeton.
    if (trySession) {
      try { access = await readAccessBySession(fetchFn, base); } catch (e) { accessError = e.status || e.message || 'erreur'; }
    }
    webhooks = await attempt([], 'webhooks', () => rest(fetchFn, base, token.token, '/webhooks'));
    owner = Boolean(webhooks);
    states = await attempt(errors, 'states', () => rest(fetchFn, base, token.token, '/states'));
    // La date de la dernière sauvegarde du document (sans stockage externe, l'instantané « current » en donne la date).
    const snaps = await attempt([], 'snapshots', () => rest(fetchFn, base, token.token, '/snapshots'));
    snapshotAt = (snaps?.snapshots || []).find(x => x.snapshotId === 'current')?.lastModified || null;
    publicAccess = await readPublicAccess(fetchFn, base, now().toISOString());
  }

  if (!access && imported?.users) access = imported;

  // La table d'appairage des règles (attributs utilisateur) : seule la colonne d'adresses est gardée, jamais les autres colonnes.
  let attributeUsers = null;
  if (readAttributes) {
    const defs = (resources && rules ? aclFromTables(resources, rules).attributes : []) || [];
    attributeUsers = [];
    for (const def of defs) {
      const columns = await attempt([], 'attributes', () => table0(def.tableId));
      const emails = columns ? emailsFromColumn(columns, def.lookupColId) : [];
      attributeUsers.push({ name: def.name, table: def.tableId, column: def.lookupColId, emails, readAt: now().toISOString() });
    }
    if (!attributeUsers.length) attributeUsers = null;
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
    access,
    acl: resources && rules ? aclFromTables(resources, rules) : null,
    shares: shares ? sharesFromTable(shares) : null,
    lastAction: states?.states?.[0] ? { n: states.states[0].n, h: states.states[0].h } : null,
    attributeUsers,
    ruleEmails: rules ? emailsFromRules(rules, [accountEmail]) : null,
    publicAccess,
    webhooks: webhooks ? (Array.isArray(webhooks.webhooks) ? webhooks.webhooks : []).map(w => ({ url: w.fields?.url || '', table: w.fields?.tableId || '', enabled: w.fields?.enabled !== false })) : null,
    collectedAt: now().toISOString(),
    collectedBy: 'probe',
    errors,
  });
  fiche.probeVersion = PROBE_VERSION;
  fiche.viewerRole = owner ? 'owners' : null;
  return { fiche, owner, docId, snapshotAt, base, accessError, raw: { resources, rules } };
}

// La date de dernière action : l'API ne donne que le numéro de l'action. On garde le dernier numéro vu et l'heure à laquelle il est apparu.
export function dateLastAction(previous, current, nowIso) {
  if (!current) return previous || null;
  if (previous && previous.n === current.n) return previous;
  return { n: current.n, h: current.h, at: nowIso, first: !previous };
}
