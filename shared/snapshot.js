// Du stock de fiches à ce que la console affiche : une fiche fusionnée par document, les alertes, et la date à laquelle chaque alerte a été vue pour la première fois.
// Commun au serveur Node (console/server.mjs) et au widget Grist (console/public/backend-grist.js).
import { evaluate } from './rules.js';
import { policyHash } from './policy-url.js';

// Les champs qu'une probe a le droit de déposer : tout le reste est écarté, pour qu'aucune donnée ne passe par ce canal.
export const PROBE_FIELDS = Object.freeze(['version', 'docId', 'name', 'collectedAt', 'collectedBy', 'tables', 'pages', 'widgets', 'access', 'acl', 'shares', 'webhooks', 'attributeUsers', 'lastAction', 'lastActionAt', 'lastActionFirst', 'updatedAt', 'missing', 'errors', 'viewerRole', 'probeVersion', 'policyHash']);

export function cleanProbeFiche(f) {
  if (!f || typeof f !== 'object' || typeof f.docId !== 'string' || !f.docId || f.docId.length > 64) throw Object.assign(new Error('fiche invalide'), { status: 400 });
  return Object.fromEntries(PROBE_FIELDS.filter(k => k in f).map(k => [k, f[k]]));
}

// Pour un document, on préfère la fiche de la console (le compte de service voit le nom, l'espace, la date) et on la complète avec celle de la probe (sa date de dernière action, ce que le compte n'a pas pu lire).
export function mergedFiche(entry) {
  if (!entry) return null;
  const { console: c, probe: p } = entry;
  if (!c) return p ? { ...p, source: 'probe' } : null;
  if (!p) return { ...c, source: 'console' };
  const out = { ...c, source: 'console+probe' };
  for (const key of ['widgets', 'access', 'acl', 'shares', 'tables', 'pages', 'attributeUsers']) if (out[key] == null && p[key] != null) out[key] = p[key];
  out.probe = { collectedAt: p.collectedAt, lastAction: p.lastAction, lastActionAt: p.lastActionAt || null, collectedBy: p.collectedBy, probeVersion: p.probeVersion || null, policyHash: p.policyHash || null };
  out.lastActionAt = p.lastActionAt || null;
  if (out.missing?.length) out.missing = out.missing.filter(k => out[k] == null);
  return out;
}

// La clé d'une alerte ne garde pas ce qui bouge tout seul (un nombre de jours, une date) : sinon la même alerte renaîtrait chaque jour, et « ignorée » serait perdu.
const VOLATILE = new Set(['days', 'date', 'probeDate']);
export const alertKey = a => `${a.docId}|${a.rule}|${JSON.stringify(Object.fromEntries(Object.entries(a.params || {}).filter(([k]) => !VOLATILE.has(k))))}`;

// entries : { docId: { console?, probe? } } ; acked : { clé: { firstSeen, ignored } } (modifié en place pour les nouvelles alertes).
export function buildSnapshot({ entries, policy, acked, now = new Date().toISOString() }) {
  const docs = Object.keys(entries).map(id => mergedFiche(entries[id])).filter(Boolean);
  const hash = policyHash(policy);
  const alerts = docs.flatMap(f => evaluate(f, policy, Date.parse(now), hash));
  const added = [];
  for (const a of alerts) {
    a.key = alertKey(a);
    if (!acked[a.key]) { acked[a.key] = { firstSeen: now, ignored: false }; added.push(a.key); }
    a.firstSeen = acked[a.key].firstSeen;
    a.ignored = acked[a.key].ignored;
  }
  return { docs, alerts, added };
}
