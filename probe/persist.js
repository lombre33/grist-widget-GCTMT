// Ce que la probe retient d'une ouverture à l'autre : le dernier numéro d'action vu (et l'heure), et la dernière fiche déposée.
// Dans un widget Grist, le stockage du navigateur est souvent refusé (cadre isolé) : on garde ces valeurs dans les options du widget, qui vivent dans le document.
// Une écriture d'option est une action du document : on n'écrit que si la valeur change, et la probe compte son propre coup (voir expectedAfterWrite).
export const OPTION_KEY = 'gc';

// Constat (essai réel 0.10) : une option posée par le widget reste un brouillon de Grist tant que personne ne clique « Enregistrer » sur la section ;
// au rechargement du document (par exemple après « Activer l'inventaire », qui change les règles d'accès), elle est perdue.
// On écrit donc aux deux endroits, datés, et on relit le plus récent des deux.
export function createPersist({ grist, storage } = {}) {
  const local = () => { try { return storage ?? globalThis.localStorage ?? null; } catch { return null; } };
  const at = v => (v && typeof v === 'object' && Date.parse(v._at)) || 0;
  return {
    async read() {
      let fromOptions = null, fromLocal = null;
      try { const v = await grist?.getOption?.(OPTION_KEY); if (v && typeof v === 'object') fromOptions = v; } catch { /* options indisponibles */ }
      try { const v = JSON.parse(local()?.getItem(OPTION_KEY) || 'null'); if (v && typeof v === 'object') fromLocal = v; } catch { /* stockage refusé */ }
      if (fromOptions && fromLocal) return at(fromLocal) > at(fromOptions) ? fromLocal : fromOptions;
      return fromOptions || fromLocal || {};
    },
    // Rend 'document', 'navigateur', 'les deux' ou null selon l'endroit où la valeur a pu être gardée.
    async write(value) {
      if (value && typeof value === 'object') value._at = new Date().toISOString();
      let doc = false, nav = false;
      try { await grist.setOption(OPTION_KEY, value); doc = true; } catch { /* lecture seule ou indisponible */ }
      try { local().setItem(OPTION_KEY, JSON.stringify(value)); nav = true; } catch { /* stockage refusé */ }
      return doc && nav ? 'les deux' : doc ? 'document' : nav ? 'navigateur' : null;
    },
  };
}

// L'écriture de l'option est elle-même une action du document : le numéro vu après elle est le numéro avant, plus un.
export const expectedAfterWrite = n => n + 1;

// L'empreinte d'une fiche pour savoir si elle a changé : sans ce qui bouge à chaque ouverture ou à chaque écriture de la probe.
export function ficheHash(fiche) {
  const { collectedAt, lastAction, lastActionAt, lastActionFirst, publicAccess, attributeUsers, ...rest } = fiche;
  // L'heure d'une vérification ou d'une lecture ne change pas la fiche ; leur résultat, si.
  if (publicAccess) rest.publicAccess = { state: publicAccess.state, role: publicAccess.role };
  if (attributeUsers) rest.attributeUsers = attributeUsers.map(({ readAt, ...a }) => a);
  return JSON.stringify(rest);
}

// Les champs d'un dépôt. La table Depots (console 0.8) ne reçoit que la fiche ; l'ancienne table Fiches attend aussi la source.
export function depotFields(table, fiche, at) {
  const fields = { DocId: fiche.docId, RecuLe: at, Fiche: JSON.stringify(fiche) };
  return table === 'Fiches' ? { ...fields, Source: 'probe' } : fields;
}
