// Jeu de démonstration : imite les réponses de l'API REST de Grist pour une petite instance fictive.
// Sert à voir la console sans clé (DEMO=1) et aux essais (test/collect.test.mjs). Aucun nom réel.

const days = n => new Date(Date.now() - n * 864e5).toISOString();
const cv = obj => JSON.stringify({ customView: JSON.stringify(obj) });

const ORGS = [
  { id: 1, name: 'Direction des achats', domain: 'achats' },
  { id: 2, name: 'Service RH', domain: 'rh' },
];

const WORKSPACES = {
  1: [
    { id: 11, name: 'Marchés', docs: [
      { id: 'docMarches01', name: 'Suivi des marchés 2026', updatedAt: days(1) },
      { id: 'docFourni02', name: 'Annuaire fournisseurs', updatedAt: days(12) },
    ] },
    { id: 12, name: 'Archives', docs: [
      { id: 'docArchive03', name: 'Inventaire 2023', updatedAt: days(420) },
    ] },
  ],
  2: [
    { id: 21, name: 'Recrutement', docs: [
      { id: 'docRecrut04', name: 'Candidatures stages', updatedAt: days(3) },
      { id: 'docPlanning05', name: 'Planning entretiens', updatedAt: days(0) },
    ] },
    { id: 22, name: 'Formation', docs: [
      { id: 'docForm06', name: 'Catalogue formations', updatedAt: days(40) },
    ] },
  ],
};

// Les deux règles que la probe pose pour le compte d'inventaire (probe/acl.js), sur les ressources données.
const ACCOUNT = 'inventaire@dsi.gouv.fr';
const MARK = 'Ground Control : compte d’inventaire';
function blind(acl, extraTargets = []) {
  const resources = [...acl.resources, { id: 90, tableId: '*', colIds: '*' }, { id: 91, tableId: '*SPECIAL', colIds: 'AccessRules' }];
  const rules = [...acl.rules,
    ...[90, ...extraTargets].map((resource, i) => ({ id: 90 + i, resource, aclFormula: `user.Email == '${ACCOUNT}' and rec.id > 0`, permissionsText: '-R', rulePos: 0, memo: MARK })),
    { id: 99, resource: 91, aclFormula: `user.Email == '${ACCOUNT}'`, permissionsText: '+R', rulePos: 1, memo: MARK }];
  return { resources, rules };
}

const user = (email, name, access, parentAccess = null, isMember = true) => ({ id: email.length, email, name, access, parentAccess, isMember });

const DOCS = {
  docMarches01: {
    access: { maxInheritedRole: 'owners', users: [
      user('claire.martin@achats.gouv.fr', 'Claire Martin', 'owners'),
      user('paul.durand@achats.gouv.fr', 'Paul Durand', null, 'editors'),
      user('inventaire@dsi.gouv.fr', 'Compte inventaire DSI', 'viewers'),
    ] },
    tables: ['Marches', 'Lots', 'Fournisseurs'],
    views: [{ id: 1, name: 'Tableau de bord' }, { id: 2, name: 'Lots' }],
    sections: [
      { id: 10, parentId: 1, parentKey: 'record', tableRef: 1, title: '' },
      { id: 11, parentId: 1, parentKey: 'custom', tableRef: 1, title: 'Carte des marchés', options: cv({ mode: 'url', url: 'https://gristlabs.github.io/grist-widget/map/index.html', access: 'read table', widgetId: '@gristlabs/widget-map' }) },
      { id: 12, parentId: 2, parentKey: 'custom', tableRef: 2, title: 'Publipostage+', options: cv({ mode: 'url', url: 'https://lombre33.github.io/publipostageGrist/index.html', access: 'full' }) },
    ],
    acl: blind({ resources: [{ id: 2, tableId: 'Fournisseurs', colIds: 'IBAN' }], rules: [
      { id: 1, resource: 2, aclFormula: 'user.Access != OWNER', permissionsText: '-R', rulePos: 1, memo: 'IBAN masqué' },
    ] }, [2]),
    shares: [],
    n: 1840,
  },
  docFourni02: {
    access: { maxInheritedRole: 'owners', users: [
      user('marc.leroy@achats.gouv.fr', 'Marc Leroy', 'owners'),
      user('sophie.bernard@achats.gouv.fr', 'Sophie Bernard', 'owners'),
      user('contact@cabinet-conseil.fr', 'Cabinet Conseil', 'editors', null, false),
      user('everyone@getgrist.com', 'Public', 'viewers'),
      user('inventaire@dsi.gouv.fr', 'Compte inventaire DSI', 'viewers'),
    ] },
    tables: ['Fournisseurs', 'Contacts'],
    views: [{ id: 1, name: 'Fournisseurs' }],
    sections: [
      { id: 20, parentId: 1, parentKey: 'custom', tableRef: 1, title: 'Export Excel', options: cv({ mode: 'url', url: 'https://cdn.jsdelivr.net/gh/un-auteur/widget-export/index.html', access: 'full' }) },
    ],
    acl: blind({ resources: [], rules: [] }),
    shares: [{ id: 1, label: 'Formulaire de référencement', options: JSON.stringify({ publish: true }) }],
    n: 312,
  },
  docArchive03: {
    access: { maxInheritedRole: 'owners', users: [
      user('ancien.agent@achats.gouv.fr', 'Ancien Agent', 'owners'),
      user('inventaire@dsi.gouv.fr', 'Compte inventaire DSI', 'viewers'),
    ] },
    tables: ['Inventaire'],
    views: [{ id: 1, name: 'Inventaire' }],
    sections: [],
    acl: blind({ resources: [], rules: [] }),
    shares: [],
    n: 95,
  },
  docRecrut04: {
    access: { maxInheritedRole: 'owners', users: [
      user('julie.petit@rh.gouv.fr', 'Julie Petit', 'owners'),
      user('nadia.roux@rh.gouv.fr', 'Nadia Roux', 'owners'),
      user('stagiaire.ecole@gmail.com', 'Stagiaire', 'viewers', null, false),
      user('inventaire@dsi.gouv.fr', 'Compte inventaire DSI', 'viewers'),
    ] },
    tables: ['Candidats', 'Offres', 'Entretiens'],
    views: [{ id: 1, name: 'Candidats' }, { id: 2, name: 'Tri' }],
    sections: [
      { id: 30, parentId: 2, parentKey: 'custom', tableRef: 1, title: 'Score IA', options: cv({ mode: 'url', url: 'http://scoring.exemple-startup.io/widget', access: 'full' }) },
      { id: 31, parentId: 1, parentKey: 'custom', tableRef: 1, title: 'Calendrier', options: cv({ mode: 'url', url: 'https://gristlabs.github.io/grist-widget/calendar/index.html', access: 'read table', widgetId: '@gristlabs/widget-calendar' }) },
    ],
    acl: { resources: [{ id: 1, tableId: 'Candidats', colIds: '*' }], rules: [
      { id: 1, resource: 1, aclFormula: 'user.Email not in ["julie.petit@rh.gouv.fr"]', permissionsText: '-D', rulePos: 1, memo: '' },
    ] },
    shares: [{ id: 1, label: 'Candidature spontanée', options: JSON.stringify({ publish: true }) }],
    n: 2210,
  },
  docPlanning05: {
    access: { maxInheritedRole: 'owners', users: [
      user('julie.petit@rh.gouv.fr', 'Julie Petit', 'owners'),
      user('anon@getgrist.com', 'Public', 'editors'),
      user('inventaire@dsi.gouv.fr', 'Compte inventaire DSI', 'viewers'),
    ] },
    tables: ['Creneaux'],
    views: [{ id: 1, name: 'Créneaux' }],
    sections: [
      { id: 40, parentId: 1, parentKey: 'custom', tableRef: 1, title: 'Agenda partagé', options: cv({ mode: 'url', url: 'https://lombre33.github.io/grist-widget_AgendaPartage/index.html', access: 'full' }) },
    ],
    acl: blind({ resources: [], rules: [] }),
    shares: [],
    n: 77,
  },
  docForm06: {
    access: { maxInheritedRole: 'owners', users: [
      user('luc.moreau@rh.gouv.fr', 'Luc Moreau', 'owners'),
      user('emma.blanc@rh.gouv.fr', 'Emma Blanc', null, 'viewers'),
      user('inventaire@dsi.gouv.fr', 'Compte inventaire DSI', 'viewers'),
    ] },
    tables: ['Formations', 'Sessions', 'Inscrits'],
    views: [{ id: 1, name: 'Catalogue' }],
    sections: [
      { id: 50, parentId: 1, parentKey: 'custom', tableRef: 1, title: 'Fiche formation', options: cv({ mode: 'url', url: 'https://raw.githubusercontent.com/quelquun/fiche/main/index.html', access: 'read table' }) },
    ],
    // Ce document a des règles qui empêchent le compte de lire les widgets : la fiche sera partielle.
    deny: ['_grist_Views_section'],
    acl: { resources: [], rules: [] },
    shares: [],
    n: 540,
  },
};

function fail(status, path) { const e = new Error(`${status} ${path}`); e.status = status; throw e; }

export function makeDemoFetch() {
  return async function fetchJson(path) {
    let m;
    if (path === '/api/orgs') return ORGS;
    if (path === '/api/profile/user') return { email: ACCOUNT, name: 'Compte inventaire DSI' };
    if ((m = path.match(/^\/api\/orgs\/(\d+)\/workspaces$/))) return WORKSPACES[m[1]] || [];
    m = path.match(/^(?:\/o\/[^/]+)?\/api\/docs\/([^/]+)(\/.*)?$/);
    if (!m) fail(404, path);
    const doc = DOCS[m[1]];
    if (!doc) fail(404, path);
    const rest = m[2] || '';
    if (rest === '/access') return doc.access;
    if (rest === '/tables') return { tables: doc.tables.map(id => ({ id, fields: {} })) };
    if ((m = rest.match(/^\/tables\/([^/]+)\/columns$/))) return { columns: Array.from({ length: 3 + m[1].length % 5 }, (_, i) => ({ id: `C${i}` })) };
    if (rest === '/states') return { states: [{ n: doc.n, h: 'abc' + doc.n }] };
    if (rest === '/webhooks') fail(403, path);
    if ((m = rest.match(/^\/tables\/(_grist_\w+)\/records$/))) {
      const table = m[1];
      if (doc.deny?.includes(table)) fail(403, path);
      const rows = {
        _grist_Views_section: doc.sections,
        _grist_Views: doc.views,
        _grist_Tables: doc.tables.map((tableId, i) => ({ id: i + 1, tableId })),
        _grist_ACLResources: doc.acl.resources,
        _grist_ACLRules: doc.acl.rules,
        _grist_Shares: doc.shares,
      }[table];
      if (!rows) fail(404, path);
      return { records: rows.map(({ id, ...fields }) => ({ id, fields })) };
    }
    fail(404, path);
  };
}
