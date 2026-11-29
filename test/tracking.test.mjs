// Le suivi en temps réel : document disparu, accès et règles du compte d'inventaire, état de la probe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tracking, goneStatus, changedSinceProbe, PROBE_VERSION, compareVersions, fingerprint } from '../shared/tracking.js';
import { evaluate, mergePolicy } from '../shared/rules.js';
import { alertKey, mergedFiche, buildSnapshot } from '../shared/snapshot.js';
import { policyHash } from '../shared/policy-url.js';
import { collectAll, accountFromAccess } from '../console/collect.mjs';
import { createGristBackend } from '../console/public/backend-grist.js';
import { makeFakeDoc } from './fake-doc.mjs';
import { RULE_STRINGS, alertText } from '../shared/rules-i18n.js';

const P = mergePolicy({});
const NOW = Date.parse('2026-11-29T10:00:00Z');
const probeWidget = { title: 'Major Tom', probe: true, url: 'https://lombre33.github.io/g/probe/index.html', access: 'full', host: 'lombre33.github.io' };
const blindOk = { email: 'inv@dsi.gouv.fr', role: 'viewers', rules: { hideRows: true, seeRules: true, complete: true, visible: true } };
const base = (over = {}) => ({
  docId: 'd1', source: 'console+probe', collectedAt: '2026-11-29T09:00:00Z', widgets: [probeWidget], lastAction: { n: 50 }, account: blindOk,
  probe: { collectedAt: '2026-11-28T09:00:00Z', lastAction: { n: 49 }, probeVersion: PROBE_VERSION }, ...over,
});
const rules = f => evaluate(f, P, NOW).map(a => a.rule);

test('un document suivi normalement : état « ok », aucune alerte de suivi', () => {
  const tr = tracking(base(), P, NOW);
  assert.equal(tr.state, 'ok'); assert.equal(tr.doc, 'seen'); assert.equal(tr.probe, 'present');
  assert.deepEqual(rules(base()), []);
});

test('document disparu : corbeille, supprimé, accès retiré (refus ou probe vivante)', () => {
  for (const [status, state, rule] of [['trash', 'trash', 'doc-gone'], ['deleted', 'deleted', 'doc-gone'], ['missing', 'missing', 'doc-gone'], ['forbidden', 'account-lost', 'account-lost']]) {
    const f = base({ gone: { status, since: '2026-11-29T09:00:00Z' }, collectedAt: '2026-11-20T00:00:00Z', probe: { collectedAt: '2026-11-19T00:00:00Z' } });
    assert.equal(tracking(f, P, NOW).state, state, status);
    // Seules les alertes du suivi : la fiche est ancienne, on n'en tire rien d'autre.
    assert.deepEqual(rules({ ...f, updatedAt: '2020-01-01T00:00:00Z' }), [rule], status);
  }
  // Supprimé selon Grist, mais la probe a déposé APRÈS la dernière vue : le document vit, c'est l'accès qui manque.
  const alive = base({ gone: { status: 'deleted' }, collectedAt: '2026-11-20T00:00:00Z', probe: { collectedAt: '2026-11-28T00:00:00Z' } });
  assert.equal(tracking(alive, P, NOW).state, 'account-lost');
  const a = evaluate(alive, P, NOW).find(x => x.rule === 'account-lost');
  assert.equal(a.params.variant, 'probe');
});

test('classement d’un document absent d’après la réponse de Grist (constatée)', () => {
  assert.equal(goneStatus({ status: 404, detail: '{"error":"Document is deleted"}' }), 'trash');
  assert.equal(goneStatus({ status: 404, detail: '{"error":"document not found"}' }), 'deleted');
  assert.equal(goneStatus({ status: 403, detail: '{"error":"No view access"}' }), 'forbidden');
  assert.equal(goneStatus({ status: 500 }), 'missing');
});

test('compte d’inventaire : rôle trop élevé, règles absentes, invisibles ou modifiées', () => {
  const owner = base({ account: { ...blindOk, role: 'owners' } });
  assert.equal(tracking(owner, P, NOW).state, 'account-open');
  assert.equal(evaluate(owner, P, NOW).find(a => a.rule === 'account-role').severity, 'critical');
  const editor = base({ account: { ...blindOk, role: 'editors' } });
  assert.equal(evaluate(editor, P, NOW).find(a => a.rule === 'account-role').severity, 'warn');
  assert.equal(tracking(editor, P, NOW).state, 'ok', 'un éditeur reste soumis aux règles');
  const none = base({ account: { ...blindOk, rules: { hideRows: false, seeRules: false, complete: false, visible: false } } });
  assert.equal(tracking(none, P, NOW).account.rules, 'none');
  assert.equal(evaluate(none, P, NOW).find(a => a.rule === 'account-rules').severity, 'critical');
  const hide = base({ account: { ...blindOk, rules: { hideRows: false, seeRules: true, complete: false, visible: true } } });
  assert.equal(tracking(hide, P, NOW).account.rules, 'hide-missing');
  const see = base({ account: { ...blindOk, rules: { hideRows: true, seeRules: false, complete: false, visible: true } } });
  assert.equal(evaluate(see, P, NOW).find(a => a.rule === 'account-rules').severity, 'warn');
  // Sans adresse du compte (profil illisible), pas de conclusion.
  assert.equal(tracking(base({ account: null }), P, NOW).account, null);
});

test('rôle du compte lu dans /access (réponses réelles : lecteur seul, éditeur, hérité)', () => {
  const me = { email: 'inventaire@test.gouv.fr' };
  assert.deepEqual(accountFromAccess({ personal: true, users: [{ ...me, access: 'viewers', parentAccess: null }] }, 'Inventaire@test.gouv.fr'), { email: 'inventaire@test.gouv.fr', role: 'viewers', inherited: false });
  assert.equal(accountFromAccess({ personal: true, users: [{ email: 'o@x', access: 'owners' }, { ...me, access: 'editors' }] }, me.email).role, 'editors');
  assert.deepEqual(accountFromAccess({ users: [{ ...me, access: null, parentAccess: 'viewers' }] }, me.email), { email: me.email, role: 'viewers', inherited: true });
  assert.equal(accountFromAccess(null, me.email), null);
});

test('probe désactivée, jamais reçue, retirée', () => {
  assert.equal(tracking(base({ widgets: [{ ...probeWidget, access: 'read table' }] }), P, NOW).state, 'disabled');
  assert.equal(evaluate(base({ widgets: [{ ...probeWidget, access: 'none' }] }), P, NOW).find(a => a.rule === 'probe-disabled').params.access, 'none');
  const waiting = { docId: 'd2', source: 'console', collectedAt: '2026-11-29T09:00:00Z', widgets: [probeWidget], account: blindOk };
  assert.equal(tracking(waiting, P, NOW).state, 'waiting');
  assert.equal(evaluate(waiting, P, NOW).find(a => a.rule === 'probe-silent').params.variant, 'never');
  assert.equal(tracking(base({ widgets: [] }), P, NOW).state, 'removed');
});

test('probe silencieuse si le document a changé ; « calme » sinon ; inconnu sans collecte', () => {
  const old = { collectedAt: '2026-11-01T09:00:00Z', lastAction: { n: 40 }, probeVersion: PROBE_VERSION };
  const changed = base({ probe: old, lastAction: { n: 60 } });
  assert.equal(tracking(changed, P, NOW).state, 'silent');
  assert.equal(evaluate(changed, P, NOW).find(a => a.rule === 'probe-silent').params.variant, 'changed');
  // la probe écrit elle-même une action (ses options) : deux actions de marge
  const quiet = base({ probe: old, lastAction: { n: 41 } });
  assert.equal(tracking(quiet, P, NOW).state, 'idle');
  assert.ok(!rules(quiet).includes('probe-silent'));
  // seule la probe est connue (pas de collecte) : silence au-delà du délai, sans savoir si le document a changé
  const alone = { docId: 'd3', source: 'probe', collectedAt: '2026-11-01T09:00:00Z', probeVersion: PROBE_VERSION };
  assert.equal(tracking(alone, P, NOW).state, 'silent');
  assert.equal(evaluate(alone, P, NOW).find(a => a.rule === 'probe-silent').params.variant, 'unknown');
  // délai réglable
  assert.equal(tracking(changed, mergePolicy({ probeSilentDays: 60 }), NOW).state, 'ok');
  // collecte plus ancienne que la fiche : on ne sait pas
  assert.equal(changedSinceProbe({ source: 'console+probe', collectedAt: '2026-11-01T00:00:00Z' }, '2026-11-02T00:00:00Z'), null);
  // repli sur la date de modification quand les numéros manquent
  assert.equal(changedSinceProbe({ source: 'console+probe', collectedAt: '2026-11-29T00:00:00Z', updatedAt: '2026-11-20T00:00:00Z' }, '2026-11-10T00:00:00Z'), true);
});

test('probe à mettre à jour : version ancienne ou politique dépassée', () => {
  assert.equal(compareVersions('0.5.0', PROBE_VERSION), -1);
  assert.equal(tracking(base({ probe: { ...base().probe, probeVersion: '0.5.0' } }), P, NOW).outdated.variant, 'version');
  const hash = policyHash(P);
  assert.equal(hash, policyHash(mergePolicy({})), 'même politique, même empreinte');
  assert.notEqual(hash, policyHash(mergePolicy({ maxInactiveDays: 30 })));
  assert.equal(fingerprint('a').length, 8);
  const f = base({ probe: { ...base().probe, policyHash: 'deadbeef' } });
  assert.equal(tracking(f, P, NOW, hash).state, 'outdated');
  assert.equal(tracking(base({ probe: { ...base().probe, policyHash: hash } }), P, NOW, hash).state, 'ok');
});

test('la clé d’une alerte ne change pas avec le nombre de jours (pas de doublon chaque jour)', () => {
  const a = { docId: 'd', rule: 'probe-silent', params: { variant: 'changed', days: 15, date: 'x' } };
  assert.equal(alertKey(a), alertKey({ ...a, params: { ...a.params, days: 16 } }));
  assert.notEqual(alertKey(a), alertKey({ ...a, params: { ...a.params, variant: 'unknown' } }));
});

test('chaque alerte du suivi a un texte (et ses variantes) en français et en anglais', () => {
  const t = (k, v) => { const s = RULE_STRINGS[k]; assert.ok(s?.fr && s?.en, `texte manquant : ${k}`); return s.fr.replace(/\{(\w+)\}/g, (_, x) => v?.[x] ?? `{${x}}`); };
  const samples = [
    { rule: 'doc-gone', params: { variant: 'trash', date: '2026-11-01T00:00:00Z' } }, { rule: 'doc-gone', params: { variant: 'deleted', date: 'x' } }, { rule: 'doc-gone', params: { variant: 'missing', date: 'x' } },
    { rule: 'account-lost', params: { variant: 'refused', date: 'x' } }, { rule: 'account-lost', params: { variant: 'probe', date: 'x', probeDate: 'y' } },
    { rule: 'account-role', params: { role: 'owners' } },
    { rule: 'account-rules', params: { variant: 'none' } }, { rule: 'account-rules', params: { variant: 'hide-missing' } }, { rule: 'account-rules', params: { variant: 'see-missing' } },
    { rule: 'probe-disabled', params: { access: 'read table' } },
    { rule: 'probe-silent', params: { variant: 'changed', days: 3, date: 'x' } }, { rule: 'probe-silent', params: { variant: 'unknown', days: 3, date: 'x' } }, { rule: 'probe-silent', params: { variant: 'never' } },
    { rule: 'probe-outdated', params: { variant: 'version', version: '0.5.0' } }, { rule: 'probe-outdated', params: { variant: 'policy' } },
  ];
  for (const a of samples) {
    const text = alertText(t, a);
    assert.ok(!/\{\w+\}/.test(text), `paramètre non remplacé : ${text}`);
    for (const k of ['name', 'desc', 'fix']) t(`rule.${a.rule}.${k}`);
  }
});

test('la probe elle-même ne s’alerte pas de son propre suivi', () => {
  const fiche = { docId: 'd', source: 'probe', collectedAt: new Date(NOW).toISOString(), widgets: [probeWidget], probeVersion: PROBE_VERSION };
  assert.deepEqual(evaluate(fiche, P, NOW).filter(a => a.rule.startsWith('probe-') || a.rule.startsWith('account-') || a.rule === 'doc-gone'), []);
});

// Une petite instance qui change entre deux collectes.
function instance() {
  const docs = { a: { ws: 1 }, b: { ws: 1 }, c: { ws: 1 }, d: { ws: 1 } };
  const state = { listed: new Set(['a', 'b', 'c', 'd']), errors: {} };
  const fail = (status, detail) => { const e = new Error(String(status)); e.status = status; e.detail = detail; throw e; };
  const fetchJson = async path => {
    if (path === '/api/orgs') return [{ id: 1, name: 'Org', domain: 'org' }];
    if (path === '/api/profile/user') return { email: 'inv@dsi.gouv.fr' };
    if (path === '/api/orgs/1/workspaces') { if (state.orgDown) fail(500, 'down'); return [{ id: 1, name: 'WS', docs: [...state.listed].map(id => ({ id, name: id })) }]; }
    const m = path.match(/^\/o\/org\/api\/docs\/([^/]+)(\/.*)?$/);
    if (!m || !docs[m[1]]) fail(404, 'document not found');
    const err = state.errors[m[1]]; if (err) fail(...err);
    const rest = m[2] || '';
    if (rest === '/access') return { personal: true, users: [{ email: 'inv@dsi.gouv.fr', access: 'viewers' }] };
    if (rest === '/states') return { states: [{ n: 3, h: 'x' }] };
    if (rest === '/tables') return { tables: [] };
    if (/_grist_/.test(rest)) return { records: [] };
    fail(404, 'x');
  };
  return { state, fetchJson };
}

test('collecte : les documents connus et absents sont classés ; une organisation illisible n’en déduit rien', async () => {
  const inst = instance();
  const first = await collectAll(inst.fetchJson, {});
  assert.equal(first.docs.length, 4); assert.equal(first.accountEmail, 'inv@dsi.gouv.fr');
  assert.equal(first.docs[0].account.role, 'viewers');
  assert.equal(first.docs[0].account.rules.visible, false, 'liste de règles vide : « rien de visible », pas « tout va bien »');
  inst.state.listed = new Set(['a']);
  inst.state.errors = { b: [404, '{"error":"Document is deleted"}'], c: [403, '{"error":"No view access"}'], d: [404, '{"error":"document not found"}'] };
  const known = first.docs.map(f => ({ docId: f.docId, orgDomain: f.orgDomain }));
  const second = await collectAll(inst.fetchJson, { known });
  assert.ok(second.complete);
  assert.deepEqual(Object.fromEntries(second.gone.map(g => [g.docId, g.status])), { b: 'trash', c: 'forbidden', d: 'deleted' });
  inst.state.orgDown = true;
  const third = await collectAll(inst.fetchJson, { known });
  assert.equal(third.complete, false); assert.deepEqual(third.gone, []);
});

test('console dans un document Grist : un document disparu garde sa dernière vue et revient s’il réapparaît', async () => {
  const doc = makeFakeDoc();
  const inst = instance();
  const b = createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } } });
  await b.prepare();
  await b.saveSettings({ gristUrl: 'https://grist.exemple.fr' });
  // La collecte passe par makeApiFetch : on lui donne un fetch qui répond comme l'instance.
  const fetchFn = async url => {
    const path = url.replace('https://grist.exemple.fr', '');
    try { const body = await inst.fetchJson(path); return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }; }
    catch (e) { return { ok: false, status: e.status, json: async () => ({}), text: async () => e.detail || '' }; }
  };
  const b2 = createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } }, fetchFn });
  const one = await b2.collect(null, { apiKey: 'k' });
  assert.equal(one.docs.length, 4);
  const seenAt = doc.tables.get('Fiches').rows.find(r => r.DocId === 'c').RecuLe;
  inst.state.listed = new Set(['a', 'b', 'd']); inst.state.errors = { c: [403, 'No view access'] };
  await new Promise(r => setTimeout(r, 5));
  const two = await b2.collect(null, { apiKey: 'k' });
  const c = two.docs.find(f => f.docId === 'c');
  assert.equal(c.gone.status, 'forbidden');
  assert.equal(doc.tables.get('Fiches').rows.find(r => r.DocId === 'c').RecuLe, seenAt, 'la date de dernière vue est gardée');
  assert.ok(two.alerts.some(a => a.docId === 'c' && a.rule === 'account-lost'));
  assert.equal(two.lastCollectInfo.complete, true);
  inst.state.listed = new Set(['a', 'b', 'c', 'd']); inst.state.errors = {};
  const three = await b2.collect(null, { apiKey: 'k' });
  assert.equal(three.docs.find(f => f.docId === 'c').gone, undefined, 'revenu : plus marqué disparu');
  assert.equal(doc.tables.get('Fiches').rows.filter(r => r.DocId === 'c').length, 1, 'une seule ligne par document');
  assert.ok(b);
});

test('fusion : la fiche de la probe apporte sa version et l’empreinte de sa politique', () => {
  const f = mergedFiche({ console: { docId: 'd', collectedAt: 'x' }, probe: { docId: 'd', collectedAt: 'y', probeVersion: '0.8.0', policyHash: 'abc' } });
  assert.equal(f.probe.probeVersion, '0.8.0'); assert.equal(f.probe.policyHash, 'abc');
  const snap = buildSnapshot({ entries: { d: { probe: { docId: 'd', collectedAt: new Date().toISOString(), probeVersion: PROBE_VERSION, policyHash: 'old' } } }, policy: P, acked: {} });
  assert.ok(snap.alerts.some(a => a.rule === 'probe-outdated' && a.params.variant === 'policy'));
});
