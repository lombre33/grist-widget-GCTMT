// Les deux règles du compte d'inventaire « aveugle aux données » : fonctions pures, sans accès à Grist.
// Elles lisent les lignes de _grist_ACLResources et _grist_ACLRules déjà lues, et rendent les actions à envoyer à applyUserActions.
// À vérifier sur une instance de test (étape 2 de l'étude) : le format exact des actions et l'effet réel de la condition `rec`.

export const RULE_MARK = 'Ground Control : compte d’inventaire';
// L'exception, facultative : le compte lit la seule colonne d'adresses de la table d'appairage des règles (les autres colonnes lui arrivent « CENSORED », constaté).
export const EMAIL_RULE_MARK = 'Ground Control : compte d’inventaire, colonne d’adresses';

const EMAIL = /^[^\s'"\\@]+@[^\s'"\\@]+\.[^\s'"\\@]+$/;
export function validAccountEmail(email) { return EMAIL.test(email || ''); }

const quote = email => `'${email.toLowerCase()}'`;

// Les formules des deux règles. Seule la première porte sur les lignes (rec) : la structure des tables reste lisible.
export function ruleFormulas(email) {
  const e = quote(email);
  return {
    hideRows: `user.Email == ${e} and rec.id > 0`,
    seeRules: `user.Email == ${e}`,
    seeEmails: `user.Email == ${e}`,
  };
}

const sameEmail = (formula, email) => (formula || '').toLowerCase().includes(quote(email));

// Où poser la règle qui masque les lignes. Grist évalue les règles de colonne, puis celles de table, puis la règle par défaut (`*:*`) : une règle « tout autoriser » propre à une table
// passerait avant la nôtre. Constaté sur un vrai Grist : un lecteur lisait la table malgré la règle par défaut. On pose donc la règle sur la ressource par défaut ET sur chaque ressource
// (table ou colonne) qui porte déjà une règle.
function hideTargets(resources, rules) {
  const byId = new Map(resources.map(r => [r.id, r]));
  const targets = new Map([['*\u0000*', { tableId: '*', colIds: '*' }]]);
  for (const rule of rules) {
    if (rule.memo === EMAIL_RULE_MARK) continue; // notre exception n'est pas une règle à contourner
    const res = byId.get(rule.resource);
    if (!res || !res.tableId || res.tableId === '*SPECIAL') continue;
    targets.set(`${res.tableId}\u0000${res.colIds}`, { tableId: res.tableId, colIds: res.colIds });
  }
  return [...targets.values()];
}

// État des règles pour ce compte : lesquelles existent déjà (reconnues à leur mémo et à l'adresse).
export function blindRulesStatus(resources = [], rules = [], email) {
  if (!validAccountEmail(email)) return { hideRows: false, seeRules: false, complete: false };
  const byId = new Map(resources.map(r => [r.id, r]));
  const mine = rules.filter(r => r.memo === RULE_MARK && sameEmail(r.aclFormula, email));
  const found = pred => mine.some(r => pred(byId.get(r.resource) || {}, r));
  const hides = target => found((res, r) => res.tableId === target.tableId && res.colIds === target.colIds && /^-/.test(r.permissionsText || ''));
  const hideRows = hideTargets(resources, rules).every(hides);
  const seeRules = found((res, r) => res.tableId === '*SPECIAL' && res.colIds === 'AccessRules' && /^\+/.test(r.permissionsText || ''));
  return { hideRows, seeRules, complete: hideRows && seeRules, emailColumns: emailRulesOf(resources, rules, email) };
}

// Les exceptions « colonne d'adresses » en place pour ce compte : [{ tableId, colId, ruleId }].
export function emailRulesOf(resources = [], rules = [], email) {
  const byId = new Map(resources.map(r => [r.id, r]));
  return rules.filter(r => r.memo === EMAIL_RULE_MARK && sameEmail(r.aclFormula, email) && /^\+R/.test(r.permissionsText || ''))
    .map(r => ({ tableId: byId.get(r.resource)?.tableId, colId: byId.get(r.resource)?.colIds, ruleId: r.id }))
    .filter(x => x.tableId && x.colId && !x.colId.includes(',') && x.colId !== '*');
}

// Retirer les exceptions (la personne décoche « lire la table d'appairage ») : les règles seulement, les ressources vides ne gênent pas.
export function planEmailRulesRemoval(resources = [], rules = [], email) {
  const ids = emailRulesOf(resources, rules, email).map(x => x.ruleId);
  return ids.length ? [['BulkRemoveRecord', '_grist_ACLRules', ids]] : [];
}

// Les actions qui manquent. Les nouvelles ressources prennent un identifiant négatif que les règles du même lot reprennent (comme l'écran des règles de Grist).
// Les règles passent avant celles qui existent déjà sur la même ressource : une règle « tout autoriser » placée avant rendrait la nôtre inutile.
// `emailColumns` : [{ tableId, colId }], les colonnes d'adresses de la table d'appairage que le compte pourra lire (facultatif).
export function planBlindRules(resources = [], rules = [], email, { emailColumns = [] } = {}) {
  if (!validAccountEmail(email)) throw new Error('adresse du compte invalide');
  const status = blindRulesStatus(resources, rules, email);
  const formulas = ruleFormulas(email);
  const actions = [];
  let temp = 0;
  const resourceFor = (tableId, colIds) => {
    const known = resources.find(r => r.tableId === tableId && r.colIds === colIds);
    if (known) return known.id;
    const id = --temp;
    actions.push(['AddRecord', '_grist_ACLResources', id, { tableId, colIds }]);
    return id;
  };
  const posBefore = resource => {
    const positions = rules.filter(r => r.resource === resource && typeof r.rulePos === 'number').map(r => r.rulePos);
    return positions.length ? Math.min(...positions) - 1 : 1;
  };
  // Les positions déjà prises dans ce lot, par ressource : une règle ajoutée ensuite passe devant.
  const taken = new Map();
  const add = (tableId, colIds, aclFormula, permissionsText, memo = RULE_MARK) => {
    const resource = resourceFor(tableId, colIds);
    const before = resource > 0 ? posBefore(resource) : 1;
    const rulePos = taken.has(resource) ? Math.min(before, taken.get(resource)) - 1 : before;
    taken.set(resource, rulePos);
    actions.push(['AddRecord', '_grist_ACLRules', null, { resource, aclFormula, permissionsText, rulePos, memo }]);
  };
  // L'ordre compte : les règles qui masquent les lignes d'abord (la ressource par défaut en premier, puis chaque table ou colonne qui a ses propres règles).
  if (!status.hideRows) {
    const byId = new Map(resources.map(r => [r.id, r]));
    const mine = rules.filter(r => r.memo === RULE_MARK && sameEmail(r.aclFormula, email) && /^-/.test(r.permissionsText || ''));
    for (const target of hideTargets(resources, rules)) {
      const done = mine.some(r => { const res = byId.get(r.resource) || {}; return res.tableId === target.tableId && res.colIds === target.colIds; });
      if (!done) add(target.tableId, target.colIds, formulas.hideRows, '-R');
    }
  }
  if (!status.seeRules) add('*SPECIAL', 'AccessRules', formulas.seeRules, '+R');
  // L'exception vient en dernier dans le lot pour passer devant la règle qui masque, quand les deux portent sur la même colonne.
  for (const c of emailColumns) {
    if (!c?.tableId || !c?.colId || c.tableId.startsWith('_grist') || /[,*]/.test(c.colId)) continue;
    if (status.emailColumns.some(x => x.tableId === c.tableId && x.colId === c.colId)) continue;
    add(c.tableId, c.colId, formulas.seeEmails, '+R', EMAIL_RULE_MARK);
  }
  return { actions, status };
}
