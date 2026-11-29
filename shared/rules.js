// Les règles de sécurité de la DSI et leur évaluation sur une fiche (shared/fiche.js).
// Même code dans la console (Node) et dans la probe (navigateur) : une alerte dit la même chose aux deux endroits.
// Une alerte = { rule, severity, params } ; les textes sont dans shared/rules-i18n.js (français et anglais).

import { tracking, probeStatus } from './tracking.js';

export { probeStatus };

export const SEVERITIES = Object.freeze(['critical', 'warn', 'info']);

export const RULE_IDS = Object.freeze([
  'widget-full-untrusted',
  'widget-untrusted',
  'widget-insecure-url',
  'widget-unpinned',
  'public-link',
  'external-guest',
  'single-owner',
  'published-form',
  'inactive',
  'probe-removed',
  'probe-disabled',
  'probe-silent',
  'probe-outdated',
  'doc-gone',
  'account-lost',
  'account-role',
  'account-rules',
  'partial-collect',
]);

// La politique par défaut. La console la garde dans console/data/policy.json, modifiable dans la vue « Règles » ; la probe la lit chez la console, ou prend celle-ci.
export const DEFAULT_POLICY = Object.freeze({
  version: 1,
  // Hôtes de widgets de confiance. « .exemple.fr » couvre aussi les sous-domaines.
  trustedWidgetHosts: [
    'gristlabs.github.io',
    'grist-factory.github.io',
    'lombre33.github.io',
    'docs.getgrist.com',
  ],
  // Domaines des adresses des personnes invitées considérées comme internes. Vide : la règle « invité externe » ne s'applique pas.
  internalEmailDomains: ['.gouv.fr'],
  // Adresse du compte de service de la DSI : jamais signalée comme invitée externe.
  dsiAccountEmail: '',
  maxInactiveDays: 180,
  // Une probe qui n'a rien déposé depuis ce nombre de jours, alors que le document a changé (ou sans collecte pour le dire), est « silencieuse ».
  probeSilentDays: 14,
  rules: {
    'widget-full-untrusted': { enabled: true, severity: 'critical' },
    'widget-untrusted': { enabled: true, severity: 'warn' },
    'widget-insecure-url': { enabled: true, severity: 'critical' },
    'widget-unpinned': { enabled: true, severity: 'info' },
    'public-link': { enabled: true, severity: 'warn' },
    'external-guest': { enabled: true, severity: 'warn' },
    'single-owner': { enabled: true, severity: 'info' },
    'published-form': { enabled: true, severity: 'info' },
    'inactive': { enabled: true, severity: 'info' },
    'probe-removed': { enabled: true, severity: 'warn' },
    'probe-disabled': { enabled: true, severity: 'warn' },
    'probe-silent': { enabled: true, severity: 'info' },
    'probe-outdated': { enabled: true, severity: 'info' },
    'doc-gone': { enabled: true, severity: 'warn' },
    'account-lost': { enabled: true, severity: 'warn' },
    'account-role': { enabled: true, severity: 'warn' },
    'account-rules': { enabled: true, severity: 'critical' },
    'partial-collect': { enabled: true, severity: 'info' },
  },
});

export function mergePolicy(policy) {
  const base = structuredClone(DEFAULT_POLICY);
  if (!policy || typeof policy !== 'object') return base;
  const out = { ...base, ...policy, rules: { ...base.rules } };
  for (const id of RULE_IDS) out.rules[id] = { ...base.rules[id], ...(policy.rules?.[id] || {}) };
  return out;
}

export function hostMatches(host, patterns = []) {
  if (!host) return false;
  host = host.toLowerCase();
  return patterns.some(p => {
    p = String(p).trim().toLowerCase();
    if (!p) return false;
    if (p.startsWith('.')) return host.endsWith(p) || host === p.slice(1);
    return host === p;
  });
}

export function emailIsInternal(email, domains = []) {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  return hostMatches(email.slice(at + 1), domains);
}

// Une adresse de CDN qui sert « la dernière version » (sans @version ni @commit) change sans que personne ne relise : signalé pour information.
export function urlIsUnpinned(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.host === 'cdn.jsdelivr.net') return !/@[0-9a-f]{7,40}\b|@\d+\.\d+\.\d+/.test(u.pathname);
  if (u.host === 'raw.githubusercontent.com') return /\/(main|master|HEAD)\//.test(u.pathname);
  return false;
}

const DAY = 24 * 3600 * 1000;

// Le niveau du public d'un document : la liste des personnes (probe, import) passe avant la vérification anonyme ; « private » ou une vérification ratée ne disent rien.
export function publicRoleOf(fiche) {
  if (fiche?.access?.publicRole) return fiche.access.publicRole;
  if (fiche?.access && !fiche.publicAccess) return null;
  return fiche?.publicAccess?.state === 'public' ? fiche.publicAccess.role || 'viewers' : null;
}

export function evaluate(fiche, policyIn, now = Date.now(), currentPolicyHash = null) {
  const policy = mergePolicy(policyIn);
  const alerts = [];
  const on = id => policy.rules[id]?.enabled;
  const push = (rule, params = {}) => alerts.push({ rule, severity: policy.rules[rule].severity, docId: fiche.docId, params });
  const order = s => SEVERITIES.indexOf(s);

  // Un document que la collecte ne voit plus : sa fiche date de la dernière fois où il a été vu, on ne tire d'alertes que du suivi.
  if (fiche.gone) {
    trackingAlerts(fiche, policy, now, currentPolicyHash, push, alerts);
    return alerts.sort((a, b) => order(a.severity) - order(b.severity));
  }

  for (const w of fiche.widgets || []) {
    const trusted = hostMatches(w.host, policy.trustedWidgetHosts);
    const label = { widget: w.title || w.widgetName || w.host || '?', url: w.url || '', page: w.page, access: w.access };
    if (w.url && w.protocol === 'http:' && on('widget-insecure-url')) push('widget-insecure-url', label);
    if (w.url && !trusted) {
      if (w.access === 'full' && on('widget-full-untrusted')) push('widget-full-untrusted', label);
      else if (on('widget-untrusted')) push('widget-untrusted', label);
    }
    if (w.url && urlIsUnpinned(w.url) && on('widget-unpinned')) push('widget-unpinned', label);
  }

  const access = fiche.access;
  // Le public : par la liste des personnes quand on l'a, sinon par la vérification anonyme (la console et la probe la font sans clé).
  const pub = publicRoleOf(fiche);
  if (pub && on('public-link')) {
    const strong = pub === 'editors' || pub === 'owners';
    alerts.push({ rule: 'public-link', severity: strong ? 'critical' : policy.rules['public-link'].severity, docId: fiche.docId, params: { role: pub } });
  }
  if (access) {
    if (on('external-guest') && policy.internalEmailDomains?.length) {
      const dsi = (policy.dsiAccountEmail || '').toLowerCase();
      for (const u of access.users) {
        if (u.email === dsi) continue;
        if (!emailIsInternal(u.email, policy.internalEmailDomains)) push('external-guest', { email: u.email, role: u.role });
      }
    }
    const owners = access.users.filter(u => u.role === 'owners').length;
    if (owners === 1 && on('single-owner')) push('single-owner', { email: access.users.find(u => u.role === 'owners').email });
  }

  // Les personnes que les règles d'accès désignent (table d'appairage lue par la probe) : mêmes critères que les invités.
  if (on('external-guest') && policy.internalEmailDomains?.length) {
    const dsi = (policy.dsiAccountEmail || '').toLowerCase();
    const known = new Set((fiche.access?.users || []).map(u => u.email));
    const named = new Set();
    for (const source of fiche.attributeUsers || []) for (const email of source.emails || []) named.add(email);
    for (const email of fiche.ruleEmails || []) named.add(email);
    for (const email of named) {
      if (email === dsi || known.has(email)) continue;
      if (!emailIsInternal(email, policy.internalEmailDomains)) push('external-guest', { email, role: 'rule' });
    }
  }

  const published = (fiche.shares || []).filter(s => s.published);
  if (published.length && on('published-form')) push('published-form', { count: published.length });

  if (fiche.updatedAt && on('inactive')) {
    const days = Math.floor((now - Date.parse(fiche.updatedAt)) / DAY);
    if (days > policy.maxInactiveDays) push('inactive', { days });
  }

  trackingAlerts(fiche, policy, now, currentPolicyHash, push, alerts);

  // La liste des personnes est illisible pour le compte d'inventaire par construction (voir docs/decisions.md) : la fiche le dit, ce n'est pas une alerte.
  const unread = (fiche.missing || []).filter(k => k !== 'access');
  if (unread.length && on('partial-collect')) push('partial-collect', { parts: unread.join(', ') });

  return alerts.sort((a, b) => order(a.severity) - order(b.severity));
}


// Les alertes du suivi (shared/tracking.js) : document disparu, accès et règles du compte d'inventaire, état de la probe.
function trackingAlerts(fiche, policy, now, currentPolicyHash, push, alerts) {
  const on = id => policy.rules[id]?.enabled;
  const tr = tracking(fiche, policy, now, currentPolicyHash);
  if (['trash', 'deleted', 'missing'].includes(tr.doc) && on('doc-gone')) push('doc-gone', { variant: tr.doc, date: tr.docSeenAt });
  if (tr.doc === 'account-lost' && on('account-lost')) push('account-lost', { variant: fiche.gone?.status === 'forbidden' ? 'refused' : 'probe', date: tr.docSeenAt, probeDate: tr.probeSeenAt });
  if (tr.account?.tooStrong && on('account-role')) {
    alerts.push({ rule: 'account-role', severity: tr.account.tooStrong === 'owners' ? 'critical' : policy.rules['account-role'].severity, docId: fiche.docId, params: { role: tr.account.tooStrong } });
  }
  if (tr.account && tr.account.rules !== 'ok' && on('account-rules')) {
    const severity = tr.account.rules === 'see-missing' ? 'warn' : policy.rules['account-rules'].severity;
    alerts.push({ rule: 'account-rules', severity, docId: fiche.docId, params: { variant: tr.account.rules } });
  }
  if (tr.probe === 'removed' && on('probe-removed')) push('probe-removed', { date: tr.probeSeenAt });
  if (tr.probe === 'disabled' && on('probe-disabled')) push('probe-disabled', { access: probeStatus(fiche).widget?.access || 'none' });
  if (tr.probe === 'silent' && on('probe-silent')) push('probe-silent', { variant: tr.changed ? 'changed' : 'unknown', days: tr.silentDays, date: tr.probeSeenAt });
  if (tr.probe === 'waiting' && on('probe-silent')) push('probe-silent', { variant: 'never' });
  if (tr.outdated && on('probe-outdated')) push('probe-outdated', { variant: tr.outdated.variant, version: tr.outdated.version || '' });

}

export function countBySeverity(alerts) {
  const out = { critical: 0, warn: 0, info: 0 };
  for (const a of alerts) out[a.severity]++;
  return out;
}
