// Ce que le compte de service voit d'un document, selon son rôle. Sert à la version locale (client lourd), qui ne passe QUE par ce compte.
// Constaté dans un vrai Grist (test/explore-roles.mjs, 29/11/2026, compte de service natif invité sur le document) :
//  - lecteur sans règle : structure, widgets, règles d'accès ; PAS la liste des personnes (il ne se voit que lui), ni les webhooks. Il PEUT lire les données.
//  - lecteur + les deux règles de la probe : pareil, et les données lui sont cachées (records vides, sql refusé).
//  - éditeur : en plus, la liste des personnes du document. Il peut lire et MODIFIER les données.
//  - propriétaire : en plus, les webhooks (et /usersForViewAs). Il peut tout, y compris changer les droits et supprimer le document.
// Aucune dépendance : on reçoit la fiche déjà construite (shared/fiche.js).

export const PARTS = Object.freeze(['structure', 'widgets', 'rules', 'people', 'webhooks', 'public']);

// Les profils du compte, du plus sûr au plus risqué. `sees` : ce que Grist lui montre (constaté) ; `risk` : ce qu'il pourrait faire de plus que lire la structure.
export const PROFILES = Object.freeze({
  'viewers-blind': { sees: ['structure', 'widgets', 'rules', 'public'], risk: [] },
  viewers: { sees: ['structure', 'widgets', 'rules', 'public'], risk: ['readData'] },
  editors: { sees: ['structure', 'widgets', 'rules', 'people', 'public'], risk: ['readData', 'writeData'] },
  owners: { sees: ['structure', 'widgets', 'rules', 'people', 'webhooks', 'public'], risk: ['readData', 'writeData', 'changeAccess'] },
});
export const PROFILE_ORDER = Object.freeze(['viewers-blind', 'viewers', 'editors', 'owners']);

// Le profil du compte sur un document : son rôle, et pour un lecteur, s'il est aveuglé par la règle de la probe.
export function profileOf(fiche) {
  const role = fiche?.account?.role;
  if (!role) return null;
  if (role === 'owners' || role === 'editors') return role;
  return fiche.account.rules?.hideRows ? 'viewers-blind' : 'viewers';
}

// Pour chaque partie : 'ok' (lue), 'role' (le rôle ne la montre pas), 'error' (refus ou panne à la lecture).
export function visibilityOf(fiche) {
  const profile = profileOf(fiche);
  const failed = new Set((fiche?.errors || []).map(e => e.part === 'tables-meta' ? 'structure' : e.part === 'acl' ? 'rules' : e.part === 'access' ? 'people' : e.part));
  const has = {
    structure: fiche?.tables != null,
    widgets: fiche?.widgets != null,
    rules: fiche?.acl != null,
    people: fiche?.access != null,
    webhooks: fiche?.webhooks != null,
    public: fiche?.publicAccess != null && fiche.publicAccess.state !== 'unknown',
  };
  const parts = Object.fromEntries(PARTS.map(p => [p, has[p] ? 'ok' : failed.has(p) ? 'error' : 'role']));
  return { profile, parts, risk: profile ? PROFILES[profile].risk : [] };
}

// Le résumé pour l'écran « Compte » : combien de documents par profil, et ce que chaque profil a réellement donné.
export function accountSummary(docs = []) {
  const byProfile = Object.fromEntries(PROFILE_ORDER.map(p => [p, { count: 0, parts: Object.fromEntries(PARTS.map(x => [x, 0])) }]));
  let unknown = 0;
  for (const f of docs) {
    if (f.gone) continue;
    const v = visibilityOf(f);
    if (!v.profile) { unknown++; continue; }
    const row = byProfile[v.profile];
    row.count++;
    for (const p of PARTS) if (v.parts[p] === 'ok') row.parts[p]++;
  }
  const risky = PROFILE_ORDER.filter(p => PROFILES[p].risk.length && byProfile[p].count).reduce((n, p) => n + byProfile[p].count, 0);
  return { byProfile, unknown, risky };
}
