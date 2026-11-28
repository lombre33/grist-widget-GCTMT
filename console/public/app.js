// Console Ground Control : interface (POC V0.5). Aucune dépendance ; le DOM se construit avec h() du kit, jamais avec du HTML en texte.
import { h } from '../../kit/js/dom.js';
import { I18n } from '../../kit/js/i18n.js';
import { Theme } from '../../kit/js/theme.js';
import { icon } from '../../shared/icons.js';
import { RULE_STRINGS, alertText } from '../../shared/rules-i18n.js';
import { STRINGS } from './strings.js';
import { RULE_IDS, SEVERITIES, hostMatches, countBySeverity } from '../../shared/rules.js';
import { encodePolicy } from '../../shared/policy-url.js';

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
    S.data = await backend.collect(d => { S.data = d; render(); }) || S.data;
  } catch (e) {
    S.data = { ...S.data, error: e.message === 'config' ? t('top.needConfig') : e.network ? t('probes.set.test.network', { url: e.url }) : e.message };
  }
  S.busy = false; render();
}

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
const docName = f => f.name || f.docId;
const publicRole = f => f.access?.publicRole || null;
const fullWidgets = f => (f.widgets || []).filter(w => w.access === 'full');
const isInactive = f => f.updatedAt && daysSince(f.updatedAt) > S.data.policy.maxInactiveDays;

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
    h('div', { class: 'status' }, status, d?.demo ? h('span', { class: 'chip chip-info' }, t('top.demo')) : null),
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
  const hay = [f.name, f.docId, f.workspace, f.org, ...(f.access?.users || []).flatMap(u => [u.email, u.name]), ...(f.widgets || []).flatMap(w => [w.title, w.url])].filter(Boolean).join(' ').toLowerCase();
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
    h('thead', {}, h('tr', {}, ['name', 'people', 'public', 'widgets', 'alerts', 'activity', 'source'].map(c => h('th', { scope: 'col' }, t(`col.${c}`))))),
    h('tbody', {}, rows.map(f => {
      const al = countBySeverity(docAlerts(f.docId));
      const users = f.access?.users || [];
      const owners = users.filter(u => u.role === 'owners').length;
      const pr = publicRole(f);
      const full = fullWidgets(f).length;
      return h('tr', { class: 'row', tabindex: 0, on: { click: () => openDrawer(f.docId), keydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(f.docId); } } } },
        h('td', {}, h('div', { class: 'name' }, docName(f)), h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › '))),
        h('td', {}, f.access ? [h('div', {}, t('docs.people', { n: users.length })), h('div', { class: 'where' }, t('docs.owners', { n: owners }))] : h('span', { class: 'chip chip-muted' }, t('detail.unreadable'))),
        h('td', {}, pr ? h('span', { class: `chip ${pr === 'editors' || pr === 'owners' ? 'chip-critical' : 'chip-warn'}` }, icon('globe', { size: 12 }), t('public.open', { role: t(`role.${pr}`) })) : h('span', { class: 'muted' }, t('public.none'))),
        h('td', {}, f.widgets ? [h('span', { class: 'num' }, String(f.widgets.length)), full ? h('span', { class: 'chip chip-warn' }, icon('lock', { size: 12 }), `${full} ${t('access.full').toLowerCase()}`) : null].flat() : h('span', { class: 'chip chip-muted' }, t('detail.unreadable'))),
        h('td', {}, al.critical + al.warn + al.info === 0
          ? h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('docs.noAlert'))
          : h('div', { class: 'chips' }, SEVERITIES.filter(s => al[s]).map(s => sevChip(s, `${al[s]} ${t(`sev.${s}`).toLowerCase()}`)))),
        h('td', {}, activityText(f.lastActionAt || f.updatedAt)),
        h('td', {}, h('span', { class: 'muted' }, t(f.source === 'console' ? 'src.console' : f.source === 'probe' ? 'src.probe' : 'src.both'))),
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
    const key = w.url || `plugin:${w.widgetId || w.title}`;
    const e = byUrl.get(key) || { url: w.url, host: w.host, title: w.title || w.widgetName, access: 'none', docs: new Map() };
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
  const q = new URLSearchParams({ grist: st.shareOrigin, share: st.shareKey, policy: encodePolicy(d.policy) });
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
  const apiKey = h('input', { id: 's-key', type: 'password', spellcheck: 'false', autocomplete: 'off', value: st.apiKey || '' });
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
    S.data = await backend.saveSettings({ gristUrl: apiUrl.value.trim(), apiKey: apiKey.value.trim(), formLink: form.value.trim(), shareOrigin: parsed?.origin || '', shareKey: parsed?.key || '' });
    S.settingsNote = t('probes.set.saved'); render();
  };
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
  return out;
}

function renderProbes(view) {
  const d = S.data;
  const withProbe = d.docs.filter(f => f.source !== 'console');
  const without = d.docs.filter(f => f.source === 'console');
  const probeUrl = probeAddress(d);
  const copy = text => navigator.clipboard?.writeText(text);
  const list = (docs, withDate) => docs.length === 0 ? h('div', { class: 'empty' }, withDate ? t('probes.noneSeen') : icon('check', { size: 28 }))
    : h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t('probes.docCol')), withDate ? h('th', { scope: 'col' }, t('probes.lastSeen')) : null)),
      h('tbody', {}, docs.map(f => h('tr', { class: 'row', tabindex: 0, on: { click: () => openDrawer(f.docId), keydown: e => { if (e.key === 'Enter') openDrawer(f.docId); } } },
        h('td', {}, h('div', { class: 'name' }, docName(f)), h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › '))),
        withDate ? h('td', {}, fmtDate(f.probe?.collectedAt || f.collectedAt)) : null))));
  view.append(
    h('h1', {}, t('probes.title')),
    h('p', { class: 'sub' }, t('probes.sub')),
    ...(MODE === 'grist' ? gristSetupSections(d) : []),
    h('section', { class: 'section' }, h('h2', {}, t('probes.steps')),
      h('div', { class: 'card' },
        h('ol', { class: 'steps' }, [1, 2, 3, 4].map(n => h('li', {}, t(`probes.step${n}`)))),
        h('div', { class: 'copy-row' }, h('span', { class: 'muted' }, t('probes.url')), h('code', {}, probeUrl || '—'), h('button', { class: 'btn btn-sm', 'aria-label': t('probes.url'), on: { click: () => copy(probeUrl) } }, icon('copy', { size: 14 }))),
        h('p', { class: 'muted copy-row' }, icon('info', { size: 14 }), t(MODE === 'grist' ? (probeUrl ? 'probes.urlGrist' : 'probes.urlNeedForm') : 'probes.secretNote')))),
    h('section', { class: 'section' }, h('h2', {}, `${t('probes.installed')} (${withProbe.length})`), h('div', { class: 'card table-wrap' }, list(withProbe, true))),
    h('section', { class: 'section' }, h('h2', {}, `${t('probes.missing')} (${without.length})`), h('div', { class: 'card table-wrap' }, list(without, false))),
  );
}

// ---------- Tiroir d'un document ----------
function openDrawer(docId) { S.openDoc = docId; renderDrawer(); }
function closeDrawer() { S.openDoc = null; renderDrawer(); }

function section(iconName, titleKey, ...children) {
  return h('section', { class: 'drawer-section' }, h('h3', {}, icon(iconName, { size: 15 }), t(titleKey)), ...children);
}

function renderDrawer() {
  const el = $('drawer');
  const f = S.data?.docs.find(x => x.docId === S.openDoc);
  el.hidden = !f;
  if (!f) { el.replaceChildren(); return; }
  const alerts = docAlerts(f.docId);
  const unread = h('span', { class: 'chip chip-muted' }, t('detail.unreadable'));
  const trusted = w => hostMatches(w.host, S.data.policy.trustedWidgetHosts);
  const dsi = (S.data.policy.dsiAccountEmail || '').toLowerCase();
  const internal = S.data.policy.internalEmailDomains || [];
  el.replaceChildren(
    h('div', { class: 'drawer-head' },
      h('div', { class: 'grow' }, h('h2', { id: 'drawer-title' }, docName(f)), h('div', { class: 'where' }, [f.org, f.workspace].filter(Boolean).join(' › '))),
      f.url ? h('a', { class: 'btn btn-sm', href: f.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', { size: 13 }), t('detail.open')) : null,
      h('button', { class: 'btn btn-icon btn-sm btn-quiet', 'aria-label': t('detail.close'), on: { click: closeDrawer } }, icon('close'))),
    h('div', { class: 'drawer-body' },
      section('alert', 'detail.alerts', alerts.length === 0
        ? h('span', { class: 'chip chip-ok' }, icon('check', { size: 12 }), t('docs.noAlert'))
        : h('div', { class: 'alerts-box' }, alerts.map(a => h('div', { class: 'alert-row' }, h('span', { class: 'alert-sev' }, sevChip(a.severity, '')), h('span', { class: 'alert-title' }, t(`rule.${a.rule}.name`)), h('span', {}), h('span', { class: 'alert-text' }, alertText(t, a)))))),
      section('users', 'detail.access', !f.access ? h('p', { class: 'muted' }, t('detail.noAccess')) : [
        publicRole(f) ? h('div', { class: 'item' }, h('span', { class: 'grow' }, h('span', { class: 'title' }, t('public.open', { role: t(`role.${publicRole(f)}`) }))), h('span', { class: 'chip chip-warn' }, icon('globe', { size: 12 }), t('col.public'))) : null,
        ...f.access.users.map(u => h('div', { class: 'item' },
          h('span', { class: 'grow' }, h('span', { class: 'title' }, u.name || u.email), u.name ? h('span', { class: 'muted' }, ` · ${u.email}`) : null),
          u.email !== dsi && internal.length && !internal.some(dm => u.email.endsWith(dm.startsWith('.') ? dm : `@${dm}`)) ? h('span', { class: 'chip chip-warn' }, t('detail.external')) : null,
          h('span', { class: 'chip' }, t(`role.${u.role}`)),
          u.source !== 'unknown' ? h('span', { class: 'muted' }, t(u.source === 'direct' ? 'detail.direct' : 'detail.inherited')) : null)),
      ]),
      section('widget', 'detail.widgets', !f.widgets ? unread : f.widgets.length === 0 ? h('p', { class: 'muted' }, t('detail.noWidget'))
        : f.widgets.map(w => h('div', { class: 'item' },
          h('span', { class: 'grow' }, h('span', { class: 'title' }, w.title || w.widgetName || '—'), w.page ? h('span', { class: 'muted' }, ` · ${w.page}`) : null, w.url ? h('div', { class: 'mono muted' }, w.url) : null),
          h('span', { class: `chip ${w.access === 'full' ? 'chip-warn' : 'chip-muted'}` }, t(`access.${w.access}`)),
          h('span', { class: `chip ${trusted(w) ? 'chip-ok' : 'chip-warn'}` }, t(trusted(w) ? 'detail.trusted' : 'detail.untrusted'))))),
      section('rules', 'detail.acl', !f.acl ? unread : f.acl.rules.length === 0 ? h('p', { class: 'muted' }, t('detail.noAcl'))
        : [h('p', { class: 'muted' }, t('detail.aclRules', { n: f.acl.rules.length })), ...f.acl.rules.map(r => h('div', { class: 'item' },
          h('span', { class: 'grow' }, h('span', { class: 'title' }, `${r.table}${r.columns && r.columns !== '*' ? ` · ${r.columns}` : ''}`), h('div', { class: 'mono muted' }, r.formula || '—')),
          h('span', { class: 'chip' }, r.permissions || '—')))]),
      section('link', 'detail.shares', !f.shares ? unread : f.shares.length === 0 ? h('p', { class: 'muted' }, t('detail.noShares'))
        : f.shares.map(s => h('div', { class: 'item' }, h('span', { class: 'grow title' }, s.label || '—'), h('span', { class: `chip ${s.published ? 'chip-warn' : 'chip-muted'}` }, t(s.published ? 'detail.published' : 'detail.notPublished'))))),
      section('list', 'detail.structure', f.tables ? [
        h('p', { class: 'muted' }, `${t('detail.tables', { n: f.tables.length })}${f.pages ? ` · ${t('detail.pages', { n: f.pages.length })}` : ''}`),
        h('div', { class: 'chips' }, f.tables.map(tb => h('span', { class: 'chip' }, tb.id, tb.columns != null ? h('span', { class: 'muted' }, ` ${t('detail.columns', { n: tb.columns })}`) : null))),
      ] : unread),
      section('clock', 'detail.collect', h('dl', { class: 'kv' },
        h('dt', {}, t('col.source')), h('dd', {}, t(f.source === 'console' ? 'src.console' : f.source === 'probe' ? 'src.probe' : 'src.both')),
        h('dt', {}, t('detail.collectedAt')), h('dd', {}, fmtDate(f.collectedAt)),
        h('dt', {}, t('col.activity')), h('dd', {}, `${activityText(f.updatedAt)} (${fmtDate(f.updatedAt)})`),
        f.lastAction || f.lastActionAt ? [h('dt', {}, t('detail.lastAction')), h('dd', {}, f.lastActionAt ? fmtDate(f.lastActionAt) : `n° ${f.lastAction.n}`)] : null,
        f.probe ? [h('dt', {}, t('detail.probeSeen')), h('dd', {}, fmtDate(f.probe.collectedAt))] : [h('dt', {}, 'Probe'), h('dd', { class: 'muted' }, t('detail.noProbe'))],
        f.errors?.length ? [h('dt', {}, t('detail.unreadable')), h('dd', {}, t('detail.errors', { parts: [...new Set(f.errors.map(e => e.part))].join(', ') }))] : null,
      )),
    ),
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
