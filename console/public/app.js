// Console Ground Control : interface (POC V0.5). Aucune dépendance ; le DOM se construit avec h() du kit, jamais avec du HTML en texte.
import { h } from '../../kit/js/dom.js';
import { I18n } from '../../kit/js/i18n.js';
import { Theme } from '../../kit/js/theme.js';
import { icon } from '../../shared/icons.js';
import { RULE_STRINGS, alertText } from '../../shared/rules-i18n.js';
import { STRINGS } from './strings.js';
import { RULE_IDS, SEVERITIES, hostMatches, countBySeverity, publicRoleOf } from '../../shared/rules.js';
import { encodePolicy, policyHash } from '../../shared/policy-url.js';
import { probeUrl } from '../../shared/fiche.js';
import { tracking, TRACKING_TONE, probeAge } from '../../shared/tracking.js';
import { groupRules, PERMISSION_ORDER } from './acl-view.js';
import { sectionHead, copyButton } from '../../shared/ui.js';
import { visibilityOf, accountSummary, PARTS, PROFILES, PROFILE_ORDER } from '../../shared/account-view.js';

const INVENTORY_MEMO = 'Ground Control : compte d’inventaire';

Theme.init({ storageKey: 'gc_theme' });
I18n.add(STRINGS);
I18n.add(RULE_STRINGS);
I18n.init({ storageKey: 'gc_lang' });
I18n.translateDom();
const t = (k, v) => I18n.t(k, v);

const $ = id => document.getElementById(id);
const S = { data: null, loadError: null, settingsNote: null, view: 'docs', filter: 'all', query: '', openDoc: null, showIgnored: false, ruleFilter: '', draft: null, savedNote: false, busy: false };
// Le fond : le serveur Node (index.html), le document Grist de la DSI (widget.html, data-mode="grist") ou la version locale (local.html, data-mode="local", seulement le compte de service).
const MODE = ['grist', 'local'].includes(document.documentElement.dataset.mode) ? document.documentElement.dataset.mode : 'http';
const LOCAL = MODE === 'local';
// Deux groupes dans le rail : ce que la DSI regarde chaque jour, puis ce qu'elle règle une fois. En local, pas de probe : l'écran « Compte » dit ce que le compte voit.
const NAV_GROUPS = LOCAL
  ? [['track', ['docs', 'alerts', 'widgets']], ['config', ['account', 'rules', 'settings']]]
  : [['track', ['docs', 'alerts', 'widgets', 'probes']], ['config', ['rules', 'settings']]];
const VIEWS = NAV_GROUPS.flatMap(([, v]) => v);
const NAV_ICON = { docs: 'docs', alerts: 'alert', widgets: 'widget', rules: 'rules', probes: 'probe', settings: 'settings', account: 'user' };
// Les alertes qui se règlent en recopiant l'adresse de la probe : le bouton « Copier » est posé à côté.
const PROBE_FIX_RULES = new Set(['probe-outdated', 'probe-silent', 'probe-removed']);
const SEV_ICON = { critical: 'alert', warn: 'alert', info: 'info' };

if (MODE === 'grist') window.grist.ready({ requiredAccess: 'full' });
const backend = MODE === 'grist'
  ? (await import('./backend-grist.js')).createGristBackend({ grist: window.grist })
  : LOCAL ? (await import('./backend-local.js')).createLocalBackend()
    : (await import('./backend-http.js')).createHttpBackend();

async function refresh() {
  try { S.data = await backend.load(); S.loadError = null; } catch (e) { S.loadError = e.token ? t('local.token') : e.message || String(e); }
  if (!S.data && S.loadError) $('view').replaceChildren(h('div', { class: 'card empty', role: 'alert' }, icon('lock', { size: 28 }), S.loadError));
  render();
  return S.data;
}

async function collect() {
  S.busy = true; S.data = { ...S.data, error: null }; render();
  try {
    S.data = await backend.collect(d => { S.data = d; render(); }, { apiKey: S.sessionKey }) || S.data;
  } catch (e) {
    S.data = { ...S.data, error: e.token ? t('local.token') : e.message === 'config' ? t('top.needConfig') : e.message === 'key' ? t('top.needKey') : e.network ? t('probes.set.test.network', { url: e.url }) : e.message };
  }
  S.busy = false;
  // Lancée depuis les réglages, une collecte réussie montre son résultat : la liste des documents.
  if (!S.data?.error && S.view === 'settings') { go('docs'); return; }
  render();
}

// Une adresse venue d'une fiche (déposée par qui a le lien du formulaire) : seulement http(s), sinon pas de lien.
const safeLink = url => { try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; } };
const fmtDate = iso => (iso ? new Date(iso).toLocaleString(I18n.language, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const daysSince = iso => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : null);

function activityText(iso) {
  const d = daysSince(iso);
  if (d === null) return t('docs.unknown');
  return d <= 0 ? t('docs.today') : t('docs.daysAgo', { n: d });
}

function sevChip(sev, text) {
  return h('span', { class: `chip chip-${sev}` }, icon(SEV_ICON[sev], { size: 12 }), text ?? t(`sev.${sev}`));
}

const docAlerts = docId => (S.data.alerts || []).filter(a => a.docId === docId && !a.ignored);
// Grist ne donne pas le nom du document à un widget (la probe n'envoie que l'identifiant) : sans nom, on le dit au lieu d'afficher l'identifiant brut.
const hasName = f => Boolean(f.name) && f.name !== f.docId;
const docName = f => (hasName(f) ? f.name : t('docs.unnamed', { id: String(f.docId).slice(0, 6) }));
const isProbe = w => Boolean(w.probe || (w.url && probeUrl(w.url)));
const cleanUrl = w => (isProbe(w) ? (probeUrl(w.url) || w.url) : w.url);
const publicRole = f => publicRoleOf(f);
const fullWidgets = f => (f.widgets || []).filter(w => !isProbe(w) && w.access === 'full');
const isInactive = f => f.updatedAt && daysSince(f.updatedAt) > S.data.policy.maxInactiveDays;
// Le suivi du document (shared/tracking.js) : un seul état, du plus grave au plus calme.
const trackOf = f => tracking(f, S.data.policy, Date.now(), policyHash(S.data.policy));
const TONE_ICON = { critical: 'alert', warn: 'alert', info: 'info', ok: 'check', muted: 'info' };
const trackChip = tr => h('span', { class: `chip chip-${TRACKING_TONE[tr.state]}`, title: t(`track.${tr.state}.help`) }, icon(TONE_ICON[TRACKING_TONE[tr.state]], { size: 12 }), t(`track.${tr.state}`));
const GONE = new Set(['trash', 'deleted', 'missing', 'account-lost']);
// Le dernier envoi de la probe : sa date, son âge, et s'il est trop vieux (délai de la politique). Un document disparu n'est jamais « en retard ».
const ageOf = f => { const tr = trackOf(f); const a = probeAge(tr.probeSeenAt, S.data.policy); return { ...a, stale: a.stale && !GONE.has(tr.state) }; };
const ageText = a => (a.at ? (a.days === 0 ? t('age.today') : t('age.days', { n: a.days })) : t('age.none'));
// Dans un tableau : l'âge, en orange quand il est trop vieux, et la date dessous.
const ageCell = a => h('td', { class: 'nowrap age-cell', 'data-age': a.stale ? 'stale' : a.at ? 'ok' : 'none' },
  a.stale ? h('span', { class: 'chip chip-warn', title: t('age.stale') }, icon('alert', { size: 12 }), ageText(a)) : h('span', a.at ? {} : { class: 'muted' }, ageText(a)),
  a.at ? h('div', { class: 'where' }, fmtDate(a.at)) : null);

// Poser des nœuds dans une vue : les null et false (blocs absents) sont écartés, jamais écrits « null ».
const put = (el, ...nodes) => el.append(...nodes.flat(Infinity).filter(n => n !== null && n !== undefined && n !== false));
const head = (opts) => sectionHead({ hintLabel: t('ui.help'), ...opts });
function pageHead(title, sub, actions) {
  return h('header', { class: 'page-head' }, h('div', { class: 'grow' }, h('h1', {}, title), sub ? h('p', { class: 'sub' }, sub) : null),
    actions ? h('div', { class: 'page-actions' }, actions) : null);
}
// Le bouton qui copie l'adresse de la probe (vue Probes, Réglages, alertes à corriger par une nouvelle adresse).
function probeCopy(cls = 'btn btn-sm') {
  const url = S.data ? probeAddress(S.data) : '';
  const b = copyButton(url, { label: t('probes.copy'), done: t('ui.copied'), cls });
  if (!url) b.title = t('probes.urlNeedForm');
  return b;
}
const chipOf = (tone, iconName, text) => h('span', { class: `chip chip-${tone}` }, icon(iconName, { size: 12 }), text);
const banner = (tone, iconName, ...text) => h('div', { class: `banner banner-${tone}` }, icon(iconName, { size: 16 }), h('div', {}, ...text));

// ---------- Barres ----------
function renderRail() {
  const alerts = (S.data?.alerts || []).filter(a => !a.ignored);
  const crit = alerts.filter(a => a.severity === 'critical').length;
  const counts = { docs: S.data?.docs.length, alerts: alerts.length };
  // Un point d'attention sur Réglages tant qu'il reste quelque chose à faire (tables, formulaire, mise à niveau).
  const settingsTodo = Boolean(S.data && MODE === 'grist' && (setupMissingNow() || !S.data.settings?.shareKey || S.data.storedKey || S.data.legacyForms?.length || S.data.duplicateForms?.length));
  $('rail').replaceChildren(
    h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'GC'), h('span', { class: 'brand-text' }, h('strong', {}, t('app.title')), h('span', {}, t('app.tagline')))),
    ...NAV_GROUPS.map(([g, views]) => [h('div', { class: 'nav-group' }, t(`nav.group.${g}`)),
      ...views.map(v => h('button', { class: 'nav-item', 'aria-current': S.view === v ? 'page' : null, on: { click: () => go(v) } },
        icon(NAV_ICON[v], { size: 18 }), t(`nav.${v}`),
        counts[v] != null ? h('span', { class: `count${v === 'alerts' && crit ? ' has-critical' : ''}` }, String(counts[v])) : null,
        v === 'settings' && settingsTodo ? h('span', { class: 'dot-warn', title: t('nav.settingsTodo') }, h('span', { class: 'sr-only' }, t('nav.settingsTodo'))) : null))]).flat(),
    h('div', { class: 'rail-foot' }, 'Grist Factory'),
  );
}

const setupMissingNow = () => S.data?.setup?.missing.length > 0;

function renderTop() {
  const d = S.data;
  const collecting = d?.collecting || S.busy;
  const status = collecting
    ? t('top.collecting', { done: d?.progress?.done ?? 0, total: d?.progress?.total ?? 0 })
    : d?.collectedAt ? t('top.last', { date: fmtDate(d.collectedAt) }) : MODE === 'grist' && !d?.accountMode ? t('top.probesOnly') : t('top.never');
  $('top').replaceChildren(
    h('div', { class: 'status' }, status,
      MODE === 'grist' && d?.loadedAt ? h('span', { class: 'muted live', title: t('top.liveHelp') }, ` · ${t('top.live', { time: new Date(d.loadedAt).toLocaleTimeString(I18n.language, { hour: '2-digit', minute: '2-digit' }) })}`) : null,
      d?.lastCollectInfo && d.lastCollectInfo.complete === false ? h('span', { class: 'chip chip-warn', title: t('top.partialHelp') }, t('top.partial')) : null,
      d?.demo ? h('span', { class: 'chip chip-info' }, t('top.demo')) : null),
    h('button', { class: 'btn btn-icon btn-quiet', 'aria-label': t('top.theme'), title: t('top.theme'), on: { click: () => Theme.set(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark') } }, icon('moon')),
    h('button', { class: 'btn btn-quiet', title: t('top.lang'), on: { click: () => { I18n.store(I18n.language === 'fr' ? 'en' : 'fr'); location.reload(); } } }, I18n.language === 'fr' ? 'EN' : 'FR'),
    // Sans le compte d'inventaire (par défaut), il n'y a rien à collecter d'ici : les fiches arrivent des probes.
    MODE !== 'grist' || d?.accountMode || d?.demo ? h('button', { class: 'btn btn-primary', disabled: collecting || !d?.configured || setupMissingNow(), on: { click: collect } }, icon('refresh'), t('top.collect')) : '',
  );
  const notice = $('notice');
  const setupMissing = d?.setup?.missing.length > 0;
  notice.hidden = !(d && (!d.configured || d.error || setupMissing));
  notice.classList.toggle('is-error', Boolean(d?.error));
  const msg = (d?.error && errorText(d.error)) || (setupMissing ? t('top.needSetup') : !d?.configured ? t(MODE === 'grist' ? 'top.notConfiguredGrist' : LOCAL ? 'local.notConfigured' : 'top.notConfigured') : '');
  notice.replaceChildren();
  put(notice, icon(d?.error ? 'alert' : 'info', { size: 16 }), h('span', { class: 'grow' }, msg),
    (MODE === 'grist' || LOCAL) && S.view !== 'settings' && (!d?.error || LOCAL) ? h('button', { class: 'btn btn-sm', on: { click: () => go('settings') } }, t('nav.settings')) : null);
}

// Les erreurs de collecte de la version locale arrivent codées (config, network:<adresse>, auth:<statut>).
function errorText(e) {
  if (!LOCAL || typeof e !== 'string') return e;
  if (e === 'config') return t('top.needConfig');
  if (e.startsWith('network:')) return t('local.network', { url: e.slice(8) });
  if (e.startsWith('auth:')) return t('probes.set.test.auth', { status: e.slice(5) });
  return e;
}

// ---------- Vue Documents ----------
function matchesFilter(f) {
  if (S.filter === 'critical') return docAlerts(f.docId).some(a => a.severity === 'critical');
  if (S.filter === 'public') return Boolean(publicRole(f));
  if (S.filter === 'full') return fullWidgets(f).length > 0;
  if (S.filter === 'inactive') return Boolean(isInactive(f));
  if (S.filter === 'stale') return ageOf(f).stale;
  if (S.filter === 'risky') return !f.gone && visibilityOf(f).risk.length > 0;
  return true;
}

function matchesQuery(f) {
  const q = S.query.trim().toLowerCase();
  if (!q) return true;
  const hay = [f.name, f.docId, f.workspace, f.org, ...(f.access?.users || []).flatMap(u => [u.email, u.name]), ...(f.widgets || []).flatMap(w => [w.title, cleanUrl(w)])].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q);
}

function renderDocs(view) {
  const d = S.data;
  const alerts = d.alerts.filter(a => !a.ignored);
  const crit = alerts.filter(a => a.severity === 'critical').length;
  const pub = d.docs.filter(f => publicRole(f)).length;
  const full = d.docs.flatMap(f => fullWidgets(f).map(w => ({ f, w })));
  const fullUntrusted = full.filter(({ w }) => !hostMatches(w.host, d.policy.trustedWidgetHosts)).length;
  const stat = (value, label, sub, onClick, cls = 'is-accent') => h('button', { class: `stat ${cls}`, on: { click: onClick } }, h('span', { class: 'value' }, String(value)), h('span', { class: 'label' }, label), h('span', { class: 'sub-line' }, sub));
  const filters = ['all', 'critical', 'public', 'full', LOCAL ? 'risky' : 'stale', 'inactive'];
  const stale = d.docs.filter(f => ageOf(f).stale).length;
  const risky = LOCAL ? d.docs.filter(f => !f.gone && visibilityOf(f).risk.length).length : 0;
  const rows = d.docs.filter(matchesFilter).filter(matchesQuery).sort((a, b) => {
    const ca = countBySeverity(docAlerts(a.docId)), cb = countBySeverity(docAlerts(b.docId));
    return cb.critical - ca.critical || cb.warn - ca.warn || docName(a).localeCompare(docName(b));
  });
  put(view,
    pageHead(t('nav.docs'), t(LOCAL ? 'docs.subLocal' : 'docs.sub')),
    h('div', { class: 'stats' },
      stat(d.docs.length, t('stat.docs'), LOCAL ? t('stat.docsSubLocal') : t('stat.docsSub', { probes: d.probeCount }), () => setFilter('all')),
      stat(crit, t('stat.critical'), t('stat.criticalSub', { n: alerts.length }), () => go('alerts'), crit ? 'is-critical' : 'is-ok'),
      stat(pub, t('stat.public'), '', () => setFilter('public'), pub ? 'is-warn' : 'is-ok'),
      stat(full.length, t('stat.full'), t('stat.fullSub', { n: fullUntrusted }), () => setFilter('full'), fullUntrusted ? 'is-warn' : 'is-ok'),
      LOCAL ? stat(risky, t('stat.risky'), t('stat.riskySub'), () => setFilter('risky'), risky ? 'is-warn' : 'is-ok')
        : stat(stale, t('stat.stale'), t('stat.staleSub', { n: d.policy.probeSilentDays }), () => setFilter('stale'), stale ? 'is-warn' : 'is-ok'),
    ),
    h('div', { class: 'toolbar' },
      h('input', { class: 'search', type: 'search', placeholder: t('docs.search'), 'aria-label': t('docs.search'), value: S.query, on: { input: e => { S.query = e.target.value; renderView(true); } } }),
      h('div', { class: 'filters' }, filters.map(k => h('button', { class: 'filter', 'aria-pressed': S.filter === k, on: { click: () => setFilter(k) } }, t(`filter.${k}`)))),
    ),
    d.docs.length === 0
      ? h('div', { class: 'card empty' }, icon('docs', { size: 28 }), t('docs.none'))
      : h('div', { class: 'card table-wrap', id: 'doc-table' }, docTable(rows)),
  );
}

function docTable(rows) {
  if (!rows.length) return h('div', { class: 'empty' }, icon('docs', { size: 28 }), t('docs.empty'));
  return h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, ['name', 'people', 'public', 'widgets', 'alerts', LOCAL ? 'account' : 'probe', 'activity', LOCAL ? null : 'source'].filter(Boolean).map(c => h('th', { scope: 'col', class: c === 'source' ? 'col-source' : null }, t(`col.${c}`))))),
    h('tbody', {}, rows.map(f => {
      const al = countBySeverity(docAlerts(f.docId));
      const users = f.access?.users || [];
      const owners = users.filter(u => u.role === 'owners').length;
      const pr = publicRole(f);
      const full = fullWidgets(f).length;
      const tr = trackOf(f);
      return h('tr', { class: `row${GONE.has(tr.state) ? ' is-gone' : ''}`, tabindex: 0, on: { click: () => openDrawer(f.docId), keydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(f.docId); } } } },
        h('td', {}, h('div', { class: 'name' }, docName(f), GONE.has(tr.state) || tr.state === 'account-open' ? [' ', trackChip(tr)] : null), h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › '))),
        h('td', { class: 'nowrap' }, f.access ? [h('div', {}, t('docs.people', { n: users.length })), h('div', { class: 'where' }, t('docs.owners', { n: owners }))] : h('span', { class: 'chip chip-muted' }, t('detail.unreadable'))),
        h('td', {}, pr ? h('span', { class: `chip ${pr === 'editors' || pr === 'owners' ? 'chip-critical' : 'chip-warn'}` }, icon('globe', { size: 12 }), t('public.open', { role: t(`role.${pr}`) })) : h('span', { class: 'muted' }, t('public.none'))),
        h('td', {}, f.widgets ? [h('span', { class: 'num' }, String(f.widgets.filter(w => !isProbe(w)).length)), full ? h('span', { class: 'chip chip-warn' }, icon('lock', { size: 12 }), `${full} ${t('access.full').toLowerCase()}`) : null].flat() : h('span', { class: 'chip chip-muted' }, t('detail.unreadable'))),
        h('td', {}, al.critical + al.warn + al.info === 0
          ? h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('docs.noAlert'))
          : h('div', { class: 'chips chips-compact' }, SEVERITIES.filter(s => al[s]).map(s => { const c = sevChip(s, String(al[s])); c.title = `${al[s]} ${t(`sev.${s}`).toLowerCase()}`; return c; }))),
        LOCAL ? h('td', { class: 'nowrap' }, profileChip(visibilityOf(f).profile)) : ageCell(ageOf(f)),
        h('td', { class: 'nowrap' }, activityText(f.lastActionAt || f.updatedAt)),
        LOCAL ? null : h('td', { class: 'col-source' }, h('span', { class: 'muted' }, t(f.source === 'console' ? 'src.console' : f.source === 'probe' ? 'src.probe' : 'src.both'))),
      );
    })),
  );
}

// ---------- Vue Alertes ----------
function renderAlerts(view) {
  const d = S.data;
  const all = d.alerts.filter(a => (S.showIgnored || !a.ignored) && (!S.ruleFilter || a.rule === S.ruleFilter));
  const docs = new Map(d.docs.map(f => [f.docId, f]));
  const rulesUsed = [...new Set(d.alerts.map(a => a.rule))];
  put(view,
    pageHead(t('alerts.title'), t('alerts.sub')),
    h('div', { class: 'toolbar' },
      h('select', { class: 'select', 'aria-label': t('alerts.allRules'), on: { change: e => { S.ruleFilter = e.target.value; renderView(); } } },
        h('option', { value: '' }, t('alerts.allRules')), rulesUsed.map(r => h('option', { value: r, selected: S.ruleFilter === r }, t(`rule.${r}.name`)))),
      h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: S.showIgnored, on: { change: e => { S.showIgnored = e.target.checked; renderView(); } } }), t('alerts.showIgnored')),
    ),
    ...(all.length === 0
      ? [h('div', { class: 'card empty' }, icon('check', { size: 28 }), t('alerts.empty'))]
      : SEVERITIES.flatMap(sev => {
        const list = all.filter(a => a.severity === sev);
        if (!list.length) return null;
        return h('section', { class: 'section' }, head({ title: t(`sev.${sev}`), count: list.length, tone: sev === 'info' ? null : sev, iconName: SEV_ICON[sev] }),
          h('div', { class: 'card' }, list.map(a => {
            const f = docs.get(a.docId);
            return h('div', { class: `alert-row sev-${a.severity}${a.ignored ? ' is-ignored' : ''}` },
              h('span', { class: 'alert-title' }, t(`rule.${a.rule}.name`), ' · ', f ? docName(f) : a.docId),
              h('span', { class: 'row-actions' },
                h('button', { class: 'btn btn-sm', on: { click: () => openDrawer(a.docId) } }, t('alerts.open')), ' ',
                h('button', { class: 'btn btn-sm btn-quiet', on: { click: () => ignore(a) } }, a.ignored ? t('alerts.restore') : t('alerts.ignore'))),
              h('span', { class: 'alert-text' }, alertText(t, a), ' ', h('span', { class: 'alert-meta' }, t('alerts.since', { date: fmtDate(a.firstSeen) }))),
              PROBE_FIX_RULES.has(a.rule) && MODE === 'grist' ? h('span', { class: 'alert-fix' }, probeCopy()) : null);
          })));
      })),
  );
}

async function ignore(a) {
  S.data = await backend.setIgnored(a.key, !a.ignored);
  render();
}

// ---------- Vue Widgets ----------
function renderWidgets(view) {
  const d = S.data;
  const byUrl = new Map();
  for (const f of d.docs) for (const w of f.widgets || []) {
    const key = cleanUrl(w) || `plugin:${w.widgetId || w.title}`;
    const e = byUrl.get(key) || { url: cleanUrl(w), host: w.host, title: w.title || w.widgetName, access: 'none', docs: new Map() };
    if (['none', 'read table', 'full'].indexOf(w.access) > ['none', 'read table', 'full'].indexOf(e.access)) e.access = w.access;
    e.docs.set(f.docId, f);
    byUrl.set(key, e);
  }
  const list = [...byUrl.values()].sort((a, b) => (b.access === 'full') - (a.access === 'full') || (b.docs.size - a.docs.size));
  put(view,
    pageHead(t('widgets.title'), t('widgets.sub')),
    list.length === 0 ? h('div', { class: 'card empty' }, icon('widget', { size: 28 }), t('widgets.empty'))
      : h('div', { class: 'card table-wrap' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, ['url', 'access', 'trust', 'docs'].map(c => h('th', { scope: 'col' }, t(`widgets.${c}`))))),
        h('tbody', {}, list.map(e => {
          const trusted = hostMatches(e.host, d.policy.trustedWidgetHosts);
          return h('tr', {},
            h('td', {}, h('div', { class: 'name' }, e.title || '—'), e.url ? h('div', { class: 'mono muted' }, e.url) : null),
            h('td', {}, h('span', { class: `chip ${e.access === 'full' ? 'chip-warn' : 'chip-muted'}` }, e.access === 'full' ? icon('lock', { size: 12 }) : null, t(`access.${e.access}`))),
            h('td', {}, trusted ? h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('detail.trusted'))
              : [h('span', { class: 'chip chip-warn' }, icon('alert', { size: 12 }), t('detail.untrusted')), e.host ? [' ', h('button', { class: 'btn btn-sm btn-quiet', on: { click: () => trustHost(e.host) } }, icon('plus', { size: 12 }), t('widgets.addTrust'))] : null].flat()),
            h('td', {}, h('div', {}, t('widgets.docCount', { n: e.docs.size })), h('div', { class: 'where' }, [...e.docs.values()].slice(0, 3).map(f => docName(f)).join(', ') + (e.docs.size > 3 ? '…' : ''))));
        })))),
  );
}

async function trustHost(host) {
  const policy = structuredClone(S.data.policy);
  if (!policy.trustedWidgetHosts.includes(host)) policy.trustedWidgetHosts.push(host);
  S.data = await backend.savePolicy(policy);
  S.draft = null;
  render();
}

// ---------- Vue Règles (V2) ----------
function renderRules(view) {
  const d = S.data;
  if (!S.draft) S.draft = structuredClone(d.policy);
  const p = S.draft;
  const lines = arr => (arr || []).join('\n');
  const field = (id, labelKey, helpKey, control) => h('div', { class: 'field' }, h('label', { for: id }, t(labelKey)), helpKey ? h('p', { class: 'help' }, t(helpKey)) : null, control);
  const toList = s => s.split('\n').map(x => x.trim()).filter(Boolean);
  put(view,
    pageHead(t('rules.title'), t('rules.sub')),
    h('section', { class: 'section' }, head({ title: t('rules.catalog'), count: RULE_IDS.filter(id => p.rules[id].enabled).length }),
      h('div', { class: 'card rule-grid' }, RULE_IDS.map(id => h('div', { class: 'rule-row' },
        h('span', { class: 'rule-name' }, t(`rule.${id}.name`)),
        h('select', { class: 'select', 'aria-label': `${t('rules.severity')} — ${t(`rule.${id}.name`)}`, on: { change: e => { p.rules[id].severity = e.target.value; } } },
          SEVERITIES.map(s => h('option', { value: s, selected: p.rules[id].severity === s }, t(`sev.${s}`)))),
        h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: p.rules[id].enabled, on: { change: e => { p.rules[id].enabled = e.target.checked; } } }), t('rules.enabled')),
        h('span', { class: 'rule-desc' }, t(`rule.${id}.desc`)))))),
    h('section', { class: 'section' }, head({ title: t('rules.settings') }),
      h('div', { class: 'card fields' },
        field('r-hosts', 'rules.trustedHosts', 'rules.trustedHostsHelp', h('textarea', { id: 'r-hosts', spellcheck: 'false', on: { input: e => { p.trustedWidgetHosts = toList(e.target.value); } } }, lines(p.trustedWidgetHosts))),
        field('r-domains', 'rules.internalDomains', 'rules.internalDomainsHelp', h('textarea', { id: 'r-domains', spellcheck: 'false', on: { input: e => { p.internalEmailDomains = toList(e.target.value); } } }, lines(p.internalEmailDomains))),
        field('r-days', 'rules.maxInactive', null, h('input', { id: 'r-days', type: 'number', min: '1', value: String(p.maxInactiveDays), on: { input: e => { p.maxInactiveDays = Math.max(1, Number(e.target.value) || 180); } } })),
        field('r-silent', 'rules.probeSilent', 'rules.probeSilentHelp', h('input', { id: 'r-silent', type: 'number', min: '1', value: String(p.probeSilentDays), on: { input: e => { p.probeSilentDays = Math.max(1, Number(e.target.value) || 14); } } })),
      )),
    h('div', { class: 'save-bar' },
      h('button', { class: 'btn btn-primary', on: { click: saveRules } }, icon('check'), t('rules.save')),
      S.savedNote ? h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('rules.saved')) : null,
      h('span', { class: 'muted' }, t('rules.preview', { n: d.alerts.filter(a => !a.ignored).length, docs: d.docs.length }))),
  );
}

async function saveRules() {
  S.data = await backend.savePolicy(S.draft);
  S.draft = null; S.savedNote = true;
  render();
}

// ---------- Vue Probes ----------
// L'adresse de la probe : la page probe/index.html à côté de cette console, avec ce qu'il lui faut pour déposer sa fiche.
function probeAddress(d) {
  const base = new URL('../../probe/index.html', location.href).href;
  if (MODE !== 'grist') return `${base}?console=${encodeURIComponent(location.origin)}&key=<PROBE_SECRET>`;
  const st = d.settings || {};
  if (!st.shareOrigin || !st.shareKey) return '';
  const q = new URLSearchParams({ grist: st.shareOrigin, share: st.shareKey, table: 'Depots', policy: encodePolicy(d.policy) });
  if (d.accountMode && d.policy.dsiAccountEmail) q.set('account', d.policy.dsiAccountEmail);
  return `${base}?${q}`;
}

// « https://docs.getgrist.com/forms/KEY/12 » : l'origine et la clé de partage du formulaire publié.
function parseFormLink(link) {
  try {
    const u = new URL(link.trim());
    const m = /^(.*?)\/forms\/([^/]+)\/\d+/.exec(u.pathname);
    return m ? { origin: u.origin + m[1], key: m[2] } : null;
  } catch { return null; }
}

async function autoForm() {
  try {
    const r = await backend.createForm();
    S.settingsNote = t(r.published ? 'probes.set.formAutoDone' : 'probes.set.formAutoUnpublished');
  } catch (e) {
    S.settingsNote = t('probes.set.formAutoFailed', { reason: e.message || String(e) });
  }
  S.data = await backend.load(); render();
}

// ---------- Vue Réglages : tout se règle dans ce document Grist ; les options hors Grist sont repliées en bas. ----------
function panel(n, done, title, hint, ...body) {
  const [hd, help] = head({ title, hint });
  return h('section', { class: 'card panel' },
    h('div', { class: 'panel-head' }, n != null ? h('span', { class: `panel-num${done ? ' is-done' : ''}` }, done ? icon('check', { size: 14 }) : String(n)) : null, hd),
    help, h('div', { class: 'panel-body' }, ...body));
}

// La mise à niveau de sécurité (restes d'une version d'avant 0.8) et le rangement du document : une seule liste numérotée.
function upgradeTodos(d) {
  const items = [];
  if (d.legacyForms?.length) items.push({ title: t('up.form.title'), text: t('probes.legacy.form'), action: h('button', { class: 'btn btn-sm', on: { click: async () => { S.data = await backend.unpublishLegacyForms(); render(); } } }, icon('check', { size: 14 }), t('probes.legacy.formDo')) });
  if (d.storedKey) {
    // Avant d'effacer : montrer la clé et la faire copier. Elle est déjà lisible par qui ouvre ce document ; l'effacer sans l'avoir gardée la perd.
    const reveal = S.keyReveal;
    items.push({ title: t('up.key.title'), text: t('probes.legacy.key'), action: reveal
      ? h('div', { class: 'todo-body' }, h('p', { class: 'todo-text' }, h('strong', {}, t('up.key.keepFirst'))),
        h('div', { class: 'key-reveal' }, h('code', {}, reveal), copyButton(reveal, { label: t('up.key.copy'), done: t('ui.copied') })),
        h('div', { class: 'todo-actions' },
          h('button', { class: 'btn btn-sm', on: { click: async () => { S.keyReveal = null; S.sessionKey ||= reveal; S.data = await backend.forgetStoredKey(); render(); } } }, icon('trash', { size: 14 }), t('up.key.confirm')),
          h('button', { class: 'btn btn-sm btn-quiet', on: { click: () => { S.keyReveal = null; render(); } } }, t('ui.cancel'))))
      : h('button', { class: 'btn btn-sm', on: { click: async () => { S.keyReveal = (await backend.readStoredKey()) || '—'; render(); } } }, icon('eye', { size: 14 }), t('probes.legacy.keyDo')) });
  }
  const tidy = d.tidy || { pages: [], tables: [] };
  if (tidy.pages.length || tidy.tables.length) {
    const pages = tidy.pages.filter(pg => pg.reason !== 'copy').map(pg => pg.name || '—');
    items.push({ title: t('up.tidy.title'), text: t('up.tidy.text', { pages: pages.join(', ') || '—', tables: tidy.tables.join(', ') || '—' }), action: h('button', { class: 'btn btn-sm', on: { click: async () => { S.data = await backend.tidy(); render(); } } }, icon('check', { size: 14 }), t('up.tidy.do')) });
  }
  return items;
}

function renderSettings(view) {
  const d = S.data;
  put(view, pageHead(t('settings.title'), t(MODE === 'grist' ? 'settings.sub' : LOCAL ? 'local.settings.sub' : 'settings.subHttp')));
  if (LOCAL) { renderLocalSettings(view, d); return; }
  if (MODE !== 'grist') { put(view, probeInstallPanel(d, null)); return; }
  const st = d.settings || {};
  // 0. Le document n'a pas (toutes) ses tables : une seule action, qui dit ce qu'elle ajoute et qu'elle ne recrée rien.
  if (d.setup?.missing.length) {
    const all = d.setup.missing.length === Object.keys({ Fiches: 1, Depots: 1, Politique: 1, Alertes: 1, Reglages: 1 }).length;
    put(view, panel(1, false, t('probes.prepare.title'), t('probes.prepare.help'),
      h('p', { class: 'todo-text' }, all ? t('settings.prepare.all') : t('settings.prepare.some', { tables: d.setup.missing.join(', ') })),
      h('div', { class: 'panel-row' }, h('button', { class: 'btn btn-primary', on: { click: async () => { S.data = await backend.prepare(); render(); await autoForm(); } } }, icon('plus'),
        all ? t('probes.prepare.do') : t('settings.prepare.add', { tables: d.setup.missing.join(', ') })))));
    return;
  }
  const todos = upgradeTodos(d);
  if (todos.length) {
    const [hd, help] = head({ title: t('up.title'), count: todos.length, tone: 'warn', hint: t('up.hint') });
    put(view, h('section', { class: 'card panel', id: 'upgrade' }, h('div', { class: 'panel-head' }, hd), help,
      h('ol', { class: 'todo-list' }, todos.map((it, i) => h('li', { class: `todo${i === 0 ? ' is-next' : ''}` }, h('span', { class: 'todo-num' }, 'ABCDEFG'[i]),
        h('div', { class: 'todo-body' }, h('span', { class: 'todo-title' }, it.title), h('p', { class: 'todo-text' }, it.text), h('div', { class: 'todo-actions' }, it.action)))))));
  }

  const apiUrl = h('input', { id: 's-api', type: 'text', spellcheck: 'false', autocomplete: 'off', value: S.formDraft?.api ?? st.gristUrl ?? '', on: { input: e => { (S.formDraft ||= {}).api = e.target.value; } } });
  // La clé n'est gardée qu'en mémoire, le temps de la session : jamais dans le document ni dans le navigateur.
  const apiKey = h('input', { id: 's-key', type: 'password', spellcheck: 'false', autocomplete: 'off', value: S.sessionKey || '', on: { input: e => { S.sessionKey = e.target.value.trim(); } } });
  const form = h('input', { id: 's-form', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'https://…/forms/…/…', value: S.formDraft?.form ?? st.formLink ?? '', on: { input: e => { (S.formDraft ||= {}).form = e.target.value; } } });
  // Le message d'enregistrement s'affiche dans le bloc 1 (bandeau) ; ici seulement l'erreur de forme du lien et la confirmation.
  const msg = h('span', { class: 'muted', role: 'status' }, S.settingsNote === t('probes.set.saved') ? S.settingsNote : '');
  // Le test dit toujours quelque chose, et le garde affiché (état visible en permanence, pas un message qui s'efface).
  const test = async () => {
    const url = apiUrl.value.trim(), key = apiKey.value.trim();
    S.sessionKey = key;
    if (!url) S.lastTest = { tone: 'warn', text: t('probes.set.test.noUrl') };
    else if (url === 'demo') S.lastTest = { tone: 'ok', text: t('probes.set.test.demo') };
    else if (!key) S.lastTest = { tone: 'warn', text: t('probes.set.test.noKey') };
    else {
      S.lastTest = { tone: 'info', text: t('probes.set.test.running') }; render();
      let r;
      try { r = await backend.testConnection({ gristUrl: url, apiKey: key }); } catch (e) { r = { kind: 'network', url, detail: e.message }; }
      S.lastTest = r.kind === 'ok' ? { tone: 'ok', text: t('probes.set.test.ok', { who: r.who ? ` (${r.who})` : '' }) }
        : { tone: 'critical', text: t(`probes.set.test.${r.kind}`, { url: r.url || url, status: r.status || 0 }) };
    }
    S.lastTest.at = new Date().toLocaleTimeString(I18n.language, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    render();
  };
  // Un seul enregistrement pour les deux blocs : le lien du formulaire et l'instance.
  const save = async () => {
    const parsed = form.value.trim() ? parseFormLink(form.value) : null;
    if (form.value.trim() && !parsed) { S.settingsNote = t('probes.set.formBad'); msg.textContent = S.settingsNote; return; }
    S.sessionKey = apiKey.value.trim();
    S.data = await backend.saveSettings({ gristUrl: apiUrl.value.trim(), formLink: form.value.trim(), shareOrigin: parsed?.origin || '', shareKey: parsed?.key || '' });
    S.formDraft = null; S.settingsNote = t('probes.set.saved'); render();
  };
  const formOk = Boolean(st.shareOrigin && st.shareKey);
  const accountInput = h('input', { id: 's-dsi', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: '…@serviceaccounts.invalid', value: S.accountDraft ?? d.storedAccountEmail ?? '', on: { input: e => { S.accountDraft = e.target.value; }, change: () => { if (d.accountMode) setAccount(true); } } });
  const setAccount = async on => { S.data = await backend.setAccountMode({ on, email: accountInput.value }); S.accountDraft = null; render(); };

  put(view,
    // 1. Le dépôt des fiches : un formulaire publié dans ce document.
    panel(1, formOk, t('probes.set.formTitle'), `${t('probes.set.formHelp')} ${t('probes.set.formAutoHelp')}`,
      formOk ? banner('ok', 'check', t('probes.set.formOk', { origin: st.shareOrigin })) : null,
      S.settingsNote && S.settingsNote !== t('probes.set.saved') ? banner(formOk ? 'ok' : 'info', 'info', S.settingsNote) : null,
      h('div', { class: 'panel-row' }, h('button', { class: formOk ? 'btn btn-sm' : 'btn', on: { click: autoForm } }, icon('wand', { size: 14 }), t('probes.set.formAuto'))),
      h('div', { class: 'field' }, h('label', { for: 's-form' }, t('probes.set.formLink')), form),
      h('div', { class: 'panel-row' }, h('button', { class: 'btn btn-primary', on: { click: save } }, icon('check'), t('settings.saveLink')))),
    // 2. L'adresse de la probe et la mise en route dans un document.
    probeInstallPanel(d, 2),
    // Hors Grist, plan Z : replié. Le compte d'inventaire ne sert que là (sa clé ne passe pas depuis ce widget, CORS).
    h('details', { class: 'card panel is-advanced', open: Boolean(d.accountMode || S.advOpen), on: { toggle: e => { S.advOpen = e.target.open; } } },
      h('summary', {}, h('span', { class: 'ic-chev' }, icon('chevron', { size: 16 })), t('settings.adv.title'), h('span', { class: 'sub-note' }, t('settings.adv.sub'))),
      h('div', { class: 'panel-body' },
        h('div', { class: 'adv-item' }, h('h3', {}, t('settings.account.title')), h('p', {}, t('settings.account.help')),
          h('div', { class: 'field' }, h('label', { for: 's-dsi' }, t('rules.dsiAccount')), accountInput),
          h('div', { class: 'panel-row' },
            h('label', { class: 'switch' }, h('input', { id: 's-account', type: 'checkbox', checked: Boolean(d.accountMode), on: { change: e => setAccount(e.target.checked) } }), t('settings.account.on')),
            d.accountMode ? chipOf('ok', 'check', t('settings.account.isOn')) : chipOf('muted', 'lock', t('settings.account.isOff')))),
        d.accountMode ? h('div', { class: 'adv-item' }, h('h3', {}, t('probes.set.apiTitle')), h('p', {}, t('probes.set.apiHelp')),
          h('div', { class: 'field' }, h('label', { for: 's-api' }, t('probes.set.apiUrl')), apiUrl),
          h('div', { class: 'field' }, h('label', { for: 's-key' }, t('probes.set.apiKey')), apiKey,
            // Où est la clé : nulle part ailleurs que dans cet onglet. On le dit, toujours.
            h('p', { class: 'key-state' }, S.sessionKey ? [chipOf('ok', 'check', t('key.state.session')), ' ', t('key.state.sessionHelp')] : [chipOf('muted', 'lock', t('key.state.none')), ' ', t('key.state.noneHelp')])),
          S.lastTest ? banner(S.lastTest.tone, S.lastTest.tone === 'ok' ? 'check' : S.lastTest.tone === 'info' ? 'refresh' : 'alert', h('strong', {}, `${t('probes.set.test')} · ${S.lastTest.at || ''}`), h('div', {}, S.lastTest.text)) : null,
          h('div', { class: 'panel-row' }, h('button', { class: 'btn btn-primary', on: { click: save } }, icon('check'), t('probes.set.save')),
            backend.testConnection ? h('button', { class: 'btn', on: { click: test } }, icon('refresh', { size: 14 }), t('probes.set.test')) : null, msg)) : null,
        d.accountMode ? h('div', { class: 'adv-item' }, h('h3', {}, t('probes.set.collectorTitle')), h('p', {}, t('probes.set.collectorHelp')),
          h('code', { class: 'cmd' }, 'DSI_DOC_KEY=… GRIST_SERVICE_KEY=… npm run collect -- --doc https://<hôte-grist>/o/<org>/doc/<identifiant-de-ce-document>')) : null,
        d.accountMode ? h('div', { class: 'adv-item' }, h('h3', {}, t('settings.adv.listenTitle')), h('p', {}, t(d.listening ? 'track.listening' : 'settings.adv.listenHelp')),
          h('code', { class: 'cmd' }, 'DSI_DOC_URL=… DSI_DOC_KEY=… GRIST_SERVICE_KEY=… npm run listen')) : null)),
  );
}

// ---------- Version locale : la connexion du compte de service ----------
// La clé ne revient jamais du serveur local : on n'en voit que la fin. Un champ vide à l'enregistrement garde la clé déjà gardée.
function renderLocalSettings(view, d) {
  const c = d.connection || {};
  const url = h('input', { id: 'l-url', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: 'https://grist.numerique.gouv.fr', value: S.localDraft?.url ?? c.gristUrl ?? '', disabled: c.fromEnv || null, on: { input: e => { (S.localDraft ||= {}).url = e.target.value; } } });
  const key = h('input', { id: 'l-key', type: 'password', spellcheck: 'false', autocomplete: 'off', placeholder: c.keyHint ? t('local.key.keep', { hint: c.keyHint }) : '', value: S.localDraft?.key ?? '', disabled: c.fromEnv || null, on: { input: e => { (S.localDraft ||= {}).key = e.target.value; } } });
  const auto = h('select', { id: 'l-auto', on: { change: async e => { S.data = await backend.saveConnection({ autoMinutes: Number(e.target.value) }); render(); } } },
    [0, 15, 60, 240, 1440].map(m => h('option', { value: String(m), selected: Number(c.autoMinutes) === m || null }, t(m ? 'local.auto.every' : 'local.auto.off', { n: m >= 60 ? m / 60 : m, unit: t(m >= 60 ? 'local.auto.h' : 'local.auto.min') }))));
  const test = async () => {
    S.lastTest = { tone: 'info', text: t('probes.set.test.running') }; render();
    let r;
    try { r = await backend.testConnection({ gristUrl: url.value.trim(), apiKey: key.value.trim() }); } catch (e) { r = { kind: 'network', url: url.value }; }
    S.lastTest = r.kind === 'ok' ? { tone: 'ok', text: t('probes.set.test.ok', { who: r.who ? ` (${r.who})` : '' }) }
      : r.kind === 'nourl' ? { tone: 'warn', text: t('probes.set.test.noUrl') } : r.kind === 'nokey' ? { tone: 'warn', text: t('probes.set.test.noKey') }
        : { tone: 'critical', text: r.kind === 'network' ? t('local.network', { url: r.url || url.value }) : t(`probes.set.test.${r.kind}`, { url: r.url || url.value, status: r.status || 0 }) };
    S.lastTest.at = new Date().toLocaleTimeString(I18n.language, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    render();
  };
  const save = async () => {
    S.data = await backend.saveConnection({ gristUrl: url.value.trim(), apiKey: key.value.trim() });
    S.localDraft = null; S.settingsNote = t('probes.set.saved'); render();
  };
  const keyState = c.fromEnv ? chipOf('info', 'lock', t('local.key.env'))
    : c.keyHint ? chipOf('ok', 'check', t('local.key.stored', { hint: c.keyHint })) : chipOf('muted', 'lock', t('key.state.none'));
  put(view,
    panel(1, Boolean(d.configured && d.collectedAt), t('local.conn.title'), t('local.conn.help'),
      h('div', { class: 'field' }, h('label', { for: 'l-url' }, t('probes.set.apiUrl')), url),
      h('div', { class: 'field' }, h('label', { for: 'l-key' }, t('local.key.label')), key,
        h('p', { class: 'key-state', id: 'key-state' }, keyState, ' ', h('span', { class: 'muted' }, t('local.key.where', { dir: c.dir || '—' })))),
      S.lastTest ? banner(S.lastTest.tone, S.lastTest.tone === 'ok' ? 'check' : S.lastTest.tone === 'info' ? 'refresh' : 'alert', h('strong', {}, `${t('probes.set.test')} · ${S.lastTest.at || ''}`), h('div', { id: 'test-result' }, S.lastTest.text)) : null,
      h('div', { class: 'panel-row' },
        c.fromEnv ? null : h('button', { class: 'btn btn-primary', on: { click: save } }, icon('check'), t('probes.set.save')),
        h('button', { class: 'btn', on: { click: test } }, icon('refresh', { size: 14 }), t('probes.set.test')),
        c.keyHint && !c.fromEnv ? h('button', { class: 'btn btn-quiet', on: { click: async () => { S.data = await backend.forgetKey(); render(); } } }, icon('trash', { size: 14 }), t('local.key.forget')) : null,
        h('span', { class: 'muted', role: 'status' }, S.settingsNote === t('probes.set.saved') ? S.settingsNote : ''))),
    panel(2, false, t('local.auto.title'), t('local.auto.help'),
      h('div', { class: 'field' }, h('label', { for: 'l-auto' }, t('local.auto.label')), auto)),
  );
}

// ---------- Version locale : ce que voit le compte ----------
const PART_ICON = { structure: 'list', widgets: 'widget', rules: 'rules', people: 'users', webhooks: 'link', public: 'globe' };
const PROFILE_TONE = { 'viewers-blind': 'ok', viewers: 'warn', editors: 'warn', owners: 'critical' };
const profileChip = p => (p ? chipOf(PROFILE_TONE[p], p === 'viewers-blind' ? 'eyeoff' : p === 'owners' ? 'alert' : 'user', t(`profile.${p}`)) : chipOf('muted', 'info', t('profile.none')));
const partMark = state => (state === 'ok' ? h('span', { class: 'part part-ok', title: t('seen.state.ok') }, icon('check', { size: 13 }), h('span', { class: 'sr-only' }, t('seen.state.ok')))
  : h('span', { class: `part part-${state}`, title: t(`seen.state.${state}`) }, '—', h('span', { class: 'sr-only' }, t(`seen.state.${state}`))));

function renderAccount(view) {
  const d = S.data;
  const sum = accountSummary(d.docs);
  const live = d.docs.filter(f => !f.gone);
  const risky = live.filter(f => (visibilityOf(f).risk || []).length).sort((a, b) => PROFILE_ORDER.indexOf(visibilityOf(b).profile) - PROFILE_ORDER.indexOf(visibilityOf(a).profile) || docName(a).localeCompare(docName(b)));
  put(view,
    pageHead(t('nav.account'), d.accountEmail ? t('account.sub', { email: d.accountEmail }) : t('account.subNone')),
    // Ce que chaque rôle donne : la matrice constatée dans un vrai Grist, et combien de documents sont dans chaque cas.
    h('section', { class: 'section' }, head({ title: t('account.matrix'), hint: t('account.matrixHelp') }),
      h('div', { class: 'card table-wrap' }, h('table', { class: 'grid matrix', id: 'role-matrix' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t('account.col.role')), h('th', { scope: 'col', class: 'num' }, t('account.col.docs')),
          PARTS.map(p => h('th', { scope: 'col', class: 'center' }, icon(PART_ICON[p], { size: 13 }), ' ', t(`seen.${p}`))), h('th', { scope: 'col' }, t('account.col.risk')))),
        h('tbody', {}, PROFILE_ORDER.map(p => {
          const row = sum.byProfile[p];
          return h('tr', { 'data-profile': p, class: row.count ? '' : 'is-empty' },
            h('td', {}, profileChip(p)),
            h('td', { class: 'num' }, h('strong', {}, String(row.count))),
            PARTS.map(x => h('td', { class: 'center' }, PROFILES[p].sees.includes(x) ? partMark('ok') : partMark('role'))),
            h('td', { class: 'detail' }, PROFILES[p].risk.length ? PROFILES[p].risk.map(r => t(`risk.${r}`)).join(' · ') : t('risk.none')));
        }))))),
    // Les documents où le compte a plus que le strict nécessaire.
    h('section', { class: 'section' }, head({ title: t('account.risky'), count: risky.length, tone: risky.length ? 'warn' : 'ok', hint: t('account.riskyHelp') }),
      h('div', { class: 'card table-wrap' }, risky.length ? h('table', { class: 'grid', id: 'risky-docs' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t('col.name')), h('th', { scope: 'col' }, t('account.col.role')), h('th', { scope: 'col' }, t('account.col.risk')))),
        h('tbody', {}, risky.map(f => {
          const v = visibilityOf(f);
          return h('tr', { class: 'row', tabindex: 0, on: { click: () => openDrawer(f.docId), keydown: e => { if (e.key === 'Enter') openDrawer(f.docId); } } },
            h('td', {}, h('div', { class: 'name' }, docName(f)), h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › '))),
            h('td', { class: 'nowrap' }, profileChip(v.profile)),
            h('td', { class: 'detail' }, v.risk.map(r => t(`risk.${r}`)).join(' · ')));
        }))) : h('div', { class: 'empty' }, icon('check', { size: 22 }), t('account.riskyNone')))),
    sum.unknown ? h('p', { class: 'muted note' }, t('account.unknown', { n: sum.unknown })) : null,
  );
}

// L'adresse de la probe (à copier) et les quatre gestes du propriétaire d'un document.
function probeInstallPanel(d, n) {
  const url = probeAddress(d);
  return panel(n, false, t('probes.steps'), t(MODE === 'grist' ? 'probes.urlGrist' : 'probes.secretNote'),
    url ? null : banner('warn', 'alert', t('probes.urlNeedForm')),
    h('div', { class: 'panel-row' }, probeCopy('btn btn-primary'),
      url ? h('details', { class: 'copy-details' }, h('summary', {}, t('probes.showUrl')), h('code', {}, url)) : null),
    h('ol', { class: 'todo-list' }, (d.accountMode ? [1, 2, 3, 4] : [1, 4]).map((i, k) => h('li', { class: 'todo' }, h('span', { class: 'todo-num' }, String(k + 1)), h('div', { class: 'todo-body' }, h('p', { class: 'todo-text' }, t(`probes.step${i}`)))))));
}

// Le suivi en temps réel : un état par document, groupé par ce qu'il demande à la DSI.
const TRACK_GROUPS = [
  ['act', ['account-open', 'account-lost', 'trash', 'deleted', 'missing', 'removed', 'disabled']],
  ['watch', ['silent', 'waiting', 'outdated']],
  ['ok', ['ok', 'idle']],
  ['none', ['none']],
];

function trackDetail(f, tr) {
  if (GONE.has(tr.state)) return t('track.d.lastSeen', { date: fmtDate(tr.docSeenAt) });
  if (tr.state === 'account-open') return tr.account?.tooStrong ? t('track.d.role', { role: t(`role.${tr.account.tooStrong}`) }) : t(`track.d.rules.${tr.account?.rules}`);
  if (tr.state === 'silent') return t(tr.changed ? 'track.d.silentChanged' : 'track.d.silent', { n: tr.silentDays });
  if (tr.state === 'outdated') return tr.outdated?.variant === 'policy' ? t('track.d.policy') : t('track.d.version', { v: tr.outdated?.version || '?' });
  if (tr.state === 'idle') return t('track.d.idle', { n: tr.silentDays });
  return t(`track.${tr.state}.help`);
}

function renderProbes(view) {
  const d = S.data;
  const tracked = d.docs.map(f => ({ f, tr: trackOf(f) }));
  const table = items => h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, ['doc', 'state', 'detail', 'probe', 'account'].map(c => h('th', { scope: 'col' }, t(`track.col.${c}`))))),
    h('tbody', {}, items.map(({ f, tr }) => h('tr', { class: 'row', tabindex: 0, 'data-track': tr.state, on: { click: () => openDrawer(f.docId), keydown: e => { if (e.key === 'Enter') openDrawer(f.docId); } } },
      h('td', {}, h('div', { class: 'name' }, docName(f)), h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › '))),
      h('td', { class: 'nowrap' }, trackChip(tr)),
      h('td', { class: 'detail' }, trackDetail(f, tr)),
      ageCell(ageOf(f)),
      h('td', { class: 'date' }, tr.docSeenAt ? fmtDate(tr.docSeenAt) : t('track.noCollect'))))));
  const sections = TRACK_GROUPS.map(([group, states]) => {
    const items = tracked.filter(x => states.includes(x.tr.state)).sort((a, b) => states.indexOf(a.tr.state) - states.indexOf(b.tr.state) || docName(a.f).localeCompare(docName(b.f)));
    if (!items.length && group !== 'ok') return null;
    return h('section', { class: 'section', 'data-group': group },
      head({ title: t(`track.g.${group}`), count: items.length, tone: group === 'act' ? 'critical' : group === 'watch' ? 'warn' : group === 'ok' ? 'ok' : null, hint: t(`track.g.${group}.help`) }),
      h('div', { class: 'card table-wrap' }, items.length ? table(items) : h('div', { class: 'empty' }, t('probes.noneSeen'))));
  });
  // L'état du suivi en trois pastilles ; le détail est au survol (et dans l'aide du titre).
  const strip = MODE === 'grist' && d.docs.length ? h('div', { class: 'live-strip' },
    h('span', { class: 'chip chip-info', title: t('track.liveGrist') }, icon('refresh', { size: 12 }), t('track.chip.live')),
    d.lastPublicCheck?.at ? h('span', { class: 'chip chip-ok', title: t('track.publicCheck', { date: fmtDate(d.lastPublicCheck.at), n: d.lastPublicCheck.checked }) }, icon('globe', { size: 12 }), t('track.chip.public', { time: new Date(d.lastPublicCheck.at).toLocaleTimeString(I18n.language, { hour: '2-digit', minute: '2-digit' }) })) : null,
    h('span', { class: `chip ${d.listening ? 'chip-ok' : 'chip-muted'}`, title: t(d.listening ? 'track.listening' : 'track.notListening') }, icon('eye', { size: 12 }), t(d.listening ? 'track.chip.listening' : 'track.chip.notListening'))) : null;
  put(view,
    pageHead(t('probes.title'), t('probes.sub'), [probeCopy('btn'), MODE === 'grist' ? h('button', { class: 'btn btn-quiet', on: { click: () => go('settings') } }, icon('settings', { size: 14 }), t('probes.install')) : null]),
    strip,
    // Accessible aux lecteurs d'écran et aux essais : la phrase complète de la vérification du public.
    MODE === 'grist' && d.lastPublicCheck?.at ? h('p', { class: 'sr-only' }, t('track.publicCheck', { date: fmtDate(d.lastPublicCheck.at), n: d.lastPublicCheck.checked })) : null,
    d.docs.length ? sections : h('div', { class: 'card empty' }, icon('probe', { size: 28 }), t('probes.noneSeen'),
      MODE === 'grist' ? h('button', { class: 'btn btn-primary', on: { click: () => go('settings') } }, t('probes.install')) : null),
  );
}

// ---------- Tiroir d'un document ----------
function openDrawer(docId) { if (S.openDoc !== docId) S.drawerTab = 'summary'; S.openDoc = docId; renderDrawer(); }
function closeDrawer() { S.openDoc = null; renderDrawer(); }

function section(iconName, titleKey, ...children) {
  return h('section', { class: 'drawer-section' }, h('h3', {}, icon(iconName, { size: 15 }), t(titleKey)), ...children);
}

function aclTitle(g) {
  if (g.kind === 'special') return t('acl.special', { name: t(`acl.special.${g.special}`) === `acl.special.${g.special}` ? g.columns : t(`acl.special.${g.special}`) });
  if (g.kind === 'default') return t('acl.default');
  if (g.kind === 'table') return t('acl.table', { table: g.table });
  return t('acl.columns', { table: g.table, columns: g.columns });
}

const permChip = (letter, sign) => h('span', { class: `perm perm-${sign === '+' ? 'allow' : 'deny'}`, title: `${sign === '+' ? t('acl.allow') : t('acl.deny')} : ${t(`acl.perm.${letter}`)}` }, sign === '+' ? '✓' : '✕', ' ', t(`acl.perm.${letter}`));

// Un bloc comme dans l'écran « Règles d'accès » de Grist : le titre de la ressource, puis une ligne par règle (condition, droits).
function aclBlock(g) {
  return h('section', { class: 'acl-block' },
    h('header', { class: 'acl-title' }, aclTitle(g)),
    h('div', { class: 'acl-head' }, h('span', {}, t('acl.condition')), h('span', {}, t('acl.permissions'))),
    g.rules.map(r => h('div', { class: `acl-rule${r.memo === INVENTORY_MEMO ? ' is-inventory' : ''}` },
      h('div', { class: 'acl-cond' },
        r.everyone ? h('span', { class: 'acl-everyone' }, t('acl.everyone')) : h('code', { class: 'acl-formula' }, r.formula),
        r.memo ? h('div', { class: 'acl-memo' }, r.memo) : null),
      h('div', { class: 'acl-perms' }, PERMISSION_ORDER.filter(k => r.permissions[k]).map(k => permChip(k, r.permissions[k])), Object.keys(r.permissions).length ? null : h('span', { class: 'muted' }, r.raw || '—')))));
}

const ROLE_ORDER = { owners: 0, editors: 1, viewers: 2 };
const DRAWER_TABS = ['summary', 'access', 'widgets', 'rules', 'structure'];

function tile(tab, label, value, sub, tone) {
  return h('button', { class: `tile${tone ? ` tile-${tone}` : ''}`, type: 'button', on: { click: () => { S.drawerTab = tab; renderDrawer(); } } },
    h('span', { class: 'tile-label' }, label), h('span', { class: 'tile-value' }, value), h('span', { class: 'tile-sub' }, sub || ' '));
}

function renderDrawer() {
  const el = $('drawer');
  const f = S.data?.docs.find(x => x.docId === S.openDoc);
  el.hidden = !f;
  if (!f) { el.replaceChildren(); return; }
  const tab = DRAWER_TABS.includes(S.drawerTab) ? S.drawerTab : 'summary';
  const alerts = docAlerts(f.docId);
  const worst = SEVERITIES.find(sev => alerts.some(a => a.severity === sev));
  const unread = (what = 'detail.unreadable') => h('p', { class: 'muted note' }, t(what));
  const trusted = w => hostMatches(w.host, S.data.policy.trustedWidgetHosts);
  const dsi = (S.data.policy.dsiAccountEmail || '').toLowerCase();
  const internal = S.data.policy.internalEmailDomains || [];
  const isExternal = u => u.email !== dsi && internal.length && !internal.some(dm => u.email.endsWith(dm.startsWith('.') ? dm : `@${dm}`));
  const users = f.access ? [...f.access.users].sort((x, y) => (ROLE_ORDER[x.role] ?? 9) - (ROLE_ORDER[y.role] ?? 9) || x.email.localeCompare(y.email)) : [];
  const owners = users.filter(u => u.role === 'owners').length;
  const custom = f.widgets ? f.widgets.filter(w => !isProbe(w)) : null;
  const probes = f.widgets ? f.widgets.filter(isProbe) : [];
  const probeSeen = f.probe?.collectedAt || (f.source === 'probe' ? f.collectedAt : null);
  const fullCount = (custom || []).filter(w => w.access === 'full').length;
  const untrustedCount = (custom || []).filter(w => !trusted(w)).length;
  const pub = publicRole(f);
  const aclRules = f.acl?.rules || [];
  const shares = f.shares || [];
  const webhooks = f.webhooks || [];
  const rulesCount = aclRules.filter(r => r.memo !== INVENTORY_MEMO).length + shares.length + webhooks.length;

  // --- Résumé : ce qui demande de l'attention, avec quoi faire, puis d'où viennent les informations.
  const age = ageOf(f);
  const vis = visibilityOf(f);
  const summary = [
    // D'où datent ces informations : sans le compte d'inventaire, du dernier envoi de la probe.
    age.at && (f.source === 'probe' || age.stale) ? h('div', { class: `callout ${age.stale ? 'callout-warn' : ''}`, 'data-age': age.stale ? 'stale' : 'ok' }, icon(age.stale ? 'alert' : 'info', { size: 16 }),
      t(age.stale ? 'drawer.fromProbeStale' : 'drawer.fromProbe', { date: fmtDate(age.at), age: age.days === 0 ? t('age.today') : t('age.daysLong', { n: age.days }) })) : null,
    head({ tag: 'h3', title: t('drawer.alertsTitle'), count: alerts.length || null, tone: worst === 'info' ? null : worst }),
    alerts.length === 0
      ? h('div', { class: 'callout callout-ok' }, icon('check', { size: 16 }), t('drawer.alertsNone'))
      : alerts.map(a => h('article', { class: `alert-card sev-${a.severity}` },
        h('header', {}, sevChip(a.severity, ''), h('strong', {}, t(`rule.${a.rule}.name`))),
        h('p', { class: 'alert-card-text' }, alertText(t, a)),
        t(`rule.${a.rule}.fix`) !== `rule.${a.rule}.fix` ? h('div', { class: 'alert-card-fix' }, h('span', {}, h('b', {}, `${t('drawer.todo')} : `), t(`rule.${a.rule}.fix`)),
          PROBE_FIX_RULES.has(a.rule) && MODE === 'grist' ? probeCopy() : null) : null)),
    // En local : ce que le compte voit de ce document, et ce qu'il pourrait y faire de plus.
    LOCAL ? [head({ tag: 'h3', title: t('drawer.accountTitle') }),
      h('div', { class: 'irow', id: 'drawer-account' }, h('span', { class: 'irow-main' }, h('span', {}, profileChip(vis.profile)), vis.risk.length ? h('span', { class: 'irow-sub' }, vis.risk.map(r => t(`risk.${r}`)).join(' · ')) : null)),
      h('div', { class: 'parts' }, PARTS.map(p => h('span', { class: `part-line part-${vis.parts[p]}`, 'data-part': p }, partMark(vis.parts[p]), ' ', t(`seen.${p}`), vis.parts[p] === 'ok' ? null : h('span', { class: 'muted' }, ` · ${t(`seen.state.${vis.parts[p]}`)}`))))] : null,
    head({ tag: 'h3', title: t('drawer.about') }),
    h('dl', { class: 'kv' },
      h('dt', {}, t('col.source')), h('dd', {}, t(f.source === 'console' ? 'src.console' : f.source === 'probe' ? 'src.probe' : 'src.both')),
      h('dt', {}, t('detail.collectedAt')), h('dd', {}, fmtDate(f.collectedAt)),
      h('dt', {}, t('col.activity')), h('dd', {}, `${activityText(f.updatedAt)} (${fmtDate(f.updatedAt)})`),
      f.lastAction || f.lastActionAt ? [h('dt', {}, t('detail.lastAction')), h('dd', {}, f.lastActionAt ? fmtDate(f.lastActionAt) : `n° ${f.lastAction.n}`)] : null,
      LOCAL ? null : [h('dt', {}, 'Probe'), h('dd', probeSeen ? {} : { class: 'muted' }, probeSeen ? fmtDate(probeSeen) : t('detail.noProbe'))],
      f.errors?.length ? [h('dt', {}, t('detail.unreadable')), h('dd', {}, t('detail.errors', { parts: [...new Set(f.errors.map(e => e.part))].join(', ') }))] : null),
    // L'écoute en direct (console/listener.mjs) : qui a changé la structure, à la seconde. Les changements de données ne sont pas transmis au compte.
    f.events?.length ? [head({ tag: 'h3', title: t('drawer.eventsTitle'), hint: t('drawer.eventsHelp') }),
      ...f.events.slice(0, 12).map(e => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, t(`event.${e.type}`) === `event.${e.type}` ? e.type : t(`event.${e.type}`)), e.detail ? h('span', { class: 'irow-sub' }, e.detail) : null),
        e.by ? h('span', { class: 'irow-note' }, e.by) : null, h('span', { class: 'irow-note nowrap' }, fmtDate(e.at))))] : null,
  ].flat();

  // --- Accès
  const attributeUsers = (f.attributeUsers || []).filter(a => a.emails?.length);
  const ruleEmails = f.ruleEmails || [];
  const pubCheck = f.publicAccess?.checkedAt && f.publicAccess.state !== 'unknown' ? f.publicAccess : null;
  const access = [
    head({ tag: 'h3', title: t('detail.access'), count: f.access ? users.length : null, hint: t('drawer.accessHelp') }),
    // Le public d'abord : il se voit sans la liste des personnes (appel anonyme de la console ou de la probe).
    pub ? h('div', { class: `irow ${pub === 'editors' || pub === 'owners' ? 'irow-critical' : 'irow-warn'}` }, h('span', { class: 'irow-main' }, h('strong', {}, t('public.open', { role: t(`role.${pub}`) })), h('span', { class: 'irow-sub' }, t(pub === 'editors' || pub === 'owners' ? 'drawer.publicWrite' : 'drawer.publicRead'))), h('span', { class: `chip ${pub === 'editors' || pub === 'owners' ? 'chip-critical' : 'chip-warn'}` }, icon('globe', { size: 12 }), t('col.public'))) : null,
    pubCheck ? h('p', { class: 'muted note' }, icon('globe', { size: 14 }), ' ', t(`drawer.publicCheck.${pubCheck.state}`, { date: fmtDate(pubCheck.checkedAt) })) : null,
    f.personalOwner?.name ? h('p', { class: 'muted note' }, icon('user', { size: 14 }), ' ', t('drawer.personalOwner', { name: f.personalOwner.name })) : null,
    f.access?.via ? h('p', { class: 'muted note' }, f.access.via === 'import' ? t('drawer.accessVia.import', { date: fmtDate(f.access.importedAt) }) : t('drawer.accessVia.session')) : null,
    !f.access ? h('div', { class: 'callout' }, icon('lock', { size: 16 }), t('detail.noAccess')) : [
      ...users.map(u => h('div', { class: 'irow' },
        h('span', { class: 'irow-main' }, h('strong', {}, u.name || u.email), u.name ? h('span', { class: 'irow-sub' }, u.email) : null),
        isExternal(u) ? h('span', { class: 'chip chip-warn' }, t('detail.external')) : null,
        h('span', { class: u.role === 'owners' ? 'chip chip-strong' : 'chip' }, t(`role.${u.role}`)),
        u.source !== 'unknown' ? h('span', { class: 'irow-note' }, t(u.source === 'direct' ? 'detail.direct' : 'detail.inherited')) : null)),
    ],
    // Les personnes que les règles d'accès désignent : la table d'appairage lue par la probe (colonne d'adresses seulement).
    attributeUsers.length ? [head({ tag: 'h3', title: t('drawer.attrTitle'), hint: t('drawer.attrHelp') }),
      ...attributeUsers.map(a => [h('p', { class: 'irow-sub' }, t('drawer.attrFrom', { table: a.table, column: a.column, n: a.emails.length }), ' · ', t(a.via === 'account' ? 'drawer.attrViaAccount' : 'drawer.attrViaProbe', { date: fmtDate(a.readAt) })),
        ...a.emails.map(email => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, email)),
          isExternal({ email }) ? h('span', { class: 'chip chip-warn' }, t('detail.external')) : null,
          (f.access?.users || []).some(u => u.email === email) ? h('span', { class: 'irow-note' }, t('drawer.attrAlsoShared')) : null))]).flat()] : null,
    // Les adresses écrites en dur dans les formules des règles (lues par le compte grâce à la règle « voir les règles »).
    ruleEmails.length ? [head({ tag: 'h3', title: t('drawer.ruleEmailsTitle'), count: ruleEmails.length, hint: t('drawer.ruleEmailsHelp') }),
      ...ruleEmails.map(email => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, email)),
        isExternal({ email }) ? h('span', { class: 'chip chip-warn' }, t('detail.external')) : null,
        (f.access?.users || []).some(u => u.email === email) ? h('span', { class: 'irow-note' }, t('drawer.attrAlsoShared')) : null))] : null,
  ].flat();

  // --- Widgets
  const widgets = [
    head({ tag: 'h3', title: t('detail.widgets'), count: custom ? custom.length : null, hint: t('drawer.widgetsHelp') }),
    probes.length || probeSeen ? h('div', { class: 'irow irow-probe' }, h('span', { class: 'irow-main' }, h('strong', {}, icon('probe', { size: 14 }), ' ', t('drawer.probeHere')), h('span', { class: 'irow-sub' }, probes[0]?.page ? `${t('detail.page')} ${probes[0].page}` : t('drawer.probeHereSub'))), h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('drawer.probeOn'))) : null,
    !custom ? unread() : custom.length === 0 ? h('div', { class: 'callout' }, t('detail.noWidget'))
      : custom.map(w => h('article', { class: `card-item${w.access === 'full' && !trusted(w) ? ' is-risk' : ''}` },
        h('header', {}, h('strong', {}, w.title || w.widgetName || '—'), w.page ? h('span', { class: 'irow-sub' }, `${t('detail.page')} ${w.page}`) : null),
        h('div', { class: 'chips' },
          h('span', { class: `chip ${w.access === 'full' ? 'chip-warn' : 'chip-muted'}` }, t(`access.${w.access}`)),
          h('span', { class: `chip ${trusted(w) ? 'chip-ok' : 'chip-warn'}` }, t(trusted(w) ? 'detail.trusted' : 'detail.untrusted')),
          w.url && /^http:/i.test(w.url) ? h('span', { class: 'chip chip-critical' }, 'HTTP') : null),
        w.url ? h('div', { class: 'mono url', title: cleanUrl(w) }, cleanUrl(w)) : null)),
  ];

  // --- Règles d'accès, partages, webhooks
  const rulesTab = [
    head({ tag: 'h3', title: t('detail.acl'), count: aclRules.length || null, hint: t('drawer.rulesHelp') }),
    !f.acl ? unread() : aclRules.length === 0 ? h('div', { class: 'callout' }, t('detail.noAcl')) : h('div', { class: 'acl' }, groupRules(aclRules).map(aclBlock)),
    head({ tag: 'h3', title: t('detail.shares'), count: shares.length || null }),
    !f.shares ? unread() : shares.length === 0 ? h('div', { class: 'callout' }, t('detail.noShares'))
      : shares.map(sh => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, sh.label || '—')), h('span', { class: `chip ${sh.published ? 'chip-warn' : 'chip-muted'}` }, t(sh.published ? 'detail.published' : 'detail.notPublished')))),
    head({ tag: 'h3', title: t('drawer.webhooks'), count: webhooks.length || null }),
    !f.webhooks ? unread() : webhooks.length === 0 ? h('div', { class: 'callout' }, t('drawer.noWebhooks'))
      : webhooks.map(w => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', { class: 'mono url' }, w.url || '—'), w.table ? h('span', { class: 'irow-sub' }, w.table) : null), w.enabled ? null : h('span', { class: 'chip chip-muted' }, t('drawer.webhookOff')))),
  ];

  // --- Structure
  const structure = [
    head({ tag: 'h3', title: t('detail.structure'), hint: t('drawer.structureHelp') }),
    !f.tables ? unread() : [
      h('p', { class: 'muted' }, `${t('detail.tables', { n: f.tables.length })}${f.pages ? ` · ${t('drawer.pageCount', { n: f.pages.length })}` : ''}`),
      h('table', { class: 'mini' }, h('tbody', {}, f.tables.map(tb => h('tr', {}, h('td', {}, h('strong', {}, tb.id)), h('td', { class: 'muted' }, tb.columns != null ? t('detail.columns', { n: tb.columns }) : ''))))),
      f.pages?.length ? h('p', { class: 'muted note' }, `${t('detail.pages', { n: f.pages.length })} : ${f.pages.map(pg => (typeof pg === 'string' ? pg : pg.name)).join(', ')}`) : null,
    ],
  ];

  const bodies = { summary, access, widgets, rules: rulesTab, structure };
  const badge = (n, tone) => (n ? h('span', { class: `tab-badge${tone ? ` tab-badge-${tone}` : ''}` }, String(n)) : null);
  const tabs = [
    ['summary', badge(alerts.length, worst === 'critical' ? 'danger' : worst === 'warn' ? 'warn' : '')],
    ['access', f.access ? badge(users.length) : null],
    ['widgets', custom ? badge(custom.length, fullCount ? 'warn' : '') : null],
    ['rules', badge(rulesCount)],
    ['structure', f.tables ? badge(f.tables.length) : null],
  ];

  el.replaceChildren(
    h('div', { class: 'drawer-head' },
      h('div', { class: 'grow' },
        h('h2', { id: 'drawer-title' }, docName(f)),
        h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › ')),
        h('div', { class: 'status-line' }, worst ? sevChip(worst, t('drawer.status.alerts', { n: alerts.length })) : h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('drawer.status.ok')), ' ',
          // En local, sans probe : le suivi ne dit quelque chose que si le document a disparu ou si le compte n'est pas aveugle.
          LOCAL && !GONE.has(trackOf(f).state) && trackOf(f).state !== 'account-open' ? null : trackChip(trackOf(f)))),
      safeLink(f.url) ? h('a', { class: 'btn btn-sm', href: safeLink(f.url), target: '_blank', rel: 'noopener noreferrer' }, icon('external', { size: 13 }), t('detail.open')) : null,
      h('button', { class: 'btn btn-icon btn-sm btn-quiet', 'aria-label': t('detail.close'), on: { click: closeDrawer } }, icon('close'))),
    h('div', { class: 'tiles' },
      tile('access', t('drawer.tile.people'), f.access ? String(users.length) : '—', f.access ? t('drawer.owners', { n: owners }) : t('drawer.unread'), f.access && owners < 2 ? 'warn' : ''),
      tile('access', t('drawer.tile.public'), pub ? t('drawer.open') : f.access || f.publicAccess?.state === 'private' ? t('drawer.no') : '—', pub ? t(`role.${pub}`) : f.publicAccess?.state === 'private' ? t('drawer.checkedNoKey') : f.access ? '' : t('drawer.unread'), pub ? 'danger' : ''),
      tile('widgets', t('drawer.tile.widgets'), custom ? String(custom.length) : '—', custom ? (fullCount ? t('drawer.fullAccess', { n: fullCount }) : t('drawer.noFullAccess')) : t('drawer.unread'), fullCount || untrustedCount ? 'warn' : ''),
      LOCAL ? tile('summary', t('drawer.tile.account'), vis.profile ? t(`profile.short.${vis.profile}`) : '—', vis.risk.length ? t(`risk.${vis.risk.at(-1)}`) : t('risk.none'), vis.profile === 'owners' ? 'danger' : vis.risk.length ? 'warn' : '')
        : tile('summary', t('drawer.tile.probe'), ageText(age), age.at ? fmtDate(age.at) : '', age.stale ? 'warn' : ''),
      tile('summary', t('drawer.tile.activity'), activityText(f.updatedAt), fmtDate(f.updatedAt))),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, b]) => h('button', {
      class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(tab === id), on: { click: () => { S.drawerTab = id; renderDrawer(); } },
    }, t(`drawer.tab.${id}`), b))),
    h('div', { class: 'drawer-body', role: 'tabpanel' }, bodies[tab]),
  );
}

// ---------- Rendu ----------
function setFilter(k) { S.filter = k; go('docs'); }
function go(v) { S.view = v; S.savedNote = false; if (v !== 'rules') S.draft = null; rememberView(v); render(); $('view').scrollTop = 0; }
// Revenir où l'on était : Grist recharge le widget quand on change de page (par exemple pour copier le lien du formulaire dans Partager).
// Le navigateur d'abord (par personne) ; s'il refuse le stockage, les options du widget (dans le document).
const VIEW_KEY = 'gc_view';
function rememberView(v) {
  try { sessionStorage.setItem(VIEW_KEY, v); localStorage.setItem(VIEW_KEY, v); return; } catch { /* stockage refusé */ }
  if (MODE === 'grist') window.grist.setOption?.('view', v).catch?.(() => {});
}
async function recalledView() {
  let v = null;
  try { v = sessionStorage.getItem(VIEW_KEY) || localStorage.getItem(VIEW_KEY); } catch { /* stockage refusé */ }
  if (!v && MODE === 'grist') { try { v = await window.grist.getOption?.('view'); } catch { /* sans options */ } }
  return VIEWS.includes(v) ? v : null;
}

function renderView(keepFocus) {
  const view = $('view');
  const active = keepFocus && document.activeElement?.classList.contains('search');
  const start = active ? document.activeElement.selectionStart : null;
  view.replaceChildren();
  ({ docs: renderDocs, alerts: renderAlerts, widgets: renderWidgets, rules: renderRules, probes: renderProbes, settings: renderSettings, account: renderAccount })[S.view](view);
  if (active) { const s = view.querySelector('.search'); s.focus(); s.setSelectionRange(start, start); }
}

let rememberedView = null;
function render() {
  if (!S.data) return;
  if (rememberedView !== S.view) { rememberedView = S.view; rememberView(S.view); }
  renderRail(); renderTop(); renderView(); renderDrawer();
}

document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.openDoc) closeDrawer(); });
S.view = (await recalledView()) || 'docs';
await refresh();
if (S.data?.setup?.missing.length) S.view = 'settings';
render();

// Vue en temps réel : dans le document de la DSI, les fiches des probes arrivent par le formulaire et celles du collecteur par l'API.
// On relit les tables toutes les 30 secondes (et au retour sur l'onglet) ; on ne redessine que si quelque chose a changé, et jamais pendant une saisie.
const signature = d => JSON.stringify([d?.docs?.map(f => [f.docId, f.collectedAt, f.probe?.collectedAt, f.gone?.status, f.publicAccess?.state, f.publicAccess?.role, f.events?.[0]?.at]), d?.alerts?.map(a => [a.key, a.ignored]), d?.collectedAt, d?.setup?.missing]);
const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
async function liveTick() {
  if (document.hidden || S.busy || S.data?.collecting || S.draft || typing()) return;
  let next;
  try { next = await backend.load(); } catch { return; }
  const changed = signature(next) !== signature(S.data);
  S.data = next;
  if (changed) render(); else renderTop();
}
// L'accès public et les suppressions se vérifient sans clé, depuis ce navigateur : toutes les 5 minutes (si une autre console ne vient pas de le faire).
const PUBLIC_EVERY = 5 * 60 * 1000;
async function publicTick() {
  const d = S.data;
  if (document.hidden || S.busy || d?.collecting || !d?.configured || d?.demo || d?.setup?.missing?.length || !backend.checkPublicAll) return;
  const last = d.lastPublicCheck?.at ? Date.parse(d.lastPublicCheck.at) : 0;
  if (Date.now() - last < PUBLIC_EVERY - 5000) return;
  try { const r = await backend.checkPublicAll(); if (r.checked) await liveTick(); } catch { /* réseau : on réessaiera */ }
}
if (MODE === 'grist') {
  setInterval(liveTick, 30000);
  setTimeout(publicTick, 3000);
  setInterval(publicTick, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) liveTick(); });
}
