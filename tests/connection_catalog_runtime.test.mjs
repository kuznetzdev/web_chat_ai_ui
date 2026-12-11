import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../src/app_requests.js',import.meta.url),'utf8');
let settings={profileId:'a',baseUrl:'https://catalog.invalid/v1',apiKey:'synthetic-a',authRevision:'a1',authMode:'bearer'};
let calls=[],reply=async()=>({data:[{id:'one'},{id:'two'}]});
const context=vm.createContext({Map,Set,Date,AbortController,console,queueMicrotask,
 state:{profiles:[],models:[],modelDetails:{},modelCatalog:null,modelAvailability:{},modelCheckCache:{}},dom:{},
 readSettingsSnapshot:()=>({...settings}),normalizeBaseUrl:v=>v.replace(/\/$/,''),nowIso:()=>new Date().toISOString(),
 stripSecretFields:v=>v,apiError:v=>Object.assign(new Error(v.message),v),normalizeThrown:e=>e,
 headersFor:s=>s.authMode==='none'?{}:{Authorization:`Bearer ${s.apiKey}`},buildEndpointUrl:(base,operation)=>`${base}/${operation}`,
 requestTimeouts:()=>({models:100}),fetchWithTimeout:async(url,options)=>{calls.push({url,options});return reply(url,options)},
 responseRequestLifecycle:()=>null,
 ensureOk:async response=>{if(response.error)throw response.error},parseJsonStrict:async response=>{if(response.invalid)throw Object.assign(new Error('invalid'),{kind:'invalid_json'});return response},
 persistMeta:async()=>{},setConnectionStatus:()=>{}
});
vm.runInContext(source.slice(source.indexOf('function catalogProfileId('),source.indexOf('function normalizeContentParts(')),context);
const load=options=>context.requestModels(options);
await load();await load();assert.equal(calls.length,1,'fresh catalog GET deduplicated');
await load({force:true});assert.equal(calls.length,2,'force before TTL GET');assert(calls.every(c=>c.options.method==='GET'),'zero generation');
context.state.modelCatalog.expiresAt=new Date(0).toISOString();await load();assert.equal(calls.length,3,'nonempty stale catalog GET');
let release;reply=()=>new Promise(resolve=>{release=resolve});const pending=load({force:true});const duplicate=load({force:true});assert.equal(calls.length,4,'concurrent force coalesced');release({data:[{id:'fresh'}]});await Promise.all([pending,duplicate]);
reply=async()=>({error:Object.assign(new Error('offline'),{kind:'network'})});await assert.rejects(load({force:true}));assert.deepEqual(Array.from(context.state.models),['fresh'],'failed update preserves success');
reply=async()=>({data:[]});await load({force:true});assert.deepEqual(Array.from(context.state.models),[],'successful empty clears prior success');
settings={...settings,profileId:'b',apiKey:'synthetic-b',authRevision:'b1'};reply=async()=>({data:[{id:'b-only'}]});await load();
settings={...settings,profileId:'a',apiKey:'synthetic-a',authRevision:'a1'};await load();assert.deepEqual(Array.from(context.state.models),[],'same URL profiles independently cached');
settings={...settings,authRevision:'a2'};reply=()=>new Promise(resolve=>{release=resolve});const late=load({force:true});
settings={...settings,profileId:'b',authRevision:'b1'};await load();release({data:[{id:'late-a'}]});assert.equal((await late).stale,true);assert.deepEqual(Array.from(context.state.models),['b-only'],'late A cannot replace B');
settings={...settings,authRevision:'b2'};reply=()=>new Promise(resolve=>{release=resolve});const oldAuth=load({force:true});settings={...settings,authRevision:'b3'};release({data:[{id:'old-secret-list'}]});assert.equal((await oldAuth).stale,true,'late previous auth discarded');
settings={...settings,authMode:'none',apiKey:'',authRevision:'none'};reply=async()=>({data:[{id:'manual-api'}]});await load();assert.equal(calls.at(-1).options.headers.Authorization,undefined,'noauth omits header');
for(const status of [401,403,404,429,500]){reply=async()=>({error:Object.assign(new Error('HTTP'),{status})});await assert.rejects(load({force:true}),error=>error.status===status);assert.deepEqual(Array.from(context.state.models),['manual-api']);assert(context.catalogFailureMessage({status}).length>15)}
reply=async()=>({invalid:true});await assert.rejects(load({force:true}),error=>error.kind==='invalid_json');
context.state.modelCheckCache.test={profileId:'b',baseUrl:settings.baseUrl,status:'ok'};reply=async()=>({error:Object.assign(new Error('revoked'),{status:401})});await assert.rejects(load({force:true}));assert.equal(context.state.modelCheckCache.test,undefined,'revoked auth clears health');
reply=async()=>({data:[{id:'bounded'}]});for(let i=0;i<20;i++){settings={...settings,profileId:`limit-${i}`,authRevision:`rev-${i}`};await load()}assert.equal(vm.runInContext('modelCatalogScopes.size',context),12,'scope cache bounded');
console.log('PASS: catalog runtime: 22 assertions, synthetic GET only');
