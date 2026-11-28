// Maquette de Ground Control : les écrans cibles (V0.5 + V2), avec des données fictives. Aucune logique : on montre ce qu'on veut construire.
import { h } from '../kit/js/dom.js';
import { Theme } from '../kit/js/theme.js';
import { icon } from '../shared/icons.js';

Theme.init({ storageKey: 'gc_theme' });

const chip = (kind, ic, text) => h('span', { class: `chip chip-${kind}` }, ic ? icon(ic, { size: 12 }) : null, text);
const sev = { critical: () => chip('critical', 'alert', 'Critique'), warn: () => chip('warn', 'alert', 'À surveiller'), info: () => chip('info', 'info', 'Information') };
const v2 = () => h('span', { class: 'tag-new' }, 'V2');

const DOCS = [
  ['Candidatures stages', 'Service RH › Recrutement', '4 personnes', '2 propriétaires', null, '2 widgets', 1, [2, 1, 1], '3 jours'],
  ['Annuaire fournisseurs', 'Direction des achats › Marchés', '4 personnes', '2 propriétaires', 'Ouvert (Lecteur)', '1 widget', 1, [1, 2, 2], '12 jours'],
  ['Planning entretiens', 'Service RH › Recrutement', '2 personnes', '1 propriétaire', 'Ouvert (Éditeur)', '1 widget', 1, [1, 0, 1], 'Aujourd’hui'],
  ['Suivi des marchés 2026', 'Direction des achats › Marchés', '3 personnes', '1 propriétaire', null, '2 widgets', 1, [0, 0, 1], '1 jour'],
  ['Catalogue formations', 'Service RH › Formation', '3 personnes', '1 propriétaire', null, 'Non lu', 0, [0, 0, 2], '40 jours'],
  ['Inventaire 2023', 'Direction des achats › Archives', '2 personnes', '1 propriétaire', null, '0 widget', 0, [0, 0, 2], '420 jours'],
];

function sevChips([c, w, i]) {
  const out = [];
  if (c) out.push(chip('critical', 'alert', `${c} critique${c > 1 ? 's' : ''}`));
  if (w) out.push(chip('warn', 'alert', `${w} à surveiller`));
  if (i) out.push(chip('info', 'info', `${i} info`));
  return out.length ? h('div', { class: 'chips' }, out) : chip('ok', 'check', 'Aucune alerte');
}

function rail(active) {
  const items = [['docs', 'Documents', '6'], ['alerts', 'Alertes', '16'], ['widgets', 'Widgets'], ['rules', 'Règles de sécurité', null, true], ['compliance', 'Conformité', null, true], ['probes', 'Probes']];
  const ic = { docs: 'docs', alerts: 'alert', widgets: 'widget', rules: 'rules', compliance: 'check', probes: 'probe' };
  return h('nav', { class: 'rail', 'aria-label': 'Navigation' },
    h('div', { class: 'brand' }, h('strong', {}, 'Ground Control'), h('span', {}, 'Inventaire des documents Grist')),
    ...items.map(([k, label, count, isNew]) => h('button', { class: 'nav-item', 'aria-current': k === active ? 'page' : null }, icon(ic[k], { size: 18 }), label,
      isNew ? h('span', { class: 'tag-new' }, 'V2') : count ? h('span', { class: `count${k === 'alerts' ? ' has-critical' : ''}` }, count) : null)),
    h('div', { class: 'rail-foot' }, 'Grist Factory'));
}

function frame(active, ...content) {
  return h('div', { class: 'mq-window' }, h('div', { class: 'shell' }, rail(active),
    h('div', { class: 'main' },
      h('header', { class: 'top' }, h('div', { class: 'status' }, 'Dernière collecte : 28 nov. 2026, 13:42'), h('button', { class: 'btn btn-icon btn-quiet' }, icon('moon')), h('button', { class: 'btn btn-quiet' }, 'EN'), h('button', { class: 'btn btn-primary' }, icon('refresh'), 'Lancer la collecte')),
      h('main', { class: 'view' }, ...content))));
}

const stat = (value, label, sub, cls = '') => h('div', { class: `stat ${cls}` }, h('span', { class: 'value' }, value), h('span', { class: 'label' }, label), h('span', { class: 'sub-line' }, sub));

// ---------- Écrans côté DSI ----------
function docsScreen() {
  const table = h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, ['Document', 'Personnes', 'Public', 'Widgets', 'Alertes', 'Dernier changement'].map(c => h('th', {}, c)))),
    h('tbody', {}, DOCS.map(d => h('tr', { class: 'row' },
      h('td', {}, h('div', { class: 'name' }, d[0]), h('div', { class: 'where' }, d[1])),
      h('td', {}, h('div', {}, d[2]), h('div', { class: 'where' }, d[3])),
      h('td', {}, d[4] ? chip(d[4].includes('Éditeur') ? 'critical' : 'warn', 'globe', d[4]) : h('span', { class: 'muted' }, 'Non')),
      h('td', {}, d[5], ' ', d[6] ? chip('warn', 'lock', '1 accès complet') : null),
      h('td', {}, sevChips(d[7])), h('td', {}, d[8])))));
  return frame('docs', h('h1', {}, 'Documents'), h('p', { class: 'sub' }, 'Tout ce que la DSI voit, sans jamais lire une donnée.'),
    h('div', { class: 'stats' }, stat('6', 'Documents suivis', '2 avec une probe'), stat('4', 'Alertes critiques', '16 alertes au total', 'is-critical'), stat('2', 'Documents ouverts au public', ''), stat('4', 'Widgets en accès complet', '2 hors liste de confiance')),
    h('div', { class: 'toolbar' }, h('input', { class: 'search', type: 'search', placeholder: 'Rechercher un document, une personne, un widget…', 'aria-label': 'Rechercher' }),
      h('div', { class: 'filters' }, ['Tous', 'Alerte critique', 'Public', 'Widget en accès complet', 'Inactif'].map((f, i) => h('button', { class: 'filter', 'aria-pressed': i === 0 }, f)))),
    h('div', { class: 'card table-wrap' }, table));
}

function alertsScreen() {
  const rows = [
    ['critical', 'Widget en HTTP', 'Candidatures stages', '« Score IA » est chargé en HTTP : http://scoring.exemple-startup.io/widget', 'depuis le 24 nov.'],
    ['critical', 'Widget hors liste avec accès complet', 'Candidatures stages', '« Score IA » (page Tri) a l’accès complet et vient d’un hôte hors liste.', 'depuis le 24 nov.'],
    ['critical', 'Lien public ouvert en édition', 'Planning entretiens', 'Tout le monde peut modifier ce document sans compte.', 'depuis le 28 nov.'],
    ['warn', 'Invité externe', 'Candidatures stages', 'stagiaire.ecole@gmail.com a accès au document (Lecteur).', 'depuis le 24 nov.'],
    ['warn', 'Lien public ouvert', 'Annuaire fournisseurs', 'Le document est partagé avec tout le monde en lecture.', 'depuis le 20 nov.'],
  ];
  const group = (s, label) => [h('h2', { class: 'group-title' }, sev[s](), h('span', { class: 'muted num' }, String(rows.filter(r => r[0] === s).length))),
    h('div', { class: 'card' }, rows.filter(r => r[0] === s).map(r => h('div', { class: 'alert-row' }, h('span', { class: 'alert-sev' }, sev[s]()), h('span', { class: 'alert-title' }, `${r[1]} · ${r[2]}`),
      h('span', { class: 'row-actions' }, h('button', { class: 'btn btn-sm' }, 'Ouvrir'), ' ', h('button', { class: 'btn btn-sm btn-quiet' }, 'Ignorer')),
      h('span', { class: 'alert-text' }, r[3], ' ', h('span', { class: 'alert-meta' }, r[4])))))];
  return frame('alerts', h('h1', {}, 'Alertes'), h('p', { class: 'sub' }, 'Ce qui ne respecte pas les règles de sécurité de la DSI, du plus grave au moins grave.'),
    h('div', { class: 'toolbar' }, h('select', { class: 'select', 'aria-label': 'Règle' }, h('option', {}, 'Toutes les règles')), h('label', { class: 'switch' }, h('input', { type: 'checkbox' }), 'Afficher les alertes ignorées')),
    ...group('critical'), ...group('warn'));
}

function widgetsScreen() {
  const list = [
    ['Score IA', 'http://scoring.exemple-startup.io/widget', 'full', false, '1 document', 'Candidatures stages'],
    ['Calendrier', 'https://gristlabs.github.io/grist-widget/calendar/index.html', 'read table', true, '3 documents', 'Candidatures stages, Planning entretiens, Suivi des marchés…'],
    ['Cartes', 'https://cdn.jsdelivr.net/gh/exemple/carte/index.html', 'full', false, '1 document', 'Annuaire fournisseurs'],
  ];
  return frame('widgets', h('h1', {}, 'Widgets personnalisés'), h('p', { class: 'sub' }, 'Chaque adresse de widget utilisée dans l’instance, avec son niveau d’accès et les documents concernés.'),
    h('div', { class: 'card table-wrap' }, h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, ['Widget', 'Accès', 'Confiance', 'Documents'].map(c => h('th', {}, c)))),
      h('tbody', {}, list.map(w => h('tr', {}, h('td', {}, h('div', { class: 'name' }, w[0]), h('div', { class: 'mono muted' }, w[1])),
        h('td', {}, chip(w[2] === 'full' ? 'warn' : 'muted', w[2] === 'full' ? 'lock' : null, w[2] === 'full' ? 'Accès complet' : 'Lecture de la table')),
        h('td', {}, w[3] ? chip('ok', 'check', 'De confiance') : [chip('warn', 'alert', 'Hors liste'), ' ', h('button', { class: 'btn btn-sm btn-quiet' }, icon('plus', { size: 12 }), 'Ajouter à la liste')]),
        h('td', {}, h('div', {}, w[4]), h('div', { class: 'where' }, w[5]))))))));
}

function rulesScreen() {
  const builder = h('div', { class: 'card' }, h('div', { class: 'rule-builder' },
    h('div', { class: 'tool' }, h('label', {}, 'Nom de la règle'), h('input', { class: 'search', type: 'text', value: 'Pas de widget en accès complet hors liste de confiance' })),
    h('div', { class: 'tool' }, h('label', {}, 'Condition'), h('div', { class: 'when' }, 'un widget a l’accès « complet » ET son hôte n’est pas dans « Hôtes de confiance »')),
    h('div', { class: 'row' }, h('label', {}, 'S’applique à'), h('select', { class: 'select' }, h('option', {}, 'Tous les documents')), h('span', { class: 'muted' }, 'ou une organisation, un espace de travail'),),
    h('div', { class: 'row' }, h('label', {}, 'Gravité'), h('select', { class: 'select' }, h('option', {}, 'Critique')), h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: true }), 'Afficher l’alerte dans le document (probe)'), h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: true }), 'Envoyer un récapitulatif par e-mail')),
    h('div', { class: 'row' }, h('label', {}, 'Délai pour se mettre en conformité'), h('input', { class: 'search', type: 'number', value: '14' }), h('span', { class: 'muted' }, 'jours, puis l’alerte passe en rouge pour les propriétaires')),
    h('div', { class: 'tool' }, h('label', {}, 'Message affiché aux propriétaires'), h('textarea', { class: 'search', rows: 2 }, 'Ce widget n’est pas validé par la DSI. Remplacez-le par un widget de la liste, ou demandez une dérogation.'))),
    h('div', { class: 'impact' }, h('span', { class: 'big' }, '2'), h('span', {}, 'documents concernés aujourd’hui sur 6, dont 1 sans probe qui ne verra pas l’alerte.')));
  const rules = [['Pas de widget en accès complet hors liste de confiance', 'critical', true, 'Tous les documents'], ['Pas de lien public en édition', 'critical', true, 'Tous les documents'], ['Au moins deux propriétaires', 'info', true, 'Espace « Marchés » seulement'], ['Aucun invité hors .gouv.fr', 'warn', false, 'Tous les documents']];
  return frame('rules', h('h1', {}, 'Règles de sécurité ', v2()), h('p', { class: 'sub' }, 'La DSI écrit ses règles ici. La console les évalue à chaque collecte, et chaque probe affiche dans le document les règles qu’il ne respecte pas.'),
    h('section', { class: 'section' }, h('h2', {}, 'Mes règles'), h('div', { class: 'card rule-grid' }, rules.map(r => h('div', { class: 'rule-row' }, h('span', { class: 'rule-name' }, r[0]), sev[r[1]](), h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: r[2] }), 'Active'), h('span', { class: 'rule-desc' }, r[3]))))),
    h('section', { class: 'section' }, h('h2', {}, 'Modifier la règle'), builder),
    h('div', { class: 'save-bar' }, h('button', { class: 'btn btn-primary' }, icon('check'), 'Enregistrer'), h('button', { class: 'btn' }, 'Annuler')));
}

function complianceScreen() {
  const bars = [['Service RH › Recrutement', 'w-41', '41 %'], ['Service RH › Formation', 'w-64', '64 %'], ['Direction des achats › Marchés', 'w-82', '82 %'], ['Direction des achats › Archives', 'w-100', '100 %']];
  return frame('compliance', h('h1', {}, 'Conformité ', v2()), h('p', { class: 'sub' }, 'La part des documents qui respectent toutes les règles actives, par espace de travail.'),
    h('div', { class: 'stats' }, stat('3 / 6', 'Documents conformes', 'sur les règles actives'), stat('5', 'En retard sur le délai', 'à relancer', 'is-critical'), stat('1', 'Dérogation en cours', 'valable jusqu’au 31 janv.')),
    h('div', { class: 'card' }, h('div', { class: 'bars' }, bars.map(b => h('div', { class: 'bar' }, h('span', {}, b[0]), h('span', { class: 'track' }, h('span', { class: `fill ${b[1]}` })), h('span', { class: 'num' }, b[2]))))),
    h('h2', { class: 'group-title' }, 'Dérogations demandées par les propriétaires'),
    h('div', { class: 'card' }, h('div', { class: 'alert-row' }, h('span', { class: 'alert-sev' }, chip('info', 'info', 'À examiner')), h('span', { class: 'alert-title' }, 'Planning entretiens · lien public en édition'), h('span', { class: 'row-actions' }, h('button', { class: 'btn btn-sm btn-primary' }, 'Accorder'), ' ', h('button', { class: 'btn btn-sm' }, 'Refuser')), h('span', { class: 'alert-text' }, 'Julie Petit : « Les candidats remplissent leur disponibilité sans compte. » Demandé le 27 nov.'))));
}

function probesScreen() {
  return frame('probes', h('h1', {}, 'Probes'), h('p', { class: 'sub' }, 'Les documents où la probe est posée, et ceux que la DSI ne voit que par le compte d’inventaire.'),
    h('section', { class: 'section' }, h('h2', {}, 'Installer la probe dans un document'),
      h('div', { class: 'card' }, h('ol', { class: 'steps' }, ['Ajoutez un widget personnalisé sur une page, avec l’adresse de la probe, en accès complet.', 'Cliquez sur « Activer l’inventaire » : la probe crée les deux règles du compte.', 'Dans « Partager », invitez le compte d’inventaire en Lecteur.', 'La probe envoie la fiche à la DSI et affiche « Inventaire actif ».'].map(s => h('li', {}, s))),
        h('div', { class: 'copy-row' }, h('span', { class: 'muted' }, 'Adresse'), h('code', {}, 'https://lombre33.github.io/grist-widget-GCTMT/probe/index.html?console=https://controle.dsi.gouv.fr&key=…'), h('button', { class: 'btn btn-sm' }, icon('copy', { size: 14 }))))),
    h('section', { class: 'section' }, h('h2', {}, 'Documents avec une probe (2)'), h('div', { class: 'card table-wrap' }, h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, 'Document'), h('th', {}, 'Dernière remontée'))), h('tbody', {}, [['Candidatures stages', 'il y a 4 minutes'], ['Suivi des marchés 2026', 'il y a 2 heures']].map(r => h('tr', { class: 'row' }, h('td', { class: 'name' }, r[0]), h('td', {}, r[1]))))))));
}

// ---------- Écrans côté probe : un document Grist avec le panneau de la probe ----------
function gristPage(banner, panel) {
  return h('div', { class: 'mq-grist' },
    h('div', { class: 'mq-grist-top' }, icon('docs'), h('strong', {}, 'Candidatures stages'), h('span', {}, 'Page : Candidats')),
    banner,
    h('div', { class: 'mq-grist-body' },
      h('div', { class: 'mq-sheet' }, h('table', {}, h('thead', {}, h('tr', {}, ['Nom', 'Poste', 'Statut'].map(c => h('th', {}, c)))), h('tbody', {}, [['…', '…', '…'], ['…', '…', '…'], ['…', '…', '…']].map(r => h('tr', {}, r.map(c => h('td', {}, c))))))),
      h('div', { class: 'mq-panel' }, panel)));
}

function probeShell(tab, body, state = ['ok', 'check', 'Inventaire actif']) {
  const tabs = [['alerts', 'Alertes (3)'], ['setup', 'Installation'], ['about', 'Ce que la DSI voit']];
  return h('div', { class: 'probe' },
    h('header', { class: 'p-head' }, h('h1', {}, 'Candidatures stages'), chip(...state), h('button', { class: 'btn btn-icon btn-sm btn-quiet' }, icon('moon'))),
    h('div', { class: 'p-tabs' }, tabs.map(([k, l]) => h('button', { class: 'p-tab', 'aria-selected': k === tab }, l))),
    h('main', { class: 'p-body' }, ...body),
    h('footer', { class: 'p-foot' }, h('span', { class: 'grow' }, 'Dernière action vue : 28 nov. 2026, 13:47'), h('button', { class: 'btn btn-sm' }, icon('refresh', { size: 14 }), 'Actualiser')));
}

function probeAlertsScreen() {
  const alert = (s, title, text, extra) => h('div', { class: 'alert-row' }, h('span', { class: 'alert-sev' }, sev[s]()), h('span', { class: 'alert-title' }, title), h('span', {}), h('span', { class: 'alert-text' }, text, extra));
  const panel = probeShell('alerts', [
    h('p', { class: 'p-lead' }, '3 alertes sur ce document. Corrigez ce qui est signalé, ou parlez-en à votre DSI si c’est voulu.'),
    h('div', { class: 'card' },
      alert('critical', 'Widget hors liste avec accès complet', '« Score IA » (page Tri) vient d’un hôte que la DSI n’a pas validé.', h('div', { class: 'p-actions' }, h('button', { class: 'btn btn-sm' }, 'Comment corriger'), h('button', { class: 'btn btn-sm btn-quiet' }, 'Demander une dérogation'))),
      alert('critical', 'Widget en HTTP', 'L’adresse de « Score IA » n’est pas chiffrée.'),
      alert('warn', 'Invité externe', 'stagiaire.ecole@gmail.com a accès au document (Lecteur).'))]);
  const banner = h('div', { class: 'mq-banner' }, icon('alert'), h('span', { class: 'grow' }, 'La règle « Pas de widget en accès complet hors liste » n’est pas respectée : 9 jours restants pour vous mettre en conformité.'), chip('critical', null, 'V2'));
  return h('div', {}, h('p', { class: 'mq-caption' }, h('strong', {}, 'Probe · alertes. '), 'Le bandeau rouge est la fonction V2 : la règle définie par la DSI s’affiche en haut du document, avec un délai.'), gristPage(banner, panel));
}

function probeSetupScreen() {
  const step = (n, title, text, done, ...extra) => h('section', { class: `p-step${done ? ' is-done' : ''}` }, h('span', { class: 'p-num' }, done ? icon('check', { size: 14 }) : String(n)), h('h2', {}, title), h('p', {}, text), ...extra);
  const panel = probeShell('setup', [
    step(1, 'Créer les règles d’accès du compte d’inventaire', 'Règles en place', true),
    step(2, 'Inviter le compte d’inventaire comme lecteur', 'Ouvrez « Partager » et invitez cette adresse en Lecteur.', false, h('div', { class: 'p-actions' }, h('span', { class: 'p-mail' }, 'inventaire@dsi.gouv.fr', h('button', { class: 'btn btn-icon btn-sm btn-quiet' }, icon('copy', { size: 14 }))), h('button', { class: 'btn' }, icon('refresh'), 'Vérifier l’invitation'))),
    step(3, 'Envoyer la fiche du document à la DSI', 'La fiche décrit le document. Elle ne contient aucune donnée.', false, h('div', { class: 'p-actions' }, h('button', { class: 'btn' }, icon('probe'), 'Envoyer maintenant'))),
  ], ['warn', 'alert', 'À installer']);
  return h('div', {}, h('p', { class: 'mq-caption' }, h('strong', {}, 'Probe · installation. '), 'Trois étapes dans l’ordre. L’invitation n’est proposée qu’une fois les règles créées, pour que le compte ne voie jamais une donnée.'), gristPage(null, panel));
}

const SCREENS = [
  ['DSI', [['docs', 'Documents', docsScreen, 'La vue d’ensemble : qui a accès à quoi, quels widgets, quelles alertes.'], ['alerts', 'Alertes', alertsScreen, 'Les règles non respectées, groupées par gravité.'], ['widgets', 'Widgets', widgetsScreen, 'Chaque adresse de widget, son accès et sa confiance.'], ['rules', 'Règles (V2)', rulesScreen, 'L’éditeur de règles de la DSI : condition, périmètre, gravité, délai et message.'], ['compliance', 'Conformité (V2)', complianceScreen, 'Le suivi par espace de travail, et les demandes de dérogation.'], ['probes', 'Probes', probesScreen, 'L’installation et la couverture.']]],
  ['Probe', [['p-alerts', 'Alertes', probeAlertsScreen], ['p-setup', 'Installation', probeSetupScreen]]],
];

const stage = document.getElementById('stage');
const nav = document.getElementById('screens');
function show(key) {
  const entry = SCREENS.flatMap(([, list]) => list).find(e => e[0] === key);
  const node = entry[2]();
  stage.replaceChildren(...(entry[3] ? [h('p', { class: 'mq-caption' }, h('strong', {}, `${entry[1]}. `), entry[3])] : []), node);
  nav.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.key === key)));
  try { location.hash = key; } catch { /* sans effet */ }
}
nav.replaceChildren(...SCREENS.map(([label, list]) => h('span', { class: 'mq-group' }, h('span', { class: 'muted' }, label), ...list.map(([key, name]) => h('button', { class: 'filter', 'data-key': key, on: { click: () => show(key) } }, name)))));
show(location.hash.slice(1) || 'docs');
