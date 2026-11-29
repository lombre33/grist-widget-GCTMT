// Major Tom : la probe de Ground Control. Un widget Grist en accès complet, posé par un propriétaire du document.
// Il lit la structure du document (jamais les tables de données), aide à installer le compte d'inventaire de la DSI, envoie la fiche à la console et montre à la personne les alertes de sécurité de son document.
import { h } from '../kit/js/dom.js';
import { I18n } from '../kit/js/i18n.js';
import { Theme } from '../kit/js/theme.js';
import { icon } from '../shared/icons.js';
import { sectionHead } from '../shared/ui.js';
import { RULE_STRINGS, alertText } from '../shared/rules-i18n.js';
import { evaluate, mergePolicy, countBySeverity, SEVERITIES } from '../shared/rules.js';
import { decodePolicy, policyHash } from '../shared/policy-url.js';
import { STRINGS } from './strings.js';
import { collect, parseAccessImport, dateLastAction } from './collect.js';
import { createPersist, expectedAfterWrite, ficheHash, depotFields } from './persist.js';
import { blindRulesStatus, planBlindRules, planEmailRulesRemoval, validAccountEmail } from './acl.js';

Theme.init({ storageKey: 'gc_theme' });
I18n.add(STRINGS);
I18n.add(RULE_STRINGS);
I18n.init({ storageKey: 'gc_lang' });
const t = (k, v) => I18n.t(k, v);

const SEV_ICON = { critical: 'alert', warn: 'alert', info: 'info' };
const CFG_KEY = 'gc_probe_cfg';
const POLL_MS = 3 * 60 * 1000;

const S = {
  cfg: null, tab: null, busy: true, error: null, policy: null, alerts: [], alertsFrom: 'local',
  fiche: null, owner: false, raw: null, send: null, copied: false, silentNext: false,
};

// ---------- Configuration : l'adresse de la console et la clé de la probe ----------
// Deux façons de relier la probe à la DSI, selon l'adresse du widget :
//  - `grist` + `share` (+ `policy`) : la console est un document Grist, la probe dépose sa fiche dans un formulaire publié ;
//  - `console` + `key` : la console est un serveur Ground Control.
const isSecure = url => /^https:\/\//.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url);

function readCfg() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch { /* stockage indisponible */ }
  const q = new URLSearchParams(location.search.length > 1 ? location.search : (stored.query || ''));
  const url = (q.get('console') || '').trim().replace(/\/+$/, '');
  const key = (q.get('key') || '').trim();
  const grist = (q.get('grist') || '').trim().replace(/\/+$/, '');
  const share = (q.get('share') || '').trim();
  const account = (q.get('account') || '').trim();
  const mode = url && key && isSecure(url) ? 'console' : grist && share && isSecure(grist) ? 'grist' : null;
  return { mode, url, key, grist, share, table: q.get('table') || 'Fiches', account, policy: decodePolicy(q.get('policy')) };
}
// La personne colle l'adresse complète donnée par la DSI : on en garde les paramètres.
function saveCfg(address) {
  try { localStorage.setItem(CFG_KEY, JSON.stringify({ query: new URL(address.trim()).search })); return true; } catch { return false; }
}

async function consoleCall(path, options = {}) {
  const res = await fetch(`${S.cfg.url}${path}`, { ...options, headers: { 'Content-Type': 'application/json', 'X-Probe-Secret': S.cfg.key } });
  if (!res.ok) throw new Error(res.status === 401 ? 'clé refusée' : `HTTP ${res.status}`);
  return res.json();
}

// ---------- Collecte et envoi ----------
const accountEmail = () => (S.cfg?.account || S.policy?.dsiAccountEmail || '').trim().toLowerCase();
// Le compte d'inventaire est facultatif (plan Z, hors Grist) : la probe ne demande règles et invitation que si la DSI lui a donné une adresse.
const accountUsed = () => validAccountEmail(accountEmail());

const persist = createPersist({ grist: window.grist });

async function run() {
  S.busy = true; S.error = null; render();
  try {
    if (!window.grist?.docApi) throw new Error(t('p.error.api'));
    S.persisted ??= await persist.read();
    const { fiche, owner, snapshotAt, raw, base, accessError } = await collect({ grist: window.grist, imported: S.sessionAccess || S.persisted?.access || null, trySession: S.trySession !== false, readAttributes: !S.persisted?.noAttributes, accountEmail: accountEmail() || null });
    // Un seul essai par chargement : un refus (autre site, cookie non envoyé) s'afficherait en erreur dans la console du navigateur à chaque actualisation.
    if (fiche.access?.via === 'session') S.sessionAccess = fiche.access;
    S.trySession = false; S.accessError = fiche.access?.via === 'session' ? null : accessError; S.base = base;
    // Grist ne donne pas le nom du document à un widget (getDocName rend l'identifiant) : la personne peut le saisir, il accompagne la fiche.
    if (S.persisted?.name) fiche.name = S.persisted.name;
    S.fiche = fiche; S.owner = owner; S.raw = raw;

    // La date de dernière action : le numéro vu la dernière fois, et l'heure de son apparition.
    S.persisted ??= await persist.read();
    S.dirty = false;
    const previous = S.persisted.last;
    // Première observation : la date de la dernière sauvegarde du document si l'API la donne, sinon maintenant.
    let last = dateLastAction(previous, fiche.lastAction, previous ? new Date().toISOString() : (snapshotAt || new Date().toISOString()));
    if (S.silentNext && previous && fiche.lastAction) last = { ...previous, n: fiche.lastAction.n, h: fiche.lastAction.h };
    S.silentNext = false;
    if (last) {
      fiche.lastActionAt = last.at; fiche.lastActionFirst = Boolean(last.first);
      if (!previous || previous.n !== last.n) { S.persisted.last = { ...last, n: expectedAfterWrite(last.n) }; S.dirty = true; }
    }

    S.alerts = []; S.alertsFrom = 'local';
    if (S.cfg.mode === 'grist') S.policy = S.cfg.policy;
    if (S.cfg.mode === 'console') {
      try {
        const info = await consoleCall(`/api/probe/policy?docId=${encodeURIComponent(fiche.docId || '')}`);
        S.policy = mergePolicy(info.policy);
      } catch { S.policy = null; }
    }
    const policy = mergePolicy(S.policy || {});
    // La liste des personnes ne se lit pas depuis un widget : la note « p.noPeople » le dit, ce n'est pas une alerte de collecte partielle.
    // L'empreinte de la politique reçue dans l'adresse : la console voit ainsi les probes dont l'adresse date d'avant un changement des règles.
    if (S.cfg.mode === 'grist' && S.cfg.policy) fiche.policyHash = policyHash(S.cfg.policy);
    // `source: 'probe'` : le suivi (probe retirée, silencieuse…) est l'affaire de la console, pas de la probe elle-même.
    S.alerts = evaluate({ ...fiche, source: 'probe', missing: (fiche.missing || []).filter(k => k !== 'access') }, policy);
    // Rien ne part sans un premier geste : la fiche n'est envoyée d'elle-même qu'après un premier « Envoyer maintenant » (ou un envoi déjà fait).
    if (sendAllowed() && (S.cfg.mode === 'console' ? S.policy : S.cfg.mode === 'grist')) await send();
  } catch (e) {
    S.error = e.message || String(e);
  }
  if (S.dirty) { await persist.write(S.persisted); S.dirty = false; }
  S.busy = false;
  if (!S.tab) S.tab = statusOf() === 'active' || (!S.owner && S.fiche) ? 'alerts' : 'setup';
  render();
}

const DAY_MS = 24 * 3600 * 1000;

const sendAllowed = () => Boolean(S.persisted?.sendConsent || S.persisted?.sent);
// L'hôte qui reçoit la fiche, dit à la personne avant le premier envoi.
const sendHost = () => { try { return new URL(S.cfg.mode === 'grist' ? S.cfg.grist : S.cfg.url).host; } catch { return ''; } };

// Dans le Grist de la DSI, chaque dépôt ajoute une ligne : on ne dépose que si la fiche a changé, ou une fois par jour.
async function sendToGrist(force) {
  const fiche = S.fiche;
  const hash = ficheHash(fiche);
  const stored = S.persisted?.sent;
  if (!force && stored && stored.hash === hash && Date.now() - Date.parse(stored.at) < DAY_MS) { S.send = { at: stored.at, ok: true }; return; }
  const at = new Date().toISOString();
  const res = await fetch(`${S.cfg.grist}/api/s/${encodeURIComponent(S.cfg.share)}/tables/${encodeURIComponent(S.cfg.table)}/records`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ records: [{ fields: depotFields(S.cfg.table, fiche, at) }] }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  S.persisted ??= {};
  S.persisted.sent = { hash, at }; S.dirty = true;
  S.send = { at, ok: true };
}

async function send(force = false) {
  try {
    if (S.cfg.mode === 'grist') { await sendToGrist(force); return; }
    const answer = await consoleCall('/api/probe', { method: 'POST', body: JSON.stringify(S.fiche) });
    S.send = { at: new Date().toISOString(), ok: true };
    if (Array.isArray(answer.alerts)) { S.alerts = answer.alerts; S.alertsFrom = 'console'; }
  } catch (e) {
    S.send = { at: new Date().toISOString(), ok: false, reason: e.message };
  }
}

async function sendNow() {
  S.busy = true; render();
  if (!S.persisted?.sendConsent) { S.persisted ??= {}; S.persisted.sendConsent = new Date().toISOString(); S.dirty = true; }
  await send(true);
  if (S.dirty) { await persist.write(S.persisted); S.dirty = false; S.silentNext = true; }
  S.busy = false; render();
}

// ---------- Installation : les deux règles du compte d'inventaire ----------
async function importAccess(text) {
  S.importError = null;
  try {
    const access = parseAccessImport(text);
    S.persisted ??= {}; S.persisted.access = access; S.dirty = true;
    await persist.write(S.persisted); S.dirty = false; S.silentNext = true;
  } catch (e) { S.importError = t(`p.people.err.${e.message}`) === `p.people.err.${e.message}` ? e.message : t(`p.people.err.${e.message}`); render(); return; }
  await run();
}

// Décocher retire aussi l'exception qui laissait le compte relire la colonne d'adresses (propriétaire seulement).
async function toggleAttributes(on) {
  S.persisted ??= {}; S.persisted.noAttributes = !on; S.dirty = true;
  await persist.write(S.persisted); S.dirty = false; S.silentNext = true;
  if (!on && S.owner && validAccountEmail(accountEmail())) {
    try {
      const actions = planEmailRulesRemoval(S.raw?.resources || [], S.raw?.rules || [], accountEmail());
      if (actions.length) await window.grist.docApi.applyUserActions(actions);
    } catch (e) { S.error = t('p.error.install', { reason: e.message || String(e) }); }
  }
  await run();
}

// Les colonnes d'adresses que le compte pourra relire seul à chaque collecte : celles de la table d'appairage où la probe a trouvé des adresses, si la lecture est permise ici.
function emailColumns() {
  if (S.persisted?.noAttributes) return [];
  return (S.fiche?.attributeUsers || []).filter(a => a.emails?.length).map(a => ({ tableId: a.table, colId: a.column }));
}

async function retrySession() { S.trySession = true; S.sessionAccess = null; await run(); }

async function saveName(value) {
  S.persisted ??= {}; S.persisted.name = value.trim().slice(0, 120); S.dirty = true;
  await persist.write(S.persisted); S.dirty = false; S.silentNext = true;
  await run();
}

async function declareInvited() {
  S.persisted ??= {}; S.persisted.invited = new Date().toISOString(); S.dirty = true;
  await persist.write(S.persisted); S.dirty = false; S.silentNext = true;
  await run();
}

async function installRules() {
  const email = accountEmail();
  S.busy = true; S.error = null; render();
  try {
    const { actions } = planBlindRules(S.raw?.resources || [], S.raw?.rules || [], email, { emailColumns: emailColumns() });
    if (actions.length) await window.grist.docApi.applyUserActions(actions);
    S.silentNext = true; // nos propres actions ne comptent pas comme une activité du document
  } catch (e) {
    S.error = t('p.error.install', { reason: e.message || String(e) });
    S.busy = false; render(); return;
  }
  await run();
}

// L'exception « colonne d'adresses » pour le compte : en place, ou à poser (bouton, propriétaire seulement, une fois les deux règles posées).
function attrAccountState() {
  const email = accountEmail();
  const wanted = emailColumns();
  if (!wanted.length || !validAccountEmail(email) || !S.raw?.rules) return null;
  const status = blindRulesStatus(S.raw.resources || [], S.raw.rules, email);
  const missing = wanted.filter(c => !status.emailColumns.some(x => x.tableId === c.tableId && x.colId === c.colId));
  if (!missing.length) return h('p', { class: 'help' }, icon('check', { size: 14 }), ' ', t('p.attr.account.done'));
  if (!S.owner || !status.complete) return h('p', { class: 'help' }, t('p.attr.account.later'));
  return h('div', { class: 'p-actions' }, h('p', { class: 'help' }, t('p.attr.account.help')),
    h('button', { class: 'btn btn-sm', disabled: S.busy, on: { click: installRules } }, icon('wand', { size: 14 }), t('p.attr.account.do')));
}

function installState() {
  const email = accountEmail();
  const rules = S.raw?.resources && S.raw?.rules ? blindRulesStatus(S.raw.resources, S.raw.rules, email) : null;
  // La liste des personnes n'est pas lisible par la probe : l'invitation est déclarée par la personne, la console la confirme à sa collecte.
  const invited = S.persisted?.invited ? { role: 'viewers', declared: true } : (S.fiche?.access?.users?.find(u => u.email === email) || null);
  return { email, rules, invited };
}

function statusOf() {
  if (!S.cfg?.mode) return 'noConsole';
  if (!S.owner) return 'partial';
  if (!accountUsed()) return S.send?.ok ? 'active' : 'todo';
  const { rules, invited } = installState();
  return rules?.complete && invited?.role === 'viewers' && S.send?.ok ? 'active' : 'todo';
}

// ---------- Interface ----------
const fmtDate = iso => (iso ? new Date(iso).toLocaleString(I18n.language, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

function chip(kind, iconName, text) { return h('span', { class: `chip chip-${kind}` }, icon(iconName, { size: 12 }), text); }

function note(kind, text) { return h('p', { class: `p-note${kind ? ` is-${kind}` : ''}`, role: kind === 'error' ? 'alert' : null }, icon(kind === 'info' ? 'info' : 'alert', { size: 16 }), h('span', {}, text)); }

function renderHead() {
  const st = statusOf();
  const map = { active: ['ok', 'check', 'p.status.active'], todo: ['warn', 'alert', 'p.status.todo'], partial: ['warn', 'alert', 'p.status.partial'], noConsole: ['warn', 'alert', 'p.status.noConsole'] };
  const [kind, ic, key] = map[st];
  return h('header', { class: 'p-head' },
    h('h1', {}, S.fiche?.name || t('p.title')),
    S.fiche ? chip(kind, ic, t(key)) : null,
    h('button', { class: 'btn btn-icon btn-sm btn-quiet', title: t('p.theme'), 'aria-label': t('p.theme'), on: { click: () => { Theme.set(Theme.isDark() ? 'light' : 'dark'); } } }, icon('moon', { size: 16 })),
  );
}

function renderTabs() {
  const tabs = ['alerts', 'setup', 'about'];
  const crit = S.alerts.filter(a => a.severity === 'critical').length;
  return h('div', { class: 'p-tabs', role: 'tablist' }, tabs.map(k => h('button', { class: 'p-tab', role: 'tab', 'aria-selected': S.tab === k, on: { click: () => { S.tab = k; render(); } } },
    t(`p.tab.${k}`), k === 'alerts' && S.alerts.length ? h('span', { class: `count-pill${crit ? ' is-critical' : ' is-warn'}` }, h('span', { class: 'sr-only' }, ' ('), String(S.alerts.length), h('span', { class: 'sr-only' }, ')')) : '', k === 'alerts' && crit ? h('span', { class: 'sr-only' }, ` — ${crit} ${t('sev.critical')}`) : null)));
}

function renderAlerts() {
  const out = [];
  if (!S.owner && S.fiche) out.push(note('info', t('p.notOwner')));
  if (S.owner && S.fiche && !S.fiche.access) out.push(note('info', t('p.noPeople')));
  if (S.alertsFrom === 'local' && !S.policy && S.fiche) out.push(note('info', t('p.alerts.local')));
  if (!S.alerts.length) {
    out.push(h('div', { class: 'card empty' }, icon('check', { size: 28 }), t('p.alerts.none')));
    return out;
  }
  out.push(...sectionHead({ title: t('p.alerts.count', { n: S.alerts.length }), hint: t('p.alerts.hint'), hintLabel: t('p.help') }));
  out.push(h('div', { class: 'card' }, S.alerts.map(a => h('div', { class: `alert-row sev-${a.severity}` },
    h('span', { class: 'alert-sev' }, chip(a.severity, SEV_ICON[a.severity], t(`sev.${a.severity}`))),
    h('span', { class: 'alert-title' }, t(`rule.${a.rule}.name`)), h('span', {}),
    h('span', { class: 'alert-text' }, alertText(t, a))))));
  return out;
}

function step(n, titleKey, { done, locked }, ...body) {
  return h('section', { class: `p-step${done ? ' is-done' : ''}${locked ? ' is-locked' : ''}` },
    h('span', { class: 'p-num' }, done ? icon('check', { size: 14 }) : String(n)),
    h('div', { class: 'p-step-body' }, h('h2', {}, t(titleKey)), ...body));
}

async function copyEmail(email) {
  try { await navigator.clipboard.writeText(email); S.copied = true; } catch { S.copied = false; }
  render(); setTimeout(() => { S.copied = false; render(); }, 2000);
}

function renderSetup() {
  const out = [];
  if (!S.cfg.mode) return [renderConfigForm()];
  if (!S.owner) out.push(note('warn', t('p.notOwner')));
  const { email, rules, invited } = installState();
  const nameInput = h('input', { id: 'p-name', type: 'text', maxlength: '120', autocomplete: 'off', placeholder: t('p.name.placeholder'), value: S.persisted?.name || '', 'aria-label': t('p.name.label') });
  out.push(h('section', { class: 'p-name' }, ...sectionHead({ tag: 'h2', cls: 'sec-head p-field-head', title: t('p.name.label'), hint: t('p.name.help'), hintLabel: t('p.help') }),
    h('div', { class: 'p-name-row' }, nameInput,
      h('button', { class: 'btn btn-sm', disabled: S.busy, on: { click: () => saveName(nameInput.value) } }, icon('check', { size: 14 }), t('p.name.save')))));
  const withAccount = accountUsed();
  out.push(...sectionHead({ title: t('p.setup.title'), hint: t(withAccount ? 'p.setup.introAccount' : 'p.setup.intro'), hintLabel: t('p.help') }));
  const can = S.owner && withAccount;
  const rulesDone = Boolean(rules?.complete);
  const invitedOk = invited?.role === 'viewers';
  let n = 0;

  if (withAccount) out.push(step(++n, 'p.step1', { done: rulesDone, locked: !can },
    h('p', {}, rulesDone ? t('p.step1.done') : t('p.step1.help', { email: email || '…' })),
    rules && !rulesDone && (rules.hideRows || rules.seeRules) ? h('p', {}, t('p.step1.partial')) : null,
    !rulesDone ? h('div', { class: 'p-actions' }, h('button', { class: 'btn btn-primary', disabled: !can || S.busy, on: { click: installRules } }, icon('wand'), t('p.step1.do'))) : null));

  if (withAccount) out.push(step(++n, 'p.step2', { done: invitedOk, locked: !rulesDone },
    h('p', {}, !rulesDone ? t('p.step2.locked') : invitedOk ? t('p.step2.done') : t('p.step2.help')),
    invited && !invitedOk ? h('p', {}, chip('warn', 'alert', t('p.step2.wrongRole', { role: t(`role.${invited.role}`) }))) : null,
    rulesDone ? h('div', { class: 'p-actions' },
      h('span', { class: 'p-mail' }, email, h('button', { class: 'btn btn-icon btn-sm btn-quiet', title: t('p.copy'), 'aria-label': t('p.copy'), on: { click: () => copyEmail(email) } }, icon(S.copied ? 'check' : 'copy', { size: 14 }))),
      S.copied ? h('span', { class: 'muted', role: 'status' }, t('p.copied')) : null,
      !invitedOk ? h('button', { class: 'btn', disabled: S.busy, on: { click: declareInvited } }, icon('check'), t('p.step2.declare')) : null) : null));

  // La table d'appairage des règles d'accès : la probe en lit la colonne d'adresses, et seulement elle. Modifiable ici.
  const attrs = S.fiche?.acl?.attributes || [];
  if (attrs.length) {
    const on = !S.persisted?.noAttributes;
    const [attrHead, attrHelp] = sectionHead({ tag: 'span', cls: 'sec-head p-field-head', title: h('label', { class: 'p-switch' }, h('input', { type: 'checkbox', checked: on, disabled: S.busy, on: { change: e => toggleAttributes(e.target.checked) } }), ' ', t('p.attr.label')),
      hint: t('p.attr.help', { tables: attrs.map(a => `${a.tableId} (${a.lookupColId})`).join(', ') }), hintLabel: t('p.help') });
    out.push(h('section', { class: 'p-name p-attr' }, attrHead, attrHelp,
      on && S.fiche.attributeUsers ? h('p', { class: 'help' }, S.fiche.attributeUsers.map(a => t('p.attr.read', { n: a.emails.length, table: a.table })).join(' ')) : null,
      on && withAccount ? attrAccountState() : null));
  }

  // Les personnes : lues par la session de la personne si le navigateur l'envoie, sinon importées à la main.
  const access = S.fiche?.access;
  const pasted = h('textarea', { id: 'p-import', rows: '4', spellcheck: 'false', placeholder: '{"users": [ … ]}' });
  out.push(step(++n, 'p.people', { done: Boolean(access), locked: false },
    h('p', {}, access ? (access.via === 'import' ? t('p.people.imported', { date: fmtDate(access.importedAt), n: access.users.length }) : t('p.people.session', { n: access.users.length })) : t('p.people.help')),
    h('div', { class: 'p-actions' },
      S.base ? h('a', { class: 'btn btn-sm', href: `${S.base}/access`, target: '_blank', rel: 'noopener noreferrer' }, icon('external', { size: 14 }), t('p.people.open')) : null,
      access?.via !== 'session' ? h('button', { class: 'btn btn-sm', disabled: S.busy, on: { click: retrySession } }, icon('refresh', { size: 14 }), t('p.people.retry')) : null),
    access?.via === 'session' ? null : h('details', { class: 'p-import', open: !access }, h('summary', {}, t('p.people.manual')),
      h('p', { class: 'help' }, t('p.people.manualHelp')), pasted,
      h('div', { class: 'p-actions' }, h('button', { class: 'btn btn-sm btn-primary', disabled: S.busy, on: { click: () => importAccess(pasted.value) } }, icon('check', { size: 14 }), t('p.people.import'))),
      S.importError ? h('p', { class: 'p-note is-error', role: 'alert' }, S.importError) : null)));

  out.push(step(++n, 'p.step3', { done: Boolean(S.send?.ok), locked: false },
    S.send?.ok ? h('p', {}, t('p.step3.done', { date: fmtDate(S.send.at) })) : h('p', {}, t('p.step3.help')),
    !sendAllowed() ? h('p', { class: 'help' }, t('p.step3.consent', { host: sendHost() })) : null,
    S.send && !S.send.ok ? h('p', {}, chip('critical', 'alert', t('p.step3.failed', { reason: S.send.reason }))) : null,
    h('div', { class: 'p-actions' }, h('button', { class: 'btn', disabled: S.busy || !S.fiche, on: { click: sendNow } }, icon('probe'), t('p.step3.do')))));
  return out;
}

function renderConfigForm() {
  const address = h('input', { id: 'cfg-url', type: 'url', placeholder: 'https://…/probe/index.html?…', spellcheck: 'false', autocomplete: 'off' });
  const bad = h('p', { class: 'p-lead', role: 'alert' });
  return h('form', { class: 'p-form', on: { submit: e => { e.preventDefault(); if (!saveCfg(address.value)) { bad.textContent = t('p.cfg.bad'); return; } S.cfg = readCfg(); if (!S.cfg.mode) { bad.textContent = t('p.cfg.bad'); return; } run(); } } },
    h('div', {}, h('strong', {}, t('p.cfg.title')), h('p', { class: 'p-lead' }, t('p.cfg.help'))),
    h('div', {}, h('label', { for: 'cfg-url' }, t('p.cfg.url')), address, bad),
    h('div', {}, h('button', { class: 'btn btn-primary', type: 'submit' }, icon('check'), t('p.cfg.save'))));
}

function renderAbout() {
  const rows = [['list', 'p.about.tables'], ['docs', 'p.about.pages'], ['widget', 'p.about.widgets'], ['users', 'p.about.people'], ['rules', 'p.about.rules'], ['link', 'p.about.shares']];
  return [
    h('p', { class: 'p-lead' }, t('p.about.intro')),
    h('ul', { class: 'p-list' }, rows.map(([ic, key]) => h('li', {}, icon(ic, { size: 16 }), t(key)))),
    note('info', t('p.about.never')),
  ];
}

function renderFoot() {
  const f = S.fiche;
  const when = f?.lastActionAt ? t(f.lastActionFirst ? 'p.lastAction.first' : 'p.lastAction', { date: fmtDate(f.lastActionAt) }) : '';
  return h('footer', { class: 'p-foot' }, h('span', { class: 'grow' }, S.busy ? t('p.working') : when),
    h('button', { class: 'btn btn-sm', disabled: S.busy, on: { click: run } }, icon('refresh', { size: 14 }), t('p.refresh')));
}

function render() {
  const root = document.getElementById('root');
  // La probe se redessine d'elle-même (relecture périodique) : ce que la personne est en train de taper ne doit pas se perdre.
  const typing = document.activeElement?.id && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) ? document.activeElement : null;
  const kept = [...root.querySelectorAll('input[id], textarea[id]')].filter(el => el.type !== 'checkbox' && el.value !== el.defaultValue).map(el => [el.id, el.value]);
  const caret = typing ? [typing.id, typing.selectionStart, typing.selectionEnd] : null;
  const body = S.tab === 'setup' ? renderSetup() : S.tab === 'about' ? renderAbout() : renderAlerts();
  root.replaceChildren(
    renderHead(), renderTabs(),
    h('main', { class: 'p-body' }, S.error ? note('error', S.error) : null, ...(S.fiche || !S.busy ? body : [])),
    renderFoot());
  for (const [id, value] of kept) { const el = document.getElementById(id); if (el) el.value = value; }
  if (caret) { const el = document.getElementById(caret[0]); if (el) { el.focus(); try { el.setSelectionRange(caret[1], caret[2]); } catch { /* type sans curseur */ } } }
}

// ---------- Démarrage ----------
S.cfg = readCfg();
if (window.grist?.ready) window.grist.ready({ requiredAccess: 'full' });
render();
run();
setInterval(() => { if (!S.busy) run(); }, POLL_MS);
// L'invitation se fait dans un autre onglet : on revérifie vite tant que l'étape 2 n'est pas faite.
setInterval(() => { if (!S.busy && S.tab === 'setup' && S.owner && accountUsed() && installState().rules?.complete && installState().invited?.role !== 'viewers') run(); }, 15000);
