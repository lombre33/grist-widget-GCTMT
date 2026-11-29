// Exploration : ce que le compte de service voit, document par document, selon son rôle (lecteur, lecteur avec les deux règles, éditeur, propriétaire).
// Prérequis : Grist à authentification par en-tête (port 8485) avec GRIST_ENABLE_SERVICE_ACCOUNTS=true (voir docs/tests.md).
import { collectAll, makeApiFetch, makeAnonFetch } from '../console/collect.mjs';
import { planBlindRules } from '../probe/acl.js';

const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
async function userClient(email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  const withCookie = (path, init = {}) => fetch(`${GRIST}${path}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  const api = async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(`${GRIST}/api${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`${email} ${method} ${path} -> ${r.status} ${await r.text()}`);
    return r.json();
  };
  return { api, key };
}
const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));
const owner = await userClient('owner@test.gouv.fr');
const sa = await owner.api('/service-accounts', { method: 'POST', body: { label: `roles-${Date.now()}`, description: 'essai', expiresAt: '2027-12-31' } });
const org = (await owner.api('/orgs')).find(o => o.domain) || (await owner.api('/orgs'))[0];
const wsId = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Roles ${Date.now()}` } });
async function doc(name, role, rules) {
  const id = await owner.api(`/workspaces/${wsId}/docs`, { method: 'POST', body: { name } });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Titre', type: 'Text' }]], ['AddRecord', 'Notes', null, { Titre: 'secret' }]] });
  const notesRef = flat(await owner.api(`/docs/${id}/tables/_grist_Tables/records`)).find(t => t.tableId === 'Notes').id;
  const cv = await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['CreateViewSection', notesRef, 0, 'custom', null, null]] });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', cv.retValues[0].sectionRef, { title: 'Carte', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url: 'https://widgets.example.org/map/index.html', access: 'full' }) }) }]] });
  const r1 = await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddRecord', '_grist_ACLResources', null, { tableId: 'Notes', colIds: '*' }]] });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddRecord', '_grist_ACLRules', null, { resource: r1.retValues[0], aclFormula: 'user.Email == "intrus@test.gouv.fr"', permissionsText: '-CRUD', rulePos: 1, memo: 'intrus' }]] });
  await owner.api(`/docs/${id}/webhooks`, { method: 'POST', body: { webhooks: [{ fields: { url: 'https://hook.example.org/x', eventTypes: ['add'], tableId: 'Notes', enabled: true } }] } }).catch(e => console.log('webhook', e.message));
  await owner.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users: { 'agent@test.gouv.fr': 'editors' } } } });
  if (rules) {
    const plan = planBlindRules(flat(await owner.api(`/docs/${id}/tables/_grist_ACLResources/records`)), flat(await owner.api(`/docs/${id}/tables/_grist_ACLRules/records`)), sa.login);
    await owner.api(`/docs/${id}/apply`, { method: 'POST', body: plan.actions });
  }
  await owner.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users: { [sa.login]: role } } } });
  return id;
}
const ids = { viewer: await doc('R lecteur', 'viewers'), viewerRules: await doc('R lecteur+règles', 'viewers', true), editor: await doc('R éditeur', 'editors'), owner: await doc('R propriétaire', 'owners') };
await new Promise(r => setTimeout(r, 5500));
const fetchJson = makeApiFetch({ baseUrl: GRIST, apiKey: sa.key });
const res = await collectAll(fetchJson, { gristUrl: GRIST, anonFetch: makeAnonFetch({ baseUrl: GRIST }) });
console.log('compte', res.accountEmail, 'docs vus', res.docs.length);
for (const [k, id] of Object.entries(ids)) {
  const f = res.docs.find(d => d.docId === id);
  console.log('\n==', k, JSON.stringify({ account: f.account, access: f.access && { n: f.access.users?.length }, ruleEmails: f.ruleEmails, wl: f.widgets?.map(w=>w.url), acl: f.acl && { rules: f.acl.rules?.length ?? f.acl.length }, webhooks: f.webhooks, shares: f.shares, widgets: f.widgets?.length, tables: f.tables, errors: f.errors, missing: f.missing }));
  for (const p of [`/api/docs/${id}/tables/Notes/records`, `/api/docs/${id}/sql?q=select%20*%20from%20Notes`, `/api/docs/${id}/access`, `/api/docs/${id}/usersForViewAs`]) {
    const r = await fetch(GRIST + p, { headers: { Authorization: `Bearer ${sa.key}` } });
    console.log('  ', r.status, p.split('/').slice(4).join('/'), (await r.text()).slice(0, 400));
  }
}
const ed = await (await fetch(`${GRIST}/api/docs/${ids.editor}/access`, { headers: { Authorization: `Bearer ${sa.key}` } })).json();
console.log('\néditeur /access :', ed.users.map(u => `${u.email}=${u.access}`).join(', '));
const ow = await (await fetch(`${GRIST}/api/docs/${ids.editor}/access`, { headers: { Authorization: `Bearer ${owner.key}` } })).json();
console.log('propriétaire /access :', ow.users.map(u => `${u.email}=${u.access}`).join(', '));
const vw = await (await fetch(`${GRIST}/api/docs/${ids.viewer}/tables/_grist_ACLRules/records`, { headers: { Authorization: `Bearer ${sa.key}` } })).json();
console.log('lecteur _grist_ACLRules :', JSON.stringify(vw.records.map(r => [r.fields.aclFormula, r.fields.permissionsText])));
