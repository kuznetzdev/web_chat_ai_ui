'use strict';
function openDb({timeoutMs=15000}={}){return new Promise((resolve,reject)=>{const idb=window.indexedDB;if(!idb)return reject(new Error('IndexedDB is not supported'));let settled=false;let timer=null;let blocked=false;const finish=(error,db=null)=>{if(settled){if(db&&typeof db.close==='function'){try{db.close()}catch{}}return}settled=true;if(timer)clearTimeout(timer);if(error)reject(error);else resolve(db)};let r;try{r=idb.open(DB_NAME,DB_VERSION)}catch(error){finish(error);return}timer=setTimeout(()=>{const reason=blocked?'IndexedDB upgrade is blocked by another open tab. Close other tabs with this app or continue in memory-only mode.':`IndexedDB open timed out after ${timeoutMs}ms. Close other tabs with this app or continue in memory-only mode.`;finish(new Error(reason))},timeoutMs);r.onupgradeneeded=()=>{const db=r.result;const tx=r.transaction;if(!db.objectStoreNames.contains(CHAT_STORE))db.createObjectStore(CHAT_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(META_STORE))db.createObjectStore(META_STORE,{keyPath:'key'});if(!db.objectStoreNames.contains(AGENT_STORE))db.createObjectStore(AGENT_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(AGENTFILE_STORE)){const af=db.createObjectStore(AGENTFILE_STORE,{keyPath:'id'});if(af&&typeof af.createIndex==='function')af.createIndex('agentId','agentId',{unique:false})}if(!db.objectStoreNames.contains(AGENTCHUNK_STORE))db.createObjectStore(AGENTCHUNK_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(SEMANTICCHUNK_STORE)){const s=db.createObjectStore(SEMANTICCHUNK_STORE,{keyPath:'id'});if(s&&typeof s.createIndex==='function'){s.createIndex('sourceKey','sourceKey',{unique:false});s.createIndex('fingerprint','fingerprint',{unique:false});s.createIndex('embeddingModel','embeddingModel',{unique:false});s.createIndex('updatedAt','updatedAt',{unique:false})}}if(!db.objectStoreNames.contains(FILE_STORE))db.createObjectStore(FILE_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(DOC_STORE)){const d=db.createObjectStore(DOC_STORE,{keyPath:'id'});if(d&&typeof d.createIndex==='function'){d.createIndex('chatId','chatId',{unique:false});d.createIndex('projectId','projectId',{unique:false});d.createIndex('contentHash','contentHash',{unique:false});d.createIndex('updatedAt','updatedAt',{unique:false})}}if(!db.objectStoreNames.contains(DOCSECTION_STORE)){const ds=db.createObjectStore(DOCSECTION_STORE,{keyPath:'id'});if(ds&&typeof ds.createIndex==='function'){ds.createIndex('docId','docId',{unique:false});ds.createIndex('versionHash','versionHash',{unique:false});ds.createIndex('docId_versionHash',['docId','versionHash'],{unique:false})}}if(!db.objectStoreNames.contains(DOCINDEX_STORE)){const di=db.createObjectStore(DOCINDEX_STORE,{keyPath:'id'});if(di&&typeof di.createIndex==='function'){di.createIndex('docId','docId',{unique:false});di.createIndex('versionHash','versionHash',{unique:false});di.createIndex('docId_versionHash',['docId','versionHash'],{unique:false})}}if(!db.objectStoreNames.contains(DOCLINK_STORE)){const dl=db.createObjectStore(DOCLINK_STORE,{keyPath:'id'});if(dl&&typeof dl.createIndex==='function'){dl.createIndex('docId','docId',{unique:false});dl.createIndex('toDocId','toDocId',{unique:false});dl.createIndex('docId_versionHash',['docId','versionHash'],{unique:false})}}try{const agentFiles=tx&&typeof tx.objectStore==='function'?tx.objectStore(AGENTFILE_STORE):null;if(agentFiles&&typeof agentFiles.createIndex==='function'&&agentFiles.indexNames&&!agentFiles.indexNames.contains('agentId'))agentFiles.createIndex('agentId','agentId',{unique:false})}catch(error){console.warn('agentfiles agentId index upgrade skipped',error)}};r.onblocked=()=>{blocked=true};r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>{if(state?.storage?.db===db)state.storage.db=null;try{db.close()}catch{}};finish(null,db)};r.onerror=()=>finish(r.error||new Error('IndexedDB open failed'))})}
function isRecoverableDbError(error){const message=String(error?.message||error||'');return error?.name==='InvalidStateError'||/database connection is closing|connection is closing|database is closed/i.test(message)}
function invalidateStorageDb(db){if(state?.storage?.db===db)state.storage.db=null}
async function reconnectStorageDb(){if(!state?.storage?.enabled)throw new Error('IndexedDB storage is disabled');if(state.storage.reconnectPromise)return state.storage.reconnectPromise;state.storage.reconnectPromise=(async()=>{const previous=state.storage.db;invalidateStorageDb(previous);try{if(previous&&typeof previous.close==='function')previous.close()}catch{}const db=await openDb();state.storage.db=db;return db})().finally(()=>{state.storage.reconnectPromise=null});return state.storage.reconnectPromise}
function idbStore(s,m='readonly',db=state.storage.db){if(!db||typeof db.transaction!=='function')throw new Error('IndexedDB connection is unavailable');return db.transaction(s,m).objectStore(s)}
async function idbRequest(s,m,run){
  let retried=false;
  for(;;){
    const db=state?.storage?.db;
    if(!db){
      if(retried)throw new Error('IndexedDB connection is unavailable');
      retried=true;
      await reconnectStorageDb();
      continue;
    }
    try{
      return await new Promise((resolve,reject)=>{
        let transaction,request;
        try{
          transaction=db.transaction(s,m);
          request=run(transaction.objectStore(s));
        }catch(error){reject(error);return}
        const awaitCommit=m==='readwrite'&&'oncomplete' in transaction;
        let value;
        let requestSucceeded=false;
        request.onsuccess=()=>{
          requestSucceeded=true;
          value=request.result;
          if(!awaitCommit)resolve(value);
        };
        request.onerror=()=>reject(request.error||new Error('IndexedDB request failed'));
        if(awaitCommit){
          transaction.oncomplete=()=>requestSucceeded?resolve(value):reject(new Error('IndexedDB completed without a successful request'));
          transaction.onabort=()=>reject(transaction.error||request.error||new Error('IndexedDB transaction aborted'));
          transaction.onerror=()=>{if(transaction.error)reject(transaction.error)};
        }
      });
    }catch(error){
      const invalidated=state?.storage?.db!==db;
      if(retried||(!invalidated&&!isRecoverableDbError(error)))throw error;
      retried=true;
      invalidateStorageDb(db);
      await reconnectStorageDb();
    }
  }
}
async function idbTransaction(stores,m,run){let retried=false;for(;;){const db=state?.storage?.db;if(!db){if(retried)throw new Error('IndexedDB connection is unavailable');retried=true;await reconnectStorageDb();continue}try{const transaction=db.transaction(stores,m);return await run(transaction)}catch(error){const invalidated=state?.storage?.db!==db;if(retried||(!invalidated&&!isRecoverableDbError(error)))throw error;retried=true;invalidateStorageDb(db);await reconnectStorageDb()}}}
function idbPut(s,v){return idbRequest(s,'readwrite',store=>store.put(v))}
function idbDelete(s,k){return idbRequest(s,'readwrite',store=>store.delete(k))}
function idbGet(s,k){return idbRequest(s,'readonly',store=>store.get(k))}
async function idbAll(s){return(await idbRequest(s,'readonly',store=>store.getAll()))||[]}
function idbAgentFilesByAgentId(filesStore,agentId){return new Promise((resolve,reject)=>{try{if(filesStore.indexNames&&filesStore.indexNames.contains('agentId')){const req=filesStore.index('agentId').getAll(agentId);req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);return}const req=filesStore.getAll();req.onsuccess=()=>resolve((req.result||[]).filter(file=>file&&file.agentId===agentId));req.onerror=()=>reject(req.error)}catch(error){reject(error)}})}
function sanitizeSettingsForStorage(s){const{apiKey,maxTokensRaw,chatId,connectionError,numericErrors,...rest}=s||{};return{...rest,apiKeyConfigured:Boolean(apiKey||s?.apiKeyConfigured)}}
function sanitizeProfilesForStorage(profiles){return profiles.map(p=>({...p,apiKey:p.saveKey?String(p.apiKey||''):'',saveKey:Boolean(p.saveKey)}))}
function sanitizeLocalUserForStorage(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;const ts=nowIso();const id=String(raw.id||uid('local_user')).trim().slice(0,96)||uid('local_user');const name=String(raw.name||'Локальный пользователь').replace(/\s+/g,' ').trim().slice(0,64)||'Локальный пользователь';const visitCount=Math.max(1,Math.floor(Number(raw.visitCount)||1));return{id,name,createdAt:String(raw.createdAt||ts),lastSeenAt:String(raw.lastSeenAt||ts),visitCount,onboarded:Boolean(raw.onboarded)}}
function copySafeModelCatalog(raw){const source=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};const hasAuthFingerprint=Object.prototype.hasOwnProperty.call(source,'authFingerprint');const authFingerprint=hasAuthFingerprint?(source.authFingerprint===null?null:String(source.authFingerprint||'')):null;return{providerKey:String(source.providerKey||''),authFingerprint,fetchedAt:String(source.fetchedAt||''),expiresAt:String(source.expiresAt||''),models:Array.isArray(source.models)?source.models.map(x=>String(x||'').trim()).filter(Boolean):[],detailsById:source.detailsById&&typeof source.detailsById==='object'&&!Array.isArray(source.detailsById)?source.detailsById:{}}}
function sanitizeModelCatalogForStorage(catalog){const raw=catalog&&typeof catalog==='object'&&!Array.isArray(catalog)?catalog:null;if(!raw)return null;if(isWorkspaceSafeForStorage(raw))return copySafeModelCatalog(raw);const normalized=typeof normalizeModelCatalog==='function'?normalizeModelCatalog(raw):copySafeModelCatalog(raw);return markWorkspaceSafeForStorage(redactWorkspaceSecrets(copySafeModelCatalog(normalized)))}
function stripModelCheckCacheRuntimeFields(value){const{authFingerprint,_authFingerprint,...clean}=value;return clean}
function sanitizeModelCheckCacheEntryForRuntime(key,value){if(!key||!value||typeof value!=='object'||Array.isArray(value))return null;if(containsWorkspaceSecretText(key))return null;return markWorkspaceSafeForStorage(redactWorkspaceSecrets(value))}
function sanitizeModelCheckCacheEntryForStorage(key,value){const runtimeValue=isWorkspaceSafeForStorage(value)?value:sanitizeModelCheckCacheEntryForRuntime(key,value);return runtimeValue?stripModelCheckCacheRuntimeFields(runtimeValue):null}
function sanitizeModelCheckCacheForStorage(cache){if(!cache||typeof cache!=='object'||Array.isArray(cache))return{};const out={};for(const[key,value]of Object.entries(cache)){const runtimeValue=isWorkspaceSafeForStorage(value)?value:sanitizeModelCheckCacheEntryForRuntime(key,value);if(!runtimeValue)continue;out[key]=stripModelCheckCacheRuntimeFields(runtimeValue);if(value&&typeof value==='object'&&!isWorkspaceSafeForStorage(value))cache[key]=runtimeValue}return out}
function currentAppMetaRecord(){const modelCatalog=sanitizeModelCatalogForStorage(state.modelCatalog);if(modelCatalog&&state.modelCatalog!==modelCatalog&&!isWorkspaceSafeForStorage(state.modelCatalog))state.modelCatalog=modelCatalog;return{key:'app',currentChatId:state.currentChatId,settings:sanitizeSettingsForStorage(readSettingsSnapshot()),settingsViewMode:getSettingsViewMode(),theme:state.theme,themePreference:['system','light','dark'].includes(state.themePreference)?state.themePreference:state.theme,projects:state.projects,profiles:sanitizeProfilesForStorage(state.profiles),localUser:sanitizeLocalUserForStorage(state.localUser),activeProjectId:state.activeProjectId,projectFilterId:state.projectFilterId,activeTagFilter:state.activeTagFilter||'',favoriteOnly:state.favoriteOnly,favoriteHintsHidden:Boolean(state.favoriteHintsHidden),currentProfileId:state.currentProfileId,activeAgentId:state.activeAgentId||'',personas:Array.isArray(state.personas)?state.personas:[],activePersonaId:state.activePersonaId||null,globalSystemPrompt:String(state.globalSystemPrompt||DEFAULT_GLOBAL_SYSTEM_PROMPT),globalSystemPromptEnabled:state.globalSystemPromptEnabled!==false,promptProfiles:state.promptProfiles||[],projectMemories:state.projectMemories||{},compactionSettings:state.compactionSettings||DEFAULT_COMPACTION_SETTINGS,modelCatalog,modelCheckCache:sanitizeModelCheckCacheForStorage(state.modelCheckCache),updatedAt:nowIso()}}
async function persistMeta(){if(!state.storage.enabled)return;await idbPut(META_STORE,currentAppMetaRecord())}
async function persistProfileAndCurrentChatAtomically(chat=getCurrentChat()){
  if(!state.storage.enabled)return;
  const storedChat=chat?(typeof clone==='function'?clone(chat):structuredClone(chat)):null;
  const meta=currentAppMetaRecord();
  await idbTransaction([META_STORE,CHAT_STORE],'readwrite',transaction=>new Promise((resolve,reject)=>{
    let requestError=null;
    transaction.oncomplete=()=>resolve();
    transaction.onabort=()=>reject(transaction.error||requestError||new Error('Profile and chat transaction aborted'));
    transaction.onerror=()=>{requestError=transaction.error||requestError};
    const metaRequest=transaction.objectStore(META_STORE).put(meta);
    metaRequest.onerror=()=>{requestError=metaRequest.error||requestError};
    if(storedChat){
      const chatRequest=transaction.objectStore(CHAT_STORE).put(storedChat);
      chatRequest.onerror=()=>{requestError=chatRequest.error||requestError};
    }
  }))
}
async function persistConnectionMigration(chats){
  if(!state.storage.enabled)return;
  const meta=currentAppMetaRecord();
  await idbTransaction([META_STORE,CHAT_STORE],'readwrite',transaction=>{
    const completion=waitForTransaction(transaction);
    transaction.objectStore(META_STORE).put(meta);
    for(const chat of chats)transaction.objectStore(CHAT_STORE).put(typeof clone==='function'?clone(chat):structuredClone(chat));
    return completion;
  });
}
async function persistChatMovesAtomically(chats,activeProjectId){
  if(!state.storage.enabled)throw new Error('Локальное хранилище недоступно.');
  const stored=chats.map(chat=>typeof clone==='function'?clone(chat):structuredClone(chat));
  const meta={...currentAppMetaRecord(),activeProjectId};
  await idbTransaction([META_STORE,CHAT_STORE],'readwrite',transaction=>{
    const committed=waitForTransaction(transaction);
    const store=transaction.objectStore(CHAT_STORE);
    for(const chat of stored)store.put(chat);
    transaction.objectStore(META_STORE).put(meta);
    return committed;
  });
}
async function persistChatProjectMoveAtomically(chat,activeProjectId){
  return persistChatMovesAtomically([chat],activeProjectId);
}
async function persistChatCreationAtomically(chat,{switchTo=true,previousChat=null}={}){
  if(!state.storage.enabled)throw new Error('Локальное хранилище недоступно.');
  const savedChat=typeof clone==='function'?clone(chat):structuredClone(chat);
  const savedPrevious=previousChat&&previousChat.id!==chat.id?(typeof clone==='function'?clone(previousChat):structuredClone(previousChat)):null;
  if(!switchTo){
    await idbPut(CHAT_STORE,savedChat);
    return;
  }
  const meta={
    ...currentAppMetaRecord(),
    currentChatId:chat.id,
    activeProjectId:chat.projectId,
    currentProfileId:chat.connectionProfileId||'',
    activeAgentId:chat.agentId||'',
    settings:sanitizeSettingsForStorage(chat.settings)
  };
  await idbTransaction([META_STORE,CHAT_STORE],'readwrite',transaction=>{
    const committed=waitForTransaction(transaction);
    const store=transaction.objectStore(CHAT_STORE);
    if(savedPrevious)store.put(savedPrevious);
    store.put(savedChat);
    transaction.objectStore(META_STORE).put(meta);
    return committed;
  });
}
async function persistChatDeletionAtomically(chatIds,{currentChatId,fallbackChat=null,currentChat=null}={}){
  if(!state.storage.enabled)throw new Error('Локальное хранилище недоступно.');
  const meta={...currentAppMetaRecord(),currentChatId:currentChatId||state.currentChatId,activeProjectId:currentChat?.projectId||'inbox',activeAgentId:currentChat?.agentId||'',currentProfileId:currentChat?.connectionProfileId||''};
  if(currentChat?.settings)meta.settings=sanitizeSettingsForStorage(currentChat.settings);
  await idbTransaction([META_STORE,CHAT_STORE,...documentStoreNames()],'readwrite',transaction=>{
    const completion=waitForTransaction(transaction);
    const store=transaction.objectStore(CHAT_STORE);
    for(const id of chatIds){store.delete(id);enqueueScopedDocumentDeletion(transaction,'chatId',id)}
    if(fallbackChat)store.put(typeof clone==='function'?clone(fallbackChat):structuredClone(fallbackChat));
    transaction.objectStore(META_STORE).put(meta);
    return completion;
  });
}
async function persistProjectDeletion(meta,chats,files,projectId){
  if(!state.storage.enabled)throw new Error('Локальное сохранение недоступно; проект оставлен без изменений.');
  await idbTransaction([META_STORE,CHAT_STORE,FILE_STORE,...documentStoreNames()],'readwrite',transaction=>{
    const completion=waitForTransaction(transaction);
    transaction.objectStore(META_STORE).put(typeof clone==='function'?clone(meta):structuredClone(meta));
    for(const chat of chats){
      const id=chat?.id;
      if(id){transaction.objectStore(CHAT_STORE).delete(id);enqueueScopedDocumentDeletion(transaction,'chatId',id)}
    }
    for(const file of files){
      const id=file?.id;
      if(id)transaction.objectStore(FILE_STORE).delete(id);
    }
    if(projectId)enqueueScopedDocumentDeletion(transaction,'projectId',projectId);
    return completion;
  });
}
const pendingCompactSaves=new WeakMap();
async function persistChat(chat,{sourceChat=null,sourceRevision=null,onCommitted=null}={}){
  if(!chat)return;
  if(typeof getChat==='function'&&!getChat(chat.id)){
    if(sourceChat)throw new Error('Чат удалён до сохранения сжатого контекста.');
    return;
  }if(!state.storage.enabled){if(onCommitted)onCommitted();return;}
  if(!sourceChat){
    const pending=pendingCompactSaves.get(chat);
    if(pending){try{await pending;}catch{/* The compact caller reports its failure; this save still owns the current chat changes. */}if(getChat(chat.id)!==chat)return;}
    if(typeof getChatSearchText==='function')getChatSearchText(chat);
    await idbPut(CHAT_STORE,typeof clone==='function'?clone(chat):structuredClone(chat));return;
  }
  if(typeof getChatSearchText==='function')getChatSearchText(chat);
  const stored=typeof clone==='function'?clone(chat):structuredClone(chat);
  const saving=idbTransaction([CHAT_STORE],'readwrite',transaction=>new Promise((resolve,reject)=>{
    if(getChat(chat.id)!==sourceChat||(sourceRevision!==null&&JSON.stringify([sourceChat.messages,sourceChat.compact])!==sourceRevision)){transaction.abort();reject(new Error('Чат удалён или изменён во время сжатия.'));return;}
    transaction.oncomplete=()=>{try{if(onCommitted)onCommitted();resolve();}catch(error){reject(error);}};
    transaction.onabort=transaction.onerror=()=>reject(transaction.error||new Error('Не удалось сохранить сжатый контекст.'));
    transaction.objectStore(CHAT_STORE).put(stored);
  }));
  // A queued draft save must snapshot the committed compact, not its previous value.
  pendingCompactSaves.set(sourceChat,saving);
  try{await saving;}finally{pendingCompactSaves.delete(sourceChat);}
}
function reportPersistFailure(error){const message=String(error?.message||error||'IndexedDB persist failed');const duplicate=state?.storage?.lastReportedPersistFailure===message;if(state?.storage){state.storage.lastError=message;state.storage.lastErrorAt=typeof nowIso==='function'?nowIso():new Date().toISOString();state.storage.lastReportedPersistFailure=message}if(typeof updateStorageBadge==='function'){try{updateStorageBadge()}catch{}}if(!duplicate&&typeof toast==='function'){try{toast(`Не удалось сохранить данные: ${message}`.slice(0,220),'warn',7000)}catch{}}if(!duplicate)console.warn('persist failed',error)}
function clearPersistFailure(){if(!state?.storage)return;if(!state.storage.lastError)return;state.storage.lastError='';state.storage.lastErrorAt='';state.storage.lastReportedPersistFailure='';if(typeof updateStorageBadge==='function'){try{updateStorageBadge()}catch{}}}
function isDirtyChatIdSet(value){return Boolean(value&&typeof value.add==='function'&&typeof value.clear==='function'&&typeof value[Symbol.iterator]==='function'&&typeof value.has==='function')}
function ensureDirtyChatIdSet(){if(isDirtyChatIdSet(state.storage.dirtyChatIds))return state.storage.dirtyChatIds;state.storage.dirtyChatIds=new Set();return state.storage.dirtyChatIds}
function schedulePersist(chatId=state.currentChatId){if(chatId)ensureDirtyChatIdSet().add(chatId);clearTimeout(state.saveTimer);state.saveTimer=setTimeout(()=>persistCurrentNow().catch(error=>reportPersistFailure(error)),260)}
async function persistCurrentNow(){for(;;){const previousDirty=ensureDirtyChatIdSet();const dirtyChatIds=[...previousDirty];if(!dirtyChatIds.length){const c=getCurrentChat();if(c)await persistChat(c);await persistMeta();clearPersistFailure();requestAutoWorkspaceSnapshot();return}state.storage.dirtyChatIds=new Set();const failed=[];let failure=null;for(const chatId of dirtyChatIds){const chat=getChat(chatId);if(!chat)continue;try{await persistChat(chat)}catch(error){failed.push(chatId);failure=error;ensureDirtyChatIdSet().add(chatId)}}if(failed.length){const error=new Error(`Failed to persist ${failed.length} chat(s): ${String(failure?.message||failure||'IndexedDB persist failed')}`);reportPersistFailure(error);throw error}await persistMeta();if(!isDirtyChatIdSet(state.storage.dirtyChatIds)||state.storage.dirtyChatIds.size===0){clearPersistFailure();requestAutoWorkspaceSnapshot();return}}}
function requestAutoWorkspaceSnapshot(){if(!state.storage.enabled||state.storage.loading||state.storage.failedReason||state.storage.lastError)return;if(typeof scheduleAutoWorkspaceSnapshot!=='function')return;try{scheduleAutoWorkspaceSnapshot()}catch(error){console.warn('Auto workspace snapshot scheduling failed',error)}}
async function idbPutAgent(v){return idbPut(AGENT_STORE,v)}
async function idbPutAgentWithFiles(agent){return idbTransaction([AGENT_STORE,AGENTFILE_STORE],'readwrite',transaction=>new Promise((resolve,reject)=>{const agents=transaction.objectStore(AGENT_STORE);const files=transaction.objectStore(AGENTFILE_STORE);const desired=Array.isArray(agent?.files)?agent.files:[];const desiredIds=new Set(desired.map(file=>file.id));let requestError=null;transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(transaction.error||requestError||new Error('Agent file transaction aborted'));transaction.onerror=()=>{requestError=transaction.error||requestError};agents.put(agent);const useIndex=Boolean(files.indexNames&&typeof files.indexNames.contains==='function'&&files.indexNames.contains('agentId'));const listRequest=useIndex?files.index('agentId').getAll(agent.id):files.getAll();listRequest.onerror=()=>{requestError=listRequest.error};listRequest.onsuccess=()=>{const storedFiles=useIndex?(listRequest.result||[]):(listRequest.result||[]).filter(file=>file&&file.agentId===agent.id);for(const stored of storedFiles){if(!desiredIds.has(stored.id))files.delete(stored.id)}for(const file of desired)files.put({...file,agentId:agent.id})}}))}
async function idbDeleteAgent(k,{chats=[],meta=null}={}){return idbTransaction([AGENT_STORE,AGENTFILE_STORE,AGENTCHUNK_STORE,CHAT_STORE,META_STORE],'readwrite',transaction=>{transaction.objectStore(AGENT_STORE).delete(k);for(const chat of chats)transaction.objectStore(CHAT_STORE).put(typeof clone==='function'?clone(chat):structuredClone(chat));if(meta)transaction.objectStore(META_STORE).put(typeof clone==='function'?clone(meta):structuredClone(meta));for(const storeName of[AGENTFILE_STORE,AGENTCHUNK_STORE]){const store=transaction.objectStore(storeName);const request=store.getAll();request.onsuccess=()=>{for(const record of request.result||[]){const scope=String(record?.scopeKey||record?.namespace||'');if(record?.agentId===k||scope===`agent:${k}`||scope.startsWith(`agent:${k}:`))store.delete(record.id)}}}return waitForTransaction(transaction)})}
async function idbGetAgent(k){return idbGet(AGENT_STORE,k)}
async function idbAllAgents(){return idbAll(AGENT_STORE)}
async function idbPutAgentFile(v){return idbPut(AGENTFILE_STORE,v)}
async function idbDeleteAgentFile(k){return idbDelete(AGENTFILE_STORE,k)}
async function idbGetAgentFile(k){return idbGet(AGENTFILE_STORE,k)}
async function idbAllAgentFiles(){return idbAll(AGENTFILE_STORE)}
async function idbPutAgentChunk(v){return idbPut(AGENTCHUNK_STORE,v)}
async function idbDeleteAgentChunk(k){return idbDelete(AGENTCHUNK_STORE,k)}
async function idbGetAgentChunk(k){return idbGet(AGENTCHUNK_STORE,k)}
async function idbAllAgentChunks(){return idbAll(AGENTCHUNK_STORE)}
async function idbPutSemanticChunk(v){return idbPut(SEMANTICCHUNK_STORE,v)}
async function idbDeleteSemanticChunk(k){return idbDelete(SEMANTICCHUNK_STORE,k)}
async function idbGetSemanticChunk(k){return idbGet(SEMANTICCHUNK_STORE,k)}
async function idbAllSemanticChunks(){return idbAll(SEMANTICCHUNK_STORE)}
async function idbPutFile(v){return idbPut(FILE_STORE,v)}
async function idbPutFiles(files){
  return idbTransaction([FILE_STORE],'readwrite',transaction=>new Promise((resolve,reject)=>{
    let requestError=null;
    transaction.oncomplete=()=>resolve();
    transaction.onabort=()=>reject(transaction.error||requestError||new Error('File transaction aborted'));
    transaction.onerror=()=>{requestError=transaction.error||requestError};
    try{
      const store=transaction.objectStore(FILE_STORE);
      for(const file of files){const request=store.put(file);request.onerror=()=>{requestError=request.error||requestError}}
    }catch(error){requestError=error;transaction.abort()}
  }));
}
async function idbDeleteFile(k){return idbDelete(FILE_STORE,k)}
async function idbGetFile(k){return idbGet(FILE_STORE,k)}
async function idbAllFiles(){return idbAll(FILE_STORE)}
function idbPutDoc(v){return idbPut(DOC_STORE,v)}
function idbGetDoc(k){return idbGet(DOC_STORE,k)}
function idbAllDocs(){return idbAll(DOC_STORE)}
function idbDeleteDoc(k){return idbDelete(DOC_STORE,k)}
function idbDocsByChatId(chatId){return idbRequest(DOC_STORE,'readonly',store=>store.index('chatId').getAll(String(chatId||'')))}
function idbRowsByDocId(storeName,docId){return idbRequest(storeName,'readonly',store=>store.index('docId').getAll(String(docId||'')))}
// Секции, BM25-записи и ссылки заменяются целиком для документа: частично устаревший
// индекс не должен пережить повторную индексацию изменённого файла.
function idbReplaceDocRowsAtomically(docId, replacements, doc = null, { requireChat = false, signal } = {}) {
  signal?.throwIfAborted();
  const stores = replacements.map(([storeName]) => storeName);
  if (doc) stores.push(DOC_STORE);
  if (requireChat) stores.push(CHAT_STORE);
  return idbTransaction(stores, 'readwrite', transaction => new Promise((resolve, reject) => {
    let failure = null;
    const cancel = () => {
      try {
        transaction.abort();
        failure = signal.reason;
      } catch (error) {
        // Once IndexedDB has started committing, the transaction's result decides the outcome.
        if (error.name !== 'InvalidStateError') failure = error;
      }
    };
    const cleanup = () => signal?.removeEventListener('abort', cancel);
    transaction.oncomplete = () => { cleanup(); resolve(); };
    transaction.onabort = () => { cleanup(); reject(failure || transaction.error || new Error('Document store transaction aborted')); };
    transaction.onerror = event => { failure ||= event.target.error; };
    const abort = error => {
      failure = error;
      transaction.abort();
    };
    function write() {
      if (doc) transaction.objectStore(DOC_STORE).put(doc);
      for (const [storeName, rows] of replacements) {
        const store = transaction.objectStore(storeName);
        const existing = store.index('docId').getAll(docId);
        existing.onsuccess = () => {
          try {
            for (const row of existing.result) store.delete(row.id);
            for (const row of rows) store.put({ ...row, docId });
          } catch (error) {
            abort(error);
          }
        };
      }
    }
    if (signal?.aborted) { cancel(); return; }
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (requireChat) {
        const chat = transaction.objectStore(CHAT_STORE).get(doc.chatId);
        chat.onsuccess = () => {
          try {
            if (!chat.result) throw new Error('Чат для добавления документа был удален.');
            write();
          } catch (error) {
            abort(error);
          }
        };
      } else write();
    } catch (error) {
      abort(error);
    }
  }));
}
function idbReplaceDocRows(storeName, docId, rows) {
  return idbReplaceDocRowsAtomically(String(docId || ''), [[storeName, Array.isArray(rows) ? rows : []]]);
}
function idbPutDocumentVersion(doc, { sections, index, links, requireChat, signal }) {
  return idbReplaceDocRowsAtomically(doc.id, [
    [DOCSECTION_STORE, sections],
    [DOCINDEX_STORE, [index]],
    [DOCLINK_STORE, links],
  ], doc, { requireChat, signal });
}
function idbPutDocSections(docId,rows){return idbReplaceDocRows(DOCSECTION_STORE,docId,rows)}
function idbPutDocIndex(docId,rows){return idbReplaceDocRows(DOCINDEX_STORE,docId,rows)}
function idbPutDocLinks(docId,rows){return idbReplaceDocRows(DOCLINK_STORE,docId,rows)}
function idbDocSections(docId){return idbRowsByDocId(DOCSECTION_STORE,docId)}
function idbDocIndex(docId){return idbRowsByDocId(DOCINDEX_STORE,docId)}
function idbDocLinks(docId){return idbRowsByDocId(DOCLINK_STORE,docId)}
async function idbReadChatDocuments({ chatId, projectId }, includeSections) {
  if (!state.storage.enabled) throw new Error('Локальное хранилище документов недоступно.');
  const stores = includeSections ? [DOC_STORE, DOCSECTION_STORE, DOCINDEX_STORE] : [DOC_STORE];
  return idbTransaction(stores, 'readonly', transaction => new Promise((resolve, reject) => {
    const documents = transaction.objectStore(DOC_STORE);
    const chatRequest = documents.index('chatId').getAll(chatId);
    const projectRequest = projectId ? documents.index('projectId').getAll(projectId) : null;
    const records = [];
    let pending = projectRequest ? 2 : 1;
    let failure;
    transaction.oncomplete = () => resolve(records.map(record => includeSections ? {
      document: record.document, sections: record.sections.result, index: record.index.result[0],
    } : record.document));
    transaction.onabort = () => reject(failure || transaction.error || new Error('Не удалось прочитать локальные документы.'));
    function collect() {
      if (--pending !== 0) return;
      try {
        const shared = (projectRequest?.result || []).filter(doc => doc.chatId === '' || doc.chatId == null);
        for (const document of [...chatRequest.result, ...shared]) {
          const record = { document };
          if (includeSections) {
            const key = [document.id, document.versionHash];
            record.sections = transaction.objectStore(DOCSECTION_STORE).index('docId_versionHash').getAll(key);
            record.index = transaction.objectStore(DOCINDEX_STORE).index('docId_versionHash').getAll(key, 1);
          }
          records.push(record);
        }
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    }
    chatRequest.onsuccess = collect;
    if (projectRequest) projectRequest.onsuccess = collect;
  }));
}
function idbAllDocSections(){return idbAll(DOCSECTION_STORE)}
function idbAllDocIndex(){return idbAll(DOCINDEX_STORE)}
function idbAllDocLinks(){return idbAll(DOCLINK_STORE)}
function documentStoreNames() {
  return [DOC_STORE, DOCSECTION_STORE, DOCINDEX_STORE, DOCLINK_STORE];
}
function enqueueScopedDocumentDeletion(transaction, field, value) {
  const request = transaction.objectStore(DOC_STORE).index(field).getAll(value);
  request.onsuccess = () => {
    for (const doc of request.result) {
      if (field === 'chatId' || doc.chatId === '' || doc.chatId == null) enqueueDocumentDeletion(transaction, doc.id);
    }
  };
}
function enqueueDocumentDeletion(transaction, id) {
  transaction.objectStore(DOC_STORE).delete(id);
  for (const storeName of documentStoreNames().slice(1)) {
    const store = transaction.objectStore(storeName);
    const request = store.index('docId').getAllKeys(id);
    request.onsuccess = () => { for (const key of request.result) store.delete(key); };
  }
}
function idbDeleteDocumentCascade(docId, { chatId } = {}) {
  return idbTransaction(documentStoreNames(), 'readwrite', transaction => {
    if (chatId) {
      const request = transaction.objectStore(DOC_STORE).get(docId);
      request.onsuccess = () => {
        if (request.result?.chatId === chatId) enqueueDocumentDeletion(transaction, docId);
      };
    } else enqueueDocumentDeletion(transaction, docId);
    return waitForTransaction(transaction);
  });
}

const WORKSPACE_SCHEMA_VERSION=5;
const DB_SCHEMA_VERSION=DB_VERSION;
const WORKSPACE_SAFE_FOR_STORAGE_MARKER='__workspaceSafeForStorage';
const WORKSPACE_SECRET_FIELD_NAMES=new Set(['apiKey','api_key','authorization','bearerToken','token','password','secret']);
const WORKSPACE_LOCAL_ONLY_FIELD_NAMES=new Set(['semanticChunks','semanticchunks','docs','docSections','docIndex','docLinks']);
const WORKSPACE_SECRET_TEXT_REDACT_PATTERN=/(?:\bsk-proj-[a-z0-9_-]{20,}\b|\bsk-ant-api03-[a-z0-9_-]{20,}\b|\bsk-[a-z0-9_-]{20,}\b|\bgithub_pat_[a-z0-9_]{20,}\b|\bgh[opusr]_[a-z0-9_]{20,}\b|\bnpm_[a-z0-9_-]{20,}\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[a-z0-9_-]{30,}\b|\bhf_[a-z0-9]{20,}\b|\bxox[baprs]-[a-z0-9-]{10,}\b|\b(?:sk|rk)_live_[a-z0-9]{20,}\b|\bxai-[a-z0-9_-]{20,}\b|authorization\s*:\s*bearer\s+[^\s"'<>]+|bearer\s+[a-z0-9._~+/-]{12,}=*|(?:api[_\-\s]*key|apikey|token|password|secret)\s*[:=]\s*["']?[^\s"'<>]+|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)/gi;
function containsWorkspaceSecretText(value){return new RegExp(WORKSPACE_SECRET_TEXT_REDACT_PATTERN.source,'i').test(String(value||''))}
function redactWorkspaceSecretText(value){return String(value||'').replace(WORKSPACE_SECRET_TEXT_REDACT_PATTERN,'[redacted-secret]')}
function safeWorkspaceObjectKey(key,used){let safe=containsWorkspaceSecretText(key)?redactWorkspaceSecretText(key):String(key);if(!safe)safe='[redacted-secret-key]';let next=safe,suffix=2;while(used.has(next)){next=`${safe}_${suffix++}`}used.add(next);return next}
function redactWorkspaceSecrets(value){if(typeof value==='string'){const safe=typeof redactConnectionDiagnosticText==='function'?redactConnectionDiagnosticText(value):value;return containsWorkspaceSecretText(safe)?redactWorkspaceSecretText(safe):safe}if(Array.isArray(value))return value.map(redactWorkspaceSecrets);if(value&&typeof value==='object'){const out={};const usedKeys=new Set();for(const [k,v]of Object.entries(value)){if(WORKSPACE_LOCAL_ONLY_FIELD_NAMES.has(k))continue;if(WORKSPACE_SECRET_FIELD_NAMES.has(k)){if(k==='apiKey'&&v&&typeof v==='object'&&'exported'in v){out[safeWorkspaceObjectKey(k,usedKeys)]=redactWorkspaceSecrets(v)}else if(k==='apiKey'&&v===''){out[safeWorkspaceObjectKey(k,usedKeys)]=''}continue}else out[safeWorkspaceObjectKey(k,usedKeys)]=redactWorkspaceSecrets(v)}return out}return value}
function redactWorkspaceImageDataText(value){return String(value||'').replace(/data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\r\n]+/gi,'[redacted-image-data]')}
function redactWorkspaceImageData(value){if(typeof value==='string')return redactWorkspaceImageDataText(value);if(Array.isArray(value))return value.map(redactWorkspaceImageData);if(value&&typeof value==='object'){const out={};for(const[k,v]of Object.entries(value))out[k]=redactWorkspaceImageData(v);return out}return value}
function redactWorkspacePortableData(value){return redactWorkspaceImageData(redactWorkspaceSecrets(value))}
function markWorkspaceSafeForStorage(value){if(value&&typeof value==='object'){try{Object.defineProperty(value,WORKSPACE_SAFE_FOR_STORAGE_MARKER,{value:true,enumerable:false,configurable:true})}catch{}}return value}
function isWorkspaceSafeForStorage(value){return Boolean(value&&typeof value==='object'&&value[WORKSPACE_SAFE_FOR_STORAGE_MARKER]===true)}
function safeArray(value){return Array.isArray(value)?value:[]}
function semanticVectorCacheExportPolicy(){return{exported:false,reason:'local-only-regenerable-index'}}
// Документы режима чтения живут только в локальном хранилище: текст на 100k+ токенов
// не попадает в автоснапшоты, но включается в явный экспорт по кнопке.
function documentsExportPolicy(reason='local-only-large-document-text'){return{exported:false,reason}}
function workspaceDocumentsExportPayload(options={}){const docs=options&&options.documents;if(!docs||docs.exported!==true)return documentsExportPolicy();return{exported:true,exportedAt:String(docs.exportedAt||nowIso()),docs:safeArray(docs.docs),docSections:safeArray(docs.docSections),docIndex:safeArray(docs.docIndex),docLinks:safeArray(docs.docLinks)}}
function normalizeDocumentsPayload(raw) {
  if (raw?.exported !== true) return documentsExportPolicy();
  function rows(collection) {
    const entries = raw[collection];
    if (!Array.isArray(entries) || entries.some(row => !row || typeof row.id !== 'string' || !row.id.trim()) ||
        new Set(entries.map(row => row.id)).size !== entries.length) {
      throw new TypeError(`Недопустимая коллекция документов в резервной копии: ${collection}.`);
    }
    return entries;
  }
  return {
    exported: true, exportedAt: String(raw.exportedAt || ''),
    docs: rows('docs'), docSections: rows('docSections'), docIndex: rows('docIndex'), docLinks: rows('docLinks'),
  };
}
function rebuildWorkspaceDocumentIndex(documents) {
  const docs = new Map(documents.docs.map(doc => [doc.id, doc]));
  const sectionsByDoc = new Map(documents.docs.map(doc => [doc.id, []]));
  const sectionsById = new Map();
  function assertDocumentVersion(row) {
    const doc = docs.get(row.docId);
    if (!doc || typeof doc.versionHash !== 'string' || !doc.versionHash.trim() || row.versionHash !== doc.versionHash) {
      throw new TypeError('Версии документа и его записей в резервной копии не совпадают.');
    }
  }
  for (const section of documents.docSections) {
    assertDocumentVersion(section);
    sectionsById.set(section.id, section);
    sectionsByDoc.get(section.docId).push(section);
  }
  for (const link of documents.docLinks) {
    assertDocumentVersion(link);
    if (link.sectionId !== '' && sectionsById.get(link.sectionId)?.docId !== link.docId) {
      throw new TypeError('Ссылка в резервной копии указывает на чужую или отсутствующую секцию.');
    }
  }
  return documents.docs.map(doc => {
    const sections = sectionsByDoc.get(doc.id);
    if (sections.length !== doc.sectionCount) {
      throw new TypeError('В резервной копии отсутствуют секции документа.');
    }
    // IndexedDB возвращает строки по строковому ключу, например #s1, #s10, #s2.
    sections.sort((left, right) => left.index - right.index);
    if (sections.some((section, offset) => section.index !== offset + 1)) {
      throw new TypeError('Нарушен порядок секций документа в резервной копии.');
    }
    return window.LocalChatAI.docIndex.buildIndex({ docId: doc.id, versionHash: doc.versionHash, sections });
  });
}
function workspaceActiveAgentId(source){const id=String(source?.activeAgentId||'').trim();return safeArray(source?.agents).some(agent=>String(agent?.id||'')===id)?id:''}
function buildBackupPayload(workspace={},settings={},options={}){const source=workspace&&Object.keys(workspace).length?workspace:{chats:state.chats,projects:state.projects,profiles:state.profiles,promptProfiles:state.promptProfiles,agents:state.agents,personas:state.personas,files:state.fileRegistry,projectMemories:state.projectMemories,compactionSettings:state.compactionSettings,globalSystemPrompt:state.globalSystemPrompt,globalSystemPromptEnabled:state.globalSystemPromptEnabled,activeAgentId:state.activeAgentId,activePersonaId:state.activePersonaId,currentChatId:state.currentChatId,currentProfileId:state.currentProfileId,activeProjectId:state.activeProjectId,theme:state.theme,themePreference:state.themePreference,localUser:state.localUser};const cleanSettings=sanitizeSettingsForStorage(settings&&Object.keys(settings).length?settings:readSettingsSnapshot());const profiles=sanitizeProfilesForStorage(safeArray(source.profiles)).map(p=>({...p,saveKey:false,apiKey:''}));const payload=redactWorkspacePortableData({schemaVersion:WORKSPACE_SCHEMA_VERSION,dbSchemaVersion:DB_SCHEMA_VERSION,version:typeof APP_VERSION==='undefined'?'0.13.2':APP_VERSION,exportedAt:nowIso(),apiKey:{configured:Boolean(settings?.apiKey),exported:false},settings:cleanSettings,chats:[...safeArray(source.chats),...safeArray(state.storage?.recoveryChats)],projects:safeArray(source.projects),profiles,promptProfiles:safeArray(source.promptProfiles),agents:safeArray(source.agents),personas:safeArray(source.personas),activeAgentId:workspaceActiveAgentId(source),activePersonaId:source.activePersonaId||null,currentChatId:source.currentChatId||null,currentProfileId:source.currentProfileId||null,activeProjectId:source.activeProjectId||'inbox',theme:source.theme==='dark'?'dark':'light',themePreference:['system','light','dark'].includes(source.themePreference)?source.themePreference:(source.theme==='dark'?'dark':'light'),localUser:sanitizeLocalUserForStorage(source.localUser),globalSystemPrompt:String(source.globalSystemPrompt||DEFAULT_GLOBAL_SYSTEM_PROMPT),globalSystemPromptEnabled:source.globalSystemPromptEnabled!==false,files:safeArray(source.files),projectMemories:source.projectMemories&&typeof source.projectMemories==='object'?source.projectMemories:{},compactionSettings:source.compactionSettings&&typeof source.compactionSettings==='object'?source.compactionSettings:DEFAULT_COMPACTION_SETTINGS,semanticVectorCache:semanticVectorCacheExportPolicy()});return {...payload,documents:workspaceDocumentsExportPayload(options)}}
// Одна транзакция чтения фиксирует документ и его производные записи одной версии.
async function buildBackupPayloadWithDocuments(workspace = {}, settings = {}) {
  const stores = [DOC_STORE, DOCSECTION_STORE, DOCINDEX_STORE, DOCLINK_STORE];
  let records;
  try {
    records = await idbTransaction(stores, 'readonly', async transaction => {
      const reads = stores.map(storeName => transaction.objectStore(storeName).getAll());
      await waitForTransaction(transaction);
      return reads.map(request => request.result);
    });
  } catch (error) {
    throw new Error(`Не удалось прочитать локальные документы для экспорта: ${error?.message || error}`, { cause: error });
  }
  const [docs, docSections, docIndex, docLinks] = records;
  const documents = { exported: true, exportedAt: nowIso(), docs, docSections, docIndex, docLinks };
  return buildBackupPayload(workspace, settings, { documents });
}
function normalizeImportPayload(raw){const src=raw&&typeof raw==='object'?raw:{};const settings=src.settings&&typeof src.settings==='object'?sanitizeSettingsForStorage({...src.settings,apiKey:''}):sanitizeSettingsForStorage({});const normalized=redactWorkspaceSecrets({schemaVersion:WORKSPACE_SCHEMA_VERSION,sourceSchemaVersion:Number(src.schemaVersion)||null,dbSchemaVersion:DB_SCHEMA_VERSION,settings:{...settings,apiKeyConfigured:false},chats:safeArray(src.chats).map(chat=>typeof markImportedConnectionBinding==='function'?markImportedConnectionBinding(chat):chat),projects:safeArray(src.projects),profiles:safeArray(src.profiles).map(p=>({...p,saveKey:false,apiKey:''})),promptProfiles:safeArray(src.promptProfiles),agents:safeArray(src.agents),personas:safeArray(src.personas),activeAgentId:String(src.activeAgentId||'').trim(),activePersonaId:src.activePersonaId||null,currentChatId:src.currentChatId||null,currentProfileId:src.currentProfileId||null,activeProjectId:src.activeProjectId||'inbox',theme:src.theme==='dark'?'dark':'light',themePreference:['system','light','dark'].includes(src.themePreference)?src.themePreference:(src.theme==='dark'?'dark':'light'),localUser:sanitizeLocalUserForStorage(src.localUser),globalSystemPrompt:String(src.globalSystemPrompt||DEFAULT_GLOBAL_SYSTEM_PROMPT),globalSystemPromptEnabled:src.globalSystemPromptEnabled!==false,files:safeArray(src.files),projectMemories:src.projectMemories&&typeof src.projectMemories==='object'?src.projectMemories:{},compactionSettings:src.compactionSettings&&typeof src.compactionSettings==='object'?src.compactionSettings:{}});
// Текст документов восстанавливается как есть: redactWorkspaceSecrets выше калечит
// примеры кода в документации. Документы и так остаются в локальном хранилище.
normalized.documents=normalizeDocumentsPayload(src.documents);return normalized}
function normalizeWorkspaceBackup(raw){const payload=raw?.payload||raw||{};const normalized=normalizeImportPayload(payload);if(payload.chat&&!normalized.chats.length)normalized.chats=[typeof markImportedConnectionBinding==='function'?markImportedConnectionBinding(redactWorkspaceSecrets(payload.chat)):redactWorkspaceSecrets(payload.chat)];return normalized}
function workspaceMetaRecord(source){return{key:'app',currentChatId:source.currentChatId||null,settings:source.settings||sanitizeSettingsForStorage({}),settingsViewMode:getSettingsViewMode(),theme:source.theme==='dark'?'dark':'light',themePreference:['system','light','dark'].includes(source.themePreference)?source.themePreference:(source.theme==='dark'?'dark':'light'),projects:safeArray(source.projects),profiles:sanitizeProfilesForStorage(safeArray(source.profiles)),localUser:sanitizeLocalUserForStorage(source.localUser),activeProjectId:source.activeProjectId||'inbox',projectFilterId:'all',activeTagFilter:'',favoriteOnly:false,favoriteHintsHidden:false,currentProfileId:source.currentProfileId||'',activeAgentId:workspaceActiveAgentId(source),personas:safeArray(source.personas),activePersonaId:source.activePersonaId||null,globalSystemPrompt:String(source.globalSystemPrompt||DEFAULT_GLOBAL_SYSTEM_PROMPT),globalSystemPromptEnabled:source.globalSystemPromptEnabled!==false,promptProfiles:safeArray(source.promptProfiles),projectMemories:source.projectMemories&&typeof source.projectMemories==='object'?source.projectMemories:{},compactionSettings:source.compactionSettings&&typeof source.compactionSettings==='object'?source.compactionSettings:DEFAULT_COMPACTION_SETTINGS,modelCatalog:null,modelCheckCache:{},updatedAt:nowIso()}}
function waitForTransaction(transaction){return new Promise((resolve,reject)=>{transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(transaction.error||new Error('IndexedDB workspace restore aborted'));transaction.onerror=()=>{}})}
function applyWorkspaceBackupToMemory(source){if(typeof sessionConnectionKeys!=='undefined')sessionConnectionKeys.clear();state.chats=safeArray(source.chats);state.projects=typeof normalizeCollection==='function'?normalizeCollection(source.projects,BUILTIN_PROJECTS):safeArray(source.projects);state.profiles=typeof normalizeCollection==='function'?normalizeCollection(source.profiles,BUILTIN_PROFILES):safeArray(source.profiles);state.agents=safeArray(source.agents);state.activeAgentId=workspaceActiveAgentId(source);state.personas=typeof normalizePersonas==='function'?normalizePersonas(source.personas):safeArray(source.personas);state.fileRegistry=typeof normalizeFileRecord==='function'?safeArray(source.files).map(file=>normalizeFileRecord(file,file)):safeArray(source.files);state.promptProfiles=safeArray(source.promptProfiles);state.projectMemories=source.projectMemories&&typeof source.projectMemories==='object'?source.projectMemories:{};state.compactionSettings=typeof normalizeCompactionSettings==='function'?normalizeCompactionSettings(source.compactionSettings||{}):(source.compactionSettings||{});state.globalSystemPrompt=String(source.globalSystemPrompt||DEFAULT_GLOBAL_SYSTEM_PROMPT);state.globalSystemPromptEnabled=source.globalSystemPromptEnabled!==false;state.localUser=sanitizeLocalUserForStorage(source.localUser)||state.localUser;state.activeProjectId=source.activeProjectId||'inbox';state.currentProfileId=state.profiles.some(profile=>profile.id===source.currentProfileId)?source.currentProfileId:(state.profiles[0]?.id||'');state.activePersonaId=state.personas.some(persona=>persona.id===source.activePersonaId)?source.activePersonaId:null;state.theme=source.theme==='dark'?'dark':'light';state.themePreference=['system','light','dark'].includes(source.themePreference)?source.themePreference:state.theme;if(!state.chats.length&&typeof createEmptyChat==='function')state.chats=[createEmptyChat()];state.currentChatId=state.chats.some(chat=>chat.id===source.currentChatId)?source.currentChatId:(state.chats[0]?.id||null);if(typeof migrateLegacyChatAgentScope==='function')migrateLegacyChatAgentScope(state.chats,state.activeAgentId,state.agents);if(typeof syncActiveAgentForCurrentChat==='function')syncActiveAgentForCurrentChat();for(const chat of state.chats){if(typeof normalizeChatDraft==='function')chat.draft=normalizeChatDraft(chat.draft||{},chat);if(typeof rebuildChatSearchText==='function')rebuildChatSearchText(chat)}if(typeof applySettings==='function')applySettings(source.settings||DEFAULT_SETTINGS,{keepApiKey:false});if(typeof setThemePreference==='function')setThemePreference(state.themePreference);if(typeof syncCurrentChatConnection==='function')syncCurrentChatConnection();if(typeof restoreDraft==='function'&&state.currentChatId)restoreDraft(state.currentChatId);if(typeof renderAll==='function')renderAll()}
async function replaceWorkspaceAtomically(raw) {
  if (!state?.storage?.enabled) throw new Error('IndexedDB is unavailable; restore cannot replace the local workspace safely.');
  if (state.storage.workspaceRestoreInProgress ||
      (typeof chatMutationLock !== 'undefined' && chatMutationLock.busy) ||
      (typeof documentReadingUi !== 'undefined' && documentReadingUi.hasPending()) ||
      (typeof activeRequests !== 'undefined' && state.chats.some(chat => chat.documentMode === true && activeRequests.has(chat.id)))) {
    throw new Error('Дождитесь завершения работы с чатами и документами перед восстановлением.');
  }
  state.storage.workspaceRestoreInProgress = true;
  try {
    return await restoreWorkspaceRecords(raw);
  } finally {
    state.storage.workspaceRestoreInProgress = false;
    if (typeof documentReadingUi !== 'undefined') documentReadingUi.render();
  }
}
async function restoreWorkspaceRecords(raw) {
  const source = normalizeWorkspaceBackup(raw);
  if (typeof migrateLegacyChatAgentScope === 'function') migrateLegacyChatAgentScope(source.chats, source.activeAgentId, source.agents);
  const documents = source.documents;
  if (documents.exported) documents.docIndex = rebuildWorkspaceDocumentIndex(documents);
  const documentRows = documents.exported ? [
    [DOC_STORE, documents.docs],
    [DOCSECTION_STORE, documents.docSections],
    [DOCINDEX_STORE, documents.docIndex],
    [DOCLINK_STORE, documents.docLinks],
  ] : [];
  const stores = [CHAT_STORE, META_STORE, AGENT_STORE, AGENTFILE_STORE, AGENTCHUNK_STORE,
    SEMANTICCHUNK_STORE, FILE_STORE, DOC_STORE, DOCSECTION_STORE, DOCINDEX_STORE, DOCLINK_STORE];
  await idbTransaction(stores, 'readwrite', transaction => {
    try {
      for (const storeName of stores) transaction.objectStore(storeName).clear();
      const chats = transaction.objectStore(CHAT_STORE);
      for (const chat of source.chats) chats.put(typeof clone === 'function' ? clone(chat) : structuredClone(chat));
      transaction.objectStore(META_STORE).put(workspaceMetaRecord(source));
      const agents = transaction.objectStore(AGENT_STORE);
      const agentFiles = transaction.objectStore(AGENTFILE_STORE);
      for (const agent of source.agents) {
        agents.put(agent);
        for (const file of safeArray(agent?.files)) agentFiles.put({ ...file, agentId: agent.id });
      }
      const files = transaction.objectStore(FILE_STORE);
      for (const file of source.files) files.put(file);
      for (const [storeName, rows] of documentRows) {
        const store = transaction.objectStore(storeName);
        for (const row of rows) store.put(row);
      }
    } catch (error) {
      // A synchronous put() failure does not abort already enqueued operations.
      transaction.abort();
      throw error;
    }
    return waitForTransaction(transaction);
  });
  applyWorkspaceBackupToMemory(source);
  return source;
}
function storageHealth(){return{indexedDbAvailable:typeof indexedDB!=='undefined',dbSchemaVersion:DB_SCHEMA_VERSION,workspaceSchemaVersion:WORKSPACE_SCHEMA_VERSION,memoryOnly:Boolean(state?.storage&&!state.storage.enabled)}}
(function exposeDb(global){const ns=global.LocalChatAI=global.LocalChatAI||{};ns.db=Object.freeze({WORKSPACE_SCHEMA_VERSION,DB_SCHEMA_VERSION,storageHealth,openDb,buildBackupPayload,normalizeImportPayload,normalizeWorkspaceBackup,redactWorkspaceSecrets,redactWorkspacePortableData})})(typeof window!=='undefined'?window:globalThis);
