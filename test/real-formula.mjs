// Essai réel de la collecte par formule (option A du guide) : la console collecte avec la clé du compte d'inventaire sans rien hors de Grist,
// par la formule REQUEST() du document de la DSI. Deux Grist locaux :
//   GRIST_REQ (8486) : REQUEST activée. Grist doit se joindre lui-même à la même adresse que nous, d'où PORT=8486 des deux côtés :
//     docker run -d --name grist-req -p 8486:8486 -e PORT=8486 -e GRIST_SANDBOX_FLAVOR=unsandboxed -e GRIST_ADMIN_EMAIL=owner@test.gouv.fr \
//       -e GRIST_IN_SERVICE=true -e APP_HOME_URL=http://localhost:8486 -e GRIST_FORWARD_AUTH_HEADER=X-Forwarded-User -e GRIST_FORCE_LOGIN=true \
//       -e GRIST_ENABLE_SERVICE_ACCOUNTS=true -e GRIST_ENABLE_REQUEST_FUNCTION=1 gristlabs/grist:latest
//   GRIST_FA  (8485) : REQUEST coupée (réglage par défaut), voir test/explore-pistes.mjs.
// Vérifie : la collecte complète par la formule, aucune donnée lue, la clé illisible et inutilisable par un éditeur du document de la DSI,
// le retrait de la clé, et le message quand l'instance n'a pas REQUEST.
import { createGristBackend } from '../console/public/backend-grist.js';
import { restGrist } from '../console/collector.mjs';
import { planBlindRules } from '../probe/acl.js';
import { KEY_TABLE, REQ_TABLE, requestFormula } from '../console/public/formula-collect.js';
import { serveFiles } from './csp-files.mjs';
import { createRequire } from 'node:module';

const RUN = Date.now().toString(36);
const OWNER = 'owner@test.gouv.fr', SERVICE = 'inventaire@test.gouv.fr', EDITOR = `editeur-${RUN}@test.gouv.fr`;
let failures = 0;
const check = (ok, what, detail = '') => { if (!ok) failures++; console.log(`${ok ? '  ok ' : '  ÉCHEC'} ${what}${detail ? ` (${detail})` : ''}`); };
const flat = rs => (rs.records || []).map(r => ({ id: r.id, ...r.fields }));

async function client(GRIST, email) {
  const res = await fetch(`${GRIST}/auth/login?next=/`, { headers: { 'X-Forwarded-User': email }, redirect: 'manual' });
  const cookie = (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(c => c.startsWith('grist_core=')).join('; ');
  const withCookie = (path, init = {}) => fetch(`${GRIST}${path}`, { ...init, headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...init.headers } });
  let key = (await (await withCookie('/api/profile/apikey')).text()).replace(/"/g, '');
  if (!key || key.startsWith('{')) key = (await (await withCookie('/api/profile/apikey', { method: 'POST', body: '{}' })).text()).replace(/"/g, '');
  const raw = (path, { method = 'GET', body } = {}) => fetch(`${GRIST}/api${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const api = async (path, opts) => { const r = await raw(path, opts); if (!r.ok) throw new Error(`${email} ${opts?.method || 'GET'} ${path} -> ${r.status} ${await r.text()}`); return r.json(); };
  return { email, key, api, raw };
}

async function setup(GRIST) {
  const owner = await client(GRIST, OWNER), service = await client(GRIST, SERVICE), editor = await client(GRIST, EDITOR);
  const [org] = await owner.api('/orgs');
  const ws = await owner.api(`/orgs/${org.id}/workspaces`, { method: 'POST', body: { name: `Formule ${RUN}` } });
  const agentDoc = async (name, publicRole = null) => {
    const id = await owner.api(`/workspaces/${ws}/docs`, { method: 'POST', body: { name: `${name} ${RUN}` } });
    await owner.api(`/docs/${id}/apply`, { method: 'POST', body: [['AddTable', 'Notes', [{ id: 'Texte', type: 'Text' }]]] });
    await owner.api(`/docs/${id}/tables/Notes/records`, { method: 'POST', body: { records: [{ fields: { Texte: 'donnée confidentielle' } }] } });
    const resources = flat(await owner.api(`/docs/${id}/tables/_grist_ACLResources/records`));
    const rules = flat(await owner.api(`/docs/${id}/tables/_grist_ACLRules/records`));
    await owner.api(`/docs/${id}/apply`, { method: 'POST', body: planBlindRules(resources, rules, SERVICE).actions });
    const users = { [SERVICE]: 'viewers', ...(publicRole ? { 'everyone@getgrist.com': publicRole } : {}) };
    await owner.api(`/docs/${id}/access`, { method: 'PATCH', body: { delta: { users } } });
    return id;
  };
  const docA = await agentDoc('Agent A');
  const docB = await agentDoc('Agent B public', 'editors');
  const dsi = await owner.api(`/workspaces/${ws}/docs`, { method: 'POST', body: { name: `DSI ${RUN}` } });
  await owner.api(`/docs/${dsi}/access`, { method: 'PATCH', body: { delta: { users: { [EDITOR]: 'editors' } } } });
  const backend = createGristBackend({ grist: restGrist({ api: `${GRIST}/api`, docId: dsi, key: owner.key }), formulaOptions: { poll: 200, timeout: 30000 } });
  await backend.prepare();
  await backend.saveSettings({ gristUrl: GRIST });
  return { owner, service, editor, docA, docB, dsi, backend };
}

// ---------------------------------------------------------------- REQUEST activée
{
  const GRIST = process.env.GRIST_REQ || 'http://localhost:8486';
  console.log(`\n# REQUEST activée (${GRIST})`);
  const { owner, service, editor, docA, docB, dsi, backend } = await setup(GRIST);

  const noKey = await backend.collect(null, {}).then(() => 'collecte', e => e.message);
  check(noKey === 'key', 'sans clé ni formule, la collecte demande la clé', noKey);

  let state = await backend.enableFormulaCollect({ apiKey: service.key, by: OWNER });
  check(Boolean(state.formulaCollect?.since), 'collecte par formule installée (Reglages.formulaCollect)');
  const settings = flat(await owner.api(`/docs/${dsi}/tables/Reglages/records`));
  check(!JSON.stringify(settings).includes(service.key), 'la clé n’est pas dans Reglages');

  const diag = await backend.testFormulaCollect();
  check(diag.kind === 'ok' && diag.who === SERVICE, 'test par la formule : le compte d’inventaire répond', JSON.stringify(diag));

  const t0 = Date.now();
  state = await backend.collect(null, {});
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const byId = new Map(state.docs.map(d => [d.docId, d]));
  const a = byId.get(docA), b = byId.get(docB);
  check(a && b, `collecte par la formule : les deux documents d’agent remontent sans probe (${secs} s)`, `${state.docs.length} documents`);
  check(a?.tables?.some(t => t.id === 'Notes' || t.tableId === 'Notes' || t.name === 'Notes'), 'la structure est lue (table Notes)', JSON.stringify(a?.tables || []).slice(0, 120));
  check((a?.rules || a?.accessRules || []).length > 0 || JSON.stringify(a).includes('Ground Control'), 'les règles sont lues');
  check(b?.publicAccess?.state === 'public' && b?.publicAccess?.role === 'editors', 'le public en écriture est vu', JSON.stringify(b?.publicAccess));
  const fiches = JSON.stringify(flat(await owner.api(`/docs/${dsi}/tables/Fiches/records`)));
  check(!fiches.includes('confidentielle'), 'aucune donnée dans les fiches');
  const left = flat(await owner.api(`/docs/${dsi}/tables/${REQ_TABLE}/records`));
  check(left.length === 0, 'la table Requetes est vidée après la collecte', `${left.length} lignes`);

  // Rafraîchissement : une nouvelle table dans A est vue à la collecte suivante (pas de réponse gardée en cache).
  await owner.api(`/docs/${docA}/apply`, { method: 'POST', body: [['AddTable', 'Nouvelle', [{ id: 'X', type: 'Text' }]]] });
  state = await backend.collect(null, {});
  check(JSON.stringify(state.docs.find(d => d.docId === docA)).includes('Nouvelle'), 'la collecte suivante voit le changement');

  // Un document passé à la corbeille, relu seul (ce que fait l'écoute) : la formule classe comme la collecte directe.
  await owner.api(`/docs/${docA}/remove`, { method: 'POST' });
  const one = await backend.collectOne(docA, {}).catch(e => ({ error: e.message }));
  check(one.gone === 'trash' || one.gone === 'missing' || one.gone === 'deleted', 'un document à la corbeille est reconnu par la formule', JSON.stringify(one));

  // ---- Sécurité : un éditeur du document de la DSI.
  const keyAsEditor = await editor.raw(`/docs/${dsi}/tables/${KEY_TABLE}/records`);
  const keyText = await keyAsEditor.text();
  check(!keyText.includes(service.key), `l’éditeur ne lit pas la clé (${keyAsEditor.status})`);
  const modify = await editor.raw(`/docs/${dsi}/apply`, { method: 'POST', body: [['ModifyColumn', REQ_TABLE, 'Reponse', { formula: `return ${KEY_TABLE}.all[0].Cle` }]] });
  check(!modify.ok, `l’éditeur ne peut pas changer la formule (${modify.status})`);
  const addCol = await editor.raw(`/docs/${dsi}/apply`, { method: 'POST', body: [['AddColumn', REQ_TABLE, 'Fuite', { isFormula: true, formula: `${KEY_TABLE}.all[0].Cle` }]] });
  check(!addCol.ok, `l’éditeur ne peut pas ajouter de formule (${addCol.status})`);
  const tries = ['/api/profile/apikey', 'https://exemple.invalid/api/orgs', '/api/orgs/../profile/apikey', '/api/docs/x/sql'];
  const ins = await editor.api(`/docs/${dsi}/tables/${REQ_TABLE}/records`, { method: 'POST', body: { records: tries.map(Url => ({ fields: { Url, Tic: 'essai' } })) } });
  await new Promise(r => setTimeout(r, 2500));
  const got = flat(await editor.api(`/docs/${dsi}/tables/${REQ_TABLE}/records`));
  check(got.every(r => r.Reponse === null || r.Reponse === ''), 'la formule refuse les routes hors liste (clé, autre hôte, détour, sql)', got.map(r => String(r.Reponse).slice(0, 30)).join(' | '));
  check(!JSON.stringify(got).includes(service.key), 'la clé ne sort pas par la table Requetes');
  await owner.api(`/docs/${dsi}/apply`, { method: 'POST', body: [['BulkRemoveRecord', REQ_TABLE, ins.records.map(r => r.id)]] });
  const dl = await editor.raw(`/docs/${dsi}/download`);
  const dlBody = Buffer.from(await dl.arrayBuffer()).toString('latin1');
  check(!dlBody.includes(service.key), `l’éditeur ne récupère pas la clé en téléchargeant le document (${dl.status})`);
  const ownerDl = await owner.raw(`/docs/${dsi}/download`);
  check(Buffer.from(await ownerDl.arrayBuffer()).toString('latin1').includes(service.key), 'le propriétaire, lui, a la clé dans sa copie (exception S6 attendue)');

  // L'historique : un éditeur connecté au moment où la clé change, puis la comparaison de deux états du document.
  const states = (await editor.api(`/docs/${dsi}/states`)).states || [];
  const before = states[0]?.h;
  const seen = [];
  const ws = new WebSocket(`${GRIST.replace(/^http/, 'ws')}/?clientId=&counter=0&newClient=1&browserSettings=%7B%7D`, { headers: { Authorization: `Bearer ${editor.key}` } });
  await new Promise((resolve, reject) => {
    ws.onmessage = m => { const d = String(m.data); seen.push(d); if (d.includes('clientConnect')) ws.send(JSON.stringify({ reqId: 0, method: 'openDoc', args: [dsi] })); else if (d.includes('"reqId":0')) resolve(); };
    ws.onerror = reject; setTimeout(resolve, 5000);
  });
  const newKey = (await service.api('/profile/apikey', { method: 'POST', body: {} }).catch(() => null)) || service.key;
  await backend.enableFormulaCollect({ apiKey: String(newKey), by: OWNER });
  await new Promise(r => setTimeout(r, 1500));
  ws.close();
  check(seen.length > 1 && !seen.join('').includes(String(newKey)), `l’éditeur connecté ne reçoit pas la nouvelle clé (${seen.length} messages)`);
  const cmp = before ? await editor.raw(`/docs/${dsi}/compare?left=${before}&right=HEAD`) : null;
  const cmpText = cmp ? await cmp.text() : '';
  check(!cmpText.includes(String(newKey)) && !cmpText.includes(service.key), `la comparaison d’états ne montre pas la clé à l’éditeur (${cmp?.status ?? 'sans état'})`);
  service.key = String(newKey);

  // ---- Retrait.
  state = await backend.disableFormulaCollect();
  check(!state.formulaCollect, 'collecte par formule arrêtée');
  const keys = flat(await owner.api(`/docs/${dsi}/tables/${KEY_TABLE}/records`));
  check(keys.length === 0, 'la clé est effacée du document');
  const after = await backend.collect(null, {}).then(() => 'collecte', e => e.message);
  check(after === 'key', 'après retrait, la collecte redemande la clé');
}

// ---------------------------------------------------------------- Dans le vrai widget de la console (vrai grist-plugin-api, Chromium)
{
  const GRIST = process.env.GRIST_REQ || 'http://localhost:8486';
  console.log(`\n# Dans le widget de la console (${GRIST})`);
  const { owner, service, editor, docA, docB, dsi } = await setup(GRIST);
  const FILES_PORT = 8792;
  const files = await serveFiles({ port: FILES_PORT, gristOrigin: new URL(GRIST).origin });
  const tableRef = flat(await owner.api(`/docs/${dsi}/tables/_grist_Tables/records`)).find(t => t.tableId === 'Fiches').id;
  const res = await owner.api(`/docs/${dsi}/apply`, { method: 'POST', body: [['CreateViewSection', tableRef, 0, 'custom', null, null]] });
  const url = `http://localhost:${FILES_PORT}/console/public/widget.html`;
  await owner.api(`/docs/${dsi}/apply`, { method: 'POST', body: [['UpdateRecord', '_grist_Views_section', res.retValues[0].sectionRef, { title: 'Ground Control', options: JSON.stringify({ customView: JSON.stringify({ mode: 'url', url, access: 'full', pluginId: '', sectionId: '' }) }) }]] });
  const view = res.retValues[0].viewRef;
  const [org] = await owner.api('/orgs');
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const pluginSource = await (await fetch(`${GRIST}/grist-plugin-api.js`)).text();
  const problems = [];
  const widgetFor = async email => {
    const ctx = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-User': email } });
    await ctx.route('https://docs.getgrist.com/grist-plugin-api.js', r => r.fulfill({ contentType: 'text/javascript', body: pluginSource }));
    const page = await ctx.newPage();
    page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
    await page.goto(`${GRIST}/o/${org.domain || 'docs'}/doc/${dsi}/p/${view}`);
    for (let i = 0; i < 60 && !page.frames().find(f => f.url().startsWith(url)); i++) await page.waitForTimeout(500);
    const frame = page.frames().find(f => f.url().startsWith(url));
    await frame.waitForFunction(() => window.grist?.docApi, null, { timeout: 30000 });
    return { page, frame, ctx };
  };
  const ownerW = await widgetFor(OWNER);
  // L'installation change les règles d'accès : Grist recharge alors le document, et le widget avec. On attend le nouveau cadre.
  await ownerW.frame.evaluate(async ({ apiKey }) => {
    const { createGristBackend } = await import('./backend-grist.js');
    const b = createGristBackend({ grist: window.grist });
    await b.enableFormulaCollect({ apiKey, by: 'essai' });
  }, { apiKey: service.key }).catch(e => { if (!/detached|destroyed/.test(e.message)) throw e; });
  await ownerW.page.waitForTimeout(3000);
  for (let i = 0; i < 60 && !ownerW.page.frames().find(f => f.url().startsWith(url) && !f.isDetached()); i++) await ownerW.page.waitForTimeout(500);
  const reborn = ownerW.page.frames().find(f => f.url().startsWith(url) && !f.isDetached());
  await reborn.waitForFunction(() => window.grist?.docApi, null, { timeout: 30000 });
  const out = await reborn.evaluate(async () => {
    const { createGristBackend } = await import('./backend-grist.js');
    const b = createGristBackend({ grist: window.grist, formulaOptions: { poll: 300 } });
    const diag = await b.testFormulaCollect();
    const t0 = Date.now();
    const d = await b.collect(null, {});
    return { diag, flag: d.formulaCollect, secs: (Date.now() - t0) / 1000, docs: d.docs.map(f => ({ id: f.docId, tables: (f.tables || []).map(t => t.id), pub: f.publicAccess?.role || null })) };
  });
  check(Boolean(out.flag?.since), 'widget du propriétaire : installation enregistrée malgré le rechargement');
  check(out.diag.kind === 'ok' && out.diag.who === SERVICE, 'widget du propriétaire : test par la formule', JSON.stringify(out.diag));
  const ids = out.docs.map(d => d.id);
  check(ids.includes(docA) && ids.includes(docB), `widget du propriétaire : collecte par la formule, sans programme (${out.secs.toFixed(1)} s)`, JSON.stringify(out.docs));
  check(out.docs.find(d => d.id === docB)?.pub === 'editors', 'widget : le public en écriture est vu');
  await ownerW.ctx.close();

  // Un éditeur de la DSI ouvre la console : il peut collecter par la formule, il ne lit pas la clé.
  const edW = await widgetFor(EDITOR);
  const ed = await edW.frame.evaluate(async ({ key }) => {
    const { createGristBackend } = await import('./backend-grist.js');
    const b = createGristBackend({ grist: window.grist, formulaOptions: { poll: 300 } });
    const keyTable = await window.grist.docApi.fetchTable('CleInventaire').then(t => JSON.stringify(t), e => `refus : ${e.message}`);
    const d = await b.collect(null, {}).catch(e => ({ error: e.message, docs: [] }));
    return { keyLeak: keyTable.includes(key), keyTable: keyTable.slice(0, 80), docs: d.docs.length, error: d.error || null };
  }, { key: service.key });
  check(!ed.keyLeak, 'widget de l’éditeur : la table de la clé est illisible', ed.keyTable);
  check(ed.docs >= 2 && !ed.error, 'widget de l’éditeur : la collecte par la formule marche', JSON.stringify(ed));
  await edW.ctx.close();
  check(problems.length === 0, 'aucune erreur de page', problems.join(' | '));
  await browser.close(); files.close();
}

// ---------------------------------------------------------------- REQUEST coupée
{
  const GRIST = process.env.GRIST_FA || 'http://localhost:8485';
  console.log(`\n# REQUEST coupée (${GRIST})`);
  const { service, backend } = await setup(GRIST);
  await backend.enableFormulaCollect({ apiKey: service.key });
  const diag = await backend.testFormulaCollect();
  check(diag.kind === 'network' && diag.formula === 'disabled', 'le test dit que l’instance n’a pas REQUEST', JSON.stringify(diag));
  const r = await backend.collect(null, {}).then(() => 'collecte', e => `${e.formula || ''} ${e.message}`);
  check(/disabled/.test(r), 'la collecte échoue avec la même raison', r);
  await backend.disableFormulaCollect();
}

console.log(`\n${failures ? `${failures} échec(s)` : 'Tout est passé.'}  (formule : ${requestFormula('https://grist.exemple.fr').split('\n').length} lignes)`);
process.exit(failures ? 1 : 0);
