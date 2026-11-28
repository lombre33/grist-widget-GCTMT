// Les deux règles du compte d'inventaire « aveugle aux données » : fonctions pures, sans accès à Grist.
// Elles lisent les lignes de _grist_ACLResources et _grist_ACLRules déjà lues, et rendent les actions à envoyer à applyUserActions.
// À vérifier sur une instance de test (étape 2 de l'étude) : le format exact des actions et l'effet réel de la condition `rec`.

export const RULE_MARK = 'Ground Control : compte d’inventaire';

const EMAIL = /^[^\s'"\\@]+@[^\s'"\\@]+\.[^\s'"\\@]+$/;
export function validAccountEmail(email) { return EMAIL.test(email || ''); }

const quote = email => `'${email.toLowerCase()}'`;

// Les formules des deux règles. Seule la première porte sur les lignes (rec) : la structure des tables reste lisible.
export function ruleFormulas(email) {
  const e = quote(email);
  return {
    hideRows: `user.Email == ${e} and rec.id > 0`,
    seeRules: `user.Email == ${e}`,
  };
}

const sameEmail = (formula, email) => (formula || '').toLowerCase().includes(quote(email));

// État des règles pour ce compte : lesquelles existent déjà (reconnues à leur mémo et à l'adresse).
export function blindRulesStatus(resources = [], rules = [], email) {
  if (!validAccountEmail(email)) return { hideRows: false, seeRules: false, complete: false };
  const byId = new Map(resources.map(r => [r.id, r]));
  const mine = rules.filter(r => r.memo === RULE_MARK && sameEmail(r.aclFormula, email));
  const found = pred => mine.some(r => pred(byId.get(r.resource) || {}, r));
  const hideRows = found((res, r) => res.tableId === '*' && res.colIds === '*' && /^-/.test(r.permissionsText || ''));
  const seeRules = found((res, r) => res.tableId === '*SPECIAL' && res.colIds === 'AccessRules' && /^\+/.test(r.permissionsText || ''));
  return { hideRows, seeRules, complete: hideRows && seeRules };
}

// Les actions qui manquent. Les nouvelles ressources prennent un identifiant négatif que les règles du même lot reprennent (comme l'écran des règles de Grist).
// Les règles passent avant celles qui existent déjà sur la même ressource : une règle « tout autoriser » placée avant rendrait la nôtre inutile.
export function planBlindRules(resources = [], rules = [], email) {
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
  const add = (tableId, colIds, aclFormula, permissionsText) => {
    const resource = resourceFor(tableId, colIds);
    actions.push(['AddRecord', '_grist_ACLRules', null, { resource, aclFormula, permissionsText, rulePos: resource > 0 ? posBefore(resource) : 1, memo: RULE_MARK }]);
  };
  // L'ordre compte : la règle qui masque les lignes d'abord.
  if (!status.hideRows) add('*', '*', formulas.hideRows, '-R');
  if (!status.seeRules) add('*SPECIAL', 'AccessRules', formulas.seeRules, '+R');
  return { actions, status };
}
