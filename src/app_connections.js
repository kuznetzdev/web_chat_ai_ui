'use strict';

/** @typedef {{id:string,name?:string,baseUrl:string,modelId?:string,authMode?:string,apiKey?:string,saveKey?:boolean,revision?:number}} ConnectionProfile */
/** @typedef {{key:string,revision:number}} SessionCredential */
/** Tab-local credentials. Never serialize this map into app state, drafts or backups. @type {Map<string,SessionCredential>} */
const sessionConnectionKeys=new Map();
let sessionConnectionRevision=0;
/** @type {Set<string>} */
const requestDiagnosticSecrets=new Set();
/** @param {string} key */
function rememberRequestDiagnosticKey(key){if(!key)return;requestDiagnosticSecrets.add(String(key));while(requestDiagnosticSecrets.size>256)requestDiagnosticSecrets.delete(requestDiagnosticSecrets.values().next().value)}
/** @param {unknown} value @returns {string} */
function redactConnectionDiagnosticText(value){let text=String(value||'').replace(/https?:\/\/[^\s<>"']+/gi,raw=>{try{const url=new URL(raw);url.username='';url.password='';url.search='';url.hash='';return url.href}catch{return '[адрес скрыт]'}});const keys=[...new Set([...requestDiagnosticSecrets,...[...sessionConnectionKeys.values()].map(credential=>credential.key),...(state.profiles||[]).map(profile=>profile.apiKey)])].map(rawKey=>String(rawKey||'')).filter(Boolean).sort((left,right)=>right.length-left.length);for(const key of keys){if(key.length>=2){text=text.split(key).join('[скрытый ключ]');continue}const escaped=key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');const boundary='(?<![\\p{L}\\p{N}_])';const trailing='(?![\\p{L}\\p{N}_])';text=text.replace(new RegExp(`${boundary}${escaped}${trailing}`,'gu'),(match,offset,whole)=>{const index=Number(offset);const segment=String(whole).slice(String(whole).lastIndexOf(' ',index-1)+1,index);return segment.includes('://')?match:'[скрытый ключ]'})}return text}

function sanitizeRequestDiagnosticSnapshot(snapshot){
  if(!snapshot||typeof snapshot!=='object')return null;
  let endpoint='';
  try{const url=new URL(String(snapshot.endpoint||''),typeof location!=='undefined'?location.origin:undefined);if(!/^https?:$/.test(url.protocol))return null;url.username='';url.password='';url.search='';url.hash='';endpoint=redactConnectionDiagnosticText(url.href).slice(0,2048)}catch{return null}
  return{endpoint,recipient:redactConnectionDiagnosticText(snapshot.recipient||'').slice(0,160)};
}
function requestDiagnosticSnapshot(url,settings={}){
  const profile=(state.profiles||[]).find(profile=>profile.id===(settings?.connectionProfileId||settings?.profileId));
  return sanitizeRequestDiagnosticSnapshot({endpoint:url,recipient:profile?.name||settings?.modelId||''});
}

/** @param {unknown} value @returns {string} */
function normalizeConnectionBaseUrl(value){
  const text=String(value||'').trim();
  if(!text)throw new Error('Укажите адрес API подключения.');
  const hasScheme=/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(text);
  const local=/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$)/i.test(text);
  const prepared=hasScheme?text:`${local?'http':'https'}://${text}`;
  let url;
  try{url=new URL(prepared)}catch{throw new Error('Укажите полный адрес API с http:// или https://.')}
  if(!url.host||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('Адрес API допускает http/https и путь, без логина, пароля, параметров и фрагмента.');
  return url.href.replace(/\/+$/,'');
}
/** @param {string} profileId @param {string} baseUrl @returns {string} */
function connectionCredentialScope(profileId,baseUrl){return JSON.stringify([profileId,normalizeConnectionBaseUrl(baseUrl)])}
/** @param {string} profileId @param {string} baseUrl @param {string} key @returns {void} */
function setSessionConnectionKey(profileId,baseUrl,key){
  const scope=connectionCredentialScope(profileId,baseUrl);const value=String(key||'').trim();
  if(sessionConnectionKeys.get(scope)?.key===value)return;
  sessionConnectionKeys.set(scope,{key:value,revision:++sessionConnectionRevision});
}
/** @param {ConnectionProfile|null} profile @returns {string} */
function connectionKeyForProfile(profile){
  if(!profile||profile.authMode==='none')return'';
  const temporary=sessionConnectionKeys.get(connectionCredentialScope(profile.id,profile.baseUrl));
  return temporary?temporary.key:(profile.saveKey?String(profile.apiKey||''):'');
}
function connectionKeyStorageStatus(profile,draftKey,saveRequested=Boolean(profile?.saveKey),authMode=profile?.authMode){
  const stored=Boolean(profile?.saveKey&&String(profile?.apiKey||'').trim());
  const key=String(draftKey||'').trim();
  if(stored&&(authMode==='none'||!key||!saveRequested))return{state:'pending',message:'Ключ будет удалён из сохранённого профиля после сохранения изменений.'};
  if(authMode==='none'||!key)return{state:'empty',message:'Ключ не указан.'};
  const saved=Boolean(stored&&String(profile.apiKey).trim()===key);
  if(saveRequested)return saved
    ?{state:'saved',message:'Ключ сохранён в профиле на этом устройстве.'}
    :{state:'pending',message:'Ключ будет сохранён после сохранения профиля.'};
  return{state:'session',message:'Ключ доступен только в этой сессии и не сохранится после перезапуска.'};
}
/** @param {ConnectionProfile} profile @returns {string} */
function connectionAuthRevision(profile){
  const temporary=sessionConnectionKeys.get(connectionCredentialScope(profile.id,profile.baseUrl));
  return `${profile.id}:${Number(profile.revision)||0}:${profile.authMode==='none'?'none':temporary?'session-'+temporary.revision:'saved'}`;
}
/** @param {{chatId?:string,profileId?:string,operation?:string,modelId?:string,strict?:boolean}} options */
function resolveRequestConnection({chatId,profileId,operation='chat',modelId,strict=true}={}){
  const chat=chatId?getChat(chatId):null;
  let recoveredProfileId='';
  if(chat&&!profileId&&!chat.connectionProfileId&&chat.connectionBindingStatus!=='choice-required'){
    const candidate=state.profiles.find(item=>{try{return item.id===state.currentProfileId&&normalizeConnectionBaseUrl(item.baseUrl)===normalizeConnectionBaseUrl(chat.settings?.baseUrl||'')&&(chat.settings?.authMode||'bearer')===(item.authMode||'bearer')}catch{return false}});
    recoveredProfileId=candidate?.id||'';
  }
  const id=String(profileId||chat?.connectionProfileId||recoveredProfileId||(!chat?state.currentProfileId:'')||'');
  const profile=state.profiles.find(item=>item.id===id)||null;
  const pendingFiles=chat&&chat.id===state.currentChatId?state.pendingFiles:chat?.draft?.pendingFiles;
  const hasContent=Boolean(chat?.messages?.length||pendingFiles?.length);
  if(chat&&profile&&chat.connectionProfileId===profile.id&&!hasContent&&chat.connectionBindingStatus!=='choice-required')chat.connectionRecipientRevision=Number(profile.recipientRevision)||0;
  const recipientChanged=Boolean(hasContent&&profile&&(Number(chat.connectionRecipientRevision)||0)!==(Number(profile.recipientRevision)||0));
  const unresolved=Boolean(chat&&(!chat.connectionProfileId||chat.connectionBindingStatus==='choice-required'||recipientChanged));
  if(strict&&(!profile||unresolved))throw new Error('Выберите подключение для этого чата. История и источники ещё не отправлены.');
  let baseUrl='';let connectionError='';
  if(profile&&!unresolved){try{baseUrl=normalizeConnectionBaseUrl(profile.baseUrl)}catch(error){connectionError=error.message;if(strict)throw error}}
  return Object.freeze({chatId:chat?.id||chatId||null,profileId:unresolved?'':id,baseUrl,authMode:profile?.authMode==='none'?'none':'bearer',apiKey:baseUrl?connectionKeyForProfile(profile):'',modelId:String(modelId??chat?.settings?.modelId??profile?.modelId??'').trim(),operationMode:operation,revision:Number(profile?.revision)||0,authRevision:baseUrl?connectionAuthRevision(profile):'',connectionError:recipientChanged?'Адрес или учётные данные подключения изменены. Нажмите «Выбрать подключение» вверху чата и подтвердите профиль.':unresolved?'Выберите подключение для этого чата.':connectionError});
}
/** Capture before preparing sources or awaiting any work. @param {object|null} chat @param {object} overrides */
function readRequestSettings(chat=getCurrentChat(),overrides={}){
  const current=chat?.id===state.currentChatId;
  const response=current&&typeof readSettingsFormSnapshot==='function'?readSettingsFormSnapshot():{...DEFAULT_SETTINGS,...(chat?.settings||{})};
  const operation=overrides.operationMode||response.operationMode||'chat';
  const connection=resolveRequestConnection({chatId:chat?.id,operation,modelId:overrides.modelId});
  return Object.freeze({...response,...overrides,...connection});
}
/** @param {object} chat @returns {object} */
function markImportedConnectionBinding(chat){return{...chat,connectionProfileId:null,connectionBindingStatus:'choice-required',connectionBindingVersion:1,connectionRevision:0}}
/** Preserve all legacy content; ambiguous matches require explicit choice. @param {Array<object>} chats @param {Array<ConnectionProfile>} profiles @returns {boolean} */
function migrateConnectionBindings(chats,profiles){
  let changed=false;
  for(const chat of chats){
    if(chat.connectionBindingVersion===1)continue;
    const oldId=String(chat.connectionProfileId||'');
    let matches=[];
    try{
      const endpoint=normalizeConnectionBaseUrl(chat.settings?.baseUrl);
      matches=profiles.filter(profile=>{try{return normalizeConnectionBaseUrl(profile.baseUrl)===endpoint&&(!chat.settings?.authMode||chat.settings.authMode===(profile.authMode||'bearer'))}catch{return false}});
      if(oldId)matches=matches.filter(profile=>profile.id===oldId);
      const mixed=Boolean(chat.settings?.apiKey)||Boolean(chat.settings?.profileId&&matches.length===1&&chat.settings.profileId!==matches[0].id)||Boolean(chat.settings?.authMode&&!['none','bearer'].includes(chat.settings.authMode));if(mixed)matches=[];
    }catch{matches=[]}
    chat.connectionProfileId=matches.length===1?matches[0].id:null;
    chat.connectionBindingStatus=matches.length===1?'bound':'choice-required';
    chat.connectionBindingVersion=1;chat.connectionRevision=Number(chat.connectionRevision)||0;changed=true;
    if(chat.settings&&Object.prototype.hasOwnProperty.call(chat.settings,'apiKey')){const{apiKey,...safe}=chat.settings;chat.settings=safe}
    if(chat.draft?.settings&&Object.prototype.hasOwnProperty.call(chat.draft.settings,'apiKey')){const{apiKey,...safe}=chat.draft.settings;chat.draft.settings=safe}
  }
  return changed;
}
/** Render the committed binding when navigating; never read receiver or secret from the editor. */
function syncCurrentChatConnection(){
  const chat=getCurrentChat();if(!chat)return;
  const profile=state.profiles.find(item=>item.id===chat.connectionProfileId)||null;
  state.currentProfileId=profile?.id||'';
  if(dom.profileSelect)dom.profileSelect.value=state.currentProfileId;
  if(dom.baseUrl)dom.baseUrl.value=profile?.baseUrl||'';
  if(dom.authModeSelect)dom.authModeSelect.value=profile?.authMode==='none'?'none':'bearer';
  const isAuthNone=dom.authModeSelect?.value==='none';
  if(dom.apiKey){
    try{dom.apiKey.value=isAuthNone?'':connectionKeyForProfile(profile)}catch{dom.apiKey.value=''}
    const field=dom.apiKey.closest('.field');
    if(field)field.hidden=isAuthNone;
  }
  if(dom.profileSaveKeyToggle)dom.profileSaveKeyToggle.checked=Boolean(profile?.saveKey);
  if(dom.modelInput)dom.modelInput.value=String(chat.settings?.modelId||'');
  if(typeof renderProfileOptions==='function')renderProfileOptions();
}
