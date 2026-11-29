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
import { tracking, TRACKING_TONE } from '../../shared/tracking.js';
import { groupRules, PERMISSION_ORDER } from './acl-view.js';

const INVENTORY_MEMO = 'Ground Control : compte d’inventaire';

Theme.init({ storageKey: 'gc_theme' });
I18n.add(STRINGS);
I18n.add(RULE_STRINGS);
I18n.init({ storageKey: 'gc_lang' });
I18n.translateDom();
const t = (k, v) => I18n.t(k, v);

const $ = id => document.getElementById(id);
const S = { data: null, loadError: null, settingsNote: null, view: 'docs', filter: 'all', query: '', openDoc: null, showIgnored: false, ruleFilter: '', draft: null, savedNote: false, busy: false };
const VIEWS = ['docs', 'alerts', 'widgets', 'rules', 'probes'];
const NAV_ICON = { docs: 'docs', alerts: 'alert', widgets: 'widget', rules: 'rules', probes: 'probe' };
const SEV_ICON = { critical: 'alert', warn: 'alert', info: 'info' };

// Le fond : le serveur Node (index.html) ou le document Grist de la DSI (widget.html, data-mode="grist").
const MODE = document.documentElement.dataset.mode === 'grist' ? 'grist' : 'http';
if (MODE === 'grist') window.grist.ready({ requiredAccess: 'full' });
const backend = MODE === 'grist'
  ? (await import('./backend-grist.js')).createGristBackend({ grist: window.grist })
  : (await import('./backend-http.js')).createHttpBackend();

async function refresh() {
  try { S.data = await backend.load(); S.loadError = null; } catch (e) { S.loadError = e.message || String(e); }
  render();
  return S.data;
}

async function collect() {
  S.busy = true; S.data = { ...S.data, error: null }; render();
  try {
    S.data = await backend.collect(d => { S.data = d; render(); }, { apiKey: S.sessionKey }) || S.data;
  } catch (e) {
    S.data = { ...S.data, error: e.message === 'config' ? t('top.needConfig') : e.message === 'key' ? t('top.needKey') : e.network ? t('probes.set.test.network', { url: e.url }) : e.message };
  }
  S.busy = false; render();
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

// ---------- Barres ----------
function renderRail() {
  const alerts = (S.data?.alerts || []).filter(a => !a.ignored);
  const crit = alerts.filter(a => a.severity === 'critical').length;
  const counts = { docs: S.data?.docs.length, alerts: alerts.length, widgets: null, rules: null, probes: null };
  const rail = $('rail');
  rail.replaceChildren(
    h('div', { class: 'brand' }, h('strong', {}, t('app.title')), h('span', {}, t('app.tagline'))),
    ...VIEWS.map(v => h('button', { class: 'nav-item', 'aria-current': S.view === v ? 'page' : null, on: { click: () => go(v) } },
      icon(NAV_ICON[v], { size: 18 }), t(`nav.${v}`),
      v === 'rules' ? h('span', { class: 'tag-new' }, t('rules.new')) : (counts[v] != null ? h('span', { class: `count${v === 'alerts' && crit ? ' has-critical' : ''}` }, String(counts[v])) : null))),
    h('div', { class: 'rail-foot' }, 'Grist Factory'),
  );
}

const setupMissingNow = () => S.data?.setup?.missing.length > 0;

function renderTop() {
  const d = S.data;
  const collecting = d?.collecting || S.busy;
  const status = collecting
    ? t('top.collecting', { done: d?.progress?.done ?? 0, total: d?.progress?.total ?? 0 })
    : d?.collectedAt ? t('top.last', { date: fmtDate(d.collectedAt) }) : t('top.never');
  $('top').replaceChildren(
    h('div', { class: 'status' }, status,
      MODE === 'grist' && d?.loadedAt ? h('span', { class: 'muted live', title: t('top.liveHelp') }, ` · ${t('top.live', { time: new Date(d.loadedAt).toLocaleTimeString(I18n.language, { hour: '2-digit', minute: '2-digit' }) })}`) : null,
      d?.lastCollectInfo && d.lastCollectInfo.complete === false ? h('span', { class: 'chip chip-warn', title: t('top.partialHelp') }, t('top.partial')) : null,
      d?.demo ? h('span', { class: 'chip chip-info' }, t('top.demo')) : null),
    h('button', { class: 'btn btn-icon btn-quiet', 'aria-label': t('top.theme'), title: t('top.theme'), on: { click: () => Theme.set(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark') } }, icon('moon')),
    h('button', { class: 'btn btn-quiet', title: t('top.lang'), on: { click: () => { I18n.store(I18n.language === 'fr' ? 'en' : 'fr'); location.reload(); } } }, I18n.language === 'fr' ? 'EN' : 'FR'),
    h('button', { class: 'btn btn-primary', disabled: collecting || !d?.configured || setupMissingNow(), on: { click: collect } }, icon('refresh'), t('top.collect')),
  );
  const notice = $('notice');
  const setupMissing = d?.setup?.missing.length > 0;
  notice.hidden = !(d && (!d.configured || d.error || setupMissing));
  notice.classList.toggle('is-error', Boolean(d?.error));
  notice.textContent = d?.error || (setupMissing ? t('top.needSetup') : !d?.configured ? t(MODE === 'grist' ? 'top.notConfiguredGrist' : 'top.notConfigured') : '');
}

// ---------- Vue Documents ----------
function matchesFilter(f) {
  if (S.filter === 'critical') return docAlerts(f.docId).some(a => a.severity === 'critical');
  if (S.filter === 'public') return Boolean(publicRole(f));
  if (S.filter === 'full') return fullWidgets(f).length > 0;
  if (S.filter === 'inactive') return Boolean(isInactive(f));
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
  const stat = (value, label, sub, onClick, cls = '') => h('button', { class: `stat ${cls}`, on: { click: onClick } }, h('span', { class: 'value' }, String(value)), h('span', { class: 'label' }, label), h('span', { class: 'sub-line' }, sub));
  const filters = ['all', 'critical', 'public', 'full', 'inactive'];
  const rows = d.docs.filter(matchesFilter).filter(matchesQuery).sort((a, b) => {
    const ca = countBySeverity(docAlerts(a.docId)), cb = countBySeverity(docAlerts(b.docId));
    return cb.critical - ca.critical || cb.warn - ca.warn || docName(a).localeCompare(docName(b));
  });
  view.append(
    h('h1', {}, t('nav.docs')),
    h('p', { class: 'sub' }, t('app.tagline')),
    h('div', { class: 'stats' },
      stat(d.docs.length, t('stat.docs'), t('stat.docsSub', { probes: d.probeCount }), () => setFilter('all')),
      stat(crit, t('stat.critical'), t('stat.criticalSub', { n: alerts.length }), () => go('alerts'), crit ? 'is-critical' : ''),
      stat(pub, t('stat.public'), '', () => setFilter('public')),
      stat(full.length, t('stat.full'), t('stat.fullSub', { n: fullUntrusted }), () => setFilter('full')),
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
    h('thead', {}, h('tr', {}, ['name', 'people', 'public', 'widgets', 'alerts', 'activity', 'source'].map(c => h('th', { scope: 'col', class: c === 'source' ? 'col-source' : null }, t(`col.${c}`))))),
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
        h('td', { class: 'nowrap' }, activityText(f.lastActionAt || f.updatedAt)),
        h('td', { class: 'col-source' }, h('span', { class: 'muted' }, t(f.source === 'console' ? 'src.console' : f.source === 'probe' ? 'src.probe' : 'src.both'))),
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
  view.append(
    h('h1', {}, t('alerts.title')),
    h('p', { class: 'sub' }, t('alerts.sub')),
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
        return h('section', {}, h('h2', { class: 'group-title' }, sevChip(sev), h('span', { class: 'muted num' }, String(list.length))),
          h('div', { class: 'card' }, list.map(a => {
            const f = docs.get(a.docId);
            return h('div', { class: `alert-row${a.ignored ? ' is-ignored' : ''}` },
              h('span', { class: 'alert-sev' }, sevChip(a.severity, '')),
              h('span', { class: 'alert-title' }, t(`rule.${a.rule}.name`), ' · ', f ? docName(f) : a.docId),
              h('span', { class: 'row-actions' },
                h('button', { class: 'btn btn-sm', on: { click: () => openDrawer(a.docId) } }, t('alerts.open')), ' ',
                h('button', { class: 'btn btn-sm btn-quiet', on: { click: () => ignore(a) } }, a.ignored ? t('alerts.restore') : t('alerts.ignore'))),
              h('span', { class: 'alert-text' }, alertText(t, a), ' ', h('span', { class: 'alert-meta' }, t('alerts.since', { date: fmtDate(a.firstSeen) }))));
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
  view.append(
    h('h1', {}, t('widgets.title')),
    h('p', { class: 'sub' }, t('widgets.sub')),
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
  view.append(
    h('h1', {}, t('rules.title')),
    h('p', { class: 'sub' }, t('rules.sub')),
    h('section', { class: 'section' }, h('h2', {}, t('rules.catalog')),
      h('div', { class: 'card rule-grid' }, RULE_IDS.map(id => h('div', { class: 'rule-row' },
        h('span', { class: 'rule-name' }, t(`rule.${id}.name`)),
        h('select', { class: 'select', 'aria-label': `${t('rules.severity')} — ${t(`rule.${id}.name`)}`, on: { change: e => { p.rules[id].severity = e.target.value; } } },
          SEVERITIES.map(s => h('option', { value: s, selected: p.rules[id].severity === s }, t(`sev.${s}`)))),
        h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: p.rules[id].enabled, on: { change: e => { p.rules[id].enabled = e.target.checked; } } }), t('rules.enabled')),
        h('span', { class: 'rule-desc' }, t(`rule.${id}.desc`)))))),
    h('section', { class: 'section' }, h('h2', {}, t('rules.settings')),
      h('div', { class: 'card fields' },
        field('r-hosts', 'rules.trustedHosts', 'rules.trustedHostsHelp', h('textarea', { id: 'r-hosts', spellcheck: 'false', on: { input: e => { p.trustedWidgetHosts = toList(e.target.value); } } }, lines(p.trustedWidgetHosts))),
        field('r-domains', 'rules.internalDomains', 'rules.internalDomainsHelp', h('textarea', { id: 'r-domains', spellcheck: 'false', on: { input: e => { p.internalEmailDomains = toList(e.target.value); } } }, lines(p.internalEmailDomains))),
        field('r-dsi', 'rules.dsiAccount', 'rules.dsiAccountHelp', h('input', { id: 'r-dsi', type: 'text', spellcheck: 'false', value: p.dsiAccountEmail || '', on: { input: e => { p.dsiAccountEmail = e.target.value.trim(); } } })),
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
  if (d.policy.dsiAccountEmail) q.set('account', d.policy.dsiAccountEmail);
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

function gristSetupSections(d) {
  const st = d.settings || {};
  const out = [];
  if (d.setup?.missing.length) {
    out.push(h('section', { class: 'section' }, h('h2', {}, t('probes.prepare.title')),
      h('div', { class: 'card fields' }, h('p', { class: 'muted' }, t('probes.prepare.help')),
        h('div', {}, h('button', { class: 'btn btn-primary', on: { click: async () => { S.data = await backend.prepare(); render(); await autoForm(); } } }, icon('plus'), t('probes.prepare.do'))))));
    return out;
  }
  const apiUrl = h('input', { id: 's-api', type: 'text', spellcheck: 'false', autocomplete: 'off', value: st.gristUrl || '' });
  // La clé n'est gardée qu'en mémoire, le temps de la session : jamais dans le document ni dans le navigateur.
  const apiKey = h('input', { id: 's-key', type: 'password', spellcheck: 'false', autocomplete: 'off', value: S.sessionKey || '', on: { input: e => { S.sessionKey = e.target.value.trim(); } } });
  const form = h('input', { id: 's-form', type: 'text', spellcheck: 'false', autocomplete: 'off', value: st.formLink || '' });
  const msg = h('span', { class: 'muted', role: 'status' }, S.settingsNote || '');
  const test = async () => {
    msg.textContent = '…';
    const r = await backend.testConnection({ gristUrl: apiUrl.value, apiKey: apiKey.value.trim() });
    S.settingsNote = r.kind === 'ok' ? t('probes.set.test.ok', { who: r.who ? ` (${r.who})` : '' }) : t(`probes.set.test.${r.kind}`, { url: r.url || '', status: r.status || 0 });
    msg.textContent = S.settingsNote;
  };
  const save = async () => {
    const parsed = form.value.trim() ? parseFormLink(form.value) : null;
    if (form.value.trim() && !parsed) { S.settingsNote = t('probes.set.formBad'); msg.textContent = S.settingsNote; return; }
    S.sessionKey = apiKey.value.trim();
    S.data = await backend.saveSettings({ gristUrl: apiUrl.value.trim(), formLink: form.value.trim(), shareOrigin: parsed?.origin || '', shareKey: parsed?.key || '' });
    S.settingsNote = t('probes.set.saved'); render();
  };
  // Restes d'une version d'avant 0.8 : une clé enregistrée dans Reglages, un formulaire publié sur Fiches.
  const fix = (text, label, action) => h('div', { class: 'card fields' }, h('p', {}, sevChip('critical', text)),
    h('div', {}, h('button', { class: 'btn', on: { click: async () => { S.data = await action(); render(); } } }, icon('check', { size: 14 }), label)));
  if (d.storedKey) out.push(h('section', { class: 'section' }, fix(t('probes.legacy.key'), t('probes.legacy.keyDo'), () => backend.forgetStoredKey())));
  if (d.legacyForms?.length) out.push(h('section', { class: 'section' }, fix(t('probes.legacy.form'), t('probes.legacy.formDo'), () => backend.unpublishLegacyForms())));
  out.push(h('section', { class: 'section' }, h('h2', {}, t('probes.settings.title')),
    h('div', { class: 'card fields' },
      h('div', { class: 'field' }, h('strong', {}, t('probes.set.apiTitle')), h('p', { class: 'help' }, t('probes.set.apiHelp'))),
      h('div', { class: 'field' }, h('label', { for: 's-api' }, t('probes.set.apiUrl')), apiUrl),
      h('div', { class: 'field' }, h('label', { for: 's-key' }, t('probes.set.apiKey')), apiKey,
        backend.testConnection ? h('div', {}, h('button', { class: 'btn', on: { click: test } }, icon('refresh', { size: 14 }), t('probes.set.test'))) : null),
      h('div', { class: 'field' }, h('strong', {}, t('probes.set.formTitle')), h('p', { class: 'help' }, t('probes.set.formHelp')), h('p', { class: 'help' }, t('probes.set.formAutoHelp')),
        h('div', {}, h('button', { class: 'btn', on: { click: autoForm } }, icon('wand'), t('probes.set.formAuto')))),
      h('div', { class: 'field' }, h('label', { for: 's-form' }, t('probes.set.formLink')), form,
        st.shareOrigin ? h('p', { class: 'help' }, icon('check', { size: 12 }), ' ', t('probes.set.formOk', { origin: st.shareOrigin })) : null),
      h('div', { class: 'save-bar' }, h('button', { class: 'btn btn-primary', on: { click: save } }, icon('check'), t('probes.set.save')), msg))));
  out.push(h('section', { class: 'section' }, h('h2', {}, t('probes.set.collectorTitle')),
    h('div', { class: 'card fields' }, h('p', { class: 'help' }, t('probes.set.collectorHelp')),
      h('code', { class: 'cmd' }, 'DSI_DOC_KEY=… GRIST_SERVICE_KEY=… npm run collect -- --doc https://<hôte-grist>/o/<org>/doc/<identifiant-de-ce-document>'))));
  return out;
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
  const probeUrl = probeAddress(d);
  const copy = text => navigator.clipboard?.writeText(text);
  const table = items => h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, ['doc', 'state', 'detail', 'probe', 'account'].map(c => h('th', { scope: 'col' }, t(`track.col.${c}`))))),
    h('tbody', {}, items.map(({ f, tr }) => h('tr', { class: 'row', tabindex: 0, 'data-track': tr.state, on: { click: () => openDrawer(f.docId), keydown: e => { if (e.key === 'Enter') openDrawer(f.docId); } } },
      h('td', {}, h('div', { class: 'name' }, docName(f)), h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › '))),
      h('td', { class: 'nowrap' }, trackChip(tr)),
      h('td', { class: 'muted' }, trackDetail(f, tr)),
      h('td', { class: 'nowrap' }, tr.probeSeenAt ? fmtDate(tr.probeSeenAt) : '—'),
      h('td', { class: 'nowrap' }, tr.docSeenAt ? fmtDate(tr.docSeenAt) : h('span', { class: 'muted' }, t('track.noCollect')))))));
  const sections = TRACK_GROUPS.map(([group, states]) => {
    const items = tracked.filter(x => states.includes(x.tr.state)).sort((a, b) => states.indexOf(a.tr.state) - states.indexOf(b.tr.state) || docName(a.f).localeCompare(docName(b.f)));
    if (!items.length && group !== 'ok') return null;
    return h('section', { class: 'section', 'data-group': group }, h('h2', {}, `${t(`track.g.${group}`)} (${items.length})`),
      h('p', { class: 'muted note' }, t(`track.g.${group}.help`)),
      h('div', { class: 'card table-wrap' }, items.length ? table(items) : h('div', { class: 'empty' }, t('probes.noneSeen'))));
  });
  view.append(
    h('h1', {}, t('probes.title')),
    h('p', { class: 'sub' }, t('probes.sub')),
    // Le suivi d'abord (ce que la DSI regarde chaque jour), les réglages ensuite.
    ...(d.docs.length ? [h('p', { class: 'muted note' }, icon('info', { size: 14 }), ' ', t(MODE === 'grist' ? 'track.liveGrist' : 'track.liveHttp')),
      MODE === 'grist' && d.lastPublicCheck?.at ? h('p', { class: 'muted note' }, icon('globe', { size: 14 }), ' ', t('track.publicCheck', { date: fmtDate(d.lastPublicCheck.at), n: d.lastPublicCheck.checked })) : null,
      MODE === 'grist' ? h('p', { class: 'muted note' }, icon('eye', { size: 14 }), ' ', t(d.listening ? 'track.listening' : 'track.notListening')) : null,
      ...sections] : []),
    ...(MODE === 'grist' ? gristSetupSections(d) : []),
    h('section', { class: 'section' }, h('h2', {}, t('probes.steps')),
      h('div', { class: 'card' },
        h('ol', { class: 'steps' }, [1, 2, 3, 4].map(n => h('li', {}, t(`probes.step${n}`)))),
        h('div', { class: 'copy-row' }, h('span', { class: 'muted grow' }, t('probes.url')),
          h('button', { class: 'btn btn-sm btn-primary', disabled: !probeUrl, on: { click: () => copy(probeUrl) } }, icon('copy', { size: 14 }), t('probes.copy'))),
        // L'adresse est longue (elle porte la clé du formulaire et la politique) : on la cache derrière un détail.
        probeUrl ? h('details', { class: 'copy-details' }, h('summary', {}, t('probes.showUrl')), h('code', {}, probeUrl)) : null,
        h('p', { class: 'muted copy-row' }, icon('info', { size: 14 }), t(MODE === 'grist' ? (probeUrl ? 'probes.urlGrist' : 'probes.urlNeedForm') : 'probes.secretNote')))),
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
  const summary = [
    h('h3', { class: 'drawer-h' }, t('drawer.alertsTitle')),
    alerts.length === 0
      ? h('div', { class: 'callout callout-ok' }, icon('check', { size: 16 }), t('drawer.alertsNone'))
      : alerts.map(a => h('article', { class: `alert-card sev-${a.severity}` },
        h('header', {}, sevChip(a.severity, ''), h('strong', {}, t(`rule.${a.rule}.name`))),
        h('p', { class: 'alert-card-text' }, alertText(t, a)),
        t(`rule.${a.rule}.fix`) !== `rule.${a.rule}.fix` ? h('p', { class: 'alert-card-fix' }, h('b', {}, `${t('drawer.todo')} : `), t(`rule.${a.rule}.fix`)) : null)),
    h('h3', { class: 'drawer-h' }, t('drawer.about')),
    h('dl', { class: 'kv' },
      h('dt', {}, t('col.source')), h('dd', {}, t(f.source === 'console' ? 'src.console' : f.source === 'probe' ? 'src.probe' : 'src.both')),
      h('dt', {}, t('detail.collectedAt')), h('dd', {}, fmtDate(f.collectedAt)),
      h('dt', {}, t('col.activity')), h('dd', {}, `${activityText(f.updatedAt)} (${fmtDate(f.updatedAt)})`),
      f.lastAction || f.lastActionAt ? [h('dt', {}, t('detail.lastAction')), h('dd', {}, f.lastActionAt ? fmtDate(f.lastActionAt) : `n° ${f.lastAction.n}`)] : null,
      h('dt', {}, 'Probe'), h('dd', probeSeen ? {} : { class: 'muted' }, probeSeen ? fmtDate(probeSeen) : t('detail.noProbe')),
      f.errors?.length ? [h('dt', {}, t('detail.unreadable')), h('dd', {}, t('detail.errors', { parts: [...new Set(f.errors.map(e => e.part))].join(', ') }))] : null),
    // L'écoute en direct (console/listener.mjs) : qui a changé la structure, à la seconde. Les changements de données ne sont pas transmis au compte.
    f.events?.length ? [h('h3', { class: 'drawer-h' }, t('drawer.eventsTitle')), h('p', { class: 'muted note' }, t('drawer.eventsHelp')),
      ...f.events.slice(0, 12).map(e => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, t(`event.${e.type}`) === `event.${e.type}` ? e.type : t(`event.${e.type}`)), e.detail ? h('span', { class: 'irow-sub' }, e.detail) : null),
        e.by ? h('span', { class: 'irow-note' }, e.by) : null, h('span', { class: 'irow-note nowrap' }, fmtDate(e.at))))] : null,
  ].flat();

  // --- Accès
  const attributeUsers = (f.attributeUsers || []).filter(a => a.emails?.length);
  const ruleEmails = f.ruleEmails || [];
  const pubCheck = f.publicAccess?.checkedAt && f.publicAccess.state !== 'unknown' ? f.publicAccess : null;
  const access = [
    h('p', { class: 'muted note' }, t('drawer.accessHelp')),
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
    attributeUsers.length ? [h('h3', { class: 'drawer-h' }, t('drawer.attrTitle')), h('p', { class: 'muted note' }, t('drawer.attrHelp')),
      ...attributeUsers.map(a => [h('p', { class: 'irow-sub' }, t('drawer.attrFrom', { table: a.table, column: a.column, n: a.emails.length }), ' · ', t(a.via === 'account' ? 'drawer.attrViaAccount' : 'drawer.attrViaProbe', { date: fmtDate(a.readAt) })),
        ...a.emails.map(email => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, email)),
          isExternal({ email }) ? h('span', { class: 'chip chip-warn' }, t('detail.external')) : null,
          (f.access?.users || []).some(u => u.email === email) ? h('span', { class: 'irow-note' }, t('drawer.attrAlsoShared')) : null))]).flat()] : null,
    // Les adresses écrites en dur dans les formules des règles (lues par le compte grâce à la règle « voir les règles »).
    ruleEmails.length ? [h('h3', { class: 'drawer-h' }, t('drawer.ruleEmailsTitle')), h('p', { class: 'muted note' }, t('drawer.ruleEmailsHelp')),
      ...ruleEmails.map(email => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, email)),
        isExternal({ email }) ? h('span', { class: 'chip chip-warn' }, t('detail.external')) : null,
        (f.access?.users || []).some(u => u.email === email) ? h('span', { class: 'irow-note' }, t('drawer.attrAlsoShared')) : null))] : null,
  ].flat();

  // --- Widgets
  const widgets = [
    h('p', { class: 'muted note' }, t('drawer.widgetsHelp')),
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
    h('p', { class: 'muted note' }, t('drawer.rulesHelp')),
    h('h3', { class: 'drawer-h' }, t('detail.acl')),
    !f.acl ? unread() : aclRules.length === 0 ? h('div', { class: 'callout' }, t('detail.noAcl')) : h('div', { class: 'acl' }, groupRules(aclRules).map(aclBlock)),
    h('h3', { class: 'drawer-h' }, t('detail.shares')),
    !f.shares ? unread() : shares.length === 0 ? h('div', { class: 'callout' }, t('detail.noShares'))
      : shares.map(sh => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', {}, sh.label || '—')), h('span', { class: `chip ${sh.published ? 'chip-warn' : 'chip-muted'}` }, t(sh.published ? 'detail.published' : 'detail.notPublished')))),
    h('h3', { class: 'drawer-h' }, t('drawer.webhooks')),
    !f.webhooks ? unread() : webhooks.length === 0 ? h('div', { class: 'callout' }, t('drawer.noWebhooks'))
      : webhooks.map(w => h('div', { class: 'irow' }, h('span', { class: 'irow-main' }, h('strong', { class: 'mono url' }, w.url || '—'), w.table ? h('span', { class: 'irow-sub' }, w.table) : null), w.enabled ? null : h('span', { class: 'chip chip-muted' }, t('drawer.webhookOff')))),
  ];

  // --- Structure
  const structure = [
    h('p', { class: 'muted note' }, t('drawer.structureHelp')),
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
        h('div', { class: 'status-line' }, worst ? sevChip(worst, t('drawer.status.alerts', { n: alerts.length })) : h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('drawer.status.ok')), ' ', trackChip(trackOf(f)))),
      safeLink(f.url) ? h('a', { class: 'btn btn-sm', href: safeLink(f.url), target: '_blank', rel: 'noopener noreferrer' }, icon('external', { size: 13 }), t('detail.open')) : null,
      h('button', { class: 'btn btn-icon btn-sm btn-quiet', 'aria-label': t('detail.close'), on: { click: closeDrawer } }, icon('close'))),
    h('div', { class: 'tiles' },
      tile('access', t('drawer.tile.people'), f.access ? String(users.length) : '—', f.access ? t('drawer.owners', { n: owners }) : t('drawer.unread'), f.access && owners < 2 ? 'warn' : ''),
      tile('access', t('drawer.tile.public'), pub ? t('drawer.open') : f.access || f.publicAccess?.state === 'private' ? t('drawer.no') : '—', pub ? t(`role.${pub}`) : f.publicAccess?.state === 'private' ? t('drawer.checkedNoKey') : f.access ? '' : t('drawer.unread'), pub ? 'danger' : ''),
      tile('widgets', t('drawer.tile.widgets'), custom ? String(custom.length) : '—', custom ? (fullCount ? t('drawer.fullAccess', { n: fullCount }) : t('drawer.noFullAccess')) : t('drawer.unread'), fullCount || untrustedCount ? 'warn' : ''),
      tile('summary', t('drawer.tile.activity'), activityText(f.updatedAt), fmtDate(f.updatedAt))),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, b]) => h('button', {
      class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(tab === id), on: { click: () => { S.drawerTab = id; renderDrawer(); } },
    }, t(`drawer.tab.${id}`), b))),
    h('div', { class: 'drawer-body', role: 'tabpanel' }, bodies[tab]),
  );
}

// ---------- Rendu ----------
function setFilter(k) { S.filter = k; go('docs'); }
function go(v) { S.view = v; S.savedNote = false; if (v !== 'rules') S.draft = null; render(); $('view').scrollTop = 0; }

function renderView(keepFocus) {
  const view = $('view');
  const active = keepFocus && document.activeElement?.classList.contains('search');
  const start = active ? document.activeElement.selectionStart : null;
  view.replaceChildren();
  ({ docs: renderDocs, alerts: renderAlerts, widgets: renderWidgets, rules: renderRules, probes: renderProbes })[S.view](view);
  if (active) { const s = view.querySelector('.search'); s.focus(); s.setSelectionRange(start, start); }
}

function render() {
  if (!S.data) return;
  renderRail(); renderTop(); renderView(); renderDrawer();
}

document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.openDoc) closeDrawer(); });
await refresh();
if (S.data?.setup?.missing.length) S.view = 'probes';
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
