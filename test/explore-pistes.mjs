// Exploration (29/11/2026) : que débloquent les pistes « webhooks, rôles d'organisation, accès public,
// comptes de service natifs, instantanés, CORS » ? Script d'essai, pas un test du produit.
// Grist à deux utilisateurs (voir docs/tests.md), relancé avec trois réglages d'hébergement en plus :
//   docker run -d --name grist-fa -p 8485:8484 -e GRIST_SANDBOX_FLAVOR=unsandboxed -e GRIST_ADMIN_EMAIL=owner@test.gouv.fr \
//     -e GRIST_IN_SERVICE=true -e APP_HOME_URL=http://localhost:8485 -e GRIST_FORWARD_AUTH_HEADER=X-Forwarded-User \
//     -e GRIST_FORCE_LOGIN=true -e ALLOWED_WEBHOOK_DOMAINS='*' -e GRIST_ENABLE_SERVICE_ACCOUNTS=true gristlabs/grist:latest
// ("*" car Grist n'accepte http que pour localhost.) Écoute les webhooks sur 0.0.0.0:9999 (172.17.0.1 = la machine vue depuis le conteneur Docker).
import http from 'node:http';
import { planBlindRules } from '../probe/acl.js';

const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
const HOOK_HOST = process.env.HOOK_HOST || '172.17.0.1';
const RUN = Date.now().toString(36);
const OWNER = 'owner@test.gouv.fr', SERVICE = 'inventaire@test.gouv.fr', OTHER = `collegue-${RUN}@test.gouv.fr`;
const out = [];
const note = (piste, quoi, resultat) => { out.push({ piste, quoi, resultat }); console.log(`[${piste}] ${quoi} -> ${resultat}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function userClient(email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  const withCookie = (path, init = {}) => fetch(`${GRIST}${path}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  return { email, key, ...apiWithKey(key, email) };
}
function apiWithKey(key, label) {
  const api = async (path, { method = 'GET', body, raw, headers } = {}) => {
    const r = await fetch(`${GRIST}/api${path}`, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    if (raw) return r;
    if (!r.ok) throw new Error(`${label} ${method} ${path} -> ${r.status} ${await r.text()}`);
    return r.json();
  };
  const probe = async (path, opts) => { const r = await api(path, { ...opts, raw: true }); const t = await r.text(); return { status: r.status, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() }; };
  return { api, probe };
}
const anon = apiWithKey(null, 'anonyme');

const owner = await userClient(OWNER), service = await userClient(SERVICE), other = await userClient(OTHER);
const [org] = await owner.api('/orgs');
const ws = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Espace ${RUN}` } });
const mkDoc = async name => {
  const id = await owner.api(`/workspaces/${ws}/docs`, { method: 'POST', body: { name: `${name} ${RUN}` } });
  await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Texte', type: 'Text' }]]] });
  await owner.api(`/docs/${id}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: 'donnée confidentielle' } }] } });
  return id;
};
const blind = async (docId, who = SERVICE) => {
  const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));
  const resources = flat(await owner.api(`/docs/${docId}/tables/_grist_ACLResources/records`));
  const rules = flat(await owner.api(`/docs/${docId}/tables/_grist_ACLRules/records`));
  await owner.api(`/docs/${docId}/apply`, { method: 'POST', body: planBlindRules(resources, rules, who).actions });
};
const leaks = async (client, docId) => {
  const hits = [];
  for (const route of ['tables/Notes/records', 'download/csv?tableId=Notes', `sql?q=${encodeURIComponent('select * from Notes')}`]) {
    const r = await client.probe(`/docs/${docId}/${route}`);
    if (r.text.includes('confidentielle')) hits.push(route);
  }
  return hits.length ? `DONNÉE LUE via ${hits.join(', ')}` : 'aucune donnée';
};

// ---------- 1. Liste des personnes et accès public, par le compte lecteur ----------
const d1 = await mkDoc('Partagé');
await blind(d1);
await owner.api(`/docs/${d1}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers', [OTHER]: 'editors' } } } });
await sleep(5500);
{
  const a = await service.probe(`/docs/${d1}/access`);
  note('personnes', 'lecteur GET /docs/{id}/access', `${a.status}, ${a.json?.users?.length} personne(s) vue(s), personal=${a.json?.personal}`);
  const w = await service.probe(`/workspaces/${ws}/access`);
  note('personnes', 'lecteur GET /workspaces/{id}/access', `${w.status} ${w.json ? `${w.json.users?.length} personne(s), personal=${w.json.personal}` : w.text.slice(0, 80)}`);
  const o = await service.probe(`/orgs/${org.id}/access`);
  note('personnes', 'lecteur GET /orgs/{id}/access', `${o.status} ${o.json ? `${o.json.users?.length} personne(s), personal=${o.json.personal}` : o.text.slice(0, 80)}`);
  const v = await service.probe(`/docs/${d1}/usersForViewAs`);
  note('personnes', 'lecteur GET /docs/{id}/usersForViewAs', `${v.status}`);
  const u = await service.probe(`/orgs/${org.id}/usage`);
  note('usage', 'lecteur GET /orgs/{id}/usage', `${u.status} ${u.text.slice(0, 160)}`);
  const s = await service.probe('/session/access/all');
  note('personnes', 'lecteur GET /session/access/all', `${s.status}, ${s.json?.users?.length ?? '?'} utilisateur(s) (ceux de sa propre session)`);
  const snaps = await service.probe(`/docs/${d1}/snapshots`);
  note('date', 'lecteur GET /docs/{id}/snapshots', `${snaps.status} ${snaps.text.slice(0, 160)}`);
}

// ---------- 2. Accès public : visible sans être invité ? ----------
const d2 = await mkDoc('Public');
await blind(d2);
{
  const before = await anon.probe(`/docs/${d2}`);
  await owner.api(`/docs/${d2}/access`, { method: 'PATCH', body: { delta: { users: { 'everyone@getgrist.com': 'viewers' } } } });
  await sleep(5500);
  const after = await anon.probe(`/docs/${d2}`);
  note('public', 'anonyme GET /docs/{id} avant / après partage public', `${before.status} / ${after.status}`);
  const notInvited = await service.probe(`/docs/${d2}`);
  note('public', 'compte NON invité GET /docs/{id} (doc public)', `${notInvited.status}, access=${notInvited.json?.access}, public=${notInvited.json?.public}`);
  const accNot = await service.probe(`/docs/${d2}/access`);
  note('public', 'compte NON invité GET /docs/{id}/access', `${accNot.status} public=${accNot.json?.public} personal=${accNot.json?.personal}`);
  note('public', 'compte NON invité : données du doc public', await leaks(service, d2));
  note('public', 'anonyme : données du doc public (règles posées pour le seul compte)', await leaks(anon, d2));
  // même question pour un document invité ET public
  await owner.api(`/docs/${d1}/access`, { method: 'PATCH', body: { delta: { users: { 'everyone@getgrist.com': 'viewers' } } } });
  await sleep(5500);
  const inv = await service.probe(`/docs/${d1}/access`);
  note('public', 'compte invité GET /access sur doc invité+public', `public=${inv.json?.public}`);
  const anonD1 = await anon.probe(`/docs/${d1}`);
  note('public', 'anonyme GET /docs/{id} sur doc invité+public', `${anonD1.status}`);
  await owner.api(`/docs/${d1}/access`, { method: 'PATCH', body: { delta: { users: { 'everyone@getgrist.com': null } } } });
}

// ---------- 3. Rôle d'espace / d'organisation pour le compte ----------
{
  const d3 = await mkDoc('Hérité');
  await owner.api(`/workspaces/${ws}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers' } } } });
  await sleep(5500);
  const list = await service.api(`/workspaces/${ws}`);
  note('rôle espace', 'compte lecteur de l’espace : documents listés', `${list.docs.length} (dont un document où aucune règle n'a été posée)`);
  note('rôle espace', 'compte lecteur de l’espace : données d’un doc SANS règle', await leaks(service, d3));
  const wa = await service.probe(`/workspaces/${ws}/access`);
  note('rôle espace', 'lecteur de l’espace GET /workspaces/{id}/access', `${wa.status}, ${wa.json?.users?.length} personne(s), personal=${wa.json?.personal}`);
  await owner.api(`/workspaces/${ws}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: null } } } });
}

// ---------- 4. Webhooks ----------
const received = [];
const server = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { received.push({ url: req.url, body: b }); res.end('ok'); }); }).listen(9999, '0.0.0.0');
{
  const d4 = await mkDoc('Webhook');
  const tables = await owner.api(`/docs/${d4}/tables`);
  note('webhook', 'tables proposées', tables.tables.map(t => t.id).join(', '));
  const add = (tableId, url) => owner.probe(`/docs/${d4}/webhooks`, { method: 'POST', body: { webhooks: [{ fields: { url, eventTypes: ['add', 'update'], tableId, enabled: true } }] } });
  const meta = await add('_grist_ACLRules', `http://${HOOK_HOST}:9999/acl`);
  note('webhook', 'webhook sur _grist_ACLRules (changement de règles)', `${meta.status} ${meta.text.slice(0, 120)}`);
  const ext = await add('Notes', 'https://exemple-hors-liste.fr/hook');
  note('webhook', 'webhook vers un domaine hors ALLOWED_WEBHOOK_DOMAINS', `${ext.status} ${ext.text.slice(0, 100)}`);
  // Avec ALLOWED_WEBHOOK_DOMAINS='*' l'adresse est acceptée : on la retire, sinon ses échecs bloquent la file d'envoi.
  if (ext.json?.webhooks?.[0]?.id) await owner.api(`/docs/${d4}/webhooks/${ext.json.webhooks[0].id}`, { method: 'DELETE' });
  const ok = await add('Notes', `http://${HOOK_HOST}:9999/notes`);
  note('webhook', 'webhook sur Notes vers un domaine autorisé', `${ok.status}`);
  const asViewer = await service.probe(`/docs/${d4}/webhooks`);
  note('webhook', 'lecteur GET /webhooks', `${asViewer.status}`);
  await owner.api(`/docs/${d4}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: 'deuxième donnée confidentielle' } }] } });
  await owner.api(`/docs/${d4}/apply`, { method: 'POST', body: [['AddVisibleColumn', 'Notes', 'Autre', { type: 'Text' }]] });
  for (let i = 0; i < 20 && !received.length; i++) await sleep(500);
  await sleep(1500);
  note('webhook', 'appels reçus', received.length ? received.map(r => `${r.url}: ${r.body.slice(0, 120)}`).join(' | ') : 'aucun');
  note('webhook', 'le corps contient la donnée ?', received.some(r => r.body.includes('confidentielle')) ? 'OUI : le webhook envoie les lignes' : 'non');
}

// ---------- 5. Comptes de service natifs (GRIST_ENABLE_SERVICE_ACCOUNTS) ----------
{
  const sa = await owner.probe('/service-accounts', { method: 'POST', body: { label: `inventaire-${RUN}`, description: 'essai', expiresAt: new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10) } });
  note('compte natif', 'POST /service-accounts', `${sa.status} ${sa.json ? `login=${sa.json.login}` : sa.text.slice(0, 120)}`);
  if (sa.json?.key) {
    const d5 = await mkDoc('Compte natif');
    await blind(d5, sa.json.login);
    await owner.api(`/docs/${d5}/access`, { method: 'PATCH', body: { delta: { users: { [sa.json.login]: 'viewers' } } } });
    await sleep(5500);
    const nat = apiWithKey(sa.json.key, 'compte natif');
    const t = await nat.probe(`/docs/${d5}/tables`);
    note('compte natif', 'compte natif invité en lecteur : structure', `${t.status}`);
    note('compte natif', 'compte natif : données', await leaks(nat, d5));
    const orgs = await nat.probe('/orgs');
    note('compte natif', 'compte natif GET /orgs', `${orgs.status} ${orgs.text.slice(0, 100)}`);
  }
}

// ---------- 6. CORS ----------
{
  const pre = await fetch(`${GRIST}/api/orgs`, { method: 'OPTIONS', headers: { Origin: 'https://lombre33.github.io', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
  note('cors', 'pré-requête depuis lombre33.github.io avec Authorization', `ACAO=${pre.headers.get('access-control-allow-origin')} ACAH=${pre.headers.get('access-control-allow-headers')}`);
}

server.close();
const fs = await import('node:fs');
fs.writeFileSync(process.env.OUT || '/tmp/explore-pistes.json', JSON.stringify(out, null, 2));
