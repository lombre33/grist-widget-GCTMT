// Le fond de la console quand elle est un widget dans un document Grist dédié à la DSI : sans serveur.
// Les fiches, la politique, les alertes vues et les réglages sont des tables de ce document. La collecte par l'API se fait depuis le navigateur de la personne de la DSI.
// `grist` est injecté (le vrai objet, ou un faux dans les essais).
import { buildSnapshot, cleanProbeFiche } from '../../shared/snapshot.js';
import { mergePolicy, DEFAULT_POLICY } from '../../shared/rules.js';
import { goneStatus } from '../../shared/tracking.js';
import { collectAll, collectDoc, makeApiFetch, makeAnonFetch, checkPublic, diagnoseConnection } from '../collect.mjs';
import { makeDemoFetch } from '../demo.mjs';
import { makeFormulaFetch, planFormulaSetup, REQ_TABLE, KEY_TABLE } from './formula-collect.js';

// Les tables du document. Tout est du texte : la fiche est un JSON, lisible et corrigeable à la main.
// Depots reçoit seule le formulaire public des probes : qui a son lien peut y ajouter des lignes, jamais dans Fiches,
// qui ne garde que la collecte du compte de service. Une ligne de Depots est donc toujours lue comme une fiche de probe.
export const SCHEMA = {
  Fiches: ['DocId', 'Source', 'RecuLe', 'Fiche'],
  Depots: ['DocId', 'RecuLe', 'Fiche'],
  Politique: ['Cle', 'Valeur'],
  Alertes: ['Cle', 'VueLe', 'Ignoree'],
  Reglages: ['Cle', 'Valeur'],
};

// Table facultative, créée par l'écoute en direct (console/listener.mjs) : les changements de structure vus à la seconde, avec leur auteur. Jamais de valeur de cellule.
export const EVENTS_TABLE = 'Evenements';
export const EVENTS_COLUMNS = ['DocId', 'Le', 'Type', 'Auteur', 'Detail'];
const EVENTS_SHOWN = 400;

const parse = (text, fallback = null) => { try { return JSON.parse(text); } catch { return fallback; } };

// Les lignes de Fiches que la console écrit pour un document connu seulement par sa probe : le résultat de la vérification sans clé
// (public ? supprimé ?). Fiches n'est pas ouverte au formulaire : ces lignes viennent toujours de la console.
export const ANON_SOURCE = 'sans-cle';
// L'instance : l'adresse saisie (plan Z, une autre instance), sinon celle du formulaire de dépôt (le Grist de la DSI est celui des agents).
export const instanceOf = s => String(s?.gristUrl || s?.shareOrigin || '').trim();

export function createGristBackend({ grist, fetchFn = fetch, formulaOptions = {} }) {
  const table = async name => {
    try {
      const c = await grist.docApi.fetchTable(name);
      return c.id.map((id, i) => Object.fromEntries(Object.keys(c).map(k => [k, c[k][i]])));
    } catch { return null; }
  };
  const apply = actions => grist.docApi.applyUserActions(actions);
  const bulkAdd = (name, rows) => (rows.length ? [['BulkAddRecord', name, rows.map(() => null), Object.fromEntries(SCHEMA[name].map(c => [c, rows.map(r => r[c] ?? '')]))]] : []);

  async function readAll() {
    const names = Object.keys(SCHEMA);
    const rows = await Promise.all(names.map(table));
    return Object.fromEntries(names.map((n, i) => [n, rows[i]]));
  }

  const settingsOf = rows => Object.fromEntries((rows || []).map(r => [r.Cle, r.Valeur]));

  // Les sections de formulaire publiées sur la table Fiches (versions d'avant Depots) : elles laissent qui a le lien écrire
  // une fausse fiche « collectée ». La console les signale et propose de les dépublier.
  async function legacyForms() {
    const [tables, sections] = await Promise.all([table('_grist_Tables'), table('_grist_Views_section')]);
    const fiches = (tables || []).find(r => r.tableId === 'Fiches');
    if (!fiches) return [];
    return (sections || []).filter(r => r.tableRef === fiches.id && r.parentKey === 'form' && parse(r.shareOptions, {})?.publish);
  }

  // Les formulaires (sections « form ») posés sur Depots, avec leur page : pour ne pas en recréer un, et repérer les doublons.
  async function depotsForms() {
    const [tables, sections, pages, views] = await Promise.all([table('_grist_Tables'), table('_grist_Views_section'), table('_grist_Pages'), table('_grist_Views')]);
    const depots = (tables || []).find(r => r.tableId === 'Depots');
    if (!depots) return [];
    return (sections || []).filter(r => r.tableRef === depots.id && r.parentKey === 'form').map(r => {
      const page = (pages || []).find(p => p.viewRef === r.parentId);
      const view = (views || []).find(v => v.id === r.parentId);
      const viewSections = (sections || []).filter(x => x.parentId === r.parentId);
      return { id: r.id, viewRef: r.parentId, pageId: page?.id ?? null, shareRef: page?.shareRef || null, name: view?.name || '', published: Boolean(parse(r.shareOptions, {})?.publish), alone: viewSections.length === 1 };
    }).sort((a, b) => a.id - b.id);
  }

  // Les pages de formulaire Depots en trop : toutes sauf celle du lien enregistré dans Reglages (…/forms/<clé>/<section>), ou la plus ancienne.
  // On ne retire qu'une page qui ne contient que ce formulaire : aucune donnée n'est touchée (les lignes restent dans Depots).
  async function duplicateForms(settings) {
    const forms = await depotsForms();
    if (forms.length < 2) return [];
    const linked = Number(/\/forms\/[^/]+\/(\d+)/.exec(settings?.formLink || '')?.[1]) || null;
    const keep = forms.find(f => f.id === linked) || forms.find(f => f.published) || forms[0];
    return forms.filter(f => f !== keep && f.alone);
  }

  // Ranger le document de la DSI : la barre de gauche ne garde que la page de la console et le formulaire de dépôt utilisé.
  // Les tables restent toutes (Données brutes) ; on retire seulement des PAGES : celles des tables de la console, les anciens formulaires sur Fiches
  // une fois dépubliés, les formulaires Depots en double, et Table1 si Grist l'a créée vide. Jamais une page qui porte un widget personnalisé.
  async function tidyPlan(settings) {
    const [tables, sections, views, pages] = await Promise.all([table('_grist_Tables'), table('_grist_Views_section'), table('_grist_Views'), table('_grist_Pages')]);
    if (!tables || !sections) return { pages: [], tables: [] };
    const ours = new Set([...Object.keys(SCHEMA), EVENTS_TABLE].map(n => tables.find(r => r.tableId === n)?.id).filter(Boolean));
    const dups = new Set((await duplicateForms(settings)).map(f => f.viewRef));
    const t1 = tables.find(r => r.tableId === 'Table1');
    let t1Empty = false;
    if (t1) { const c = await table('Table1'); t1Empty = Array.isArray(c) && c.length === 0; }
    const out = [];
    for (const v of views || []) {
      const secs = sections.filter(x => x.parentId === v.id);
      if (!secs.length || !(pages || []).some(pg => pg.viewRef === v.id)) continue;
      if (secs.some(x => x.parentKey === 'custom')) continue;
      const onOurs = secs.every(x => ours.has(x.tableRef) || (t1Empty && x.tableRef === t1.id));
      if (!onOurs) continue;
      const form = secs.find(x => x.parentKey === 'form');
      if (form) {
        const published = Boolean(parse(form.shareOptions, {})?.publish);
        const onFiches = tables.find(r => r.id === form.tableRef)?.tableId === 'Fiches';
        if (dups.has(v.id) || (onFiches && !published)) out.push({ viewRef: v.id, name: v.name, reason: dups.has(v.id) ? 'duplicate' : 'oldForm' });
        continue;
      }
      out.push({ viewRef: v.id, name: v.name, reason: secs.some(x => t1Empty && x.tableRef === t1.id) ? 'table1' : 'raw' });
    }
    // Les tables à supprimer (et pas seulement à cacher) : Table1 si Grist l'a créée vide et que rien ne s'en sert, et les copies vides des tables
    // de la console que Grist numérote quand une table est recréée (Depots2, Fiches2…). Une copie qui contient des lignes n'est jamais supprimée.
    const drop = [];
    if (t1Empty && !(sections || []).some(x => x.tableRef === t1.id && !out.some(o => o.viewRef === x.parentId))) drop.push('Table1');
    const COPY = new RegExp(`^(${[...Object.keys(SCHEMA), EVENTS_TABLE].join('|')})\\d+$`);
    for (const r of tables) {
      if (!COPY.test(r.tableId)) continue;
      const rows = await table(r.tableId);
      if (Array.isArray(rows) && rows.length === 0 && !(sections || []).some(x => x.tableRef === r.id && x.parentKey === 'custom')) drop.push(r.tableId);
    }
    // Leurs pages partent avec elles : on ne les compte pas deux fois.
    const dropRefs = new Set(tables.filter(r => drop.includes(r.tableId)).map(r => r.id));
    for (const v of views || []) {
      const secs = sections.filter(x => x.parentId === v.id);
      if (secs.length && secs.every(x => dropRefs.has(x.tableRef)) && !out.some(o => o.viewRef === v.id) && (pages || []).some(pg => pg.viewRef === v.id)) out.push({ viewRef: v.id, name: v.name, reason: 'copy' });
    }
    return { pages: out, tables: drop };
  }

  async function upsertKeyed(name, keyValue, valueColumn, value, rows) {
    const existing = (rows || []).find(r => r.Cle === keyValue);
    if (existing) { if (existing[valueColumn] !== value) await apply([['UpdateRecord', name, existing.id, { [valueColumn]: value }]]); }
    else await apply(bulkAdd(name, [{ Cle: keyValue, [valueColumn]: value }]));
  }

  async function load() {
    const t = await readAll();
    const events = await table(EVENTS_TABLE);
    const missing = Object.keys(SCHEMA).filter(k => !t[k]);
    const settings = settingsOf(t.Reglages);
    const stored = mergePolicy(parse(settingsOf(t.Politique).policy, DEFAULT_POLICY));
    // Sans le compte d'inventaire (réglage par défaut), son adresse ne sert nulle part : ni dans les règles, ni dans l'adresse des probes.
    const accountMode = settings.accountMode === 'on';
    const policy = accountMode ? stored : { ...stored, dsiAccountEmail: '' };
    const acked = {};
    for (const r of t.Alertes || []) acked[r.Cle] = { firstSeen: r.VueLe, ignored: r.Ignoree === '1' };

    // La fiche la plus récente de chaque document et de chaque source.
    const entries = {};
    const rows = [...(t.Fiches || []), ...(t.Depots || []).map(r => ({ ...r, Source: 'probe' }))]
      .sort((a, b) => String(a.RecuLe).localeCompare(String(b.RecuLe)));
    for (const r of rows) {
      const raw = parse(r.Fiche);
      if (!raw) continue;
      try {
        const kind = r.Source === 'console' ? 'console' : r.Source === ANON_SOURCE ? 'anon' : 'probe';
        const fiche = kind === 'probe' ? cleanProbeFiche(raw) : raw;
        if (!fiche.docId) continue;
        (entries[fiche.docId] ||= {})[kind] = fiche;
      } catch { /* fiche invalide : ignorée */ }
    }
    // Les événements de l'écoute en direct : les plus récents, rattachés à leur document.
    const recent = (events || []).slice().sort((a, b) => String(b.Le).localeCompare(String(a.Le))).slice(0, EVENTS_SHOWN);
    for (const e of recent) {
      const entry = entries[e.DocId];
      if (!entry) continue;
      (entry.events ||= []).push({ at: e.Le, type: e.Type, by: e.Auteur || '', detail: e.Detail || '' });
    }
    const snap = buildSnapshot({ entries, policy, acked });
    if (snap.added.length && !missing.length) {
      const now = new Date().toISOString();
      await apply(bulkAdd('Alertes', snap.added.map(Cle => ({ Cle, VueLe: now, Ignoree: '' }))));
    }
    const lastInfo = parse(settings.lastCollect, null);
    const lastCollect = lastInfo?.at || rows.filter(r => r.Source === 'console').map(r => r.RecuLe).sort().pop() || null;
    const instance = instanceOf(settings);
    return {
      mode: 'grist', docs: snap.docs, alerts: snap.alerts, policy, collectedAt: lastCollect, collecting: false, progress: null, error: null,
      demo: settings.gristUrl === 'demo', configured: Boolean(instance), instance,
      // Le compte d'inventaire (plan Z, hors Grist) : coupé par défaut. Sans lui, la probe ne demande ni règles ni invitation.
      accountMode, storedAccountEmail: stored.dsiAccountEmail || '',
      // Une clé enregistrée par une version d'avant 0.8 : lisible par tous ceux qui ouvrent ce document, à effacer.
      storedKey: Boolean(settings.apiKey),
      legacyForms: missing.length ? [] : (await legacyForms()).map(r => r.id),
      duplicateForms: missing.length ? [] : (await duplicateForms(settings)).map(f => ({ id: f.id, name: f.name })),
      tidy: missing.length ? { pages: [], tables: [] } : await tidyPlan(settings),
      probeCount: new Set(Object.keys(entries).filter(id => entries[id].probe)).size,
      setup: { missing }, settings, lastCollectInfo: lastInfo, loadedAt: new Date().toISOString(),
      listening: Boolean(events), lastPublicCheck: parse(settings.lastPublicCheck, null),
      // Collecte par formule (option A) : { since, by } quand elle est installée. La clé n'est jamais relue ici.
      formulaCollect: parse(settings.formulaCollect, null),
    };
  }

  // La source des appels avec la clé : la clé saisie pour la session (appel direct, option D), sinon la formule du document (option A).
  const keyedFetch = (s, apiKey) => {
    if (apiKey) return makeApiFetch({ baseUrl: instanceOf(s), apiKey, fetchFn });
    if (parse(s.formulaCollect, null)) return makeFormulaFetch({ docApi: grist.docApi, ...formulaOptions });
    return null;
  };

  // Les fiches « console » : une par document, avec la ligne où elle est rangée.
  async function consoleFiches() {
    const t = await readAll();
    return { t, rows: (t.Fiches || []).filter(r => r.Source === 'console').map(r => ({ row: r, fiche: parse(r.Fiche) })).filter(x => x.fiche?.docId) };
  }

  return {
    mode: 'grist',
    load,
    // Crée les tables de la console dans ce document.
    async prepare() {
      const t = await readAll();
      const actions = Object.keys(SCHEMA).filter(k => !t[k]).map(name => ['AddTable', name, SCHEMA[name].map(id => ({ id, type: 'Text' }))]);
      if (actions.length) await apply(actions);
      // Les pages que Grist ajoute pour chaque nouvelle table encombrent la barre : on les retire (les tables restent dans Données brutes).
      if (actions.length) await this.tidy({ quiet: true });
      return load();
    },
    // Retire les pages en trop (voir tidyPlan). Les partages des formulaires retirés sont dépubliés d'abord.
    async tidy({ quiet = false } = {}) {
      const t = await readAll();
      const settings = settingsOf(t.Reglages);
      const dups = await duplicateForms(settings);
      const plan = await tidyPlan(settings);
      const actions = [];
      for (const f of dups) if (f.shareRef) actions.push(['UpdateRecord', '_grist_Shares', f.shareRef, { options: JSON.stringify({ publish: false }) }]);
      for (const pg of plan.pages) actions.push(['RemoveRecord', '_grist_Views', pg.viewRef]);
      for (const name of plan.tables) actions.push(['RemoveTable', name]);
      if (actions.length) await apply(actions);
      return quiet ? null : load();
    },
    // Crée dans ce document le formulaire de dépôt sur la table Depots (une page, avec ses champs) et le publie.
    // Les actions sont celles de l'éditeur de formulaires de Grist (FormView.ts) : une ligne dans _grist_Shares reliée à la page, puis shareOptions sur la section.
    // La clé qui sert dans l'adresse du formulaire est attribuée par le serveur de Grist (pas par le document) et ne se lit que depuis la page de Grist : la personne copie le lien (Partager) et le colle ici.
    // Idempotent : si un formulaire publié existe déjà sur Depots, il est gardé tel quel (aucune page de plus).
    async createForm() {
      const tables = await table('_grist_Tables');
      const depots = (tables || []).find(r => r.tableId === 'Depots');
      if (!depots) throw new Error('table Depots absente');
      const existing = (await depotsForms()).filter(f => f.published);
      if (existing.length) return { created: false, existing: true, published: true, needsLink: true, sectionRef: existing[0].id };
      const created = await apply([['CreateViewSection', depots.id, 0, 'form', null, null]]);
      const { sectionRef, viewRef } = created?.retValues?.[0] || {};
      if (!sectionRef) throw new Error('Grist n’a pas rendu la section du formulaire');
      const pages = await table('_grist_Pages');
      const page = (pages || []).find(r => r.viewRef === viewRef);
      if (!page) throw new Error('page du formulaire introuvable');
      const share = await apply([['AddRecord', '_grist_Shares', null, { linkId: globalThis.crypto.randomUUID(), options: JSON.stringify({ publish: true }) }]]);
      const shareRef = share?.retValues?.[0];
      if (!shareRef) throw new Error('Grist n’a pas rendu le partage');
      await apply([
        ['UpdateRecord', '_grist_Pages', page.id, { shareRef }],
        ['UpdateRecord', '_grist_Views_section', sectionRef, { shareOptions: JSON.stringify({ form: true, publish: true }) }],
        ['UpdateRecord', '_grist_Views', viewRef, { name: 'Dépôt des fiches' }],
      ]);
      return { created: true, published: true, needsLink: true, sectionRef };
    },
    // La clé du compte de service n'est jamais enregistrée ici (voir collect).
    async saveSettings(values) {
      const t = await readAll();
      for (const [k, v] of Object.entries(values)) if (k !== 'apiKey') await upsertKeyed('Reglages', k, 'Valeur', String(v ?? ''), t.Reglages);
      return load();
    },
    // La clé qu'une version d'avant 0.8 gardait dans Reglages : lue pour être copiée avant l'effacement.
    async readStoredKey() {
      const t = await readAll();
      return (t.Reglages || []).find(r => r.Cle === 'apiKey')?.Valeur || '';
    },
    // Efface la clé qu'une version d'avant 0.8 gardait dans Reglages.
    async forgetStoredKey() {
      const t = await readAll();
      const rows = (t.Reglages || []).filter(r => r.Cle === 'apiKey');
      if (rows.length) await apply([['BulkRemoveRecord', 'Reglages', rows.map(r => r.id)]]);
      return load();
    },
    // Retire les pages de formulaire Depots en double (créées deux fois par une version d'avant 0.10). Leur partage est dépublié d'abord.
    async removeDuplicateForms() {
      const t = await readAll();
      const dups = await duplicateForms(settingsOf(t.Reglages));
      const actions = [];
      for (const f of dups) {
        if (f.shareRef) actions.push(['UpdateRecord', '_grist_Shares', f.shareRef, { options: JSON.stringify({ publish: false }) }]);
        actions.push(['RemoveRecord', '_grist_Views', f.viewRef]);
      }
      if (actions.length) await apply(actions);
      return load();
    },
    // Dépublie les anciens formulaires sur Fiches. Les probes qui y déposaient doivent recevoir la nouvelle adresse.
    async unpublishLegacyForms() {
      const forms = await legacyForms();
      const pages = (await table('_grist_Pages')) || [];
      const actions = [];
      for (const f of forms) {
        actions.push(['UpdateRecord', '_grist_Views_section', f.id, { shareOptions: JSON.stringify({ form: true, publish: false }) }]);
        const page = pages.find(p => p.viewRef === f.parentId);
        if (page?.shareRef) actions.push(['UpdateRecord', '_grist_Shares', page.shareRef, { options: JSON.stringify({ publish: false }) }]);
      }
      if (actions.length) await apply(actions);
      // La page de l'ancien formulaire ne sert plus : elle part avec (les fiches restent dans la table Fiches).
      await this.tidy({ quiet: true });
      return load();
    },
    async savePolicy(policy) {
      const t = await readAll();
      const s = settingsOf(t.Reglages);
      const next = mergePolicy(policy);
      // Compte coupé : l'adresse enregistrée est gardée telle quelle (elle resservira si on rallume le compte).
      if (s.accountMode !== 'on') next.dsiAccountEmail = mergePolicy(parse(settingsOf(t.Politique).policy, DEFAULT_POLICY)).dsiAccountEmail || '';
      await upsertKeyed('Politique', 'policy', 'Valeur', JSON.stringify(next), t.Politique);
      return load();
    },
    async setIgnored(key, ignored) {
      const t = await readAll();
      const row = (t.Alertes || []).find(r => r.Cle === key);
      if (row) await apply([['UpdateRecord', 'Alertes', row.id, { Ignoree: ignored ? '1' : '' }]]);
      return load();
    },
    // La vérification anonyme de l'accès public, sans clé : possible depuis le navigateur (Grist répond aux appels anonymes de tous les sites).
    // Pour chaque document suivi : son niveau public (lecture, écriture) et sa suppression définitive (404). Seuls les changements sont écrits.
    // Un document privé mis à la corbeille rend encore 403 : la corbeille reste vue par la collecte.
    async checkPublicAll({ now = new Date().toISOString() } = {}) {
      const { t, rows } = await consoleFiches();
      const s = settingsOf(t.Reglages);
      const base = instanceOf(s);
      // Les documents connus seulement par leur probe : vérifiés aussi, le résultat va dans une ligne « sans clé » de Fiches.
      const known = new Set(rows.map(x => x.fiche.docId));
      const anonRows = new Map((t.Fiches || []).filter(r => r.Source === ANON_SOURCE).map(r => [r.DocId, { row: r, fiche: parse(r.Fiche, null) }]));
      const probeOnly = new Map();
      for (const r of [...(t.Depots || []), ...(t.Fiches || []).filter(x => x.Source !== 'console' && x.Source !== ANON_SOURCE)]) {
        const f = parse(r.Fiche, null);
        if (f?.docId && !known.has(f.docId)) probeOnly.set(f.docId, { docId: f.docId, orgDomain: f.orgDomain || null });
      }
      if (!base || s.gristUrl === 'demo' || (!rows.length && !probeOnly.size)) return { checked: 0, changed: 0 };
      const anonFetch = makeAnonFetch({ baseUrl: base, fetchFn });
      const actions = []; const fresh = [];
      let checked = 0;
      for (const { row, fiche } of rows) {
        if (fiche.gone && fiche.gone.status !== 'seen') continue;
        const pub = await checkPublic(anonFetch, { docId: fiche.docId, orgDomain: fiche.orgDomain }, now);
        if (!pub || pub.state === 'unknown') continue;
        checked++;
        const before = fiche.publicAccess || {};
        const next = { ...fiche, publicAccess: pub };
        // 404 sans clé : le document n'existe plus (ou, public, il est à la corbeille). La collecte suivante dira lequel.
        if (pub.state === 'gone') next.gone = { status: fiche.publicAccess?.state === 'public' ? 'missing' : 'deleted', since: now, checkedAt: now, via: 'anonymous' };
        if (before.state === pub.state && before.role === pub.role && pub.state !== 'gone') continue;
        actions.push(['UpdateRecord', 'Fiches', row.id, { Fiche: JSON.stringify(next) }]);
      }
      for (const doc of probeOnly.values()) {
        const prev = anonRows.get(doc.docId);
        const old = prev?.fiche || null;
        if (old?.gone?.status === 'deleted') continue;
        const pub = await checkPublic(anonFetch, doc, now);
        if (!pub || pub.state === 'unknown') continue;
        checked++;
        const wasPublic = old?.publicAccess?.state === 'public';
        const next = { docId: doc.docId, orgDomain: doc.orgDomain, publicAccess: pub };
        if (pub.state === 'gone') next.gone = { status: wasPublic ? 'missing' : 'deleted', since: old?.gone?.since || now, checkedAt: now, via: 'anonymous' };
        if (old && old.publicAccess?.state === pub.state && old.publicAccess?.role === pub.role && Boolean(old.gone) === Boolean(next.gone)) continue;
        const value = { RecuLe: now, Fiche: JSON.stringify(next) };
        if (prev) actions.push(['UpdateRecord', 'Fiches', prev.row.id, value]); else fresh.push({ DocId: doc.docId, Source: ANON_SOURCE, ...value });
      }
      if (actions.length || fresh.length) await apply([...actions, ...bulkAdd('Fiches', fresh)]);
      await upsertKeyed('Reglages', 'lastPublicCheck', 'Valeur', JSON.stringify({ at: now, checked, changed: actions.length + fresh.length }), t.Reglages);
      return { checked, changed: actions.length + fresh.length };
    },
    // La collecte d'un seul document (l'écoute en direct l'appelle après un changement de structure ou une déconnexion).
    async collectOne(docId, { apiKey } = {}) {
      const { t, rows } = await consoleFiches();
      const s = settingsOf(t.Reglages);
      const fetchJson = instanceOf(s) ? keyedFetch(s, apiKey) : null;
      if (!fetchJson) throw new Error('config');
      const anonFetch = makeAnonFetch({ baseUrl: instanceOf(s), fetchFn });
      const known = rows.find(x => x.fiche.docId === docId);
      const prefix = known?.fiche.orgDomain ? `/o/${encodeURIComponent(known.fiche.orgDomain)}` : '';
      const now = new Date().toISOString();
      let doc;
      try { doc = await fetchJson(`${prefix}/api/docs/${encodeURIComponent(docId)}`); } catch (error) {
        if (error.network || !known) throw error;
        // Comme la collecte : c'est la réponse de /states qui distingue la corbeille (« Document is deleted ») de la suppression.
        let stateError = error;
        try { await fetchJson(`${prefix}/api/docs/${encodeURIComponent(docId)}/states`); stateError = null; } catch (e) { stateError = e; }
        if (!stateError || stateError.network) throw error;
        const status = goneStatus(stateError);
        const old = known.fiche;
        await apply([['UpdateRecord', 'Fiches', known.row.id, { Fiche: JSON.stringify({ ...old, gone: { status, since: old.gone?.status === status ? old.gone.since : now, checkedAt: now } }) }]]);
        return { docId, gone: status };
      }
      const accountEmail = await fetchJson('/api/profile/user').then(u => u?.email || null).catch(() => null);
      const org = doc.workspace?.org || {};
      const fiche = await collectDoc(fetchJson, { doc, workspace: doc.workspace || {}, org, gristUrl: instanceOf(s), accountEmail, anonFetch });
      const value = { RecuLe: now, Fiche: JSON.stringify(fiche) };
      await apply(known ? [['UpdateRecord', 'Fiches', known.row.id, value]] : bulkAdd('Fiches', [{ DocId: docId, Source: 'console', ...value }]));
      return { docId, fiche };
    },
    // Ajoute des événements de l'écoute en direct (crée la table au premier).
    async addEvents(list) {
      if (!list?.length) return;
      if (!(await table(EVENTS_TABLE))) await apply([['AddTable', EVENTS_TABLE, EVENTS_COLUMNS.map(id => ({ id, type: 'Text' }))]]);
      await apply([['BulkAddRecord', EVENTS_TABLE, list.map(() => null), Object.fromEntries(EVENTS_COLUMNS.map(c => [c, list.map(e => String(e[c] ?? ''))]))]]);
    },
    // Le compte d'inventaire (plan Z) : allumé avec son adresse, ou coupé. Coupé, l'adresse reste enregistrée mais ne sert plus.
    async setAccountMode({ on, email } = {}) {
      const t = await readAll();
      await upsertKeyed('Reglages', 'accountMode', 'Valeur', on ? 'on' : '', t.Reglages);
      if (on && typeof email === 'string') {
        const stored = mergePolicy(parse(settingsOf(t.Politique).policy, DEFAULT_POLICY));
        await upsertKeyed('Politique', 'policy', 'Valeur', JSON.stringify({ ...stored, dsiAccountEmail: email.trim() }), t.Politique);
      }
      return load();
    },
    // Option A : installe la collecte par formule (tables Requetes et CleInventaire, règles d'accès, clé). Réservé aux propriétaires du document.
    async enableFormulaCollect({ apiKey, by = '' } = {}) {
      const t = await readAll();
      const s = settingsOf(t.Reglages);
      if (!instanceOf(s) || s.gristUrl === 'demo') throw new Error('config');
      const tables = ((await table('_grist_Tables')) || []).map(r => r.tableId);
      const tableRef = ((await table('_grist_Tables')) || []).find(r => r.tableId === REQ_TABLE)?.id;
      const columns = tableRef ? ((await table('_grist_Tables_column')) || []).filter(c => c.parentId === tableRef) : [];
      const resources = (await table('_grist_ACLResources')) || [];
      const rules = (await table('_grist_ACLRules')) || [];
      const keyRows = tables.includes(KEY_TABLE) ? ((await table(KEY_TABLE)) || []).map(r => r.id) : [];
      const actions = planFormulaSetup({ gristUrl: instanceOf(s), apiKey: apiKey || null, tables, columns, resources, rules, keyRows });
      // Tout part en une fois : un changement de règles fait recharger le document (et le widget) par Grist, une deuxième écriture serait perdue.
      const flag = JSON.stringify({ since: new Date().toISOString(), by });
      const row = (t.Reglages || []).find(r => r.Cle === 'formulaCollect');
      actions.push(...(row ? [['UpdateRecord', 'Reglages', row.id, { Valeur: flag }]] : bulkAdd('Reglages', [{ Cle: 'formulaCollect', Valeur: flag }])));
      await apply(actions);
      return load();
    },
    // Retire la clé du document et arrête la collecte par formule (les tables restent, vides).
    async disableFormulaCollect() {
      const t = await readAll();
      const keyRows = ((await table(KEY_TABLE)) || []).map(r => r.id);
      const reqRows = ((await table(REQ_TABLE)) || []).map(r => r.id);
      const actions = [];
      if (keyRows.length) actions.push(['BulkRemoveRecord', KEY_TABLE, keyRows]);
      if (reqRows.length) actions.push(['BulkRemoveRecord', REQ_TABLE, reqRows]);
      const flag = (t.Reglages || []).filter(r => r.Cle === 'formulaCollect').map(r => r.id);
      if (flag.length) actions.push(['BulkRemoveRecord', 'Reglages', flag]);
      if (actions.length) await apply(actions);
      return load();
    },
    // « Tester » pour l'option A : un appel par la formule. kind : ok | network (avec formula: disabled | nokey | …) | auth | http.
    async testFormulaCollect() {
      const r = await diagnoseConnection(makeFormulaFetch({ docApi: grist.docApi, ...formulaOptions }));
      return r;
    },
    // Essaie l'adresse et la clé saisies (pas encore enregistrées) et dit ce qui bloque.
    async testConnection({ gristUrl, apiKey }) {
      return diagnoseConnection(makeApiFetch({ baseUrl: gristUrl, apiKey, fetchFn }));
    },
    // Collecte par l'API : l'instance est dans « Reglages » ; la clé du compte de service est donnée à chaque fois
    // (saisie pour la session dans la console, variable d'environnement pour le collecteur) et n'est jamais écrite dans le document.
    // « demo » : le jeu de démonstration.
    async collect(onChange, { apiKey } = {}) {
      const t = await readAll();
      const s = settingsOf(t.Reglages);
      if (!instanceOf(s)) throw new Error('config');
      const fetchJson = s.gristUrl === 'demo' ? makeDemoFetch() : keyedFetch(s, apiKey);
      if (!fetchJson) throw new Error('key');
      const base = await load();
      const policy = base.policy;
      const consoleRows = (t.Fiches || []).filter(r => r.Source === 'console');
      const known = consoleRows.map(r => { const f = parse(r.Fiche, {}); return { docId: r.DocId, orgDomain: f.orgDomain || null }; });
      const anonFetch = s.gristUrl === 'demo' ? null : makeAnonFetch({ baseUrl: instanceOf(s), fetchFn });
      const result = await collectAll(fetchJson, {
        known, anonFetch,
        gristUrl: s.gristUrl === 'demo' ? 'https://grist.exemple.fr' : instanceOf(s), policy,
        onProgress: (done, total) => onChange?.({ ...base, collecting: true, progress: { done, total } }),
      });
      // Une ligne par document pour la source « console » : on met à jour la ligne existante, on ajoute les autres.
      const existing = new Map(consoleRows.map(r => [r.DocId, r.id]));
      const actions = []; const fresh = [];
      for (const f of result.docs) {
        const row = { DocId: f.docId, Source: 'console', RecuLe: result.collectedAt, Fiche: JSON.stringify(f) };
        if (existing.has(f.docId)) actions.push(['UpdateRecord', 'Fiches', existing.get(f.docId), { RecuLe: row.RecuLe, Fiche: row.Fiche }]); else fresh.push(row);
      }
      // Les documents que la collecte ne voit plus : la fiche garde la dernière vue (RecuLe inchangé) et note pourquoi (corbeille, supprimé, accès retiré).
      for (const g of result.gone) {
        const row = consoleRows.find(r => r.DocId === g.docId);
        const old = row && parse(row.Fiche);
        if (!old) continue;
        const gone = { status: g.status, since: old.gone?.status === g.status ? old.gone.since : result.collectedAt, checkedAt: result.collectedAt };
        actions.push(['UpdateRecord', 'Fiches', row.id, { Fiche: JSON.stringify({ ...old, gone }) }]);
      }
      await apply([...actions, ...bulkAdd('Fiches', fresh)]);
      await upsertKeyed('Reglages', 'lastCollect', 'Valeur', JSON.stringify({ at: result.collectedAt, complete: result.complete, docs: result.docs.length, gone: result.gone.length, account: result.accountEmail || '' }), t.Reglages);
      const done = await load();
      onChange?.(done);
      return done;
    },
  };
}
