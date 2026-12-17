'use strict';
// app_requests.js - HTTP / GENERATION

// =============================================================================
// HTTP
// =============================================================================
const ENDPOINT_PATHS=Object.freeze({chat:'/chat/completions',images:'/images/generations',embeddings:'/embeddings',models:'/models'});
function buildEndpointUrl(baseUrl,operation){const base=normalizeBaseUrl(baseUrl);const path=ENDPOINT_PATHS[operation]||ENDPOINT_PATHS.chat;if(!base)return path;return base+path}
function headersFor(s){if(s.authMode!=='none'&&typeof rememberRequestDiagnosticKey==='function')rememberRequestDiagnosticKey(s.apiKey);const h={'Content-Type':'application/json'};if(s.authMode!=='none'&&s.apiKey)h.Authorization=`Bearer ${s.apiKey}`;return h}
function requestTimeouts(){return typeof REQUEST_TIMEOUTS!=='undefined'?REQUEST_TIMEOUTS:{models:15000,modelCheck:20000,embeddings:120000,chat:600000,image:600000,streamIdle:90000}}
const responseRequestLifecycles=new WeakMap();
function logRequestCleanupError(ctx,error){console.warn(`${ctx}: не удалось завершить сетевой запрос.`,error)}
function createRequestLifecycle(upstream,timeoutMs,ctx){
  const controller=new AbortController();
  let timedOut=false,finished=false;
  const abortController=reason=>{if(controller.signal.aborted)return;try{controller.abort(reason)}catch(error){logRequestCleanupError(ctx||'request abort',error)}};
  const abortFromUpstream=()=>abortController(upstream?.reason);
  if(upstream){if(upstream.aborted)abortFromUpstream();else upstream.addEventListener('abort',abortFromUpstream,{once:true})}
  const timer=setTimeout(()=>{timedOut=true;abortController(timeoutApiError(ctx,timeoutMs))},timeoutMs);
  const finish=()=>{if(finished)return;finished=true;clearTimeout(timer);if(upstream)upstream.removeEventListener('abort',abortFromUpstream)};
  const error=fallback=>{if(timedOut)return timeoutApiError(ctx,timeoutMs);const reason=controller.signal.reason;if(reason?.kind)return reason;if(fallback?.kind)return fallback;return fallback||new DOMException('Aborted','AbortError')};
  return{controller,signal:controller.signal,finish,error,get timedOut(){return timedOut}};
}
function responseRequestLifecycle(response){return responseRequestLifecycles.get(response)||null}
function finishResponseRequest(response){const lifecycle=responseRequestLifecycle(response);if(lifecycle){lifecycle.finish();responseRequestLifecycles.delete(response)}}
function bindResponseReader(response,reader,ctx){
  const lifecycle=responseRequestLifecycle(response);
  let cancelRequested=false,cancelPromise=Promise.resolve();
  const cancel=reason=>{if(cancelRequested)return cancelPromise;cancelRequested=true;cancelPromise=Promise.resolve().then(()=>reader.cancel(reason)).catch(error=>logRequestCleanupError(`${ctx} reader.cancel`,error));return cancelPromise};
  const abortReader=()=>{void cancel(lifecycle?.signal.reason)};
  if(lifecycle?.signal.aborted)abortReader();else lifecycle?.signal.addEventListener('abort',abortReader,{once:true});
  return{
    signal:lifecycle?.signal||null,
    get timedOut(){return Boolean(lifecycle?.timedOut)},
    error:fallback=>requestFailureWithSnapshot(lifecycle?.error(fallback)||fallback,lifecycle?.context||ctx,lifecycle?.requestSnapshot),
    async close({cancelBody=false}={}){if(cancelBody)await cancel();lifecycle?.signal.removeEventListener('abort',abortReader);try{reader.releaseLock()}catch(error){logRequestCleanupError(`${ctx} reader.releaseLock`,error)}finishResponseRequest(response)}
  };
}
async function readResponseTextSafe(response){
  const lifecycle=responseRequestLifecycle(response);
  if(!response.body){try{return await response.text()}catch(error){throw requestFailureWithSnapshot(lifecycle?.error(error)||error,lifecycle?.context,lifecycle?.requestSnapshot)}finally{finishResponseRequest(response)}}
  const reader=response.body.getReader(),binding=bindResponseReader(response,reader,'response body');
  const decoder=new TextDecoder('utf-8');
  let text='',reachedEof=false;
  try{
    while(true){const part=await reader.read();if(binding.signal?.aborted)throw binding.error();if(part.done){reachedEof=true;break}text+=decoder.decode(part.value,{stream:true})}
    return text+decoder.decode();
  }catch(error){throw binding.error(error)}
  finally{await binding.close({cancelBody:!reachedEof})}
}
async function discardResponseBody(response,ctx){
  if(!response.body){finishResponseRequest(response);return}
  const reader=response.body.getReader(),binding=bindResponseReader(response,reader,ctx);
  await binding.close({cancelBody:true});
}
function httpKind(status,body){const b=String(body||'').toLowerCase();if(status===401||status===403)return'auth';if(status===404)return'not_found';if(status===429)return'rate_limit';if(status>=500)return'server';if(b.includes('response_format')&&b.includes('unsupported'))return'unsupported_response_format';if(b.includes('stream')&&b.includes('unsupported'))return'unsupported_stream';if(status===400&&(b.includes('thinking')||b.includes('extra inputs are not permitted')||b.includes('unknown field')||b.includes('additional properties')))return'thinking_unsupported';return'http'}
function apiError(o){const clean={...o};if(clean.requestSnapshot)clean.requestSnapshot=sanitizeRequestDiagnosticSnapshot(clean.requestSnapshot);if(typeof redactConnectionDiagnosticText==='function'){for(const field of ['message','body','hint'])if(typeof clean[field]==='string')clean[field]=redactConnectionDiagnosticText(clean[field]);if(clean.cause)clean.cause={name:String(clean.cause.name||'Error'),message:redactConnectionDiagnosticText(clean.cause.message)}}const e=new Error(clean.message||'Unknown API error');Object.assign(e,clean);return e}
function timeoutApiError(ctx,timeoutMs,detail=''){return apiError({kind:'timeout',timeoutMs,message:`${ctx?ctx+': ':''}таймаут запроса${timeoutMs?` ${Math.round(timeoutMs/1000)} с`:''}${detail?`. ${detail}`:'.'}`})}
function normalizeThrown(err,ctx=''){if(!err)return apiError({kind:'unknown',message:'Неизвестная ошибка.'});if(err.kind)return apiError({...err,message:String(err.message||'Unknown API error'),cause:err.cause||err});if(err.name==='TimeoutError'||String(err.message||'').toLowerCase().includes('timed out'))return timeoutApiError(ctx,err.timeoutMs||0,'Время ожидания истекло');if(err.name==='AbortError')return apiError({kind:'abort',message:'Запрос остановлен пользователем.',cause:err});const msg=String(err.message||err||'Unknown error');const low=msg.toLowerCase();if(err instanceof TypeError||low.includes('failed to fetch')||low.includes('networkerror')||low.includes('load failed')){if(isProjectApiPath(ctx))return apiError({kind:'project_api_unavailable',message:projectApiUnavailableMessage(ctx,msg),cause:err});return apiError({kind:'network',message:'Не удалось связаться с подключением.',cause:err,hint:'Возможные причины: неверный адрес, недоступный сервер или ограничения браузера (CORS). Проверьте настройки подключения.'})}return apiError({kind:'unknown',message:msg,cause:err})}
function requestFailureWithSnapshot(error,context='',snapshot=null){const normalized=normalizeThrown(error,context);return apiError({...normalized,message:normalized.message,requestSnapshot:snapshot||normalized.requestSnapshot})}
async function fetchWithTimeout(url,options={},timeoutMs,ctx,settings={}){const lifecycle=createRequestLifecycle(options.signal,timeoutMs,ctx);lifecycle.context=ctx;lifecycle.requestSnapshot=requestDiagnosticSnapshot(url,settings);try{const response=await fetch(url,{...options,signal:lifecycle.signal});responseRequestLifecycles.set(response,lifecycle);return response}catch(error){lifecycle.finish();throw requestFailureWithSnapshot(lifecycle.signal.aborted?lifecycle.error(error):error,ctx,lifecycle.requestSnapshot)}}
async function readWithIdleTimeout(reader,timeoutMs,signalOrController){const controller=signalOrController&&typeof signalOrController.abort==='function'?signalOrController:null;const signal=controller?.signal||signalOrController;let timer=null,abortListener=null,timedOut=false;try{return await new Promise((resolve,reject)=>{timer=setTimeout(()=>{timedOut=true;const err=timeoutApiError('stream',timeoutMs,'Нет данных между чанками');if(controller&&!controller.signal.aborted){try{controller.abort(err)}catch{try{controller.abort()}catch{}}}reject(err)},timeoutMs);abortListener=()=>{if(timedOut)return;reject(new DOMException('Aborted','AbortError'))};if(signal){if(signal.aborted){abortListener();return}signal.addEventListener('abort',abortListener,{once:true})}reader.read().then(resolve,reject)})}finally{clearTimeout(timer);if(signal&&abortListener)signal.removeEventListener('abort',abortListener)}}
async function ensureOk(r,ctx){if(r.ok)return;const requestSnapshot=responseRequestLifecycle(r)?.requestSnapshot;let raw='';try{raw=await readResponseTextSafe(r)}catch(error){if(['abort','timeout'].includes(error.kind))throw error;raw='Не удалось прочитать тело ответа.'}let detail=raw.slice(0,900);try{const j=JSON.parse(raw);detail=j?.error?.message||j?.message||JSON.stringify(j).slice(0,900)}catch{}const kind=httpKind(r.status,detail);const hints={auth:'Проверьте API key и права доступа.',not_found:'Проверьте Base URL: нужен API root. Пример: http://host/v1 или https://host/v1.',rate_limit:'Провайдер ограничил частоту запросов.',server:'Ошибка провайдера.',unsupported_stream:'Endpoint не поддерживает stream=true.',unsupported_response_format:'Endpoint не поддерживает response_format.',thinking_unsupported:'Модель не поддерживает режим размышлений.'};throw apiError({kind,status:r.status,body:detail,message:`${ctx}: HTTP ${r.status}. ${detail||'Пустое тело ошибки.'}`,hint:hints[kind]||'',requestSnapshot})}
async function parseJsonStrict(r,ctx){const requestSnapshot=responseRequestLifecycle(r)?.requestSnapshot;const raw=await readResponseTextSafe(r);if(!raw.trim())throw apiError({kind:'empty_response',message:`${ctx}: сервер вернул пустой ответ.`,requestSnapshot});try{return JSON.parse(raw)}catch(e){throw apiError({kind:'invalid_json',message:`${ctx}: ответ не является валидным JSON.`,body:raw.slice(0,900),cause:e,requestSnapshot})}}
function stripThinkTags(text){
  const raw=String(text||''),blocks=[];
  let rest=raw.replace(/```[\s\S]*?```/g,m=>`\u0000THINK_CODE_${blocks.push(m)-1}\u0000`),thinking='';
  while(/^\s*<think>/i.test(rest)){
    const start=rest.match(/^\s*<think>/i)[0].length;
    const end=rest.slice(start).search(/<\/think>/i);
    const part=(end<0?rest.slice(start):rest.slice(start,start+end)).trim();
    if(part)thinking+=(thinking?'\n\n':'')+part;
    if(end<0){rest='';break}
    rest=rest.slice(start+end+8);
  }
  return{content:rest.replace(/\u0000THINK_CODE_(\d+)\u0000/g,(_,i)=>blocks[+i]).trim(),thinking};
}
function normalizeOperationMode(mode){return['chat','image','embeddings'].includes(mode)?mode:'chat'}
function catalogProfileId(settings={}){return String(settings.profileId||state.currentProfileId||'default').trim()||'default'}
function readModelCatalogSettings(){return readSettingsSnapshot({forModelCatalog:true})}
function modelCatalogProviderKey(settings=readModelCatalogSettings()){return`${normalizeBaseUrl(settings.baseUrl||'')}|${catalogProfileId(settings)}`}
function modelCatalogProfileName(settings={}){const profileId=catalogProfileId(settings);const profile=(state.profiles||[]).find(item=>String(item?.id||'')===profileId);return String(profile?.name||'').trim()||(profileId==='default'?'Ручное подключение':profileId)}
function modelCatalogScope(settings=readModelCatalogSettings()){const providerKey=modelCatalogProviderKey(settings);const authFingerprint=modelAuthFingerprint(settings);const profileId=catalogProfileId(settings);return{providerKey,authFingerprint,profileId,profileName:modelCatalogProfileName(settings),key:`${providerKey}|${authFingerprint}`}}
function modelCatalogScopeMatches(scope,settings=readModelCatalogSettings()){return Boolean(scope)&&scope.key===modelCatalogScope(settings).key}
function setModelCatalogUi(status,message,settings=readModelCatalogSettings()){const scope=modelCatalogScope(settings);state.modelCatalogUi={status:String(status||'idle'),scopeKey:scope.key,profileId:scope.profileId,profileName:scope.profileName,message:String(message||''),updatedAt:nowIso()};if(typeof renderModelCatalogUi==='function')renderModelCatalogUi();return state.modelCatalogUi}
function sanitizeModelDetail(value){return typeof redactWorkspaceSecrets==='function'?redactWorkspaceSecrets(value):stripSecretFields(value)}
function extractModelCatalog(data){const ids=[],detailsById={},explicitIds=new Set(),aliases=new Map(),ambiguousAliases=new Set();const roots=Array.isArray(data)?[data]:(data&&typeof data==='object'?[data.data,data.models,data.items]:[]);const add=(id,detail=null)=>{const clean=String(id||'').trim();if(!clean)return;ids.push(clean);if(detail&&typeof detail==='object')detailsById[clean]=sanitizeModelDetail({...detailsById[clean],...detail,id:clean})};const explicitId=value=>value&&typeof value==='object'?(typeof value.id==='string'?value.id:(typeof value.model==='string'?value.model:'')):'';const walk=(value,visit)=>{if(Array.isArray(value)){value.forEach(item=>walk(item,visit));return}if(value!==undefined&&value!==null)visit(value)};for(const root of roots)walk(root,value=>{const id=String(explicitId(value)||'').trim();if(id)explicitIds.add(id)});for(const root of roots)walk(root,value=>{const id=String(explicitId(value)||'').trim();if(!id)return;add(id,value);for(const raw of [value.display_name,value.displayName,value.title,value.name]){const label=String(raw||'').trim();if(!label||label===id||explicitIds.has(label))continue;if(aliases.has(label)&&aliases.get(label)!==id){aliases.delete(label);ambiguousAliases.add(label)}else if(!ambiguousAliases.has(label))aliases.set(label,id)}});for(const root of roots)walk(root,value=>{if(typeof value==='string'){add(value);return}if(!value||typeof value!=='object'||explicitId(value))return;const name=String(value.name||'').trim();if(!name)return;const id=!explicitIds.has(name)&&aliases.has(name)?aliases.get(name):name;add(id,value)});const models=[...new Set(ids.map(value=>value.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'}));return{models,detailsById}}
function extractModels(data){return extractModelCatalog(data).models}
function normalizeModelCatalog(catalog){const raw=catalog&&typeof catalog==='object'?catalog:{};const models=Array.isArray(raw.models)?raw.models.map(x=>String(x||'').trim()).filter(Boolean):[];const detailsById=raw.detailsById&&typeof raw.detailsById==='object'?sanitizeModelDetail(raw.detailsById):{};const hasAuthFingerprint=Object.prototype.hasOwnProperty.call(raw,'authFingerprint');const authFingerprint=hasAuthFingerprint?(raw.authFingerprint===null?null:String(raw.authFingerprint||'')):null;const normalized={providerKey:String(raw.providerKey||''),authFingerprint,fetchedAt:String(raw.fetchedAt||''),expiresAt:String(raw.expiresAt||''),models,detailsById};return typeof markWorkspaceSafeForStorage==='function'?markWorkspaceSafeForStorage(normalized):normalized}
async function requestModelAvailability(modelId,settings=readSettingsSnapshot(),operation=settings.operationMode||'chat',{signal=null}={}){signal=signal||(typeof modelCatalogActionController!=='undefined'?modelCatalogActionController?.signal:null);const op=normalizeOperationMode(operation);const s={...settings,operationMode:op,modelId:String(modelId||'').trim()};if(!s.baseUrl)throw apiError({kind:'config',message:'Base URL пустой.'});if(!s.modelId)throw apiError({kind:'config',message:'Model ID пустой.'});const adapter=providerAdapter?.();const caps=adapter?.inferModelCapabilities?adapter.inferModelCapabilities({baseUrl:s.baseUrl,modelId:s.modelId}):null;const support=adapter?.operationSupport?adapter.operationSupport(op,caps,getUnsupportedOperations?.(s)||[]):{supported:true,confidence:'low',reason:'assumed_compatible'};if(op==='image'){return{ok:support.supported,status:support.supported?'warn':'failed',modelId:s.modelId,operation:op,reason:support.reason,message:support.supported?'Автопроверка image не запускает платную генерацию. Совместимость неизвестна.':'Достоверная несовместимость image-модели.'}}if(!support.supported&&support.confidence==='high')throw apiError({kind:'operation_unsupported',message:operationUnsupportedText?.(op,support)||'Операция не поддерживается моделью.',reason:support.reason});if(op==='embeddings'){const endpoint=buildEndpointUrl(s.baseUrl,'embeddings');const payload=adapter?.buildEmbeddingPayload?adapter.buildEmbeddingPayload({modelId:s.modelId,input:'[model availability check] ok'}):{model:s.modelId,input:'[model availability check] ok'};try{const r=await fetchWithTimeout(endpoint,{method:'POST',headers:headersFor(s),body:JSON.stringify(payload),signal},requestTimeouts().modelCheck,`/embeddings ${s.modelId}`,s);await ensureOk(r,`/embeddings ${s.modelId}`);await discardResponseBody(r,`/embeddings ${s.modelId}`);return{ok:true,status:'ok',modelId:s.modelId,operation:op}}catch(e){throw normalizeThrown(e,`/embeddings ${s.modelId}`)}}const endpoint=buildEndpointUrl(s.baseUrl,'chat');const payload={model:s.modelId,messages:[{role:'user',content:'[model availability check] Ответь одним словом: ok'}],stream:false};try{const r=await fetchWithTimeout(endpoint,{method:'POST',headers:headersFor(s),body:JSON.stringify(payload),signal},requestTimeouts().modelCheck,`/chat/completions ${s.modelId}`,s);await ensureOk(r,`/chat/completions ${s.modelId}`);await discardResponseBody(r,`/chat/completions ${s.modelId}`);return{ok:true,status:'ok',modelId:s.modelId,operation:op}}catch(e){throw normalizeThrown(e,`/chat/completions ${s.modelId}`)}}

// Connection-scoped runtime cache. No credential values enter keys or records.
const modelCatalogScopes=new Map(), modelCatalogInFlight=new Map(),modelCatalogRetryAfter=new Map();
const MODEL_CATALOG_SCOPE_LIMIT=12, MODEL_CATALOG_RECORD_LIMIT=10000;
const modelCatalogLegacyAuth=new Map();const modelCatalogLegacyAuthSession=Date.now().toString(36)+Math.random().toString(36).slice(2);let modelCatalogLegacyAuthRevision=0;
function modelAuthFingerprint(settings={}){if(settings.authRevision||settings.revision)return String(settings.authRevision||settings.revision);const scope=modelCatalogProviderKey(settings),key=settings.authMode==='none'?'':String(settings.apiKey||''),previous=modelCatalogLegacyAuth.get(scope);if(previous&&previous.key===key&&previous.authMode===settings.authMode)return previous.revision;const revision=`auth:${modelCatalogLegacyAuthSession}${(++modelCatalogLegacyAuthRevision).toString(36)}`;modelCatalogLegacyAuth.set(scope,{key,authMode:settings.authMode,revision});while(modelCatalogLegacyAuth.size>MODEL_CATALOG_SCOPE_LIMIT)modelCatalogLegacyAuth.delete(modelCatalogLegacyAuth.keys().next().value);return revision}
function rememberModelCatalog(scope,catalog){modelCatalogScopes.delete(scope.key);modelCatalogScopes.set(scope.key,catalog);while(modelCatalogScopes.size>MODEL_CATALOG_SCOPE_LIMIT)modelCatalogScopes.delete(modelCatalogScopes.keys().next().value)}
function lastModelCatalog(settings=readModelCatalogSettings()){const scope=modelCatalogScope(settings);const cached=modelCatalogScopes.get(scope.key);if(cached)return cached;const saved=normalizeModelCatalog(state.modelCatalog);if(saved.providerKey===scope.providerKey&&saved.authFingerprint===scope.authFingerprint){rememberModelCatalog(scope,saved);return saved}return null}
function validModelCatalog(settings=readModelCatalogSettings()){const catalog=lastModelCatalog(settings);return catalog&&Date.parse(catalog.expiresAt)>Date.now()?catalog:null}
function abortModelCatalogRequest(){for(const request of modelCatalogInFlight.values())request.controller.abort()}
function resetModelCatalogState({status='idle',message='',settings=readModelCatalogSettings(),render=true,cancelActions=true}={}){if(cancelActions&&typeof cancelModelCatalogActions==='function')cancelModelCatalogActions();const cached=lastModelCatalog(settings);state.modelCatalog=cached;state.models=cached?.models||[];state.modelDetails=cached?.detailsById||{};const availability=state.modelAvailability||{};state.modelAvailability={providerKey:'',checkedAt:'',checking:false,items:{},runId:(Number(availability.runId)||0)+1};setModelCatalogUi(cached?(validModelCatalog(settings)?(cached.models.length?'ready':'empty'):'stale'):status,message,settings);if(render&&typeof renderModelOptions==='function'&&dom.modelInput)renderModelOptions(state.models);return state.modelCatalogUi}
function invalidateModelCatalogForConnectionChange(message='Параметры подключения изменены. Обновите список моделей.'){resetModelCatalogState({status:'idle',message});setConnectionStatus('unknown','Не проверено');if(typeof silentLoadModels==='function')Promise.resolve().then(()=>silentLoadModels().catch(console.warn))}
function catalogFailureMessage(error){const status=Number(error.status)||0;if(status===401)return'Ключ отклонён. Проверьте ключ в подключении и повторите обновление.';if(status===403)return'Список запрещён для этих учётных данных. Ручная модель остаётся доступной.';if(status===404)return'API не предоставляет список моделей. Введите Model ID вручную.';if(status===429)return'Лимит запросов списка. Подождите и повторите обновление.';if(status>=500)return'Сервис временно недоступен. Повторите обновление позже.';if(error.kind==='timeout')return'Время ожидания списка истекло. Проверьте адрес и повторите.';if(error.kind==='parse'||error.kind==='invalid_json')return'API вернул некорректный JSON. Проверьте адрес API.';if(error.kind==='catalog_response')return error.message;return'Сетевой запрос не завершён. Проверьте сеть, адрес и разрешение доступа браузера.'}
async function requestModels({force=false,signal=null}={}){
  const s=readModelCatalogSettings();if(!s.baseUrl)throw apiError({kind:'config',message:s.connectionError||'Base URL пустой.'});
  const scope=modelCatalogScope(s),cached=force?null:validModelCatalog(s);
  if(cached){state.modelCatalog=cached;state.models=cached.models;state.modelDetails=cached.detailsById;setModelCatalogUi(cached.models.length?'ready':'empty','Сохранённый список актуален.',s);return{ok:true,...cached,cached:true,scopeKey:scope.key}}
  if(modelCatalogInFlight.has(scope.key))return modelCatalogInFlight.get(scope.key).promise;
  const retryAt=modelCatalogRetryAfter.get(scope.key)||0;if(retryAt>Date.now())throw apiError({kind:'rate_limit',status:429,retryAt,message:`Следующее обновление списка доступно после ${new Date(retryAt).toLocaleTimeString('ru-RU')}.`});modelCatalogRetryAfter.delete(scope.key);
  const controller=new AbortController();const abort=()=>controller.abort();if(signal?.aborted)abort();signal?.addEventListener('abort',abort,{once:true});
  const request={controller,promise:null};
  request.promise=(async()=>{try{
    const response=await fetchWithTimeout(buildEndpointUrl(s.baseUrl,'models'),{method:'GET',headers:headersFor(s),signal:controller.signal},requestTimeouts().models,'/models',s);if(response.status===429){const header=response.headers?.get?.('Retry-After')||'';const numeric=Number(header);const requested=header?(Number.isFinite(numeric)?numeric*1000:Date.parse(header)-Date.now()):60000;const delay=Math.max(1000,Math.min(Number.isFinite(requested)?requested:60000,300000));modelCatalogRetryAfter.set(scope.key,Date.now()+delay);while(modelCatalogRetryAfter.size>MODEL_CATALOG_SCOPE_LIMIT)modelCatalogRetryAfter.delete(modelCatalogRetryAfter.keys().next().value)}await ensureOk(response,'/models');
    const requestSnapshot=responseRequestLifecycle(response)?.requestSnapshot;
    const data=await parseJsonStrict(response,'/models');
    if(data?.error){
      const providerMessage=typeof data.error==='string'?data.error:data.error.message;
      const hint=typeof providerMessage==='string'&&/unexpected endpoint or method/i.test(providerMessage)
        ?' Сервер не распознал маршрут /models. Проверьте Base URL подключения.'
        :'';
      throw apiError({kind:'catalog_response',status:response.status,message:`Сервер вернул ошибку вместо списка моделей.${hint}`,requestSnapshot});
    }
    const extracted=extractModelCatalog(data);const models=extracted.models.slice(0,MODEL_CATALOG_RECORD_LIMIT);const detailsById={};for(const id of models)if(extracted.detailsById[id])detailsById[id]=extracted.detailsById[id];
    const catalog=normalizeModelCatalog({providerKey:scope.providerKey,authFingerprint:scope.authFingerprint,fetchedAt:nowIso(),expiresAt:new Date(Date.now()+300000).toISOString(),models,detailsById});rememberModelCatalog(scope,catalog);
    if(!modelCatalogScopeMatches(scope))return{ok:false,stale:true,models:[],scopeKey:scope.key};
    state.modelCatalog=catalog;state.models=catalog.models;state.modelDetails=catalog.detailsById;setModelCatalogUi(models.length?'ready':'empty',models.length?`Список получен: ${models.length} моделей. Проверка модели запускается отдельно.`:'Список получен, моделей нет. Введите Model ID вручную.',s);if(typeof persistMeta==='function')persistMeta().catch(console.warn);return{ok:true,...catalog,cached:false,scopeKey:scope.key};
  }catch(error){if(!modelCatalogScopeMatches(scope))return{ok:false,stale:true,models:[],scopeKey:scope.key};const normalized=normalizeThrown(error,'/models');if(normalized.status===401||normalized.status===403){state.modelAvailability={providerKey:'',checkedAt:'',checking:false,items:{},runId:(state.modelAvailability?.runId||0)+1};for(const[key,item]of Object.entries(state.modelCheckCache||{}))if(item.profileId===scope.profileId&&item.baseUrl===normalizeBaseUrl(s.baseUrl))delete state.modelCheckCache[key]}throw normalized}
  finally{signal?.removeEventListener('abort',abort);if(modelCatalogInFlight.get(scope.key)===request)modelCatalogInFlight.delete(scope.key)}})();
  modelCatalogInFlight.set(scope.key,request);return request.promise;
}
function normalizeContentParts(c){if(typeof c==='string')return c;if(Array.isArray(c))return c.map(p=>typeof p==='string'?p:(p?.text||p?.content||p?.value||'')).join('');if(c&&typeof c==='object')return c.text||c.content||c.value||'';return''}
function extractNonStreamContent(raw,{documentMode=false}={}){const choices=raw?.choices;if(!Array.isArray(choices)||!choices.length)throw apiError({kind:'missing_choices',message:'Ответ не содержит choices.'});const f=choices[0];if(documentMode&&(['content_filter','tool_calls','function_call'].includes(f?.finish_reason)||f?.message?.tool_calls?.length||f?.message?.function_call||f?.delta?.tool_calls?.length||f?.delta?.function_call))throw apiError({kind:'unsupported_completion',message:'Модель вернула неподдерживаемый тип завершения.'});const content=f?.message?.content??f?.delta?.content??f?.text??f?.content;const rawText=normalizeContentParts(content);const apiThinking=normalizeContentParts(f?.message?.reasoning_content??f?.message?.reasoning??f?.message?.thinking??'');const{content:text,thinking:tagThinking}=stripThinkTags(rawText);if(!text.trim()){if((apiThinking||tagThinking)&&f.finish_reason==='length')throw apiError({kind:'reasoning_limit',message:'Модель исчерпала лимит токенов во время размышлений. Увеличьте лимит ответа или отключите размышления.'});if(apiThinking||tagThinking)throw apiError({kind:'reasoning_only',message:'Получено только рассуждение без итогового ответа.'});throw apiError({kind:'empty_response',message:'Ответ модели пустой или не содержит текст.'})}return{text,thinking:apiThinking||(tagThinking||''),usage:raw.usage||null}}
function extractStreamDelta(j){const c=j?.choices?.[0];if(!c)return{text:'',thinking:''};const thinking=normalizeContentParts(c.delta?.reasoning_content??c.delta?.reasoning??c.delta?.thinking??c.message?.reasoning_content??c.message?.reasoning??c.message?.thinking??'');const text=normalizeContentParts(c.delta?.content??'')||normalizeContentParts(c.text??c.message?.content??c.content??'');return{text,thinking}}
function requestSignalFor(chatId){const entry=activeRequests.get(chatId);if(entry?.controller)return entry.controller.signal;return new AbortController().signal}
async function runNonStreamRequest(chat,s,{signal:overrideSignal=null}={}){const signal=overrideSignal||requestSignalFor(chat.id);
  if(chat?.documentMode===true){
    return chat.documentResearch===true
      ? runDocumentChatRequest(chat,{...s,stream:false},signal)
      : runDocumentRagRequest(chat,{...s,stream:false},{signal});
  }
  await autoSearchProjectSources(chat,s,{signal});const transientProjectReadSources=await prepareAgentFolderReadSources(chat,s,{signal});let transientBase={...s,transientProjectReadSources};const transientWebSources=typeof prepareWebSearchSources==='function'?await prepareWebSearchSources(chat,transientBase,{signal}):[];transientBase={...transientBase,transientWebSources};const transientSemanticSources=typeof prepareSemanticSources==='function'?await prepareSemanticSources(chat,transientBase,{signal}):[];const finalSettings={...transientBase,transientSemanticSources};const payload=buildPayload(chat,finalSettings,false);const sourceManifest=typeof buildSourceManifestForPayload==='function'?buildSourceManifestForPayload(chat,finalSettings,payload):[];const endpoint=buildEndpointUrl(s.baseUrl,'chat');const r=await fetchWithTimeout(endpoint,{method:'POST',headers:headersFor(s),body:JSON.stringify(payload),signal},requestTimeouts().chat,'/chat/completions',s);await ensureOk(r,'/chat/completions');const json=await parseJsonStrict(r,'/chat/completions');const{text,thinking,usage}=extractNonStreamContent(json);return{text,thinking,usage,sourceManifest}}
async function runStreamRequest(chat,s,onPartial){
  const reqEntry=activeRequests.get(chat.id);
  const requestId=reqEntry?.requestId;
  const ctrl=reqEntry?.controller||new AbortController();
  if(reqEntry)reqEntry.controller=ctrl;
  const assertCurrent=()=>{if(requestId&&!isActiveRequest(chat.id,requestId))throw apiError({kind:'abort',message:'Request superseded.'})};
  await autoSearchProjectSources(chat,s,{signal:ctrl.signal});
  assertCurrent();
  const transientProjectReadSources=await prepareAgentFolderReadSources(chat,s,{signal:ctrl.signal});
  assertCurrent();
  let transientBase={...s,transientProjectReadSources};
  const transientWebSources=typeof prepareWebSearchSources==='function'?await prepareWebSearchSources(chat,transientBase,{signal:ctrl.signal}):[];
  transientBase={...transientBase,transientWebSources};
  const transientSemanticSources=typeof prepareSemanticSources==='function'?await prepareSemanticSources(chat,transientBase,{signal:ctrl.signal}):[];
  assertCurrent();
  const finalSettings={...transientBase,transientSemanticSources};
  const payload=buildPayload(chat,finalSettings,true);
  const sourceManifest=typeof buildSourceManifestForPayload==='function'?buildSourceManifestForPayload(chat,finalSettings,payload):[];
  return requestChatStream(s,payload,sourceManifest,ctrl,assertCurrent,onPartial);
}

async function requestChatStream(s,payload,sourceManifest,ctrl,assertCurrent,onPartial,{documentMode=false}={}){
  const endpoint=buildEndpointUrl(s.baseUrl,'chat');
  assertCurrent();
  const options={method:'POST',headers:headersFor(s),body:JSON.stringify(payload),signal:ctrl.signal};
  if(documentMode)options.redirect='error';
  const r=await fetchWithTimeout(endpoint,options,requestTimeouts().chat,'/chat/completions stream',s);
  let reader=null,readerBinding=null;
  const dec=new TextDecoder('utf-8');
  let buffer='',full='',fullThinking='',seen=false,invalid=0,done=false,lastUsage=null,reachedEof=false;
  let jsonBody=null,finishReason=null;
  const checkDocumentStream=()=>{
    if(invalid&&(!stripThinkTags(full).content.trim()||(!done&&!finishReason)))throw apiError({kind:'invalid_stream',message:'Поток содержит невалидные SSE JSON-события.'});
    const stripped=stripThinkTags(full);
    if(!stripped.content.trim()){
      if(!done&&!finishReason)throw apiError({kind:'incomplete_stream',message:'Поток завершился до финального события.'});
      const kind=fullThinking||stripped.thinking?(finishReason==='length'?'reasoning_limit':'reasoning_only'):'empty_response';
      const message=kind==='reasoning_limit'?'Модель исчерпала лимит токенов во время размышлений. Увеличьте лимит ответа или отключите размышления.':kind==='reasoning_only'?'Получено только рассуждение без итогового ответа.':'Ответ модели пустой или не содержит текст.';
      throw apiError({kind,message,documentRecoverySafe:!invalid&&kind!=='reasoning_limit'&&finishReason!=='length'&&(!finishReason||finishReason==='stop')&&(done||finishReason==='stop')});
    }
    if(!done&&!finishReason)throw apiError({kind:'incomplete_stream',message:'Поток завершился до финального события.'});
  };
  const finishStream=()=>{
    if(documentMode)checkDocumentStream();
    const{content,thinking}=stripThinkTags(full);
    if(thinking||/^\s*<think>/i.test(full))full=content;
    if(thinking)fullThinking=fullThinking?fullThinking+'\n\n'+thinking:thinking;
    return{text:full,thinking:fullThinking,invalidSseChunks:invalid,seenDone:done,usage:lastUsage,sourceManifest};
  };
  const handleSseData=data=>{
    assertCurrent();
    if(data==='[DONE]'){done=true;return finishStream()}
    let parsed;
    try{parsed=JSON.parse(data)}catch{invalid++;return null}
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)){invalid++;return null}
    if(documentMode&&parsed.error){
      const message=String(parsed.error.message||parsed.error);
      const kind=httpKind(Number(parsed.error.code)||0,message);
      throw apiError({kind,message});
    }
    if(parsed.usage)lastUsage=parsed.usage;
    if(documentMode){
      const choice=parsed.choices?.[0];
      finishReason=choice?.finish_reason||finishReason;
      if(['content_filter','tool_calls','function_call'].includes(choice?.finish_reason)||
        choice?.delta?.tool_calls?.length||choice?.message?.tool_calls?.length||choice?.delta?.function_call||choice?.message?.function_call){
        throw apiError({kind:'unsupported_completion',message:'Модель вернула неподдерживаемый тип завершения.'});
      }
    }
    const{text:d,thinking:dt}=extractStreamDelta(parsed);
    if(dt||d){
      assertCurrent();
      if(dt)fullThinking+=dt;
      if(d)full+=d;
      // Ordinary text can be sent directly. Only inspect the full accumulated
      // text while a leading think tag is possible or has been encountered.
      const leading=full.trimStart();
      const candidate=leading.length<7&&'<think>'.startsWith(leading.toLowerCase());
      if(candidate){onPartial('',fullThinking)}
      else if(/^\s*<think>/i.test(full)){
        const inline=stripThinkTags(full);
        onPartial(inline.content,[fullThinking,inline.thinking].filter(Boolean).join('\n\n'));
      }else onPartial(full,fullThinking);
    }
    return null;
  };
  let dataLines=[],dataSize=0,depth=0,inString=false,escaped=false;
  const flushData=()=>{
    if(!dataLines.length)return null;
    const data=dataLines.join('\n');
    dataLines=[];dataSize=0;depth=0;inString=false;escaped=false;
    return handleSseData(data);
  };
  const handleSseLine=line=>{
    if(!line)return flushData();
    if(line.startsWith(':'))return null;
    if(!line.startsWith('data:'))return null;
    seen=true;
    const value=line.slice(5).replace(/^ /,'');
    if(value.trim()==='[DONE]'){
      const result=flushData();
      return result||handleSseData('[DONE]');
    }
    dataLines.push(value);
    dataSize+=value.length;
    if(dataLines.length>1024||dataSize>1024*1024)
      throw apiError({kind:'response_too_large',message:'SSE-событие превышает допустимый размер.'});
    // Track JSON nesting incrementally. A nested object on its own line
    // cannot be treated as a separate event while the outer object is open.
    for(const char of value){
      if(inString){
        if(escaped)escaped=false;
        else if(char==='\\')escaped=true;
        else if(char==='"')inString=false;
      }else if(char==='"')inString=true;
      else if(char==='{'||char==='[')depth++;
      else if(char==='}'||char===']')depth--;
    }
    if(depth<=0&&!inString){
      // Complete single-line objects also support servers that omit blank
      // separators between JSON events.
      return flushData();
    }
    return null;
  };
  try{
    assertCurrent();
    await ensureOk(r,'/chat/completions stream');
    assertCurrent();
    if(!r.body)throw apiError({kind:'streaming_unsupported',message:'Потоковый ответ недоступен: response.body отсутствует.'});
    reader=r.body.getReader();
    readerBinding=bindResponseReader(r,reader,'/chat/completions stream');
    while(true){
      assertCurrent();
      const x=await readWithIdleTimeout(reader,requestTimeouts().streamIdle,ctrl);
      if(readerBinding.signal?.aborted)throw readerBinding.error();
      if(x.done){reachedEof=true;break}
      const decoded=dec.decode(x.value,{stream:true});
      if(documentMode&&!seen&&(jsonBody!==null||(buffer+decoded).trimStart().startsWith('{'))){
        jsonBody=(jsonBody??buffer)+decoded;
        buffer='';
        if(jsonBody.length>1024*1024)throw apiError({kind:'response_too_large',message:'JSON-ответ превышает допустимый размер.'});
        continue;
      }
      buffer+=decoded;
      const lines=[];
      let offset=0;
      const newline=/\r\n|\r|\n/g;
      let match;
      while((match=newline.exec(buffer))){
        if(match[0]==='\r'&&match.index===buffer.length-1)break;
        lines.push(buffer.slice(offset,match.index));
        offset=match.index+match[0].length;
      }
      buffer=buffer.slice(offset);
      if(buffer.length>1024*1024)throw apiError({kind:'response_too_large',message:'Строка SSE превышает допустимый размер.'});
      for(const line of lines){
        const result=handleSseLine(line);
        if(result)return result;
      }
    }
    const tail=dec.decode();
    if(jsonBody!==null){
      let value;
      try{value=JSON.parse(jsonBody+tail)}catch{
        throw apiError({kind:'invalid_json',message:'Провайдер вернул невалидный JSON вместо потока.'});
      }
      return{...extractNonStreamContent(value,{documentMode}),sourceManifest};
    }
    buffer+=tail;
    for(const line of buffer.split(/\r\n|\r|\n/)){
      const result=handleSseLine(line);
      if(result)return result;
    }
    const finalEvent=flushData();
    if(finalEvent)return finalEvent;
    if(!seen)throw apiError({kind:'streaming_unsupported',message:'Сервер не вернул SSE data-события.'});
    if(!full.trim()&&invalid>0)throw apiError({kind:'invalid_stream',message:'Поток содержит невалидные SSE JSON-события.'});
    return finishStream();
  }catch(e){const lifecycle=responseRequestLifecycle(r);const failure=requestFailureWithSnapshot(readerBinding?.signal?.aborted?readerBinding.error(e):(lifecycle?.signal.aborted?lifecycle.error(e):e),'/chat/completions stream',lifecycle?.requestSnapshot);if(!Array.isArray(failure.sourceManifest))failure.sourceManifest=sourceManifest;throw failure}
  finally{if(readerBinding)await readerBinding.close({cancelBody:!reachedEof});else if(responseRequestLifecycle(r))await discardResponseBody(r,'/chat/completions stream')}
}

function formatImageGenerationMessage(result){const images=result.images||[];if(!images.length)return'Изображения не найдены в ответе провайдера.';const lines=['### Результат генерации изображений','',images.map((img,i)=>`![Generated image ${i+1}](${img.src})`).join(' ')];const revised=images.map((img,i)=>img.revisedPrompt?`${i+1}. ${img.revisedPrompt}`:'').filter(Boolean);if(revised.length)lines.push('','Уточнённые запросы:',...revised);return lines.join('\n')}
function formatEmbeddingMessage(result){const usage=result.usage;const usageLine=usage?`\n\nTokens: prompt ${usage.prompt_tokens||0}, total ${usage.total_tokens||0}.`:'';return[`### Векторы готовы`,`Embeddings ready: ${result.count} vector(s).`,`Размерность: ${result.dimensions}.`,`Первые значения: [${(result.preview||[]).join(', ')}].`,`Подсказка: этот режим проверяет /embeddings и форму вектора. Для поиска по проекту используйте кодовую папку, источники и библиотеку файлов.`].join('\n')+usageLine}
function buildEmbeddingInput(text,files){const parts=[];const t=String(text||'').trim();if(t)parts.push(t);if(dom.embeddingsIncludeFilesToggle?.checked){for(const f of files||[]){const body=String(f.text||'').trim();if(body)parts.push(`[${f.sourceId||f.name||'file'}] ${f.name||'file'}\n${body}`)}}return parts.join('\n\n')}

// === ФИЧА 5: ВЕБ-СБОРЩИК ===
function getComposerOperationMode(settings){return settings.operationMode||getOperationMode()}

// =============================================================================
// PARALLEL REQUESTS
// =============================================================================
// PARALLEL REQUESTS (Stage 8E)
// =============================================================================
// Static release checks look for the function names below; the runtime assigns
// them after request helpers are initialized.
// function runImageGenerationRequest
// function runEmbeddingRequest
// function runCompareRequest
// function generateAB
const activeRequests=new Map();const _streamBatch=new Map();let _streamBatchTimer=null;let _activeChatMenuId=null;let _activeChatMenuButton=null;let startAssistantRequest,runImageGenerationRequest,runEmbeddingRequest,runCompareRequest,generateAB;
function beginAssistantRequest(chatId,{assistantId='',phase='sending',settingsSnapshot={},operationMode='chat'}={}){const entry={requestId:uid('req'),controller:new AbortController(),assistantId,phase,startedAt:Date.now(),settingsSnapshot:sanitizeSettingsForStorage(settingsSnapshot||{}),operationMode,aborting:false};activeRequests.set(chatId,entry);return entry}
function isActiveRequest(chatId,requestId){return Boolean(requestId&&activeRequests.get(chatId)?.requestId===requestId)}
function finishAssistantRequest(chatId,requestId){if(isActiveRequest(chatId,requestId)){activeRequests.delete(chatId);if(typeof releaseWebSearchStatusTombstone==='function')releaseWebSearchStatusTombstone(chatId)}}
function recordDocumentStep(chatId, entry, message, step, label) {
  if (!message?.documentResponse) return;
  const steps = message.documentSteps ||= [];
  const previous = steps.at(-1);
  if (previous?.step === step && previous.label === label) return;
  const seconds = Math.max(previous?.seconds || 0, Math.floor((Date.now() - entry.startedAt) / 1000));
  steps.push({step, label, seconds});
  if (chatId === state.currentChatId && typeof updateDocumentSteps === 'function') {
    updateDocumentSteps(chatId, message);
  }
}

function setChatRequestStatus(chatId, requestId, phase, text, detail) {
  if (requestId && !isActiveRequest(chatId, requestId)) return false;
  const entry = activeRequests.get(chatId);
  if (entry) entry.phase = phase;
  const chat = getChat(chatId);
  if (chat) {
    chat.requestStatus = {phase, text, updatedAt:nowIso(), aborting:Boolean(entry?.aborting)};
    if (detail && entry && !entry.aborting) {
      const message = chat.messages.find(item => item.id === entry.assistantId);
      recordDocumentStep(chatId, entry, message, detail.step, text);
    }
  }
  if (chatId === state.currentChatId) setAppStatus(phase, text);
  renderChatList();
  return true;
}
function hasActiveCompareRequest(exceptChatId=''){return[...activeRequests.entries()].some(([id,r])=>id!==exceptChatId&&r.operationMode==='compare')}
async function stopAssistantRequest(chatId){const r=activeRequests.get(chatId);if(!r)return;r.aborting=true;r.phase='aborting';setChatRequestStatus(chatId,r.requestId,'aborting','Остановка…');try{r.controller.abort()}catch{}setBusy(false,{keepStatus:true,chatId})}
function stopGeneration(){const chatId=state.currentChatId;if(!activeRequests.has(chatId))return;stopAssistantRequest(chatId)}
function setChatGenerating(chatId,generating){const c=getChat(chatId);if(c){c.isGenerating=Boolean(generating);if(!generating)delete c.requestStatus;renderChatList()}}
function isBusy(chatId=state.currentChatId){return activeRequests.has(chatId)}

// =============================================================================
// GENERATION
// =============================================================================
function setAppStatus(phase,text){state.request.phase=phase;const value=String(text||'');dom.appDot.className=`dot ${phase}`;dom.appStatus.textContent=value;dom.appStatus.title=value;const pill=dom.appStatus.closest('.status-pill');if(pill){pill.title=value;pill.setAttribute('aria-label',value)}}
function setChatStatusIfCurrent(chatId,phase,text){if(chatId===state.currentChatId)setAppStatus(phase,text)}
function setConnectionStatus(phase,text){if(dom.connDot)dom.connDot.className=`dot ${phase}`;if(dom.connText)dom.connText.textContent=text}
function setBusy(b,{keepStatus=false,chatId=state.currentChatId}={}){const currentChatId=state.currentChatId;const currentBusy=isBusy(currentChatId);state.request.busy=activeRequests.size>0;applyStreamingUiState();syncComposerCompactState();updateTopActions();renderChatList();if(!b&&!keepStatus&&!currentBusy&&!isCompacting(currentChatId)){if(activeRequests.size)setAppStatus('sending','Фоновая генерация…');else setAppStatus('ready','Готово')}}
function isCompacting(chatId=state.currentChatId){return state.compactingChats instanceof Set&&state.compactingChats.has(chatId)}
function getCompactStatus(chatId=state.currentChatId){return state.compactStatus?.[chatId]||null}
function syncComposerCompactState(){renderCompactStatusRail();const currentChatId=state.currentChatId;const request=activeRequests.get(currentChatId);const compacting=isCompacting(currentChatId);const composerBusy=Boolean(request)||compacting;applyStreamingUiState();if(dom.messageInput){dom.messageInput.disabled=compacting;dom.messageInput.setAttribute('aria-busy',String(composerBusy));dom.messageInput.title=request?'В этом чате сейчас идёт ответ.':(compacting?'В этом чате сейчас сжимается контекст.':'')}if(request)setAppStatus(request.aborting?'aborting':request.phase,request.aborting?'Остановка…':(request.phase==='streaming'?'Генерация…':'Отправка…'));else if(compacting)setAppStatus('sending','Сжатие контекста…');else if(activeRequests.size)setAppStatus('sending',`Фоновая генерация: ${activeRequests.size}`);else setAppStatus('ready','Готово');updateSendAvailability()}
function setCompactStatus(chatId,status=null){if(!(state.compactingChats instanceof Set))state.compactingChats=new Set();if(!state.compactStatus)state.compactStatus={};if(status?.running){state.compactingChats.add(chatId);state.compactStatus[chatId]=status}else{state.compactingChats.delete(chatId);if(status)state.compactStatus[chatId]=status;else delete state.compactStatus[chatId]}if(chatId===state.currentChatId)syncComposerCompactState();renderChatList()}
function renderCompactStatusRail(){
  const chat=getCurrentChat();
  const status=getCompactStatus()||(chat?.compact?.warning?{phase:'error',message:chat.compact.warning}:chat?.compact?.summary?{phase:'success',message:chat.compact.method==='local-compact'?'Контекст сжат локально.':'Контекст сжат.',model:chat.compact.model,metrics:chat.compact.metrics}:null);
  const rail=dom.compactStatusRail;
  if(rail){rail.hidden=!status;rail.dataset.chatId=state.currentChatId||'';rail.classList.toggle('compact-running',Boolean(status?.running));rail.classList.toggle('compact-complete',status?.phase==='success');const text=status?[status.message,status.model&&status.model!=='local-compact'?status.model:'',status.running?'Ввод временно недоступен: сжимается история.':'',status.metrics?`Было ≈${status.metrics.beforeTokens.toLocaleString()} ток., стало ≈${status.metrics.afterTokens.toLocaleString()} ток.`:''].filter(Boolean).join(' · '):'';rail.innerHTML=escapeHtml(text)+(status&&chat?.compact?.summary?'<button class="msg-btn" type="button" data-show-compact>Показать сводку</button>':'')}
  if(dom.compactContextBtn){const eligible=chat?getCompactState(chat,compactSettingsForChat(chat)):null;const disabled=!eligible?.canCompact||isBusy()||isCompacting();dom.compactContextBtn.disabled=disabled;dom.compactContextBtn.title=isCompacting()?'Контекст уже сжимается':isBusy()?'Дождитесь завершения ответа':eligible?.description||'Недостаточно истории для сжатия'}
}
function updateSendAvailability(){const currentChatId=state.currentChatId;const mode=getOperationMode();const text=dom.messageInput.value.trim();const fileText=state.pendingFiles.some(f=>String(f.text||'').trim());const ready=mode==='image'?Boolean(text):(mode==='embeddings'?Boolean(text||(dom.embeddingsIncludeFilesToggle?.checked&&fileText)):Boolean(text||state.pendingFiles.length));const importing=typeof hasPendingFileImport==='function'&&hasPendingFileImport(currentChatId);dom.sendBtn.disabled=Boolean(state.storage?.loading)||isBusy(currentChatId)||isCompacting(currentChatId)||importing||!ready}
function addErrorMessage(chat,n,documentSteps){chat.messages.push({id:uid('msg'),role:'error',...(documentSteps?.length ? {documentSteps,documentResponse:true} : {}),title:'Запрос не выполнен',content:n.message,hint:n.hint||'',errorKind:n.kind,requestSnapshot:n.requestSnapshot?sanitizeRequestDiagnosticSnapshot(n.requestSnapshot):undefined,createdAt:nowIso(),status:'error'});chat.updatedAt=nowIso();markChatSearchDirty(chat);if(state.currentChatId===chat.id)renderMessages();schedulePersist(chat.id)}

function insertComposerNewline(target=dom.messageInput){if(!target)return;const start=target.selectionStart??target.value.length;const end=target.selectionEnd??start;target.value=target.value.slice(0,start)+'\n'+target.value.slice(end);target.selectionStart=target.selectionEnd=start+1;target.dispatchEvent(new Event('input',{bubbles:true}))}
function handleComposerKeydown(e){if(e.key!=='Enter'||e.isComposing)return;if(e.ctrlKey||e.metaKey){e.preventDefault();insertComposerNewline(e.currentTarget);return}if(!e.shiftKey&&!e.altKey){e.preventDefault();sendMessageFromComposer()}}
async function sendMessageFromComposer(){if(state.storage?.loading){toast('Локальные данные ещё загружаются.','warn');return}
  const importContext=typeof fileImportContext==='function'?fileImportContext():null;
  if(importContext&&!(await waitForCurrentFileImports(importContext)))return;
  if(chatMutationLock.busy){toast('Дождитесь завершения операции с чатами.','warn');return}
  if(isBusy()||isCompacting())return;
  if(state.editMode.active){await saveAndResend();return}
  const chat=getCurrentChat()||await createChat({switchTo:true});
  if(typeof documentReadingUi!=='undefined'&&documentReadingUi.isPending(chat.id)){toast('Дождитесь завершения операции с документами.','warn');return}
  const text=dom.messageInput.value.trim();
  let files=assignSourceIds(chat,cloneAttachments(state.pendingFiles));
  const settings=settingsForTargetChat(chat);
  const mode=settings.operationMode||getOperationMode();
  const errs=chat.documentMode===true?validateDocumentChatSend(settings,text,files,chat):validateForSend(settings,text,files,chat);
  if(errs.length){if(settings.numericErrors?.length)renderNumericSettingsErrors({focusFirst:true});toast(errs[0],'error');updateCapabilityUi();return}
  saveSettingsToCurrentChat();
  const turnId=uid('turn');
  const fallback=mode==='image'?'Сгенерируй изображение.':mode==='embeddings'?'Рассчитай embeddings.':'Проанализируй прикреплённые файлы.';
  const user={id:uid('msg'),role:'user',content:text||fallback,attachments:files,createdAt:nowIso(),status:'complete',turnId,operationMode:mode};
  chat.messages.push(user);
  let localTitle='';
  if((chat.title==='Новый чат'||!chat.title.trim())&&!chat.manualTitle){
    localTitle=autoTitleFromText(user.content||files[0]?.name,{mode,files});
    chat.title=localTitle;
  }
  chat.updatedAt=nowIso();
  markChatSearchDirty(chat);
  dom.messageInput.value='';
  autoResizeComposer();
  clearPendingFiles();
  renderAll();
  if(mode==='image')await runImageGenerationRequest(chat.id,settings,user.content);
  else if(mode==='embeddings')await runEmbeddingRequest(chat.id,settings,buildEmbeddingInput(text,files));
  else{await startAssistantRequest(chat.id,settings);if(chat.documentMode!==true&&localTitle&&getChat(chat.id)?.messages?.some(message=>message.role==='assistant'&&message.status==='complete'))await maybeGenerateSmartTitle(chat.id,user.content,settings,localTitle)}
}




// function runImageGenerationRequest marker for static release checks.
runImageGenerationRequest=async function(chatId,settings,prompt){const chat=getChat(chatId);if(!chat)return;if(activeRequests.has(chatId))await stopAssistantRequest(chatId);const assistant={id:uid('msg'),role:'assistant',modelId:settings.modelId,content:'',createdAt:nowIso(),status:'streaming'};const entry=beginAssistantRequest(chatId,{assistantId:assistant.id,phase:'sending',settingsSnapshot:settings,operationMode:'image'});chat.messages.push(assistant);chat.updatedAt=nowIso();setBusy(true,{chatId});setChatGenerating(chatId,true);setChatRequestStatus(chatId,entry.requestId,'sending','Генерация изображения…');renderAll();try{const payload=providerAdapter().buildImagePayload({modelId:settings.modelId,prompt,size:settings.imageSize||'1024x1024',n:settings.imageCount||1});const endpoint=buildEndpointUrl(settings.baseUrl,'images');const r=await fetchWithTimeout(endpoint,{method:'POST',headers:headersFor(settings),body:JSON.stringify(payload),signal:entry.controller.signal},requestTimeouts().image,'/images/generations',settings);await ensureOk(r,'/images/generations');const json=await parseJsonStrict(r,'/images/generations');if(!getChat(chatId)||!isActiveRequest(chatId,entry.requestId))return;const result=providerAdapter().parseImageGenerationResponse(json);assistant.content=formatImageGenerationMessage(result);assistant.status='complete';markChatSearchDirty(chat);if(result.usage)updateTokenMetrics(chatId,assistant.id,result.usage);setChatRequestStatus(chatId,entry.requestId,'complete','Изображение готово')}catch(e){const live=getChat(chatId);if(!live)return;const n=normalizeThrown(e,'/images/generations');if(n.kind==='abort'){assistant.status='stopped';updateStreamingMessage(chatId,assistant.id,assistant.content||'',assistant.thinking||'',{final:true});toast('Запрос остановлен.','warn');setChatRequestStatus(chatId,entry.requestId,'ready','Остановлено')}else if(isActiveRequest(chatId,entry.requestId)){if(n.kind==='not_found'||(n.status===400&&/unsupported|not supported|unknown/i.test(String(n.body||n.message))))markUnsupportedCapability(settings,'image');live.messages=live.messages.filter(m=>m.id!==assistant.id);addErrorMessage(live,n);toast(n.message.slice(0,180),'error',7000);setChatRequestStatus(chatId,entry.requestId,'error','Ошибка генерации изображения');updateCapabilityUi()}}finally{const live=getChat(chatId);const owns=isActiveRequest(chatId,entry.requestId);if(live)live.updatedAt=nowIso();if(owns){finishAssistantRequest(chatId,entry.requestId);setChatGenerating(chatId,false)}setBusy(false,{keepStatus:true,chatId});if(live){if(state.currentChatId===chatId)renderAll();else renderChatList();await persistChat(live).catch(console.warn)}else renderChatList()}}
runEmbeddingRequest=async function(chatId,settings,input){const chat=getChat(chatId);if(!chat)return;if(activeRequests.has(chatId))await stopAssistantRequest(chatId);const assistant={id:uid('msg'),role:'assistant',modelId:settings.modelId,content:'',createdAt:nowIso(),status:'streaming'};const entry=beginAssistantRequest(chatId,{assistantId:assistant.id,phase:'sending',settingsSnapshot:settings,operationMode:'embeddings'});chat.messages.push(assistant);chat.updatedAt=nowIso();setBusy(true,{chatId});setChatGenerating(chatId,true);setChatRequestStatus(chatId,entry.requestId,'sending','Расчёт embeddings…');renderAll();try{const payload=providerAdapter().buildEmbeddingPayload({modelId:settings.modelId,input});const endpoint=buildEndpointUrl(settings.baseUrl,'embeddings');const r=await fetchWithTimeout(endpoint,{method:'POST',headers:headersFor(settings),body:JSON.stringify(payload),signal:entry.controller.signal},requestTimeouts().embeddings,'/embeddings',settings);await ensureOk(r,'/embeddings');const json=await parseJsonStrict(r,'/embeddings');if(!getChat(chatId)||!isActiveRequest(chatId,entry.requestId))return;const result=providerAdapter().parseEmbeddingResponse(json);assistant.content=formatEmbeddingMessage(result);assistant.status='complete';markChatSearchDirty(chat);if(result.usage)updateTokenMetrics(chatId,assistant.id,result.usage);setChatRequestStatus(chatId,entry.requestId,'complete','Embeddings готовы')}catch(e){const live=getChat(chatId);if(!live)return;const n=normalizeThrown(e,'/embeddings');if(n.kind==='abort'){assistant.status='stopped';updateStreamingMessage(chatId,assistant.id,assistant.content||'',assistant.thinking||'',{final:true});toast('Запрос остановлен.','warn');setChatRequestStatus(chatId,entry.requestId,'ready','Остановлено')}else if(isActiveRequest(chatId,entry.requestId)){if(n.kind==='not_found'||(n.status===400&&/unsupported|not supported|unknown/i.test(String(n.body||n.message))))markUnsupportedCapability(settings,'embeddings');live.messages=live.messages.filter(m=>m.id!==assistant.id);addErrorMessage(live,n);toast(n.message.slice(0,180),'error',7000);setChatRequestStatus(chatId,entry.requestId,'error','Ошибка embeddings');updateCapabilityUi()}}finally{const live=getChat(chatId);const owns=isActiveRequest(chatId,entry.requestId);if(live)live.updatedAt=nowIso();if(owns){finishAssistantRequest(chatId,entry.requestId);setChatGenerating(chatId,false)}setBusy(false,{keepStatus:true,chatId});if(live){if(state.currentChatId===chatId)renderAll();else renderChatList();await persistChat(live).catch(console.warn)}else renderChatList()}}
// function startAssistantRequest marker for static release checks.
startAssistantRequest=async function(chatId,settings){const chat=getChat(chatId);if(!chat)return;const chatSupport=getOperationSupport('chat',{...settings,operationMode:'chat'});if(!chatSupport.supported){const err=apiError({kind:'operation_unsupported',message:operationUnsupportedText('chat',chatSupport)});addErrorMessage(chat,err);toast(err.message,'error',6500);updateCapabilityUi();return}if(activeRequests.has(chatId))await stopAssistantRequest(chatId);if(settings.compareMode&&chat.documentMode!==true){await runCompareRequest(chatId,settings);return}const assistant={id:uid('msg'),role:'assistant',modelId:settings.modelId,content:'',createdAt:nowIso(),status:'streaming',invalidSseChunks:0,sourceManifest:[]};if(chat.documentMode===true)assistant.documentResponse=true;const entry=beginAssistantRequest(chatId,{assistantId:assistant.id,phase:settings.stream?'streaming':'sending',settingsSnapshot:settings,operationMode:'chat'});chat.messages.push(assistant);chat.updatedAt=nowIso();setBusy(true,{chatId});setChatGenerating(chatId,true);setChatRequestStatus(chatId,entry.requestId,settings.stream?'streaming':'sending',settings.stream?'Генерация…':'Отправка…');renderAll();try{let text='',invalid=0,usage=null,sourceManifest=[];let effectiveSettings=settings;if(settings.thinkingMode&&state.thinkingUnsupportedModels?.has(settings.modelId))effectiveSettings={...settings,thinkingMode:false};if(chat.documentMode===true){
  const r=chat.documentResearch===true
    ? await runDocumentChatRequest(chat,effectiveSettings,entry.controller.signal,{entry,onPartial:(partial,thinking,sources)=>{
      if(!isActiveRequest(chatId,entry.requestId))return;
      assistant.sourceManifest=sources;
      updateStreamingMessage(chatId,assistant.id,partial,thinking);
    }})
    : await runDocumentRagRequest(chat,effectiveSettings,{entry,onPartial:(partial,thinking,sources)=>{
      if(!isActiveRequest(chatId,entry.requestId))return;
      assistant.sourceManifest=sources;
      updateStreamingMessage(chatId,assistant.id,partial,thinking);
    }});
  text=r.text;usage=r.usage;invalid=r.invalidSseChunks||0;sourceManifest=r.sourceManifest||[];
  if(r.thinking)assistant.thinking=r.thinking;
}else if(settings.stream){try{const r=await runStreamRequest(chat,effectiveSettings,(p,t)=>{if(isActiveRequest(chatId,entry.requestId))updateStreamingMessage(chatId,assistant.id,p,t||'')});text=r.text;invalid=r.invalidSseChunks||0;usage=r.usage;sourceManifest=r.sourceManifest||[];if(r.thinking)assistant.thinking=r.thinking}catch(e){const n=normalizeThrown(e,'stream');if(n.kind==='abort')throw n;if(n.kind==='thinking_unsupported'){if(!state.thinkingUnsupportedModels)state.thinkingUnsupportedModels=new Set();state.thinkingUnsupportedModels.add(settings.modelId);toast('Модель не поддержала режим размышлений. Запрос повторён без него.','warn',5000);const r2=await runStreamRequest(chat,{...effectiveSettings,thinkingMode:false},(p,t)=>{if(isActiveRequest(chatId,entry.requestId))updateStreamingMessage(chatId,assistant.id,p,t||'')});text=r2.text;invalid=r2.invalidSseChunks||0;usage=r2.usage;sourceManifest=r2.sourceManifest||[];if(r2.thinking)assistant.thinking=r2.thinking}else{const partial=chat.messages.find(m=>m.id===assistant.id)?.content||'';if(partial&&partial.trim()){assistant.content=partial;assistant.status='incomplete';assistant.sourceManifest=Array.isArray(e?.sourceManifest)?e.sourceManifest:sourceManifest;updateStreamingMessage(chatId,assistant.id,partial,assistant.thinking||'',{final:true});toast('Стрим оборвался. Частичный ответ сохранён.','warn');return}if(['streaming_unsupported','invalid_stream','unsupported_stream'].includes(n.kind)){setChatRequestStatus(chatId,entry.requestId,'fallback','Fallback на non-stream…');toast('Streaming недоступен. Выполняю fallback.','warn');const r=await runNonStreamRequest(chat,effectiveSettings);text=r.text;usage=r.usage;sourceManifest=r.sourceManifest||[];if(r.thinking)assistant.thinking=r.thinking}else throw n}}}else{const r=await runNonStreamRequest(chat,effectiveSettings);text=r.text;usage=r.usage;sourceManifest=r.sourceManifest||[];if(r.thinking)assistant.thinking=r.thinking}if(!getChat(chatId)||!isActiveRequest(chatId,entry.requestId))return;assistant.content=text;assistant.status='complete';
if (assistant.documentResponse && !['noMatch','budget'].includes(assistant.documentSteps?.at(-1)?.step)) {
  recordDocumentStep(chatId, entry, assistant, 'complete', 'Ответ готов');
}
assistant.invalidSseChunks=invalid;assistant.sourceManifest=sourceManifest;updateStreamingMessage(chatId,assistant.id,text,assistant.thinking||'',{final:true});if(usage)updateTokenMetrics(chatId,assistant.id,usage);setChatRequestStatus(chatId,entry.requestId,'complete',assistant.documentSteps?.at(-1)?.label || 'Ответ получен')}catch(e){const live=getChat(chatId);if(!live)return;const n=normalizeThrown(e,'/chat/completions');if(n.kind==='abort'){const partial=live.messages.find(m=>m.id===assistant.id)?.content||'';assistant.content=partial;assistant.status='stopped';recordDocumentStep(chatId,entry,assistant,'stopped',partial.trim()?'Остановлено · часть ответа сохранена':'Остановлено');updateStreamingMessage(chatId,assistant.id,assistant.content,assistant.thinking||'',{final:true});toast(partial.trim()?'Ответ остановлен. Частичный текст сохранён.':'Запрос остановлен.','warn');setChatRequestStatus(chatId,entry.requestId,'ready','Остановлено')}else if(isActiveRequest(chatId,entry.requestId)){
  if(chat.documentMode===true&&assistant.content.trim()){
    recordDocumentStep(chatId, entry, assistant, 'incomplete', 'Поток прерван · часть ответа сохранена');
    setChatRequestStatus(chatId,entry.requestId,'error','Получена часть ответа');
    assistant.status='incomplete';
    updateStreamingMessage(chatId,assistant.id,assistant.content,assistant.thinking||'',{final:true});
    toast('Стрим оборвался. Частичный ответ сохранён.','warn');
    return;
  }
    recordDocumentStep(chatId, entry, assistant, 'error', n.kind==='timeout'?'Истекло время ожидания':'Запрос не выполнен');
  live.messages=live.messages.filter(m=>m.id!==assistant.id);
  addErrorMessage(live,n,assistant.documentSteps);toast(n.message.slice(0,160),'error',6500);setChatRequestStatus(chatId,entry.requestId,'error','Ошибка ответа')}}finally{const live=getChat(chatId);const owns=isActiveRequest(chatId,entry.requestId);if(live)live.updatedAt=nowIso();try{if(owns&&live&&live.documentMode!==true)await autoCompactAfterResponse(live,settings)}finally{if(isActiveRequest(chatId,entry.requestId)){finishAssistantRequest(chatId,entry.requestId);setChatGenerating(chatId,false)}setBusy(false,{keepStatus:true,chatId});const current=getChat(chatId);if(current){if(state.currentChatId===chatId)renderAll({preserveMessages:true});else renderChatList();await persistChat(current).catch(console.warn)}else renderChatList()}}}
runCompareRequest=async function(chatId,settings){const chat=getChat(chatId);if(!chat)return;if(hasActiveCompareRequest(chatId)){const err=apiError({kind:'compare_busy',message:'Одновременное сравнение моделей в нескольких чатах пока не поддерживается. Дождитесь завершения текущего compare.'});addErrorMessage(chat,err);toast(err.message,'warn',7000);if(state.currentChatId===chatId)setAppStatus('error','Compare уже выполняется');return}const models=parseCompareModels(settings);if(models.length>MAX_COMPARE_MODELS){const err=apiError({kind:'compare_model_limit',message:`Для сравнения можно выбрать не больше ${MAX_COMPARE_MODELS} моделей за один запуск. Сейчас выбрано: ${models.length}.`});addErrorMessage(chat,err);toast(err.message,'error',7000);if(state.currentChatId===chatId)setAppStatus('error','Слишком много моделей');return}const baseline=clone(chat);const entry=beginAssistantRequest(chatId,{phase:'sending',settingsSnapshot:settings,operationMode:'compare'});state.compareUi.chatId=chatId;state.compareUi.lastPrompt=(baseline.messages.filter(m=>m.role==='user').at(-1)?.content)||'';state.compareUi.results=[];setBusy(true,{chatId});setChatGenerating(chatId,true);setChatRequestStatus(chatId,entry.requestId,'sending',`Сравнение моделей: ${models.length}`);try{for(const modelId of models){if(!getChat(chatId)||!isActiveRequest(chatId,entry.requestId))break;const started=performance.now();const a={id:uid('msg'),role:'assistant',modelId,compare:true,content:'',createdAt:nowIso(),status:'streaming'};chat.messages.push(a);if(state.currentChatId===chatId)renderAll();else renderChatList();try{const modelSettings={...settings,modelId,operationMode:'chat'};const caps=typeof getModelCapabilities==='function'?getModelCapabilities(modelSettings):null;const coreApi=window.LocalChatAI?.core;const hasVision=typeof chatHasVisionImageAttachments==='function'&&chatHasVisionImageAttachments(baseline);const skipVision=coreApi?.shouldSkipCompareModelForVision?coreApi.shouldSkipCompareModelForVision(caps,hasVision):(Boolean(hasVision)&&caps?.imageInput===false);if(skipVision){const skip=coreApi?.buildCompareVisionSkipError?coreApi.buildCompareVisionSkipError(modelId):{kind:'vision_unsupported',title:'Запрос не отправлен',message:'Модель не поддерживает входные изображения.',hint:''};a.content=skip.message+(skip.hint?'\n\n'+skip.hint:'');a.status='error';a.compareError=skip;a.compareMeta={durationMs:Math.round(performance.now()-started),length:(a.content||'').length,skipped:true,reason:skip.kind};state.compareUi.results.push({id:a.id,modelId,content:a.content,status:a.status,error:skip,meta:a.compareMeta,collapsed:false,sourceManifest:[]});updateStreamingMessage(chatId,a.id,a.content,a.thinking||'',{final:true});await persistChat(chat).catch(console.warn);continue}const r=settings.stream?await runStreamRequest(baseline,{...settings,modelId,stream:true},(p,t)=>{if(isActiveRequest(chatId,entry.requestId))updateStreamingMessage(chatId,a.id,p,t||'')}):await runNonStreamRequest(baseline,{...settings,modelId,stream:false});a.content=r.text;a.sourceManifest=r.sourceManifest||[];if(r.thinking)a.thinking=r.thinking;a.status='complete';if(r.usage)updateTokenMetrics(chatId,a.id,r.usage)}catch(e){const n=normalizeThrown(e,modelId);if(Array.isArray(e?.sourceManifest))a.sourceManifest=e.sourceManifest;if(n.kind==='abort'){a.content='Сравнение остановлено.';a.status='stopped';a.compareError={kind:'abort',title:'Остановлено',message:a.content,hint:''};updateStreamingMessage(chatId,a.id,a.content,a.thinking||'',{final:true});break}a.compareError={kind:n.kind||'http',title:'Ошибка модели',message:n.message||String(e),hint:n.hint||''};a.content=`Ошибка модели ${modelId}: ${n.message}${n.hint?'\n\n'+n.hint:''}`;a.status='error'}a.compareMeta={durationMs:Math.round(performance.now()-started),length:(a.content||'').length};state.compareUi.results.push({id:a.id,modelId,content:a.content,status:a.status,error:a.compareError||null,meta:a.compareMeta,collapsed:false,sourceManifest:a.sourceManifest||[]});updateStreamingMessage(chatId,a.id,a.content,a.thinking||'',{final:true});await persistChat(chat).catch(console.warn)}if(getChat(chatId)&&isActiveRequest(chatId,entry.requestId)){renderComparePanel();setChatRequestStatus(chatId,entry.requestId,'complete','Сравнение завершено')}}finally{const live=getChat(chatId);const owns=isActiveRequest(chatId,entry.requestId);if(live)live.updatedAt=nowIso();if(owns){finishAssistantRequest(chatId,entry.requestId);setChatGenerating(chatId,false)}setBusy(false,{keepStatus:true,chatId});if(live){if(state.currentChatId===chatId)renderAll();else renderChatList();await persistChat(live).catch(console.warn)}else renderChatList()}}
generateAB=async function(){if(isBusy())return;const c=getCurrentChat();if(!c)return;if(c.documentMode===true){toast('Для A/B-сравнения выключите режим чтения документов.','warn');return}const idx=c.messages.map(m=>m.role).lastIndexOf('user');if(idx<0){toast('Нет пользовательского сообщения для A/B.','warn');return}const s=settingsForTargetChat(c);const errors=validateForSend(s,'A/B',[],c);if(errors.length){toast(errors[0],'error');return}const baseline=clone(c);baseline.messages=baseline.messages.slice(0,idx+1);const visionError=visionHistoryUnsupportedText(s,baseline);if(visionError){toast(visionError,'error',7000);return}const entry=beginAssistantRequest(c.id,{phase:'sending',settingsSnapshot:s,operationMode:'ab'});setBusy(true,{chatId:c.id});setChatGenerating(c.id,true);setChatRequestStatus(c.id,entry.requestId,'sending','A/B regeneration…');try{for(const variant of['A','B']){if(!isActiveRequest(c.id,entry.requestId)||!getChat(c.id))break;const a={id:uid('msg'),role:'assistant',modelId:s.modelId,variant,content:'',createdAt:nowIso(),status:'streaming'};c.messages.push(a);renderAll();try{const temp=variant==='B'?Math.min(2,s.temperature+0.25):s.temperature;const r=await runNonStreamRequest(baseline,{...s,temperature:temp,stream:false});a.content=r.text;a.sourceManifest=r.sourceManifest||[];a.status='complete'}catch(e){const n=normalizeThrown(e,'A/B');if(Array.isArray(e?.sourceManifest))a.sourceManifest=e.sourceManifest;a.content=n.message+(n.hint?'\n\n'+n.hint:'');a.status=n.kind==='abort'?'stopped':'incomplete'}updateStreamingMessage(c.id,a.id,a.content,a.thinking||'',{final:true})}toast('A/B варианты готовы','success');setChatRequestStatus(c.id,entry.requestId,'complete','A/B готово')}finally{const live=getChat(c.id);const owns=isActiveRequest(c.id,entry.requestId);if(live)live.updatedAt=nowIso();if(owns){finishAssistantRequest(c.id,entry.requestId);setChatGenerating(c.id,false)}setBusy(false,{keepStatus:true,chatId:c.id});if(live){renderAll();await persistChat(live).catch(console.warn)}else renderChatList()}}
function previousUserMessage(chat,index){return[...(chat?.messages||[]).slice(0,index)].reverse().find(m=>m.role==='user')||null}
function findMessageInChats(id,roles=[]){for(const chat of state.chats){const idx=(chat.messages||[]).findIndex(m=>m.id===id&&(!roles.length||roles.includes(m.role)));if(idx>=0)return{chat,index:idx,message:chat.messages[idx]}}return null}
function settingsForTargetChat(chat){let base;if(typeof readRequestSettings==='function'){try{base=readRequestSettings(chat)}catch(error){const connection=resolveRequestConnection({chatId:chat?.id,strict:false});base=Object.freeze({...DEFAULT_SETTINGS,...chat?.settings,...connection,connectionError:connection.connectionError||error.message})}}else{const live=readSettingsSnapshot();base=chat?.id===state.currentChatId?live:{...live,...sanitizeSettingsForStorage(chat?.settings||{}),apiKey:''}}const agent=typeof getActiveAgent==='function'?getActiveAgent(chat):null;return typeof resolveAgentEffectiveSettings==='function'?resolveAgentEffectiveSettings(base,agent,state.personas):base}
function isNonChatTurnMessage(m){return Boolean(m?.operationMode&&m.operationMode!=='chat')}
function explainNonChatResend(){toast('Повторная отправка image/embeddings выполняется через обычную кнопку выбранного режима, чтобы не отправить запрос в chat/completions.','warn',6500)}
async function retryAssistant(id){const found=findMessageInChats(id,['assistant']);const c=found?.chat,idx=found?.index??-1;if(!c||idx<0)return;if(typeof documentReadingUi!=='undefined'&&documentReadingUi.isPending(c.id)){toast('Дождитесь завершения операции с документами.','warn');return}if(isBusy(c.id)){toast('Дождитесь завершения текущего ответа.','warn');return}if(isNonChatTurnMessage(previousUserMessage(c,idx))){explainNonChatResend();return}const s=settingsForTargetChat(c);const visionError=c.documentMode===true?'':visionHistoryUnsupportedText(s,c);if(visionError){toast(visionError,'error',7000);return}const errs=(c.documentMode===true?validateDocumentChatSend(s,'retry',[],c):validateForSend(s,'retry',[],c)).filter(e=>!e.includes('файл')&&!e.includes('сообщение'));if(errs.length){toast(errs[0],'error');return}c.messages=c.messages.slice(0,idx);c.updatedAt=nowIso();markChatSearchDirty(c);if(c.id===state.currentChatId)renderAll();else renderChatList();await startAssistantRequest(c.id,s)}
async function retryFromError(id){const found=findMessageInChats(id,['error']);const c=found?.chat,idx=found?.index??-1;if(!c||idx<0)return;if(typeof documentReadingUi!=='undefined'&&documentReadingUi.isPending(c.id)){toast('Дождитесь завершения операции с документами.','warn');return}if(isBusy(c.id)){toast('Дождитесь завершения текущего ответа.','warn');return}if(isNonChatTurnMessage(previousUserMessage(c,idx))){explainNonChatResend();return}const s=settingsForTargetChat(c);const visionError=c.documentMode===true?'':visionHistoryUnsupportedText(s,c);if(visionError){toast(visionError,'error',7000);return}const errs=(c.documentMode===true?validateDocumentChatSend(s,'retry',[],c):validateForSend(s,'retry',[],c)).filter(e=>!e.includes('файл')&&!e.includes('сообщение'));if(errs.length){toast(errs[0],'error');return}c.messages=c.messages.slice(0,idx);c.updatedAt=nowIso();markChatSearchDirty(c);if(c.id===state.currentChatId)renderAll();else renderChatList();await startAssistantRequest(c.id,s)}
function chatHasVisionImageAttachments(chat){return(chat?.messages||[]).some(message=>(message.attachments||[]).some(raw=>{const f=resolveAttachmentSnapshot(raw);return(f.mediaKind==='image'||f.image)&&f.image?.dataUrl&&!f.image?.unsupportedReason}))}
function visionHistoryUnsupportedText(settings,chat){const caps=typeof getModelCapabilities==='function'?getModelCapabilities({...settings,operationMode:'chat'}):null;if(caps?.imageInput===false&&chatHasVisionImageAttachments(chat))return'В истории этого действия есть изображения, но выбранная модель не поддерживает vision. Выберите vision-модель или начните новый текстовый запрос без повторной отправки изображения.';return''}
async function continueFromAssistant(id=null){const target=id?findMessageInChats(id,['assistant'])?.chat:getCurrentChat();if(target?.documentMode===true){toast('Для продолжения задайте новый вопрос по документам.','warn');return}const found=id?findMessageInChats(id,['assistant']):null;const c=found?.chat||getCurrentChat();if(!c)return;if(isBusy(c.id))return;let idx=found?found.index:c.messages.map(m=>m.role).lastIndexOf('assistant');if(idx<0){toast('Нет ответа для продолжения.','warn');return}const s=settingsForTargetChat(c);const visionError=visionHistoryUnsupportedText(s,c);if(visionError){toast(visionError,'error',7000);return}const errs=(c.documentMode===true?validateDocumentChatSend(s,'Продолжи',[],c):validateForSend(s,'Продолжи',[],c)).filter(e=>!e.includes('файл')&&!e.includes('сообщение'));if(errs.length){toast(errs[0],'error');return}const user={id:uid('msg'),role:'user',content:'Продолжи предыдущий ответ с места остановки. Не повторяй уже сказанное.',attachments:[],createdAt:nowIso(),status:'complete'};c.messages.push(user);c.updatedAt=nowIso();markChatSearchDirty(c);if(c.id===state.currentChatId)renderAll();else renderChatList();await startAssistantRequest(c.id,s)}
