'use strict';
// ─── Global state ─────────────────────────────────────────────────────────────
const state={settings:{...DEFAULT_SETTINGS,apiKey:''},chats:[],projects:[],profiles:[],agents:[],currentChatId:null,activeProjectId:'inbox',projectFilterId:'all',favoriteOnly:false,currentProfileId:'openai',activeAgentId:'',pendingFiles:[],models:[],theme:'light',projectMemories:{},compactionSettings:{...DEFAULT_COMPACTION_SETTINGS},compareUi:{lastPrompt:'',results:[],syncScroll:false,promptCollapsed:true},storage:{db:null,enabled:false,failedReason:''},request:{busy:false,phase:'idle',controller:null,chatId:null,assistantId:null,snapshot:null,startedAt:0,partial:'',invalidSseChunks:0},command:{open:false,index:0,items:[]},editMode:{active:false,messageId:null,originalContent:'',turnId:null,originalFiles:[]},saveTimer:null};

// ─── DOM registry (populated by collectDom) ───────────────────────────────────
const dom={};

// ─── Identity ─────────────────────────────────────────────────────────────────
let idSeq=0;const uid=(p='id')=>`${p}_${Date.now().toString(36)}_${(++idSeq).toString(36)}_${Math.random().toString(36).slice(2,7)}`;
function $(id){return document.getElementById(id)}

// ─── Pure utilities ───────────────────────────────────────────────────────────
function escapeHtml(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')}
function clamp(n,min,max){n=Number(n);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):min}
function normalizeBaseUrl(v){return String(v||'').trim().replace(/\/+$/,'')}
function nowIso(){return new Date().toISOString()}
function formatTime(iso){try{return new Date(iso).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}catch{return''}}
function formatDateShort(iso){try{return new Date(iso).toLocaleString([],{month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit'})}catch{return''}}
function bytesToHuman(n){n=Number(n)||0;if(n<1024)return`${n} B`;if(n<1048576)return`${(n/1024).toFixed(1)} KB`;return`${(n/1048576).toFixed(1)} MB`}
function approxTokens(s){return Math.ceil(String(s||'').length/4)}
function estimateTokens(text){if(!text)return 0;const avgCharsPerToken=String(text).match(/[а-яА-ЯЁё]/)?5.5:4;return Math.ceil(String(text).length/avgCharsPerToken)}
function clone(o){return JSON.parse(JSON.stringify(o))}
function safeFilename(v){return String(v||'chat').replace(/[\\/:*?"<>|]+/g,'-').replace(/\s+/g,' ').trim().slice(0,80)||'chat'}

// ─── DOM helpers ──────────────────────────────────────────────────────────────
function toast(msg,type='info',ms=4200){const x=document.createElement('div');x.className=`toast ${type}`;x.setAttribute('role',type==='error'?'alert':'status');x.innerHTML=`<span class="toast-dot"></span><span>${escapeHtml(msg)}</span>`;dom.toastBox.appendChild(x);const rm=()=>{x.style.opacity='0';x.style.transform='translateY(8px)';setTimeout(()=>x.remove(),180)};const t=setTimeout(rm,ms);x.addEventListener('click',()=>{clearTimeout(t);rm()})}
function copyText(text){if(navigator.clipboard&&window.isSecureContext)return navigator.clipboard.writeText(text);const ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.focus();ta.select();const ok=document.execCommand('copy');ta.remove();return ok?Promise.resolve():Promise.reject(new Error('Copy failed'))}
function downloadText(filename,text,type='text/plain;charset=utf-8'){const blob=new Blob([text],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
