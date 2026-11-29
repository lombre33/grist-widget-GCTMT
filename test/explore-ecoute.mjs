// Exploration n°3 (29/11/2026) : écoute en direct d'un document par le compte d'inventaire (WebSocket de Grist, avec sa clé).
// Script d'essai, pas un test du produit. Demande le paquet ws (npm i --no-save ws) et le Grist de test/explore-pistes.mjs (port 8485).
import WebSocket from 'ws';
import { planBlindRules } from '../probe/acl.js';
const G='http://localhost:8485', SERVICE='inventaire@test.gouv.fr';
const login=async e=>{const res=await fetch(`${G}/auth/login?next=/`,{headers:{'X-Forwarded-User':e},redirect:'manual'});const c=res.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>c.startsWith('grist_core=')).join('; ');let k=(await (await fetch(`${G}/api/profile/apikey`,{headers:{Cookie:c,'X-Requested-With':'XMLHttpRequest'}})).text()).replace(/"/g,'');if(!k||k.startsWith('{'))k=(await (await fetch(`${G}/api/profile/apikey`,{method:'POST',headers:{Cookie:c,'X-Requested-With':'XMLHttpRequest','Content-Type':'application/json'},body:'{}'})).text()).replace(/"/g,'');return k};
const ko=await login('owner@test.gouv.fr'), ks=await login(SERVICE), ka=await login('alice@test.gouv.fr');
const A=k=>async(p,m='GET',b)=>{const r=await fetch(`${G}/api${p}`,{method:m,headers:{Authorization:`Bearer ${k}`,'Content-Type':'application/json'},body:b&&JSON.stringify(b)});const t=await r.text();if(!r.ok)throw new Error(p+' '+r.status+' '+t);try{return JSON.parse(t)}catch{return t}};
const O=A(ko), AL=A(ka);
const flat=rs=>rs.records.map(r=>({id:r.id,...r.fields}));
const [org]=await O('/orgs'); const [ws]=await O(`/orgs/${org.id}/workspaces`);
const doc=await O(`/workspaces/${ws.id}/docs`,'POST',{name:'WS essai'});
await O(`/docs/${doc}/apply`,'POST',[['AddTable','Notes',[{id:'Texte',type:'Text'}]]]);
await O(`/docs/${doc}/tables/Notes/records`,'POST',{records:[{fields:{Texte:'donnée confidentielle'}}]});
const res=flat(await O(`/docs/${doc}/tables/_grist_ACLResources/records`)), rules=flat(await O(`/docs/${doc}/tables/_grist_ACLRules/records`));
await O(`/docs/${doc}/apply`,'POST',planBlindRules(res,rules,SERVICE).actions);
await O(`/docs/${doc}/access`,'PATCH',{delta:{users:{[SERVICE]:'viewers','alice@test.gouv.fr':'editors'}}});
await new Promise(r=>setTimeout(r,5500));

const sock=new WebSocket(`ws://localhost:8485/o/${org.domain||'docs'}/?clientId=&counter=0&newClient=1&browserSettings=${encodeURIComponent('{"timezone":"Europe/Paris"}')}`,{headers:{Authorization:`Bearer ${ks}`}});
const msgs=[]; let reqId=0; const pending=new Map();
sock.on('message',m=>{const x=JSON.parse(m.toString()); if(x.reqId!==undefined&&pending.has(x.reqId)){pending.get(x.reqId)(x);pending.delete(x.reqId)} else msgs.push(x)});
const call=(method,...args)=>new Promise(r=>{const id=reqId++;pending.set(id,r);sock.send(JSON.stringify({reqId:id,method,args}))});
await new Promise((r,j)=>{sock.on('open',r);sock.on('error',j)});
await new Promise(r=>setTimeout(r,500));
console.log('connect:', JSON.stringify(msgs.shift()).slice(0,300));
const open=await call('openDoc',doc);
if(open.error) console.log('openDoc error', open.error);
const d=open.data||{};
console.log('openDoc keys:', Object.keys(d).join(','), 'user:', JSON.stringify(d.user||d.userOverride||null)?.slice(0,200));
console.log('log (recent actions) :', (d.log||[]).length, 'entrées ; dernière :', JSON.stringify((d.log||[]).slice(-1)));
console.log('contains data?', JSON.stringify(d).includes('confidentielle'));
const fd=d.docFD;
const ra=await call('getRecentActions',fd,false); console.log('getRecentActions:', JSON.stringify(ra).slice(0,300));
const us=await call('listActiveUserProfiles',fd).catch(e=>e); console.log('presence:', JSON.stringify(us).slice(0,200));
// Alice change une donnée, puis la structure ; le propriétaire change une règle.
await AL(`/docs/${doc}/tables/Notes/records`,'POST',{records:[{fields:{Texte:'nouvelle donnée confidentielle'}}]});
await AL(`/docs/${doc}/apply`,'POST',[['AddVisibleColumn','Notes','Colonne_ajoutee',{type:'Text'}]]);
await AL(`/docs/${doc}/apply`,'POST',[['AddTable','Nouvelle',[{id:'A',type:'Text'}]]]);
await new Promise(r=>setTimeout(r,2000));
for(const m of msgs){ const ag=m.data?.actionGroup; console.log('push', m.type, ag?`user=${ag.user} time=${new Date(ag.time).toISOString()} actionNum=${ag.actionNum} desc=${JSON.stringify(ag.desc)}`:'', 'docActions=', JSON.stringify(m.data?.docActions||'').slice(0,160), 'data?', JSON.stringify(m).includes('confidentielle'))}
const n=msgs.length;
await O(`/docs/${doc}/apply`,'POST',[['AddTable','Derniere',[{id:'B',type:'Text'}]]]);
await O(`/docs/${doc}/remove`,'POST');
await new Promise(r=>setTimeout(r,3000));
for(const m of msgs.slice(n)) console.log('après corbeille :', m.type, JSON.stringify(m.data||m).slice(0,160));
console.log('socket ouverte ?', sock.readyState===1);
sock.close();
