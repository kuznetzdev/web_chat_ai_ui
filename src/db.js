'use strict';
function openDb(){return new Promise((resolve,reject)=>{if(!('indexedDB'in window))return reject(new Error('IndexedDB is not supported'));const r=indexedDB.open(DB_NAME,DB_VERSION);r.onupgradeneeded=()=>{const db=r.result;if(!db.objectStoreNames.contains(CHAT_STORE))db.createObjectStore(CHAT_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(META_STORE))db.createObjectStore(META_STORE,{keyPath:'key'});if(!db.objectStoreNames.contains(AGENT_STORE))db.createObjectStore(AGENT_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(AGENTFILE_STORE))db.createObjectStore(AGENTFILE_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(AGENTCHUNK_STORE))db.createObjectStore(AGENTCHUNK_STORE,{keyPath:'id'})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error('IndexedDB open failed'))})}
function idbStore(s,m='readonly'){return state.storage.db.transaction(s,m).objectStore(s)}
function idbPut(s,v){return new Promise((res,rej)=>{const r=idbStore(s,'readwrite').put(v);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function idbDelete(s,k){return new Promise((res,rej)=>{const r=idbStore(s,'readwrite').delete(k);r.onsuccess=()=>res();r.onerror=()=>rej(r.error)})}
function idbGet(s,k){return new Promise((res,rej)=>{const r=idbStore(s).get(k);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function idbAll(s){return new Promise((res,rej)=>{const r=idbStore(s).getAll();r.onsuccess=()=>res(r.result||[]);r.onerror=()=>rej(r.error)})}
function sanitizeSettingsForStorage(s){const{apiKey,maxTokensRaw,...rest}=s;return{...rest,apiKeyConfigured:Boolean(apiKey)}}
function sanitizeProfilesForStorage(profiles){return profiles.map(p=>({...p,apiKey:p.saveKey?String(p.apiKey||''):'',saveKey:Boolean(p.saveKey)}))}
async function persistMeta(){if(!state.storage.enabled)return;await idbPut(META_STORE,{key:'app',currentChatId:state.currentChatId,settings:sanitizeSettingsForStorage(readSettingsSnapshot()),theme:state.theme,projects:state.projects,profiles:sanitizeProfilesForStorage(state.profiles),activeProjectId:state.activeProjectId,projectFilterId:state.projectFilterId,favoriteOnly:state.favoriteOnly,currentProfileId:state.currentProfileId,activeAgentId:state.activeAgentId||'',promptProfiles:state.promptProfiles||[],projectMemories:state.projectMemories||{},compactionSettings:state.compactionSettings||DEFAULT_COMPACTION_SETTINGS,updatedAt:nowIso()})}
async function persistChat(chat){if(state.storage.enabled&&chat)await idbPut(CHAT_STORE,clone(chat))}
function schedulePersist(chatId=state.currentChatId){if(chatId){if(!(state.storage.dirtyChatIds instanceof Set))state.storage.dirtyChatIds=new Set();state.storage.dirtyChatIds.add(chatId)}clearTimeout(state.saveTimer);state.saveTimer=setTimeout(()=>persistCurrentNow().catch(console.warn),260)}
async function persistCurrentNow(){const dirtyChatIds=state.storage.dirtyChatIds instanceof Set?[...state.storage.dirtyChatIds]:[];if(dirtyChatIds.length){for(const chatId of dirtyChatIds){const chat=getChat(chatId);if(chat)await persistChat(chat)}state.storage.dirtyChatIds.clear()}else{const c=getCurrentChat();if(c)await persistChat(c)}await persistMeta()}
async function idbPutAgent(v){return idbPut(AGENT_STORE,v)}
async function idbDeleteAgent(k){return idbDelete(AGENT_STORE,k)}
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
