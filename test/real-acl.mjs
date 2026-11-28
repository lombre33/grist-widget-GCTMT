// Essai réel n°2 : le compte d'inventaire (invité en lecteur) voit-il bien la structure sans les données ?
// Il faut deux utilisateurs : un Grist lancé avec l'authentification par en-tête (voir docs/tests.md) :
//   docker run -d --name grist-fa -p 8485:8484 -e GRIST_SANDBOX_FLAVOR=unsandboxed -e GRIST_ADMIN_EMAIL=owner@test.gouv.fr -e GRIST_IN_SERVICE=true \
//     -e APP_HOME_URL=http://localhost:8485 -e GRIST_FORWARD_AUTH_HEADER=X-Forwarded-User -e GRIST_FORCE_LOGIN=true gristlabs/grist:latest
import assert from 'node:assert/strict';
import { planBlindRules } from '../probe/acl.js';

const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
const OWNER = 'owner@test.gouv.fr', SERVICE = 'inventaire@test.gouv.fr', OTHER = 'collegue@test.gouv.fr';
const step = msg => console.log(`✓ ${msg}`);

// Se connecter comme un utilisateur (l'en-tête est ce que ferait le proxy d'authentification), puis garder sa clé API.
async function userClient(email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  assert.ok(cookie, `session pour ${email}`);
  const withCookie = (path, init = {}) => fetch(`${GRIST}${path}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  const api = async (path, { method = 'GET', body, raw } = {}) => {
    const r = await fetch(`${GRIST}/api${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (raw) return r;
    if (!r.ok) throw new Error(`${email} ${method} ${path} -> ${r.status} ${await r.text()}`);
    return r.json();
  };
  return { api, email };
}

const owner = await userClient(OWNER), service = await userClient(SERVICE), other = await userClient(OTHER);
const org = (await owner.api('/orgs')).find(o => o.owner?.name || true);
const [ws] = await owner.api(`/orgs/${org.id}/workspaces`);
const docId = await owner.api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name: 'Document avec données' } });
await owner.api(`/docs/${docId}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Titre', type: 'Text' }, { id: 'Texte', type: 'Text' }]]] });
await owner.api(`/docs/${docId}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Titre: 'Secret', Texte: 'donnée confidentielle' } }] } });
step(`document créé par ${OWNER}, une ligne confidentielle`);

// Les règles : exactement ce que fait « Activer l'inventaire » dans la probe.
const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));
const resources = flat(await owner.api(`/docs/${docId}/tables/_grist_ACLResources/records`));
const rules = flat(await owner.api(`/docs/${docId}/tables/_grist_ACLRules/records`));
const { actions } = planBlindRules(resources, rules, SERVICE);
await owner.api(`/docs/${docId}/apply`, { method: 'POST', body: actions });
step(`règles créées (${actions.length} actions)`);

// Le compte d'inventaire est invité en lecteur, un collègue en éditeur.
await owner.api(`/docs/${docId}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers', [OTHER]: 'editors' } } } });

const rowsOf = async (u, table) => { const r = await u.api(`/docs/${docId}/tables/${table}/records`, { raw: true }); return { status: r.status, body: r.ok ? (await r.json()).records : await r.text() }; };

const notes = await rowsOf(service, 'Notes');
console.log('  compte d’inventaire, table Notes :', notes.status, JSON.stringify(notes.body).slice(0, 120));
assert.ok(notes.status !== 200 || notes.body.length === 0, 'le compte d’inventaire ne lit aucune ligne de Notes');
assert.ok(!JSON.stringify(notes.body).includes('confidentielle'), 'aucune donnée visible');
step('le compte d’inventaire (lecteur) ne voit aucune donnée de la table Notes');

const cols = await service.api(`/docs/${docId}/tables/Notes/columns`, { raw: true });
console.log('  compte d’inventaire, colonnes de Notes :', cols.status);
const tables = await service.api(`/docs/${docId}/tables`, { raw: true });
console.log('  compte d’inventaire, liste des tables :', tables.status);
assert.equal(tables.status, 200, 'la liste des tables reste lisible');
for (const meta of ['_grist_Views_section', '_grist_Tables', '_grist_ACLRules', '_grist_ACLResources', '_grist_Shares']) {
  const r = await rowsOf(service, meta);
  console.log(`  compte d’inventaire, ${meta} :`, r.status, Array.isArray(r.body) ? `${r.body.length} lignes` : String(r.body).slice(0, 80));
  assert.equal(r.status, 200, `${meta} lisible par le compte d'inventaire`);
}
step('structure et règles lisibles par le compte d’inventaire');

// Toutes les routes qui pourraient livrer la donnée à un lecteur aveuglé par les règles.
const leaks = [];
for (const route of ['download', 'download?template=false', 'download/csv?tableId=Notes', 'download/xlsx', 'download/html?tableId=Notes', 'tables/Notes/data', 'tables/Notes/records', 'tables/Notes/records?hidden=true', `sql?q=${encodeURIComponent('select * from Notes')}`, 'timing', 'attachments']) {
  const r = await service.api(`/docs/${docId}/${route}`, { raw: true });
  const body = Buffer.from(await r.arrayBuffer()).toString('latin1');
  const leak = body.includes('confidentielle');
  console.log(`  [lecteur] /${route} : ${r.status}${leak ? '  <-- DONNÉE VISIBLE' : ''}`);
  if (leak) leaks.push(route);
}
{ // Le classeur .xlsx est compressé : on l'ouvre pour chercher la donnée.
  const r = await service.api(`/docs/${docId}/download/xlsx`, { raw: true });
  const { execFileSync } = await import('node:child_process'); const fs = await import('node:fs');
  const f = `/tmp/gc-${Date.now()}.xlsx`; fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  const text = execFileSync('sh', ['-c', `unzip -p ${f} 'xl/*' 2>/dev/null || true`]).toString();
  fs.unlinkSync(f);
  console.log(`  [lecteur] /download/xlsx : ${r.status}, contenu ${text.includes('confidentielle') ? 'DONNÉE VISIBLE' : 'sans donnée'} (${text.length} octets lus)`);
  if (text.includes('confidentielle')) leaks.push('download/xlsx');
}
assert.deepEqual(leaks, [], 'aucune route ne livre la donnée au compte d’inventaire');
step('aucune route de l’API ne livre la donnée au lecteur aveuglé (download, csv, xlsx, sql, records, data)');
const colleague = await rowsOf(other, 'Notes');
assert.equal(colleague.status, 200);
assert.equal(colleague.body.length, 1, 'un autre éditeur voit toujours la donnée (la règle ne vise que le compte)');
step('un autre utilisateur voit toujours ses données (la règle ne vise que le compte)');

// Le compte peut-il lire la liste des accès (pour la console) ?
for (const route of ['access', 'usersForViewAs']) {
  const r = await service.api(`/docs/${docId}/${route}`, { raw: true });
  console.log(`  compte d’inventaire, /${route} :`, r.status, (await r.text()).slice(0, 120));
}
{
  const r = await service.api(`/docs/${docId}/access`, { raw: true });
  console.log('  /access vu par le compte :', (await r.text()));
  const o = await owner.api(`/docs/${docId}/access`);
  console.log('  /access vu par le propriétaire :', JSON.stringify(o).slice(0, 600));
}

// Variante : le compte d'inventaire en PROPRIÉTAIRE, aveugle par la même règle. Peut-il lire les personnes sans lire les données ?
{
  await owner.api(`/docs/${docId}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'owners' } } } });
  await new Promise(r => setTimeout(r, 7000)); // Grist garde les droits en mémoire 5 secondes
  const n = await rowsOf(service, 'Notes');
  console.log('  [propriétaire aveugle] Notes :', n.status, JSON.stringify(n.body).slice(0, 80));
  const a = await service.api(`/docs/${docId}/access`, { raw: true }); const at = await a.json();
  console.log('  [propriétaire aveugle] /access :', a.status, at.users?.length, 'personnes');
  const u = await service.api(`/docs/${docId}/usersForViewAs`, { raw: true });
  console.log('  [propriétaire aveugle] /usersForViewAs :', u.status);
  const rules2 = await service.api(`/docs/${docId}/tables/_grist_ACLRules/records`, { raw: true });
  console.log('  [propriétaire aveugle] règles lisibles :', rules2.status);
  const sql = await service.api(`/docs/${docId}/sql?q=${encodeURIComponent('select * from Notes')}`, { raw: true });
  console.log('  [propriétaire aveugle] SQL sur Notes :', sql.status, (await sql.text()).slice(0, 100));
  for (const r of ['download', 'download/csv?tableId=Notes', 'download/table-schema?tableId=Notes', 'copy']) {
    const d = await service.api(`/docs/${docId}/${r}`, { raw: true }); const body = await d.text();
    console.log(`  [propriétaire aveugle] /${r} :`, d.status, body.includes('confidentielle') ? 'DONNÉE VISIBLE' : 'sans donnée');
  }
  await owner.api(`/docs/${docId}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers' } } } });
  for (const wait of [0, 7000]) {
   await new Promise(r => setTimeout(r, wait));
   for (const r of ['download', 'tables/Notes/records']) {
    const d = await service.api(`/docs/${docId}/${r}`, { raw: true }); const body = await d.text();
    console.log(`  [lecteur redevenu, après ${wait} ms] /${r} :`, d.status, body.includes('confidentielle') ? 'DONNÉE VISIBLE' : 'sans donnée');
   }
  }
}

// Document qui a déjà ses propres règles : une règle de table « tout le monde peut lire » passe avant la règle par défaut. Constaté : sans règle sur la table, le lecteur lisait tout.
{
  const id = await owner.api(`/workspaces/${ws.id}/docs`, { method: 'POST', body: { name: 'Document avec règles existantes' } });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Titre', type: 'Text' }]]] });
  await owner.api(`/docs/${id}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Titre: 'confidentielle' } }] } });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [
    ['AddRecord', '_grist_ACLResources', -1, { tableId: 'Notes', colIds: '*' }],
    ['AddRecord', '_grist_ACLRules', null, { resource: -1, aclFormula: 'True', permissionsText: '+R', rulePos: 1, memo: 'règle existante' }],
  ] });
  const res = flat(await owner.api(`/docs/${id}/tables/_grist_ACLResources/records`)), rls = flat(await owner.api(`/docs/${id}/tables/_grist_ACLRules/records`));
  const { actions: plan } = planBlindRules(res, rls, SERVICE);
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: plan });
  const after = planBlindRules(flat(await owner.api(`/docs/${id}/tables/_grist_ACLResources/records`)), flat(await owner.api(`/docs/${id}/tables/_grist_ACLRules/records`)), SERVICE);
  assert.deepEqual(after.actions, [], 'les règles sont reconnues comme en place (idempotent)');
  await owner.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers' } } } });
  const r = await service.api(`/docs/${id}/tables/Notes/records`, { raw: true }); const text = await r.text();
  console.log('  document avec règle de table existante, lecteur :', r.status, text.slice(0, 80));
  assert.ok(!text.includes('confidentielle'), 'le lecteur ne lit pas la table malgré la règle existante');
  step('document avec règles existantes : le compte reste aveugle');
}
