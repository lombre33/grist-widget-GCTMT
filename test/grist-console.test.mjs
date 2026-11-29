import test from 'node:test';
import assert from 'node:assert/strict';
import { createGristBackend, SCHEMA } from '../console/public/backend-grist.js';
import { makeFakeDoc } from './fake-doc.mjs';
import { encodePolicy, decodePolicy } from '../shared/policy-url.js';
import { DEFAULT_POLICY, mergePolicy } from '../shared/rules.js';
import { buildSnapshot, cleanProbeFiche, mergedFiche } from '../shared/snapshot.js';

const backendFor = doc => createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } } });

test('un document vide : les quatre tables manquent, prepare les crée', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc);
  const first = await b.load();
  assert.deepEqual(first.setup.missing.sort(), Object.keys(SCHEMA).sort());
  assert.equal(first.configured, false);
  const done = await b.prepare();
  assert.deepEqual(done.setup.missing, []);
  assert.ok(doc.tables.has('Fiches') && doc.tables.has('Depots'));
});

test('collecte de démonstration dans le document, puis relecture et mise à jour sans doublon', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc);
  await b.prepare(); await b.saveSettings({ gristUrl: 'demo' });
  const progress = [];
  const snap = await b.collect(d => progress.push(d.progress));
  assert.equal(snap.docs.length, 6);
  assert.ok(snap.alerts.length > 10 && snap.alerts.every(a => a.key && a.firstSeen));
  assert.ok(progress.some(p => p && p.total === 6));
  const rows = doc.tables.get('Fiches').rows.length;
  await b.collect();
  assert.equal(doc.tables.get('Fiches').rows.length, rows, 'les lignes existantes sont mises à jour');
  assert.equal(doc.tables.get('Alertes').rows.length, snap.alerts.length, 'une ligne par alerte vue');
});

test('sans réglages, la collecte demande la config ; sans clé donnée, elle la demande', async () => {
  const b = backendFor(makeFakeDoc()); await b.prepare();
  await assert.rejects(b.collect(), /config/);
  await b.saveSettings({ gristUrl: 'https://grist.exemple.fr' });
  await assert.rejects(b.collect(), /key/);
});

test('la clé du compte de service n’est jamais écrite dans le document ; une ancienne clé se signale et s’efface', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc); await b.prepare();
  const saved = await b.saveSettings({ gristUrl: 'https://grist.exemple.fr', apiKey: 'cle-du-compte' });
  assert.ok(!JSON.stringify(doc.tables.get('Reglages').rows).includes('cle-du-compte'));
  assert.equal(saved.configured, true); assert.equal(saved.storedKey, false);
  doc.submit('Reglages', { Cle: 'apiKey', Valeur: 'ancienne-cle' });
  assert.equal((await b.load()).storedKey, true);
  const after = await b.forgetStoredKey();
  assert.equal(after.storedKey, false);
  assert.ok(!JSON.stringify(doc.tables.get('Reglages').rows).includes('ancienne-cle'));
});

test('une ligne déposée par le formulaire public est toujours lue comme une fiche de probe, même si elle se dit « console »', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc);
  await b.prepare(); await b.saveSettings({ gristUrl: 'demo' }); await b.collect();
  doc.submit('Depots', { DocId: 'docFaux', Source: 'console', RecuLe: new Date().toISOString(), Fiche: JSON.stringify({ docId: 'docFaux', name: 'Faux', source: 'console', collectedBy: 'console', donnees: [['secret']] }) });
  const snap = await b.load();
  const faux = snap.docs.find(d => d.docId === 'docFaux');
  assert.equal(faux.source, 'probe', 'pas pris pour une fiche du compte de service');
  assert.ok(!JSON.stringify(faux).includes('secret'), 'filtrée comme une fiche de probe');
});

test('un ancien formulaire publié sur Fiches est signalé, puis dépublié', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc); await b.prepare();
  const fichesRef = doc.tables.get('_grist_Tables').rows.find(r => r.tableId === 'Fiches').id;
  const { retValues: [{ sectionRef, viewRef }] } = doc.applyUserActions([['CreateViewSection', fichesRef, 0, 'form', null, null]]);
  const { retValues: [shareRef] } = doc.applyUserActions([['AddRecord', '_grist_Shares', null, { linkId: 'x', options: JSON.stringify({ publish: true }) }]]);
  doc.tables.get('_grist_Pages').rows.find(p => p.viewRef === viewRef).shareRef = shareRef;
  doc.tables.get('_grist_Views_section').rows.find(r => r.id === sectionRef).shareOptions = JSON.stringify({ form: true, publish: true });
  assert.deepEqual((await b.load()).legacyForms, [sectionRef]);
  await b.createForm();
  assert.deepEqual((await b.load()).legacyForms, [sectionRef], 'le nouveau formulaire (sur Depots) n’est pas signalé');
  const after = await b.unpublishLegacyForms();
  assert.deepEqual(after.legacyForms, []);
  assert.equal(JSON.parse(doc.tables.get('_grist_Shares').rows.find(r => r.id === shareRef).options).publish, false);
});

test('une fiche déposée par une probe est filtrée et fusionnée avec celle de la console', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc);
  await b.prepare(); await b.saveSettings({ gristUrl: 'demo' }); await b.collect();
  doc.submit('Depots', { DocId: 'docMarches01', RecuLe: new Date().toISOString(), Fiche: JSON.stringify({ docId: 'docMarches01', lastActionAt: '2026-11-28T10:00:00Z', collectedBy: 'probe', donnees: [['secret']] }) });
  doc.submit('Depots', { DocId: 'docNeuf', RecuLe: new Date().toISOString(), Fiche: JSON.stringify({ docId: 'docNeuf', name: 'Neuf', widgets: [{ title: 'W', url: 'http://x.io', host: 'x.io', protocol: 'http:', access: 'full' }] }) });
  doc.submit('Depots', { DocId: 'x', RecuLe: 'z', Fiche: 'pas du json' });
  const snap = await b.load();
  assert.equal(snap.probeCount, 2);
  // Les fiches déposées dans Fiches par une probe d'avant 0.8 restent lues.
  doc.submit('Fiches', { DocId: 'docAncien', Source: 'probe', RecuLe: new Date().toISOString(), Fiche: JSON.stringify({ docId: 'docAncien', name: 'Ancien' }) });
  assert.equal((await b.load()).probeCount, 3);
  const merged = snap.docs.find(d => d.docId === 'docMarches01');
  assert.equal(merged.source, 'console+probe'); assert.equal(merged.lastActionAt, '2026-11-28T10:00:00Z');
  assert.ok(!JSON.stringify(snap.docs).includes('secret'));
  const neuf = snap.docs.find(d => d.docId === 'docNeuf');
  assert.equal(neuf.source, 'probe');
  assert.ok(snap.alerts.some(a => a.docId === 'docNeuf' && a.rule === 'widget-insecure-url'));
});

test('politique et alertes ignorées sont gardées dans le document', async () => {
  const doc = makeFakeDoc(); const b = backendFor(doc);
  await b.prepare(); await b.saveSettings({ gristUrl: 'demo' }); const snap = await b.collect();
  const next = structuredClone(snap.policy); next.trustedWidgetHosts.push('.exemple-startup.io');
  const after = await b.savePolicy(next);
  assert.ok(after.policy.trustedWidgetHosts.includes('.exemple-startup.io'));
  assert.ok(after.alerts.length < snap.alerts.length, 'un hôte de confiance de plus, moins d’alertes');
  const key = after.alerts[0].key;
  const ignored = await b.setIgnored(key, true);
  assert.equal(ignored.alerts.find(a => a.key === key).ignored, true);
  const again = await backendFor(doc).load();
  assert.equal(again.alerts.find(a => a.key === key).ignored, true, 'persistant après rechargement');
});

test('la politique voyage dans l’adresse de la probe', () => {
  const policy = mergePolicy({ trustedWidgetHosts: ['a.exemple.fr'], dsiAccountEmail: 'inventaire@dsi.gouv.fr', rules: { 'public-link': { enabled: false, severity: 'info' } } });
  const text = encodePolicy(policy);
  assert.match(text, /^[A-Za-z0-9_-]+$/);
  assert.ok(text.length < 1500);
  const back = decodePolicy(text);
  assert.deepEqual(back.trustedWidgetHosts, ['a.exemple.fr']);
  assert.equal(back.rules['public-link'].enabled, false);
  assert.equal(decodePolicy('%%%'), null);
  assert.equal(decodePolicy(''), null);
});

test('snapshot : première vue des alertes et filtre des champs de la probe', () => {
  assert.throws(() => cleanProbeFiche({ docId: '' }));
  assert.throws(() => cleanProbeFiche(null));
  const acked = {};
  const entries = { d: { probe: cleanProbeFiche({ docId: 'd', access: { users: [], publicRole: 'editors' }, extra: 1 }) } };
  const first = buildSnapshot({ entries, policy: DEFAULT_POLICY, acked, now: 'T1' });
  assert.equal(first.added.length, first.alerts.length);
  const second = buildSnapshot({ entries, policy: DEFAULT_POLICY, acked, now: 'T2' });
  assert.equal(second.added.length, 0); assert.equal(second.alerts[0].firstSeen, 'T1');
  assert.equal(mergedFiche(null), null);
});

test('createForm : crée la section et la publie ; le lien se colle ensuite', async () => {
  const doc = makeFakeDoc();
  const b = createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } } });
  await b.prepare();
  const r = await b.createForm();
  assert.deepEqual([r.published, r.needsLink], [true, true]);
  const share = doc.tables.get('_grist_Shares').rows[0];
  assert.ok(JSON.parse(share.options).publish);
  assert.ok(doc.tables.get('_grist_Pages').rows[0].shareRef > 0, 'la page est reliée au partage');
  const section = doc.tables.get('_grist_Views_section').rows[0];
  assert.equal(JSON.parse(section.shareOptions).form, true);
  assert.equal(section.tableRef, doc.tables.get('_grist_Tables').rows.find(r => r.tableId === 'Depots').id, 'le formulaire est sur Depots');
});

test('createForm : idempotent, et les doublons d’avant se retirent sans toucher aux données', async () => {
  const doc = makeFakeDoc();
  const b = createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } } });
  await b.prepare();
  const first = await b.createForm();
  const again = await b.createForm();
  assert.equal(again.created, false); assert.equal(again.sectionRef, first.sectionRef);
  assert.equal(doc.tables.get('_grist_Views_section').rows.length, 1, 'pas de second formulaire');
  // Un doublon créé par une ancienne version : on le simule en recréant une section « form » publiée sur Depots.
  const depotsRef = doc.tables.get('_grist_Tables').rows.find(r => r.tableId === 'Depots').id;
  const dup = doc.applyUserActions([['CreateViewSection', depotsRef, 0, 'form', null, null]]).retValues[0];
  doc.tables.get('_grist_Views_section').rows.find(r => r.id === dup.sectionRef).shareOptions = JSON.stringify({ form: true, publish: true });
  doc.submit('Depots', { DocId: 'x', RecuLe: 'T', Fiche: '{}' });
  // Le lien collé dans les réglages vient du doublon : c'est lui qu'on garde.
  await b.saveSettings({ formLink: `https://g.example/forms/KEY/${dup.sectionRef}` });
  let d = await b.load();
  assert.deepEqual(d.duplicateForms.map(f => f.id), [first.sectionRef]);
  d = await b.removeDuplicateForms();
  assert.deepEqual(d.duplicateForms, []);
  assert.deepEqual(doc.tables.get('_grist_Views_section').rows.map(r => r.id), [dup.sectionRef]);
  assert.equal(doc.tables.get('Depots').rows.length, 1, 'les fiches déposées restent');
  assert.equal(JSON.parse(doc.tables.get('_grist_Shares').rows[0].options).publish, false, 'le partage retiré est dépublié');
});

test('createForm : sans table Depots, une erreur claire', async () => {
  const doc = makeFakeDoc();
  const b = createGristBackend({ grist: { docApi: { fetchTable: async n => doc.fetchTable(n), applyUserActions: async a => doc.applyUserActions(a) } } });
  await assert.rejects(b.createForm(), /Depots/);
});

test('collecteur hors navigateur : même collecte, écrite dans le document de la DSI par l’API', async () => {
  const { parseDocUrl, runCollector } = await import('../console/collector.mjs');
  assert.deepEqual(parseDocUrl('https://g.example/o/dsi/doc/AbC123/p/2'), { api: 'https://g.example/o/dsi/api', docId: 'AbC123' });
  assert.deepEqual(parseDocUrl('https://g.example/doc/AbC123'), { api: 'https://g.example/api', docId: 'AbC123' });
  assert.throws(() => parseDocUrl('https://g.example/'), /doc/);

  // Un faux serveur Grist : le document de la DSI (tables en mémoire) et l'instance à inventorier (jeu de démonstration).
  const doc = makeFakeDoc();
  const seen = [];
  const fetchFn = async (url, init = {}) => {
    seen.push(`${init.method || 'GET'} ${url.replace('https://g.example', '')}`);
    const m = /\/api\/docs\/dsiDoc(\/tables\/([^/]+)\/records|\/apply)/.exec(url);
    if (!m) throw new Error(`appel inattendu ${url}`);
    assert.equal(init.headers.Authorization, 'Bearer cle-dsi');
    if (m[1] === '/apply') { await doc.applyUserActions(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ retValues: [] }) }; }
    try {
      const c = await doc.fetchTable(m[2]);
      return { ok: true, status: 200, json: async () => ({ records: c.id.map((id, i) => ({ id, fields: Object.fromEntries(Object.keys(c).filter(k => k !== 'id').map(k => [k, c[k][i]])) })) }) };
    } catch { return { ok: false, status: 404, json: async () => ({}) }; }
  };
  await assert.rejects(runCollector({ docUrl: 'https://g.example/o/dsi/doc/dsiDoc', key: 'cle-dsi', fetchFn, log() {} }), /pas préparé/);
  const backend = createGristBackend({ grist: { docApi: { fetchTable: n => doc.fetchTable(n), applyUserActions: a => doc.applyUserActions(a) } } });
  await backend.prepare();
  await backend.saveSettings({ gristUrl: 'demo', apiKey: '' });
  const logs = [];
  const data = await runCollector({ docUrl: 'https://g.example/o/dsi/doc/dsiDoc', key: 'cle-dsi', fetchFn, log: m => logs.push(m) });
  assert.equal(data.docs.length, 6);
  assert.ok(logs.some(l => /Collecte terminée : 6 documents/.test(l)));
  assert.ok(seen.every(s => s.includes('/api/docs/dsiDoc')), 'le collecteur n’appelle que le document de la DSI (la démo ne sort pas)');
  await assert.rejects(runCollector({ docUrl: 'https://g.example/o/dsi/doc/dsiDoc', key: '', fetchFn, log() {} }), /DSI_DOC_KEY/);
  await backend.saveSettings({ gristUrl: 'https://grist.exemple.fr' });
  await assert.rejects(runCollector({ docUrl: 'https://g.example/o/dsi/doc/dsiDoc', key: 'cle-dsi', fetchFn, log() {} }), /GRIST_SERVICE_KEY/);
});
