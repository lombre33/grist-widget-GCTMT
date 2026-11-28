// Les règles de sécurité de la DSI et leur évaluation sur une fiche (shared/fiche.js).
// Même code dans la console (Node) et dans la probe (navigateur) : une alerte dit la même chose aux deux endroits.
// Une alerte = { rule, severity, params } ; les textes sont dans shared/rules-i18n.js (français et anglais).

import { probeUrl } from './fiche.js';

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

export function evaluate(fiche, policyIn, now = Date.now()) {
  const policy = mergePolicy(policyIn);
  const alerts = [];
  const on = id => policy.rules[id]?.enabled;
  const push = (rule, params = {}) => alerts.push({ rule, severity: policy.rules[rule].severity, docId: fiche.docId, params });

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
  if (access) {
    if (access.publicRole && on('public-link')) {
      const strong = access.publicRole === 'editors' || access.publicRole === 'owners';
      alerts.push({ rule: 'public-link', severity: strong ? 'critical' : policy.rules['public-link'].severity, docId: fiche.docId, params: { role: access.publicRole } });
    }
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
    for (const source of fiche.attributeUsers || []) {
      for (const email of source.emails || []) {
        if (email === dsi || known.has(email)) continue;
        if (!emailIsInternal(email, policy.internalEmailDomains)) push('external-guest', { email, role: 'rule' });
      }
    }
  }

  const published = (fiche.shares || []).filter(s => s.published);
  if (published.length && on('published-form')) push('published-form', { count: published.length });

  if (fiche.updatedAt && on('inactive')) {
    const days = Math.floor((now - Date.parse(fiche.updatedAt)) / DAY);
    if (days > policy.maxInactiveDays) push('inactive', { days });
  }

  if (on('probe-removed')) {
    const probe = probeStatus(fiche);
    if (probe.state === 'removed') push('probe-removed', { date: probe.seenAt });
  }

  // La liste des personnes est illisible pour le compte d'inventaire par construction (voir docs/decisions.md) : la fiche le dit, ce n'est pas une alerte.
  const unread = (fiche.missing || []).filter(k => k !== 'access');
  if (unread.length && on('partial-collect')) push('partial-collect', { parts: unread.join(', ') });

  const order = s => SEVERITIES.indexOf(s);
  return alerts.sort((a, b) => order(a.severity) - order(b.severity));
}

// La probe d'un document : « present » (son widget est dans le document, ou seule sa fiche existe), « removed » (elle a déposé une fiche, puis la console a vu le document SANS son widget),
// « never » (aucune probe vue), « unknown » (pas de liste de widgets lisible). La console ne conclut « retirée » que si sa collecte est plus récente que le dernier dépôt de la probe :
// une probe posée après la collecte n'est pas encore dans la liste des widgets.
export function probeStatus(fiche) {
  const seen = fiche.probe?.collectedAt || (fiche.source === 'probe' ? fiche.collectedAt : null);
  const widgets = fiche.source === 'probe' ? null : fiche.widgets;
  const hasWidget = Array.isArray(widgets) && widgets.some(w => w.probe || (w.url && probeUrl(w.url)));
  if (hasWidget) return { state: 'present', seenAt: seen };
  if (!seen) return { state: Array.isArray(widgets) ? 'never' : 'unknown', seenAt: null };
  if (!Array.isArray(widgets)) return { state: 'present', seenAt: seen };
  const consoleAfter = fiche.collectedAt && Date.parse(fiche.collectedAt) > Date.parse(seen);
  return { state: consoleAfter ? 'removed' : 'present', seenAt: seen };
}

export function countBySeverity(alerts) {
  const out = { critical: 0, warn: 0, info: 0 };
  for (const a of alerts) out[a.severity]++;
  return out;
}
