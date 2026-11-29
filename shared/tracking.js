// Le suivi d'un document, en temps réel : le document existe-t-il encore, le compte d'inventaire y a-t-il toujours accès (et reste-t-il aveugle aux données),
// la probe est-elle encore là, active, à jour ? Fonctions pures, partagées par la console et ses essais. Les alertes correspondantes sont dans shared/rules.js.
//
// Ce que chaque source permet de voir (constaté sur un vrai Grist, voir docs/acces-constates.md) :
//  - la collecte du compte de service voit la liste des documents, les widgets (et leur niveau d'accès), les règles, le numéro de la dernière action ;
//    un document qu'elle ne voit plus est classé par un appel direct : 404 « Document is deleted » = corbeille, 404 = supprimé, 403 = accès retiré ;
//  - la probe ne dit rien quand elle disparaît : son silence se lit en comparant la date de sa dernière fiche à l'activité du document vue par la collecte.
import { probeUrl } from './fiche.js';

// La version de la probe servie par ce dépôt. Une probe qui dépose une version plus ancienne tourne d'une copie figée ou d'un cache.
export const PROBE_VERSION = '0.9.0';

const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;
const time = iso => (iso ? Date.parse(iso) : NaN);

export function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map(Number); const pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return Math.sign(d); }
  return 0;
}

// Empreinte courte (FNV-1a 32 bits) : la probe dépose celle de la politique qu'elle a reçue, la console la compare à la sienne.
export function fingerprint(text) {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(String(text))) { h ^= c; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

const isProbeWidget = w => Boolean(w.probe || (w.url && probeUrl(w.url)));

// La probe d'un document : « present » (son widget est dans le document, ou seule sa fiche existe), « removed » (elle a déposé une fiche, puis la console a vu le document SANS son widget),
// « never » (aucune probe vue), « unknown » (pas de liste de widgets lisible). La console ne conclut « retirée » que si sa collecte est plus récente que le dernier dépôt de la probe :
// une probe posée après la collecte n'est pas encore dans la liste des widgets.
export function probeStatus(fiche) {
  const seen = fiche.probe?.collectedAt || (fiche.source === 'probe' ? fiche.collectedAt : null);
  const widgets = fiche.source === 'probe' ? null : fiche.widgets;
  const widget = Array.isArray(widgets) ? widgets.find(isProbeWidget) || null : null;
  if (widget) return { state: 'present', seenAt: seen, widget };
  if (!seen) return { state: Array.isArray(widgets) ? 'never' : 'unknown', seenAt: null, widget: null };
  if (!Array.isArray(widgets)) return { state: 'present', seenAt: seen, widget: null };
  const consoleAfter = fiche.collectedAt && time(fiche.collectedAt) > time(seen);
  return { state: consoleAfter ? 'removed' : 'present', seenAt: seen, widget: null };
}

// L'âge du dernier envoi de la probe. Sans le compte d'inventaire, tout ce que la console sait d'un document vient de cette fiche :
// au-delà du délai de la politique (probeSilentDays), l'envoi est « trop vieux ». tone : ok, warn, ou none (aucune fiche).
export function probeAge(seenAt, policy, now = Date.now()) {
  const at = time(seenAt);
  if (!at) return { at: null, days: null, tone: 'none', stale: false };
  const days = Math.max(0, Math.floor((now - at) / DAY));
  const stale = days >= (policy?.probeSilentDays || 14);
  return { at: seenAt, days, tone: stale ? 'warn' : 'ok', stale };
}

// Le document a-t-il changé après la dernière fiche de la probe ? true / false, ou null quand la collecte ne permet pas de le dire
// (pas de collecte, ou collecte plus ancienne que la fiche). La probe écrit elle-même une action (ses options) : on laisse deux actions de marge.
export function changedSinceProbe(fiche, seenAt) {
  if (fiche.source === 'probe' || !fiche.collectedAt || !seenAt) return null;
  if (time(fiche.collectedAt) < time(seenAt)) return null;
  const consoleN = fiche.lastAction?.n; const probeN = fiche.probe?.lastAction?.n;
  if (Number.isFinite(consoleN) && Number.isFinite(probeN)) return consoleN > probeN + 2;
  if (fiche.updatedAt) return time(fiche.updatedAt) > time(seenAt) + HOUR;
  return null;
}

// Tout le suivi d'un document. `policy` est déjà fusionnée (mergePolicy) ; `currentPolicyHash` est l'empreinte de la politique actuelle de la console (facultatif).
export function tracking(fiche, policy, now = Date.now(), currentPolicyHash = null) {
  const out = { doc: 'unknown', docSeenAt: null, probe: 'none', probeSeenAt: null, silentDays: null, changed: null, outdated: null, account: null, state: 'none' };
  const fromConsole = fiche.source !== 'probe';
  const probe = probeStatus(fiche);
  out.probeSeenAt = probe.seenAt;
  const probeTime = time(probe.seenAt);

  // 1. Le document, vu par le compte d'inventaire.
  if (fromConsole) {
    out.docSeenAt = fiche.collectedAt || null;
    if (fiche.gone) {
      // Une fiche de la probe arrivée après la dernière fois où la collecte a vu le document : il existe toujours, c'est l'accès du compte qui manque.
      const aliveAfter = probeTime > time(fiche.collectedAt);
      out.doc = fiche.gone.status === 'forbidden' || aliveAfter ? 'account-lost' : fiche.gone.status;
    } else out.doc = 'seen';
  } else if (fiche.gone?.via === 'anonymous') {
    // Un document connu seulement par sa probe, que la console ne trouve plus en le vérifiant sans clé (404).
    out.docSeenAt = probe.seenAt || null;
    out.doc = fiche.gone.status;
  }

  // 2. Le compte d'inventaire : rôle et règles (lus par la collecte).
  if (fromConsole && !fiche.gone && fiche.account?.role) {
    const a = fiche.account;
    const role = a.role === 'owners' || a.role === 'editors' ? a.role : null;
    let rules = 'ok';
    if (a.rules && !a.rules.complete) rules = a.rules.visible ? (a.rules.hideRows ? 'see-missing' : 'hide-missing') : 'none';
    out.account = { role: a.role, tooStrong: role, rules };
  }

  // 3. La probe.
  const gone = out.doc !== 'seen' && out.doc !== 'unknown';
  if (gone) out.probe = out.doc === 'account-lost' && probe.seenAt ? 'present' : 'unknown';
  else if (probe.state === 'removed') out.probe = 'removed';
  else if (probe.state === 'present') {
    out.probe = 'present';
    if (probe.widget && probe.widget.access !== 'full') out.probe = 'disabled';
    else if (probe.widget && !probe.seenAt) out.probe = 'waiting';
    else if (probe.seenAt) {
      const days = Math.floor((now - probeTime) / DAY);
      const changed = changedSinceProbe(fiche, probe.seenAt);
      out.silentDays = days; out.changed = changed;
      if (days >= policy.probeSilentDays) out.probe = changed === false ? 'idle' : 'silent';
    }
  } else out.probe = probe.state === 'never' ? 'none' : 'unknown';

  if (probe.seenAt && !gone) {
    const version = fiche.probe?.probeVersion || (fiche.source === 'probe' ? fiche.probeVersion : null);
    const hash = fiche.probe?.policyHash || (fiche.source === 'probe' ? fiche.policyHash : null);
    if (version && compareVersions(version, PROBE_VERSION) < 0) out.outdated = { variant: 'version', version };
    else if (!version) out.outdated = { variant: 'version', version: '?' };
    else if (hash && currentPolicyHash && hash !== currentPolicyHash) out.outdated = { variant: 'policy' };
  }

  // L'état unique affiché dans la console, du plus grave au plus calme.
  if (gone) out.state = out.doc;
  else if (out.account?.rules === 'none' || out.account?.rules === 'hide-missing' || out.account?.tooStrong === 'owners') out.state = 'account-open';
  else if (['removed', 'disabled', 'silent', 'waiting'].includes(out.probe)) out.state = out.probe;
  else if (out.outdated) out.state = 'outdated';
  else if (out.probe === 'present' || out.probe === 'idle') out.state = out.probe === 'idle' ? 'idle' : 'ok';
  else out.state = 'none';
  return out;
}

// Les états, dans l'ordre d'affichage, et leur ton (pour la couleur de la pastille).
export const TRACKING_STATES = Object.freeze(['account-open', 'account-lost', 'trash', 'deleted', 'missing', 'removed', 'disabled', 'silent', 'waiting', 'outdated', 'ok', 'idle', 'none']);
export const TRACKING_TONE = Object.freeze({
  'account-open': 'critical', 'account-lost': 'warn', trash: 'warn', deleted: 'warn', missing: 'warn',
  removed: 'warn', disabled: 'warn', silent: 'warn', waiting: 'info', outdated: 'info', ok: 'ok', idle: 'ok', none: 'muted',
});

// Classe un document que la collecte ne voit plus, d'après la réponse de GET /api/docs/{id}/states (constaté sur Grist 1.x) :
// 404 « Document is deleted » = à la corbeille, 404 = supprimé (ou n'a jamais existé), 403 = le compte n'a plus accès.
export function goneStatus(error) {
  if (!error) return 'seen';
  if (error.status === 403) return 'forbidden';
  if (error.status === 404) return /deleted/i.test(error.detail || error.message || '') ? 'trash' : 'deleted';
  return 'missing';
}
