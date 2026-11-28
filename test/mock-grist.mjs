// Un faux Grist pour essayer la probe sans instance : le script grist-plugin-api.js et les routes REST du document, servis par Playwright.
// Les tables de métadonnées sont celles d'un petit document ; applyUserActions sait ajouter des lignes (assez pour les règles du compte).
export const BASE = 'http://localhost:8787/mockgrist/api/docs/docTest99';

export function makeScenario({ owner = true, invited = null, widgets = 'risky', noPeople = false } = {}) {
  const custom = (url, access) => JSON.stringify({ url, access, widgetId: null, mode: 'url', widgetDef: { name: 'Widget', url } });
  const sections = {
    id: [1, 2, 3], parentKey: ['record', 'custom', 'custom'], parentId: [1, 2, 3], tableRef: [1, 1, 1], title: ['', 'Score IA', 'Calendrier'],
    options: ['{}', JSON.stringify({ customView: custom('http://scoring.exemple-startup.io/widget', 'full') }), JSON.stringify({ customView: custom('https://gristlabs.github.io/grist-widget/calendar/index.html', 'read table') })],
  };
  if (widgets === 'none') for (const k of Object.keys(sections)) sections[k] = sections[k].slice(0, 1);
  return {
    owner, invited, noPeople,
    tables: {
      _grist_Views_section: sections,
      _grist_Views: { id: [1, 2, 3], name: ['Candidats', 'Tri', 'Planning'] },
      _grist_Tables: { id: [1, 2], tableId: ['Candidats', 'Postes'] },
      _grist_Tables_column: { id: [1, 2, 3, 4, 5], parentId: [1, 1, 1, 2, 2], colId: ['Nom', 'Poste', 'gristHelper_Display', 'Titre', 'Service'] },
      _grist_ACLResources: { id: [1], tableId: ['*'], colIds: ['*'] },
      _grist_ACLRules: { id: [1], resource: [1], aclFormula: [''], permissionsText: ['+CRUDS'], rulePos: [1], memo: [''], userAttributes: [''] },
      _grist_Shares: { id: [], label: [], options: [] },
    },
  };
}

export function pluginApiSource() {
  return `
window.__applied = [];
window.grist = {
  ready() {},
  docApi: {
    async fetchTable(name) { const t = window.__MOCK.tables[name]; if (!t) throw new Error('table inconnue'); return JSON.parse(JSON.stringify(t)); },
    async getAccessToken() { return { token: 'tok', baseUrl: '${BASE}', ttlMs: 900000 }; },
    async getDocName() { return 'Candidatures stages'; },
    async applyUserActions(actions) {
      window.__applied.push(...actions);
      const temp = new Map();
      for (const [kind, table, rowId, fields] of actions) {
        if (kind !== 'AddRecord') continue;
        const t = window.__MOCK.tables[table];
        const id = Math.max(0, ...t.id) + 1;
        if (rowId < 0) temp.set(rowId, id);
        t.id.push(id);
        for (const k of Object.keys(t)) if (k !== 'id') t[k].push(k in fields ? (k === 'resource' && fields[k] < 0 ? temp.get(fields[k]) : fields[k]) : null);
      }
      return { retValues: [] };
    },
  },
};`;
}

export async function installMock(page, scenario) {
  const state = scenario;
  const posted = [];
  await page.route('https://docs.getgrist.com/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: pluginApiSource() }));
  await page.addInitScript(s => { window.__MOCK = s; }, JSON.parse(JSON.stringify(state)));
  await page.route('**/mockgrist/api/docs/docTest99/**', r => {
    const url = new URL(r.request().url());
    const route = url.pathname.split('docTest99')[1];
    const json = body => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (route === '/usersForViewAs') {
      if (!state.owner || state.noPeople) return r.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
      const users = [{ id: 1, email: 'julie.petit@rh.gouv.fr', name: 'Julie Petit', access: 'owners' }, { id: 2, email: 'stagiaire.ecole@gmail.com', name: 'Stagiaire', access: 'viewers' }];
      if (state.invited) users.push({ id: 3, email: 'inventaire@dsi.gouv.fr', name: 'Compte inventaire', access: state.invited });
      return json({ users, exampleUsers: [] });
    }
    if (route === '/states') return json({ states: [{ n: 41, h: 'abc41' }, { n: 40, h: 'abc40' }] });
    if (route === '/webhooks') return state.owner ? json({ webhooks: [] }) : r.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    if (route === '/snapshots') return json({ snapshots: [{ snapshotId: 'current', lastModified: '2026-11-20T09:00:00.000Z' }] });
    return r.fulfill({ status: 404, body: '{}' });
  });
  return { state, posted };
}
