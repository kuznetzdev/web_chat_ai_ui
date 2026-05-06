# План изменений Stage 8: Overflow, Edit Messages, Markdown Preview, Agents, Parallel Chats, Token Counting

## Статус выполнения
- [x] A) Исправление горизонтального overflow (CSS)
- [x] B) Редактирование user-сообщений + regenerate from here
- [x] C) Реалтайм markdown preview + progressive markdown в стриминге
- [x] D) Agents (IndexedDB stores, CRUD, retrieval)
- [x] E) Параллельная работа в нескольких чатах
- [x] F) Корректный подсчёт токенов (input/output/total)

**Верификация:** docs/STAGE_8_VERIFICATION.md  
**Дата завершения:** 2026-05-06

---

## A) Исправление горизонтального overflow (CSS патч)

### Проблема
- Горизонтальный overflow на длинных строках, markdown, таблицах, коде, вложениях
- `width: max-content` в `.msg-user .msg-head` может раздвигать layout

### Решение (CSS изменения)

**1. Базовый overflow-x на корне:**
```css
*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%;overflow-x:hidden}
```

**2. App container:**
```css
.app{display:grid;grid-template-columns:var(--sidebar) minmax(0,1fr);height:100dvh;overflow-x:hidden;overflow-y:hidden}
```

**3. Main container:**
```css
.main{height:100dvh;display:grid;grid-template-rows:auto minmax(0,1fr) auto;min-width:0;max-width:100%;overflow-x:hidden;background:var(--bg)}
```

**4. Bubble overflow защита:**
```css
.bubble{word-break:break-word;overflow-wrap:anywhere;overflow-wrap:break-word;line-height:1.72;max-width:100%;min-width:0}
```

**5. User message head - заменить max-content на max-width:**
```css
.msg-user .msg-head{max-width:min(76%,700px);width:100%;min-width:0}
```

**6. Code block overflow:**
```css
.code-block pre{overflow-x:auto;overflow-y:hidden;margin:0;padding:.85rem .95rem;font-family:var(--mono);font-size:.82rem;line-height:1.65;tab-size:2;max-width:100%}
```

**7. Table overflow:**
```css
.md table{display:block;max-width:100%;overflow-x:auto}
```

**8. Attachments overflow:**
```css
.attachment-card{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:.55rem;align-items:center;border:1px solid var(--border);background:color-mix(in srgb,var(--surface3) 65%,transparent);border-radius:var(--r-sm);padding:.48rem .55rem;min-width:0;max-width:100%}
```

---

## B) Редактирование user-сообщений + regenerate from here

### HTML изменения
```html
<div class="edit-banner hidden" id="editBanner">
  <span>Редактирование сообщения</span>
  <button class="btn btn-primary btn-sm" id="editSaveBtn" type="button">Save & Resend</button>
  <button class="btn btn-ghost btn-sm" id="editCancelBtn" type="button">Cancel</button>
</div>
```

### CSS
```css
.edit-banner{display:flex;align-items:center;justify-content:space-between;gap:.5rem;padding:.5rem .75rem;background:var(--info-bg);border:1px solid color-mix(in srgb,var(--info) 22%,var(--border));border-radius:var(--r-sm);font-size:.82rem;font-weight:700;color:var(--info)}.edit-banner.hidden{display:none}
```

### JavaScript изменения

**1. Состояние редактирования:**
```javascript
editMode:{active:false,messageId:null,originalContent:'',turnId:null,originalFiles:[]}
```

**2. Функция editUserMessage:**
```javascript
function editUserMessage(id){
  if(state.request.busy){toast('Сначала остановите генерацию.','warn');return}
  const c=getCurrentChat();
  const idx=c?.messages.findIndex(m=>m.id===id&&m.role==='user')??-1;
  if(idx<0)return;
  const msg=c.messages[idx];
  state.editMode={active:true,messageId:id,originalContent:msg.content||'',turnId:msg.turnId||null,originalFiles:cloneAttachments(msg.attachments||[])};
  dom.messageInput.value=msg.content||'';
  state.pendingFiles=cloneAttachments(msg.attachments||[]);
  dom.editBanner.classList.remove('hidden');
  autoResizeComposer();
  dom.messageInput.focus();
  updateSendAvailability();
}
```

**3. Функция cancelEdit:**
```javascript
function cancelEdit(){
  if(!state.editMode.active)return;
  state.editMode={active:false,messageId:null,originalContent:'',turnId:null,originalFiles:[]};
  dom.editBanner.classList.add('hidden');
  dom.messageInput.value='';
  clearPendingFiles();
  renderPendingFiles();
  updateSendAvailability();
}
```

**4. Функция saveAndResend:**
```javascript
async function saveAndResend(){
  if(!state.editMode.active||state.request.busy)return;
  const c=getCurrentChat();
  const idx=c?.messages.findIndex(m=>m.id===state.editMode.messageId)??-1;
  if(idx<0){cancelEdit();return;}
  const newContent=dom.messageInput.value.trim();
  const files=assignSourceIds(c,cloneAttachments(state.pendingFiles));
  const settings=readSettingsSnapshot();
  if(!newContent&&!files.length){toast('Введите текст или добавьте файлы','error');return;}
  const turnId=state.editMode.turnId||uid('turn');
  const userMsg=c.messages[idx];
  userMsg.content=newContent;
  userMsg.attachments=files;
  userMsg.turnId=turnId;
  userMsg.editedAt=nowIso();
  userMsg.originalContent=state.editMode.originalContent;
  c.messages=c.messages.slice(0,idx+1);
  c.messages=c.messages.filter(m=>!m.turnId||m.turnId!==turnId||m.id===userMsg.id);
  c.updatedAt=nowIso();
  state.editMode={active:false,messageId:null,originalContent:'',turnId:null,originalFiles:[]};
  dom.editBanner.classList.add('hidden');
  dom.messageInput.value='';
  clearPendingFiles();
  renderPendingFiles();
  renderAll();
  await startAssistantRequest(c.id,settings);
}
```

**5. turnId в createMessageNode:**
```javascript
const user={id:uid('msg'),role:'user',content:text||'Проанализируй прикреплённые файлы.',attachments:files,createdAt:nowIso(),status:'complete',turnId:uid('turn')};
```

---

## C) Реалтайм Markdown Preview + Progressive Markdown в стриминге

### HTML
```html
<div class="preview-container hidden" id="markdownPreviewContainer">
  <div class="preview-head">
    <span>Preview</span>
    <button class="icon-btn" id="closePreviewBtn" type="button">×</button>
  </div>
  <div class="preview-body md" id="markdownPreviewBody"></div>
</div>
```

### CSS
```css
.preview-container{border:1px solid var(--border);border-radius:var(--r-lg);background:var(--surface2);overflow:hidden}.preview-container.hidden{display:none}.preview-head{display:flex;align-items:center;justify-content:space-between;padding:.4rem .6rem;background:var(--surface3);border-bottom:1px solid var(--border);font-size:.75rem;font-weight:700}.preview-body{padding:.75rem;max-height:280px;overflow:auto;font-size:.88rem}
```

### JavaScript

**1. previewState:**
```javascript
const previewState={enabled:false,throttled:false,lastRender:0,throttleMs:100};
```

**2. updateMarkdownPreview:**
```javascript
let previewTimer=null;
function updateMarkdownPreview(){
  if(!previewState.enabled)return;
  clearTimeout(previewTimer);
  previewTimer=setTimeout(()=>{
    const text=dom.messageInput.value;
    const len=text.length;
    if(len>20000){dom.markdownPreviewBody.textContent='Текст слишком большой для preview (>20k символов)';return;}
    if(len>5000){dom.markdownPreviewBody.innerHTML='<p>'+escapeHtml(text).replace(/\n/g,'<br>')+'</p>';return;}
    const now=Date.now();
    if(now-previewState.lastRender<previewState.throttleMs)return;
    previewState.lastRender=now;
    dom.markdownPreviewBody.innerHTML=renderMarkdown(text);
  },previewState.throttleMs);
}
```

**3. Progressive streaming:**
```javascript
let streamRenderTimer=null;
function updateStreamingMessageWithProgressive(chatId,id,content,{final=false}={}){
  const c=getChat(chatId);
  const m=c?.messages.find(x=>x.id===id);
  if(!m)return;
  m.content=content;
  if(final&&m.status==='streaming')m.status='complete';
  c.updatedAt=nowIso();
  if(state.currentChatId===chatId){
    const node=dom.messageList.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
    if(node){
      const cn=node.querySelector('[data-message-content]');
      if(cn){
        if(final){
          cn.className='md';
          cn.innerHTML=renderMarkdown(content);
          const bubble=node.querySelector('.bubble');
          bubble.querySelector('.tag-row')?.remove();
          bubble.insertAdjacentHTML('beforeend',renderTags(m)+renderDetectedSourceChips(m.content||''));
        }else{
          const now=Date.now();
          const shouldRender=now-streamRenderTimer>300;
          if(shouldRender){
            streamRenderTimer=now;
            cn.className='md stream-cursor';
            const codeOpen=(content.match(/```/g)||[]).length%2!==0;
            if(codeOpen){cn.textContent=content;}else{cn.innerHTML=renderMarkdown(content);}
          }else{
            cn.textContent=content;
          }
        }
      }
    }else{renderMessages();}
    scrollToBottom(false);
  }
  schedulePersist();
}
```

---

## D) Agents (IndexedDB stores, CRUD, retrieval)

### 1. DB_VERSION и stores
```javascript
const DB_VERSION=2;
const AGENT_STORE='agents';
const AGENTFILE_STORE='agentfiles';
const AGENTCHUNK_STORE='agentchunks';
```

### 2. onupgradeneeded
```javascript
if(!db.objectStoreNames.contains(AGENT_STORE))db.createObjectStore(AGENT_STORE,{keyPath:'id'});
if(!db.objectStoreNames.contains(AGENTFILE_STORE))db.createObjectStore(AGENTFILE_STORE,{keyPath:'id'});
if(!db.objectStoreNames.contains(AGENTCHUNK_STORE))db.createObjectStore(AGENTCHUNK_STORE,{keyPath:'id'});
```

### 3. CRUD функции
```javascript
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
```

### 4. chunkText функция
```javascript
function chunkText(text,chunkSize=500,overlap=50){
  const chunks=[];
  let pos=0;
  while(pos<text.length){
    const end=Math.min(pos+chunkSize,text.length);
    let chunkEnd=end;
    if(end<text.length){
      const lastDot=text.lastIndexOf('.',end);
      const lastNewline=text.lastIndexOf('\n',end);
      if(lastDot>pos+chunkSize/2)chunkEnd=lastDot+1;
      else if(lastNewline>pos+chunkSize/2)chunkEnd=lastNewline+1;
    }
    chunks.push({text:text.slice(pos,chunkEnd),start:pos,end:chunkEnd});
    pos=end-overlap;
    if(pos<=0)pos=end;
  }
  return chunks;
}
```

### 5. scoreChunk (TF-IDF like)
```javascript
function scoreChunk(chunk,query){
  const qWords=new Set(query.toLowerCase().split(/\s+/).filter(w=>w.length>2));
  const cText=chunk.text.toLowerCase();
  let score=0;
  for(const w of qWords){if(cText.includes(w))score++;}
  return score/qWords.size||0;
}
```

### 6. retrieveAgentFiles
```javascript
async function retrieveAgentFiles(agent,query){
  if(!agent.retrieval.enabled)return[];
  const files=await idbAllAgentFiles();
  const agentFiles=files.filter(f=>f.agentId===agent.id);
  const allChunks=[];
  for(const f of agentFiles){
    const chunks=chunkText(f.content||'',agent.retrieval.chunkSize,agent.retrieval.chunkOverlap);
    for(const c of chunks){
      const score=scoreChunk(c,query);
      if(score>=agent.retrieval.threshold){
        allChunks.push({...c,source:f.name,score});
      }
    }
  }
  allChunks.sort((a,b)=>b.score-a.score);
  return allChunks.slice(0,agent.retrieval.topK);
}
```

---

## E) Параллельная работа в нескольких чатах

### 1. Chat drafts состояние
```javascript
const chatDrafts=new Map(); // chatId -> {text, files}
```

### 2. Сохранение черновика при переключении
```javascript
function saveDraft(chatId){
  const c=getChat(chatId);
  if(!c)return;
  chatDrafts.set(chatId,{text:dom.messageInput.value||'',files:cloneAttachments(state.pendingFiles||[])});
}
function restoreDraft(chatId){
  const d=chatDrafts.get(chatId);
  if(!d)return;
  dom.messageInput.value=d.text||'';
  state.pendingFiles=cloneAttachments(d.files||[]);
  autoResizeComposer();
  renderPendingFiles();
}
```

### 3. Параллельные запросы - Map вместо single state
```javascript
const activeRequests=new Map(); // chatId -> {controller, abortId}
```

### 4. startAssistantRequest с поддержкой parallel
```javascript
async function startAssistantRequest(chatId,settings){
  if(activeRequests.has(chatId)){await stopAssistantRequest(chatId);}
  const controller=new AbortController();
  const abortId=uid('req');
  activeRequests.set(chatId,{controller,abortId});
  // ... rest of request logic with chatId parameter
}
async function stopAssistantRequest(chatId){
  const r=activeRequests.get(chatId);
  if(r){
    try{r.controller.abort();}catch(e){}
    activeRequests.delete(chatId);
  }
}
```

### 5. busy state per chat
```javascript
function setChatGenerating(chatId,generating){
  const c=getChat(chatId);
  if(c){c.isGenerating=generating;c.updatedAt=nowIso();schedulePersist();}
}
```

---

## F) Корректный подсчёт токенов (input/output/total)

### 1. Структура tokenMetrics в сообщении
```javascript
tokenMetrics:{
  input:0,      // токены запроса (prompt + context)
  output:0,     // токены ответа (completion)
  total:0,      // input + output
  cached:0,     // кэшированные токены (если API поддерживает)
  approx:false  // true если оценка приблизительная
}
```

### 2. Функция estimateTokens (approximation)
```javascript
function estimateTokens(text){
  if(!text)return 0;
  const avgCharsPerToken=text.match(/[а-яА-ЯЁё]/)?5.5:4;
  return Math.ceil(text.length/avgCharsPerToken);
}
```

### 3. updateTokenMetrics из API response
```javascript
function updateTokenMetrics(chatId,messageId,usage){
  const c=getChat(chatId);
  const m=c?.messages.find(x=>x.id===messageId);
  if(!m||!usage)return;
  m.tokenMetrics={
    input:usage.prompt_tokens||0,
    output:usage.completion_tokens||0,