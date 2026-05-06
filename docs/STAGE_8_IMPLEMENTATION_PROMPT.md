# Промпт для реализации Stage 8

## Контекст
Ты senior frontend engineer + architect. Реализуешь изменения в одностраничном чат-клиенте (один HTML файл с встроенными JS/CSS) для OpenAI-compatible API с IndexedDB.

**Приоритеты:** корректность, производительность, совместимость, минимальная инвазивность.

## Файл для редактирования
- `local_chat_ui.html` - единственный файл приложения

## Задача
Реализовать 6 групп изменений согласно плану в `docs/STAGE_8_PLAN_AND_PATCHES.md`:

---

## A) Исправление горизонтального overflow (CSS)

**Цель:** Устранить горизонтальный overflow на длинных строках, markdown, таблицах, коде, вложениях.

**Изменения в CSS:**

1. В самом начале CSS (после `*{box-sizing:border-box...}`) добавить `overflow-x:hidden` для html,body:
```css
*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%;overflow-x:hidden}
```

2. В `.app` добавить `overflow-x:hidden`:
```css
.app{display:grid;grid-template-columns:var(--sidebar) minmax(0,1fr);height:100dvh;overflow-x:hidden}
```

3. В `.main` добавить `min-width:0;max-width:100%;overflow-x:hidden`:
```css
.main{height:100dvh;display:grid;grid-template-rows:auto minmax(0,1fr) auto;min-width:0;max-width:100%;overflow-x:hidden;background:var(--bg)}
```

4. В `.bubble` добавить `max-width:100%;min-width:0`:
```css
.bubble{word-break:break-word;overflow-wrap:anywhere;overflow-wrap:break-word;line-height:1.72;max-width:100%;min-width:0}
```

5. Заменить `.msg-user .msg-head{max-content:76%}` на:
```css
.msg-user .msg-head{max-width:min(76%,700px);width:100%;min-width:0}
```

6. В `.code-block pre` добавить `max-width:100%`:
```css
.code-block pre{...,max-width:100%}
```

7. Добавить новый класс для таблиц:
```css
.md table{display:block;max-width:100%;overflow-x:auto}
```

8. В `.attachment-card` добавить `min-width:0;max-width:100%`:
```css
.attachment-card{...,min-width:0;max-width:100%}
```

---

## B) Редактирование user-сообщений + regenerate from here

**Цель:** Добавить кнопку Edit у user-сообщений, режим редактирования с баннером, Save & Resend, обрезку истории после точки редактирования.

**HTML изменения:**
Добавить после `.composer-box`:
```html
<div class="edit-banner hidden" id="editBanner">
  <span>Редактирование сообщения</span>
  <button class="btn btn-primary btn-sm" id="editSaveBtn" type="button">Save & Resend</button>
  <button class="btn btn-ghost btn-sm" id="editCancelBtn" type="button">Cancel</button>
</div>
```

**CSS добавить:**
```css
.edit-banner{display:flex;align-items:center;justify-content:space-between;gap:.5rem;padding:.5rem .75rem;background:var(--info-bg);border:1px solid color-mix(in srgb,var(--info) 22%,var(--border));border-radius:var(--r-sm);font-size:.82rem;font-weight:700;color:var(--info)}.edit-banner.hidden{display:none}
```

**JavaScript изменения:**

1. В объект `state` добавить поле:
```javascript
editMode:{active:false,messageId:null,originalContent:'',turnId:null,originalFiles:[]},
```

2. Добавить функции:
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

function cancelEdit(){
  if(!state.editMode.active)return;
  state.editMode={active:false,messageId:null,originalContent:'',turnId:null,originalFiles:[]};
  dom.editBanner.classList.add('hidden');
  dom.messageInput.value='';
  clearPendingFiles();
  renderPendingFiles();
  updateSendAvailability();
}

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

3. В `createMessageNode` при создании user-сообщения добавить `turnId:uid('turn')`.

4. В `collectDom` добавить `'editBanner','editSaveBtn','editCancelBtn'`.

5. Добавить event listeners:
```javascript
dom.editSaveBtn.addEventListener('click',saveAndResend);
dom.editCancelBtn.addEventListener('click',cancelEdit);
```

6. В функции, которые рендерят user-сообщения, добавить кнопку Edit (например, в bubble или msg-head).

---

## C) Реалтайм Markdown Preview + Progressive streaming

**HTML добавить:**
```html
<div class="preview-container hidden" id="markdownPreviewContainer">
  <div class="preview-head">
    <span>Preview</span>
    <button class="icon-btn" id="closePreviewBtn" type="button">×</button>
  </div>
  <div class="preview-body md" id="markdownPreviewBody"></div>
</div>
```

**CSS добавить:**
```css
.preview-container{border:1px solid var(--border);border-radius:var(--r-lg);background:var(--surface2);overflow:hidden}.preview-container.hidden{display:none}.preview-head{display:flex;align-items:center;justify-content:space-between;padding:.4rem .6rem;background:var(--surface3);border-bottom:1px solid var(--border);font-size:.75rem;font-weight:700}.preview-body{padding:.75rem;max-height:280px;overflow:auto;font-size:.88rem}
```

**JavaScript:**

1. Добавить состояние:
```javascript
const previewState={enabled:false,throttled:false,lastRender:0,throttleMs:100};
```

2. Добавить функцию:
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

3. Добавить toggle кнопку в composer для включения/выключения preview.

4. В `input` event composer вызвать `updateMarkdownPreview()`.

**Progressive streaming:**
Заменить существующую функцию обновления стриминга на:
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

**1. Обновить константы:**
```javascript
const DB_VERSION=2; // было 1
const AGENT_STORE='agents';
const AGENTFILE_STORE='agentfiles';
const AGENTCHUNK_STORE='agentchunks';
```

**2. В `openDb` функции в `onupgradeneeded` добавить:**
```javascript
if(!db.objectStoreNames.contains(AGENT_STORE))db.createObjectStore(AGENT_STORE,{keyPath:'id'});
if(!db.objectStoreNames.contains(AGENTFILE_STORE))db.createObjectStore(AGENTFILE_STORE,{keyPath:'id'});
if(!db.objectStoreNames.contains(AGENTCHUNK_STORE))db.createObjectStore(AGENTCHUNK_STORE,{keyPath:'id'});
```

**3. Добавить CRUD функции:**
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

**4. Добавить структуру DEFAULT_AGENT:**
```javascript
const DEFAULT_AGENT={
  id:'',name:'New Agent',systemPrompt:'Ты полезный ассистент.',
  generationParams:{temperature:0.2,maxTokens:null,jsonMode:false,structuredMode:false,jsonSchema:{}},
  modes:{filesOnly:false,citeFiles:true,autoCompact:true,stream:true},
  retrieval:{enabled:false,topK:5,chunkSize:500,chunkOverlap:50,threshold:0.7},
  files:[],createdAt:'',updatedAt:''
};
```

**5. Добавить функции chunkText и scoreChunk:**
```javascript
function chunkText(text,chunkSize=500,overlap=50){
  const chunks=[];let pos=0;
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
    pos=end-overlap;if(pos<=0)pos=end;
  }
  return chunks;
}

function scoreChunk(chunk,query){
  const qWords=new Set(query.toLowerCase().split(/\s+/).filter(w=>w.length>2));
  const cText=chunk.text.toLowerCase();let score=0;
  for(const w of qWords){if(cText.includes(w))score++;}
  return score/qWords.size||0;
}
```

**6. Добавить retrieveAgentFiles:**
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
      if(score>=agent.retrieval.threshold){allChunks.push({...c,source:f.name,score});}
    }
  }
  allChunks.sort((a,b)=>b.score-a.score);
  return allChunks.slice(0,agent.retrieval.topK);
}
```

**7. Добавить UI для агентов:**
- Кнопка/панель управления агентами в sidebar
- Модальное окно для создания/редактирования агента
- Список агентов с CRUD операциями
- Выбор активного агента

---

## E) Параллельная работа в нескольких чатах

**1. Добавить состояние черновиков:**
```javascript
const chatDrafts=new Map(); // chatId -> {text, files}
```

**2. Добавить функции save/restore:**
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

**3. Вызывать saveDraft при переключении чата.**
**4. Вызывать restoreDraft при переключении на чат.**

**5. Заменить `state.request.busy` на Map для параллельных запросов:**
```javascript
const activeRequests=new Map(); // chatId -> {controller, abortId}
```

**6. Обновить startAssistantRequest:**
```javascript
async function startAssistantRequest(chatId,settings){
  if(activeRequests.has(chatId)){await stopAssistantRequest(chatId);}
  const controller=new AbortController();
  const abortId=uid('req');
  activeRequests.set(chatId,{controller,abortId});
  // ... остальная логика с использованием chatId
}
```

**7. Обновить stopAssistantRequest:**
```javascript
async function stopAssistantRequest(chatId){
  const r=activeRequests.get(chatId);
  if(r){try{r.controller.abort();}catch(e){}activeRequests.delete(chatId);}
}
```

**8. Проверить `state.request.busy` заменить на проверку в activeRequests:**
```javascript
function isChatGenerating(chatId){return activeRequests.has(chatId);}
function isAnyChatGenerating(){return activeRequests.size>0;}
```

---

## F) Корректный подсчёт токенов (input/output/total)

**1.