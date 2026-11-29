// Le fond de la console quand elle est un widget dans un document Grist dédié à la DSI : sans serveur.
// Les fiches, la politique, les alertes vues et les réglages sont des tables de ce document. La collecte par l'API se fait depuis le navigateur de la personne de la DSI.
// `grist` est injecté (le vrai objet, ou un faux dans les essais).
import { buildSnapshot, cleanProbeFiche } from '../../shared/snapshot.js';
import { mergePolicy, DEFAULT_POLICY } from '../../shared/rules.js';
import { collectAll, makeApiFetch, diagnoseConnection } from '../collect.mjs';
import { makeDemoFetch } from '../demo.mjs';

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

const parse = (text, fallback = null) => { try { return JSON.parse(text); } catch { return fallback; } };

export function createGristBackend({ grist, fetchFn = fetch }) {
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

  async function upsertKeyed(name, keyValue, valueColumn, value, rows) {
    const existing = (rows || []).find(r => r.Cle === keyValue);
    if (existing) { if (existing[valueColumn] !== value) await apply([['UpdateRecord', name, existing.id, { [valueColumn]: value }]]); }
    else await apply(bulkAdd(name, [{ Cle: keyValue, [valueColumn]: value }]));
  }

  async function load() {
    const t = await readAll();
    const missing = Object.keys(SCHEMA).filter(k => !t[k]);
    const settings = settingsOf(t.Reglages);
    const policy = mergePolicy(parse(settingsOf(t.Politique).policy, DEFAULT_POLICY));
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
        const fiche = r.Source === 'console' ? raw : cleanProbeFiche(raw);
        if (!fiche.docId) continue;
        (entries[fiche.docId] ||= {})[r.Source === 'console' ? 'console' : 'probe'] = fiche;
      } catch { /* fiche invalide : ignorée */ }
    }
    const snap = buildSnapshot({ entries, policy, acked });
    if (snap.added.length && !missing.length) {
      const now = new Date().toISOString();
      await apply(bulkAdd('Alertes', snap.added.map(Cle => ({ Cle, VueLe: now, Ignoree: '' }))));
    }
    const lastInfo = parse(settings.lastCollect, null);
    const lastCollect = lastInfo?.at || rows.filter(r => r.Source === 'console').map(r => r.RecuLe).sort().pop() || null;
    return {
      mode: 'grist', docs: snap.docs, alerts: snap.alerts, policy, collectedAt: lastCollect, collecting: false, progress: null, error: null,
      demo: settings.gristUrl === 'demo', configured: Boolean(settings.gristUrl),
      // Une clé enregistrée par une version d'avant 0.8 : lisible par tous ceux qui ouvrent ce document, à effacer.
      storedKey: Boolean(settings.apiKey),
      legacyForms: missing.length ? [] : (await legacyForms()).map(r => r.id),
      probeCount: new Set(Object.keys(entries).filter(id => entries[id].probe)).size,
      setup: { missing }, settings, lastCollectInfo: lastInfo, loadedAt: new Date().toISOString(),
    };
  }

  return {
    mode: 'grist',
    load,
    // Crée les tables de la console dans ce document.
    async prepare() {
      const t = await readAll();
      const actions = Object.keys(SCHEMA).filter(k => !t[k]).map(name => ['AddTable', name, SCHEMA[name].map(id => ({ id, type: 'Text' }))]);
      if (actions.length) await apply(actions);
      return load();
    },
    // Crée dans ce document le formulaire de dépôt sur la table Depots (une page, avec ses champs) et le publie.
    // Les actions sont celles de l'éditeur de formulaires de Grist (FormView.ts) : une ligne dans _grist_Shares reliée à la page, puis shareOptions sur la section.
    // La clé qui sert dans l'adresse du formulaire est attribuée par le serveur de Grist (pas par le document) et ne se lit que depuis la page de Grist : la personne copie le lien (Partager) et le colle ici.
    async createForm() {
      const tables = await table('_grist_Tables');
      const depots = (tables || []).find(r => r.tableId === 'Depots');
      if (!depots) throw new Error('table Depots absente');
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
    // Efface la clé qu'une version d'avant 0.8 gardait dans Reglages.
    async forgetStoredKey() {
      const t = await readAll();
      const rows = (t.Reglages || []).filter(r => r.Cle === 'apiKey');
      if (rows.length) await apply([['BulkRemoveRecord', 'Reglages', rows.map(r => r.id)]]);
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
      return load();
    },
    async savePolicy(policy) {
      const t = await readAll();
      await upsertKeyed('Politique', 'policy', 'Valeur', JSON.stringify(mergePolicy(policy)), t.Politique);
      return load();
    },
    async setIgnored(key, ignored) {
      const t = await readAll();
      const row = (t.Alertes || []).find(r => r.Cle === key);
      if (row) await apply([['UpdateRecord', 'Alertes', row.id, { Ignoree: ignored ? '1' : '' }]]);
      return load();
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
      if (!s.gristUrl) throw new Error('config');
      if (s.gristUrl !== 'demo' && !apiKey) throw new Error('key');
      const fetchJson = s.gristUrl === 'demo' ? makeDemoFetch() : makeApiFetch({ baseUrl: s.gristUrl, apiKey, fetchFn });
      const policy = mergePolicy(parse(settingsOf(t.Politique).policy, DEFAULT_POLICY));
      const base = await load();
      const consoleRows = (t.Fiches || []).filter(r => r.Source === 'console');
      const known = consoleRows.map(r => { const f = parse(r.Fiche, {}); return { docId: r.DocId, orgDomain: f.orgDomain || null }; });
      const result = await collectAll(fetchJson, {
        known,
        gristUrl: s.gristUrl === 'demo' ? 'https://grist.exemple.fr' : s.gristUrl, policy,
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
