// Collecte par formule (option A du guide) : la collecte avec la clé du compte d'inventaire, faite DANS Grist.
// Une formule `REQUEST()` du document de la DSI fait l'appel à l'API depuis le serveur Grist : le navigateur n'envoie pas la clé,
// le blocage CORS ne s'applique donc pas. Il faut que l'hébergeur ait activé REQUEST (GRIST_ENABLE_REQUEST_FUNCTION).
//
// Le code de collecte (console/collect.mjs) ne change pas : `makeFormulaFetch` lui donne un `fetchJson(path)` qui écrit le chemin
// dans une ligne de la table Requetes, attend la réponse calculée par la formule, puis efface la ligne.
//
// Précautions (exception à la consigne S6 : la clé vit dans ce document) :
//  - la clé est dans la table CleInventaire, que seuls les propriétaires peuvent lire ou modifier (règle d'accès posée ici) ;
//  - seuls les propriétaires peuvent modifier la structure, donc les formules (droit S refusé aux autres sur la ressource par défaut) ;
//  - la formule n'appelle que l'hôte de l'instance et les routes de lecture de la collecte (liste blanche ci-dessous),
//    jamais /api/profile/apikey qui rendrait la clé (constaté), jamais autre chose qu'un GET.
export const REQ_TABLE = 'Requetes';
export const KEY_TABLE = 'CleInventaire';
export const FORMULA_MARK = 'Ground Control : collecte par formule';

// Les routes que la collecte appelle, et elles seules. Même expression en JavaScript (essais, refus avant écriture) et dans la formule.
export const ROUTE_SOURCE = String.raw`^(/o/[A-Za-z0-9_.-]+)?/api/(orgs|orgs/[0-9]+/workspaces|profile/user|docs/[A-Za-z0-9_-]+(/(access|states|webhooks|tables|tables/[A-Za-z0-9_]+/(records|columns)))?)$`;
const ROUTE = new RegExp(ROUTE_SOURCE);
export const isAllowedPath = path => typeof path === 'string' && ROUTE.test(path);

export function formulaBase(gristUrl) {
  const u = new URL(String(gristUrl || '').trim());
  if (!/^https?:$/.test(u.protocol)) throw new Error('adresse de l’instance invalide');
  return `${u.protocol}//${u.host}`;
}

// La formule de la colonne Reponse. L'hôte est écrit en dur : un éditeur ne peut pas le changer (structure réservée aux propriétaires).
export function requestFormula(gristUrl) {
  const base = formulaBase(gristUrl);
  return [
    'import re',
    `BASE = ${JSON.stringify(base)}`,
    `ROUTE = r"${ROUTE_SOURCE}"`,
    'url = $Url or ""',
    'if not $Tic or not re.match(ROUTE, url):',
    '  return None',
    `cles = [r.Cle for r in ${KEY_TABLE}.all if r.Cle]`,
    'if not cles:',
    '  return "0 cle absente"',
    'try:',
    '  r = REQUEST(BASE + url, params={"_gc": $Tic}, headers={"Authorization": "Bearer " + cles[0], "Accept": "application/json"})',
    'except Exception as e:',
    '  return "0 " + str(e)',
    'return "%d %s" % (r.status_code, r.text)',
  ].join('\n');
}

// Les actions qui installent la collecte par formule (ou la remettent d'aplomb) : tables, formule, règles d'accès, clé.
// `tables` : les identifiants des tables du document ; `columns` : les colonnes de Requetes déjà là ([{ id, colRef, formula }]) ;
// `resources`, `rules` : _grist_ACLResources et _grist_ACLRules ; `keyRows` : les lignes de CleInventaire (ids), si lisibles.
export function planFormulaSetup({ gristUrl, apiKey = null, tables = [], columns = [], resources = [], rules = [], keyRows = [] }) {
  const formula = requestFormula(gristUrl);
  const actions = [];
  if (!tables.includes(KEY_TABLE)) actions.push(['AddTable', KEY_TABLE, [{ id: 'Cle', type: 'Text' }]]);
  if (!tables.includes(REQ_TABLE)) {
    actions.push(['AddTable', REQ_TABLE, [{ id: 'Url', type: 'Text' }, { id: 'Tic', type: 'Text' }, { id: 'Reponse', type: 'Any', isFormula: true, formula }]]);
  } else {
    const col = columns.find(c => c.colId === 'Reponse');
    if (col && col.formula !== formula) actions.push(['ModifyColumn', REQ_TABLE, 'Reponse', { formula }]);
  }
  let temp = 0;
  const resourceFor = (tableId, colIds) => {
    const known = resources.find(r => r.tableId === tableId && r.colIds === colIds);
    if (known) return known.id;
    const id = --temp;
    actions.push(['AddRecord', '_grist_ACLResources', id, { tableId, colIds }]);
    return id;
  };
  const ensure = (tableId, colIds, permissionsText) => {
    const resource = resourceFor(tableId, colIds);
    if (resource > 0 && rules.some(r => r.resource === resource && r.memo === FORMULA_MARK && r.permissionsText === permissionsText)) return;
    // Notre règle passe devant les règles déjà posées sur la même ressource.
    const positions = rules.filter(r => r.resource === resource && typeof r.rulePos === 'number').map(r => r.rulePos);
    const rulePos = positions.length ? Math.min(...positions) - 1 : 1;
    actions.push(['AddRecord', '_grist_ACLRules', null, { resource, aclFormula: 'user.Access != OWNER', permissionsText, rulePos, memo: FORMULA_MARK }]);
  };
  ensure(KEY_TABLE, '*', '-CRUD');
  // La règle « structure réservée aux propriétaires » se range sur la ressource par défaut (*:*) : l'écran de Grist l'affiche à part
  // (« *SPECIAL:SchemaEdit »), mais une règle écrite sur cette ressource-là n'a aucun effet (constaté : l'éditeur changeait la formule).
  ensure('*', '*', '-S');
  if (apiKey) {
    if (keyRows.length) actions.push(['BulkRemoveRecord', KEY_TABLE, keyRows]);
    actions.push(['AddRecord', KEY_TABLE, null, { Cle: apiKey }]);
  }
  return actions;
}

// Lit la réponse calculée par la formule : « 200 {json} », « 0 message » (REQUEST coupée, réseau), ou rien encore (calcul en cours).
export function parseFormulaReply(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,3}) ([\s\S]*)$/.exec(value);
  if (!m) return null;
  return { status: Number(m[1]), text: m[2] };
}

// Un `fetchJson(path)` comme celui de makeApiFetch, mais par la formule. Les appels faits à quelques millisecondes d'intervalle
// partent ensemble (une seule écriture), puis la table est relue jusqu'à ce que toutes les réponses soient là.
export function makeFormulaFetch({ docApi, batchDelay = 25, poll = 250, timeout = 60000, makeTic = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const queue = [];
  let timer = null;
  const fail = (job, err) => job.reject(err);
  const settle = (job, reply) => {
    if (reply.status === 0) {
      const err = new Error(`formule ${reply.text}`);
      err.network = true; err.formula = /not enabled/i.test(reply.text) ? 'disabled' : /cle absente/.test(reply.text) ? 'nokey' : 'error';
      err.detail = reply.text.slice(0, 200);
      return fail(job, err);
    }
    if (reply.status < 200 || reply.status >= 300) {
      const err = new Error(`${reply.status} ${job.path}`);
      err.status = reply.status; err.detail = reply.text.slice(0, 200);
      return fail(job, err);
    }
    try { job.resolve(JSON.parse(reply.text)); } catch { const err = new Error(`réponse illisible ${job.path}`); err.status = reply.status; fail(job, err); }
  };
  async function flush() {
    timer = null;
    const batch = queue.splice(0);
    if (!batch.length) return;
    const tic = makeTic();
    let ids;
    try {
      const res = await docApi.applyUserActions([['BulkAddRecord', REQ_TABLE, batch.map(() => null), { Url: batch.map(j => j.path), Tic: batch.map(() => tic) }]]);
      ids = res?.retValues?.[0];
      if (!Array.isArray(ids) || ids.length !== batch.length) throw new Error('écriture dans Requetes sans identifiants');
    } catch (e) { batch.forEach(j => fail(j, Object.assign(new Error(`formule : ${e.message}`), { network: true, formula: 'setup' }))); return; }
    const pending = new Map(ids.map((id, i) => [id, batch[i]]));
    const deadline = Date.now() + timeout;
    try {
      while (pending.size && Date.now() < deadline) {
        await sleep(poll);
        const t = await docApi.fetchTable(REQ_TABLE);
        const at = new Map((t.id || []).map((id, i) => [id, i]));
        for (const [id, job] of [...pending]) {
          const i = at.get(id);
          if (i === undefined) continue;
          const value = t.Reponse?.[i];
          // Une erreur de la formule elle-même (dans un widget : ['E', nom, message]).
          if (Array.isArray(value) && value[0] === 'E') { pending.delete(id); settle(job, { status: 0, text: String(value.slice(1).join(' : ')) }); continue; }
          const reply = parseFormulaReply(value);
          if (reply) { pending.delete(id); settle(job, reply); }
        }
      }
      for (const job of pending.values()) fail(job, Object.assign(new Error('formule : pas de réponse'), { network: true, formula: 'timeout' }));
    } catch (e) {
      for (const job of pending.values()) fail(job, Object.assign(new Error(`formule : ${e.message}`), { network: true, formula: 'error' }));
    } finally {
      await docApi.applyUserActions([['BulkRemoveRecord', REQ_TABLE, ids]]).catch(() => {});
    }
  }
  return function fetchJson(path) {
    return new Promise((resolve, reject) => {
      if (!isAllowedPath(path)) { const err = new Error(`route refusée par la formule : ${path}`); err.status = 403; reject(err); return; }
      queue.push({ path, resolve, reject });
      if (!timer) timer = setTimeout(flush, batchDelay);
    });
  };
}
