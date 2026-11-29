// Sans le compte d'inventaire (le réglage par défaut) : la console ne vit que des fiches des probes et des vérifications sans clé.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGristBackend, ANON_SOURCE } from '../console/public/backend-grist.js';
import { makeFakeDoc } from './fake-doc.mjs';
import { mergePolicy, evaluate } from '../shared/rules.js';
import { tracking, probeAge, PROBE_VERSION } from '../shared/tracking.js';
import { mergedFiche } from '../shared/snapshot.js';
import { encodePolicy, decodePolicy } from '../shared/policy-url.js';

const backendFor = (doc, fetchFn) => createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } }, fetchFn });
const probeFiche = (docId, collectedAt, over = {}) => JSON.stringify({ docId, name: docId, orgDomain: 'docs', collectedAt, collectedBy: 'probe', probeVersion: PROBE_VERSION, widgets: [], ...over });
const deposit = (doc, docId, at, over) => doc.submit('Depots', { DocId: docId, Source: 'probe', RecuLe: at, Fiche: probeFiche(docId, at, over) });

test('compte coupé par défaut : son adresse ne sort pas (politique, adresse des probes) mais reste enregistrée', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc);
  await b.prepare();
  const fresh = await b.load();
  assert.equal(fresh.accountMode, false);
  // Une adresse enregistrée par une version d'avant : gardée, mais sans effet tant que le compte est coupé.
  await b.savePolicy({ ...fresh.policy });
  await b.setAccountMode({ on: true, email: 'inventaire@serviceaccounts.invalid' });
  const on = await b.load();
  assert.equal(on.accountMode, true);
  assert.equal(on.policy.dsiAccountEmail, 'inventaire@serviceaccounts.invalid');
  assert.equal(decodePolicy(encodePolicy(on.policy)).dsiAccountEmail, 'inventaire@serviceaccounts.invalid');

  const off = await b.setAccountMode({ on: false });
  assert.equal(off.accountMode, false);
  assert.equal(off.policy.dsiAccountEmail, '', 'coupé : plus dans la politique, donc plus dans l’adresse de la probe');
  assert.equal(decodePolicy(encodePolicy(off.policy)).dsiAccountEmail, '');
  assert.equal(off.storedAccountEmail, 'inventaire@serviceaccounts.invalid', 'mais gardée pour le plan Z');

  // Enregistrer les règles de sécurité compte coupé n'efface pas l'adresse.
  await b.savePolicy({ ...off.policy, probeSilentDays: 9 });
  const after = await b.load();
  assert.equal(after.policy.probeSilentDays, 9);
  assert.equal(after.storedAccountEmail, 'inventaire@serviceaccounts.invalid');
  assert.equal((await b.setAccountMode({ on: true })).policy.dsiAccountEmail, 'inventaire@serviceaccounts.invalid', 'rallumé : l’adresse revient');
});

test('sans adresse d’instance, le lien du formulaire suffit : la console est réglée', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc);
  await b.prepare();
  assert.equal((await b.load()).configured, false);
  const s = await b.saveSettings({ formLink: 'https://grist.exemple.fr/forms/abc/1', shareOrigin: 'https://grist.exemple.fr', shareKey: 'abc' });
  assert.equal(s.configured, true);
  assert.equal(s.instance, 'https://grist.exemple.fr');
});

test('vérification sans clé des documents connus seulement par leur probe : public, privé, supprimé', async () => {
  const doc = makeFakeDoc();
  const answers = { P1: 403, P2: 200, P3: 404 };
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, init }); const id = url.split('/').pop(); const status = answers[id]; return { status, ok: status === 200, json: async () => ({ access: 'editors' }) }; };
  const b = backendFor(doc, fetchFn);
  await b.prepare();
  await b.saveSettings({ shareOrigin: 'https://grist.exemple.fr', shareKey: 'abc' });
  for (const id of ['P1', 'P2', 'P3']) deposit(doc, id, '2026-11-29T09:00:00Z');

  const r1 = await b.checkPublicAll({ now: '2026-11-29T11:00:00Z' });
  assert.deepEqual(r1, { checked: 3, changed: 3 });
  assert.ok(calls.every(c => c.init?.credentials === 'omit' && !c.init?.headers?.Authorization), 'jamais de clé ni de cookie');
  assert.ok(calls.some(c => c.url === 'https://grist.exemple.fr/o/docs/api/docs/P2'));
  const anonRows = doc.tables.get('Fiches').rows.filter(r => r.Source === ANON_SOURCE);
  assert.equal(anonRows.length, 3, 'une ligne « sans clé » par document');

  const s = await b.load();
  const by = id => s.docs.find(f => f.docId === id);
  assert.equal(s.docs.length, 3, 'pas de document en double');
  assert.equal(by('P1').publicAccess.state, 'private');
  assert.equal(by('P2').publicAccess.role, 'editors');
  assert.ok(s.alerts.some(a => a.docId === 'P2' && a.rule === 'public-link'));
  assert.equal(by('P3').gone.status, 'deleted');
  assert.equal(tracking(by('P3'), s.policy).state, 'deleted');
  assert.equal(by('P1').source, 'probe');

  const r2 = await b.checkPublicAll({ now: '2026-11-29T11:05:00Z' });
  assert.deepEqual(r2, { checked: 2, changed: 0 }, 'rien de changé : rien d’écrit, le supprimé n’est plus vérifié');

  // P1 devient public : la ligne est mise à jour, pas doublée.
  answers.P1 = 200;
  assert.deepEqual(await b.checkPublicAll({ now: '2026-11-29T11:10:00Z' }), { checked: 2, changed: 1 });
  assert.equal(doc.tables.get('Fiches').rows.filter(r => r.Source === ANON_SOURCE).length, 3);
  assert.equal((await b.load()).docs.find(f => f.docId === 'P1').publicAccess.role, 'editors');
});

test('un 404 sans clé ne compte plus si la probe envoie une fiche après', () => {
  const probe = { docId: 'P', collectedAt: '2026-11-29T12:00:00Z', widgets: [] };
  const anon = { docId: 'P', publicAccess: { state: 'gone', checkedAt: '2026-11-29T11:00:00Z' }, gone: { status: 'deleted', since: '2026-11-29T11:00:00Z', via: 'anonymous' } };
  assert.equal(mergedFiche({ probe, anon }).gone, undefined);
  assert.equal(mergedFiche({ probe: { ...probe, collectedAt: '2026-11-29T10:00:00Z' }, anon }).gone.status, 'deleted');
  const pub = { docId: 'P', publicAccess: { state: 'public', role: 'viewers', checkedAt: '2026-11-29T11:00:00Z' } };
  assert.equal(mergedFiche({ probe, anon: pub }).publicAccess.role, 'viewers');
  assert.equal(mergedFiche({ anon: pub }), null, 'sans fiche de probe ni de collecte : pas de document');
});

test('âge du dernier envoi de la probe : à jour, trop vieux (délai de la politique), aucun', () => {
  const P = mergePolicy({});
  const NOW = Date.parse('2026-11-29T10:00:00Z');
  assert.deepEqual(probeAge('2026-11-29T08:00:00Z', P, NOW), { at: '2026-11-29T08:00:00Z', days: 0, tone: 'ok', stale: false });
  assert.equal(probeAge('2026-11-16T10:00:00Z', P, NOW).stale, false, '13 jours : encore à jour (délai par défaut 14)');
  assert.deepEqual(probeAge('2026-11-15T10:00:00Z', P, NOW), { at: '2026-11-15T10:00:00Z', days: 14, tone: 'warn', stale: true });
  assert.equal(probeAge('2026-11-26T10:00:00Z', mergePolicy({ probeSilentDays: 3 }), NOW).stale, true);
  assert.deepEqual(probeAge(null, P, NOW), { at: null, days: null, tone: 'none', stale: false });
});

test('sans compte, un envoi trop vieux donne une alerte orange qui dit de quand datent les informations', () => {
  const P = mergePolicy({});
  assert.equal(P.rules['probe-silent'].severity, 'warn');
  const NOW = Date.parse('2026-11-29T10:00:00Z');
  const f = at => ({ docId: 'P', source: 'probe', collectedAt: at, probeVersion: PROBE_VERSION, widgets: [] });
  const old = evaluate(f('2026-11-09T10:00:00Z'), P, NOW).filter(a => a.rule === 'probe-silent');
  assert.equal(old.length, 1);
  assert.equal(old[0].severity, 'warn');
  assert.equal(old[0].params.variant, 'unknown');
  assert.equal(old[0].params.days, 20);
  assert.equal(evaluate(f('2026-11-27T10:00:00Z'), P, NOW).filter(a => a.rule === 'probe-silent').length, 0);
  assert.equal(tracking(f('2026-11-09T10:00:00Z'), P, NOW).state, 'silent');
});
