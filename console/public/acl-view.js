// Les règles d'accès avancées, présentées comme l'écran « Règles d'accès » de Grist : un bloc par ressource (toutes les tables, une table, des colonnes, une règle spéciale),
// des règles dans l'ordre où Grist les évalue, chacune avec sa condition et ses droits (vert : autorisé, rouge : refusé).
// Fonctions pures : le dessin est dans app.js.

// « +R-UD », « +CRUDS », « all », « none » : les droits dans l'ordre d'affichage de Grist (lire, modifier, créer, supprimer, structure).
export const PERMISSION_ORDER = Object.freeze(['R', 'U', 'C', 'D', 'S']);

export function parsePermissions(text) {
  const out = {};
  const raw = String(text || '').trim();
  if (raw === 'all') { for (const k of PERMISSION_ORDER) out[k] = '+'; return out; }
  if (raw === 'none') { for (const k of PERMISSION_ORDER) out[k] = '-'; return out; }
  let sign = '+';
  for (const c of raw) {
    if (c === '+' || c === '-') sign = c;
    else if (PERMISSION_ORDER.includes(c)) out[c] = sign;
  }
  return out;
}

const SPECIAL = Object.freeze({ AccessRules: 'accessRules', FullCopies: 'fullCopies', SchemaEdit: 'schemaEdit', SeedRule: 'seedRule' });

// Regroupe les règles d'une fiche (`fiche.acl.rules`, dans l'ordre de Grist) par ressource.
// Rend [{ kind: 'default'|'table'|'columns'|'special', table, columns, special, rules: [{ formula, everyone, permissions, memo }] }].
export function groupRules(rules = []) {
  const groups = new Map();
  for (const r of rules) {
    const table = r.table || '';
    const columns = r.columns || '';
    const key = `${table}\u0000${columns}`;
    if (!groups.has(key)) {
      const special = table === '*SPECIAL';
      const kind = special ? 'special' : table === '*' || table === '' ? 'default' : columns && columns !== '*' ? 'columns' : 'table';
      groups.set(key, { kind, table, columns, special: special ? (SPECIAL[columns] || columns) : null, rules: [] });
    }
    groups.get(key).rules.push({ formula: r.formula || '', everyone: !r.formula, permissions: parsePermissions(r.permissions), raw: r.permissions || '', memo: r.memo || '' });
  }
  // Même ordre que Grist : colonnes, tables, règle par défaut, puis les règles spéciales.
  const rank = { columns: 0, table: 1, default: 2, special: 3 };
  return [...groups.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || a.table.localeCompare(b.table));
}
