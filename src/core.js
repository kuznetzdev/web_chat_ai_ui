'use strict';
// ─── Global state ─────────────────────────────────────────────────────────────
const state={settings:{...DEFAULT_SETTINGS,apiKey:''},chats:[],projects:[],profiles:[],agents:[],personas:[],fileRegistry:[],currentChatId:null,activeProjectId:'inbox',projectFilterId:'all',activeTagFilter:'',favoriteOnly:false,favoriteHintsHidden:false,chatListExpanded:false,currentProfileId:'openai',activeAgentId:'',activePersonaId:null,globalSystemPrompt:DEFAULT_GLOBAL_SYSTEM_PROMPT,globalSystemPromptEnabled:true,operationMode:'chat',pendingFiles:[],models:[],modelDetails:{},modelCatalog:null,modelCatalogUi:{status:'idle',scopeKey:'',profileId:'',profileName:'',message:'',updatedAt:''},modelCheckCache:{},modelAvailability:{providerKey:'',checkedAt:'',checking:false,items:{},runId:0},semanticSearchStatus:{status:'idle',message:'Семантический поиск еще не запускался.',updatedAt:''},theme:'light',themePreference:'system',projectRoots:[],projectRootsToken:'',idleShutdownMs:0,projectMemories:{},compactionSettings:{...DEFAULT_COMPACTION_SETTINGS},compactingChats:new Set(),compactStatus:{},compareUi:{lastPrompt:'',results:[],syncScroll:false,promptCollapsed:true},storage:{db:null,enabled:false,failedReason:''},request:{busy:false,phase:'idle',controller:null,chatId:null,assistantId:null,snapshot:null,startedAt:0,partial:'',invalidSseChunks:0},command:{open:false,index:0,items:[]},editMode:{active:false,messageId:null,originalContent:'',turnId:null,originalFiles:[],chatId:null,composerSnapshot:null},saveTimer:null};

// ─── DOM registry (populated by collectDom) ───────────────────────────────────
const dom={};

// ─── Identity ─────────────────────────────────────────────────────────────────
let idSeq=0;const uid=(p='id')=>`${p}_${Date.now().toString(36)}_${(++idSeq).toString(36)}_${Math.random().toString(36).slice(2,7)}`;
function $(id){return document.getElementById(id)}

// ─── Pure utilities ───────────────────────────────────────────────────────────
function escapeHtml(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
function clamp(n,min,max){n=Number(n);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):min}
function normalizeBaseUrl(v){
  const text=String(v||'').trim();
  if(!text)return '';
  const prepared=/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(text)?text:`http://${text}`;
  try{
    const url=new URL(prepared);
    if(!url.host||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash) return text.replace(/\/+$/,'');
    return url.href.replace(/\/+$/,'');
  }catch{
    return text.replace(/\/+$/,'');
  }
}
function nowIso(){return new Date().toISOString()}
function formatTime(iso){try{return new Date(iso).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}catch{return''}}
function formatDateShort(iso){try{return new Date(iso).toLocaleString([],{month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit'})}catch{return''}}
function bytesToHuman(n){n=Number(n)||0;if(n<1024)return`${n} B`;if(n<1048576)return`${(n/1024).toFixed(1)} KB`;return`${(n/1048576).toFixed(1)} MB`}
function approxTokens(s){return Math.ceil(String(s||'').length/4)}
function estimateTokens(text){if(!text)return 0;const avgCharsPerToken=String(text).match(/[а-яА-ЯЁё]/)?5.5:4;return Math.ceil(String(text).length/avgCharsPerToken)}
function clone(o){return JSON.parse(JSON.stringify(o))}
function safeFilename(v){return String(v||'chat').replace(/[\\/:*?"<>|]+/g,'-').replace(/\s+/g,' ').trim().slice(0,80)||'chat'}

// ─── DOM helpers ──────────────────────────────────────────────────────────────
const activeToasts=new Map();
const TOAST_LIMIT=3;
function removeToast(entry){if(activeToasts.get(entry.key)!==entry)return;activeToasts.delete(entry.key);clearTimeout(entry.timer);entry.timer=null;entry.node.remove()}
function toast(msg,type='info',ms=4200){const message=String(msg??'').trim();const rawType=String(type||'info').trim().toLowerCase();const kind=['success','warn','error','info'].includes(rawType)?rawType:'info';for(const entry of activeToasts.values()){if(entry.node.isConnected===false){clearTimeout(entry.timer);activeToasts.delete(entry.key)}}const key=`${kind}:${message}`;const ttl=Number.isFinite(Number(ms))&&Number(ms)>0?Number(ms):4200;const existing=activeToasts.get(key);if(existing){clearTimeout(existing.timer);existing.timer=setTimeout(()=>removeToast(existing),ttl);activeToasts.delete(key);activeToasts.set(key,existing);existing.node.classList.remove('toast-reannounce');void existing.node.offsetWidth;existing.node.classList.add('toast-reannounce');return}while(activeToasts.size>=TOAST_LIMIT){const oldest=activeToasts.values().next().value;if(!oldest)break;removeToast(oldest)}const x=document.createElement('div');x.className=`toast ${kind}`;x.dataset.toastKey=key;x.setAttribute('role',kind==='error'?'alert':'status');x.innerHTML=`<span class="toast-dot"></span><span>${escapeHtml(message)}</span>`;const entry={key,node:x,timer:null};activeToasts.set(key,entry);dom.toastBox.appendChild(x);entry.timer=setTimeout(()=>removeToast(entry),ttl);x.addEventListener('click',()=>removeToast(entry))}
function copyText(text){if(navigator.clipboard&&window.isSecureContext)return navigator.clipboard.writeText(text);const ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.focus();ta.select();const ok=document.execCommand('copy');ta.remove();return ok?Promise.resolve():Promise.reject(new Error('Copy failed'))}
function downloadText(filename,text,type='text/plain;charset=utf-8'){const blob=new Blob([text],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}


// Stage 11/12 AI Builder helpers exposed for tests and app wrappers.
function stripSecretFields(value){const secretKeys=new Set(['apiKey','api_key','authorization','bearerToken','token','password','secret']);if(Array.isArray(value))return value.map(stripSecretFields);if(value&&typeof value==='object'){const out={};for(const [k,v]of Object.entries(value)){if(secretKeys.has(k))continue;out[k]=stripSecretFields(v)}return out}return value}
function parseAgentConfigBlock(text){const source=String(text||'');const parseRaw=(raw)=>{try{const config=JSON.parse(String(raw||'').trim());if(!config||typeof config!=='object'||Array.isArray(config))return{ok:false,config:null,error:'JSON parse error: config JSON must be an object'};return{ok:true,config,error:''}}catch(error){return{ok:false,config:null,error:'JSON parse error: '+(error.message||error)}}};const fromTag=source.match(/<agent-config>([\s\S]*?)<\/agent-config>/i);const tagRaw=fromTag?.[1]?.trim()||'';if(tagRaw)return parseRaw(tagRaw);const jsonFence=/```json(?![A-Za-z0-9_-])[^\S\r\n]*(?:\r?\n)?([\s\S]*?)```/gi;let firstFenceError=null;for(let fence=jsonFence.exec(source);fence;fence=jsonFence.exec(source)){const parsed=parseRaw(fence?.[1]||'');if(parsed.ok)return parsed;if(!firstFenceError)firstFenceError=parsed.error}if(firstFenceError)return{ok:false,config:null,error:firstFenceError};const clean=source.trim();if(/^\{[\s\S]*\}$/.test(clean))return parseRaw(clean);return{ok:false,config:null,error:'agent-config block not found'}}
function nullableNumber(value,min,max){if(value===null||value===undefined||value==='')return null;return clamp(value,min,max)}
function nullableInteger(value,min,max){if(value===null||value===undefined||value==='')return null;return Math.round(clamp(value,min,max))}
function validateAgentConfig(input){const raw=input&&typeof input==='object'?stripSecretFields(input):{};const warnings=[];const allowed=new Set(['name','systemPrompt','temperature','modes','retrieval','generationParams','retryPolicy','outputStyle']);Object.keys(raw).forEach(k=>{if(!allowed.has(k))warnings.push('ignored unknown field: '+k)});const gp=raw.generationParams&&typeof raw.generationParams==='object'?raw.generationParams:{};const name=String(raw.name||'').trim().slice(0,80);const systemPrompt=String(raw.systemPrompt||gp.systemPrompt||'').trim();const temperature=clamp(raw.temperature??gp.temperature??0.3,0,2);const generationParams={temperature,topP:nullableNumber(gp.topP,0,1),maxTokens:nullableInteger(gp.maxTokens,1,200000),presencePenalty:nullableNumber(gp.presencePenalty,-2,2),frequencyPenalty:nullableNumber(gp.frequencyPenalty,-2,2)};const modes={filesOnly:Boolean(raw.modes?.filesOnly),citeFiles:raw.modes?.citeFiles!==false,autoCompact:raw.modes?.autoCompact!==false,stream:raw.modes?.stream!==false};const ret=raw.retrieval&&typeof raw.retrieval==='object'?raw.retrieval:{};let chunkSize=Math.round(clamp(ret.chunkSize??500,120,4000));let chunkOverlap=Math.round(clamp(ret.chunkOverlap??50,0,1000));if(chunkOverlap>=chunkSize){chunkOverlap=Math.max(0,Math.floor(chunkSize/5));warnings.push('chunkOverlap clamped below chunkSize')}const folderRaw=ret.folderRead&&typeof ret.folderRead==='object'?ret.folderRead:{};const folderRead={enabled:Boolean(folderRaw.enabled),maxDepth:Math.round(clamp(folderRaw.maxDepth??3,1,12)),maxFiles:Math.round(clamp(folderRaw.maxFiles??50,1,500)),maxFileBytes:Math.round(clamp(folderRaw.maxFileBytes??65536,1024,1048576)),maxResults:Math.round(clamp(folderRaw.maxResults??10,1,50))};const retry=raw.retryPolicy&&typeof raw.retryPolicy==='object'?raw.retryPolicy:{};const style=raw.outputStyle&&typeof raw.outputStyle==='object'?raw.outputStyle:{};const config={name,systemPrompt,temperature,generationParams,modes,retrieval:{enabled:Boolean(ret.enabled),topK:Math.round(clamp(ret.topK??5,1,20)),chunkSize,chunkOverlap,threshold:clamp(ret.threshold??0.35,0,1),folderRead},retryPolicy:{maxRetries:Math.round(clamp(retry.maxRetries??1,0,5)),timeoutMs:Math.round(clamp(retry.timeoutMs??120000,1000,600000))},outputStyle:{language:String(style.language||'auto').slice(0,32),verbosity:String(style.verbosity||'normal').slice(0,32),format:String(style.format||'markdown').slice(0,32)}};const errors=[];if(!name)errors.push('name is required');if(!systemPrompt)errors.push('systemPrompt is required');return{ok:errors.length===0,config,warnings,errors}}
function buildAgentEditorPrefill(config){const base=(globalThis.LocalChatAI?.constants?.DEFAULT_AGENT_CONFIG)||{};return{...clone(base),id:'',createdAt:'',updatedAt:'',name:config.name,systemPrompt:config.systemPrompt,generationParams:{...(base.generationParams||{}),...(config.generationParams||{}),temperature:config.temperature},modes:{...(base.modes||{}),...(config.modes||{})},retrieval:{...(base.retrieval||{}),...(config.retrieval||{})},retryPolicy:{...(base.retryPolicy||{}),...(config.retryPolicy||{})},outputStyle:{...(base.outputStyle||{}),...(config.outputStyle||{})},retrievalExperimental:Boolean(config.retrieval?.enabled)}}
function buildContextInspectorHumanSummary(view={}){
  const lines=[];
  const estimated=view.estimated||{};
  const tokens=Number(estimated.tokens)||0;
  const bytes=Number(estimated.bytes)||0;
  if(tokens||bytes)lines.push(`Размер следующего запроса: ≈${tokens.toLocaleString('ru-RU')} ток. · ${bytesToHuman(bytes)}`);
  const budget=view.payloadBudget;
  if(budget?.applied){
    const trimmed=Number.isFinite(Number(budget.trimmedTokens))?` (−${Number(budget.trimmedTokens).toLocaleString('ru-RU')} ток.)`:'';
    lines.push(budget.visionPreserved?`Бюджет: обрезан текст, vision сохранён${trimmed}`:`Бюджет: применён${trimmed}`);
  }
  const compact=view.compactState||view.compact?.state;
  if(compact?.label)lines.push(`Сжатие: ${compact.label}${compact.status?` (${compact.status})`:''}`);
  const mode=view.mode||{};
  const modeParts=[];
  if(mode.filesOnly)modeParts.push('только по файлам');
  if(mode.citeFiles)modeParts.push('цитаты');
  if(mode.autoCompact)modeParts.push('автосжатие');
  if(modeParts.length)lines.push(`Режимы: ${modeParts.join(', ')}`);
  const systemPrompt=view.systemPrompt||{};
  if(systemPrompt.enabled===false)lines.push('Системный промпт: выключен');
  else if(systemPrompt.includedInPayload)lines.push(`Системный промпт: в запросе (${Number(systemPrompt.chars)||0} зн.)`);
  else if('includedInPayload' in systemPrompt||'enabled' in systemPrompt)lines.push('Системный промпт: не в запросе');
  const fileSources=view.fileSources||[];
  const projectSources=view.projectSources||[];
  const agentSources=view.agentSources||[];
  const included=list=>list.filter(item=>item&&item.includedInPayload).length;
  if(fileSources.length||projectSources.length||agentSources.length||view.project){
    lines.push(`Источники: файлы ${included(fileSources)}/${fileSources.length}, проект ${included(projectSources)}/${projectSources.length}, агент ${included(agentSources)}/${agentSources.length}`);
  }
  if(view.project)lines.push(`Проект: ${view.project}`);
  const web=view.webSearch;
  if(web?.enabled)lines.push(`Интернет: включён${web.resultCount?` · до ${web.resultCount} рез.`:''}`);
  return lines.join('\n')||'Нет данных для сводки.';
}
function normalizeImageInputOverride(value){
  if(value===true||value===1||value==='1'||value==='true'||value==='on'||value==='force'||value==='force-on')return true;
  if(value===false||value===0||value==='0'||value==='false'||value==='off'||value==='force-off')return false;
  return null;
}
function imageInputOverrideSelectValue(value){
  const normalized=normalizeImageInputOverride(value);
  return normalized===true?'true':normalized===false?'false':'auto';
}
function modelCapabilitiesOverrideFromImageInput(imageInput){
  const normalized=normalizeImageInputOverride(imageInput);
  return normalized===null?undefined:{imageInput:normalized};
}
function readImageInputOverrideFromSettings(settings={}){
  const override=settings?.modelCapabilitiesOverride;
  if(!override||typeof override!=='object'||!Object.prototype.hasOwnProperty.call(override,'imageInput'))return null;
  return normalizeImageInputOverride(override.imageInput);
}
function shouldSkipCompareModelForVision(caps,hasVisionAttachments){
  return Boolean(hasVisionAttachments)&&caps?.imageInput===false;
}
function buildCompareVisionSkipError(modelId=''){
  const model=String(modelId||'').trim()||'модель';
  return{
    kind:'vision_unsupported',
    title:'Запрос не отправлен',
    message:`Модель «${model}» не поддерживает входные изображения. В этой колонке сравнения vision-вложения не отправлялись.`,
    hint:'Выберите vision-модель для этой колонки или уберите изображения из запроса.',
  };
}
(function exposeCore(global){const ns=global.LocalChatAI=global.LocalChatAI||{};ns.core=Object.freeze({...(ns.core||{}),parseAgentConfigBlock,validateAgentConfig,buildAgentEditorPrefill,stripSecretFields,buildContextInspectorHumanSummary,normalizeImageInputOverride,imageInputOverrideSelectValue,modelCapabilitiesOverrideFromImageInput,readImageInputOverrideFromSettings,shouldSkipCompareModelForVision,buildCompareVisionSkipError});})(typeof window!=='undefined'?window:globalThis);

function providerKind(profile){const base=String(typeof profile==='string'?profile:(profile?.baseUrl||profile?.id||'')).toLowerCase();if(/openrouter/.test(base))return'openrouter';if(/openai/.test(base))return'openai';if(/localhost|127\.0\.0\.1|ollama/.test(base))return'local';return'compatible'}
function thinkingPayloadPolicy(settings={},profile={}){if(!settings.thinkingMode)return{enabled:false,reason:'disabled'};if(settings.thinkingUnsupported)return{enabled:false,reason:'model_marked_unsupported'};const kind=providerKind(profile?.baseUrl?profile:settings);const model=String(settings.modelId||'').toLowerCase();const budget=Math.max(1024,parseInt(settings.thinkingBudget||'8000',10)||8000);if(kind==='openrouter'&&/(thinking|claude|deepseek|qwq|reasoning)/.test(model))return{enabled:true,field:'reasoning',payload:{max_tokens:budget,exclude:false}};if(kind==='openai'&&/^(o[134]|o4|gpt-5|gpt-4.1).*|reasoning/.test(model)){const payload=budget>=8000?'high':budget>=4096?'medium':'low';return{enabled:true,field:'reasoning_effort',payload}}return{enabled:false,reason:'unsafe_or_unknown_provider'}}
function classifyApiError(status,body=''){const text=String(body||'').toLowerCase();if(status===401||status===403||/api key|unauthorized|forbidden|auth/.test(text))return{kind:'auth',retryable:false};if(status===402||/quota|credits|billing/.test(text))return{kind:'quota',retryable:false};if(status===429||/rate limit|too many/.test(text))return{kind:'rate_limit',retryable:true};if(/reasoning|thinking/.test(text)&&/unsupported|not support/.test(text))return{kind:'thinking_unsupported',retryable:true};if(/response_format/.test(text)&&/unsupported|not support/.test(text))return{kind:'unsupported_response_format',retryable:true};if(/context length|maximum context|too many tokens/.test(text))return{kind:'context_length',retryable:false};return{kind:status?'http':'network',retryable:status>=500||!status}}
function httpKind(status,body=''){return classifyApiError(status,body).kind}
(function exposeCompat(global){const ns=global.LocalChatAI=global.LocalChatAI||{};ns.core=Object.freeze({...(ns.core||{}),providerKind,thinkingPayloadPolicy,classifyApiError,httpKind});})(typeof window!=='undefined'?window:globalThis);
