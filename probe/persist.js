// Ce que la probe retient d'une ouverture à l'autre : le dernier numéro d'action vu (et l'heure), et la dernière fiche déposée.
// Dans un widget Grist, le stockage du navigateur est souvent refusé (cadre isolé) : on garde ces valeurs dans les options du widget, qui vivent dans le document.
// Une écriture d'option est une action du document : on n'écrit que si la valeur change, et la probe compte son propre coup (voir expectedAfterWrite).
export const OPTION_KEY = 'gc';

export function createPersist({ grist, storage } = {}) {
  const local = () => { try { return storage ?? globalThis.localStorage ?? null; } catch { return null; } };
  return {
    async read() {
      try {
        const v = await grist?.getOption?.(OPTION_KEY);
        if (v && typeof v === 'object') return v;
      } catch { /* options indisponibles */ }
      try { return JSON.parse(local()?.getItem(OPTION_KEY) || 'null') || {}; } catch { return {}; }
    },
    // Rend 'document', 'navigateur' ou null selon l'endroit où la valeur a pu être gardée.
    async write(value) {
      try { await grist.setOption(OPTION_KEY, value); return 'document'; } catch { /* lecture seule ou indisponible */ }
      try { local().setItem(OPTION_KEY, JSON.stringify(value)); return 'navigateur'; } catch { return null; }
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
