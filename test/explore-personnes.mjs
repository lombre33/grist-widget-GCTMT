// Exploration n°2 (29/11/2026) : niveau de l'accès public, et ce que le compte d'inventaire peut savoir des personnes
// par les règles avancées (table d'appairage, adresses citées dans les formules). Script d'essai, pas un test du produit.
// Même Grist que test/explore-pistes.mjs (port 8485, authentification par en-tête).
import { planBlindRules } from '../probe/acl.js';

const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
const RUN = Date.now().toString(36);
const OWNER = 'owner@test.gouv.fr', SERVICE = 'inventaire@test.gouv.fr';
const out = [];
const note = (piste, quoi, resultat) => { out.push({ piste, quoi, resultat }); console.log(`[${piste}] ${quoi} -> ${resultat}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function userClient(email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  const withCookie = (path, init = {}) => fetch(`${GRIST}${path}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  return client(key, email);
}
function client(key, label) {
  const api = async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(`${GRIST}/api${path}`, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`${label} ${method} ${path} -> ${r.status} ${await r.text()}`);
    return r.json();
  };
  const probe = async (path, opts = {}) => {
    const r = await fetch(`${GRIST}/api${path}`, { method: opts.method || 'GET', headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const text = Buffer.from(await r.arrayBuffer()).toString('utf8');
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, text, json };
  };
  return { api, probe };
}
const anon = client(null, 'anonyme');
const owner = await userClient(OWNER), service = await userClient(SERVICE);
const [org] = await owner.api('/orgs');
const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));

const wsId = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Personnes ${RUN}` } });
const mkDoc = async (name, ws = wsId) => {
  const id = await owner.api(`/workspaces/${ws}/docs`, { method: 'POST', body: { name: `${name} ${RUN}` } });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Texte', type: 'Text' }]]] });
  await owner.api(`/docs/${id}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: 'donnée confidentielle' } }] } });
  return id;
};
const blind = async docId => {
  const resources = flat(await owner.api(`/docs/${docId}/tables/_grist_ACLResources/records`));
  const rules = flat(await owner.api(`/docs/${docId}/tables/_grist_ACLRules/records`));
  await owner.api(`/docs/${docId}/apply`, { method: 'POST', body: planBlindRules(resources, rules, SERVICE).actions });
};
const share = (docId, users) => owner.api(`/docs/${docId}/access`, { method: 'PATCH', body: { delta: { users } } });

// ---------- 1. Accès public : lecteur ou éditeur ? ----------
{
  const dv = await mkDoc('Public lecteur'), de = await mkDoc('Public éditeur'), dn = await mkDoc('Privé');
  await share(dv, { 'everyone@getgrist.com': 'viewers' });
  const e = await owner.probe(`/docs/${de}/access`, { method: 'PATCH', body: { delta: { users: { 'everyone@getgrist.com': 'editors' } } } });
  note('public', 'partager en ÉDITEUR à tout le monde', `${e.status} ${e.text.slice(0, 100)}`);
  await sleep(5500);
  for (const [nom, id] of [['public lecteur', dv], ['public éditeur', de], ['privé', dn]]) {
    const r = await anon.probe(`/docs/${id}`);
    note('public', `anonyme GET /docs/{id}, ${nom}`, `${r.status} access=${r.json?.access ?? '-'} public=${r.json?.public ?? '-'}`);
  }
  // Partage public hérité de l'espace (tout le monde lecteur de l'espace) : le document le reflète-t-il ?
  const ws2 = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Espace public ${RUN}` } });
  const dw = await mkDoc('Dans espace public', ws2);
  const w = await owner.probe(`/workspaces/${ws2}/access`, { method: 'PATCH', body: { delta: { users: { 'everyone@getgrist.com': 'viewers' } } } });
  note('public', 'rendre un ESPACE public', `${w.status} ${w.text.slice(0, 100)}`);
  await sleep(5500);
  const rw = await anon.probe(`/docs/${dw}`);
  note('public', 'anonyme GET /docs/{id}, document d’un espace public', `${rw.status} access=${rw.json?.access ?? '-'}`);
  // Le jeu d'essai : un anonyme sur un « public éditeur » écrit-il vraiment ? (document d'essai, ligne factice)
  const wr = await anon.probe(`/docs/${de}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: 'écrit par un anonyme' } }] } });
  note('public', 'anonyme écrit dans le « public éditeur »', `${wr.status}`);
}

// ---------- 2. Règles avancées : table d'appairage et adresses citées, vues par le compte ----------
const da = await mkDoc('Règles avancées');
{
  await owner.api(`/docs/${da}/apply`, { method: 'POST', body: [['AddTable', 'Equipes', [{ id: 'Courriel', type: 'Text' }, { id: 'Equipe', type: 'Text' }, { id: 'Remarque', type: 'Text' }]]] });
  await owner.api(`/docs/${da}/tables/Equipes/records`, { method: 'POST', body: { records: [
    { fields: { Courriel: 'alice@test.gouv.fr', Equipe: 'RH', Remarque: 'remarque confidentielle' } },
    { fields: { Courriel: 'bob@test.gouv.fr', Equipe: 'Achats', Remarque: 'autre remarque confidentielle' } },
  ] } });
  // Une règle d'attribut utilisateur (la table d'appairage) et deux règles qui citent des personnes ou des équipes.
  await owner.api(`/docs/${da}/apply`, { method: 'POST', body: [
    ['AddRecord', '_grist_ACLResources', -1, { tableId: '*', colIds: '*' }],
    ['AddRecord', '_grist_ACLResources', -2, { tableId: 'Notes', colIds: '*' }],
    ['AddRecord', '_grist_ACLRules', null, { resource: -1, userAttributes: JSON.stringify({ name: 'Equipe', tableId: 'Equipes', lookupColId: 'Courriel', charId: 'Email' }) }],
    ['AddRecord', '_grist_ACLRules', null, { resource: -2, aclFormula: "user.Equipe.Equipe == 'RH'", permissionsText: '+R', rulePos: 1 }],
    ['AddRecord', '_grist_ACLRules', null, { resource: -2, aclFormula: "user.Email in ['chef@test.gouv.fr', 'adjoint@test.gouv.fr']", permissionsText: 'all', rulePos: 2 }],
  ] });
  await blind(da);
  await share(da, { [SERVICE]: 'viewers', 'alice@test.gouv.fr': 'editors' });
  await sleep(5500);
  const rules = await service.probe(`/docs/${da}/tables/_grist_ACLRules/records`);
  const rows = (rules.json?.records || []).map(r => r.fields);
  const attr = rows.find(r => r.userAttributes);
  note('appairage', 'le compte lit la règle d’attribut utilisateur', attr ? attr.userAttributes : 'non');
  const cited = [...new Set(rows.flatMap(r => (r.aclFormula || '').match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []))].filter(e => e !== SERVICE);
  note('appairage', 'adresses citées dans les formules des règles', cited.join(', ') || 'aucune');
  const cols = await service.probe(`/docs/${da}/tables/Equipes/columns`);
  note('appairage', 'le compte lit les colonnes de la table d’appairage', `${cols.status} ${(cols.json?.columns || []).map(c => `${c.id}(${c.fields.type})`).join(', ')}`);
  const before = await service.probe(`/docs/${da}/tables/Equipes/records`);
  note('appairage', 'le compte lit les lignes de la table d’appairage (sans exception)', `${before.status} ${before.json?.records?.length ?? '-'} ligne(s)`);
  const principals = await service.probe(`/docs/${da}/tables/_grist_ACLPrincipals/records`);
  note('personnes', '_grist_ACLPrincipals (anciens groupes)', `${principals.status} ${JSON.stringify((principals.json?.records || []).map(r => r.fields.name || r.fields.userEmail || r.fields.groupName)).slice(0, 160)}`);
}

// ---------- 3. Exception : le compte peut lire la SEULE colonne d'adresses de la table d'appairage ----------
{
  const resources = flat(await owner.api(`/docs/${da}/tables/_grist_ACLResources/records`));
  const ruleRows = flat(await owner.api(`/docs/${da}/tables/_grist_ACLRules/records`));
  const known = resources.find(r => r.tableId === 'Equipes' && r.colIds === 'Courriel');
  const actions = [];
  const resId = known ? known.id : -1;
  if (!known) actions.push(['AddRecord', '_grist_ACLResources', -1, { tableId: 'Equipes', colIds: 'Courriel' }]);
  actions.push(['AddRecord', '_grist_ACLRules', null, { resource: resId, aclFormula: `user.Email == '${SERVICE}'`, permissionsText: '+R', rulePos: 1, memo: 'essai : colonne d’adresses seulement' }]);
  await owner.api(`/docs/${da}/apply`, { method: 'POST', body: actions });
  void ruleRows;
  await sleep(5500);
  const r = await service.probe(`/docs/${da}/tables/Equipes/records`);
  note('exception', 'le compte lit Equipes/records', `${r.status} ${JSON.stringify(r.json?.records ?? r.text).slice(0, 200)}`);
  const leakRoutes = [];
  for (const route of ['tables/Equipes/records', 'tables/Equipes/data', 'download/csv?tableId=Equipes', 'download/xlsx', 'download', 'tables/Notes/records', `sql?q=${encodeURIComponent('select * from Equipes')}`]) {
    const x = await service.probe(`/docs/${da}/${route}`);
    const leak = x.text.includes('confidentielle') || x.text.includes('RH') && route.includes('Equipes') && !route.includes('records');
    console.log(`   ${route}: ${x.status}${x.text.includes('confidentielle') ? '  <-- DONNÉE' : ''}${x.text.includes('alice@') ? '  (adresses)' : ''}`);
    if (x.text.includes('confidentielle')) leakRoutes.push(route);
  }
  note('exception', 'autre donnée lue (Remarque, Notes) ?', leakRoutes.length ? `OUI via ${leakRoutes.join(', ')}` : 'non');
  const eq = r.json?.records?.[0]?.fields || {};
  note('exception', 'colonnes rendues au compte', Object.keys(eq).join(', ') || '-');
}

const fs = await import('node:fs');
fs.writeFileSync(process.env.OUT || '/tmp/explore-personnes.json', JSON.stringify(out, null, 2));

// ---------- 4. Document d'un espace personnel : le compte voit-il le propriétaire ? ----------
{
  const paul = await userClient(`paul-${RUN}@test.gouv.fr`);
  const perso = (await paul.api('/orgs')).find(o => o.owner);
  const [pws] = await paul.api(`/orgs/${perso.id}/workspaces`);
  const pd = await paul.api(`/workspaces/${pws.id}/docs`, { method: 'POST', body: { name: `Perso ${RUN}` } });
  await paul.api(`/docs/${pd}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers' } } } });
  await sleep(5500);
  const d = await service.api(`/docs/${pd}`);
  note('propriétaire', 'document d’un espace personnel : propriétaire vu par le compte', JSON.stringify(d.workspace?.org?.owner ? { name: d.workspace.org.owner.name, id: d.workspace.org.owner.id, email: d.workspace.org.owner.email ?? '(absent)' } : null));
  fs.writeFileSync(process.env.OUT || '/tmp/explore-personnes.json', JSON.stringify(out, null, 2));
}
