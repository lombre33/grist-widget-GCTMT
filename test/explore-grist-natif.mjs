// Exploration (29/11/2026) : peut-on tout faire tourner DANS Grist, sans programme à côté ?
// Deux mécanismes de Grist s'exécutent côté serveur sans navigateur : les « automations » (déclencheurs) et la fonction de formule REQUEST().
// Script d'essai, pas un test du produit. Deux Grist locaux (voir test/explore-pistes.mjs pour le premier) :
//   GRIST_FA  (8485) : REQUEST désactivée (réglage par défaut de Grist)
//   GRIST_REQ (8486) : le même avec -e GRIST_ENABLE_REQUEST_FUNCTION=1
//   docker run -d --name grist-req -p 8486:8484 -e GRIST_SANDBOX_FLAVOR=unsandboxed -e GRIST_ADMIN_EMAIL=owner@test.gouv.fr \
//     -e GRIST_IN_SERVICE=true -e APP_HOME_URL=http://localhost:8486 -e GRIST_FORWARD_AUTH_HEADER=X-Forwarded-User \
//     -e GRIST_FORCE_LOGIN=true -e GRIST_ENABLE_SERVICE_ACCOUNTS=true -e GRIST_ENABLE_REQUEST_FUNCTION=1 gristlabs/grist:latest
// Le serveur Grist s'appelle lui-même sur http://localhost:8484 (l'adresse vue depuis son conteneur).
import { planBlindRules } from '../probe/acl.js';

const RUN = Date.now().toString(36);
const OWNER = 'owner@test.gouv.fr', SERVICE = 'inventaire@test.gouv.fr';
const INSIDE = process.env.GRIST_INSIDE || 'http://localhost:8484';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = [];
const note = (quoi, resultat) => { out.push({ quoi, resultat }); console.log(`- ${quoi} -> ${resultat}`); };

async function client(GRIST, email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  const withCookie = (path, init = {}) => fetch(`${GRIST}${path}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  const api = async (path, { method = 'GET', body, raw } = {}) => {
    const r = await fetch(`${GRIST}/api${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (raw) return r;
    if (!r.ok) throw new Error(`${email} ${method} ${path} -> ${r.status} ${await r.text()}`);
    return r.json();
  };
  return { email, key, api };
}
const flat = rs => rs.records.map(r => ({ id: r.id, ...r.fields }));

async function scenario(GRIST, label) {
  console.log(`\n# ${label} (${GRIST})`);
  const owner = await client(GRIST, OWNER), service = await client(GRIST, SERVICE);
  const [org] = await owner.api('/orgs');
  const ws = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Natif ${RUN}` } });
  // Un document d'agent, aveuglé pour le compte d'inventaire.
  const agent = await owner.api(`/workspaces/${ws}/docs`, { method: 'POST', body: { name: `Agent ${RUN}` } });
  await owner.api(`/docs/${agent}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Texte', type: 'Text' }]]] });
  await owner.api(`/docs/${agent}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: 'donnée confidentielle' } }] } });
  await owner.api(`/docs/${agent}/access`, { method: 'PATCH', body: { delta: { users: { [SERVICE]: 'viewers' } } } });
  const resources = flat(await owner.api(`/docs/${agent}/tables/_grist_ACLResources/records`));
  const rules = flat(await owner.api(`/docs/${agent}/tables/_grist_ACLRules/records`));
  await owner.api(`/docs/${agent}/apply`, { method: 'POST', body: planBlindRules(resources, rules, SERVICE).actions });

  // Le document de la DSI : une table Collecte où une formule REQUEST appelle l'API avec la clé du compte, côté serveur.
  const dsi = await owner.api(`/workspaces/${ws}/docs`, { method: 'POST', body: { name: `DSI ${RUN}` } });
  const formula = [
    'r = REQUEST($Url, params={"t": $Tic}, headers={"Authorization": "Bearer " + $Cle})',
    'return "%s %s" % (r.status_code, r.text[:4000])',
  ].join('\n');
  await owner.api(`/docs/${dsi}/apply`, { method: 'POST', body: [['AddTable', 'Collecte', [
    { id: 'Url', type: 'Text' }, { id: 'Cle', type: 'Text' }, { id: 'Tic', type: 'Text' },
    { id: 'Reponse', type: 'Any', isFormula: true, formula },
  ]]] });
  const rows = [
    ['fiche', `${INSIDE}/api/docs/${agent}`],
    ['regles', `${INSIDE}/api/docs/${agent}/tables/_grist_ACLRules/records`],
    ['donnees', `${INSIDE}/api/docs/${agent}/tables/Notes/records`],
    ['acces', `${INSIDE}/api/docs/${agent}/access`],
    ['tables', `${INSIDE}/api/docs/${agent}/tables`],
  ];
  await owner.api(`/docs/${dsi}/tables/Collecte/records`, { method: 'POST', body: { records: rows.map(([, Url]) => ({ fields: { Url, Cle: service.key, Tic: '1' } })) } });
  const read = async () => {
    for (let i = 0; i < 20; i++) {
      const raw = await owner.api(`/docs/${dsi}/tables/Collecte/records`);
      const recs = raw.records.map(r => ({ id: r.id, ...r.fields, erreur: r.errors?.Reponse }));
      if (recs.every(r => r.erreur)) return recs;
      if (recs.every(r => r.Reponse !== null && !(Array.isArray(r.Reponse) && r.Reponse[0] === 'P'))) return recs;
      await sleep(500);
    }
    return flat(await owner.api(`/docs/${dsi}/tables/Collecte/records`));
  };
  const show = v => (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\s+/g, ' ').slice(0, 160);
  let recs = await read();
  rows.forEach(([name], i) => note(`${label} : REQUEST ${name}`, show(recs[i].erreur ? `erreur : ${recs[i].erreur}` : recs[i].Reponse)));
  const leak = recs.some(r => String(r.Reponse).includes('confidentielle'));
  note(`${label} : donnée lue par la formule`, leak ? 'OUI (fuite)' : 'non');

  // Rafraîchir : changer Tic relance la requête (les réponses sont gardées en cache pour une même requête).
  await owner.api(`/docs/${agent}/apply`, { method: 'POST', body: [['AddTable', 'Nouvelle', [{ id: 'A', type: 'Text' }]]] });
  const before = String(recs[4].Reponse);
  await owner.api(`/docs/${dsi}/tables/Collecte/records`, { method: 'PATCH', body: { records: recs.map(r => ({ id: r.id, fields: { Tic: '2' } })) } });
  await sleep(4000);
  recs = await read();
  note(`${label} : après un changement de Tic, la formule relit (nouvelle table vue)`, String(recs[4].Reponse) !== before ? `oui (${String(recs[4].Reponse).includes('Nouvelle') ? 'Nouvelle présente' : '?'})` : 'non (même réponse)');
  const after = String(recs[0].Reponse);
  note(`${label} : relu à l'ouverture suivante (document rechargé)`, await (async () => {
    await owner.api(`/docs/${dsi}/force-reload`, { method: 'POST' });
    const again = await read();
    return String(again[0].Reponse) === after ? 'même valeur (gardée en cache tant que Tic ne change pas)' : 'valeur différente';
  })());

  // Les automations : quelles actions le Grist « core » accepte.
  const tableRef = flat(await owner.api(`/docs/${dsi}/tables/_grist_Tables/records`)).find(t => t.tableId === 'Collecte')?.id;
  for (const action of [{ type: 'email', to: OWNER, subject: 'Alerte', body: 'x' }, { type: 'webhook', url: 'https://example.com/hook' }]) {
    const r = await owner.api(`/docs/${dsi}/triggers`, { method: 'POST', body: { records: [{ fields: { tableRef, label: `essai ${action.type}`, enabled: true, actions: JSON.stringify([{ id: '', ...action }]) } }] }, raw: true });
    note(`${label} : automation « ${action.type} »`, `${r.status} ${(await r.text()).slice(0, 120)}`);
  }
}

await scenario(process.env.GRIST_FA || 'http://localhost:8485', 'REQUEST désactivée');
await scenario(process.env.GRIST_REQ || 'http://localhost:8486', 'REQUEST activée');
console.log('\n' + JSON.stringify(out, null, 1));
