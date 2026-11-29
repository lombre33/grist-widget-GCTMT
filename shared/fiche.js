// La « fiche » d'un document : tout ce que Ground Control sait d'un document Grist, sauf sa donnée.
// Le même module sert à la console (Node, données lues par l'API REST avec le compte de service) et à la probe (navigateur, données lues par grist-plugin-api).
// Aucune dépendance, aucun accès réseau ici : on reçoit des lignes déjà lues et on les met en forme.

export const FICHE_VERSION = 1;

// Adresses spéciales de Grist : partager avec elles ouvre le document au public (app/common/UserAPI.ts).
export const PUBLIC_EMAILS = Object.freeze(['everyone@getgrist.com', 'anon@getgrist.com']);

const ROLE_ORDER = ['guests', 'viewers', 'editors', 'owners'];

export function roleRank(role) { return ROLE_ORDER.indexOf(role); }

export function weakestRole(a, b) {
  if (!a || !b) return null;
  return roleRank(a) <= roleRank(b) ? a : b;
}

export function parseJson(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
}

// fetchTable de grist-plugin-api rend des colonnes ({ id: [...], col: [...] }) ; l'API REST rend des lignes ({ records: [{ id, fields }] }). On ramène tout à des lignes plates.
export function columnsToRecords(columns) {
  if (!columns || !Array.isArray(columns.id)) return [];
  const keys = Object.keys(columns);
  return columns.id.map((_, i) => Object.fromEntries(keys.map(k => [k, columns[k][i]])));
}

export function restRecords(body) {
  if (!body || !Array.isArray(body.records)) return [];
  return body.records.map(r => ({ id: r.id, ...r.fields }));
}

function hostOf(url) {
  try { return new URL(url).host.toLowerCase(); } catch { return null; }
}

function protocolOf(url) {
  try { return new URL(url).protocol; } catch { return null; }
}

// Les widgets personnalisés : les sections de type « custom », dont la configuration est dans options.customView (une chaîne JSON dans une chaîne JSON).
// Le widget « Major Tom » (la probe) : son adresse porte la clé du formulaire de dépôt et la politique. On ne la garde pas dans la fiche (elle gonflerait la ligne et la clé n'a rien à y faire) :
// on note seulement que la probe est là, avec son adresse sans paramètres.
export function probeUrl(url) {
  try {
    const u = new URL(url);
    if (!/\/probe\/index\.html$/.test(u.pathname) || !['share', 'console', 'grist'].some(k => u.searchParams.has(k))) return null;
    return `${u.origin}${u.pathname}`;
  } catch (error) { return null; }
}

export function widgetsFromSections(sections = [], views = [], tables = []) {
  const viewName = new Map(views.map(v => [v.id, v.name]));
  const tableId = new Map(tables.map(t => [t.id, t.tableId]));
  const widgets = [];
  for (const s of sections) {
    if (s.parentKey !== 'custom') continue;
    const options = parseJson(s.options);
    const custom = parseJson(options.customView);
    const def = custom.widgetDef || {};
    const rawUrl = custom.url || def.url || null;
    const probe = rawUrl ? probeUrl(rawUrl) : null;
    const url = probe || rawUrl;
    widgets.push({
      probe: Boolean(probe),
      sectionId: s.id,
      title: s.title || def.name || '',
      page: viewName.get(s.parentId) || '',
      table: tableId.get(s.tableRef) || '',
      url,
      host: url ? hostOf(url) : null,
      protocol: url ? protocolOf(url) : null,
      widgetId: custom.widgetId || null,
      widgetName: def.name || null,
      access: custom.access || 'none',
      mode: custom.mode || (url ? 'url' : 'plugin'),
    });
  }
  return widgets;
}

// La liste d'accès lue par GET /api/docs/{id}/access (console) : un rôle direct (access) ou hérité (parentAccess), plafonné par maxInheritedRole.
export function accessFromDocAccess(body) {
  const users = [];
  let publicRole = null;
  const maxInherited = body?.maxInheritedRole ?? 'owners';
  for (const u of body?.users || []) {
    const inherited = u.parentAccess ? weakestRole(u.parentAccess, maxInherited) : null;
    const role = u.access && inherited ? (roleRank(u.access) >= roleRank(inherited) ? u.access : inherited) : (u.access || inherited);
    if (!role) continue;
    const email = (u.email || '').toLowerCase();
    if (PUBLIC_EMAILS.includes(email)) { publicRole = maxRole(publicRole, role); continue; }
    users.push({ email, name: u.name || '', role, source: u.access ? 'direct' : 'inherited', member: u.isMember !== false });
  }
  return { users, publicRole, complete: true };
}

// La liste d'accès lue par GET /api/docs/{id}/usersForViewAs (probe, owner seulement) : déjà aplatie ; le niveau du public est celui de l'utilisateur exemple « unknown ».
export function accessFromViewAs(body) {
  const users = [];
  let publicRole = null;
  for (const u of body?.users || []) {
    const email = (u.email || '').toLowerCase();
    if (!u.access) continue;
    if (PUBLIC_EMAILS.includes(email)) { publicRole = maxRole(publicRole, u.access); continue; }
    users.push({ email, name: u.name || '', role: u.access, source: 'unknown', member: null });
  }
  const unknown = (body?.exampleUsers || []).find(u => (u.email || '').startsWith('unknown@'));
  if (unknown && unknown.access) publicRole = maxRole(publicRole, unknown.access);
  return { users, publicRole, complete: true };
}

function maxRole(a, b) {
  if (!a) return b;
  if (!b) return a;
  return roleRank(a) >= roleRank(b) ? a : b;
}

// Règles avancées : une ligne par règle, avec sa ressource lisible. Les règles d'attributs utilisateur (userAttributes) sont comptées à part.
export function aclFromTables(resources = [], rules = []) {
  const resource = new Map(resources.map(r => [r.id, r]));
  const out = [];
  let userAttributes = 0;
  const attributes = [];
  for (const r of rules) {
    if (r.userAttributes) {
      userAttributes++;
      // « Attribut utilisateur » : une table d'appairage (par exemple Équipes : e-mail, équipe) que les règles consultent pour savoir qui est qui.
      const def = parseJson(r.userAttributes);
      if (def.tableId && def.lookupColId) attributes.push({ name: def.name || '', tableId: def.tableId, lookupColId: def.lookupColId, charId: def.charId || '' });
      continue;
    }
    const res = resource.get(r.resource) || {};
    out.push({
      table: res.tableId || '',
      columns: res.colIds || '',
      formula: r.aclFormula || '',
      permissions: r.permissionsText || '',
      memo: r.memo || '',
      position: r.rulePos ?? null,
    });
  }
  return { rules: out, userAttributes, attributes };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Les e-mails d'une colonne de la table d'appairage : seulement cette colonne, jamais les autres. `columns` : { colId: [valeurs] } (format de fetchTable).
// Une colonne qui n'est pas une colonne d'adresses (aucune valeur ne ressemble à un e-mail) ne rend rien.
export function emailsFromColumn(columns, colId, max = 500) {
  const values = Array.isArray(columns?.[colId]) ? columns[colId] : [];
  const seen = new Set();
  for (const v of values) {
    const email = String(v ?? '').trim().toLowerCase();
    if (EMAIL_RE.test(email)) seen.add(email);
    if (seen.size >= max) break;
  }
  return [...seen];
}

// Les adresses écrites en dur dans les formules des règles (« user.Email == 'a@b.fr' », « user.Email in [...] ») : les personnes que les règles désignent nommément.
// `exclude` : les adresses à ne pas compter (le compte d'inventaire, cité par ses propres règles).
const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
export function emailsFromRules(rules = [], exclude = [], max = 200) {
  const skip = new Set(exclude.filter(Boolean).map(e => e.toLowerCase()));
  const seen = new Set();
  for (const r of rules) {
    for (const m of String(r.aclFormula || '').match(EMAIL_IN_TEXT) || []) {
      const email = m.toLowerCase();
      if (!skip.has(email) && !PUBLIC_EMAILS.includes(email)) seen.add(email);
      if (seen.size >= max) return [...seen];
    }
  }
  return [...seen].sort();
}

// L'accès public vu par un visiteur anonyme (GET /api/docs/{id} sans clé ni cookie). Constaté sur un vrai Grist :
// 200 avec access « viewers » ou « editors » = public à ce niveau ; 403 = pas public ; 404 = supprimé (ou, s'il était public, à la corbeille).
// Un document privé mis à la corbeille rend encore 403 : seul le compte de service distingue la corbeille.
export function publicFromAnonymous(status, body, checkedAt = new Date().toISOString()) {
  if (status === 200) return { state: 'public', role: ROLE_ORDER.includes(body?.access) ? body.access : 'viewers', checkedAt };
  if (status === 403 || status === 401) return { state: 'private', role: null, checkedAt };
  if (status === 404) return { state: 'gone', role: null, checkedAt };
  return { state: 'unknown', role: null, checkedAt };
}

// Formulaires et pages publiés par lien (_grist_Shares). Le linkId est une clé d'accès public : on ne le garde pas.
export function sharesFromTable(shares = []) {
  return shares.map(s => {
    const options = parseJson(s.options);
    return { label: s.label || '', published: options.publish !== false };
  });
}

// Assemble la fiche. Chaque partie peut manquer (null) : la lecture a échoué ou n'était pas permise ; `missing` dit lesquelles.
export function buildFiche(input) {
  const missing = [];
  const part = (name, value) => { if (value == null) missing.push(name); return value ?? null; };
  const tables = part('tables', input.tables);
  return {
    version: FICHE_VERSION,
    docId: input.docId,
    name: input.name || null,
    workspace: input.workspace || null,
    org: input.org || null,
    orgDomain: input.orgDomain || null,
    url: input.url || null,
    account: input.account ?? null,
    updatedAt: input.updatedAt || null,
    lastAction: input.lastAction || null,
    collectedAt: input.collectedAt || new Date().toISOString(),
    collectedBy: input.collectedBy || 'console',
    tables: tables ? tables.filter(t => !t.tableId?.startsWith('GristHidden_')).map(t => ({ id: t.tableId, columns: t.columns ?? null })) : null,
    pages: part('pages', input.pages),
    widgets: part('widgets', input.widgets),
    access: part('access', input.access),
    acl: part('acl', input.acl),
    shares: part('shares', input.shares),
    webhooks: input.webhooks ?? null,
    attributeUsers: input.attributeUsers ?? null,
    // Ce que le compte apprend sans liste des personnes : les adresses citées dans les règles, le niveau du public vu par un anonyme, le propriétaire d'un espace personnel.
    ruleEmails: input.ruleEmails ?? null,
    publicAccess: input.publicAccess ?? null,
    personalOwner: input.personalOwner ?? null,
    missing,
    errors: input.errors || [],
  };
}
