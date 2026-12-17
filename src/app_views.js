'use strict';
// app_views.js - VIEWS / EVENTS

// =============================================================================
// EDIT MODE (Stage 8B)
// =============================================================================
function editUserMessage(id){const found=findMessageInChats(id,['user']);const c=found?.chat,idx=found?.index??-1;if(!c||idx<0)return;if(isBusy(c.id)){toast('Сначала остановите генерацию.','warn');return}if(c.id!==state.currentChatId)setCurrentChat(c.id);const msg=c.messages[idx];if(isNonChatTurnMessage(msg)){explainNonChatResend();return}const composerSnapshot={text:dom.messageInput.value||'',pendingFiles:cloneAttachments(state.pendingFiles||[]),operationMode:getOperationMode()};state.editMode={active:true,messageId:id,originalContent:msg.content||'',turnId:msg.turnId||null,originalFiles:cloneAttachments(msg.attachments||[]),chatId:c.id,composerSnapshot};dom.messageInput.value=msg.content||'';state.pendingFiles=cloneAttachments(msg.attachments||[]);saveDraft(c.id);dom.editBanner.classList.remove('hidden');autoResizeComposer();renderPendingFiles();dom.messageInput.focus();updateSendAvailability()}
function cancelEdit(){if(!state.editMode.active)return;const chatId=state.editMode.chatId;const snapshot=state.editMode.composerSnapshot;state.editMode=emptyEditMode();dom.editBanner.classList.add('hidden');if(snapshot&&chatId===state.currentChatId){setMessageInputValue(snapshot.text);state.pendingFiles=cloneAttachments(snapshot.pendingFiles);setOperationMode(snapshot.operationMode,{silent:true});saveDraft(chatId);autoResizeComposer();renderPendingFiles();updatePayloadIndicator()}else{setMessageInputValue('');clearPendingFiles()}updateSendAvailability();toast('Редактирование отменено','info',2000)}
async function saveAndResend(){if(!state.editMode.active)return;const c=getChat(state.editMode.chatId)||getCurrentChat();if(!c||isBusy(c.id))return;if(typeof documentReadingUi!=='undefined'&&documentReadingUi.isPending(c.id)){toast('Дождитесь завершения работы с документом.','warn');return}const idx=c.messages.findIndex(m=>m.id===state.editMode.messageId);if(idx<0){cancelEdit();return}const userMsg=c.messages[idx];if(isNonChatTurnMessage(userMsg)){explainNonChatResend();return}const newContent=dom.messageInput.value.trim();const files=assignSourceIds(c,cloneAttachments(state.pendingFiles));const settings=settingsForTargetChat(c);if(!newContent&&!files.length){toast('Введите текст или добавьте файлы','error');return}const errs=c.documentMode===true?validateDocumentChatSend(settings,newContent,files,c):validateForSend(settings,newContent,files,c).filter(e=>!e.includes('сообщение'));if(errs.length){toast(errs[0],'error');return}const turnId=state.editMode.turnId||uid('turn');userMsg.content=newContent||'Проанализируй прикреплённые файлы.';userMsg.attachments=files;userMsg.turnId=turnId;userMsg.editedAt=nowIso();userMsg.originalContent=state.editMode.originalContent;c.messages=c.messages.slice(0,idx+1);c.updatedAt=nowIso();markChatSearchDirty(c);state.editMode=emptyEditMode();dom.editBanner.classList.add('hidden');setMessageInputValue('');clearPendingFiles();if(c.id===state.currentChatId)renderAll();else renderChatList();await startAssistantRequest(c.id,settings)}

// =============================================================================
// MARKDOWN PREVIEW (Stage 8C)
// =============================================================================
const markdownPreview=window.LocalChatAI.viewMarkdownPreview.createMarkdownPreviewController({dom,escapeHtml,renderMarkdown});
const previewState=markdownPreview.state;
const SCROLL_TO_BOTTOM_THRESHOLD_PX=360;
const SCROLL_TO_BOTTOM_ANIMATION_MS=180;
let scrollToBottomAnimationFrame=0;
let isScrollToBottomAnimating=false;
let streamAutoScrollPinned=true;
let isWritingChatScroll=false;
function updateMarkdownPreview(){markdownPreview.update()}
function setMarkdownPreview(open){markdownPreview.setOpen(open)}
function toggleMarkdownPreview(){markdownPreview.toggle()}
function closeMarkdownPreview(){markdownPreview.close()}

const dialogController=window.LocalChatAI.viewDialogs.createDialogController({dom,document});
const FOCUSABLE_SELECTOR=dialogController.focusableSelector;
let settingsFocusReturn=null;
let sidebarFocusReturn=null;
let composerToolsMenu=null;
let composerToolsSummary=null;
function isFocusableVisible(el){return dialogController.isFocusableVisible(el)}
function focusWithin(root,preferred){dialogController.focusWithin(root,preferred)}
function trapFocusWithin(root,event){dialogController.trapFocusWithin(root,event)}
function activeDialogBackdrop(){return dialogController.activeBackdrop()}
function setUiVisibility(target,visible,options={}){dialogController.setVisibility(target,visible,options)}
function showDialogBackdrop(backdrop,options={}){if(backdrop&&typeof closeChatMenu==='function')closeChatMenu();if(backdrop&&typeof closeDataMenu==='function')closeDataMenu();dialogController.showBackdrop(backdrop,options)}
function hideDialogBackdrop(backdrop,options={}){dialogController.hideBackdrop(backdrop,options)}
function labelToggleInputs(){document.querySelectorAll('.toggle-row').forEach((row,i)=>{const input=row.querySelector('.toggle input[type="checkbox"]');const title=row.querySelector('.toggle-title');if(!input||!title)return;if(!title.id)title.id=`toggle-title-${input.id||i}`;input.setAttribute('aria-labelledby',title.id)})}
function openImageLightbox(src,alt,opener=document.activeElement){dialogController.openImageLightbox(src,alt,opener)}
function closeImageLightbox(){dialogController.closeImageLightbox()}
function agentDialogSnapshot(){
  const controls=Array.from(dom.agentDialogBox?.querySelectorAll('input:not([type="file"]),textarea,select')||[]).map(control=>({id:control.id,value:control.value,checked:'checked'in control?Boolean(control.checked):null}));
  return JSON.stringify({controls,files:(dom.agentDialogBox?._files||[]).map(file=>({id:file.id||'',name:file.name||'',size:file.size||0})),modes:dom.agentDialogBox?._modes||{},generationParams:dom.agentDialogBox?._generationParams||{},retrieval:dom.agentDialogBox?._retrieval||{}});
}
function closeAgentDialog(){dom.agentDialogBox._initialSnapshot='';hideDialogBackdrop(dom.agentDialogBackdrop)}
function agentDialogHasUnsavedChanges(){return Boolean(dom.agentDialogBackdrop?.classList.contains('visible')&&dom.agentDialogBox?._initialSnapshot&&dom.agentDialogBox._initialSnapshot!==agentDialogSnapshot())}
function updateAgentDraftStatus(){const status=dom.agentDraftStatus||$('agentDraftStatus');if(!status||!dom.agentDialogBox)return;const unsaved=!dom.agentDialogBox._editId||agentDialogHasUnsavedChanges();status.textContent=unsaved?'Черновик не сохранён':'Изменений нет';status.classList.toggle('is-unsaved',unsaved)}
function syncAgentDisclosure(toggle,block){if(!toggle||!block)return;toggle.setAttribute('aria-expanded',String(Boolean(toggle.checked)));block.classList.toggle('hidden',!toggle.checked)}
async function requestAgentDialogClose(){
  if(!agentDialogHasUnsavedChanges()){closeAgentDialog();return}
  const discard=await confirmDialog('Отменить изменения?','Несохраненные изменения агента будут потеряны.','Не сохранять');
  if(discard)closeAgentDialog()
}
function closeFileSearch(){hideDialogBackdrop(dom.fileSearchBackdrop)}
function closeComparePanel(){hideDialogBackdrop(dom.compareBackdrop)}
function codeSelectionSnapshot(code){const selection=document.getSelection?.();if(!code||!selection?.rangeCount)return null;const range=selection.getRangeAt(0);if(!(code===range.startContainer||code.contains(range.startContainer))||!(code===range.endContainer||code.contains(range.endContainer)))return null;const offset=(container,value)=>{const marker=document.createRange();marker.selectNodeContents(code);marker.setEnd(container,value);return marker.toString().length};return{start:offset(range.startContainer,range.startOffset),end:offset(range.endContainer,range.endOffset)}}
function restoreCodeSelection(code,snapshot){if(!code||!snapshot)return;const texts=[];const walker=document.createTreeWalker(code,NodeFilter.SHOW_TEXT);for(let node=walker.nextNode();node;node=walker.nextNode())texts.push(node);const point=(offset)=>{let remaining=Math.max(0,offset);for(const node of texts){if(remaining<=node.length)return{node,offset:remaining};remaining-=node.length}const last=texts.at(-1);return last?{node:last,offset:last.length}:null};const start=point(snapshot.start),end=point(snapshot.end);if(!start||!end)return;const range=document.createRange();range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset);const selection=document.getSelection();selection?.removeAllRanges();selection?.addRange(range)}
function patchStreamingCodeBlock(current,next){current.dataset.codeLang=next.dataset.codeLang||'';current.dataset.codeState=next.dataset.codeState||'streaming';const language=current.querySelector('.code-language'),nextLanguage=next.querySelector('.code-language'),status=current.querySelector('.code-status'),nextStatus=next.querySelector('.code-status'),pre=current.querySelector('pre'),code=current.querySelector('pre code'),nextCode=next.querySelector('pre code');if(language&&nextLanguage)language.textContent=nextLanguage.textContent;if(status&&nextStatus){status.textContent=nextStatus.textContent;status.setAttribute('aria-label',nextStatus.getAttribute('aria-label')||'')}if(code&&nextCode&&code.innerHTML!==nextCode.innerHTML){const selection=codeSelectionSnapshot(code),scrollLeft=pre?.scrollLeft||0;code.innerHTML=nextCode.innerHTML;if(pre)pre.scrollLeft=scrollLeft;restoreCodeSelection(code,selection)}}
function patchStreamingTable(current,next){
  const table=current.querySelector('table'),nextTable=next.querySelector('table');if(!table||!nextTable){current.innerHTML=next.innerHTML;return;}
  const selection=document.getSelection(),range=selection?.rangeCount&&table.contains(selection.getRangeAt(0).commonAncestorContainer)?selection.getRangeAt(0).cloneRange():null,scrollLeft=current.scrollLeft;
  for(const sectionName of ['thead','tbody']){
    const section=table.querySelector(sectionName),nextSection=nextTable.querySelector(sectionName);if(!section||!nextSection)continue;
    const rows=Array.from(section.rows),nextRows=Array.from(nextSection.rows);
    for(let i=0;i<nextRows.length;i++){
      if(!rows[i]){section.appendChild(nextRows[i]);scheduleReveal(nextRows[i]);continue;}
      const cells=Array.from(rows[i].cells),nextCells=Array.from(nextRows[i].cells);
      for(let j=0;j<nextCells.length;j++){if(!cells[j]){rows[i].appendChild(nextCells[j]);scheduleReveal(nextCells[j])}else if(cells[j].outerHTML!==nextCells[j].outerHTML)cells[j].replaceWith(nextCells[j]);}
      for(let j=cells.length-1;j>=nextCells.length;j--)cells[j].remove();
    }
    for(let i=rows.length-1;i>=nextRows.length;i--)rows[i].remove();
  }
  current.scrollLeft=scrollLeft;if(range&&range.startContainer.isConnected&&range.endContainer.isConnected){selection.removeAllRanges();selection.addRange(range);}
}
const STREAM_REVEAL_MS=240;
function calculateStreamCadence(previous,addedChars,now){
  const elapsed=previous?Math.max(16,now-previous.at):STREAM_REVEAL_MS;
  const sample=Math.min(100,Math.max(0,addedChars)/4*1000/elapsed);
  const rate=previous?previous.rate*.55+sample*.45:sample;
  return {at:now,rate,duration:Math.round(Math.max(80,Math.min(360,340/(1+rate/18))))};
}
const streamCadences=new WeakMap();
const thinkingCadences=new WeakMap();
function appendAnimatedStreamText(target,text,duration){
  const span=document.createElement('span');span.className='stream-inline-reveal';
  span.style.setProperty('--stream-reveal-duration',duration||'240ms');span.textContent=text;target.append(span);
  const unwrap=()=>unwrapStreamSpan(span);
  span.addEventListener('animationend',unwrap,{once:true});setTimeout(unwrap,400);
}
function updateThinkingText(body,thinking,final){
  if(final)body.querySelectorAll('.stream-inline-reveal').forEach(unwrapStreamSpan);
  const previous=body.textContent||'';
  if(thinking===previous){if(final)thinkingCadences.delete(body);return}
  const visible=Boolean(body.isConnected&&body.closest('details')?.open&&body.getClientRects().length);
  const selection=window.getSelection();
  const follow=visible&&!final&&(!selection||selection.isCollapsed)&&body.scrollHeight-body.clientHeight-body.scrollTop<=8;
  if(!thinking.startsWith(previous)){
    body.textContent=thinking;thinkingCadences.delete(body);
  }else{
    const suffix=thinking.slice(previous.length);
    const cadence=calculateStreamCadence(thinkingCadences.get(body),suffix.length,performance.now());
    thinkingCadences.set(body,cadence);
    if(visible&&final&&!previous){
      body.append(document.createTextNode(suffix));revealCompletedText(body);
    }else if(visible&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches&&!(selection&&!selection.isCollapsed&&selection.containsNode(body,true))){
      appendAnimatedStreamText(body,suffix,cadence.duration+'ms');
    }else body.append(document.createTextNode(suffix));
  }
  if(follow)scheduleStreamScroll(body);
  if(final)thinkingCadences.delete(body);
}
function releaseSelectedStreamSpans(){
  const selected=document.querySelectorAll('.stream-inline-reveal[data-selected]');
  for(const span of selected)unwrapStreamSpan(span);
  if(!document.querySelector('.stream-inline-reveal[data-selected]')){
    document.removeEventListener('selectionchange',releaseSelectedStreamSpans);
  }
}
function unwrapStreamSpan(span){
  if(!span.isConnected)return;
  const selection=window.getSelection();
  if(selection&&!selection.isCollapsed&&selection.containsNode(span,true)){
    span.style.animation='none';
    span.dataset.selected='';
    document.addEventListener('selectionchange',releaseSelectedStreamSpans);
    return;
  }
  span.replaceWith(document.createTextNode(span.textContent));
}
function scheduleReveal(el){if(!el||!(el instanceof HTMLElement)||!el.closest('.stream-cursor'))return;if(el.matches('.stream-reveal'))return;el.style.setProperty('--stream-reveal-duration',getComputedStyle(el).getPropertyValue('--stream-reveal-duration')||'240ms');el.classList.add('stream-reveal');clearTimeout(el._revealTimer);el._revealTimer=setTimeout(()=>{el.classList.remove('stream-reveal');el.style.removeProperty('--stream-reveal-duration')},360)}
function patchStreamingInlineText(current,next){
  if(!current.closest('.stream-cursor')||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return false;
  if(!next.textContent.startsWith(current.textContent))return false;
  const suffix=next.textContent.slice(current.textContent.length);
  if(!suffix)return false;
  // Only append when all existing markup and attributes match the new render.
  const previous=current.cloneNode(true),candidate=next.cloneNode(true);
  previous.querySelectorAll('span.stream-inline-reveal').forEach(span=>span.replaceWith(document.createTextNode(span.textContent)));
  previous.normalize();
  const tail=candidate.lastChild;
  if(!tail||tail.nodeType!==Node.TEXT_NODE||!tail.textContent.endsWith(suffix))return false;
  tail.textContent=tail.textContent.slice(0,-suffix.length);
  candidate.normalize();
  if(previous.innerHTML!==candidate.innerHTML)return false;
  const selection=window.getSelection();
  if(selection&&!selection.isCollapsed&&selection.containsNode(current,true)){current.append(document.createTextNode(suffix));return true}
  const duration=current.closest('.stream-cursor').style.getPropertyValue('--stream-reveal-duration');
  appendAnimatedStreamText(current,suffix,duration);
  return true;
}
function streamingStructureClasses(node){return Array.from(node.classList).filter(name=>name!=='stream-reveal').sort().join(' ')}
function patchStreamingMarkdownContent(root,html){const template=document.createElement('template');template.innerHTML=html;const nextNodes=Array.from(template.content.children),currentNodes=Array.from(root.children);const shared=Math.min(nextNodes.length,currentNodes.length);for(let index=0;index<shared;index+=1){const current=currentNodes[index],next=nextNodes[index];if(current.tagName!==next.tagName||streamingStructureClasses(current)!==streamingStructureClasses(next)){current.replaceWith(next);scheduleReveal(next);continue}if(current.matches('.code-block')&&next.matches('.code-block')){patchStreamingCodeBlock(current,next);continue}if(current.matches('.md-table-wrap')&&next.matches('.md-table-wrap')){patchStreamingTable(current,next);continue}if(current.innerHTML!==next.innerHTML&&!patchStreamingInlineText(current,next))current.innerHTML=next.innerHTML}for(let index=shared;index<nextNodes.length;index+=1){root.appendChild(nextNodes[index]);scheduleReveal(nextNodes[index])}for(let index=currentNodes.length-1;index>=nextNodes.length;index-=1)currentNodes[index].remove()}
function setMessageStreamingState(node,{streaming=false,contentHtml=null}={}){if(!(node instanceof HTMLElement))return;const bubble=node.querySelector('.bubble');const content=node.querySelector('[data-message-content]');const actions=node.querySelector('.msg-actions');node.classList.toggle('is-streaming',Boolean(streaming));if(content){content.classList.toggle('stream-cursor',Boolean(streaming));if(typeof contentHtml==='string')patchStreamingMarkdownContent(content,contentHtml)}if(actions){actions.classList.toggle('hidden',Boolean(streaming));actions.setAttribute('aria-hidden',String(Boolean(streaming)))}if(streaming&&bubble){bubble.querySelector('.tag-row')?.remove();bubble.querySelector('.source-list')?.remove();bubble.querySelector('.source-manifest')?.remove()}}
function applyStreamingUiState(){const currentChatId=state.currentChatId;const streaming=Boolean(currentChatId)&&isBusy(currentChatId);if(dom.composer)dom.composer.classList.toggle('is-streaming',streaming);if(dom.sendBtn)setUiVisibility(dom.sendBtn,!streaming,{hiddenClass:'hidden',syncAriaHidden:true});if(dom.stopBtn)setUiVisibility(dom.stopBtn,streaming,{hiddenClass:'hidden',syncAriaHidden:true})}
const viewScroll=window.LocalChatAI.viewScroll;
const CONTAINED_SCROLL_KEYS=viewScroll.CONTAINED_SCROLL_KEYS;
function isEditableScrollTarget(el){return viewScroll.isEditableScrollTarget(el)}
function isInteractiveScrollTarget(el){return viewScroll.isInteractiveScrollTarget(el)}
function containedScrollStep(el,key){return viewScroll.containedScrollStep(el,key)}
function scrollableOverflowValue(value){return viewScroll.scrollableOverflowValue(value)}
function hasScrollableRange(node){return viewScroll.hasScrollableRange(node)}
function canScrollByDelta(node,deltaX,deltaY){return viewScroll.canScrollByDelta(node,deltaX,deltaY)}
function firstScrollableDescendant(root,deltaX,deltaY){return viewScroll.firstScrollableDescendant(root,deltaX,deltaY)}
function containedScrollTarget(root,target,deltaX=0,deltaY=0){return viewScroll.containedScrollTarget(root,target,deltaX,deltaY)}
function applyContainedScroll(target,deltaX,deltaY){return viewScroll.applyContainedScroll(target,deltaX,deltaY)}
function bindScrollContainment(el){return viewScroll.bindScrollContainment(el)}

// =============================================================================
// AGENTS (Stage 8D)
// =============================================================================
async function loadAgents(){if(!state.storage.enabled)return;const agents=await idbAllAgents();state.agents=Array.isArray(agents)?agents:[];renderAgentList()}
function updateActiveAgentMarker(){const badge=dom.activeAgentBadge;if(!badge)return;const agent=typeof getActiveAgent==='function'?getActiveAgent(getCurrentChat()):null;const active=Boolean(agent);badge.hidden=!active;badge.classList.toggle('active-agent-marker',active);badge.textContent=active?'•':'';if(active){const label=`Активен агент текущего чата: ${agent.name||'агент'}`;badge.setAttribute('title',label);badge.setAttribute('aria-label',label);badge.setAttribute('role','status')}else{badge.removeAttribute('title');badge.removeAttribute('aria-label');badge.removeAttribute('role')}}
function agentPersonaLabel(agent){return agentPersona(agent)?.name||'без личности'}
function agentChunkOverlapControl(){return dom.agentChunkOverlap||$('agentChunkOverlap')}
function agentRetrievalThresholdControl(){return dom.agentRetrievalThreshold||$('agentRetrievalThreshold')}
function renderChatAgentControl(){const select=dom.chatAgentSelect;if(!select)return;const selected=chatAgentId(getCurrentChat());select.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent='Без агента';select.appendChild(empty);for(const agent of state.agents){const option=document.createElement('option');option.value=agent.id;option.textContent=agent.name||'Без имени';select.appendChild(option)}select.value=selected;if(dom.chatAgentEditBtn){dom.chatAgentEditBtn.disabled=!selected;dom.chatAgentEditBtn.setAttribute('aria-disabled',String(!selected));dom.chatAgentEditBtn.title=selected?'Изменить агента текущего чата':'Сначала выберите агента'}}
function renderAgentList(){const list=dom.agentList;const selected=chatAgentId(getCurrentChat());updateActiveAgentMarker();renderChatAgentControl();if(!list)return;list.innerHTML='';if(!state.agents.length){list.innerHTML='<div class="agent-empty">Нет агентов</div>';return}for(const a of state.agents){const row=document.createElement('div');const active=a.id===selected;const name=a.name||'без имени';const activeLabel=`Активный агент текущего чата: ${name}`;const settingsLabel=`Настроить агента ${name}`;row.className='agent-row'+(active?' active-agent':'');row.innerHTML=`<div class="agent-main"><button class="agent-name" type="button" data-agent-select="${escapeHtml(a.id)}" title="${escapeHtml(name)}" aria-label="${escapeHtml(active?activeLabel:`Выбрать агента ${name} для текущего чата`)}"><span class="agent-title">${escapeHtml(name)}</span>${active?`<span class="agent-active-marker" role="status" aria-label="${escapeHtml(activeLabel)}" title="${escapeHtml(activeLabel)}"></span>`:''}</button></div><button class="icon-btn agent-edit-btn" type="button" data-agent-edit="${escapeHtml(a.id)}" title="${escapeHtml(settingsLabel)}" aria-label="${escapeHtml(settingsLabel)}">✎</button>`;list.appendChild(row)}}
function renderAgentDialogFiles(){if(!dom.agentFileList)return;dom.agentFileList.innerHTML='';for(const f of dom.agentDialogBox._files||[]){const chip=document.createElement('div');chip.className='pending-chip';chip.innerHTML=`<span class="pending-title">${escapeHtml(f.name||f.id)}</span><span class="pending-meta">${bytesToHuman(f.size||0)}</span><button class="icon-btn" style="width:26px;height:26px" data-agent-remove-file="${escapeHtml(f.id)}" title="Удалить файл агента">×</button>`;dom.agentFileList.appendChild(chip)}}
function ensureSelectOption(select,value){if(!select||!value)return;if(!Array.from(select.options).some(o=>o.value===value)){const opt=document.createElement('option');opt.value=value;opt.textContent=value;select.appendChild(opt)}}
function createAgentEditorSection(key,title,description,nodes){const section=document.createElement('section');const titleId=`agent-section-${key}-title`;const descriptionId=`agent-section-${key}-description`;section.className='agent-editor-section';section.dataset.section=key;section.setAttribute('aria-labelledby',titleId);section.setAttribute('aria-describedby',descriptionId);section.innerHTML=`<h3 class="agent-editor-section-title" id="${titleId}">${escapeHtml(title)}</h3><p class="agent-editor-section-desc" id="${descriptionId}">${escapeHtml(description)}</p>`;for(const node of nodes.filter(Boolean))section.appendChild(node);return section}
function ensureAgentDialogStructure(){const fields=dom.agentDialogBox?.querySelector('.fields');if(!fields||fields.dataset.agentSectionsReady==='true')return;const nameField=dom.agentNameInput?.closest('.field');const tempField=dom.agentTemperature?.closest('.field');const promptField=dom.agentSystemPrompt?.closest('.field');const modesBlock=dom.agentModesBlock||$('agentModesBlock');const advancedToggle=dom.agentAdvancedToggle?.closest('.toggle-row');const retrievalToggle=dom.agentRetrievalToggle?.closest('.toggle-row');const fileField=dom.agentFileList?.closest('.field');const summary=document.createElement('div');summary.id='agentDialogSummary';summary.className='agent-dialog-summary';summary.setAttribute('role','status');summary.setAttribute('aria-live','polite');const sections=[createAgentEditorSection('base','1. Основа','Назовите агента и проверьте краткую сводку перед сохранением.',[summary,nameField]),createAgentEditorSection('persona','2. Личность','Выберите готовый стиль общения или оставьте нейтральный режим.',[dom.agentPersonaSection]),createAgentEditorSection('generation','3. Ответы','Опишите задачу, режимы чата и при необходимости откройте расширенные параметры.',[promptField,tempField,modesBlock,advancedToggle,dom.agentAdvancedBlock]),createAgentEditorSection('retrieval','4. Файлы в ответах','Включите поиск, если агент должен опираться на добавленные документы.',[retrievalToggle,dom.agentRetrievalParams]),createAgentEditorSection('files','5. Материалы','Добавьте только те файлы, которые нужны агенту для работы.',[fileField])];fields.replaceChildren(...sections);fields.dataset.agentSectionsReady='true'}
function readAgentModesFromDom(){return{stream:Boolean(dom.agentModeStreamToggle?.checked),filesOnly:Boolean(dom.agentModeFilesOnlyToggle?.checked),citeFiles:Boolean(dom.agentModeCiteFilesToggle?.checked),autoCompact:Boolean(dom.agentModeAutoCompactToggle?.checked)}}
function syncAgentModesToDom(modes={}){const next={...(DEFAULT_AGENT.modes||{}),...(modes||{})};if(dom.agentModeStreamToggle)dom.agentModeStreamToggle.checked=Boolean(next.stream);if(dom.agentModeFilesOnlyToggle)dom.agentModeFilesOnlyToggle.checked=Boolean(next.filesOnly);if(dom.agentModeCiteFilesToggle)dom.agentModeCiteFilesToggle.checked=next.citeFiles!==false;if(dom.agentModeAutoCompactToggle)dom.agentModeAutoCompactToggle.checked=next.autoCompact!==false}
function applyAgentModesFromDom(){if(!dom.agentDialogBox)return null;const modes={...(DEFAULT_AGENT.modes||{}),...(dom.agentDialogBox._modes||{}),...readAgentModesFromDom()};dom.agentDialogBox._modes=modes;return modes}
function agentDialogSummaryText({persona='',temperature=0.2,modes={},retrieval={},outputStyle={},advancedMode=false}={}){const selected=String(persona||'').trim();const personaLabel=selected&&selected.toLocaleLowerCase('ru-RU')!=='без личности'?selected:'Без личности';const creativity=Number(temperature).toLocaleString('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:2});return[personaLabel,`Креативность ${creativity}`,advancedMode?'расширенный режим':'',modes.stream?'Ответ по мере генерации':'',retrieval.enabled?'Поиск по файлам включён':'',outputStyle.format||''].filter(Boolean).join(' · ')}
function updateAgentDialogSummary(){const target=$('agentDialogSummary');if(!target)return;const persona=dom.agentPersonaSelect?.selectedOptions?.[0]?.textContent?.trim()||'';const modes=applyAgentModesFromDom()||dom.agentDialogBox?._modes||DEFAULT_AGENT.modes||{};const retrieval={...(dom.agentDialogBox?._retrieval||{}),enabled:Boolean(dom.agentRetrievalToggle?.checked)};const outputStyle={language:dom.agentOutputLang?.value||'auto',verbosity:dom.agentVerbosity?.value||'normal',format:dom.agentOutputFormat?.value||'markdown'};target.textContent=agentDialogSummaryText({persona,temperature:dom.agentTemperature?.value||0.2,modes,retrieval,outputStyle,advancedMode:Boolean(dom.agentAdvancedToggle?.checked)})}
function bindAgentDialogSummaryControl(control,eventName='change'){if(control&&!control._agentSummaryBound){control._agentSummaryBound=true;control.addEventListener(eventName,updateAgentDialogSummary)}}
function openAgentDialog(agentId,prefill){
  ensureAgentDialogStructure();
  const existing=state.agents.find(a=>a.id===agentId);
  const a=existing?{...DEFAULT_AGENT,...existing}:{...DEFAULT_AGENT,id:uid('agent'),createdAt:nowIso(),meta:{version:1,editHistory:[]}};
  dom.agentDialogBox._files=clone(a.files||[]);
  dom.agentDialogBox._modes={...(DEFAULT_AGENT.modes||{}),...(a.modes||{})};
  dom.agentDialogBox._generationParams={...(DEFAULT_AGENT.generationParams||{}),...(a.generationParams||{})};
  dom.agentDialogBox._retrieval={...(DEFAULT_AGENT.retrieval||{}),...(a.retrieval||{})};
  dom.agentNameInput.value=a.name||'';
  dom.agentSystemPrompt.value=a.generationParams?.systemPrompt||a.systemPrompt||'';
  dom.agentTemperature.value=String(a.generationParams?.temperature??0.2);
  dom.agentTemperatureValue.textContent=formatTemperatureValue(dom.agentTemperature.value);
  syncAgentModesToDom(dom.agentDialogBox._modes);
  if(dom.agentAdvancedToggle)dom.agentAdvancedToggle.checked=Boolean(a.advancedMode);
  syncAgentDisclosure(dom.agentAdvancedToggle,dom.agentAdvancedBlock);
  if(dom.agentTopP)dom.agentTopP.value=a.generationParams?.topP??'';
  if(dom.agentMaxOutputTokens)dom.agentMaxOutputTokens.value=a.generationParams?.maxTokens??'';
  if(dom.agentPresencePenalty)dom.agentPresencePenalty.value=a.generationParams?.presencePenalty??'';
  if(dom.agentFrequencyPenalty)dom.agentFrequencyPenalty.value=a.generationParams?.frequencyPenalty??'';
  if(dom.agentTimeoutMs)dom.agentTimeoutMs.value=(a.retryPolicy?.timeoutMs||120000);
  if(dom.agentOutputLang)dom.agentOutputLang.value=a.outputStyle?.language||'auto';
  if(dom.agentOutputFormat)dom.agentOutputFormat.value=a.outputStyle?.format||'markdown';
  if(dom.agentVerbosity){ensureSelectOption(dom.agentVerbosity,a.outputStyle?.verbosity);dom.agentVerbosity.value=a.outputStyle?.verbosity||'normal'}
  dom.agentRetrievalToggle.checked=Boolean(a.retrieval?.enabled);
  dom.agentTopK.value=String(a.retrieval?.topK||5);
  dom.agentChunkSize.value=String(a.retrieval?.chunkSize||500);
  const chunkOverlap=agentChunkOverlapControl();
  const threshold=agentRetrievalThresholdControl();
  if(chunkOverlap)chunkOverlap.value=String(a.retrieval?.chunkOverlap??50);
  if(threshold)threshold.value=String(a.retrieval?.threshold??0.35);
  syncAgentDisclosure(dom.agentRetrievalToggle,dom.agentRetrievalParams);
  dom.agentRetrievalParams.style.display=a.retrieval?.enabled?'':'none';
  dom.agentDeleteBtn.classList.toggle('hidden',!existing);
  dom.agentDialogBox._editId=agentId||null;
  dom.agentDialogBox._assignToCurrentChat=false;
  if(prefill)applyAgentPrefillToDialog(prefill);
  renderAgentDialogFiles();
  renderAgentPersonaControl(a.personaId||'');
  updateAgentDialogSummary();
  showDialogBackdrop(dom.agentDialogBackdrop,{focusTarget:dom.agentNameInput});
  dom.agentDialogBox._initialSnapshot=agentDialogSnapshot();
  updateAgentDraftStatus();
}
async function saveAgent(){
  const id=dom.agentDialogBox._editId||uid('agent');
  const existing=state.agents.find(a=>a.id===id);
  const topP=dom.agentTopP?.value===''?null:clamp(parseFloat(dom.agentTopP?.value),0,1);
  const maxOut=dom.agentMaxOutputTokens?.value===''?null:Math.max(1,parseInt(dom.agentMaxOutputTokens?.value,10)||0);
  const presencePenalty=dom.agentPresencePenalty?.value===''?null:clamp(parseFloat(dom.agentPresencePenalty?.value),-2,2);
  const frequencyPenalty=dom.agentFrequencyPenalty?.value===''?null:clamp(parseFloat(dom.agentFrequencyPenalty?.value),-2,2);
  const timeout=Math.max(1000,parseInt(dom.agentTimeoutMs?.value,10)||120000);
  const retrievalChunkSize=Math.max(100,parseInt(dom.agentChunkSize.value,10)||500);
  const retrievalChunkOverlapInput=agentChunkOverlapControl();
  const retrievalThresholdInput=agentRetrievalThresholdControl();
  const retrievalChunkOverlapRaw=retrievalChunkOverlapInput?.value===''?(existing?.retrieval?.chunkOverlap??50):(parseInt(retrievalChunkOverlapInput?.value,10)||0);
  const retrievalChunkOverlap=Math.max(0,Math.min(retrievalChunkSize-1,retrievalChunkOverlapRaw));
  const retrievalThreshold=retrievalThresholdInput?.value===''?(existing?.retrieval?.threshold??0.35):clamp(parseFloat(retrievalThresholdInput?.value),0,1);
  const version=(existing?.meta?.version||0)+1;
  const agentModes=applyAgentModesFromDom()||{...(DEFAULT_AGENT.modes||{}),...(existing?.modes||{}),...(dom.agentDialogBox._modes||{})};
  const agent={...DEFAULT_AGENT,...(existing||{}),id,name:(dom.agentNameInput.value.trim()||'Агент').slice(0,80),systemPrompt:dom.agentSystemPrompt.value.trim(),personaId:dom.agentPersonaSelect?.value||'',advancedMode:Boolean(dom.agentAdvancedToggle?.checked),modes:agentModes,generationParams:{...(DEFAULT_AGENT.generationParams||{}),...(existing?.generationParams||{}),...(dom.agentDialogBox._generationParams||{}),temperature:clamp(parseFloat(dom.agentTemperature.value),0,2),maxTokens:maxOut,jsonMode:false,structuredMode:false,jsonSchema:DEFAULT_SCHEMA,topP,presencePenalty,frequencyPenalty},retrieval:{...(DEFAULT_AGENT.retrieval||{}),...(existing?.retrieval||{}),...(dom.agentDialogBox._retrieval||{}),enabled:dom.agentRetrievalToggle.checked,topK:Math.max(1,parseInt(dom.agentTopK.value,10)||5),chunkSize:retrievalChunkSize,chunkOverlap:retrievalChunkOverlap,threshold:retrievalThreshold},outputStyle:{...(existing?.outputStyle||{}),language:dom.agentOutputLang?.value||'auto',verbosity:dom.agentVerbosity?.value||'normal',format:dom.agentOutputFormat?.value||'markdown'},retryPolicy:{...(existing?.retryPolicy||{}),maxRetries:1,timeoutMs:timeout},files:clone(dom.agentDialogBox._files||[]),meta:{version,editHistory:[...(existing?.meta?.editHistory||[]),{at:nowIso(),changes:'saved'}].slice(-20)},updatedAt:nowIso(),createdAt:existing?.createdAt||nowIso()};
  const idx=state.agents.findIndex(a=>a.id===id);
  if(idx>=0)state.agents[idx]=agent;else state.agents.push(agent);
  dom.agentDialogBox._editId=id;
  let persistenceError=null;
  if(state.storage.enabled){
    try{await idbPutAgentWithFiles(agent)}catch(e){persistenceError=e}
  }else{
    persistenceError=new Error(state.storage.failedReason||'IndexedDB недоступен.');
  }
  renderAgentList();
  const assignedChat=!existing&&dom.agentDialogBox._assignToCurrentChat?getCurrentChat():null;
  dom.agentDialogBox._assignToCurrentChat=false;
  if(persistenceError){
    console.warn('Agent persistence failed:',persistenceError);
    const message=persistenceError.message||String(persistenceError);
    toast(`Агент «${agent.name}» остался только в памяти: IndexedDB не сохранил запись. ${message}`.slice(0,260),'warn',9000);
    return;
  }
  if(assignedChat){
    assignedChat.agentId=id;
    syncActiveAgentForCurrentChat();
    try{await persistChat(assignedChat);await persistMeta()}catch(error){schedulePersist(assignedChat.id);reportPersistFailure(error)}
  }
  closeAgentDialog();
  toast(`Агент «${agent.name}» сохранён`,'success');
}
async function deleteAgent(){const id=dom.agentDialogBox._editId;if(!id)return false;const ok=await confirmDialog('Удалить агента?','Агент и все его файлы будут удалены.','Удалить');if(!ok)return false;const affectedChats=state.chats.filter(chat=>chat?.agentId===id);const applyMemory=()=>{for(const chat of affectedChats)chat.agentId='';state.agents=state.agents.filter(agent=>agent.id!==id);syncActiveAgentForCurrentChat();renderAgentList();closeAgentDialog()};if(!state.storage?.enabled){applyMemory();toast('Агент удалён только из временной сессии. Локальное хранилище недоступно.','warn',8000);return true}const storedChats=affectedChats.map(chat=>({...chat,agentId:''}));const currentAffected=affectedChats.some(chat=>chat.id===state.currentChatId);const meta={...currentAppMetaRecord(),activeAgentId:currentAffected?'':state.activeAgentId};try{await idbDeleteAgent(id,{chats:storedChats,meta})}catch(error){reportPersistFailure(error);renderAgentList();toast('Удаление не выполнено. Данные агента сохранены; повторите удаление.','warn',8000);return false}applyMemory();toast('Агент удалён','success');return true}
function agentPersona(agent){return ensurePersonas().find(p=>p.id===agent?.personaId)||null}
function agentSystemPrompt(agent,currentPrompt){const persona=agentPersona(agent);const parts=[persona?.systemPrompt,agent?.systemPrompt||currentPrompt].map(x=>String(x||'').trim()).filter(Boolean);return parts.join('\n\n')||currentPrompt}
async function selectAgent(id,{toggle=true}={}){const chat=getCurrentChat();if(!chat)return null;const requested=String(id||'').trim();const agent=state.agents.find(item=>item.id===requested)||null;chat.agentId=agent&&(!toggle||chatAgentId(chat)!==agent.id)?agent.id:'';syncActiveAgentForCurrentChat();toast(agent&&chat.agentId===agent.id?`Агент «${agent.name}» активирован для текущего чата`:'Агент текущего чата отключён',agent&&chat.agentId===agent.id?'success':'info',agent&&chat.agentId===agent.id?2000:1500);renderAgentList();renderAgentPersonaControl();updatePayloadIndicator();updateTopMeta();try{await persistChat(chat);await persistMeta()}catch(error){schedulePersist(chat.id);reportPersistFailure(error)}return chat.agentId}

// =============================================================================
// MODELS / COMPARE
async function refreshModelCatalog(force){
  const settings=readModelCatalogSettings(),scope=modelCatalogScope(settings);
  if(!settings.baseUrl){
    const message=settings.connectionError||'Укажите адрес API в подключении.';
    setModelCatalogUi('error',message,settings);
    return {ok:false,message};
  }
  setModelCatalogUi('loading','Обновляем список. Предыдущие модели остаются доступны.',settings);
  if(dom.loadModelsBtn)dom.loadModelsBtn.disabled=true;
  try{
    const result=await requestModels({force});
    if(result.stale||!modelCatalogScopeMatches(scope))return;
    renderModelOptions(result.models);
    return result;
  }catch(error){
    const normalized=normalizeThrown(error,'/models');
    if(normalized.kind==='abort'||!modelCatalogScopeMatches(scope))return;
    const previous=lastModelCatalog(settings);
    const date=previous?.fetchedAt?` Последний список: ${new Date(previous.fetchedAt).toLocaleString('ru-RU')}.`:'';
    const message=catalogFailureMessage(normalized);
    setModelCatalogUi('error',message+date,settings);
    return {ok:false,message};
  }finally{
    if(modelCatalogScopeMatches(scope)&&dom.loadModelsBtn){
      const editing=typeof isConnectionProfileViewMode==='function'&&!isConnectionProfileViewMode();
      const saving=typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending();
      dom.loadModelsBtn.disabled=editing||saving;
    }
  }
}
let modelCatalogLifecycleStarted=false;
function startModelCatalogRefreshLifecycle(){if(modelCatalogLifecycleStarted)return;modelCatalogLifecycleStarted=true;const refresh=()=>{if(document.visibilityState!=='hidden')silentLoadModels().catch(console.warn)};window.addEventListener('online',refresh);document.addEventListener('visibilitychange',refresh);window.setInterval(refresh,60000)}
let modelPickerDerived={models:null,details:null,catalog:[],search:[]};
function modelPickerData(models=state.models){if(modelPickerDerived.models!==models||modelPickerDerived.details!==state.modelDetails){const catalog=uniqueModelsWithCurrent(models,'');modelPickerDerived={models,details:state.modelDetails,catalog,search:catalog.map(id=>`${id} ${modelDisplayName(id)}`.toLowerCase())}}return modelPickerDerived}
function modelPickerMatches(query,filter='all'){const data=modelPickerData();const out=[];for(let i=0;i<data.catalog.length;i++){const id=data.catalog[i];if((!query||data.search[i].includes(query))&&(filter==='all'||modelStatusMatchesFilter(id,filter)))out.push(id)}return out}
function renderModelPickerSurface(placement,{query=null,current=null}={}){const top=placement==='top',container=top?dom.topModelSearchResults:dom.modelSearchResults;if(!container)return;if(top&&container.hidden)return;if(!top&&!dom.settingsPanel?.classList.contains('open'))return;const selected=current??String(dom.modelInput?.value||'').trim(),q=query??(top?topModelSearchValue():modelSearchValue());const matches=modelPickerMatches(q,top?'all':modelAvailabilityFilterValue());container.innerHTML=optionListHtml(matches,selected,top?'top-model-option':'model-search-option');updatePickerActiveDescendant(container);if(!top)updateModelSearchCount(modelPickerData().catalog.length,matches.length,q)}
function populateTopModelSelect(models,current){if(!dom.topModelSelect)return;const value=String(current||'');dom.topModelSelect.innerHTML='<option value="">— модель —</option>';if(value){const option=document.createElement('option');option.value=value;option.textContent=value;option.selected=true;dom.topModelSelect.appendChild(option)}}
function syncTopModelSelect(modelId){const value=String(modelId||'');populateTopModelSelect(state.models,value);if(dom.topModelSearchInput&&document.activeElement!==dom.topModelSearchInput)dom.topModelSearchInput.value=value;syncTopModelSelectTitle()}
function syncModelSelectToInput(){const value=String(dom.modelInput?.value||'').trim();if(dom.modelSelect){dom.modelSelect.innerHTML='<option value="">— модель —</option>';if(value){const option=document.createElement('option');option.value=value;option.textContent=value;option.selected=true;dom.modelSelect.appendChild(option)}}syncTopModelSelect(value)}
function renderModelOptions(models){modelPickerData(models);const current=String(dom.modelInput?.value||'').trim();syncModelSelectToInput();renderModelPickerSurface('settings',{current});if(!dom.topModelSearchResults?.hidden)renderModelPickerSurface('top',{current});updateManualModelStatus(modelPickerData().catalog);if(dom.settingsPanel?.classList.contains('open')){renderCompareSelection();updateModelAvailabilityPanel(modelPickerData().catalog)}}
function renderTopModelSearchResults(current,q=topModelSearchValue()){renderModelPickerSurface('top',{current,query:q})}
function renderModelSearchResults(list,current){renderModelPickerSurface('settings',{current});if(!dom.topModelSearchResults?.hidden)renderModelPickerSurface('top',{current});if(typeof renderConnectionProfileMutationLock==='function')renderConnectionProfileMutationLock()}

// =============================================================================
let modelCatalogActionEpoch=0,modelCatalogActionController=null;
function cancelModelCatalogActions(){modelCatalogActionEpoch+=1;if(modelCatalogActionController&&!modelCatalogActionController.signal.aborted)modelCatalogActionController.abort();modelCatalogActionController=null;const profileDraft=typeof isConnectionProfileViewMode==='function'&&!isConnectionProfileViewMode(),profileMutationPending=typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending(),submitButton=connectionProfileSubmitButton();if(submitButton){submitButton.disabled=profileMutationPending;if(!profileDraft)submitButton.textContent='Сохранить и проверить'}if(dom.loadModelsBtn){dom.loadModelsBtn.disabled=profileDraft||profileMutationPending;dom.loadModelsBtn.textContent='Обновить список моделей'}}
function beginModelCatalogAction(button,loadingText){const action={token:++modelCatalogActionEpoch,controller:new AbortController()};modelCatalogActionController=action.controller;if(button){button.disabled=true;button.textContent=loadingText}return action}
function finishModelCatalogAction(button,action,idleText){if(action.token!==modelCatalogActionEpoch)return;if(modelCatalogActionController===action.controller)modelCatalogActionController=null;if(button){button.disabled=typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending();button.textContent=idleText}}
async function checkConnection(){
  if(typeof isConnectionProfileViewMode==='function'&&!isConnectionProfileViewMode())return;
  const scope=modelCatalogScope();
  setConnectionProfileCheckStatus('Проверяю подключение…','checking');
  setConnectionStatus('checking','Проверяю подключение…');
  const result=await refreshModelCatalog(true);
  if(!result||!modelCatalogScopeMatches(scope)||typeof isConnectionProfileViewMode==='function'&&!isConnectionProfileViewMode())return;
  if(result.ok){
    const count=result.models.length;
    const message=count?`Список моделей получен: ${count}. Генерация проверяется отдельно.`:'Список моделей получен, моделей нет. Генерация проверяется отдельно.';
    const connectionError=readSettingsSnapshot().connectionError;
    setConnectionProfileCheckStatus(connectionError?`${message} ${connectionError}`:message,'success');
    setConnectionStatus('success','Список моделей получен');
    return;
  }
  setConnectionProfileCheckStatus(result.message||'Не удалось проверить подключение.','error');
  setConnectionStatus('error','Не удалось проверить подключение');
}
function setModelSearchStatus(text){if(dom.modelSearchStatus)dom.modelSearchStatus.textContent=text}
function renderModelCatalogUi(){const ui=state.modelCatalogUi||{};const profileName=ui.profileName||modelCatalogProfileName();const fallback={idle:'Список ещё не обновлялся.',loading:'Обновляем список…',ready:'Список актуален.',empty:'Сервер не вернул моделей.',error:'Обновление не удалось.',stale:'Параметры изменены; список нужно обновить.'}[ui.status]||'Список ещё не обновлялся.';const freshness=dom.modelCatalogFreshness||document.getElementById('modelCatalogFreshness');if(freshness){freshness.dataset.state=ui.status||'idle';freshness.innerHTML=`<span class="catalog-status-beacon" aria-hidden="true"></span><span><strong>${escapeHtml(profileName)}</strong> · ${escapeHtml(ui.message||fallback)}</span>`}}
async function silentLoadModels(){
  if(typeof isConnectionProfileViewMode==='function'&&!isConnectionProfileViewMode())return;
  const settings=readModelCatalogSettings();
  if(!settings.baseUrl||(settings.authMode!=='none'&&!settings.apiKey)){
    setModelCatalogUi('idle',settings.connectionError||'Настройте подключение или выберите режим без авторизации.',settings);
    return;
  }
  const catalog=validModelCatalog(settings);
  if(catalog){
    if(state.modelCatalog!==catalog)resetModelCatalogState({settings});
    return;
  }
  return refreshModelCatalog(false);
}
async function loadModels(){if(typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending())return;return refreshModelCatalog(true)}
function modelSearchValue(){return String(dom.modelSearchInput?.value||'').trim().toLowerCase()}
function compareSearchValue(){return String(dom.compareModelSearchInput?.value||'').trim().toLowerCase()}
function modelAvailabilityFilterValue(){const value=String(dom.modelAvailabilityFilter?.value||'all');return['all','ok','failed','unknown','warn-timeout'].includes(value)?value:'all'}
function modelStatusMatchesFilter(model,filter=modelAvailabilityFilterValue()){if(filter==='all')return true;const status=modelAvailabilityFor(model).status||'unknown';if(filter==='warn-timeout')return status==='warn'||status==='timeout'||status==='checking';if(filter==='failed')return status==='failed';if(filter==='unknown')return status==='unknown'||!status;return status===filter}
function modelDisplayName(modelId){const id=String(modelId||'').trim();const detail=state.modelDetails&&typeof state.modelDetails==='object'?state.modelDetails[id]:null;if(!detail||typeof detail!=='object')return'';const value=[detail.display_name,detail.displayName,detail.title,detail.name].find(item=>typeof item==='string'&&item.trim());const label=String(value||'').trim();return!label||label.localeCompare(id,undefined,{sensitivity:'base'})===0?'':label.slice(0,160)}
function modelMatchesSearch(model,query){return!query||`${String(model||'')} ${modelDisplayName(model)}`.toLowerCase().includes(query)}
function uniqueModelsWithCurrent(models,current){const out=[],seen=new Set();for(const value of [...(models||[]),current]){const id=String(value||'').trim();if(id&&!seen.has(id)){seen.add(id);out.push(id)}}return out}
function modelsForModeCheck(settings=readSettingsSnapshot(),{includeCompare=false}={}){const out=[];const current=String(settings.modelId||'').trim();if(current)out.push(current);if(includeCompare&&settings.operationMode==='chat'&&settings.compareMode&&typeof parseCompareModels==='function'){for(const model of parseCompareModels(settings)){if(model&&!out.includes(model))out.push(model)}}return out}
function selectedModelsForAvailabilityCheck(settings=readSettingsSnapshot()){const out=[];const current=String(settings.modelId||'').trim();if(current)out.push(current);if(typeof parseCompareModels==='function'){for(const model of parseCompareModels(settings)){const id=String(model||'').trim();if(id&&!out.includes(id))out.push(id)}}return out}
function filteredModels(models,current,query,{keepSelected=[],statusFilter='all'}={}){const keep=new Set([current,...keepSelected].map(x=>String(x||'').trim()).filter(Boolean));const all=uniqueModelsWithCurrent(models,'');const out=all.filter(m=>modelMatchesSearch(m,query)||keep.has(m));return statusFilter==='all'?out:out.filter(m=>modelStatusMatchesFilter(m,statusFilter))}
function updateModelSearchCount(total,shown,query){if(!dom.modelSearchCount)return;dom.modelSearchCount.textContent=query?`${shown} из ${total}`:`${total} моделей`}
function renderCompareSelection(){if(!dom.modelChecklist||!dom.settingsPanel?.classList.contains('open')||!dom.compareToggle?.checked)return;const s=readSettingsSnapshot();const base=s.modelId.trim();const selected=new Set(parseCompareModels(s));const q=compareSearchValue();const extraSelected=[...selected].filter(m=>m!==base);const compareCandidates=uniqueModelsWithCurrent([...(state.models||[]),...extraSelected],base);const models=filteredModels(compareCandidates,base,q,{keepSelected:extraSelected});dom.modelChecklist.innerHTML='';if(!models.length){dom.modelChecklist.innerHTML='<div class="field-desc">Загрузите модели или введите вручную.</div>'}else for(const m of models.slice(0,60)){const isBase=Boolean(base&&m===base);const label=document.createElement('label');label.className='model-choice'+(isBase?' locked':'');label.innerHTML=`<input type="checkbox" data-compare-choice="${escapeHtml(m)}" ${selected.has(m)?'checked':''} ${isBase?'disabled':''}> <span class="model-option-title">${modelAvailabilityDotHtml(m)}<span class="model-option-text model-id-full" title="${escapeHtml(m)}">${escapeHtml(m)}</span></span>${isBase?'<em>основная</em>':''}`;dom.modelChecklist.appendChild(label)}const chips=[];if(base)chips.push(`<span class="model-chip model-chip-locked" title="Основная модель: ${escapeHtml(base)}">${modelAvailabilityDotHtml(base)}<span class="model-id-full">${escapeHtml(base)}</span><small>основная</small></span>`);for(const m of extraSelected){chips.push(`<span class="model-chip" title="${escapeHtml(m)}">${modelAvailabilityDotHtml(m)}<span class="model-id-full">${escapeHtml(m)}</span><button class="chip-remove" type="button" data-compare-remove="${escapeHtml(m)}" aria-label="Убрать ${escapeHtml(m)} из сравнения">×</button></span>`)}dom.compareModelChips.innerHTML=chips.join('');updateModelAvailabilityPanel(state.models)}

// UX overrides for model pickers and request modes.
const OPERATION_LABELS={chat:'\u0427\u0430\u0442',image:'\u0418\u0437\u043e\u0431\u0440\u0430\u0436\u0435\u043d\u0438\u0435',embeddings:'\u0412\u0435\u043a\u0442\u043e\u0440\u044b'};
const OPERATION_HELP={chat:'Обычный ответ модели в текущий чат. Потоковый режим управляется переключателем ниже.',image:'Режим Image отправит запрос в /images/generations. Размер и количество изображения отправляются явно как size и n.',embeddings:'Режим Embeddings отправит текст в /embeddings. Текст файлов можно включить прямо здесь, если нужны векторы по вложениям.'};
function formatTemperatureValue(value){return`${Number(value||0).toFixed(2)}°`}
function topModelSearchValue(){return String(dom.topModelSearchInput?.value||'').trim().toLowerCase()}
function stableDomId(value){let h=0;for(const ch of String(value||'')){h=((h<<5)-h+ch.charCodeAt(0))|0}return Math.abs(h).toString(36)}
function modelOptionId(prefix,model){return`${prefix}-${stableDomId(model)}`}
function ensureModelAvailabilityState(){if(!state.modelAvailability||typeof state.modelAvailability!=='object')state.modelAvailability={providerKey:'',checkedAt:'',checking:false,items:{},runId:0};if(!state.modelAvailability.items||typeof state.modelAvailability.items!=='object')state.modelAvailability.items={};return state.modelAvailability}
function modelAvailabilityProviderKey(settings=readSettingsSnapshot()){return`${normalizeBaseUrl(settings.baseUrl||'')}|${typeof catalogProfileId==='function'?catalogProfileId(settings):state.currentProfileId||'default'}|${typeof normalizeOperationMode==='function'?normalizeOperationMode(settings.operationMode||getOperationMode()):settings.operationMode||getOperationMode()}`}
function modelCheckCacheKey(settingsOrModel,modelId='',operation='chat'){const s=typeof settingsOrModel==='string'?{baseUrl:dom?.baseUrl?.value||'',modelId:settingsOrModel,operationMode:operation}:settingsOrModel||{};const model=String(modelId||s.modelId||'').trim();const op=normalizeOperationMode?normalizeOperationMode(operation||s.operationMode||getOperationMode()):operation||s.operationMode||getOperationMode();const profile=String(s.profileId||state.currentProfileId||'default').trim()||'default';return`${normalizeBaseUrl(s.baseUrl||'')}|${profile}|${model}|${op}`}
function modelCheckAuthFingerprint(settings){return typeof modelAuthFingerprint==='function'?modelAuthFingerprint(settings):''}
function modelCheckAuthMatches(item,settings){return Boolean(item)&&String(item.authFingerprint||'')===modelCheckAuthFingerprint(settings)}
function ensureModelCheckCache(){if(!state.modelCheckCache||typeof state.modelCheckCache!=='object')state.modelCheckCache={};return state.modelCheckCache}
function setModelCheckCache(settings,modelId,operation,item){const key=modelCheckCacheKey(settings,modelId,operation);const raw={...item,authFingerprint:modelCheckAuthFingerprint(settings),baseUrl:normalizeBaseUrl(settings.baseUrl||''),profileId:String(settings.profileId||state.currentProfileId||'default'),modelId:String(modelId||settings.modelId||'').trim(),operation:normalizeOperationMode?normalizeOperationMode(operation):operation,checkedAt:item.checkedAt||nowIso()};const clean=typeof sanitizeModelCheckCacheEntryForRuntime==='function'?sanitizeModelCheckCacheEntryForRuntime(key,raw):raw;if(!clean)return null;ensureModelCheckCache()[key]=clean;return ensureModelCheckCache()[key]}
function getModelCheckCache(settings,modelId,operation){const item=ensureModelCheckCache()[modelCheckCacheKey(settings,modelId,operation)]||null;return modelCheckAuthMatches(item,settings)?item:null}
function resetModelAvailability(models=[],settings=readSettingsSnapshot()){const st=ensureModelAvailabilityState();st.providerKey=modelAvailabilityProviderKey(settings);st.checkedAt=nowIso();st.checking=false;st.items={};const op=normalizeOperationMode?normalizeOperationMode(settings.operationMode||getOperationMode()):settings.operationMode||getOperationMode();for(const model of models){const id=String(model||'').trim();if(id)st.items[id]=getModelCheckCache(settings,id,op)||{status:'unknown',message:'Доступность ещё не проверялась.',checkedAt:'',source:'manual',operation:op}}return st}
function invalidateModelAvailability(){const st=ensureModelAvailabilityState();st.providerKey='';st.checkedAt='';st.checking=false;st.items={};if(state.models?.length)renderModelOptions(state.models)}
function modelAvailabilityFor(model){const s=readSettingsSnapshot();const op=normalizeOperationMode?normalizeOperationMode(s.operationMode||getOperationMode()):s.operationMode||getOperationMode();const cached=getModelCheckCache(s,String(model||'').trim(),op);if(cached)return cached;const st=ensureModelAvailabilityState();const item=st.providerKey===modelAvailabilityProviderKey(s)?st.items[String(model||'').trim()]:null;return item||{status:'unknown',message:'Доступность проверяется только для текущей модели/режима или выбранных моделей сравнения.',operation:op}}
function modelAvailabilityText(item){return{ok:'Доступна',failed:'Недоступна',checking:'Проверяется',unknown:'Не проверялась',warn:'Не подтверждена',timeout:'Таймаут'}[item?.status]||'Не проверялась'}
function modelAvailabilityFullLabel(item){return{ok:'Модель доступна',failed:'Модель недоступна',checking:'Проверяется',unknown:'Не проверялась',warn:'Совместимость не подтверждена',timeout:'Таймаут проверки'}[item?.status]||'Не проверялась'}
function modelAvailabilityDotHtml(model){const item=modelAvailabilityFor(model);const label=modelAvailabilityFullLabel(item);return`<span class="model-availability-dot ${escapeHtml(item.status||'unknown')}" title="${escapeHtml(item.message||label)}" aria-label="${escapeHtml(label)}"></span>`}
function selectedModelCheckHtml(){return'<svg class="model-selected-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" role="img" aria-label="Текущая модель" focusable="false"><path d="m3 8 3 3 7-7"/></svg>'}
function formatAvailabilityCheckedAt(value){if(!value)return'нет данных';const d=new Date(value);if(Number.isNaN(d.getTime()))return'нет данных';return d.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}
function availabilitySummaryForModels(models){const s=readSettingsSnapshot(),op=normalizeOperationMode(s.operationMode||getOperationMode()),fingerprint=modelCheckAuthFingerprint(s),prefix=`${normalizeBaseUrl(s.baseUrl||'')}|${s.profileId||state.currentProfileId||'default'}|`,cache=ensureModelCheckCache(),st=ensureModelAvailabilityState(),items=st.providerKey===modelAvailabilityProviderKey(s)?st.items:{};const result={total:models.length,ok:0,failed:0,warn:0,unknown:0,checkedAt:''};for(const id of models){const stored=cache[`${prefix}${id}|${op}`];const item=(stored&&stored.authFingerprint===fingerprint?stored:items[id])||{};if(item.status==='ok')result.ok++;else if(item.status==='failed'||item.status==='timeout')result.failed++;else if(item.status==='warn'||item.status==='checking')result.warn++;else result.unknown++;if(item.checkedAt>result.checkedAt)result.checkedAt=item.checkedAt}return result}
function updateModelAvailabilityPanel(models=state.models){const cur=dom.modelInput?.value?.trim()||'';const all=uniqueModelsWithCurrent(models,cur);const summary=availabilitySummaryForModels(all);if(dom.modelAvailabilitySummary)dom.modelAvailabilitySummary.textContent=`Доступность: ${summary.ok} доступно, ${summary.failed} недоступно, ${summary.unknown} не проверялось${summary.warn?`, ${summary.warn} требует внимания`:''}.`;if(dom.modelAvailabilityLastChecked)dom.modelAvailabilityLastChecked.textContent=`Последняя проверка: ${formatAvailabilityCheckedAt(summary.checkedAt)}`;if(dom.checkSelectedModelsBtn){const targets=selectedModelsForAvailabilityCheck();dom.checkSelectedModelsBtn.dataset.checkModels=targets.join('|');dom.checkSelectedModelsBtn.disabled=!targets.length||(typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending());dom.checkSelectedModelsBtn.title=targets.length?`Проверить: ${targets.join(', ')}`:'Выберите модель'}}
function updateModelAvailabilityStatusText(){const st=ensureModelAvailabilityState();const values=Object.values(st.items||{});const ok=values.filter(x=>x.status==='ok').length,failed=values.filter(x=>x.status==='failed').length,timeout=values.filter(x=>x.status==='timeout').length,warn=values.filter(x=>x.status==='warn').length,checking=values.filter(x=>x.status==='checking').length,unknown=values.filter(x=>!x.status||x.status==='unknown').length;updateModelAvailabilityPanel();if(checking){setModelSearchStatus(`Проверяю доступность: ${ok+failed+timeout+warn} из ${values.length}. Доступна ${ok}, недоступна ${failed+timeout}, не проверялась ${unknown}.`);return}if(values.length)setModelSearchStatus(`Доступность: ${ok} доступна, ${failed+timeout} недоступна, ${warn} без подтверждения, ${unknown} не проверялась.`)}
async function checkSelectedModelsAvailability(){if(ensureModelAvailabilityState().checking){cancelModelCatalogActions();return}if(!(await confirmDialog('Проверить модель?','Короткий запрос модели может расходовать квоту или средства провайдера. Продолжить?','Проверить')))return;if(typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending())return;const settings=readSettingsSnapshot();const targets=selectedModelsForAvailabilityCheck(settings);if(!targets.length){toast('Выберите модель для проверки.','warn');return}if(dom.checkSelectedModelsBtn)dom.checkSelectedModelsBtn.disabled=true;const action=beginModelCatalogAction(dom.checkSelectedModelsBtn,'Отменить проверку');try{await checkModelAvailabilityOnce(targets,settings,{source:'selected',signal:action.controller.signal})}finally{finishModelCatalogAction(dom.checkSelectedModelsBtn,action,'Проверить выбранные');updateModelAvailabilityPanel(state.models)}}
async function checkModelAvailabilityOnce(models,settings=readSettingsSnapshot(),{source='manual',operation=null,signal=null}={}){const op=typeof normalizeOperationMode==='function'?normalizeOperationMode(operation||settings.operationMode||getOperationMode()):operation||settings.operationMode||getOperationMode();const list=uniqueModelsWithCurrent(models,'').filter(Boolean);if(!list.length)return;const scopedSettings={...settings,operationMode:op};const st=resetModelAvailability(list,scopedSettings);const runId=(st.runId||0)+1;st.runId=runId;st.checking=true;for(const model of list){const cached=getModelCheckCache(scopedSettings,model,op);st.items[model]=cached||{status:'checking',message:'Идёт проверка доступности для выбранного режима.',checkedAt:'',source,operation:op};if(cached)continue;setModelCheckCache(scopedSettings,model,op,st.items[model])}setAppStatus('checking','Проверка доступности моделей…');renderModelOptions(state.models);updateModelAvailabilityStatusText();const queue=list.filter(model=>{const cached=getModelCheckCache(scopedSettings,model,op);return!cached||cached.status==='checking'});const workerCount=Math.min(op==='chat'?3:1,queue.length);const worker=async()=>{while(queue.length){if(signal?.aborted)break;const model=queue.shift();try{const result=await requestModelAvailability(model,scopedSettings,op,{signal});const status=result.status||'ok';const message=status==='warn'?'Автопроверка image не запускает платную генерацию. Совместимость неизвестна.':'Модель приняла короткий проверочный запрос.';const live=ensureModelAvailabilityState();if(live.runId!==runId)return;const item=setModelCheckCache(scopedSettings,model,op,{status,message,checkedAt:nowIso(),source,operation:op,reason:result.reason||''});live.items[model]=item}catch(e){const n=normalizeThrown(e,model);const live=ensureModelAvailabilityState();if(live.runId!==runId)return;const status=n.kind==='operation_unsupported'?'failed':n.kind==='timeout'?'timeout':(n.status===400||n.status===422||n.kind==='abort'?'warn':'failed');const item=setModelCheckCache(scopedSettings,model,op,{status,message:n.status?`HTTP ${n.status}`:(n.message||'Проверка не прошла.'),checkedAt:nowIso(),source,operation:op,kind:n.kind});live.items[model]=item}renderModelOptions(state.models);updateModelAvailabilityStatusText()}};if(workerCount>0)await Promise.all(Array.from({length:workerCount},worker));if(st.runId===runId){st.checking=false;st.checkedAt=nowIso();renderModelOptions(state.models);updateModelAvailabilityStatusText();setAppStatus('ready','Доступность моделей проверена')}}
function modelCapabilityText(modelId){const caps=providerAdapter()?.inferModelCapabilities?providerAdapter().inferModelCapabilities({baseUrl:dom.baseUrl?.value||'',modelId}):{chat:true,image:false,embeddings:false};const parts=[];if(caps.chat)parts.push('чат');if(caps.image)parts.push('изображения');if(caps.embeddings)parts.push('векторы');return parts.length?parts.join(' · '):'возможности уточняются'}
function optionListHtml(models,current,prefix='model-search-option'){if(dom.modelSearchStatus&&prefix==='model-search-option'){const q=modelSearchValue();const st=ensureModelAvailabilityState();const hasAvailability=st.providerKey===modelAvailabilityProviderKey()&&Object.values(st.items||{}).some(x=>x.status&&x.status!=='unknown');if(hasAvailability&&!q)updateModelAvailabilityStatusText();else dom.modelSearchStatus.textContent=models.length?(q?`Показано ${models.length} совпадений.`:`Актуальных моделей: ${models.length}. Точный API ID используется при запросе.`):'Актуальные модели не загружены. Обновите список или введите Model ID вручную.'}if(!models.length)return'<div class="model-search-empty">Актуальных моделей нет</div>';const hasCurrent=models.includes(current);return models.map((m,i)=>{const selected=m===current;const active=selected||(!hasCurrent&&i===0);const displayName=modelDisplayName(m);const ariaName=displayName?`${m}, ${displayName}`:m;return`<button id="${modelOptionId(prefix,m)}" class="model-search-option${active?' active':''}" type="button" role="option" data-model-pick="${escapeHtml(m)}" aria-selected="${selected?'true':'false'}" aria-label="${escapeHtml(`${ariaName}: ${modelCapabilityText(m)}`)}"><span class="model-option-main"><span class="model-option-title"><span class="model-option-copy"><span class="model-option-text model-id-full" title="${escapeHtml(m)}">${escapeHtml(m)}</span>${displayName?`<small class="model-display-name">${escapeHtml(displayName)}</small>`:''}</span>${selected?selectedModelCheckHtml():''}</span><span class="model-option-meta"><small class="model-capabilities">${escapeHtml(modelCapabilityText(m))}</small></span></span></button>`}).join('')}
function hideTopModelSearchResults(){if(dom.topModelSearchResults)dom.topModelSearchResults.hidden=true;if(dom.topModelSearchInput){dom.topModelSearchInput.setAttribute('aria-expanded','false');dom.topModelSearchInput.removeAttribute('aria-activedescendant')}}function updatePickerActiveDescendant(container){const active=container?.querySelector('[data-model-pick].active')||container?.querySelector('[data-model-pick]');const input=container===dom.topModelSearchResults?dom.topModelSearchInput:(container===dom.modelSearchResults?dom.modelSearchInput:null);if(!input)return;if(active?.id)input.setAttribute('aria-activedescendant',active.id);else input.removeAttribute('aria-activedescendant')}
function setPickerActive(container,index){const buttons=[...(container?.querySelectorAll('[data-model-pick]')||[])];if(!buttons.length)return;const next=(index+buttons.length)%buttons.length;buttons.forEach((button,i)=>button.classList.toggle('active',i===next));updatePickerActiveDescendant(container);buttons[next].scrollIntoView({block:'nearest'})}
function pickActiveModel(container){const button=container?.querySelector('[data-model-pick].active')||container?.querySelector('[data-model-pick]');if(button)selectModelById(button.dataset.modelPick)}
function handleModelPickerKeydown(event,container){if(typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending())return false;if(event.key==='Escape'&&container===dom.topModelSearchResults&&!container.hidden){event.preventDefault();event.stopPropagation();hideTopModelSearchResults();return true}const buttons=[...(container?.querySelectorAll('[data-model-pick]')||[])];if(!buttons.length)return;const index=Math.max(0,buttons.findIndex(button=>button.classList.contains('active')));if(event.key==='ArrowDown'){event.preventDefault();setPickerActive(container,index+1)}else if(event.key==='ArrowUp'){event.preventDefault();setPickerActive(container,index-1)}else if(event.key==='Enter'){event.preventDefault();pickActiveModel(container)}return true}
function selectModelById(modelId){if(typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending())return false;const v=String(modelId||'').trim();if(!v)return false;captureConnectionProfilePendingSave();dom.modelInput.value=v;syncModelSelectToInput();if(dom.settingsPanel?.classList.contains('open'))renderModelPickerSurface('settings',{current:v});if(!dom.topModelSearchResults?.hidden)renderModelPickerSurface('top',{current:v});saveSettingsToCurrentChat();updateTopMeta();renderCompareSelection();updatePayloadIndicator();updateCapabilityUi();return true}
function formatCapabilities(caps){const parts=[];if(caps.chat)parts.push('\u0427\u0430\u0442');if(caps.image)parts.push('\u0418\u0437\u043e\u0431\u0440.');if(caps.imageInput)parts.push('Vision');if(caps.embeddings)parts.push('\u0412\u0435\u043a\u0442\u043e\u0440\u044b');return parts.length?parts.join(' + '):'\u041d\u0435\u044f\u0441\u043d\u043e'}
function renderOperationHelp(mode){if(dom.operationModeHelp)dom.operationModeHelp.textContent=OPERATION_HELP[mode]||OPERATION_HELP.chat}
function syncWebSearchControls(source=null){const quick=document.getElementById('webSearchQuickToggle');const controls=[dom.webSearchToggle,quick].filter(Boolean);if(!controls.length)return;const checked=source?Boolean(source.checked):Boolean(dom.webSearchToggle?.checked);controls.forEach(control=>{if(control!==source)control.checked=checked});const nonChat=getOperationMode()!=='chat',filesOnly=Boolean(dom.filesOnlyToggle?.checked),disabled=nonChat||filesOnly;controls.forEach(control=>{control.disabled=disabled;control.setAttribute('aria-disabled',String(disabled));control.closest('label')?.classList.toggle('is-disabled',disabled)});const status=document.getElementById('webSearchQuickToggleStatus');if(status){const search=typeof webSearchStatusSnapshot==='function'?webSearchStatusSnapshot():null;const current=search?.chatId===state.currentChatId?search:null;const outcome=!disabled&&checked?current?.status:'';const labels={searching:'Ищу в интернете…',ready:`Найдено: ${Number(current?.resultCount)||0}`,no_results:'Ничего не найдено',error:'Ошибка поиска'};const unavailable=nonChat&&filesOnly?'Выберите «Чат» и отключите «Только по файлам» в настройках':nonChat?'Выберите «Чат»':'Отключите «Только по файлам» в настройках';const statusKey=disabled?'unavailable':!checked?'disabled':labels[outcome]?outcome:'enabled';status.textContent=disabled?unavailable:!checked?'Выключен':labels[outcome]||'Включён';status.dataset.status=statusKey;status.classList.toggle('is-unavailable',disabled);status.classList.toggle('is-enabled',!disabled&&checked)}}
if(typeof window.addEventListener==='function')window.addEventListener('load',()=>syncWebSearchControls());
if(typeof applySettings==='function'){const applySettingsBase=applySettings;applySettings=function(...args){applySettingsBase(...args);syncWebSearchControls()}}
function renderOperationModeHint(support){if(!dom.operationModeHint)return;const s=readSettingsSnapshot();const mode=OPERATION_LABELS[s.operationMode]||s.operationMode;const model=s.modelId||'модель не выбрана';dom.operationModeHint.textContent=support.supported?`${mode}: модель «${model}» предположительно совместима; проверка запускается отдельно.`:`${mode}: ${operationUnsupportedText(s.operationMode,support)}`;dom.operationModeHint.className='operation-mode-hint '+(support.supported?'':'warn')}

function updateManualModelStatus(catalog){const value=String(dom.modelInput?.value||'').trim();const manual=Boolean(value)&&!catalog.includes(value);const status=document.querySelector('[data-manual-model-status]');if(status){status.hidden=!manual;status.textContent=manual?`Model ID «${value}» задан вручную и не входит в каталог.`:''}}
function removeModelAliases(container=document){for(const option of container.querySelectorAll?.('[data-model-pick]')||[]){option.querySelector('.model-display-name')?.remove();option.setAttribute('aria-label',option.dataset.modelPick||'')}}
setOperationMode=function(mode,{silent=false}={}){const next=['chat','image','embeddings'].includes(mode)?mode:'chat';state.operationMode=next;const radio=document.querySelector(`input[name="operationMode"][value="${next}"]`);if(radio)radio.checked=true;if(dom.imageOptions)dom.imageOptions.hidden=next!=='image';if(dom.embeddingsFilesToggleRow)dom.embeddingsFilesToggleRow.hidden=next!=='embeddings';renderOperationHelp(next);if(dom.messageInput){const meta={chat:{placeholder:'Сообщение...',label:'Введите сообщение'},image:{placeholder:'Опишите изображение...',label:'Запрос для генерации изображения'},embeddings:{placeholder:'Текст для векторов...',label:'Текст для векторов'}}[next]||{placeholder:'Сообщение...',label:'Введите сообщение'};dom.messageInput.placeholder=meta.placeholder;dom.messageInput.setAttribute('aria-label',meta.label)}if(!silent){saveSettingsToCurrentChat();saveDraft(state.currentChatId)}updateCapabilityUi();updateSendAvailability();updatePayloadIndicator()};
updateCapabilityUi=function(){if(!dom.modelCapabilityBadge&&!dom.capabilityGrid&&!dom.operationModeHint)return;const s=readSettingsSnapshot();const caps=getModelCapabilities(s);const support=getOperationSupport(s.operationMode,s);if(dom.modelCapabilityBadge){dom.modelCapabilityBadge.textContent=formatCapabilities(caps);dom.modelCapabilityBadge.className='model-capability-badge '+(support.supported?'ok':'warn')}if(dom.capabilityHelp){const vision=caps.imageInput===true?'vision on':caps.imageInput===false?'vision off':'vision ?';const override=s.modelCapabilitiesOverride&&Object.prototype.hasOwnProperty.call(s.modelCapabilitiesOverride,'imageInput')?' · override':'';dom.capabilityHelp.textContent='Оценка по названию модели; возможности не проверены'}if(dom.capabilityGrid){const modes=['chat','image','embeddings'];const visionClass=caps.imageInput===false?'warn':'';const visionLabel=caps.imageInput===true?'Предположительно':caps.imageInput===false?'Нет поддержки':'Не проверено';dom.capabilityGrid.innerHTML=modes.map(mode=>{const st=getOperationSupport(mode,s);return`<div class="capability-item ${st.supported?'':'warn'}"><span>${OPERATION_LABELS[mode]}</span><strong>${st.supported?'Не проверено':'Не поддерживается'}</strong></div>`}).join('')+`<div class="capability-item ${visionClass}"><span>Vision</span><strong>${visionLabel}</strong></div>`}renderOperationModeHint(support);if(dom.unsupportedNotice){dom.unsupportedNotice.textContent=support.supported?'':operationUnsupportedText(s.operationMode,support);dom.unsupportedNotice.classList.toggle('hidden',support.supported)}};

// =============================================================================
// PAYLOAD INDICATOR
// =============================================================================
function formatPayloadTokenCount(tokens){const value=Number(tokens)||0;if(value>=1000000)return`${Math.round(value/100000)/10}M`;if(value>=1000)return`${Math.round(value/100)/10}k`;return value.toLocaleString()}
function payloadIndicatorLabel(tokens,bytes,compactLabel){const parts=[`≈${formatPayloadTokenCount(tokens)} т`,bytesToHuman(bytes)];if(compactLabel)parts.push(compactLabel);return parts.join(' · ')}
function updatePayloadIndicator(){try{const draft=buildDraftChatForPayload();const s=settingsForTargetChat(draft);let payload;if(s.operationMode==='image'){payload={model:s.modelId,prompt:dom.messageInput?.value.trim()||'',size:dom.imageSizeSelect?.value||'1024x1024',n:parseInt(dom.imageCountInput?.value||'1',10)||1}}else if(s.operationMode==='embeddings'){const files=collectFileSources(draft);payload={model:s.modelId,input:buildEmbeddingInput(dom.messageInput?.value||'',files)}}else payload=buildPayload(draft,s,s.stream&&!s.compareMode);const bytes=estimatePayloadBytes(payload);const tokens=approxTokens(JSON.stringify(payload));const compactState=s.operationMode==='chat'?getCompactState(draft,s,{payloadTokens:tokens,payloadBytes:bytes}):null;const budgetDiag=s.operationMode==='chat'&&typeof payloadBudgetDiagnosticsForPayload==='function'?payloadBudgetDiagnosticsForPayload(payload):null;const budgetLabel=budgetDiag?.applied?(budgetDiag.visionPreserved?`бюджет · vision сохранён · −${Number(budgetDiag.savedTokens)||0}`:`бюджет · −${Number(budgetDiag.savedTokens)||0} ток.`):'';const compactLabel=compactState?compactState.label:'';const compactWarn=compactState?compactState.description:'';const fullLabel=`≈${tokens.toLocaleString()} токенов · ${bytesToHuman(bytes)} · ${s.operationMode}${compactLabel?` · ${compactLabel}`:''}${budgetLabel?` · ${budgetLabel}`:''}${compactWarn?` · ${compactWarn}`:''}`;dom.payloadIndicator.textContent=payloadIndicatorLabel(tokens,bytes,compactLabel||budgetLabel);dom.payloadIndicator.title=fullLabel;dom.payloadIndicator.setAttribute('aria-label',fullLabel);dom.payloadIndicator.classList.toggle('danger',compactState?.status==='recommended'||tokens>28000||bytes>MAX_PAYLOAD_CHARS*1.35);dom.payloadIndicator.classList.toggle('warn',(compactState?.status==='can-compact'||budgetDiag?.applied||tokens>18000||bytes>MAX_PAYLOAD_CHARS*.8)&&!(compactState?.status==='recommended'||tokens>28000||bytes>MAX_PAYLOAD_CHARS*1.35));const windowTokens=typeof compactModelWindow==='function'?compactModelWindow(s):DEFAULT_CONTEXT_WINDOW_TOKENS;const meter=contextWindowIndicatorState(s.operationMode,tokens,windowTokens,Number.isInteger(s.maxTokens)&&s.maxTokens>0?s.maxTokens:DEFAULT_RESPONSE_RESERVE_TOKENS);if(dom.contextWindowIndicator){dom.contextWindowIndicator.hidden=!meter;if(meter){dom.contextWindowIndicator.classList.toggle('over-limit',meter.overLimit);dom.contextWindowIndicator.style.setProperty('--context-window-progress',`${meter.percent}%`);const label=`\u0414\u043e\u0441\u0442\u0443\u043f\u043d\u044b\u0439 \u0431\u044e\u0434\u0436\u0435\u0442 \u0432\u0445\u043e\u0434\u0430: \u043e\u043a\u043e\u043b\u043e ${tokens.toLocaleString()} \u0438\u0437 ${meter.budgetTokens.toLocaleString()} \u0442\u043e\u043a\u0435\u043d\u043e\u0432 \u043f\u0440\u0438 \u043e\u043a\u043d\u0435 \u043c\u043e\u0434\u0435\u043b\u0438 ${windowTokens.toLocaleString()} (${meter.percent}%). \u041e\u0446\u0435\u043d\u043a\u0430 \u043f\u0440\u0438\u0431\u043b\u0438\u0437\u0438\u0442\u0435\u043b\u044c\u043d\u0430\u044f.${meter.budgetTokens===0?' \u0420\u0435\u0437\u0435\u0440\u0432 \u043e\u0442\u0432\u0435\u0442\u0430 \u0438 \u0441\u043b\u0443\u0436\u0435\u0431\u043d\u044b\u0439 \u0431\u044e\u0434\u0436\u0435\u0442 \u043d\u0435 \u043e\u0441\u0442\u0430\u0432\u043b\u044f\u0442 \u043c\u0435\u0441\u0442\u0430 \u0434\u043b\u044f \u0432\u0445\u043e\u0434\u0430.':''}`;if(dom.contextWindowTokens)dom.contextWindowTokens.textContent=`≈${formatPayloadTokenCount(tokens)} токенов · ≈${formatPayloadTokenCount(meter.budgetTokens)} токенов · ${meter.percent}%`;dom.contextWindowIndicator.setAttribute('aria-label',label);dom.contextWindowIndicator.title=label}}const budget=compactState?.budgetTokens||DEFAULT_CONTEXT_WINDOW_TOKENS;const pct=Math.min(100,Math.round((tokens/budget)*100));dom.tokenMeterFill.style.width=pct+'%';dom.tokenMeterFill.className='token-meter-fill'+(compactState?.status==='recommended'||pct>88?' danger':compactState?.status==='can-compact'||budgetDiag?.applied||pct>62?' warn':'');dom.tokenMeterText.textContent=`≈${tokens.toLocaleString()} токенов · ${bytesToHuman(bytes)} · ${s.operationMode}${compactLabel?` · ${compactLabel}`:''}${budgetLabel?` · ${budgetLabel}`:''}`}catch{dom.payloadIndicator.textContent='payload ?';dom.payloadIndicator.setAttribute('aria-label','payload неизвестен');dom.payloadIndicator.classList.add('warn')}}

function renderSemanticSearchStatus(status=typeof semanticSearchStatusSnapshot==='function'?semanticSearchStatusSnapshot():state.semanticSearchStatus){if(!dom.semanticSearchStatus)return;const enabled=dom.semanticSearchEnabled?.checked!==false;const s=enabled?(status||{}):{status:'disabled',message:'Умный поиск выключен. Поиск по словам доступен.'};for(const control of [dom.semanticEmbeddingModelInput,dom.semanticTopKInput,dom.semanticMaxIndexBatchInput,dom.semanticMaxProjectFilesInput,dom.semanticMaxBackgroundProjectFilesInput,dom.semanticMaxCacheRecordsInput,dom.semanticCheckBtn,dom.semanticProjectIndexBtn,dom.semanticProjectPauseBtn,dom.semanticProjectCancelBtn,dom.semanticProjectRetryBtn])if(control)control.disabled=!enabled||(s.status==='running'&&[dom.semanticProjectIndexBtn,dom.semanticProjectRetryBtn].includes(control));const parts=[];if(s.model)parts.push(s.model);if(Number.isFinite(Number(s.selectedCount)))parts.push(`selected ${Number(s.selectedCount)||0}`);if(Number(s.supportingContextCount)>0)parts.push(`support ${Number(s.supportingContextCount)}`);if(Number.isFinite(Number(s.reusedCount)))parts.push(`reuse ${Number(s.reusedCount)||0}`);if(Number.isFinite(Number(s.indexedCount)))parts.push(`new ${Number(s.indexedCount)||0}`);if(Number.isFinite(Number(s.pendingCount))&&Number(s.pendingCount)>0)parts.push(`pending ${Number(s.pendingCount)}`);if(Number.isFinite(Number(s.progress)))parts.push(`${Number(s.progress)}%`);if(Number(s.skippedByBatchCount)>0)parts.push(`queued ${Number(s.skippedByBatchCount)}`);if(Number(s.cache?.evictedCount)>0)parts.push(`evicted ${Number(s.cache.evictedCount)}`);const prefix={disabled:'Выключено',ready:'Готово',running:'Готовлю',paused:'Пауза',cancelled:'Отменено',error:'Ошибка',fallback:'Fallback',empty:'Пусто',unavailable:'Недоступно',skipped:'Пропущено',idle:'Ожидает'}[s.status]||'Semantic';dom.semanticSearchStatus.textContent=`${prefix}: ${s.message||'нет данных'}${parts.length?' · '+parts.join(' · '):''}`;dom.semanticSearchStatus.dataset.status=s.status||'idle'}
let semanticEmbeddingCheckController=null;
async function checkSemanticEmbeddingModel(){const settings=readSettingsSnapshot();if(settings.semanticSearchEnabled===false)return;const model=String(settings.semanticEmbeddingModelId||'').trim();if(!model){toast('Укажите embedding model для семантического поиска.','warn');return}semanticEmbeddingCheckController?.abort();const controller=new AbortController();semanticEmbeddingCheckController=controller;if(dom.semanticCheckBtn)dom.semanticCheckBtn.disabled=true;try{await checkModelAvailabilityOnce([model],{...settings,modelId:model,operationMode:'embeddings'},{source:'semantic',operation:'embeddings',signal:controller.signal});if(!controller.signal.aborted&&semanticEmbeddingCheckController===controller&&dom.semanticSearchEnabled?.checked!==false)toast('Embedding model проверена через /embeddings.','success')}catch(error){const normalized=typeof normalizeThrown==='function'?normalizeThrown(error,'semantic embeddings check'):error;if(!controller.signal.aborted&&normalized?.kind!=='abort')throw error}finally{if(semanticEmbeddingCheckController===controller)semanticEmbeddingCheckController=null;if(dom.semanticCheckBtn)dom.semanticCheckBtn.disabled=dom.semanticSearchEnabled?.checked===false;renderSemanticSearchStatus()}}
async function runSemanticProjectIndexFromUi(){if(readSettingsSnapshot().semanticSearchEnabled===false)return;const chat=getCurrentChat();if(!chat){toast('Нет текущего чата для индекса проекта.','warn');return}if(dom.semanticProjectIndexBtn)dom.semanticProjectIndexBtn.disabled=true;try{await startSemanticProjectIndex(chat,readSettingsSnapshot());const status=semanticSearchStatusSnapshot();if(dom.semanticSearchEnabled?.checked!==false&&status.status==='ready')toast('Фоновый semantic index проекта обновлен.','success')}finally{if(dom.semanticProjectIndexBtn)dom.semanticProjectIndexBtn.disabled=false;renderSemanticSearchStatus()}}

// =============================================================================
// EXPORT / IMPORT
// =============================================================================
function workspaceSnapshot(){return{chats:state.chats,projects:state.projects,profiles:state.profiles,promptProfiles:state.promptProfiles,agents:state.agents,personas:state.personas,files:state.fileRegistry,projectMemories:state.projectMemories,compactionSettings:state.compactionSettings,globalSystemPrompt:state.globalSystemPrompt,globalSystemPromptEnabled:state.globalSystemPromptEnabled,activeAgentId:state.activeAgentId,activePersonaId:state.activePersonaId,currentChatId:state.currentChatId,currentProfileId:state.currentProfileId,activeProjectId:state.activeProjectId,theme:state.theme,themePreference:state.themePreference,localUser:state.localUser}}
const buildWorkspaceBackupForExport=typeof buildBackupPayload==='function'?(workspace)=>buildBackupPayload(workspace,readSettingsSnapshot()):null;
const buildWorkspaceBackupWithDocumentsForExport=typeof buildBackupPayloadWithDocuments==='function'?(workspace)=>buildBackupPayloadWithDocuments(workspace,readSettingsSnapshot()):null;
const normalizeWorkspaceBackupForImport=typeof normalizeWorkspaceBackup==='function'?normalizeWorkspaceBackup:null;
const replaceWorkspaceAtomicallyForImport=typeof replaceWorkspaceAtomically==='function'?replaceWorkspaceAtomically:null;
const exportImportController=window.LocalChatAI.viewExportImport.createExportImportController({getCurrentChat,downloadText,safeFilename,nowIso,appVersion:APP_VERSION,sanitizeSettingsForStorage,readSettingsSnapshot,clone,toast,uid,defaultSettings:DEFAULT_SETTINGS,state,normalizeChatDraft,rebuildChatSearchText,saveDraft,applySettings,restoreDraft,renderAll,persistChat,persistMeta,projectName,bytesToHuman,confirmDialog,getWorkspace:workspaceSnapshot,buildWorkspaceBackup:buildWorkspaceBackupForExport,buildWorkspaceBackupWithDocuments:buildWorkspaceBackupWithDocumentsForExport,normalizeWorkspaceBackup:normalizeWorkspaceBackupForImport,replaceWorkspaceAtomically:replaceWorkspaceAtomicallyForImport,onSnapshotChange:()=>renderLocalSnapshotPanel()});
function saveLocalWorkspaceSnapshot(options){return exportImportController.saveWorkspaceSnapshotToDisk(options)}
function refreshLocalWorkspaceSnapshots(options){return exportImportController.listWorkspaceSnapshots(options)}
function restoreLocalWorkspaceSnapshot(name){return exportImportController.restoreWorkspaceSnapshot(name)}
function scheduleAutoWorkspaceSnapshot(){return exportImportController.scheduleAutoWorkspaceSnapshot()}
function formatSnapshotMoment(value){const time=Number(value)||0;if(!time)return '';try{return new Date(time).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'})}catch{return new Date(time).toISOString()}}
function formatSnapshotSavedAt(value){const parsed=Date.parse(String(value||''));return Number.isFinite(parsed)?formatSnapshotMoment(parsed):String(value||'')}
function renderLocalSnapshotPanel(){const runtime=exportImportController.workspaceSnapshotRuntime();if(dom.autoSnapshotToggle&&dom.autoSnapshotToggle.checked!==runtime.autoEnabled)dom.autoSnapshotToggle.checked=runtime.autoEnabled;if(dom.localSnapshotBadge){const badge=runtime.available===false?'нет доступа':runtime.backups.length?`копий: ${runtime.backups.length}`:'копий нет';dom.localSnapshotBadge.textContent=badge}
if(dom.localSnapshotSelect){const previous=dom.localSnapshotSelect.value;dom.localSnapshotSelect.innerHTML='';if(!runtime.backups.length){const empty=document.createElement('option');empty.value='';empty.textContent='— копий нет —';dom.localSnapshotSelect.appendChild(empty)}else{for(const item of runtime.backups){const option=document.createElement('option');option.value=item.name;option.textContent=`${formatSnapshotSavedAt(item.savedAt)} · ${bytesToHuman(Number(item.bytes)||0)}`;dom.localSnapshotSelect.appendChild(option)}}
if(previous&&runtime.backups.some(item=>item.name===previous))dom.localSnapshotSelect.value=previous}
if(dom.restoreLocalSnapshotBtn)dom.restoreLocalSnapshotBtn.disabled=!runtime.backups.length;if(dom.saveLocalSnapshotBtn)dom.saveLocalSnapshotBtn.disabled=Boolean(runtime.inFlight);if(dom.localSnapshotStatus){let text;if(runtime.recoveryBlocked)text=runtime.recoveryResolving?'Ожидаю решения о восстановлении. Автокопирование остановлено.':'Автокопирование остановлено: проверьте или восстановите локальные копии. Ручное сохранение запросит подтверждение.';else if(runtime.available===false)text=`Локальные копии недоступны: ${runtime.lastError||'сервер не ответил'}`;else if(runtime.inFlight)text='Сохраняю копию…';else if(runtime.lastSavedAtMs)text=`Последняя копия: ${formatSnapshotMoment(runtime.lastSavedAtMs)}${runtime.retention?`. Хранится последних копий: ${runtime.retention}`:''}`;else if(runtime.backups.length)text=`Последняя копия на диске: ${formatSnapshotSavedAt(runtime.backups[0].savedAt)}${runtime.retention?`. Хранится последних копий: ${runtime.retention}`:''}`;else text='Копий пока нет. Сохраните первую, чтобы данные можно было восстановить.';dom.localSnapshotStatus.textContent=text}}
function exportCurrentChat(){return exportImportController.exportCurrentChat()}
function findImportedChat(raw){return exportImportController.findImportedChat(raw)}
function normalizeImportedMessage(m){return exportImportController.normalizeImportedMessage(m)}
function normalizeImportedChat(raw){return exportImportController.normalizeImportedChat(raw)}
function importJsonChat(file){return exportImportController.importJsonChat(file)}
function exportWorkspace(){return exportImportController.exportWorkspace()}
function importWorkspace(file){return exportImportController.importWorkspace(file)}
function chatToMarkdown(c){return exportImportController.chatToMarkdown(c)}
function exportCurrentChatMarkdown(){exportImportController.exportCurrentChatMarkdown()}

// === ФИЧА 1: ТЕГИ ДЛЯ ЧАТОВ ===
function normalizeChatTags(tags){const seen=new Set();const out=[];for(const raw of tags||[]){const tag=String(raw||'').trim().replace(/\s+/g,' ').slice(0,32);const key=tag.toLowerCase();if(!tag||seen.has(key))continue;seen.add(key);out.push(tag)}return out.slice(0,24)}
function chatTagHue(tag){let h=0;for(const ch of String(tag||''))h=((h<<5)-h+ch.charCodeAt(0))|0;return Math.abs(h)%360}
function chatTagStyle(tag){return`--tag-color:hsl(${chatTagHue(tag)},55%,45%)`}
function allChatTags(){const seen=new Map();for(const c of state.chats||[])for(const tag of c.tags||[])if(!seen.has(String(tag).toLowerCase()))seen.set(String(tag).toLowerCase(),tag);return[...seen.values()].sort((a,b)=>a.localeCompare(b,'ru',{sensitivity:'base'}))}
function setChatTags(chatId,tags){const chat=getChat(chatId);if(!chat)return;chat.tags=normalizeChatTags(tags);chat.updatedAt=nowIso();markChatSearchDirty(chat);schedulePersist(chat.id);renderChatTagFilterBar();renderChatTagsEditor();renderChatList();updateCurrentHeader()}
function renderChatTagFilterBar(){if(!dom.chatTagFilterBar)return;const tags=allChatTags();const active=state.activeTagFilter||'';if(!tags.length){dom.chatTagFilterBar.innerHTML='';dom.chatTagFilterBar.classList.add('hidden');return}dom.chatTagFilterBar.classList.remove('hidden');dom.chatTagFilterBar.innerHTML=['<button class="tag-pill tag-pill-all'+(!active?' active':'')+'" type="button" data-tag-filter="">Все</button>',...tags.map(tag=>`<button class="tag-pill${tag===active?' active':''}" type="button" data-tag-filter="${escapeHtml(tag)}" style="${chatTagStyle(tag)}">${escapeHtml(tag)}</button>`)].join('')}
function renderChatTagsEditor(){if(!dom.chatTagEditor||!dom.chatTagChipRow)return;const chat=getCurrentChat();const tags=chat?.tags||[];dom.chatTagChipRow.innerHTML=tags.length?tags.map(tag=>`<span class="chat-tag-chip" style="${chatTagStyle(tag)}"><span>${escapeHtml(tag)}</span><button type="button" data-remove-chat-tag="${escapeHtml(tag)}" aria-label="Удалить тег ${escapeHtml(tag)}">×</button></span>`).join(''):'<span class="chat-tag-empty">Тегов нет</span>'}
function toggleChatTagEditor(force){if(!dom.chatTagEditor)return;const open=typeof force==='boolean'?force:dom.chatTagEditor.classList.contains('hidden');dom.chatTagEditor.classList.toggle('hidden',!open);if(open){renderChatTagsEditor();setTimeout(()=>dom.chatTagInput?.focus({preventScroll:true}),0)}}
const featureBaseOpenChatMenu=typeof openChatMenu==='function'?openChatMenu:null;
if(featureBaseOpenChatMenu){openChatMenu=function(chatId,btn){featureBaseOpenChatMenu(chatId,btn);const dd=dom.chatMenuDropdown;if(!dd)return;const safeChatId=escapeHtml(chatId);const items=[];if(!dd.querySelector('[data-action="tags"]'))items.push(`<button class="chat-menu-item" role="menuitem" data-action="tags" data-chat-menu-action="tags" data-chat-id="${safeChatId}">Теги</button>`);if(!items.length)return;const sep=document.createElement('div');sep.className='chat-menu-sep';dd.insertBefore(sep,dd.lastElementChild);sep.insertAdjacentHTML('afterend',items.join(''));if(typeof positionChatMenu==='function'&&btn)positionChatMenu(dd,btn)}}

// === ФИЧА 2: ГЛОБАЛЬНЫЙ ДЕФОЛТНЫЙ СИСТЕМНЫЙ ПРОМПТ ===
function defaultGlobalSystemPrompt(){return state.globalSystemPrompt||DEFAULT_SETTINGS.systemPrompt||'Ты полезный ассистент. Отвечай точно, структурированно и без выдуманных фактов.'}
function updateGlobalSystemPromptUi(){if(dom.globalSystemPrompt&&!dom.globalSystemPrompt.matches(':focus'))dom.globalSystemPrompt.value=defaultGlobalSystemPrompt();if(dom.systemPromptDefaultStatus){const same=String(dom.systemPrompt?.value||'').trim()===String(defaultGlobalSystemPrompt()).trim();dom.systemPromptDefaultStatus.textContent=same?'✓ Глобальный':'• Переопределён';dom.systemPromptDefaultStatus.classList.toggle('overridden',!same)}}

// === ФИЧА 3: PERSONA ===
function normalizePersona(raw={}){const ts=nowIso();return{id:String(raw.id||uid('persona')),name:String(raw.name||'Ассистент').trim().slice(0,80)||'Ассистент',emoji:String(raw.emoji||'🤖').trim().slice(0,4)||'🤖',systemPrompt:String(raw.systemPrompt||''),temperature:clamp(raw.temperature??0.2,0,2),maxTokens:Number.isInteger(raw.maxTokens)?raw.maxTokens:null,memoryNotes:String(raw.memoryNotes||''),createdAt:raw.createdAt||ts,updatedAt:raw.updatedAt||ts}}
function ensurePersonas(){if(!Array.isArray(state.personas))state.personas=[];return state.personas}
function createPersona(data){const p=normalizePersona(data);ensurePersonas().push(p);persistMeta().catch(console.warn);renderPersonaPanel();return p}
function updatePersona(id,patch){const list=ensurePersonas();const idx=list.findIndex(p=>p.id===id);if(idx<0)return null;list[idx]=normalizePersona({...list[idx],...(patch||{}),id,updatedAt:nowIso()});persistMeta().catch(console.warn);renderPersonaPanel();if(state.activePersonaId===id)setActivePersona(id);return list[idx]}
function deletePersona(id){state.personas=ensurePersonas().filter(p=>p.id!==id);if(state.activePersonaId===id)state.activePersonaId=null;persistMeta().catch(console.warn);renderPersonaPanel();updateTopMeta()}
function getActivePersona(){return ensurePersonas().find(p=>p.id===state.activePersonaId)||null}
function setActivePersona(id){const p=ensurePersonas().find(x=>x.id===id)||null;state.activePersonaId=p?p.id:null;if(p){const s=readSettingsSnapshot();const prompt=String(p.systemPrompt||'').trim();const patch={...s,temperature:p.temperature,maxTokens:p.maxTokens??s.maxTokens};if(prompt){patch.systemPrompt=prompt;patch.systemPromptEnabled=true}applySettings(patch,{keepApiKey:true});saveSettingsToCurrentChat()}persistMeta().catch(console.warn);renderPersonaPanel();updateTopMeta();return p}
function renderAgentPersonaControl(selectedId=state.activePersonaId){const select=dom.agentPersonaSelect||$('agentPersonaSelect');if(!select)return;const summary=dom.agentPersonaSummary||$('agentPersonaSummary'),editBtn=dom.agentPersonaEditBtn||$('agentPersonaEditBtn'),resetBtn=dom.agentPersonaResetBtn||$('agentPersonaResetBtn'),deleteBtn=dom.agentPersonaDeleteBtn||$('agentPersonaDeleteBtn');const list=ensurePersonas();const selected=list.find(p=>p.id===selectedId)||null;select.innerHTML=['<option value="">Без личности</option>',...list.map(p=>`<option value="${escapeHtml(p.id)}">${escapeHtml((p.emoji?`${p.emoji} `:'')+p.name)}</option>`)].join('');select.value=selected?.id||'';if(summary)summary.textContent=selected?`Выбрана: ${selected.name}. Тон и память будут применяться вместе с агентом.`:'Агент будет отвечать без отдельной личности.';if(editBtn)editBtn.disabled=!selected;if(resetBtn)resetBtn.disabled=!selected;if(deleteBtn)deleteBtn.disabled=!selected}
function applyPersonaToAgentEditor(id){const p=ensurePersonas().find(x=>x.id===id)||null;if(p&&dom.agentTemperature){dom.agentTemperature.value=String(p.temperature);if(dom.agentTemperatureValue)dom.agentTemperatureValue.textContent=formatTemperatureValue(p.temperature)}renderAgentPersonaControl(p?.id||'')}
function renderPersonaPanel(){if(!dom.personaList){renderAgentPersonaControl();return}const list=ensurePersonas();if(!list.length){dom.personaList.innerHTML='<div class="agent-empty">Личностей нет</div>';renderAgentPersonaControl();return}dom.personaList.innerHTML=list.map(p=>`<div class="persona-row${p.id===state.activePersonaId?' active':''}" role="listitem"><button class="persona-main" type="button" data-persona-select="${escapeHtml(p.id)}"><span class="persona-emoji">${escapeHtml(p.emoji)}</span><span>${escapeHtml(p.name)}</span></button><button class="icon-btn" type="button" data-persona-edit="${escapeHtml(p.id)}" aria-label="Редактировать личность">✎</button><button class="icon-btn" type="button" data-persona-delete="${escapeHtml(p.id)}" aria-label="Удалить личность">×</button></div>`).join('');renderAgentPersonaControl()}
function openPersonaDialog(id=''){const existing=ensurePersonas().find(p=>p.id===id);const p=normalizePersona(existing||{});dom.personaDialogBox._editId=existing?.id||'';dom.personaNameInput.value=p.name;dom.personaEmojiInput.value=p.emoji;dom.personaSystemPrompt.value=p.systemPrompt;dom.personaTemperature.value=String(p.temperature);dom.personaTemperatureValue.textContent=formatTemperatureValue(p.temperature);dom.personaMemoryNotes.value=p.memoryNotes;showDialogBackdrop(dom.personaDialogBackdrop,{focusTarget:dom.personaNameInput})}
function closePersonaDialog(){hideDialogBackdrop(dom.personaDialogBackdrop)}
function savePersonaFromDialog(){const id=dom.personaDialogBox._editId;const data={name:dom.personaNameInput.value,emoji:dom.personaEmojiInput.value,systemPrompt:dom.personaSystemPrompt.value,temperature:parseFloat(dom.personaTemperature.value),memoryNotes:dom.personaMemoryNotes.value};const saved=id?updatePersona(id,data):createPersona(data);renderPersonaPanel();if(saved?.id&&dom.agentDialogBackdrop?.classList.contains('visible'))applyPersonaToAgentEditor(saved.id);closePersonaDialog()}

// === ФИЧА 4: ГЕНЕРАЦИЯ ФАЙЛОВ ===
const CHAT_LIST_COLLAPSED_LIMIT=7;

// =============================================================================
// UI RENDER
// =============================================================================
// UI RENDER
// =============================================================================
function favoriteMessageCount(chat){return getChatFavoriteCount(chat)}
function totalFavoriteCount(){return state.chats.reduce((s,c)=>s+getChatFavoriteCount(c),0)}
function isFavoriteHintsHidden(){return Boolean(state.favoriteHintsHidden)}
function updateFavoriteHintsVisibility(){const hidden=isFavoriteHintsHidden();if(dom.favoriteHelpPopover){dom.favoriteHelpPopover.classList.toggle('hidden',hidden);dom.favoriteHelpPopover.setAttribute('aria-hidden',String(hidden))}if(dom.favoriteHelpText)dom.favoriteHelpText.classList.toggle('hidden',hidden);if(dom.favoriteHelpDismissBtn){dom.favoriteHelpDismissBtn.classList.toggle('hidden',hidden);dom.favoriteHelpDismissBtn.setAttribute('aria-hidden',String(hidden))}}
function setFavoriteHintsHidden(hidden,{persist=true,rerender=true}={}){state.favoriteHintsHidden=Boolean(hidden);updateFavoriteHintsVisibility();if(rerender)renderMessages();if(persist)persistMeta().catch(console.warn)}
function hideFavoriteHints(){setFavoriteHintsHidden(true)}
function updateFavoriteFilter(){const n=totalFavoriteCount();const current=getChatFavoriteCount(getCurrentChat());dom.favoriteCount.textContent=String(n);dom.favoriteFilterBtn.classList.toggle('active',state.favoriteOnly);dom.favoriteFilterBtn.setAttribute('aria-pressed',String(state.favoriteOnly));dom.favoriteFilterBtn.setAttribute('aria-label',n?`Избранное: ${n}. В текущем чате: ${current}. Нажмите, чтобы ${state.favoriteOnly?'показать все чаты':'показать только избранные чаты'}.`:'Избранное: нет сообщений со звёздочкой.');dom.favoriteFilterBtn.title=n?`Избранное: ${n}. Текущий чат: ${current}.`:'Избранных сообщений пока нет';dom.favoriteFilterBtn.disabled=!n&&!state.favoriteOnly;if(dom.favoriteHelpText)dom.favoriteHelpText.textContent=n?`Всего избранных: ${n}. В текущем чате: ${current}. Фильтр оставит только чаты со звёздочками.`:'Звёздочка у сообщения добавляет его в избранное. Эта кнопка покажет только чаты со звёздочками.';updateFavoriteHintsVisibility()}
function ensureLocalUserEntryDom(){let entryBtn=$('localUserEntryBtn');if(!entryBtn){entryBtn=document.createElement('button');entryBtn.className='local-user-pill';entryBtn.id='localUserEntryBtn';entryBtn.type='button';entryBtn.setAttribute('aria-live','polite');const status=document.querySelector('.top-actions .status-pill');(status?.parentElement||document.querySelector('.top-actions'))?.insertBefore(entryBtn,status||null)}let banner=$('localLoginBanner');if(!banner){banner=document.createElement('div');banner.className='local-login-banner hidden';banner.id='localLoginBanner';banner.setAttribute('role','status');banner.setAttribute('aria-live','polite');banner.setAttribute('aria-hidden','true');banner.innerHTML='<div class="local-login-copy"><strong id="localLoginTitle">Настройте локальный профиль</strong><span id="localLoginText">Имя используется только в этом браузере.</span></div><button class="btn btn-primary btn-sm" id="localLoginContinueBtn" type="button" aria-label="Продолжить настройку локального профиля" title="Продолжить настройку локального профиля">Продолжить</button>';const empty=$('emptyState');(empty?.parentElement||document.querySelector('.chat-inner'))?.insertBefore(banner,empty||null)}dom.localUserEntryBtn=entryBtn;dom.localLoginBanner=banner;dom.localLoginTitle=$('localLoginTitle');dom.localLoginText=$('localLoginText');dom.localLoginContinueBtn=$('localLoginContinueBtn')}
function compactLocalUserName(name){const clean=String(name||'').replace(/\s+/g,' ').trim();if(!clean)return'Профиль';const first=clean.split(' ')[0]||clean;return first.length>18?first.slice(0,17)+'…':first}
function renderLocalUserEntry(){ensureLocalUserEntryDom();const user=sanitizeLocalUserForStorage(state.localUser)||createDefaultLocalUser();state.localUser=user;const name=user.name||'Локальный пользователь';const compactName=compactLocalUserName(name);const entryBtn=dom.localUserEntryBtn;const banner=dom.localLoginBanner;const title=dom.localLoginTitle;const text=dom.localLoginText;const continueBtn=dom.localLoginContinueBtn;if(entryBtn){entryBtn.textContent=compactName;entryBtn.title=user.onboarded?`Локальный пользователь: ${name}. Нажмите, чтобы переименовать.`:`Настройте локальный профиль: ${name}`;entryBtn.setAttribute('aria-label',user.onboarded?`Локальный пользователь: ${name}`:`Настройте локальный профиль: ${name}`);entryBtn.classList.toggle('pending',!user.onboarded)}if(banner){const visible=!user.onboarded;banner.classList.toggle('hidden',!visible);banner.setAttribute('aria-hidden',String(!visible));if(title)title.textContent='Настройте локальный профиль';if(text)text.textContent='Имя используется только в этом браузере.';if(continueBtn){continueBtn.disabled=false;continueBtn.setAttribute('aria-label','Продолжить настройку локального профиля');continueBtn.title='Продолжить настройку локального профиля'}}}
function refreshMessageTokenInfo(){
  for(const message of getCurrentChat()?.messages||[]){
    if(!message.tokenMetrics||message.tokenMetrics.approx)continue;
    const node=dom.messageList.querySelector(`[data-message-id="${CSS.escape(message.id)}"]`),bubble=node?.querySelector('.bubble');if(!bubble)continue;
    const info=createMessageNode(message).querySelector('.token-info');if(!info)continue;
    const old=bubble.querySelector('.token-info');if(old)old.replaceWith(info);else bubble.appendChild(info);
  }
}
function renderAll({preserveMessages=false}={}){if(typeof renderProfileOptions==='function')renderProfileOptions();renderChatList();if(!preserveMessages)renderMessages();else refreshMessageTokenInfo();renderProjectOptions();renderProjectMemoryPanel();renderProjectFilesPanel();renderPromptProfileSelect();renderLocalUserEntry();updateCurrentHeader();updateTopMeta();updateStorageBadge();updatePayloadIndicator();updateCapabilityUi();renderCompareSelection();updateFavoriteFilter();renderAgentList();renderPersonaPanel();renderChatTagFilterBar();renderChatTagsEditor();updateGlobalSystemPromptUi();renderFileRegistry();renderSemanticSearchStatus();if(typeof syncAssistantInsightsButton==='function')syncAssistantInsightsButton();if(typeof renderAssistantInsightsPanel==='function'&&(!dom.insightsPanel||dom.insightsPanel.classList.contains('open')))renderAssistantInsightsPanel();syncComposerCompactState();if(typeof documentReadingUi!=='undefined')documentReadingUi.render()}
function chatListStatus(chat){const request=activeRequests.get(chat.id);if(request)return{kind:request.aborting?'aborting':'generating',label:request.aborting?'останавливается':(request.operationMode==='compare'?'сравнение':'идёт ответ')};const compact=getCompactStatus(chat.id);if(compact?.running)return{kind:'compacting',label:'сжимается'};const lastProblem=[...(chat.messages||[])].reverse().find(m=>m.role==='error'||m.status==='incomplete');if(lastProblem)return{kind:'error',label:'ошибка'};return null}
function setChatListExpanded(expanded){state.chatListExpanded=Boolean(expanded);renderChatList()}
function chatListToggleButton(expanded,total){const btn=document.createElement('button');btn.className='btn btn-ghost btn-sm chat-list-toggle';btn.type='button';btn.dataset.chatListToggle=expanded?'less':'more';btn.textContent=expanded?'Показать меньше':`Показать больше (${total-CHAT_LIST_COLLAPSED_LIMIT})`;btn.setAttribute('aria-expanded',String(expanded));return btn}
function chatSelectionState(){if(!(state.selectedChatIds instanceof Set))state.selectedChatIds=new Set();return state.selectedChatIds}
function pruneChatSelection(){const selected=chatSelectionState();const existing=new Set(state.chats.map(chat=>chat.id));for(const id of [...selected])if(!existing.has(id))selected.delete(id);return selected}
function selectedChatIds(){return[...pruneChatSelection()].filter(id=>getChat(id))}
function isChatSelectionMode(){return Boolean(state.chatSelectionMode)}
function setChatSelectionMode(enabled,{render=false}={}){state.chatSelectionMode=Boolean(enabled);if(!state.chatSelectionMode)chatSelectionState().clear();if(render)renderChatList()}
function clearChatSelection({render=true}={}){const selected=chatSelectionState();const changed=selected.size||state.chatSelectionMode;selected.clear();state.chatSelectionMode=false;if(changed&&render)renderChatList()}
function setChatSelected(chatId,selected){const chat=getChat(chatId);if(!chat)return;const active=document.activeElement;const restoreCheckbox=active?.matches?.('[data-chat-select]');const restoreMain=active?.closest?.('[data-chat-switch]');const selection=chatSelectionState();if(selected){state.chatSelectionMode=true;selection.add(chat.id)}else{selection.delete(chat.id);if(!selection.size)state.chatSelectionMode=false}renderChatList();if(!restoreCheckbox&&!restoreMain)return;const selector=restoreCheckbox&&isChatSelectionMode()?'[data-chat-select]':'[data-chat-switch]';const key=selector==='[data-chat-select]'?'chatSelect':'chatSwitch';[...dom.chatList.querySelectorAll(selector)].find(node=>node.dataset[key]===chat.id)?.focus()}
function chatSelectionText(count){return count===1?'Выбран 1 чат':`Выбрано чатов: ${count}`}
function chatSelectionToolbar(count){const bar=document.createElement('div');bar.className='chat-selection-toolbar';bar.innerHTML=`<span class="chat-selection-count" data-chat-selected-count>${escapeHtml(chatSelectionText(count))}</span><span class="chat-selection-actions"><button class="btn btn-secondary btn-sm" type="button" data-chat-move-selected ${count?'':'disabled'} title="Перенести выбранные чаты">Перенести</button><button class="btn btn-danger btn-sm" type="button" data-chat-delete-selected ${count?'':'disabled'} title="Удалить выбранные чаты">Удалить</button><button class="btn btn-ghost btn-sm" type="button" data-chat-clear-selection title="Снять выбор" aria-label="Снять выбор чатов">Снять</button></span>`;return bar}
async function deleteSelectedChats(){const ids=selectedChatIds();if(!ids.length){clearChatSelection();return}const ok=await confirmDialog('Удалить выбранные чаты?',`Будет удалено чатов: ${ids.length}.`,'Удалить выбранные');if(!ok)return;clearChatSelection({render:false});const result=await deleteChats(ids,{successText:`Удалено чатов: ${ids.length}`});if(result.deleted)renderChatList()}
function openSelectedChatsMoveDialog(){const ids=selectedChatIds();if(!ids.length){clearChatSelection();return}const projects=state.projects.filter(project=>ids.some(id=>((getChat(id)?.projectId||'inbox')!==project.id)));if(!projects.length){toast('Выбранные чаты уже в доступных проектах.','info');return}dom.projectActionBackdrop.dataset.action='move-selected';dom.projectActionBackdrop.dataset.chatId='';dom.projectActionTitle.textContent='Перенести выбранные чаты';dom.projectActionText.textContent=`Выберите проект для выбранных чатов: ${ids.length}.`;dom.projectActionList.innerHTML=projects.map(project=>`<button class="project-action-item" type="button" data-project-action-target="${escapeHtml(project.id)}" data-project-id="${escapeHtml(project.id)}"><span>${escapeHtml(project.name)}</span><small>Перенести сюда</small></button>`).join('');showDialogBackdrop(dom.projectActionBackdrop,{focusTarget:dom.projectActionList.querySelector('button')||dom.projectActionCancelBtn})}
async function moveSelectedChats(targetProjectId){const ids=selectedChatIds();if(!ids.length){clearChatSelection();return}const ok=await confirmDialog('Перенести выбранные чаты?',`Будет перемещено чатов: ${ids.length}.`,'Перенести');if(!ok)return;clearChatSelection();const result=await moveChats(ids,targetProjectId,{successText:`Перемещено чатов: ${ids.length}`});if(result.moved)renderAll()}
function renderChatList(){
  const q=dom.chatSearch.value.trim().toLowerCase();
  const active=state.currentChatId;
  const activeTag=state.activeTagFilter||'';
  const selection=pruneChatSelection();
  const selectedCount=selectedChatIds().length;
  if(!selectedCount&&state.chatSelectionMode)state.chatSelectionMode=false;
  const selectionMode=isChatSelectionMode();
  const list=sortChats().filter(c=>{
    if(state.projectFilterId&&state.projectFilterId!=='all'&&(c.projectId||'inbox')!==state.projectFilterId)return false;
    if(state.favoriteOnly&&!getChatFavoriteCount(c))return false;
    if(activeTag&&!normalizeChatTags(c.tags||[]).includes(activeTag))return false;
    if(!q)return true;
    return(getChatSearchText(c)+' '+(c.tags||[]).join(' ')).toLowerCase().includes(q)
  });
  const shouldCollapse=!q&&list.length>CHAT_LIST_COLLAPSED_LIMIT;
  const expanded=shouldCollapse&&Boolean(state.chatListExpanded);
  const visible=shouldCollapse&&!expanded?list.slice(0,CHAT_LIST_COLLAPSED_LIMIT):list;
  dom.chatList.innerHTML='';
  dom.chatList.classList.toggle('chat-list-expanded',expanded);
  dom.chatList.classList.toggle('chat-list-collapsed',shouldCollapse&&!expanded);
  dom.chatList.classList.toggle('selection-mode',selectionMode);
  if(selectionMode)dom.chatList.appendChild(chatSelectionToolbar(selectedCount));
  if(!list.length){
    const e=document.createElement('div');
    e.className='chat-empty';
    e.textContent=activeTag?`Нет чатов с тегом «${activeTag}»`:(state.favoriteOnly?'Избранных чатов нет':(q?'Чаты не найдены':'Чатов пока нет'));
    dom.chatList.appendChild(e);
    return
  }
  if(expanded)dom.chatList.appendChild(chatListToggleButton(true,list.length));
  for(const c of visible){
    const row=document.createElement('div');
    const runtime=chatListStatus(c);
    const selected=selection.has(c.id);
    row.className='chat-row'+(c.id===active?' active':'')+(selected?' selected':'')+(runtime?' '+runtime.kind:'')+(c.isGenerating?' generating':'');
    const fav=getChatFavoriteCount(c);
    const status=runtime?`<span class="chat-status chat-status-${runtime.kind}">${escapeHtml(runtime.label)}</span>`:'';
    const tags=(c.tags||[]).map(tag=>`<span class="chat-row-tag" style="${chatTagStyle(tag)}">${escapeHtml(tag)}</span>`).join('');
    const safeId=escapeHtml(c.id);
    const safeTitle=escapeHtml(c.title);
    const selectControl=selectionMode?'<label class="chat-select-wrap" title="Выбрать чат"><input class="chat-select" type="checkbox" data-chat-select="'+safeId+'" aria-label="Выбрать чат '+safeTitle+'" '+(selected?'checked':'')+'></label>':'';
    const stopControl=activeRequests.has(c.id)?'<button class="icon-btn chat-stop-btn" type="button" data-chat-stop="'+safeId+'" title="Остановить генерацию" aria-label="Остановить генерацию в чате '+safeTitle+'"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg></button>':'';
    const toggleSemantics=selectionMode?' aria-pressed="'+selected+'" aria-label="'+(selected?'Снять выбор чата ':'Выбрать чат ')+safeTitle+'"':'';
    row.innerHTML=selectControl+'<button class="chat-main" type="button" data-chat-switch="'+safeId+'"'+toggleSemantics+'><div class="chat-name">'+(c.pinned?'&#9733; ':'')+safeTitle+(fav?' &middot; &#9733;'+fav:'')+'</div><div class="chat-meta">'+projectName(c.projectId)+' &middot; '+formatChatListTime(c)+status+'</div>'+(tags?'<div class="chat-row-tags">'+tags+'</div>':'')+'</button><div class="chat-actions">'+stopControl+'<button class="icon-btn chat-menu-btn" type="button" data-chat-menu="'+safeId+'" title="Действия" aria-label="Меню чата" aria-haspopup="menu" aria-expanded="false"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg></button></div>';
    dom.chatList.appendChild(row)
  }
  if(shouldCollapse&&!expanded)dom.chatList.appendChild(chatListToggleButton(false,list.length))
}
function updateCurrentHeader(){dom.currentChatTitle.textContent=getCurrentChat()?.title||'Новый чат'}
function updateTopMeta(){if(dom.quickConnectionBtn){const profile=state.profiles.find(item=>item.id===state.currentProfileId);const name=profile?.name||'Не выбрано';dom.quickConnectionBtn.querySelector('span').textContent=name;dom.quickConnectionBtn.title='Подключение: '+name;dom.quickConnectionBtn.setAttribute('aria-label',dom.quickConnectionBtn.title);dom.quickConnectionBtn.disabled=typeof isConnectionProfileMutationPending==='function'&&isConnectionProfileMutationPending();}if(typeof updateThinkingUi==='function')updateThinkingUi();const s=readSettingsSnapshot();const agentName=(typeof getActiveAgent==='function'?getActiveAgent(getCurrentChat()):null)?.name||'';const mode=s.operationMode==='chat'?(s.compareMode?'сравнение':(s.stream?'streaming mode ON':'streaming mode OFF')):OPERATION_LABELS[s.operationMode]||s.operationMode;const modelId=String(s.modelId||'').trim();const modelLabel=modelId||'модель не выбрана';const modelHtml=`<span class="top-meta-model model-id-full" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span>`;const parts=[escapeHtml(projectName(getCurrentChat()?.projectId)),modelHtml,escapeHtml(String(mode)),`t° ${escapeHtml(formatTemperatureValue(s.temperature))}`];if(s.filesOnly)parts.push('только по файлам');if(s.webSearch&&!s.filesOnly)parts.push('интернет');if(agentName)parts.push(`ИИ ${escapeHtml(agentName)}`);if(dom.topMeta){dom.topMeta.innerHTML=parts.join(' · ');dom.topMeta.title=[projectName(getCurrentChat()?.projectId),modelLabel,mode,`t° ${formatTemperatureValue(s.temperature)}`,s.filesOnly?'только по файлам':'',s.webSearch&&!s.filesOnly?'интернет':'',agentName?`ИИ ${agentName}`:''].filter(Boolean).join(' · ')}syncTopModelSelectTitle()}
function syncTopModelSelectTitle(){const modelId=String(dom.topModelSearchInput?.value||dom.modelInput?.value||'').trim();if(!dom.topModelSearchInput)return;dom.topModelSearchInput.title=modelId?`Модель: ${modelId}`:'Поиск и выбор модели';dom.topModelSearchInput.setAttribute('aria-label',modelId?`Модель ${modelId}`:'Поиск и выбор модели')}
let originChangedWarningDismissed=false;
function setStorageSafetyStatus(message,mobileSafety=''){const safetyStatus=dom.storageSafetyStatus;const dismissButton=dom.storageSafetyDismissBtn;const dismissed=mobileSafety==='origin-changed'&&originChangedWarningDismissed;if(safetyStatus){safetyStatus.hidden=dismissed;safetyStatus.textContent=dismissed?'':message;if(!mobileSafety||dismissed){delete safetyStatus.dataset.mobileSafety;delete safetyStatus.dataset.mobileSafetyLabel;safetyStatus.removeAttribute('aria-label');safetyStatus.removeAttribute('title')}else{const labels={'memory-only':'Данные только в памяти','storage-error':'Ошибка хранилища','origin-changed':'Изменился адрес приложения','origin-unavailable':'Не удалось проверить адрес'};safetyStatus.dataset.mobileSafety=mobileSafety;safetyStatus.dataset.mobileSafetyLabel=labels[mobileSafety]||'Копия';safetyStatus.setAttribute('aria-label',message);safetyStatus.title=message}}if(dismissButton){const visible=mobileSafety==='origin-changed'&&!dismissed;dismissButton.hidden=!visible;dismissButton.setAttribute('aria-hidden',String(!visible))}}
function dismissOriginChangedWarning(){originChangedWarningDismissed=true;updateStorageBadge()}
function updateStorageBadge(){if(!dom.storageBadge)return;if(!state.storage.enabled){dom.storageBadge.textContent='DB off';dom.storageBadge.style.color='var(--warning)';dom.storageBadge.title='Локальное хранилище недоступно (memory-only)';dom.storageBadge.setAttribute('aria-label','Хранилище выключено');setStorageSafetyStatus('Хранилище недоступно: данные только в памяти до перезагрузки. Создайте и скачайте копию, когда хранилище станет доступно.','memory-only');return}if(state.storage.lastError){dom.storageBadge.textContent='DB err';dom.storageBadge.style.color='var(--danger)';dom.storageBadge.title=String(state.storage.lastError||'Ошибка сохранения');dom.storageBadge.setAttribute('aria-label',`Ошибка хранения: ${state.storage.lastError}`);setStorageSafetyStatus('Ошибка локального хранилища: проверьте доступ к данным сайта и создайте копию после восстановления.','storage-error');return}dom.storageBadge.textContent='DB on';dom.storageBadge.style.color='var(--success)';dom.storageBadge.title='IndexedDB активна';dom.storageBadge.setAttribute('aria-label','Хранилище включено');const originStatus=typeof runtimeOriginStatus!=='undefined'?runtimeOriginStatus:null;if(originStatus?.changed){setStorageSafetyStatus(`Адрес приложения изменился: данные IndexedDB находятся отдельно. Предыдущий адрес: ${originStatus.previousOrigin}.`,'origin-changed');return}if(originStatus?.status==='unavailable'){setStorageSafetyStatus('Адрес приложения не удалось проверить: до подтверждения создайте и скачайте копию важных данных.','origin-unavailable');return}setStorageSafetyStatus('Локальное хранилище активно. Регулярно создавайте и скачивайте копию важных данных.')}
function updateTopActions(){const currentChatId=state.currentChatId;const c=getCurrentChat();const hasAssistant=(c?.messages||[]).some(m=>m.role==='assistant');const hasUser=(c?.messages||[]).some(m=>m.role==='user');dom.abBtn.disabled=isBusy(currentChatId)||isCompacting(currentChatId)||!hasUser;if(typeof syncAssistantInsightsButton==='function')syncAssistantInsightsButton();applyStreamingUiState()}
function compactMetricsText(compact){const m=compact?.metrics||{};const parts=[];const before=m.beforeTokens||compact?.sourceTokenEstimate;const after=m.afterTokens||compact?.currentPayloadTokenEstimate;const saved=Number.isFinite(m.reductionPercent)?m.reductionPercent:compact?.percentSaved;if(before)parts.push(`было ≈${Number(before).toLocaleString()} ток.`);if(after)parts.push(`следующий запрос ≈${Number(after).toLocaleString()} ток.`);if(Number.isFinite(saved))parts.push(`экономия ${saved}%`);return parts.join(' · ')}
function compactStateText(chat){try{const state=getCompactState(chat,readSettingsSnapshot());return`сейчас ≈${state.estimatedTokens.toLocaleString()} ток. · новых сжимаемых ≈${state.newTokens.toLocaleString()} ток. · ${state.label} (${state.status})`}catch{return''}}
function renderMessages(){const c=getCurrentChat();const ms=c?.messages||[];dom.messageList.innerHTML='';dom.emptyState.classList.toggle('hidden',ms.length>0);const favoriteCount=favoriteMessageCount(c);if(c&&favoriteCount&&!isFavoriteHintsHidden()){const b=document.createElement('div');b.className='favorite-chat-hint';b.setAttribute('role','status');b.innerHTML=`<span><strong>Избранное в этом чате: ${favoriteCount}</strong> · звёздочка у сообщения сохраняет его здесь. Кнопка «Избранное» в боковой панели покажет только чаты со звёздочками.</span><span class="favorite-chat-hint-actions"><button class="msg-btn" type="button" data-scroll-favorite="first">Показать первое</button><button class="msg-btn" type="button" data-hide-favorite-hint="1" aria-label="Скрыть подсказку про избранное">Скрыть</button></span>`;dom.messageList.appendChild(b)}for(const m of ms)dom.messageList.appendChild(createMessageNode(m));const _la=[...dom.messageList.querySelectorAll('.msg-assistant')].pop();if(_la)_la.classList.add('last-assistant');scrollToBottom(true)}
function renderMessageActions(m,actionsHideClass,favoriteLabel,favoriteIcon){
  return `<div class="msg-actions${actionsHideClass}">
    <button class="msg-btn" data-copy-message="${m.id}" title="Копировать" aria-label="Копировать"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 8h12v13H8zM4 16H3V3h12v1"/></svg><span>Копировать</span></button>
    <button class="msg-btn favorite-msg-btn" data-favorite-message="${m.id}" title="${favoriteLabel}" aria-label="${favoriteLabel}">${favoriteIcon}</button>
    <button class="msg-btn" data-fork-message="${m.id}" title="Ветка" aria-label="Ветка"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3a2.5 2.5 0 1 0 .01 0M6 16a2.5 2.5 0 1 0 .01 0M18 3a2.5 2.5 0 1 0 .01 0M6 8v8m0 0c0-5 12-1 12-8"/></svg><span>Ветка</span></button>
    ${m.role==='assistant'?
      `<button class="msg-btn" data-continue-message="${m.id}">Продолжить</button>
       <button class="msg-btn" data-retry-message="${m.id}" title="Повторить" aria-label="Повторить"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/></svg><span>Повторить</span></button>`:
      `<button class="msg-btn" data-edit-message="${m.id}" title="Править" aria-label="Править"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/></svg><span>Править</span></button>`}
  </div>`;
}
function createMessageNode(m){const n=document.createElement('article');n.className=`message msg-${m.role==='error'?'error':m.role}${m.favorite?' is-favorite':''}`;n.dataset.messageId=m.id;const roleLabel=m.role==='user'?'Вы':m.role==='assistant'?'Ассистент':m.role==='error'?'Ошибка':'Сообщение';const modelId=String(m.modelId||'').trim();const modelHtml=m.role==='assistant'&&modelId?`<span class="msg-model model-id-full" title="${escapeHtml(modelId)}" aria-label="Модель ${escapeHtml(modelId)}">${escapeHtml(modelId)}</span>`:'';const variantHtml=m.variant?`<span class="msg-variant">${escapeHtml(String(m.variant))}</span>`:'';const editedMark=m.editedAt?'<span title="Отредактировано"> ✎</span>':'';const tokenInfo=m.tokenMetrics&&!m.tokenMetrics.approx?`<span class="token-badge" title="in/out/total tokens">${m.tokenMetrics.input}→${m.tokenMetrics.output}</span>`:'';const actionsHideClass=m.status==='streaming'?' hidden':'';const favoriteLabel=m.favorite?'Убрать из избранного':'Добавить в избранное';const favoriteIcon=m.favorite?'★':'☆';const actions=m.role==='assistant'||m.role==='user'?renderMessageActions(m,actionsHideClass,favoriteLabel,favoriteIcon):m.role==='error'?`<div class="msg-actions">${m.errorKind==='network'?'<button class="msg-btn" type="button" data-error-settings>Настройки подключения</button>':''}<button class="msg-btn" data-retry-error="${m.id}">↻ Повторить запрос</button></div>`:'';const mdContent=m.status==='streaming'?renderStreamingMarkdown(m.content||'',{allowImages:m.documentResponse!==true}):renderMarkdown(m.content||'',m.role==='assistant'?{allowFileArtifacts:true,allowImages:m.documentResponse!==true,sourceManifest:m.sourceManifest||[]}:{});const thinkBlock=m.role==='assistant'&&m.thinking?`<details class="thinking-block" open><summary class="thinking-head"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg><span class="thinking-label">Размышления</span></summary><pre class="thinking-body" data-thinking-content>${escapeHtml(m.thinking)}</pre></details>`:'';const sourcePanel=typeof renderSourceManifestPanel==='function'?renderSourceManifestPanel(m.sourceManifest||[],m.content||''):renderDetectedSourceChips(m.content||'');const body=m.role==='assistant'?`${thinkBlock}<div class="md${m.status==='streaming'?' stream-cursor':''}" data-message-content>${mdContent}</div>${m.status==='streaming'?'':renderTags(m)+sourcePanel}${tokenInfo?`<div class="token-info">${tokenInfo}</div>`:''}`:m.role==='user'?`${escapeHtml(m.content||'')}${editedMark}${renderAttachments(m.attachments||[],m.id)}`:`<strong>${escapeHtml(m.title||'Запрос не выполнен')}</strong><p>${escapeHtml(m.content||'')}</p>${m.requestSnapshot?`<p class="request-diagnostic">Получатель: ${escapeHtml(m.requestSnapshot.recipient||'подключение')} · Адрес: ${escapeHtml(m.requestSnapshot.endpoint)}</p>`:''}${m.hint?`<p>${escapeHtml(m.hint)}</p>`:''}`;n.innerHTML=`<div class="msg-head"><span class="role-line"><span class="role">${roleLabel}</span>${modelHtml}${variantHtml}</span><span class="time">${formatTime(m.createdAt)}</span></div><div class="bubble">${body}</div>${actions}`;return n}
const _createMessageNodeBase=createMessageNode;
function applyCodeBlockState(node,state){const labels={streaming:'Генерация',stopped:'Остановлено',incomplete:'Неполный ответ',error:'Ошибка',complete:'Готово'};const label=labels[state]||labels.complete;node?.querySelectorAll('.code-block').forEach((block)=>{block.dataset.codeState=state||'complete';const status=block.querySelector('.code-status');if(status){status.textContent=label;status.setAttribute('aria-label',`Статус блока кода: ${label}`)}})}
createMessageNode=function(m){const node=_createMessageNodeBase(m);applyCodeBlockState(node,m?.status||'complete');setMessageStreamingState(node,{streaming:m?.status==='streaming'});return node};

function renderTags(m){const tags=[];if(m.status==='stopped')tags.push('<span class="tag tag-stopped">⚠ Остановлено пользователем</span>');if(m.status==='incomplete')tags.push('<span class="tag tag-info">⚠ Сохранён частичный ответ</span>');if(m.invalidSseChunks)tags.push(`<span class="tag tag-info">Пропущено некорректных SSE-фрагментов: ${m.invalidSseChunks}</span>`);if(m.compare)tags.push('<span class="tag tag-info">Модель сравнения</span>');return tags.length?`<div class="tag-row">${tags.join('')}</div>`:''}
function renderDetectedSourceChips(text){const ids=[...new Set((String(text).match(/\[(?:F|P|S|A|W)\d+\]/g)||[]).map(x=>x.slice(1,-1)))];if(!ids.length)return'';return`<div class="source-list">${ids.map(id=>`<span class="source-chip">[${id}]</span>`).join('')}</div>`}
function attachmentMetaLabel(f){if(f.mediaKind==='image'||f.image){const dims=f.image?.width&&f.image?.height?`${f.image.width}×${f.image.height}`:'размеры неизвестны';const bytes=f.image?.sendBytes?bytesToHuman(f.image.sendBytes):bytesToHuman(f.size);return`${String(f.type||f.image?.originalMime||'image')} · ${bytesToHuman(f.size)} · ${dims} · vision ${bytes} · ${String(f.extractor||'image-browser')}`}const officeLabel=typeof window.LocalChatAI?.fileParsers?.formatOfficeAttachmentMeta==='function'?window.LocalChatAI.fileParsers.formatOfficeAttachmentMeta(f.office):'';const officePart=officeLabel?` · ${officeLabel}`:'';return`${String(f.type||'unknown')} · ${bytesToHuman(f.size)} · ≈${approxTokens(f.text)} ток. · ${String(f.extractor||'metadata')}${officePart}${f.truncated?' · truncated':''}`}
function attachmentThumbnailHtml(f){if((f.mediaKind==='image'||f.image)&&f.image?.previewUrl&&!f.image?.unsupportedReason)return`<img class="attachment-thumb" src="${escapeHtml(f.image.previewUrl)}" alt="">`;return`<span class="source-chip">[${escapeHtml(f.sourceId||'?')}]</span>`}
function pendingFileTileHtml(f){if((f.mediaKind==='image'||f.image)&&f.image?.previewUrl&&!f.image?.unsupportedReason)return`<span class="pending-file-visual"><img class="attachment-thumb" src="${escapeHtml(f.image.previewUrl)}" alt=""></span>`;const name=String(f.name||'');const extension=name.includes('.')?name.split('.').pop().slice(0,4).toLocaleUpperCase('ru-RU'):'';return`<span class="pending-file-visual pending-file-placeholder" aria-hidden="true">${escapeHtml(extension||'ФАЙЛ')}</span>`}
function pendingFileTruncationHtml(f){return f.truncated?'<span class="pending-file-truncated" role="status" aria-label="Текст сокращен: извлеченный текст ограничен лимитом обработки." title="Извлеченный текст сокращен по лимиту обработки.">Текст сокращен</span>':''}
function renderAttachments(files){if(!files?.length)return'';return`<div class="attachments">${files.map(raw=>{const f=resolveAttachmentSnapshot(raw);const excerptTitle=f.office?.excerpt?` title="${escapeHtml(f.office.excerpt)}"`:'';return`<div class="attachment-card${(f.mediaKind==='image'||f.image)?' image-attachment':''}" data-attachment-file-id="${escapeHtml(f.fileId||'')}">${attachmentThumbnailHtml(f)}<div><div class="attachment-name"><span class="source-chip">[${escapeHtml(f.sourceId||'?')}]</span> ${escapeHtml(f.name)}</div><div class="attachment-meta"${excerptTitle}>${escapeHtml(attachmentMetaLabel(f))}</div>${f.warning?`<div class="attachment-warn">${escapeHtml(f.warning)}</div>`:''}</div></div>`}).join('')}</div>`}
function renderPendingFiles(){dom.pendingFiles.innerHTML='';const processing=typeof pendingFileImportCount==='function'?pendingFileImportCount():0;if(processing){const status=document.createElement('div');status.className='pending-file-import-status';status.dataset.fileImportStatus='';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.textContent='Обрабатываются файлы';dom.pendingFiles.appendChild(status)}for(const raw of state.pendingFiles){const f=resolveAttachmentSnapshot(raw);const name=String(f.name||'файл');const removeLabel=`Удалить файл ${name} из очереди вложений`;const chip=document.createElement('div');chip.className=`pending-chip pending-file-tile${f.warning?' warn':''}`;chip.dataset.pendingFileId=f.fileId||'';chip.title=name;chip.setAttribute('role','group');chip.setAttribute('aria-label',`Прикреплённый файл ${name}`);chip.innerHTML=`${pendingFileTileHtml(f)}${pendingFileTruncationHtml(f)}<button class="icon-btn pending-file-remove" type="button" data-remove-file="${escapeHtml(raw.id)}" title="${escapeHtml(removeLabel)}" aria-label="${escapeHtml(removeLabel)}">×</button>`;dom.pendingFiles.appendChild(chip)}}
function _flushStreamBatch(){_streamBatchTimer=null;for(const[chatId,r]of _streamBatch){_streamBatch.delete(chatId);_renderStreamNode(chatId,r.id,r.content,r.thinking,false)}}
function _renderStreamNode(chatId,id,content,thinking,final){if(state.currentChatId!==chatId)return;const c=getChat(chatId);const m=c?.messages.find(x=>x.id===id);const node=dom.messageList.querySelector(`[data-message-id="${CSS.escape(id)}"]`);if(!node){renderMessages();scrollToBottom(false);return}const bubble=node.querySelector('.bubble');if(thinking){let tb=bubble?.querySelector('.thinking-block');if(!tb){tb=document.createElement('details');tb.className='thinking-block thinking-streaming';tb.open=true;tb.innerHTML='<summary class="thinking-head"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg><span class="thinking-label">Размышляет…</span></summary><pre class="thinking-body" data-thinking-content></pre>';bubble?.prepend(tb)}if(tb){const tBody=tb.querySelector('[data-thinking-content]');if(tBody)updateThinkingText(tBody,thinking,final);if(final){tb.classList.remove('thinking-streaming');const lbl=tb.querySelector('.thinking-label');if(lbl)lbl.textContent='Размышления'}}}const cn=node.querySelector('[data-message-content]');if(cn){if(final){cn.className='md';patchStreamingMarkdownContent(cn,renderMarkdown(content,{codeState:m?.status||'complete',sourceManifest:m?.sourceManifest||[],allowFileArtifacts:true,allowImages:m?.documentResponse!==true}));bubble.querySelector('.tag-row')?.remove();bubble.querySelector('.source-list')?.remove();bubble.querySelector('.source-manifest')?.remove();const sourcePanel=typeof renderSourceManifestPanel==='function'?renderSourceManifestPanel(m?.sourceManifest||[],content||''):renderDetectedSourceChips(content||'');if(m)bubble.insertAdjacentHTML('beforeend',renderTags(m)+sourcePanel);const actionsEl=node.querySelector('.msg-actions');if(actionsEl)actionsEl.classList.remove('hidden')}else{bubble.querySelector('.tag-row')?.remove();bubble.querySelector('.source-list')?.remove();bubble.querySelector('.source-manifest')?.remove();cn.className='md stream-cursor';patchStreamingMarkdownContent(cn,renderStreamingMarkdown(content,{allowImages:m?.documentResponse!==true}));}}scrollToBottom(false)}
const _renderStreamNodeBase=_renderStreamNode;
_renderStreamNode=function(chatId,id,content,thinking,final){_renderStreamNodeBase(chatId,id,content,thinking,final);if(state.currentChatId===chatId){const node=dom.messageList.querySelector(`[data-message-id="${CSS.escape(id)}"]`);if(node)setMessageStreamingState(node,{streaming:!final})}applyStreamingUiState()};

const _createMessageNodeWithStreamPhase=createMessageNode;
function documentStepTime(seconds){
  const total=Math.max(0,Math.floor(Number(seconds)||0));
  if(total<1)return 'менее 1 с';
  return total<60 ? total+' с' : Math.floor(total/60)+' мин '+total%60+' с';
}
let documentStepsClock=null;
function tickDocumentSteps(){
  const live=document.querySelectorAll('[data-document-steps][data-started-at]');
  if(!live.length){clearInterval(documentStepsClock);documentStepsClock=null;return}
  for(const panel of live){const time=panel.querySelector('[data-document-time]');if(time)time.textContent=documentStepTime((Date.now()-Number(panel.dataset.startedAt))/1000)}
}
function syncDocumentStepsPanel(node,message){
  const steps=Array.isArray(message?.documentSteps)?message.documentSteps:[];
  if(!steps.length)return;
  const bubble=node.querySelector('.bubble');if(!bubble)return;
  let panel=bubble.querySelector('[data-document-steps]');
  if(!panel){
    panel=document.createElement('details');panel.className='document-steps';panel.dataset.documentSteps='';
    panel.innerHTML='<summary><span class="document-step-mark" aria-hidden="true"></span><span class="document-step-label" aria-live="polite"></span><span class="document-step-time" data-document-time></span><span class="document-step-chevron" aria-hidden="true">⌄</span></summary><ol></ol>';
    const content=bubble.querySelector('[data-message-content]');if(content)content.before(panel);else bubble.prepend(panel);
  }
  const last=steps[steps.length-1];
  const request=activeRequests.get(state.currentChatId);
  const terminal=['complete','stopped','incomplete','error','noMatch','budget'].includes(last.step);
  const active=message.status==='streaming'&&!terminal&&request?.assistantId===message.id;
  panel.dataset.step=String(last.step||'');
  panel.querySelector('.document-step-label').textContent=message.status==='streaming'&&!active&&!terminal?'Запрос прерван':String(last.label||'');
  panel.querySelector('[data-document-time]').textContent=documentStepTime(last.seconds);
  if(active){
    panel.dataset.startedAt=String(request.startedAt);
    if(!documentStepsClock)documentStepsClock=setInterval(tickDocumentSteps,1000);
  }else delete panel.dataset.startedAt;
  const list=panel.querySelector('ol');
  const entries=steps.map((step,index)=>{
    const item=document.createElement('li');
    const label=document.createElement('span');
    label.textContent=String(step.label||'').replace(/…$/,'');
    item.append(label);
    if(index===0 || step.seconds!==steps[index-1].seconds){
      const time=document.createElement('span');
      time.className='document-step-time';
      time.textContent=index===0 && !step.seconds ? 'Начало' : documentStepTime(step.seconds);
      item.append(time);
    }
    return item;
  });
  list.replaceChildren(...entries);
}
function updateDocumentSteps(chatId,message){
  if(state.currentChatId!==chatId||!message?.id)return;
  const node=dom.messageList.querySelector(`[data-message-id="${CSS.escape(message.id)}"]`);
  if(node){node.querySelector('[data-stream-phase]')?.remove();syncDocumentStepsPanel(node,message)}
}
createMessageNode=function(m){const node=_createMessageNodeWithStreamPhase(m);if(m?.documentSteps?.length){syncDocumentStepsPanel(node,m);return node}if(m?.role!=='assistant'||m.status!=='streaming')return node;const content=node.querySelector('[data-message-content]');if(!content)return node;const phase=document.createElement('div');phase.className='stream-phase';phase.setAttribute('role','status');phase.setAttribute('aria-live','polite');phase.setAttribute('aria-atomic','true');phase.dataset.streamPhase='';phase.innerHTML='<span class="stream-phase-mark" aria-hidden="true"></span><span data-stream-phase-text></span>';phase.querySelector('[data-stream-phase-text]').textContent=m.streamPhase==='generating'?'Генерирую ответ':'Отправляю запрос';content.setAttribute('aria-live','off');content.before(phase);return node};

const _updateStreamingMessageWithPhase=updateStreamingMessage;
const completedTextReveals=new WeakSet();
function revealCompletedText(element){
  if(!element?.isConnected||window.matchMedia('(prefers-reduced-motion: reduce)').matches||typeof element.animate!=='function')return;
  element.animate([{opacity:.92,transform:'translateY(-2px)'},{opacity:1,transform:'none'}],
    {duration:220,easing:'ease-out',id:'completed-text-reveal'});
}
function queueCompletedMessageReveal(chatId,message){
  if(!message||completedTextReveals.has(message))return;
  completedTextReveals.add(message);
  requestAnimationFrame(()=>{
    if(state.currentChatId!==chatId)return;
    const content=dom.messageList.querySelector(`[data-message-id="${CSS.escape(message.id)}"] [data-message-content]`);
    if(content?.textContent.trim())revealCompletedText(content);
  });
}
const _renderComparePanelForReveal=renderComparePanel;
renderComparePanel=function(){
  _renderComparePanelForReveal();
  const results=state.compareUi.results||[];
  results.forEach((result,index)=>{
    if(result.collapsed||result.status!=='complete'||!String(result.content||'').trim()||completedTextReveals.has(result))return;
    completedTextReveals.add(result);
    requestAnimationFrame(()=>{
      if(!dom.compareBackdrop?.classList.contains('visible')||state.compareUi.results[index]!==result||result.collapsed)return;
      const body=dom.compareColumns?.querySelector(`[data-compare-col="${index}"] .compare-col-body`);
      if(body?.textContent.trim())revealCompletedText(body);
    });
  });
};
updateStreamingMessage=function(chatId,id,content,thinking='',options={}){const message=getChat(chatId)?.messages.find(item=>item.id===id);
if(options.final&&message?.status==='complete'&&String(content||'').trim()&&state.currentChatId===chatId){
  const rendered=dom.messageList.querySelector(`[data-message-id="${CSS.escape(id)}"] [data-message-content]`);
  if(!rendered?.textContent.trim())queueCompletedMessageReveal(chatId,message);
}
if(message&&!options.final&&content!==message.content){
  const previous=streamCadences.get(message);
  const cadence=calculateStreamCadence(previous,Math.max(0,content.length-(message.content||'').length),performance.now());
  streamCadences.set(message,cadence);
  const node=state.currentChatId===chatId?dom.messageList.querySelector(`[data-message-id="${CSS.escape(id)}"] [data-message-content]`):null;
  if(node)node.style.setProperty('--stream-reveal-duration',cadence.duration+'ms');
}
if(options.final&&message){streamCadences.delete(message);const node=state.currentChatId===chatId?dom.messageList.querySelector(`[data-message-id="${CSS.escape(id)}"] [data-message-content]`):null;
  node?.querySelectorAll('.stream-inline-reveal').forEach(unwrapStreamSpan);
  node?.querySelectorAll('.stream-reveal').forEach(el=>el.classList.remove('stream-reveal'));
}
if(message&&content)message.streamPhase='generating';_updateStreamingMessageWithPhase(chatId,id,content,thinking,options);const node=state.currentChatId===chatId?dom.messageList.querySelector(`[data-message-id="${CSS.escape(id)}"]`):null;const phase=node?.querySelector('[data-stream-phase]');if(options.final){if(message)delete message.streamPhase;phase?.remove();return}const phaseText=phase?.querySelector('[data-stream-phase-text]');if(phaseText)phaseText.textContent=message?.streamPhase==='generating'?'Генерирую ответ':'Отправляю запрос'};

function updateStreamingMessage(chatId,id,content,thinking='',{final=false}={}){const c=getChat(chatId);const m=c?.messages.find(x=>x.id===id);if(!m)return;m.content=content;if(thinking)m.thinking=thinking;if(final&&m.status==='streaming')m.status='complete';if(final)markChatSearchDirty(c);c.updatedAt=nowIso();if(state.currentChatId===chatId){if(final){if(_streamBatchTimer){clearTimeout(_streamBatchTimer);_streamBatchTimer=null}_streamBatch.delete(chatId);_renderStreamNode(chatId,id,content,m.thinking||'',true);if(typeof refreshAssistantInsightsPanel==='function')refreshAssistantInsightsPanel({force:false})}else{_streamBatch.set(chatId,{id,content,thinking:m.thinking||''});if(!_streamBatchTimer)_streamBatchTimer=setTimeout(_flushStreamBatch,STREAM_RENDER_INTERVAL_MS)}}schedulePersist(chatId)}
function chatScrollDistanceToBottom(el=dom.chatScroll){return Math.max(0,(el?.scrollHeight||0)-(el?.scrollTop||0)-(el?.clientHeight||0))}
function isChatScrollLocked(el=dom.chatScroll){return Boolean(el?.classList.contains('modal-scroll-locked')||el?.classList.contains('insights-scroll-locked')||el?.classList.contains('active-panel-scroll-locked'))}
function updateScrollToBottomButton(){const button=$('scrollToBottomBtn'),el=dom.chatScroll;if(!button||!el)return;const shouldHide=!isScrollToBottomAnimating&&chatScrollDistanceToBottom(el)<=SCROLL_TO_BOTTOM_THRESHOLD_PX;button.hidden=shouldHide;button.classList.toggle('hidden',shouldHide);button.setAttribute('aria-hidden',String(shouldHide))}
const streamScrollTargets=new Map();
const streamScrollWrites=new WeakMap();
let streamScrollFrame=0,streamScrollTime=0;
function cancelStreamScroll(target=null){
  if(target)streamScrollTargets.delete(target);else streamScrollTargets.clear();
  if(!streamScrollTargets.size&&streamScrollFrame){cancelAnimationFrame(streamScrollFrame);streamScrollFrame=0;streamScrollTime=0}
}
function writeStreamScroll(el,top){
  el.scrollTo({top,behavior:'instant'});
  streamScrollWrites.set(el,el.scrollTop);
}
function tickStreamScroll(now){
  streamScrollFrame=0;
  const dt=streamScrollTime?Math.min(32,Math.max(1,now-streamScrollTime)):16;
  streamScrollTime=now;
  const selection=window.getSelection();
  for(const [el,chatId] of streamScrollTargets){
    if(!el.isConnected||state.currentChatId!==chatId||isChatScrollLocked()||
       (selection&&!selection.isCollapsed)||el===dom.chatScroll&&(!streamAutoScrollPinned||isScrollToBottomAnimating)||
       el!==dom.chatScroll&&!el.closest('details')?.open){streamScrollTargets.delete(el);continue}
    const target=Math.max(0,el.scrollHeight-el.clientHeight),distance=target-el.scrollTop;
    if(distance<=4){if(distance>0)writeStreamScroll(el,target);streamScrollTargets.delete(el);continue}
    const step=Math.min(distance,1800*dt/1000,Math.max(1,distance*(1-Math.exp(-dt/95))));
    writeStreamScroll(el,el.scrollTop+step);
    if(el===dom.chatScroll)updateScrollToBottomButton();
  }
  if(streamScrollTargets.size)streamScrollFrame=requestAnimationFrame(tickStreamScroll);
  else streamScrollTime=0;
}
function scheduleStreamScroll(el){
  if(!el||isChatScrollLocked()||window.getSelection()&&!window.getSelection().isCollapsed)return;
  if(prefersReducedScrollMotion()){cancelStreamScroll(el);writeStreamScroll(el,Math.max(0,el.scrollHeight-el.clientHeight));return}
  streamScrollTargets.set(el,state.currentChatId);
  if(!streamScrollFrame)streamScrollFrame=requestAnimationFrame(tickStreamScroll);
}
function scrollToBottom(force=false){
  const el=dom.chatScroll;if(!el||isChatScrollLocked())return;
  if(!force){if(streamAutoScrollPinned&&!isScrollToBottomAnimating)scheduleStreamScroll(el);else updateScrollToBottomButton();return}
  cancelStreamScroll();streamAutoScrollPinned=true;
  const chatId=state.currentChatId;
  requestAnimationFrame(()=>{if(state.currentChatId!==chatId||isChatScrollLocked())return;isWritingChatScroll=true;writeStreamScroll(el,el.scrollHeight);requestAnimationFrame(()=>{isWritingChatScroll=false});updateScrollToBottomButton()});
}
function cancelScrollToBottomAnimation(){if(scrollToBottomAnimationFrame){cancelAnimationFrame(scrollToBottomAnimationFrame);scrollToBottomAnimationFrame=0}isScrollToBottomAnimating=false;isWritingChatScroll=false}
function prefersReducedScrollMotion(){return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)}
function animateScrollToBottom(){const el=dom.chatScroll;if(!el||isChatScrollLocked(el))return;streamAutoScrollPinned=true;cancelScrollToBottomAnimation();const target=Math.max(0,el.scrollHeight-el.clientHeight);const start=el.scrollTop;if(target<=start){isWritingChatScroll=true;el.scrollTop=target;requestAnimationFrame(()=>{isWritingChatScroll=false});updateScrollToBottomButton();return}if(prefersReducedScrollMotion()){isWritingChatScroll=true;el.scrollTop=target;requestAnimationFrame(()=>{isWritingChatScroll=false});updateScrollToBottomButton();return}const startedAt=performance.now();isScrollToBottomAnimating=true;updateScrollToBottomButton();const step=now=>{if(isChatScrollLocked(el)){cancelScrollToBottomAnimation();isWritingChatScroll=false;updateScrollToBottomButton();return}const progress=Math.min(1,(now-startedAt)/SCROLL_TO_BOTTOM_ANIMATION_MS);const eased=1-Math.pow(1-progress,3);isWritingChatScroll=true;el.scrollTop=start+(target-start)*eased;if(progress<1){scrollToBottomAnimationFrame=requestAnimationFrame(step);return}el.scrollTop=Math.max(0,el.scrollHeight-el.clientHeight);requestAnimationFrame(()=>{isWritingChatScroll=false});scrollToBottomAnimationFrame=0;isScrollToBottomAnimating=false;updateScrollToBottomButton()};scrollToBottomAnimationFrame=requestAnimationFrame(step)}

// =============================================================================
// CONTEXT INSPECTOR / FAVORITES / COMPACT
// =============================================================================
function compactHistoryMessages(chat){return(chat?.messages||[]).filter(m=>(m.role==='user'||m.role==='assistant')&&m.status!=='streaming'&&!m.compactSummary)}
function compactStartIndex(history,compact){if(!compact?.summary||!compact.throughMessageId)return 0;const idx=history.findIndex(m=>m.id===compact.throughMessageId);return idx>=0?idx+1:0}
function buildCompactSource(chat,settings){const cfg=currentCompactionSettings();const history=compactHistoryMessages(chat);const start=compactStartIndex(history,chat?.compact);const pending=history.slice(start);const older=pending.slice(0,Math.max(0,pending.length-cfg.recentMessages));const previousCompact=chat?.compact?.summary?{summary:String(chat.compact.summary||'').slice(0,cfg.maxSummaryChars),throughMessageId:chat.compact.throughMessageId||null,sourceCount:Number(chat.compact.sourceCount)||0,updatedAt:chat.compact.updatedAt||null,method:chat.compact.method||'',model:chat.compact.model||''}:null;const sourceMessages=older.map(m=>({id:m.id,role:m.role,createdAt:m.createdAt||'',status:m.status||'',text:compactMessageText(m,{maxChars:1400}),files:(m.attachments||[]).map(raw=>{const f=resolveAttachmentSnapshot(raw);return{sourceId:f.sourceId||'',name:f.name||'',type:f.type||'',size:Number(f.size)||0,extractor:f.extractor||'metadata',truncated:Boolean(f.truncated),warning:f.warning||''}})}));return{chatId:chat?.id||'',title:chat?.title||'',project:projectName(chat?.projectId||'inbox'),sourceCount:sourceMessages.length,sourceTokenEstimate:approxTokens(JSON.stringify(sourceMessages)),throughMessageId:older.at(-1)?.id||null,previousThroughMessageId:chat?.compact?.throughMessageId||null,previousCompact,unsummarizedCount:pending.length,recentKeptCount:Math.min(pending.length,cfg.recentMessages),currentStatus:{modelId:settings?.modelId||'',baseUrl:settings?.baseUrl||'',operationMode:settings?.operationMode||'chat',filesOnly:Boolean(settings?.filesOnly),projectContext:chatUsesProjectMemory(chat),compactUpdatedAt:chat?.compact?.updatedAt||null},messages:sourceMessages}}
function buildLlmCompactPayload(settings,source){const cfg=currentCompactionSettings();const maxTokens=Math.max(250,Math.ceil(cfg.maxSummaryChars/4));const systemPrompt=['Ты сжимаешь историю чата для будущего контекста модели.','Используй только предоставленный transcript. Ничего не выдумывай и явно пиши "не указано", если данных нет.','Если source.previousCompact есть, обязательно merge/объедини previousCompact с новыми messages: сохрани старые решения, ограничения, файлы и открытые вопросы, затем добавь новые сведения без потерь.','Сохрани: цели пользователя, важные решения/decisions, проверенные факты, ограничения/constraints, открытые вопросы/questions, важные файлы/files и ссылки, текущие настройки/статус, следующий шаг.','Не включай секреты, API key, base64, встроенные данные изображений и полный текст файлов.',`Ответ верни коротким структурированным Markdown на русском языке, не длиннее ${cfg.maxSummaryChars} символов, с заголовками: Цель, Решения, Факты, Ограничения, Файлы и ссылки, Открытые вопросы, Текущий статус, Следующий шаг.`].join('\n');const userContent='[CHAT COMPACT SOURCE]\n'+JSON.stringify(source,null,2);const payload={model:settings.modelId,messages:[{role:'system',content:systemPrompt},{role:'user',content:userContent}],temperature:0.1,stream:false,max_tokens:maxTokens};return payload}
async function runLlmCompactRequest(chat,settings){const source=buildCompactSource(chat,settings);if(!source.sourceCount)throw apiError({kind:'compact_empty',message:'Недостаточно старой истории для сжатия.'});const payload=buildLlmCompactPayload(settings,source);const r=await fetchWithTimeout(buildEndpointUrl(settings.baseUrl,'chat'),{method:'POST',headers:headersFor(settings),body:JSON.stringify(payload)},requestTimeouts().chat,'/chat/completions compact',settings);await ensureOk(r,'/chat/completions compact');const json=await parseJsonStrict(r,'/chat/completions compact');const{text}=extractNonStreamContent(json);return{summary:text,source}}
function compactRetryDelay(attempt){return new Promise(resolve=>setTimeout(resolve,Math.min(700,120+attempt*160)))}
async function runLlmCompactWithRetries(chat,settings,onAttempt=()=>{}){const cfg=currentCompactionSettings();let lastError=null;for(let attempt=1;attempt<=cfg.retryAttempts;attempt++){onAttempt(attempt,cfg.retryAttempts);try{return await runLlmCompactRequest(chat,settings)}catch(e){lastError=e;if(attempt<cfg.retryAttempts)await compactRetryDelay(attempt)}}throw lastError||apiError({kind:'compact_failed',message:'ИИ-сжатие не удалось.'})}
function compactMetricSettings(settings){return{...settings,operationMode:'chat',stream:false,compareMode:false,jsonMode:false,structuredMode:false,thinkingMode:false,filesOnly:false,autoCompact:false}}
function compactSettingsForChat(chat){return compactMetricSettings(settingsForTargetChat(chat))}
function estimateCompactPayload(chat,settings,compactOverride){const old=chat.compact;try{if(arguments.length>=3)chat.compact=compactOverride;const payload=buildPayload(chat,compactMetricSettings(settings),false);const json=JSON.stringify(payload);return{tokens:approxTokens(json),bytes:estimatePayloadBytes(payload)}}finally{chat.compact=old}}
function compactModelWindow(settings={}){const resolver=window.LocalChatAI?.contextWindow;if(resolver?.resolveModelContextWindow)return resolver.resolveModelContextWindow(settings,{modelDetails:state.modelDetails,models:state.models,docReadingMode:Boolean(settings.docReadingMode)});const manual=Number(settings.contextWindowTokens);if(Number.isFinite(manual)&&manual>=512)return Math.floor(manual);const modelId=String(settings.modelId||'').trim();const candidates=[];if(state.modelDetails&&typeof state.modelDetails==='object')candidates.push(state.modelDetails[modelId]);const modelRecord=(state.models||[]).find(item=>item&&typeof item==='object'&&(item.id===modelId||item.name===modelId||item.model===modelId));if(modelRecord)candidates.push(modelRecord);for(const item of candidates){if(!item||typeof item!=='object')continue;for(const key of['contextWindow','context_window','context_length','max_context_tokens','maxContextTokens','maxInputTokens','inputTokenLimit']){const value=Number(item[key]);if(Number.isFinite(value)&&value>=512)return Math.floor(value)}}return settings.docReadingMode?4096:DEFAULT_CONTEXT_WINDOW_TOKENS}
function compactStatusLabel(status){return status==='recommended'?'рекомендуется':status==='can-compact'?'можно сжать':'не нужно'}
function getCompactState(chat,settings,{payloadTokens=null,payloadBytes=null}={}){const safeSettings=compactMetricSettings(settings||readSettingsSnapshot());const source=buildCompactSource(chat,safeSettings);let tokens=Number(payloadTokens);let bytes=Number(payloadBytes);if(!Number.isFinite(tokens)||!Number.isFinite(bytes)){const estimated=estimateCompactPayload(chat,safeSettings);tokens=estimated.tokens;bytes=estimated.bytes}const budgetTokens=compactModelWindow(safeSettings);const usageRatio=budgetTokens>0?tokens/budgetTokens:0;const budgetPercent=Math.round(usageRatio*1000)/10;const compactExists=Boolean(chat?.compact?.summary);const hasSource=source.sourceCount>0;const canByBudget=usageRatio>=COMPACT_CAN_RATIO;const recommendedByBudget=usageRatio>=COMPACT_RECOMMENDED_RATIO;const canByNew=source.sourceTokenEstimate>=COMPACT_CAN_NEW_TOKENS;const recommendedByNew=source.sourceTokenEstimate>=COMPACT_RECOMMENDED_NEW_TOKENS;const status=(recommendedByBudget||recommendedByNew)?'recommended':(canByBudget||canByNew)?'can-compact':'safe';const canCompact=hasSource&&status!=='safe';const reason=!hasSource&&compactExists?'already_compacted':!hasSource?'not_enough_old_messages':status==='recommended'?'threshold_recommended':status==='can-compact'?'threshold_can_compact':'too_early';const label=compactStatusLabel(status);const description=`${label}: следующий запрос ≈${tokens.toLocaleString()} ток., новых сжимаемых ≈${source.sourceTokenEstimate.toLocaleString()} ток.`;return{status,label,reason,canCompact,hasSource,estimatedTokens:tokens,estimatedBytes:bytes,budgetTokens,budgetPercent,newTokens:source.sourceTokenEstimate,newMessageCount:source.sourceCount,unsummarizedCount:source.unsummarizedCount,throughMessageId:source.throughMessageId,previousThroughMessageId:source.previousThroughMessageId,thresholds:{canRatio:COMPACT_CAN_RATIO,recommendedRatio:COMPACT_RECOMMENDED_RATIO,canNewTokens:COMPACT_CAN_NEW_TOKENS,recommendedNewTokens:COMPACT_RECOMMENDED_NEW_TOKENS},description,source}}
function compactReductionPercent(beforeTokens,afterTokens){return beforeTokens>0?Math.round(((beforeTokens-afterTokens)/beforeTokens)*1000)/10:0}
function trimCompactSummaryToTokenBudget(summary,tokenBudget){const limit=currentCompactionSettings().maxSummaryChars;let text=stripCompactUnsafeData(String(summary||'')).trim().slice(0,limit);const budget=Math.max(24,Math.floor(Number(tokenBudget)||0));let trimmed=false;while(approxTokens(text)>budget&&text.length>240){text=text.slice(0,Math.floor(text.length*.72)).trim();trimmed=true}if(trimmed){const note='\n\n[Сокращено автоматически, чтобы следующий запрос стал меньше.]';while(approxTokens(text+note)>budget&&text.length>160)text=text.slice(0,Math.floor(text.length*.82)).trim();text=(text+note).slice(0,limit)}return{text,trimmed}}
function buildCompactMetrics(chat,settings,compact,before=null){const beforePayload=before||estimateCompactPayload(chat,settings);const afterPayload=estimateCompactPayload(chat,settings,compact);const summaryTokens=approxTokens(compact.summary||'');return{beforeTokens:beforePayload.tokens,afterTokens:afterPayload.tokens,beforeBytes:beforePayload.bytes,afterBytes:afterPayload.bytes,reductionPercent:compactReductionPercent(beforePayload.tokens,afterPayload.tokens),summaryTokens,budgetTokens:compactModelWindow(settings)}}
function normalizeCompactCandidate(chat,settings,source,before,candidate,{allowTrim=false}={}){const limit=currentCompactionSettings().maxSummaryChars;let summary=stripCompactUnsafeData(String(candidate.summary||'')).trim().slice(0,limit);let warning=candidate.warning||'';let compact={summary,throughMessageId:candidate.throughMessageId||source.throughMessageId||null,updatedAt:candidate.updatedAt||nowIso(),sourceCount:candidate.sourceCount||source.sourceCount||0,method:candidate.method||'local-compact',model:candidate.model||'',fallbackReason:candidate.fallbackReason||'',warning};let metrics=buildCompactMetrics(chat,settings,compact,before);if(metrics.afterTokens>=metrics.beforeTokens&&allowTrim){const emptyAfter=estimateCompactPayload(chat,settings,{...compact,summary:''});const budget=metrics.beforeTokens-emptyAfter.tokens-12;if(budget>24){const trimmed=trimCompactSummaryToTokenBudget(summary,budget);compact={...compact,summary:trimmed.text,warning:trimmed.trimmed?'Summary сокращено: исходный вариант увеличивал следующий запрос.':warning};metrics=buildCompactMetrics(chat,settings,compact,before)}}const ok=metrics.afterTokens<metrics.beforeTokens;compact={...compact,metrics,sourceTokenEstimate:metrics.beforeTokens,summaryTokenEstimate:metrics.summaryTokens,currentPayloadTokenEstimate:metrics.afterTokens,compressionRatio:metrics.beforeTokens?Number((metrics.afterTokens/metrics.beforeTokens).toFixed(3)):0,percentSaved:Math.max(0,metrics.reductionPercent)};return{ok,compact,metrics}}
function compactSourceRevision(chat){return JSON.stringify([chat.messages,chat.compact])}
async function applyCompactSummary(chat,compact,{sourceRevision=null}={}){const limit=currentCompactionSettings().maxSummaryChars;const candidate={summary:String(compact.summary||'').slice(0,limit),throughMessageId:compact.throughMessageId||null,updatedAt:compact.updatedAt||nowIso(),sourceCount:compact.sourceCount||0,method:compact.method||'local-compact',model:compact.model||'',fallbackReason:compact.fallbackReason||'',warning:compact.warning||'',metrics:compact.metrics||null,sourceTokenEstimate:compact.sourceTokenEstimate||compact.metrics?.beforeTokens||0,summaryTokenEstimate:compact.summaryTokenEstimate||compact.metrics?.summaryTokens||0,currentPayloadTokenEstimate:compact.currentPayloadTokenEstimate||compact.metrics?.afterTokens||0,compressionRatio:compact.compressionRatio||0,percentSaved:Number.isFinite(compact.percentSaved)?compact.percentSaved:(compact.metrics?.reductionPercent||0)};if(getChat(chat.id)!==chat||(sourceRevision!==null&&compactSourceRevision(chat)!==sourceRevision))throw new Error('Чат удалён или изменён во время сжатия.');const updatedAt=nowIso();const onCommitted=()=>{if(getChat(chat.id)!==chat||(sourceRevision!==null&&compactSourceRevision(chat)!==sourceRevision))throw new Error('Чат удалён или изменён во время сжатия.');chat.compact=candidate;chat.updatedAt=updatedAt;};await persistChat({...chat,compact:candidate,updatedAt},{sourceChat:chat,sourceRevision,onCommitted});if(chat.id===state.currentChatId)updatePayloadIndicator();renderChatList()}
function llmCompactUnavailableReason(settings,support){return!settings.baseUrl?'Base URL пустой':settings.authMode!=='none'&&!settings.apiKey?'API key пустой':!settings.modelId?'Model ID пустой':operationUnsupportedText('chat',support)}
async function tryBuildLlmCompact(chat,settings,before,{allowTrim=false,onAttempt=()=>{},onCheck=()=>{}}={}){const result=await runLlmCompactWithRetries(chat,settings,onAttempt);onCheck();const candidate=normalizeCompactCandidate(chat,settings,result.source,before,{summary:result.summary,throughMessageId:result.source.throughMessageId,sourceCount:result.source.sourceCount,method:'llm-compact',model:settings.modelId,updatedAt:nowIso()},{allowTrim});if(!candidate.ok)throw apiError({kind:'compact_not_smaller',message:`LLM summary не уменьшил следующий запрос: было ${candidate.metrics.beforeTokens}, стало ${candidate.metrics.afterTokens}`});return candidate.compact}
function setCompactFailure(chat,settings,source,reason){if(getChat(chat.id)!==chat)return;const warning=`Сжатие не применено: ${reason}. Можно позже запустить ручное «Сжать контекст».`;if(chat.compact?.summary)chat.compact={...chat.compact,warning};else chat.compact={summary:'',throughMessageId:null,updatedAt:nowIso(),sourceCount:source?.sourceCount||0,method:'llm-compact-failed',model:settings.modelId||'',warning};chat.updatedAt=nowIso();if(chat.id===state.currentChatId)updatePayloadIndicator();renderChatList();schedulePersist(chat.id)}
async function autoCompactAfterResponse(chat,settings){
  if(!autoCompactEligible(chat,settings))return;
  const support=getOperationSupport('chat',settings),before=estimateCompactPayload(chat,settings),source=buildCompactSource(chat,settings),sourceRevision=compactSourceRevision(chat);
  setCompactStatus(chat.id,{running:true,phase:'prepare',message:'Подготовка автоматического сжатия.'});
  try{
    if(!(settings.baseUrl&&(settings.authMode==='none'||settings.apiKey)&&settings.modelId&&support.supported))throw apiError({kind:'compact_unavailable',message:llmCompactUnavailableReason(settings,support)});
    const compact=await tryBuildLlmCompact(chat,settings,before,{onAttempt:(attempt,total)=>setCompactStatus(chat.id,{running:true,phase:'request',model:settings.modelId,message:`Запрос к модели: попытка ${attempt}/${total}.`}),onCheck:()=>setCompactStatus(chat.id,{running:true,phase:'check',message:'Проверка уменьшения контекста.'})});
    setCompactStatus(chat.id,{running:true,phase:'save',message:'Сохранение сжатого контекста.'});
    await applyCompactSummary(chat,compact,{sourceRevision});
    setCompactStatus(chat.id,{running:false,phase:'success',message:'Контекст автоматически сжат.',model:compact.model,metrics:compact.metrics});
    toast('Контекст автоматически сжат.','success',4500);
  }catch(error){const n=normalizeThrown(error,'compact');setCompactFailure(chat,settings,source,n.message);setCompactStatus(chat.id,{running:false,phase:n.kind==='compact_not_smaller'?'not-applied':'error',message:`Автосжатие не применено: ${n.message}`});toast(`Автосжатие не применено: ${n.message}`,'warn',8500)}
  finally{if(!getChat(chat.id))setCompactStatus(chat.id,null);else if(isCompacting(chat.id))setCompactStatus(chat.id,{...getCompactStatus(chat.id),running:false})}
}
async function manualCompactContext(chatId=null){
  const c=chatId?getChat(chatId):getCurrentChat();if(!c)return;
  if(isBusy(c.id)||isCompacting(c.id)){toast('Дождитесь завершения текущего запроса или сжатия.','warn');return}
  let settings=compactSettingsForChat(c),eligibility=getCompactState(c,settings),source=eligibility.source;
  if(!eligibility.canCompact){toast(`Сжимать пока рано. ${eligibility.description}`,'info',7000);return}
  const ok=await confirmDialog('Сжать историю?',`Будет сжато ${source.sourceCount} сообщений. Следующий запрос: ≈${eligibility.estimatedTokens.toLocaleString()} ток. Исходная история останется в чате.`,'Сжать');
  if(!ok)return;
  if(getChat(c.id)!==c||isBusy(c.id)||isCompacting(c.id)){toast('Чат изменён или занят. Сжатие не запущено.','warn');return}
  settings=compactSettingsForChat(c);eligibility=getCompactState(c,settings);source=eligibility.source;
  if(!eligibility.canCompact){setCompactStatus(c.id,{running:false,phase:'not-applied',message:'Сжатие не применено: недостаточно новой истории.'});return}
  const before=estimateCompactPayload(c,settings),sourceRevision=compactSourceRevision(c);let compact=null,fallbackReason='';
  setCompactStatus(c.id,{running:true,phase:'prepare',message:'Подготовка безопасного текста истории.'});
  try{
    const support=getOperationSupport('chat',settings);
    if(settings.baseUrl&&(settings.authMode==='none'||settings.apiKey)&&settings.modelId&&support.supported){
      try{compact=await tryBuildLlmCompact(c,settings,before,{onAttempt:(attempt,total)=>setCompactStatus(c.id,{running:true,phase:'request',model:settings.modelId,message:`Запрос к модели: попытка ${attempt}/${total}.`}),onCheck:()=>setCompactStatus(c.id,{running:true,phase:'check',message:'Проверка уменьшения контекста.'})})}catch(error){fallbackReason=normalizeThrown(error,'compact').message;toast('ИИ-сжатие не удалось. Использую локальное сжатие.','warn',6500)}
    }else fallbackReason=llmCompactUnavailableReason(settings,support);
    if(!compact){
      setCompactStatus(c.id,{running:true,phase:'local',message:'Локальное сжатие истории.'});
      const history=compactHistoryMessages(c),start=compactStartIndex(history,c.compact),cfg=currentCompactionSettings(),older=history.slice(start).slice(0,Math.max(0,history.slice(start).length-cfg.recentMessages));
      const summary=[source.previousCompact?.summary?`Previous compact summary:\n${source.previousCompact.summary}`:'',buildLocalCompactSummary(older)].filter(Boolean).join('\n\n');
      setCompactStatus(c.id,{running:true,phase:'check',message:'Проверка уменьшения после локального сжатия.'});
      const candidate=normalizeCompactCandidate(c,settings,source,before,{summary,throughMessageId:source.throughMessageId,sourceCount:source.sourceCount,method:'local-compact',model:'local-compact',fallbackReason,updatedAt:nowIso()},{allowTrim:true});
      if(!candidate.ok){setCompactStatus(c.id,{running:false,phase:'not-applied',message:'Сжатие не применено: следующий запрос не стал меньше.',metrics:candidate.metrics});return}
      compact=candidate.compact;
    }
    setCompactStatus(c.id,{running:true,phase:'save',message:'Сохранение сжатого контекста.'});
    await applyCompactSummary(c,compact,{sourceRevision});
    const message=compact.method==='local-compact'?'Контекст сжат локально.':'Контекст сжат.';
    setCompactStatus(c.id,{running:false,phase:'success',message,model:compact.model,metrics:compact.metrics});toast(message,'success',6500);
  }catch(error){const n=normalizeThrown(error,'compact');setCompactStatus(c.id,{running:false,phase:'error',message:`Сжатие не применено: ${n.message}`});toast(`Сжатие не применено: ${n.message}`,'error',8500)}
  finally{if(!getChat(c.id))setCompactStatus(c.id,null);else if(isCompacting(c.id))setCompactStatus(c.id,{...getCompactStatus(c.id),running:false})}
}
function compactIncludedInPayload(chat,settings,payload){const summary=String(chat?.compact?.summary||'').trim();const throughMessageId=chat?.compact?.throughMessageId||null;if(!summary||!throughMessageId||settings.filesOnly)return false;const history=(chat.messages||[]).filter(m=>(m.role==='user'||m.role==='assistant')&&m.status!=='streaming');if(history.findIndex(m=>m.id===throughMessageId)<0)return false;return(payload?.messages||[]).some(message=>String(message.content||'').includes(summary))}
function redactedImageBytesLabel(bytes){const n=Math.max(0,Number(bytes)||0);if(n>=1048576)return`${(n/1048576).toFixed(1)} MB`;return`${Math.max(.1,n/1024).toFixed(1)} KB`}
function redactedImageDataUrl(url,bytes=0){const text=String(url||'');if(!/^data:image\/[a-z0-9.+-]+;base64,/i.test(text))return text;const prefix=text.match(/^data:image\/[a-z0-9.+-]+;base64,/i)?.[0]||'data:image/*;base64,';const n=Number(bytes)||dataUrlBytes(text)||0;return`${prefix}<redacted ${redactedImageBytesLabel(n)}>`}
function redactPayloadForInspector(value){if(typeof value==='string')return redactedImageDataUrl(value).replace(/\b[A-Za-z0-9+/]{160,}={0,2}\b/g,'<redacted base64>');if(Array.isArray(value))return value.map(redactPayloadForInspector);if(value&&typeof value==='object'){const out={};for(const[k,v]of Object.entries(value)){if((k==='dataUrl'||k==='previewUrl'||k==='url'||k==='src')&&typeof v==='string'&&/^data:image\//i.test(v))out[k]=redactedImageDataUrl(v,value.sendBytes||value.originalBytes);else out[k]=redactPayloadForInspector(v)}return out}return value}
function showContextInspector(){try{const draft=buildDraftChatForPayload();const s=settingsForTargetChat(draft);const payload=buildPayload(draft,s,s.stream&&!s.compareMode);const bytes=estimatePayloadBytes(payload);const tokens=approxTokens(JSON.stringify(payload));const safePayload=redactPayloadForInspector(payload);const payloadText=JSON.stringify(payload.messages||[]);const payloadBudget=typeof payloadBudgetDiagnosticsForPayload==='function'?payloadBudgetDiagnosticsForPayload(payload):null;const sources=collectFileSources(draft);const projectSources=selectedProjectSources(draft);const agentSources=selectAgentRetrievalSources(draft,s);const compactState=getCompactState(draft,s,{payloadTokens:tokens,payloadBytes:bytes});const compact=draft.compact?{...draft.compact,includedInPayload:compactIncludedInPayload(draft,s,payload),state:compactState}:null;const includedText=text=>Boolean(text&&payloadText.includes(String(text).slice(0,120)));const webStatus=typeof webSearchStatusSnapshot==='function'?webSearchStatusSnapshot():{status:'unknown'};const sourceStrategy=typeof buildSourceStrategyDiagnostics==='function'?buildSourceStrategyDiagnostics(draft,s,{projectSources,agentSources,webStatus}):null;const view={estimated:{bytes,tokens},payloadBudget,compactState,sourceStrategy,semanticSearch:semanticSearchStatusSnapshot(),webSearch:{enabled:Boolean(s.webSearch&&!s.filesOnly),resultCount:s.webSearchResultCount,status:webStatus},mode:{filesOnly:s.filesOnly,citeFiles:s.citeFiles,autoCompact:s.autoCompact},systemPrompt:{enabled:s.systemPromptEnabled!==false,chars:(s.systemPrompt||'').length,includedInPayload:Boolean((s.systemPromptEnabled!==false)&&(s.systemPrompt||'').trim()&&payloadText.includes(s.systemPrompt))},project:projectName(draft.projectId),projectContext:buildProjectContext(draft),projectIndex:getChatProjectIndex(draft),compact,fileSources:sources.map(f=>({sourceId:f.sourceId,name:f.name,size:f.size,chars:f.text?.length||0,tokens:approxTokens(f.text),extractor:f.extractor,mediaKind:f.mediaKind||'',image:f.image?{width:f.image.width,height:f.image.height,originalMime:f.image.originalMime,sendMime:f.image.sendMime,originalBytes:f.image.originalBytes,sendBytes:f.image.sendBytes,resized:f.image.resized,strippedMetadata:f.image.strippedMetadata,unsupportedReason:f.image.unsupportedReason}:null,truncated:Boolean(f.truncated),warning:f.warning||'',includedInPayload:includedText(f.text)})),projectSources:projectSources.map(p=>({sourceId:p.sourceId,path:p.path,startLine:p.startLine,endLine:p.endLine,chars:(p.text||'').length,score:p.score,includedInPayload:includedText(p.text)})),agentSources:agentSources.map(a=>({sourceId:a.sourceId,fileName:a.fileName,chars:(a.text||'').length,score:a.score,includedInPayload:includedText(a.text)})),payload:safePayload};const humanSummary=(window.LocalChatAI?.core?.buildContextInspectorHumanSummary?.(view))||'Предпросмотр следующего запроса.';alertDialog('Инспектор контекста',humanSummary,`<textarea class="inspector-textarea" readonly>${escapeHtml(JSON.stringify(view,null,2))}</textarea>`,{large:true})}catch(e){alertDialog('Контекст недоступен',e.message||String(e))}}
function showCompactSummary(){const c=getCurrentChat();const compact=c?.compact||{};const m=compact.metrics||{};const st=c?getCompactState(c,readSettingsSnapshot()):null;const meta=[`Сжато сообщений: ${compact.sourceCount||0}`,compact.method?`метод: ${compact.method}`:'',compact.model?`модель: ${compact.model}`:'',Number.isFinite(m.afterTokens)?`следующий запрос после сжатия: ≈${Number(m.afterTokens).toLocaleString()} ток.`:'',st?`текущий следующий запрос: ≈${st.estimatedTokens.toLocaleString()} ток.`:'',st?`новых сжимаемых: ≈${st.newTokens.toLocaleString()} ток.`:'',st?`статус: ${st.label} (${st.status})`:'',Number.isFinite(m.reductionPercent)?`экономия: ${m.reductionPercent}%`:'',Number.isFinite(m.summaryTokens)?`сводка: ≈${m.summaryTokens.toLocaleString()} ток.`:'',compact.fallbackReason?`резервный метод: ${compact.fallbackReason}`:'',compact.warning?`предупреждение: ${compact.warning}`:''].filter(Boolean).join(' · ');alertDialog('Краткая сводка',meta,`<textarea class="inspector-textarea" readonly>${escapeHtml(compact.summary||'Сжатой сводки пока нет.')}</textarea>`,{large:true})}
function buildFileIndex(){const out=[];const seen=new Set();activeRegistryFiles().forEach(f=>{seen.add(f.id);out.push({registryFileId:f.id,chatId:'',projectId:f.projectId||'inbox',chatTitle:'Библиотека',messageId:'',name:f.name||'',type:f.type||'',text:f.text||'',createdAt:f.createdAt||'',sourceId:'LIB',kind:'registry'})});state.chats.forEach(c=>{(c.messages||[]).forEach(m=>{(m.attachments||[]).forEach(raw=>{const f=resolveAttachmentSnapshot(raw);if(f.fileId&&seen.has(f.fileId))return;out.push({registryFileId:f.fileId||'',chatId:c.id,projectId:c.projectId||'inbox',chatTitle:c.title,messageId:m.id,name:f.name||'',type:f.type||'',text:f.text||'',createdAt:m.createdAt||c.updatedAt||'',sourceId:f.sourceId||'',kind:f.fileId?'snapshot':'chat'})})})});return out}
function fileIndexKindLabel(kind){return kind==='registry'?'Библиотека':kind==='snapshot'?'Снимок вложения':'Чат'}
function snippetAround(text,query,r=FILE_SEARCH_SNIPPET_RADIUS){const src=String(text||'');const i=src.toLowerCase().indexOf(String(query||'').toLowerCase());if(i<0)return src.slice(0,Math.min(src.length,r*2));const s=Math.max(0,i-r),e=Math.min(src.length,i+String(query).length+r);return src.slice(s,e)}
function openFileSearch(){if(!dom.fileSearchBackdrop)return;dom.fileSearchProjectFilter.innerHTML='<option value="all">Все проекты</option>'+state.projects.map(p=>`<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');dom.fileSearchProjectFilter.value='all';dom.fileSearchInput.value='';dom.fileSearchTypeFilter.value='';dom.fileSearchCurrentChatOnly.checked=false;dom.fileSearchResults.innerHTML='<div class="chat-empty">Поиск найдёт вложения в чатах, снимки старых вложений и файлы из библиотеки.</div>';showDialogBackdrop(dom.fileSearchBackdrop,{focusTarget:dom.fileSearchInput})}
function runFileSearch(){const q=String(dom.fileSearchInput.value||'').trim();const p=dom.fileSearchProjectFilter.value||'all';const t=String(dom.fileSearchTypeFilter.value||'').trim().toLowerCase();const onlyCurrent=Boolean(dom.fileSearchCurrentChatOnly.checked);const idx=buildFileIndex().filter(x=>{if(p!=='all'&&x.projectId!==p)return false;if(onlyCurrent&&x.chatId!==state.currentChatId)return false;if(t&&!(x.name.toLowerCase().includes(t)||x.type.toLowerCase().includes(t)||fileIndexKindLabel(x.kind).toLowerCase().includes(t)))return false;if(!q)return true;const h=(x.name+' '+x.text+' '+fileIndexKindLabel(x.kind)).toLowerCase();return h.includes(q.toLowerCase())});dom.fileSearchResults.innerHTML=idx.slice(0,120).map((x,i)=>{const sn=snippetAround(x.text,q||x.name);const hs=q?escapeHtml(sn).replace(new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'ig'),m=>`<mark class="hl">${m}</mark>`):escapeHtml(sn);const kind=fileIndexKindLabel(x.kind);const openBtn=x.chatId?`<button class="btn btn-secondary btn-sm" data-file-open="${escapeHtml(x.chatId)}">Открыть чат</button>`:'';const addBtn=x.registryFileId?`<button class="btn btn-primary btn-sm" data-file-add="${escapeHtml(x.registryFileId)}">Прикрепить к сообщению</button>`:'';return`<div class="file-result"><div class="file-result-head"><div><div class="file-result-name">${escapeHtml(x.name)} <span class="file-result-meta">[${escapeHtml(x.sourceId||kind)}]</span></div><div class="file-result-meta">${escapeHtml(kind)} · ${escapeHtml(projectName(x.projectId))} · ${escapeHtml(x.chatTitle)} · ${escapeHtml(x.type||'')}</div></div><div class="file-result-actions">${addBtn}${openBtn}<button class="btn btn-secondary btn-sm" data-file-quote="${i}">Цитата</button></div></div><div class="file-result-snippet">${hs}</div></div>`}).join('')||'<div class="chat-empty">Ничего не найдено. Поиск смотрит в чаты, снимки вложений и библиотеку.</div>';dom.fileSearchResults.dataset.results=JSON.stringify(idx.slice(0,120).map(x=>({chatId:x.chatId,registryFileId:x.registryFileId,name:x.name,snippet:snippetAround(x.text,q||x.name)})))}
function bindCompareSyncScroll(){const bodies=[...(dom.compareColumns?.querySelectorAll('.compare-col-body')||[])];let syncing=false;bodies.forEach(b=>b.onscroll=null);if(!state.compareUi.syncScroll)return;bodies.forEach((el,idx)=>{el.onscroll=()=>{if(syncing)return;syncing=true;const ratio=el.scrollTop/Math.max(1,el.scrollHeight-el.clientHeight);bodies.forEach((o,j)=>{if(j!==idx)o.scrollTop=ratio*Math.max(0,o.scrollHeight-o.clientHeight)});syncing=false}})}
function compareVariantLabel(index){let value=Math.max(0,Number(index)||0);let label='';do{label=String.fromCharCode(65+(value%26))+label;value=Math.floor(value/26)-1}while(value>=0);return label}
function ensureCompareSummary(results){let summary=dom.compareBox?.querySelector('.compare-summary');if(results.length&&!summary){summary=document.createElement('div');summary.className='compare-summary';dom.compareColumns.before(summary)}if(!summary)return;summary.hidden=!results.length;summary.innerHTML=results.length?`<span class="compare-summary-label">A/B</span><span>Сравнение без автоматического победителя</span><span>${results.length} отв.</span>`:''}
function renderComparePanel(){if(!dom.compareBackdrop||!dom.compareColumns)return;const results=state.compareUi.results||[];dom.comparePromptBlock.textContent=state.compareUi.lastPrompt||'';dom.comparePromptBlock.classList.toggle('collapsed',Boolean(state.compareUi.promptCollapsed));dom.comparePromptToggleBtn.textContent=state.compareUi.promptCollapsed?'Показать запрос':'Свернуть запрос';dom.compareColumns.innerHTML=results.map((r,idx)=>{const status=r.status==='complete'?'Готово':r.status==='stopped'?'Остановлено':'Ошибка';const statusClass=r.status==='complete'?'ok':r.status==='stopped'?'warn':'bad';const label=compareVariantLabel(idx);const sourcePanel=typeof renderSourceManifestPanel==='function'?renderSourceManifestPanel(r.sourceManifest||[],r.content||''):'';const err=r.error||r.compareError||null;const body=r.collapsed?'':(err||r.status==='error'?`<div class="compare-error-card" role="alert"><strong>${escapeHtml(err?.title||'Ошибка')}</strong><p>${escapeHtml(err?.message||r.content||'')}</p>${err?.hint?`<p class="compare-error-hint">${escapeHtml(err.hint)}</p>`:''}</div>`:`${renderMarkdown(r.content||'',{sourceManifest:r.sourceManifest||[]})}${sourcePanel}`);return`<section class="compare-col ${r.collapsed?'compare-result-collapsed':''}${err||r.status==='error'?' compare-col-error':''}" data-compare-col="${idx}"><header class="compare-col-head"><div class="compare-model-title"><span class="compare-model-badge" aria-label="Вариант ${label}">${label}</span><span class="compare-status ${statusClass}">${status}</span><div class="compare-col-title model-id-full" title="${escapeHtml(r.modelId)}">${escapeHtml(r.modelId)}</div></div><div class="compare-actions"><button class="btn btn-secondary btn-sm" data-compare-collapse="${idx}">${r.collapsed?'Развернуть':'Свернуть'}</button><button class="btn btn-secondary btn-sm" data-compare-copy="${idx}">Копировать</button><button class="btn btn-primary btn-sm" data-compare-pick="${idx}">В чат</button></div></header><div class="compare-col-metrics"><span>${r.meta?.durationMs||0} мс</span><span>≈${approxTokens(r.content||'')} ток.</span><span>${(r.content||'').length} зн.</span>${r.meta?.skipped?'<span>пропуск</span>':''}</div><div class="compare-col-body md">${body}</div></section>`}).join('');ensureCompareSummary(results);bindCompareSyncScroll();if(results.length){if(dom.compareBackdrop.classList.contains('visible'))dom.compareBackdrop.classList.add('visible');else showDialogBackdrop(dom.compareBackdrop,{focusTarget:dom.compareCloseBtn,opener:dom.sendBtn})}}
async function toggleFavoriteMessage(id){const c=getCurrentChat();const m=c?.messages.find(x=>x.id===id);if(!m)return;m.favorite=!m.favorite;c.updatedAt=nowIso();markChatSearchDirty(c);renderAll();await persistChat(c).catch(console.warn)}
async function forkFromMessage(id){
  const found=findMessageInChats(id);
  const source=found?.chat;
  const index=found?.index??-1;
  if(!source||index<0)return null;
  if(state.storage?.loading){toast('Локальные данные ещё загружаются.','warn');return null}
  if(chatMutationLock.busy){toast('Дождитесь завершения операции с чатами.','warn');return null}
  if(isBusy(source.id)){toast('Сначала остановите генерацию.','warn');return null}
  chatMutationLock.busy=true;
  try{
    if(typeof isConnectionProfileViewMode==='function'&&!isConnectionProfileViewMode()&&!(await requestConnectionProfileClose()))return null;
    saveDraft(state.currentChatId);
    const previousChat=getCurrentChat();
    const fork=clone(source);
    fork.id=uid('chat');
    fork.title=`${source.title||'Чат'} — fork`.slice(0,90);
    fork.createdAt=nowIso();
    fork.updatedAt=fork.createdAt;
    fork.pinned=false;
    fork.messages=fork.messages.slice(0,index+1).map(message=>({
      ...message,
      id:uid('msg'),
      attachments:(message.attachments||[]).map(file=>({...file,id:uid('file')}))
    }));
    fork.compact={summary:'',throughMessageId:null,updatedAt:null,sourceCount:0};
    fork.draft=normalizeChatDraft({},fork);
    rebuildChatSearchText(fork);
    const durable=Boolean(state.storage?.enabled);
    if(durable)await persistChatCreationAtomically(fork,{switchTo:true,previousChat});
    state.chats.unshift(fork);
    state.currentChatId=fork.id;
    state.activeProjectId=fork.projectId;
    syncActiveAgentForCurrentChat();
    if(fork.settings)applySettings(fork.settings,{keepApiKey:true});
    if(typeof syncCurrentChatConnection==='function')syncCurrentChatConnection();
    if(typeof resetWebSearchStatus==='function')resetWebSearchStatus(fork.id);
    restoreDraft(fork.id);
    renderAll();
    toast(durable?'Создана новая ветка':'Ветка создана только в текущем сеансе. После перезапуска она не сохранится.',durable?'success':'warn');
    return fork;
  }catch(error){
    console.warn('Не удалось сохранить новую ветку',error);
    toast('Не удалось сохранить ветку чата. Исходная история сохранена.','error');
    return null;
  }finally{
    chatMutationLock.busy=false;
  }
}
// =============================================================================
// TEMPLATES / STATISTICS / DIALOGS
// =============================================================================
function renderPromptTemplates(){dom.promptTemplateSelect.innerHTML=TEMPLATES.map(t=>`<option value="${t.id}">${escapeHtml(t.title)}</option>`).join('')}
function selectedPromptTemplate(){return TEMPLATES.find(t=>t.id===dom.promptTemplateSelect.value)||TEMPLATES[0]}
function applySelectedTemplateToSystem(){const t=selectedPromptTemplate();dom.systemPrompt.value=t.systemPrompt;saveSettingsToCurrentChat();updatePayloadIndicator();toast(`Шаблон включён: ${t.title}`,'success')}
function insertSelectedTemplatePrompt(){const t=selectedPromptTemplate();dom.messageInput.value+=(dom.messageInput.value.trim()?'\n\n':'')+t.prompt;autoResizeComposer();updateSendAvailability();dom.messageInput.focus()}
async function createChatFromTemplate(templateId){
  const template=TEMPLATES.find(item=>item.id===templateId)||TEMPLATES[0];
  const chat=await createChat({switchTo:true,template:{
    title:template.title,systemPrompt:template.systemPrompt,prompt:template.prompt
  }});
  if(!chat)return null;
  toast('Создан шаблонный чат: '+template.title,'success');
  return chat;
}
function showChatStatistics(){const c=getCurrentChat();if(!c)return;const messages=c.messages||[];const files=messages.flatMap(m=>m.attachments||[]);const chars=messages.reduce((s,m)=>s+String(m.content||'').length,0)+files.reduce((s,f)=>s+String(f.text||'').length,0);const inputTokens=messages.filter(m=>m.role==='user').reduce((s,m)=>s+(m.tokenMetrics?.input||approxTokens(m.content)),0);const outputTokens=messages.filter(m=>m.role==='assistant').reduce((s,m)=>s+(m.tokenMetrics?.output||approxTokens(m.content)),0);const stats={title:c.title,project:projectName(c.projectId),messages:messages.length,userMessages:messages.filter(m=>m.role==='user').length,assistantMessages:messages.filter(m=>m.role==='assistant').length,favorites:favoriteMessageCount(c),files:files.length,fileTextChars:files.reduce((s,f)=>s+String(f.text||'').length,0),estimatedTokens:approxTokens('x'.repeat(chars)),tokenMetrics:{inputTokens,outputTokens,total:inputTokens+outputTokens},createdAt:c.createdAt,updatedAt:c.updatedAt};alertDialog('Статистика чата','Сводка по текущему чату.',`<textarea class="inspector-textarea" readonly>${escapeHtml(JSON.stringify(stats,null,2))}</textarea>`,{large:true})}
function confirmDialog(title,text,okText='Да'){return new Promise(resolve=>{dom.dialogBox.classList.remove('large');dom.dialogExtra.innerHTML='';dom.dialogCancel.classList.remove('hidden');dom.dialogTitle.textContent=title;dom.dialogText.textContent=text;dom.dialogOk.textContent=okText;dom.dialogOk.disabled=false;dom.dialogCancel.textContent='Отмена';showDialogBackdrop(dom.dialogBackdrop,{focusTarget:dom.dialogOk});const cleanup=r=>{hideDialogBackdrop(dom.dialogBackdrop);dom.dialogOk.onclick=null;dom.dialogCancel.onclick=null;resolve(r)};dom.dialogOk.onclick=()=>cleanup(true);dom.dialogCancel.onclick=()=>cleanup(false)})}
function alertDialog(title,text,extraHtml='',{large=false}={}){return new Promise(resolve=>{dom.dialogBox.classList.toggle('large',Boolean(large));dom.dialogTitle.textContent=title;dom.dialogText.textContent=text;dom.dialogExtra.innerHTML=extraHtml;dom.dialogOk.textContent='Закрыть';dom.dialogCancel.classList.add('hidden');showDialogBackdrop(dom.dialogBackdrop,{focusTarget:dom.dialogOk});const cleanup=()=>{hideDialogBackdrop(dom.dialogBackdrop);dom.dialogExtra.innerHTML='';dom.dialogCancel.classList.remove('hidden');dom.dialogOk.onclick=null;resolve()};dom.dialogOk.onclick=cleanup})}

// =============================================================================
// COMMAND MENU
// =============================================================================
function commandDefinitions(){const items=[{id:'new-chat',title:'Новый чат',meta:'Чаты',description:'Пустой диалог в текущем проекте.',run:()=>createChat({switchTo:true})},{id:'template-code',title:'Новый чат: код-ревью',meta:'Шаблоны',description:'Старт с промптом для ревью кода.',run:()=>createChatFromTemplate('code')},{id:'template-docs',title:'Новый чат: анализ документов',meta:'Шаблоны',description:'Подготовленный чат для анализа документов.',run:()=>createChatFromTemplate('summary')},{id:'template-qa',title:'Новый чат: тест-план',meta:'Шаблоны',description:'Шаблон плана проверок и рисков.',run:()=>createChatFromTemplate('qa')},{id:'chat-stats',title:'Статистика текущего чата',meta:'Чаты',description:'Сообщения, файлы и оценка токенов.',run:showChatStatistics},{id:'search-files',title:'Поиск по вложенным файлам',meta:'Файлы',description:'Найти данные в чатах, снимках и библиотеке.',run:openFileSearch},{id:'project-memory-recalc',title:'Пересчитать память проекта',meta:'Контекст',description:'Обновить краткую память проекта для ответов.',run:()=>recalcProjectMemory()},{id:'toggle-favorites',title:state.favoriteOnly?'Показать все чаты':'Показать избранное',meta:'Навигация',description:'Переключить фильтр списка чатов.',run:()=>{state.favoriteOnly=!state.favoriteOnly;renderAll()}},{id:'open-settings',title:'Открыть настройки',meta:'Настройки',description:'Параметры API, модели, файлов и ответа.',run:()=>openSettings(dom.commandMenuBtn)},{id:'ab-compare',title:'A/B-сравнение',meta:'Ответ',description:'Сравнить ответы в текущем чате.',run:generateAB},{id:'open-insights',title:'Открыть инсайты',meta:'Ответ',description:'Показать рабочий контекст и состояние ответа.',run:()=>openAssistantInsightsPanel(dom.commandMenuBtn)},{id:'rename-local-user',title:'Изменить локальное имя',meta:'Настройки',description:'Имя хранится только в этом браузере.',run:()=>handleLocalUserEntry()},{id:'context',title:'Показать контекст',meta:'Контекст',description:'Проверить, что уйдет в запрос.',kbd:'Ctrl+K',run:showContextInspector},{id:'export-json',title:'Экспорт JSON',meta:'Экспорт',description:'Сохранить чат в структурном виде.',run:exportCurrentChat},{id:'export-md',title:'Экспорт Markdown',meta:'Экспорт',description:'Сохранить чат как читаемый Markdown.',run:exportCurrentChatMarkdown},{id:'import-json',title:'Импорт JSON',meta:'Импорт',description:'Загрузить ранее экспортированный чат.',run:()=>dom.importJsonInput.click()},{id:'clear-chat',title:'Очистить текущий чат',meta:'Чаты',description:'Удалить сообщения текущего чата после подтверждения.',run:clearCurrentChat},{id:'theme',title:'Переключить тему',meta:'Вид',description:'Сменить темный и светлый режим.',run:()=>setThemePreference(state.theme==='dark'?'light':'dark')},];const groups=['Чат','Контекст и файлы','Данные','Приложение'];const groupFor=id=>['search-files','project-memory-recalc','context','open-insights'].includes(id)?groups[1]:['export-json','export-md','import-json'].includes(id)?groups[2]:['open-settings','rename-local-user','theme'].includes(id)?groups[3]:groups[0];return items.map(item=>({...item,meta:groupFor(item.id)})).sort((a,b)=>groups.indexOf(a.meta)-groups.indexOf(b.meta))}
function commandVisual(command){const map={'new-chat':['+','action'],'template-code':['<>','action'],'template-docs':['DOC','action'],'template-qa':['QA','action'],'chat-stats':['ST','slate'],'search-files':['F','action'],'project-memory-recalc':['MEM','action'],'toggle-favorites':['*','action'],'open-settings':['SET','slate'],'ab-compare':['A/B','action'],'open-insights':['INS','slate'],'rename-local-user':['ID','slate'],context:['CTX','action'],'export-json':['JS','action'],'export-md':['MD','action'],'import-json':['IN','action'],'clear-chat':['DEL','danger'],theme:['MOON','slate']};const [icon,tone]=map[command.id]||['CMD','slate'];return{icon,tone}}
function renderCommandMenu(){const q=dom.commandSearch.value.trim().toLowerCase();const items=commandDefinitions().map(x=>({...x,...commandVisual(x)})).filter(x=>!q||(x.title+' '+x.meta+' '+(x.description||'')).toLowerCase().includes(q));state.command.items=items;if(state.command.index>=items.length)state.command.index=Math.max(0,items.length-1);const active=items[state.command.index];const activeId=active?`command-option-${active.id}`:'';let previousMeta='';dom.commandList.innerHTML=items.length?items.map((x,i)=>{const category=x.meta!==previousMeta?`<div class="command-category" role="presentation" aria-hidden="true">${escapeHtml(x.meta)}</div>`:'';previousMeta=x.meta;return category+'<button id="command-option-'+escapeHtml(x.id)+'" class="command-item'+(i===state.command.index?' active':'')+'" type="button" role="option" aria-selected="'+(i===state.command.index)+'" data-command-id="'+escapeHtml(x.id)+'" data-tone="'+escapeHtml(x.tone)+'"><span class="command-icon" aria-hidden="true" data-tone="'+escapeHtml(x.tone)+'">'+escapeHtml(x.icon)+'</span><span class="command-item-copy"><span class="command-title">'+escapeHtml(x.title)+'</span><span class="command-meta">'+escapeHtml(x.description||x.meta)+'</span></span><span class="command-kbd">'+escapeHtml(x.kbd)+'</span></button>'}).join(''):'<div class="command-empty">Команды не найдены</div>';if(activeId){dom.commandList.setAttribute('aria-activedescendant',activeId);dom.commandSearch.setAttribute('aria-activedescendant',activeId)}else{dom.commandList.removeAttribute('aria-activedescendant');dom.commandSearch.removeAttribute('aria-activedescendant')}}
function openCommandMenu(){if(typeof closeChatMenu==='function')closeChatMenu();state.command.open=true;state.command.index=0;dom.commandSearch.value='';showDialogBackdrop(dom.commandBackdrop,{focusTarget:dom.commandSearch});if(dom.commandMenuBtn)dom.commandMenuBtn.setAttribute('aria-expanded','true');renderCommandMenu()}
function closeCommandMenu({returnFocus=true}={}){if(!state.command.open&&!dom.commandBackdrop?.classList.contains('visible'))return;state.command.open=false;hideDialogBackdrop(dom.commandBackdrop,{returnFocus});if(dom.commandMenuBtn)dom.commandMenuBtn.setAttribute('aria-expanded','false');dom.commandList.removeAttribute('aria-activedescendant');dom.commandSearch.removeAttribute('aria-activedescendant')}
function runCommand(id){const item=commandDefinitions().find(x=>x.id===id)||state.command.items[state.command.index];if(!item)return;closeCommandMenu({returnFocus:false});if(isFocusableVisible(dom.commandMenuBtn))dom.commandMenuBtn.focus({preventScroll:true});item.run()}

function extractJsonBlock(text){const s=String(text||'');const m=s.match(/\{[\s\S]*\}$/);if(!m)return null;try{return JSON.parse(m[0])}catch{return null}}
// =============================================================================
// AI BUILDER CHAT
// =============================================================================
const builderState={msgs:[],running:false,pendingCfg:null,sessionId:0,controller:null};
function _builderSyncRunningUi(running){
  builderState.running=Boolean(running);
  if(dom.builderSendBtn){
    setUiVisibility(dom.builderSendBtn,!builderState.running,{hiddenClass:'hidden',syncAriaHidden:true});
    dom.builderSendBtn.disabled=builderState.running;
  }
  if(dom.builderStopBtn){
    setUiVisibility(dom.builderStopBtn,builderState.running,{hiddenClass:'hidden',syncAriaHidden:true});
    dom.builderStopBtn.disabled=!builderState.running;
  }
  if(dom.builderInput)dom.builderInput.disabled=builderState.running;
  if(dom.builderTyping)dom.builderTyping.classList.toggle('hidden',!builderState.running);
}
function _builderRenderMsg(role,text){const el=document.createElement('div');el.className='builder-msg builder-msg--'+role;el.innerHTML=renderMarkdown(text);dom.builderMessages.appendChild(el);dom.builderMessages.scrollTop=dom.builderMessages.scrollHeight}
function _builderAddMsg(role,text){builderState.msgs.push({role,content:text});_builderRenderMsg(role,text)}
function _builderInvalidateSession(){builderState.sessionId=(builderState.sessionId||0)+1;return builderState.sessionId}
function _builderClearPendingConfig(){builderState.pendingCfg=null;if(dom.builderApplyBtn)dom.builderApplyBtn.classList.add('hidden')}
function _builderSessionActive(sessionId){return builderState.sessionId===sessionId}
function _builderLooksLikeConfig(raw){const text=String(raw||'').trim();return /<agent-config/i.test(text)||/```json(?![A-Za-z0-9_-])/i.test(text)||/^\{[\s\S]*\}$/.test(text)}
function _builderShowConfigError(message){builderState.pendingCfg=null;dom.builderApplyBtn.classList.add('hidden');const el=document.createElement('div');el.className='builder-msg builder-msg--assistant';el.style.color='var(--danger)';el.textContent='Конфиг агента не применён. '+message+' Исправьте JSON и отправьте конфигурацию заново.';dom.builderMessages.appendChild(el);dom.builderMessages.scrollTop=dom.builderMessages.scrollHeight}
async function _builderSend(){
  if(builderState.running)return;
  const text=(dom.builderInput.value||'').trim();
  if(!text)return;
  const sessionId=builderState.sessionId;
  _builderClearPendingConfig();
  dom.builderInput.value='';
  dom.builderInput.style.height='';
  _builderAddMsg('user',text);
  builderState.controller=new AbortController();
  _builderSyncRunningUi(true);
  dom.builderMessages.scrollTop=dom.builderMessages.scrollHeight;
  try{
    const settings=readRequestSettings();
    const tempChat={id:'__builder__',messages:builderState.msgs.map(m=>({id:uid('bm'),role:m.role,content:m.content,attachments:[],createdAt:nowIso(),status:'complete'})),files:[],compact:null,projectId:null};
    const s={...settings,systemPrompt:AGENT_BUILDER_SYSTEM_PROMPT,systemPromptEnabled:true,stream:false,thinkingMode:false,filesOnly:false,compareMode:false,citeFiles:false};
    const r=await runNonStreamRequest(tempChat,s,{signal:builderState.controller.signal});
    if(!_builderSessionActive(sessionId))return;
    const raw=r.text||'';
    const core=window.LocalChatAI?.core;
    const parsed=core?.parseAgentConfigBlock?core.parseAgentConfigBlock(raw):{ok:false,error:'parser unavailable'};
    const displayText=raw.replace(/```[\s\S]*?```/g,'').replace(/<agent-config>[\s\S]*?<\/agent-config>/gi,'').trim()||'Конфигурация получена.';
    _builderAddMsg('assistant',displayText);
    if(parsed.ok){
      const validated=core?.validateAgentConfig?core.validateAgentConfig(parsed.config):{ok:true,config:parsed.config,warnings:[],errors:[]};
      if(validated.ok){
        builderState.pendingCfg=validated.config;
        const callout=document.createElement('div');
        callout.className='builder-msg builder-msg--config';
        callout.innerHTML='<strong>Черновик агента готов: «'+escapeHtml(String(validated.config.name||'Агент'))+'»</strong><br><span style="font-size:.78rem">Проверьте настройки в редакторе. Агент сохранится только после нажатия «Сохранить».</span>';
        dom.builderMessages.appendChild(callout);
        dom.builderMessages.scrollTop=dom.builderMessages.scrollHeight;
        dom.builderApplyBtn.classList.remove('hidden');
        dom.builderApplyBtn.textContent='Открыть редактор';
        if(validated.warnings?.length)toast('Конструктор очистил конфиг: '+validated.warnings.join('; '),'warn',7000);
      }else _builderShowConfigError('Поля не прошли проверку: '+validated.errors.join('; '));
    }else if(_builderLooksLikeConfig(raw))_builderShowConfigError(parsed.error||'JSON не распознан.');
  }catch(e){
    if(!_builderSessionActive(sessionId))return;
    const n=normalizeThrown(e,'Конструктор ИИ');
    if(n.kind==='abort'){
      _builderAddMsg('assistant','Генерация остановлена.');
    }else{
      const errEl=document.createElement('div');
      errEl.className='builder-msg builder-msg--assistant';
      errEl.style.color='var(--danger)';
      errEl.textContent='⚠️ Ошибка: '+n.message+(n.hint?' '+n.hint:'');
      dom.builderMessages.appendChild(errEl);
      dom.builderMessages.scrollTop=dom.builderMessages.scrollHeight;
    }
  }finally{
    if(_builderSessionActive(sessionId)){
      builderState.controller=null;
      _builderSyncRunningUi(false);
      if(dom.builderInput)dom.builderInput.focus();
    }
  }
}
async function _builderApply(){const cfg=builderState.pendingCfg;if(!cfg)return;prefillAgentEditorFromBuilder(cfg);toast('Редактор открыт. Агент ещё не сохранён: проверьте настройки и нажмите «Сохранить».','info',7000)}
function applyAgentPrefillToDialog(prefill){
  if(!prefill||!dom.agentDialogBox)return;
  dom.agentDialogBox._modes={...(DEFAULT_AGENT.modes||{}),...(prefill.modes||{})};
  syncAgentModesToDom(dom.agentDialogBox._modes);
  dom.agentDialogBox._generationParams={...(DEFAULT_AGENT.generationParams||{}),...(prefill.generationParams||{})};
  dom.agentDialogBox._retrieval={...(DEFAULT_AGENT.retrieval||{}),...(prefill.retrieval||{})};
  if(prefill.name!=null)dom.agentNameInput.value=prefill.name;
  if(prefill.systemPrompt!=null)dom.agentSystemPrompt.value=prefill.systemPrompt;
  const temperature=prefill.generationParams?.temperature??prefill.temperature;
  if(temperature!=null){dom.agentTemperature.value=String(temperature);dom.agentTemperatureValue.textContent=formatTemperatureValue(temperature)}
  if(dom.agentTopP)dom.agentTopP.value=prefill.generationParams?.topP??'';
  if(dom.agentMaxOutputTokens)dom.agentMaxOutputTokens.value=prefill.generationParams?.maxTokens??'';
  if(dom.agentPresencePenalty)dom.agentPresencePenalty.value=prefill.generationParams?.presencePenalty??'';
  if(dom.agentFrequencyPenalty)dom.agentFrequencyPenalty.value=prefill.generationParams?.frequencyPenalty??'';
  if(prefill.retrieval){
    dom.agentRetrievalToggle.checked=Boolean(prefill.retrieval.enabled);
    dom.agentTopK.value=String(prefill.retrieval.topK||5);
    dom.agentChunkSize.value=String(prefill.retrieval.chunkSize||500);
    const chunkOverlap=agentChunkOverlapControl();
    const threshold=agentRetrievalThresholdControl();
    if(chunkOverlap)chunkOverlap.value=String(prefill.retrieval.chunkOverlap??50);
    if(threshold)threshold.value=String(prefill.retrieval.threshold??0.35);
    dom.agentRetrievalParams.style.display=prefill.retrieval.enabled?'':'none';
  }
  if(prefill.retryPolicy?.timeoutMs&&dom.agentTimeoutMs)dom.agentTimeoutMs.value=String(prefill.retryPolicy.timeoutMs);
  if(prefill.outputStyle?.language&&dom.agentOutputLang)dom.agentOutputLang.value=prefill.outputStyle.language;
  if(prefill.outputStyle?.format&&dom.agentOutputFormat)dom.agentOutputFormat.value=prefill.outputStyle.format;
  if(prefill.outputStyle?.verbosity&&dom.agentVerbosity){ensureSelectOption(dom.agentVerbosity,prefill.outputStyle.verbosity);dom.agentVerbosity.value=prefill.outputStyle.verbosity}
}
function prefillAgentEditorFromBuilder(raw){const core=window.LocalChatAI?.core;const validated=core?.validateAgentConfig?core.validateAgentConfig(raw):{ok:true,config:raw,warnings:[]};if(!validated.ok){toast('\u041a\u043e\u043d\u0444\u0438\u0433\u0443\u0440\u0430\u0446\u0438\u044f \u0430\u0433\u0435\u043d\u0442\u0430 \u043d\u0435\u043f\u043e\u043b\u043d\u0430\u044f: '+validated.errors.join('; '),'warn');return false}const prefill=core?.buildAgentEditorPrefill?core.buildAgentEditorPrefill(validated.config):validated.config;hideDialogBackdrop(dom.builderBackdrop,{returnFocus:false});openAgentDialog(null,prefill);if(validated.warnings?.length)toast('\u041a\u043e\u043d\u0444\u0438\u0433 \u0430\u0433\u0435\u043d\u0442\u0430 \u043f\u0440\u0438\u043c\u0435\u043d\u0451\u043d \u0441 \u043f\u0440\u0435\u0434\u0443\u043f\u0440\u0435\u0436\u0434\u0435\u043d\u0438\u044f\u043c\u0438: '+validated.warnings.join('; '),'warn',7000);return true}
function openAiBuilder(){return openAgentBuilder()}
function closeAiBuilder(){stopAiBuilderRequest({silent:true});_builderClearPendingConfig();hideDialogBackdrop(dom.builderBackdrop)}
function sendAiBuilderMessage(){return _builderSend()}
function retryAiBuilderRequest(){return _builderSend()}
function stopAiBuilderRequest({silent=false}={}){const wasRunning=builderState.running||Boolean(builderState.controller);try{builderState.controller?.abort()}catch{}builderState.controller=null;_builderInvalidateSession();_builderSyncRunningUi(false);if(wasRunning&&!silent)_builderAddMsg('assistant','Генерация остановлена.')}
function renderAiBuilderMessages(){if(!dom.builderMessages)return;dom.builderMessages.innerHTML='';builderState.msgs.forEach(m=>_builderRenderMsg(m.role,m.content))}
function normalizeAgentRecord(agent){return{...DEFAULT_AGENT,...(agent||{})}}
function applySelectedAgent(id){return selectAgent(id||chatAgentId(getCurrentChat()),{toggle:false})}
function renderAgentOptions(){return renderAgentList()}
function openAgentBuilder(){const settings=readSettingsSnapshot();if(!settings.baseUrl||(settings.authMode!=='none'&&!settings.apiKey)||!settings.modelId){toast('Для конструктора ИИ заполните подключение и модель.','warn');return}_builderInvalidateSession();builderState.msgs=[];builderState.controller=null;builderState.pendingCfg=null;dom.builderMessages.innerHTML='';dom.builderInput.value='';dom.builderInput.style.height='';dom.builderApplyBtn.classList.add('hidden');dom.builderApplyBtn.textContent='Открыть редактор';_builderSyncRunningUi(false);const greeting='Привет! Помогу собрать агента. Какую цель он должен закрывать и для какого пользователя или сценария нужен?';_builderAddMsg('assistant',greeting);showDialogBackdrop(dom.builderBackdrop,{focusTarget:dom.builderInput})}

function bindExtendedEvents(){
if(dom.projectMemoryRecalcBtn)dom.projectMemoryRecalcBtn.addEventListener('click',()=>recalcProjectMemory());
if(dom.projectMemoryEditBtn)dom.projectMemoryEditBtn.addEventListener('click',async()=>{const pid=getCurrentChat()?.projectId||'inbox';const cur=getProjectMemory(pid);const txt=prompt('Редактирование памяти проекта (raw):',cur.raw||'');if(txt===null)return;setProjectMemory(pid,{raw:String(txt).slice(0,PROJECT_MEMORY_MAX_CHARS)});renderProjectMemoryPanel();updatePayloadIndicator();await persistMeta().catch(console.warn)});
if(dom.projectMemoryClearBtn)dom.projectMemoryClearBtn.addEventListener('click',async()=>{const ok=await confirmDialog('Очистить память проекта?','Действие можно отменить только вручную заполнением.','Очистить');if(!ok)return;const pid=getCurrentChat()?.projectId||'inbox';state.projectMemories[pid]={...DEFAULT_PROJECT_MEMORY};renderProjectMemoryPanel();updatePayloadIndicator();await persistMeta().catch(console.warn)});
if(dom.projectMemoryDefaultToggle)dom.projectMemoryDefaultToggle.addEventListener('change',async()=>{const pid=getCurrentChat()?.projectId||'inbox';setProjectMemory(pid,{enabled:Boolean(dom.projectMemoryDefaultToggle.checked)});renderProjectMemoryPanel();updatePayloadIndicator();await persistMeta().catch(console.warn)});
if(dom.chatUseProjectMemoryToggle)dom.chatUseProjectMemoryToggle.addEventListener('change',async()=>{const c=getCurrentChat();if(!c)return;c.useProjectMemory=Boolean(dom.chatUseProjectMemoryToggle.checked);c.updatedAt=nowIso();renderProjectMemoryPanel();updatePayloadIndicator();try{await persistChat(c);await persistMeta()}catch(error){schedulePersist(c.id);reportPersistFailure(error)}});
const webSearchQuickToggle=document.getElementById('webSearchQuickToggle');
if(webSearchQuickToggle)webSearchQuickToggle.addEventListener('change',()=>{syncWebSearchControls(webSearchQuickToggle);if(typeof resetWebSearchStatus==='function')resetWebSearchStatus(getCurrentChat()?.id);saveSettingsToCurrentChat();updateTopMeta();updatePayloadIndicator()});
if(dom.projectFilesToggleBtn)dom.projectFilesToggleBtn.addEventListener('click',toggleProjectFilesPanel);
if(dom.projectFilesRefreshRootsBtn)dom.projectFilesRefreshRootsBtn.addEventListener('click',()=>refreshProjectRoots());
if(dom.projectRepoEnabledToggle)dom.projectRepoEnabledToggle.addEventListener('change',()=>setProjectRepoEnabled(Boolean(dom.projectRepoEnabledToggle.checked)));
if(dom.projectDisconnectBtn)dom.projectDisconnectBtn.addEventListener('click',disconnectProjectRepo);
if(dom.projectSelectRootBtn)dom.projectSelectRootBtn.addEventListener('click',selectProjectRoot);
if(dom.projectIndexBtn)dom.projectIndexBtn.addEventListener('click',()=>indexProjectFiles());
if(dom.projectSearchBtn)dom.projectSearchBtn.addEventListener('click',searchProjectFiles);
if(dom.projectSourcesList)dom.projectSourcesList.addEventListener('click',e=>{const read=e.target.closest('[data-project-source-read]');if(read)readProjectSourceFromPanel(read.dataset.projectSourceRead)});
if(dom.projectSearchInput)dom.projectSearchInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();searchProjectFiles()}});
if(dom.projectPathInput)dom.projectPathInput.addEventListener('input',()=>{const c=getCurrentChat();if(!c)return;const idx=getChatProjectIndex(c);const target=projectRootPayload(dom.projectPathInput.value);const reset=projectRootChanged(idx,target)?clearProjectSourcesPatch():{message:idx.message};setProjectIndexPatch(c,{...target,rootId:target.rootId||'',rootPath:target.rootPath||'',rootLabel:target.rootLabel||'',...reset})});
if(dom.fileSearchBtn)dom.fileSearchBtn.addEventListener('click',openFileSearch);
if(dom.fileSearchCloseBtn)dom.fileSearchCloseBtn.addEventListener('click',closeFileSearch);
if(dom.fileSearchInput)dom.fileSearchInput.addEventListener('input',runFileSearch);
if(dom.fileSearchProjectFilter)dom.fileSearchProjectFilter.addEventListener('change',runFileSearch);
if(dom.fileSearchTypeFilter)dom.fileSearchTypeFilter.addEventListener('input',runFileSearch);
if(dom.fileSearchCurrentChatOnly)dom.fileSearchCurrentChatOnly.addEventListener('change',runFileSearch);
if(dom.fileSearchResults)dom.fileSearchResults.addEventListener('click',e=>{const open=e.target.closest('[data-file-open]');const quote=e.target.closest('[data-file-quote]');const add=e.target.closest('[data-file-add]');if(add){addRegistryFileToPending(add.dataset.fileAdd);return}if(open){setCurrentChat(open.dataset.fileOpen,{applyStoredSettings:false});closeFileSearch();return}if(quote){const arr=JSON.parse(dom.fileSearchResults.dataset.results||'[]');const r=arr[parseInt(quote.dataset.fileQuote,10)];if(r){dom.messageInput.value+=(dom.messageInput.value.trim()?'\n\n':'')+`${r.snippet}\n[Источник: ${r.name}]`;autoResizeComposer();updateSendAvailability();toast('Цитата вставлена','success')}}});
if(dom.fileRegistryBtn)dom.fileRegistryBtn.addEventListener('click',openFileRegistry);
if(dom.fileRegistryCloseBtn)dom.fileRegistryCloseBtn.addEventListener('click',closeFileRegistry);
if(dom.fileRegistrySearchInput)dom.fileRegistrySearchInput.addEventListener('input',renderFileRegistry);
if(dom.fileRegistrySelectVisible)dom.fileRegistrySelectVisible.addEventListener('change',()=>selectVisibleRegistryFiles(dom.fileRegistrySelectVisible.checked));
if(dom.fileRegistryDeleteSelected)dom.fileRegistryDeleteSelected.addEventListener('click',()=>deleteRegistryFiles([...selectedRegistryFileIds]));
if(dom.fileRegistryDeleteAll)dom.fileRegistryDeleteAll.addEventListener('click',()=>deleteRegistryFiles(activeRegistryFiles().map(file=>file.id),{all:true}));
if(dom.fileRegistryList)dom.fileRegistryList.addEventListener('change',event=>{const checkbox=event.target.closest('[data-registry-select]');if(!checkbox)return;if(checkbox.checked)selectedRegistryFileIds.add(checkbox.dataset.registrySelect);else selectedRegistryFileIds.delete(checkbox.dataset.registrySelect);const id=checkbox.dataset.registrySelect;renderFileRegistry();dom.fileRegistryList.querySelector(`[data-registry-select="${CSS.escape(id)}"]`)?.focus({preventScroll:true})});
if(dom.fileRegistryBackdrop)dom.fileRegistryBackdrop.addEventListener('click',e=>{const add=e.target.closest('[data-registry-add]');const del=e.target.closest('[data-registry-delete]');if(add){addRegistryFileToPending(add.dataset.registryAdd);return}if(del)deleteRegistryFile(del.dataset.registryDelete)});
document.addEventListener('click',e=>{const target=e.target instanceof Element?e.target:null;const preview=target?.closest('[data-image-preview-src]');if(preview){openImageLightbox(preview.dataset.imagePreviewSrc,preview.dataset.imagePreviewAlt||preview.querySelector('img')?.alt||'',preview);return}});
bindBackdropDismiss(dom.imageLightboxBackdrop,closeImageLightbox);
if(dom.imageLightboxCloseBtn)dom.imageLightboxCloseBtn.addEventListener('click',closeImageLightbox);
if(dom.agentBuilderBtn)dom.agentBuilderBtn.addEventListener('click',openAgentBuilder);
if(dom.builderSendBtn)dom.builderSendBtn.addEventListener('click',_builderSend);
if(dom.builderStopBtn)dom.builderStopBtn.addEventListener('click',stopAiBuilderRequest);
if(dom.builderInput)dom.builderInput.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();_builderSend()}});
if(dom.builderApplyBtn)dom.builderApplyBtn.addEventListener('click',_builderApply);
if(dom.builderCloseBtn)dom.builderCloseBtn.addEventListener('click',closeAiBuilder);
if(dom.builderCancelBtn)dom.builderCancelBtn.addEventListener('click',closeAiBuilder);
bindBackdropDismiss(dom.builderBackdrop,closeAiBuilder);
bindScrollContainment(dom.settingsPanel);
bindScrollContainment(dom.insightsPanel);
bindScrollContainment(dom.insightsBody);
bindScrollContainment(dom.builderMessages);
bindScrollContainment(dom.agentDialogBox);
bindScrollContainment(dom.fileSearchBackdrop);
bindScrollContainment(dom.fileRegistryBackdrop);
bindScrollContainment(dom.compareBackdrop);
if(dom.agentAdvancedToggle)dom.agentAdvancedToggle.addEventListener('change',()=>syncAgentDisclosure(dom.agentAdvancedToggle,dom.agentAdvancedBlock));
if(dom.compareCloseBtn)dom.compareCloseBtn.addEventListener('click',closeComparePanel);
if(dom.comparePromptToggleBtn)dom.comparePromptToggleBtn.addEventListener('click',()=>{state.compareUi.promptCollapsed=!state.compareUi.promptCollapsed;renderComparePanel()});
if(dom.compareColumns)dom.compareColumns.addEventListener('click',async e=>{const citation=e.target.closest('[data-source-citation]');if(citation){focusSourceManifestCitation(citation,citation.closest('.compare-col'));return}const cc=e.target.closest('[data-compare-collapse]'),cp=e.target.closest('[data-compare-copy]'),pk=e.target.closest('[data-compare-pick]');if(cc){const i=parseInt(cc.dataset.compareCollapse,10);state.compareUi.results[i].collapsed=!state.compareUi.results[i].collapsed;renderComparePanel();return}if(cp){const i=parseInt(cp.dataset.compareCopy,10);await copyText(state.compareUi.results[i]?.content||'');toast('Скопировано','success',1500);return}if(pk){const i=parseInt(pk.dataset.comparePick,10);if(isBusy()){toast('Дождитесь завершения сравнения.','warn');return}const c=getCurrentChat();if(!c)return;const r=state.compareUi.results[i];c.messages.push({id:uid('msg'),role:'assistant',modelId:r.modelId,content:`[Сравнение: ${r.modelId}]\n\n${r.content}`,createdAt:nowIso(),status:'complete',sourceManifest:Array.isArray(r.sourceManifest)?r.sourceManifest:[]});c.updatedAt=nowIso();markChatSearchDirty(c);renderAll();schedulePersist(c.id);toast('Ответ добавлен в чат','success')}});
if(dom.compareSyncScrollToggle)dom.compareSyncScrollToggle.addEventListener('change',()=>{state.compareUi.syncScroll=Boolean(dom.compareSyncScrollToggle.checked);bindCompareSyncScroll()});
if(dom.agentFileInput)dom.agentFileInput.addEventListener('change',()=>setTimeout(renderAgentDialogFiles,0));
if(dom.agentFileList)dom.agentFileList.addEventListener('click',e=>{const btn=e.target.closest('[data-agent-remove-file]');if(!btn)return;const fileId=btn.dataset.agentRemoveFile;dom.agentDialogBox._files=(dom.agentDialogBox._files||[]).filter(f=>f.id!==fileId);renderAgentDialogFiles();updateAgentDraftStatus()});
}

// =============================================================================
// UI HELPERS
// =============================================================================
function syncTemperatureUi(){const v=Number(dom.temperature.value);dom.temperatureValue.textContent=formatTemperatureValue(v);document.querySelectorAll('[data-response-preset]').forEach(button=>button.setAttribute('aria-pressed',String(Math.abs(Number(button.dataset.temp)-v)<.001)))}
function renderTheme(){state.theme=state.theme==='dark'?'dark':'light';if(document.documentElement)document.documentElement.setAttribute('data-theme',state.theme);if(dom.themeIcon)dom.themeIcon.innerHTML=state.theme==='dark'?'<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.35 5.35l1.56 1.56M18.65 5.35l-1.56 1.56M18.65 18.65l-1.56-1.56M5.35 18.65l1.56-1.56" stroke-linecap="round" stroke-width="1.4"/>':'<g transform="translate(1.6 -1.6)"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></g>';if(dom.themeBtn){dom.themeBtn.title=state.theme==='dark'?'Включить светлую тему':'Включить тёмную тему';dom.themeBtn.setAttribute('aria-label',dom.themeBtn.title)}document.querySelectorAll?.('[data-theme-preference]')?.forEach(button=>{const selected=button.dataset.themePreference===state.themePreference;button.setAttribute('aria-checked',String(selected));button.tabIndex=selected?0:-1})}
function setTheme(t,{persist=true}={}){state.theme=t==='dark'?'dark':'light';renderTheme();if(persist)persistMeta().catch(console.warn)}
function setThemePreference(preference,{persist=true}={}){state.themePreference=['system','light','dark'].includes(preference)?preference:'system';const effective=state.themePreference==='system'?(window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light'):state.themePreference;setTheme(effective,{persist:false});renderTheme();if(persist)persistMeta().catch(console.warn)}

let settingsViewMode='simple';
function normalizeSettingsViewMode(mode){return mode==='advanced'?'advanced':'simple'}
function getSettingsViewMode(){return settingsViewMode}
function renderSettingsViewMode(){settingsViewMode='advanced';if(dom.settingsPanel)dom.settingsPanel.dataset.settingsViewMode=settingsViewMode;syncTemperatureUi()}
function setSettingsViewMode(mode,{persist=true,focus=false}={}){settingsViewMode='advanced';renderSettingsViewMode();if(persist)persistMeta().catch(console.warn);return settingsViewMode}
const settingsCategoryIds=['connection','model','response','sources','context','appearance','diagnostics'];
function activateSettingsCategory(category,{focus=false,mobileOpen=false}={}){
  if(!settingsCategoryIds.includes(category))return false;
  const layout=document.querySelector('.settings-layout');
  const previous=layout?.querySelector('[data-settings-nav][aria-selected="true"]')?.dataset.settingsNav;
  let selectedLabel='';
  document.querySelectorAll('[data-settings-nav]').forEach(button=>{
    const selected=button.dataset.settingsNav===category;
    button.setAttribute('aria-selected',String(selected));
    button.tabIndex=selected?0:-1;
    if(selected){
      selectedLabel=button.textContent.trim();
      if(focus&&(!mobileOpen||window.innerWidth>639))button.focus({preventScroll:true});
    }
  });
  document.querySelectorAll('[data-settings-category]').forEach(panel=>{
    panel.hidden=panel.dataset.settingsCategory!==category;
  });
  const subtitle=document.getElementById('settingsCurrentSection');
  if(subtitle)subtitle.textContent=selectedLabel;
  if(previous!==category){
    const content=layout?.querySelector('.settings-box');
    if(content)content.scrollTop=0;
  }
  if(mobileOpen)layout?.setAttribute('data-mobile-category',category);
  if(mobileOpen&&window.innerWidth<=639){
    // The selected tab is hidden on mobile; focus must remain on a visible action.
    layout?.querySelector('.settings-category-back')?.focus({preventScroll:true});
  }
  return true;
}
let activePanelOwner=null;
function activePanelElement(owner=activePanelOwner){if(owner==='settings')return dom.settingsPanel;if(owner==='insights')return dom.insightsPanel;if(owner==='sidebar')return dom.sidebar;return null}
function detectedActivePanelOwner(){if(dom.settingsPanel?.classList.contains('open'))return'settings';if(dom.insightsPanel?.classList.contains('open'))return'insights';if(dom.sidebar?.classList.contains('open'))return'sidebar';return null}
function setPanelBackgroundAccessibility(owner){const panelBackgroundLocked=owner==='settings'||owner==='insights';const mobileSidebarLocked=owner==='sidebar'&&window.innerWidth<=860;const main=document.querySelector('main');if(dom.sidebar){dom.sidebar.inert=panelBackgroundLocked;if(panelBackgroundLocked)dom.sidebar.setAttribute('aria-hidden','true');else dom.sidebar.removeAttribute('aria-hidden')}if(main){main.inert=panelBackgroundLocked||mobileSidebarLocked;if(main.inert)main.setAttribute('aria-hidden','true');else main.removeAttribute('aria-hidden')}}
function setPanelBackgroundScrollLocked(locked){const element=dom.chatScroll;if(!element)return;if(locked){if(!element.classList.contains('active-panel-scroll-locked')){const lockedScrollTop=Math.max(0,Math.min(element.scrollTop,Math.max(0,element.scrollHeight-element.clientHeight)));element.scrollTop=lockedScrollTop;element._activePanelLockedScrollTop=lockedScrollTop}if(!element._activePanelScrollLockHandler){element._activePanelScrollLockHandler=()=>{if(element.classList.contains('active-panel-scroll-locked')&&element.scrollTop!==element._activePanelLockedScrollTop)element.scrollTop=element._activePanelLockedScrollTop||0};element.addEventListener('scroll',element._activePanelScrollLockHandler,{passive:true})}if(!element._activePanelFocusLockHandler){element._activePanelFocusLockHandler=event=>{if(!activePanelElement()?.contains(event.target))return;const lockedScrollTop=element.scrollTop;element._activePanelLockedScrollTop=lockedScrollTop;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(element.classList.contains('active-panel-scroll-locked'))element.scrollTop=lockedScrollTop}))};document.addEventListener('focusin',element._activePanelFocusLockHandler,true)}if(!element._activePanelInputLockHandler){element._activePanelInputLockHandler=event=>{const lockedScrollTop=element._activePanelLockedScrollTop||0;const panel=activePanelElement();if(panel?.contains(event.target)){requestAnimationFrame(()=>requestAnimationFrame(()=>{if(element.classList.contains('active-panel-scroll-locked'))element.scrollTop=lockedScrollTop}));return}event.preventDefault();event.stopPropagation();element.scrollTop=lockedScrollTop};document.addEventListener('wheel',element._activePanelInputLockHandler,{capture:true,passive:false});document.addEventListener('touchmove',element._activePanelInputLockHandler,{capture:true,passive:false})}element.classList.add('active-panel-scroll-locked');return}element.classList.remove('active-panel-scroll-locked');if(element._activePanelScrollLockHandler){element.removeEventListener('scroll',element._activePanelScrollLockHandler);delete element._activePanelScrollLockHandler}if(element._activePanelFocusLockHandler){document.removeEventListener('focusin',element._activePanelFocusLockHandler,true);delete element._activePanelFocusLockHandler}if(element._activePanelInputLockHandler){document.removeEventListener('wheel',element._activePanelInputLockHandler,{capture:true});document.removeEventListener('touchmove',element._activePanelInputLockHandler,{capture:true});delete element._activePanelInputLockHandler}delete element._activePanelLockedScrollTop}
function syncActivePanel(preferredOwner=null){const detected=detectedActivePanelOwner();activePanelOwner=preferredOwner&&activePanelElement(preferredOwner)?.classList.contains('open')?preferredOwner:detected;const blocksBackground=activePanelOwner==='settings'||activePanelOwner==='insights'||(activePanelOwner==='sidebar'&&window.innerWidth<=860);setPanelBackgroundAccessibility(activePanelOwner);setPanelBackgroundScrollLocked(blocksBackground);if(activePanelOwner)document.documentElement.dataset.activePanelOwner=activePanelOwner;else delete document.documentElement.dataset.activePanelOwner;setUiVisibility(dom.overlay,Boolean(activePanelOwner),{visibleClass:'visible',syncAriaHidden:true})}
function syncOverlay(){syncActivePanel()}
function syncSidebarAria(){if(dom.openSidebarBtn)dom.openSidebarBtn.setAttribute('aria-expanded',dom.sidebar?.classList.contains('open')?'true':'false')}
function setSettingsPanelOpen(open,{keepOverlay=false,returnFocus=true,focusReturnTarget=null}={}){if(open){settingsFocusReturn=isFocusableVisible(focusReturnTarget)?focusReturnTarget:dom.openSettingsBtn;dom.settingsPanel.inert=false;dom.settingsPanel.removeAttribute('inert');dom.settingsPanel.classList.add('open');dom.settingsPanel.setAttribute('aria-hidden','false');dom.openSettingsBtn.setAttribute('aria-expanded','true');syncActivePanel('settings');focusWithin(dom.settingsPanel,dom.closeSettingsBtn);return}const wasOpen=dom.settingsPanel.classList.contains('open');dom.settingsPanel.classList.remove('open');dom.settingsPanel.setAttribute('aria-hidden','true');dom.settingsPanel.inert=true;dom.settingsPanel.setAttribute('inert','');dom.openSettingsBtn?.setAttribute('aria-expanded','false');syncActivePanel();const target=isFocusableVisible(settingsFocusReturn)?settingsFocusReturn:dom.openSidebarBtn;if(returnFocus&&wasOpen&&isFocusableVisible(target))setTimeout(()=>target.focus({preventScroll:true}),0)}
async function openSidebar(){if(typeof closeChatMenu==='function')closeChatMenu();if(typeof closeDataMenu==='function')closeDataMenu();sidebarFocusReturn=dom.openSidebarBtn||document.activeElement;if(!(await closeSettings({keepOverlay:true,returnFocus:false})))return;if(typeof closeAssistantInsightsPanel==='function')closeAssistantInsightsPanel({keepOverlay:true,returnFocus:false});dom.sidebar.classList.add('open');syncSidebarAria();syncActivePanel('sidebar');if(window.innerWidth<=860){dom.closeSidebarBtn?.focus({preventScroll:true});setTimeout(()=>{if(activePanelOwner==='sidebar'&&dom.sidebar?.classList.contains('open'))dom.closeSidebarBtn?.focus({preventScroll:true})},0)}}
function closeSidebar({returnFocus=true}={}){const wasOpen=dom.sidebar.classList.contains('open');dom.sidebar.classList.remove('open');syncSidebarAria();syncActivePanel();const target=dom.openSidebarBtn||sidebarFocusReturn;if(returnFocus&&wasOpen&&isFocusableVisible(target))setTimeout(()=>target.focus({preventScroll:true}),0)}
function openSettings(focusReturnTarget=null){const explicitTarget=focusReturnTarget instanceof HTMLElement?focusReturnTarget:null;const returnTarget=explicitTarget||(window.innerWidth<=860?dom.openSidebarBtn:dom.openSettingsBtn);if(typeof closeChatMenu==='function')closeChatMenu();if(typeof closeDataMenu==='function')closeDataMenu();closeSidebar({returnFocus:false});if(typeof closeAssistantInsightsPanel==='function')closeAssistantInsightsPanel({keepOverlay:true,returnFocus:false});setSettingsPanelOpen(true,{focusReturnTarget:returnTarget});renderModelOptions(state.models);silentLoadModels().catch(console.warn);if(typeof refreshLocalWorkspaceSnapshots==='function')void refreshLocalWorkspaceSnapshots()}
async function closeSettings(options={}){if(dom.settingsPanel?.classList.contains('open')&&typeof requestConnectionProfileClose==='function'&&!(await requestConnectionProfileClose()))return false;setSettingsPanelOpen(false,options);return true}
function closePanels(){closeSidebar();closeSettings();if(typeof closeAssistantInsightsPanel==='function')closeAssistantInsightsPanel()}
function closeActivePanel(){if(activePanelOwner==='settings'){closeSettings();return}if(activePanelOwner==='insights'&&typeof closeAssistantInsightsPanel==='function'){closeAssistantInsightsPanel();return}if(activePanelOwner==='sidebar')closeSidebar()}
function dismissTopLayer(){const top=activeDialogBackdrop();if(top===dom.commandBackdrop){closeCommandMenu();return true}if(top===dom.dialogBackdrop){if(!dom.dialogCancel?.classList.contains('hidden'))dom.dialogCancel.click();else dom.dialogOk?.click();return true}if(top===dom.imageLightboxBackdrop){closeImageLightbox();return true}if(top===dom.personaDialogBackdrop){closePersonaDialog();return true}if(top===dom.agentDialogBackdrop){requestAgentDialogClose();return true}if(top===dom.projectActionBackdrop){closeProjectActionDialog();return true}if(top===dom.fileSearchBackdrop){closeFileSearch();return true}if(top===dom.fileRegistryBackdrop){closeFileRegistry();return true}if(top===dom.compareBackdrop){closeComparePanel();return true}if(top===dom.builderBackdrop){closeAiBuilder();return true}return false}
let dragOverlayCounter=0,dragOverlayTimer=null;
function hideDropOverlay(){if(dom.dropOverlay)setUiVisibility(dom.dropOverlay,false,{hiddenClass:'hidden',syncAriaHidden:true})}
function resetDragOverlay(){dragOverlayCounter=0;if(dragOverlayTimer){clearTimeout(dragOverlayTimer);dragOverlayTimer=null}hideDropOverlay()}
function scheduleDropOverlayFailsafe(){if(dragOverlayTimer)clearTimeout(dragOverlayTimer);dragOverlayTimer=setTimeout(resetDragOverlay,2500)}
function showDropOverlay(){if(dom.dropOverlay)setUiVisibility(dom.dropOverlay,true,{hiddenClass:'hidden',syncAriaHidden:true});scheduleDropOverlayFailsafe()}
function autoResizeComposer(){const el=dom.messageInput;if(!el)return;if(!el.value.trim()){el.style.height='';return}el.style.height='auto';el.style.height=Math.min(el.scrollHeight,220)+'px'}
function setMessageInputValue(value,{focus=false}={}){if(!dom.messageInput)return;dom.messageInput.value=String(value??'');autoResizeComposer();updateSendAvailability();applyStreamingUiState();if(typeof updatePayloadIndicator==='function')updatePayloadIndicator();if(focus)dom.messageInput.focus()}
async function promptRename(id){
  const chat=getChat(id);if(!chat)return;const original=chat.title;
  const response=confirmDialog('Название чата',original,'Сохранить');
  dom.dialogCancel.textContent='Закрыть';dom.dialogExtra.innerHTML='<label class="field">Новое название<input class="input" id="chatRenameInput" maxlength="90"></label>';
  const input=$('chatRenameInput');input.value=original;let title=original;
  const update=()=>{title=input.value.trim();dom.dialogOk.disabled=!title||title===original;};input.addEventListener('input',update);update();focusWithin(dom.dialogBackdrop,input);
  const accepted=await response;dom.dialogExtra.innerHTML='';dom.dialogOk.disabled=false;
  if(accepted&&getChat(id)===chat&&chat.title===original)await renameChat(id,title);
}
async function chooseQuickConnection(){
  if(isConnectionProfileMutationPending())return;
  const chat=getCurrentChat();if(!chat)return;
  hideTopModelSearchResults();
  const response=confirmDialog('Выбрать подключение','Следующий запрос использует настройки выбранного профиля.','Выбрать');
  dom.dialogExtra.innerHTML='<label class="field">Подключение<select class="select" id="quickConnectionSelect">'+state.profiles.map(profile=>'<option value="'+escapeHtml(profile.id)+'">'+escapeHtml(profile.name)+'</option>').join('')+'</select></label>';
  const select=$('quickConnectionSelect');select.value=state.currentProfileId||'';let selected=select.value;select.addEventListener('change',()=>{selected=select.value;});dom.dialogOk.disabled=!state.profiles.length;focusWithin(dom.dialogBackdrop,select);
  const accepted=await response;dom.dialogExtra.innerHTML='';dom.dialogOk.disabled=false;
  if(accepted&&selected&&getCurrentChat()===chat&&!isConnectionProfileMutationPending())await applyProfile(selected).catch(reportConnectionProfilePersistenceError);
}
function bindBackdropDismiss(backdrop,onDismiss){if(!(backdrop instanceof HTMLElement)||typeof onDismiss!=='function')return;backdrop.addEventListener('click',e=>{if(e.target===backdrop)onDismiss()})}
function dataMenuItems(){return[...(dom.dataMenuDropdown?.querySelectorAll('[role="menuitem"]:not([disabled]):not([aria-disabled="true"])')||[])]}
function isDataMenuOpen(){return Boolean(dom.dataMenuDropdown&&!dom.dataMenuDropdown.classList.contains('hidden'))}
function setDataMenuActiveItem(target){const items=dataMenuItems();const active=items.includes(target)?target:items[0]||null;items.forEach(item=>{item.tabIndex=item===active?0:-1});return active}
function focusDataMenuItem(target){const active=setDataMenuActiveItem(target);active?.focus({preventScroll:true})}
function positionDataMenu(){const menu=dom.dataMenuDropdown,trigger=dom.dataMenuTrigger;if(!menu||!trigger||!isDataMenuOpen())return;menu.style.left='0px';menu.style.top='0px';menu.style.maxHeight='';menu.style.overflowY='';const vv=window.visualViewport;const viewport={left:vv?.offsetLeft||0,top:vv?.offsetTop||0,width:vv?.width||window.innerWidth,height:vv?.height||window.innerHeight};const margin=8,gap=6,triggerRect=trigger.getBoundingClientRect();let menuRect=menu.getBoundingClientRect();const availableAbove=Math.max(96,triggerRect.top-viewport.top-margin-gap);if(menuRect.height>availableAbove){menu.style.maxHeight=Math.floor(availableAbove)+'px';menu.style.overflowY='auto';menuRect=menu.getBoundingClientRect()}const left=Math.min(Math.max(triggerRect.right-menuRect.width,viewport.left+margin),viewport.left+viewport.width-menuRect.width-margin);const top=Math.max(viewport.top+margin,triggerRect.top-menuRect.height-gap);menu.style.left=Math.round(left)+'px';menu.style.top=Math.round(top)+'px'}
function closeDataMenu({returnFocus=false}={}){const wasOpen=isDataMenuOpen();if(dom.dataMenuDropdown){dom.dataMenuDropdown.classList.add('hidden');dom.dataMenuDropdown.setAttribute('aria-hidden','true');dom.dataMenuDropdown.style.maxHeight='';dom.dataMenuDropdown.style.overflowY=''}setDataMenuActiveItem(dataMenuItems()[0]);dom.dataMenuTrigger?.setAttribute('aria-expanded','false');if(returnFocus&&wasOpen&&isFocusableVisible(dom.dataMenuTrigger))dom.dataMenuTrigger.focus({preventScroll:true})}
function openDataMenu(){if(!dom.dataMenuDropdown||!dom.dataMenuTrigger)return;if(typeof closeChatMenu==='function')closeChatMenu();dom.dataMenuDropdown.classList.remove('hidden');dom.dataMenuDropdown.setAttribute('aria-hidden','false');dom.dataMenuTrigger.setAttribute('aria-expanded','true');positionDataMenu();focusDataMenuItem(dataMenuItems()[0])}
function toggleDataMenu(){if(isDataMenuOpen())closeDataMenu({returnFocus:true});else openDataMenu()}
function handleDataMenuKeydown(event){const items=dataMenuItems();if(!items.length)return;const active=document.activeElement instanceof HTMLElement?document.activeElement:null;const index=Math.max(0,items.indexOf(active));if(event.key==='Tab'){closeDataMenu({returnFocus:true});return}if(event.key==='ArrowDown'){event.preventDefault();focusDataMenuItem(items[(index+1)%items.length])}else if(event.key==='ArrowUp'){event.preventDefault();focusDataMenuItem(items[(index+items.length-1)%items.length])}else if(event.key==='Home'){event.preventDefault();focusDataMenuItem(items[0])}else if(event.key==='End'){event.preventDefault();focusDataMenuItem(items.at(-1))}else if(event.key==='Enter'||event.key===' '){if(!active||!items.includes(active))return;event.preventDefault();active.click()}}
function syncComposerToolsAria(){if(!composerToolsMenu||!composerToolsSummary)return;composerToolsSummary.setAttribute('aria-expanded',String(composerToolsMenu.open))}

// =============================================================================
// DOM COLLECTION
// =============================================================================
function collectDom(){['app','sidebar','settingsPanel','insightsPanel','insightsBody','overlay','openSidebarBtn','closeSidebarBtn','openSettingsBtn','closeSettingsBtn','insightsBtn','insightsCloseBtn','newChatBtn','chatSearch','chatList','chatTagFilterBar','currentChatTitle','renameTopBtn','chatTagsBtn','chatTagEditor','chatTagChipRow','chatTagInput','topMeta','projectFilter','newProjectBtn','favoriteFilterBtn','favoriteCount','favoriteHelpPopover','favoriteHelpText','favoriteHelpDismissBtn','baseUrl','apiKey','profileSelect','profileName','profileNameField','profileSaveKeyToggle','profileActionsMenu','profileEditorActions','profileEditorCancelBtn','profileCreateSubmitBtn','profileEditorStatus','connectionProfileSummary','editProfileBtn','createProfileBtn','renameProfileBtn','saveProfileBtn','deleteProfileBtn','modelSearchInput','modelSearchCount','modelSearchStatus','modelSearchLoadBtn','modelSearchResults','modelAvailabilitySummary','modelAvailabilityLastChecked','modelAvailabilityFilter','checkSelectedModelsBtn','modelSelect','modelInput','compareToggle','compareModels','compareModelSearchInput','modelChecklist','compareModelChips','projectSelect','promptTemplateSelect','applyTemplateBtn','insertTemplateBtn','temperature','temperatureValue','maxTokens','globalSystemPrompt','saveGlobalSystemPromptBtn','applyGlobalSystemPromptBtn','systemPromptDefaultStatus','systemPrompt','systemPromptToggle','streamToggle','jsonToggle','structuredToggle','jsonSchemaEditor','filesOnlyToggle','citeFilesToggle','sourceContextModeSelect','webSearchToggle','webSearchResultCount','autoCompactToggle','semanticSearchEnabled','semanticEmbeddingModelInput','semanticTopKInput','semanticMaxIndexBatchInput','semanticMaxProjectFilesInput','semanticMaxBackgroundProjectFilesInput','semanticMaxCacheRecordsInput','semanticSearchStatus','semanticCheckBtn','semanticProjectIndexBtn','semanticProjectPauseBtn','semanticProjectCancelBtn','semanticProjectRetryBtn','compactionTriggerChars','compactionRecentMessages','compactionMaxSummaryChars','compactionRetryAttempts','thinkingToggle','thinkingStatus','thinkingBudget','quickConnectionBtn','checkBtn','loadModelsBtn','connDot','connText','appDot','appStatus','storageBadge','storageSafetyStatus','storageSafetyDismissBtn','chatScroll','compactStatusRail','compactContextBtn','emptyState','messageList','composer','pendingFiles','attachBtn','fileInput','messageInput','sendBtn','stopBtn','abBtn','exportMdBtn','exportJsonBtn','importJsonBtn','importJsonInput','exportWorkspaceBtn','importWorkspaceBtn','importWorkspaceInput','clearChatBtn','contextInspectorBtn','commandMenuBtn','commandBackdrop','commandSearch','commandList','payloadIndicator','tokenMeterFill','tokenMeterText','contextWindowIndicator','contextWindowTokens','contextWindowTokensInput','themeBtn','themeIcon','toastBox','dialogBackdrop','dialogBox','dialogTitle','dialogText','dialogExtra','dialogCancel','dialogOk','editBanner','editSaveBtn','editCancelBtn','markdownPreviewContainer','markdownPreviewBody','previewToggleBtn','closePreviewBtn','personaPanel','personaList','newPersonaBtn','personaDialogBackdrop','personaDialogBox','personaDialogTitle','personaDialogCloseBtn','personaNameInput','personaEmojiInput','personaSystemPrompt','personaTemperature','personaTemperatureValue','personaMemoryNotes','personaDialogCancelBtn','personaDialogSaveBtn','agentList','newAgentBtn','agentBuilderBtn','activeAgentBadge','chatAgentSelect','chatAgentCreateBtn','chatAgentEditBtn','agentDialogBackdrop','agentDialogBox','agentDialogTitle','agentDialogCloseBtn','agentNameInput','agentTemperature','agentTemperatureValue','agentSystemPrompt','agentPersonaSection','agentPersonaSummary','agentPersonaSelect','agentPersonaCreateBtn','agentPersonaEditBtn','agentPersonaDeleteBtn','agentPersonaResetBtn','agentAdvancedToggle','agentModesBlock','agentModeStreamToggle','agentModeFilesOnlyToggle','agentModeCiteFilesToggle','agentAdvancedBlock','agentTopP','agentMaxOutputTokens','agentPresencePenalty','agentFrequencyPenalty','agentTimeoutMs','agentOutputLang','agentOutputFormat','agentVerbosity','agentRetrievalToggle','agentRetrievalParams','agentTopK','agentChunkSize','agentAddFileBtn','agentFileInput','agentFileList','agentDeleteBtn','agentDialogCancel','agentDialogSave','topModelSelect','topModelSearchInput','topModelSearchResults','modelCapabilityBadge','capabilityHelp','imageInputOverrideSelect','capabilityGrid','operationChatRadio','operationImageRadio','operationEmbeddingsRadio','operationModeHelp','operationModeHint','imageOptions','imageSizeSelect','imageCountInput','embeddingsFilesToggleRow','embeddingsIncludeFilesToggle','unsupportedNotice','dropOverlay','deleteProjectBtn','promptProfileSelect','savePromptProfileBtn','deletePromptProfileBtn','chatMenuDropdown','projectActionBackdrop','projectActionBox','projectActionTitle','projectActionText','projectActionList','projectActionCloseBtn','projectActionCancelBtn','projectMemoryRecalcBtn','projectMemoryEditBtn','projectMemoryClearBtn','projectMemoryView','projectMemoryDefaultToggle','chatUseProjectMemoryToggle','projectFilesPanel','projectFilesStatus','projectFilesRefreshRootsBtn','projectSelectRootBtn','projectPathInput','projectRootOptions','projectIndexBtn','projectSearchInput','projectSearchBtn','projectSourcesList','fileSearchBtn','fileSearchBackdrop','fileSearchInput','fileSearchProjectFilter','fileSearchTypeFilter','fileSearchCurrentChatOnly','fileSearchResults','fileSearchCloseBtn','fileRegistryBtn','fileRegistryBackdrop','fileRegistrySearchInput','fileRegistrySelectVisible','fileRegistryDeleteSelected','fileRegistryDeleteAll','fileRegistrySelectionStatus','fileRegistryList','fileRegistryCount','fileRegistryEmpty','fileRegistryCloseBtn','fileRegistrySub','compareBackdrop','compareBox','compareCloseBtn','compareColumns','comparePromptBlock','comparePromptToggleBtn','compareSyncScrollToggle','imageLightboxBackdrop','imageLightboxBox','imageLightboxTitle','imageLightboxImage','imageLightboxCloseBtn','builderBackdrop','builderBox','builderMessages','builderInput','builderSendBtn','builderStopBtn','builderApplyBtn','builderCancelBtn','builderCloseBtn','builderTyping','localSnapshotBadge','localSnapshotStatus','autoSnapshotToggle','saveLocalSnapshotBtn','refreshLocalSnapshotsBtn','localSnapshotSelect','restoreLocalSnapshotBtn'].forEach(id=>{dom[id]=$(id)})}
function normalizeModelCatalogPresentationDom(){const singleStatus=dom.modelCatalogFreshness||document.getElementById('modelCatalogFreshness');for(const node of [document.getElementById('connectionProfileStatus'),document.querySelector('.connection-compat-status'),dom.modelSearchCount,dom.modelSearchStatus,dom.modelAvailabilitySummary]){if(!node||node===singleStatus)continue;node.removeAttribute('role');node.removeAttribute('aria-live')}if(singleStatus){singleStatus.setAttribute('role','status');singleStatus.setAttribute('aria-live','polite')}if(!document.querySelector('[data-manual-model-status]')&&dom.modelInput){const status=document.createElement('div');status.className='field-desc manual-model-status';status.dataset.manualModelStatus='';status.hidden=true;dom.modelInput.insertAdjacentElement('afterend',status)}}
function collectProjectFilesDom(){['projectFilesToggleBtn','projectFilesToggleCount','projectRepoEnabledToggle','projectDisconnectBtn'].forEach(id=>{dom[id]=$(id)})}

// =============================================================================
// EVENTS
// =============================================================================
let agentFieldTooltipNode=null,agentFieldTooltipTarget=null,agentFieldTooltipHoverTarget=null,agentFieldTooltipFocusTarget=null;
function positionAgentFieldTooltip(){if(!agentFieldTooltipNode||!agentFieldTooltipTarget||agentFieldTooltipNode.hidden)return;const rect=agentFieldTooltipTarget.getBoundingClientRect(),gap=8,width=agentFieldTooltipNode.offsetWidth,height=agentFieldTooltipNode.offsetHeight;const left=Math.min(Math.max(8,rect.left+(rect.width-width)/2),Math.max(8,window.innerWidth-width-8));let top=rect.bottom+gap;if(top+height>window.innerHeight-8)top=rect.top-gap-height;top=Math.min(Math.max(8,top),Math.max(8,window.innerHeight-height-8));agentFieldTooltipNode.style.left=`${left}px`;agentFieldTooltipNode.style.top=`${top}px`}
function hideAgentFieldTooltip(){if(!agentFieldTooltipNode)return;agentFieldTooltipNode.hidden=true;agentFieldTooltipNode.classList.remove('is-visible');agentFieldTooltipTarget=null}
function showAgentFieldTooltip(button){const text=String(button?.dataset?.tooltip||'').trim();if(!text)return;if(!agentFieldTooltipNode){agentFieldTooltipNode=document.createElement('div');agentFieldTooltipNode.className='agent-field-tooltip-layer';agentFieldTooltipNode.setAttribute('role','tooltip');agentFieldTooltipNode.hidden=true;document.body.appendChild(agentFieldTooltipNode)}agentFieldTooltipTarget=button;agentFieldTooltipNode.textContent=text;agentFieldTooltipNode.hidden=false;agentFieldTooltipNode.classList.add('is-visible');positionAgentFieldTooltip()}
function syncAgentFieldTooltip(){const target=agentFieldTooltipFocusTarget||agentFieldTooltipHoverTarget;if(target)showAgentFieldTooltip(target);else hideAgentFieldTooltip()}
function bindAgentFieldTooltips(){if(document.documentElement.dataset.agentFieldTooltips==='bound')return;document.documentElement.dataset.agentFieldTooltips='bound';document.addEventListener('pointerover',event=>{const target=event.target instanceof Element?event.target.closest('.agent-field-help'):null;if(target&&(!event.relatedTarget||!target.contains(event.relatedTarget))){agentFieldTooltipHoverTarget=target;syncAgentFieldTooltip()}},true);document.addEventListener('pointerout',event=>{const target=event.target instanceof Element?event.target.closest('.agent-field-help'):null;if(target&&(!event.relatedTarget||!target.contains(event.relatedTarget))){if(agentFieldTooltipHoverTarget===target)agentFieldTooltipHoverTarget=null;syncAgentFieldTooltip()}},true);document.addEventListener('focusin',event=>{const target=event.target instanceof Element?event.target.closest('.agent-field-help'):null;if(target){agentFieldTooltipFocusTarget=target;syncAgentFieldTooltip()}},true);document.addEventListener('focusout',event=>{const target=event.target instanceof Element?event.target.closest('.agent-field-help'):null;if(target&&!target.contains(event.relatedTarget)){if(agentFieldTooltipFocusTarget===target)agentFieldTooltipFocusTarget=null;syncAgentFieldTooltip()}},true);document.addEventListener('keydown',event=>{if(event.key!=='Escape'||!agentFieldTooltipNode||agentFieldTooltipNode.hidden)return;event.preventDefault();event.stopImmediatePropagation();agentFieldTooltipHoverTarget=null;agentFieldTooltipFocusTarget=null;hideAgentFieldTooltip()},true);window.addEventListener('resize',positionAgentFieldTooltip);document.addEventListener('scroll',positionAgentFieldTooltip,true)}
function bindEvents(){bindAgentFieldTooltips();if(typeof documentReadingUi!=='undefined')documentReadingUi.bind();
 dom.connectionProfileCheckStatus=$('connectionProfileCheckStatus');dom.authModeSelect=$('authModeSelect');if(dom.authModeSelect)dom.authModeSelect.addEventListener('change',()=>{const isNone=dom.authModeSelect.value==='none';const isProfileMode=typeof isConnectionProfileViewMode==='function'&&isConnectionProfileViewMode();if(dom.apiKey?.closest('.field'))dom.apiKey.closest('.field').hidden=isNone;if(isNone)dom.apiKey.value='';renderProfileKeyStorageStatus();if(isProfileMode){captureConnectionProfilePendingSave();invalidateModelCatalogForConnectionChange('Режим авторизации изменён. Обновите список моделей.')}else{saveSettingsToCurrentChat()}updateSendAvailability();updatePayloadIndicator()});startModelCatalogRefreshLifecycle();
dom.profileEditorSaveBtn=$('profileEditorSaveBtn');
dom.dataMenuTrigger=$('dataMenuTrigger');dom.dataMenuDropdown=$('dataMenuDropdown');
composerToolsMenu=document.querySelector('.composer-tools-menu');composerToolsSummary=composerToolsMenu?.querySelector('summary')||null;
if(composerToolsMenu&&composerToolsSummary){composerToolsMenu.addEventListener('toggle',syncComposerToolsAria);syncComposerToolsAria()}
if(dom.dataMenuTrigger){dom.dataMenuTrigger.addEventListener('click',toggleDataMenu);dom.dataMenuTrigger.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleDataMenu()}})}
if(dom.dataMenuDropdown){dom.dataMenuDropdown.addEventListener('keydown',handleDataMenuKeydown);dom.dataMenuDropdown.addEventListener('click',event=>{if(event.target.closest('[role="menuitem"]'))closeDataMenu({returnFocus:true})},true)}
document.addEventListener('click',event=>{const target=event.target instanceof Element?event.target:null;if(isDataMenuOpen()&&target&&!target.closest('#dataMenuDropdown')&&!target.closest('#dataMenuTrigger'))closeDataMenu()});
document.addEventListener('click',event=>{const target=event.target instanceof Element?event.target:null;if(composerToolsMenu?.open&&target&&!composerToolsMenu.contains(target)){composerToolsMenu.open=false;syncComposerToolsAria()}});
document.addEventListener('focusin',event=>{const target=event.target instanceof Element?event.target:null;if(isDataMenuOpen()&&target&&!target.closest('#dataMenuDropdown')&&!target.closest('#dataMenuTrigger'))closeDataMenu()});
document.addEventListener('keydown',event=>{if(event.key!=='Escape'||!isDataMenuOpen())return;event.preventDefault();event.stopImmediatePropagation();closeDataMenu({returnFocus:true})},true);
dom.newChatBtn.addEventListener('click',()=>createChat({switchTo:true}));
if(dom.storageSafetyDismissBtn)dom.storageSafetyDismissBtn.addEventListener('click',dismissOriginChangedWarning);
ensureLocalUserEntryDom();
const localEntryBtn=dom.localUserEntryBtn||$('localUserEntryBtn');if(localEntryBtn)localEntryBtn.addEventListener('click',()=>handleLocalUserEntry().catch(console.warn));const localContinueBtn=dom.localLoginContinueBtn||$('localLoginContinueBtn');if(localContinueBtn)localContinueBtn.addEventListener('click',()=>completeLocalLogin().catch(console.warn));
dom.chatSearch.addEventListener('input',()=>{clearChatSelection({render:false});renderChatList()});
if(dom.chatTagFilterBar)dom.chatTagFilterBar.addEventListener('click',e=>{const b=e.target.closest('[data-tag-filter]');if(!b)return;clearChatSelection({render:false});state.activeTagFilter=b.dataset.tagFilter||'';state.chatListExpanded=false;renderChatTagFilterBar();renderChatList()});
dom.chatList.addEventListener('click',e=>{const select=e.target.closest('[data-chat-select]');if(select){setChatSelected(select.dataset.chatSelect,select.checked);return}const move=e.target.closest('[data-chat-move-selected]');if(move){openSelectedChatsMoveDialog();return}const del=e.target.closest('[data-chat-delete-selected]');if(del){deleteSelectedChats();return}const clear=e.target.closest('[data-chat-clear-selection]');if(clear){clearChatSelection();return}const toggle=e.target.closest('[data-chat-list-toggle]');if(toggle){setChatListExpanded(toggle.dataset.chatListToggle==='more');return}const stop=e.target.closest('[data-chat-stop]');if(stop){e.stopPropagation();stopAssistantRequest(stop.dataset.chatStop);return}const menu=e.target.closest('[data-chat-menu]');if(menu){e.stopPropagation();openChatMenu(menu.dataset.chatMenu,menu);return}const row=e.target.closest('.chat-row');if(row&&isChatSelectionMode()){if(e.target.closest('.chat-select-wrap,[data-chat-menu],[data-chat-stop],.chat-selection-toolbar,.chat-selection-actions'))return;const sw=row.querySelector('[data-chat-switch]');if(sw){setChatSelected(sw.dataset.chatSwitch,!selectedChatIds().includes(sw.dataset.chatSwitch));return}}const sw=e.target.closest('[data-chat-switch]');if(sw){saveSettingsToCurrentChat();setCurrentChat(sw.dataset.chatSwitch,{applyStoredSettings:true});closeSidebar();closeChatMenu();return}});
dom.chatList.addEventListener('keydown',e=>{const sw=e.target.closest('[data-chat-switch]');if(!sw||!isChatSelectionMode()||(e.key!=='Enter'&&e.key!==' '))return;e.preventDefault();setChatSelected(sw.dataset.chatSwitch,!selectedChatIds().includes(sw.dataset.chatSwitch))});
dom.renameTopBtn.addEventListener('click',()=>promptRename(state.currentChatId));
if(dom.chatTagsBtn)dom.chatTagsBtn.addEventListener('click',()=>toggleChatTagEditor());
if(dom.chatTagChipRow)dom.chatTagChipRow.addEventListener('click',e=>{const b=e.target.closest('[data-remove-chat-tag]');if(!b)return;const c=getCurrentChat();if(c)setChatTags(c.id,(c.tags||[]).filter(t=>t!==b.dataset.removeChatTag))});
if(dom.chatTagInput)dom.chatTagInput.addEventListener('keydown',e=>{if(e.key!=='Enter')return;e.preventDefault();const c=getCurrentChat();const value=dom.chatTagInput.value;if(c&&value.trim())setChatTags(c.id,[...(c.tags||[]),value]);dom.chatTagInput.value=''});
if(dom.chatMenuDropdown){dom.chatMenuDropdown.addEventListener('click',async e=>{const btn=e.target.closest('[data-action]');if(!btn)return;const act=btn.dataset.action,chatId=btn.dataset.chatId,projectId=btn.dataset.projectId;closeChatMenu({returnFocus:act==='rename'});if(act==='rename')return promptRename(chatId);if(act==='tags'){if(chatId!==state.currentChatId)setCurrentChat(chatId,{applyStoredSettings:true});return toggleChatTagEditor(true)}if(act==='select')return setChatSelected(chatId,!selectedChatIds().includes(chatId));if(act==='pin')return togglePinChat(chatId);if(act==='duplicate')return duplicateChat(chatId);if(act==='compact')return manualCompactContext(chatId);if(act==='move')return projectId?moveChat(chatId,projectId):openProjectActionDialog('move',chatId);if(act==='copy')return projectId?copyChat(chatId,projectId):openProjectActionDialog('copy',chatId);if(act==='delete-project-chats')return deleteProjectChats(projectId);if(act==='delete'){const c=getChat(chatId);if(c&&await confirmDialog('Удалить чат?',`Чат «${c.title}» будет удалён.`,'Удалить'))deleteChat(c.id)}});dom.chatMenuDropdown.addEventListener('keydown',handleChatMenuKeydown)}
if(dom.projectActionCloseBtn)dom.projectActionCloseBtn.addEventListener('click',closeProjectActionDialog);
if(dom.projectActionCancelBtn)dom.projectActionCancelBtn.addEventListener('click',closeProjectActionDialog);
if(dom.projectActionBackdrop)dom.projectActionBackdrop.addEventListener('click',async e=>{const btn=e.target.closest('[data-project-action-target]');if(!btn)return;const action=dom.projectActionBackdrop.dataset.action;const chatId=dom.projectActionBackdrop.dataset.chatId;const projectId=btn.dataset.projectActionTarget;closeProjectActionDialog();if(action==='move')await moveChat(chatId,projectId);else if(action==='copy')await copyChat(chatId,projectId);else if(action==='move-selected')await moveSelectedChats(projectId)});
document.addEventListener('click',e=>{const target=e.target instanceof Element?e.target:null;if(_activeChatMenuId&&target&&!target.closest('#chatMenuDropdown')&&!target.closest('[data-chat-menu]'))closeChatMenu()});
dom.newProjectBtn.addEventListener('click',createProjectFromPrompt);
if(dom.deleteProjectBtn)dom.deleteProjectBtn.addEventListener('click',deleteProjectFromPrompt);
dom.projectFilter.addEventListener('change',()=>{clearChatSelection({render:false});state.projectFilterId=dom.projectFilter.value;state.chatListExpanded=false;renderChatList();persistMeta().catch(console.warn)});
dom.favoriteFilterBtn.addEventListener('click',()=>{clearChatSelection({render:false});state.favoriteOnly=!state.favoriteOnly;state.chatListExpanded=false;renderAll();persistMeta().catch(console.warn)});
if(dom.favoriteHelpDismissBtn)dom.favoriteHelpDismissBtn.addEventListener('click',hideFavoriteHints);
dom.projectSelect.addEventListener('change',()=>setCurrentChatProject(dom.projectSelect.value));
if(dom.quickConnectionBtn)dom.quickConnectionBtn.addEventListener('click',chooseQuickConnection);
dom.profileSelect.addEventListener('change',()=>{applyProfile(dom.profileSelect.value).catch(reportConnectionProfilePersistenceError)});
dom.createProfileBtn?.addEventListener('click',beginConnectionProfileCreate);
dom.renameProfileBtn?.addEventListener('click',beginConnectionProfileRename);
dom.profileEditorCancelBtn?.addEventListener('click',cancelConnectionProfileEdit);
dom.editProfileBtn?.addEventListener('click',beginConnectionProfileEdit);
dom.deleteProfileBtn.addEventListener('click',()=>{deleteConnectionProfile().catch(reportConnectionProfilePersistenceError)});
dom.profileEditorSaveBtn.addEventListener('click',saveAndCheckConnectionProfile);
const settingsNav=document.querySelector('.settings-nav');settingsNav?.addEventListener('click',event=>{const button=event.target.closest('[data-settings-nav]');if(button)activateSettingsCategory(button.dataset.settingsNav,{focus:event.detail===0&&window.innerWidth<=639,mobileOpen:true})});settingsNav?.addEventListener('keydown',event=>{const keys=['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End'];if(!keys.includes(event.key))return;const buttons=[...settingsNav.querySelectorAll('[data-settings-nav]')];const current=buttons.indexOf(event.target.closest('[data-settings-nav]'));if(current<0)return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:((current+(event.key==='ArrowDown'||event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length);activateSettingsCategory(buttons[next].dataset.settingsNav,{focus:true,mobileOpen:true})});document.querySelector('.settings-category-back')?.addEventListener('click',()=>{document.querySelector('.settings-layout')?.removeAttribute('data-mobile-category');settingsNav?.querySelector('[aria-selected="true"]')?.focus({preventScroll:true})});activateSettingsCategory('connection');
// Custom switches have an empty label wrapper; use the adjacent visible title.
document.querySelectorAll('.settings-panel .toggle-row').forEach(row=>{
  const input=row.querySelector('.toggle input');
  const title=row.querySelector('.toggle-copy .toggle-title');
  if(input&&title&&!input.hasAttribute('aria-label')&&!input.hasAttribute('aria-labelledby')){
    const label=title.textContent.trim();
    if(label)input.setAttribute('aria-label',label);
  }
});
const themePreferenceGroup=document.querySelector('.theme-preference');themePreferenceGroup?.addEventListener('click',event=>{const option=event.target.closest('[data-theme-preference]');if(option)setThemePreference(option.dataset.themePreference)});themePreferenceGroup?.addEventListener('keydown',event=>{if(!['ArrowRight','ArrowDown','ArrowLeft','ArrowUp','Home','End'].includes(event.key))return;const options=[...themePreferenceGroup.querySelectorAll('[data-theme-preference]')];const current=options.indexOf(event.target.closest('[data-theme-preference]'));if(current<0)return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?options.length-1:(current+(['ArrowRight','ArrowDown'].includes(event.key)?1:-1)+options.length)%options.length;options[next].focus();setThemePreference(options[next].dataset.themePreference)});const appearanceQuery=window.matchMedia?.('(prefers-color-scheme: dark)');appearanceQuery?.addEventListener('change',()=>{if(state.themePreference==='system')setThemePreference('system',{persist:false})});
dom.loadModelsBtn.addEventListener('click',loadModels);
if(dom.modelSearchLoadBtn)dom.modelSearchLoadBtn.addEventListener('click',loadModels);
if(dom.modelAvailabilityFilter)dom.modelAvailabilityFilter.addEventListener('change',()=>renderModelOptions(state.models));
if(dom.checkSelectedModelsBtn)dom.checkSelectedModelsBtn.addEventListener('click',()=>checkSelectedModelsAvailability());
if(dom.thinkingToggle)dom.thinkingToggle.addEventListener('change',()=>{const bf=document.getElementById('thinkingBudgetField');if(bf)bf.classList.toggle('hidden',!dom.thinkingToggle.checked);saveSettingsToCurrentChat();updatePayloadIndicator();updateThinkingUi()});
if(dom.imageInputOverrideSelect)dom.imageInputOverrideSelect.addEventListener('change',()=>{saveSettingsToCurrentChat();updateCapabilityUi();updatePayloadIndicator();updateSendAvailability()});
dom.modelSelect.addEventListener('change',()=>{if(dom.modelSelect.value){captureConnectionProfilePendingSave();dom.modelInput.value=dom.modelSelect.value;if(dom.topModelSelect)syncTopModelSelect(dom.modelSelect.value);saveSettingsToCurrentChat();updateTopMeta();renderCompareSelection();updateCapabilityUi();updatePayloadIndicator()}});
dom.modelInput.addEventListener('input',()=>{captureConnectionProfilePendingSave();if(dom.topModelSelect)syncTopModelSelect(dom.modelInput.value.trim());syncModelSelectToInput();saveSettingsToCurrentChat();renderModelOptions(state.models);updateTopMeta();renderCompareSelection();updateCapabilityUi();updatePayloadIndicator()});
if(dom.modelSearchInput){dom.modelSearchInput.setAttribute('role','combobox');dom.modelSearchInput.setAttribute('aria-autocomplete','list');dom.modelSearchInput.setAttribute('aria-haspopup','listbox');dom.modelSearchInput.setAttribute('aria-controls','modelSearchResults');dom.modelSearchInput.setAttribute('aria-expanded','true');dom.modelSearchInput.setAttribute('aria-activedescendant','');dom.modelSearchInput.addEventListener('input',()=>renderModelPickerSurface('settings'));dom.modelSearchInput.addEventListener('keydown',e=>handleModelPickerKeydown(e,dom.modelSearchResults))}
if(dom.modelSearchResults)dom.modelSearchResults.addEventListener('click',e=>{const b=e.target.closest('[data-model-pick]');if(b)selectModelById(b.dataset.modelPick)});
if(dom.compareModelSearchInput)dom.compareModelSearchInput.addEventListener('input',renderCompareSelection);
if(dom.topModelSearchInput){dom.topModelSearchInput.setAttribute('role','combobox');dom.topModelSearchInput.setAttribute('aria-autocomplete','list');dom.topModelSearchInput.setAttribute('aria-haspopup','listbox');dom.topModelSearchInput.setAttribute('aria-activedescendant','');dom.topModelSearchInput.addEventListener('focus',()=>{silentLoadModels().catch(console.warn);const current=dom.modelInput.value.trim();if(dom.topModelSearchResults){dom.topModelSearchResults.hidden=false;renderTopModelSearchResults(current,'');dom.topModelSearchInput.setAttribute('aria-expanded','true')}});dom.topModelSearchInput.addEventListener('input',()=>{const current=dom.modelInput.value.trim();if(dom.topModelSearchResults)dom.topModelSearchResults.hidden=false;renderTopModelSearchResults(current,topModelSearchValue());if(dom.topModelSearchResults){dom.topModelSearchResults.hidden=false;dom.topModelSearchInput.setAttribute('aria-expanded','true')}});dom.topModelSearchInput.addEventListener('keydown',e=>handleModelPickerKeydown(e,dom.topModelSearchResults))}
if(dom.topModelSearchResults)dom.topModelSearchResults.addEventListener('click',e=>{const b=e.target.closest('[data-model-pick]');if(!b)return;selectModelById(b.dataset.modelPick);hideTopModelSearchResults()});
if(dom.topModelSelect){dom.topModelSelect.addEventListener('change',()=>{const v=dom.topModelSelect.value;if(v)selectModelById(v)});dom.topModelSelect.addEventListener('mousedown',()=>{silentLoadModels().catch(console.warn)})}
[dom.baseUrl,dom.systemPrompt,dom.maxTokens,dom.contextWindowTokensInput,dom.jsonSchemaEditor,dom.compareModels].forEach(el=>el.addEventListener('input',()=>{if(el===dom.baseUrl){const isProfileMode=typeof isConnectionProfileViewMode==='function'&&isConnectionProfileViewMode();if(isProfileMode)captureConnectionProfilePendingSave();else saveSettingsToCurrentChat();invalidateModelCatalogForConnectionChange('Адрес API изменён. Обновите список моделей для нового подключения.')}else saveSettingsToCurrentChat();updateTopMeta();updatePayloadIndicator();updateCapabilityUi();renderCompareSelection()}));
if(dom.systemPrompt)dom.systemPrompt.addEventListener('input',updateGlobalSystemPromptUi);
if(dom.saveGlobalSystemPromptBtn)dom.saveGlobalSystemPromptBtn.addEventListener('click',async()=>{
  const button=dom.saveGlobalSystemPromptBtn;
  if(button.disabled)return;
  button.disabled=true;
  try{
    await saveGlobalSystemPrompt(dom.globalSystemPrompt?.value||'');
    updateGlobalSystemPromptUi();
    toast('Глобальная инструкция сохранена','success');
  }catch(error){
    console.warn('Не удалось сохранить глобальную инструкцию',error);
    toast('Не удалось сохранить глобальную инструкцию. Повторите попытку.','error');
  }finally{
    button.disabled=false;
  }
});
if(dom.applyGlobalSystemPromptBtn)dom.applyGlobalSystemPromptBtn.addEventListener('click',()=>{const applied=applyGlobalSystemPromptToCurrentChat();if(applied){updateGlobalSystemPromptUi();toast('Глобальная инструкция применена к текущему чату','info')}});
[dom.operationChatRadio,dom.operationImageRadio,dom.operationEmbeddingsRadio].forEach(el=>{if(el)el.addEventListener('change',()=>{if(el.checked){setOperationMode(el.value);syncWebSearchControls()}})});
if(dom.imageSizeSelect)dom.imageSizeSelect.addEventListener('change',()=>{saveSettingsToCurrentChat();updatePayloadIndicator()});
if(dom.imageCountInput)dom.imageCountInput.addEventListener('input',()=>{saveSettingsToCurrentChat();updatePayloadIndicator()});
if(dom.embeddingsIncludeFilesToggle)dom.embeddingsIncludeFilesToggle.addEventListener('change',()=>{saveSettingsToCurrentChat();updatePayloadIndicator();updateSendAvailability()});
if(dom.semanticCheckBtn)dom.semanticCheckBtn.addEventListener('click',()=>checkSemanticEmbeddingModel().catch(error=>toast(String(error?.message||error).slice(0,180),'error')));
if(dom.semanticProjectIndexBtn)dom.semanticProjectIndexBtn.addEventListener('click',runSemanticProjectIndexFromUi);
if(dom.semanticProjectPauseBtn)dom.semanticProjectPauseBtn.addEventListener('click',()=>{pauseSemanticProjectIndexing();renderSemanticSearchStatus()});
if(dom.semanticProjectCancelBtn)dom.semanticProjectCancelBtn.addEventListener('click',()=>{cancelSemanticProjectIndexing();renderSemanticSearchStatus()});
if(dom.semanticProjectRetryBtn)dom.semanticProjectRetryBtn.addEventListener('click',()=>retrySemanticProjectIndexing().then(()=>renderSemanticSearchStatus()).catch(e=>toast(String(e?.message||e).slice(0,180),'error')));
if(dom.semanticSearchEnabled)dom.semanticSearchEnabled.addEventListener('change',()=>{
  saveSettingsToCurrentChat();
  if(!dom.semanticSearchEnabled.checked){semanticEmbeddingCheckController?.abort();const chat=getCurrentChat();cancelSemanticPreparations(chat);cancelSemanticProjectIndexing({disabled:true,chat})}
  publishSemanticSearchStatus({status:dom.semanticSearchEnabled.checked?'idle':'disabled',message:dom.semanticSearchEnabled.checked?'Умный поиск включён.':'Умный поиск выключен.'});
  updatePayloadIndicator();
});
[dom.semanticEmbeddingModelInput,dom.semanticTopKInput,dom.semanticMaxIndexBatchInput,dom.semanticMaxProjectFilesInput,dom.semanticMaxBackgroundProjectFilesInput,dom.semanticMaxCacheRecordsInput].forEach(el=>{if(el)el.addEventListener('input',()=>{saveSettingsToCurrentChat();updatePayloadIndicator();renderSemanticSearchStatus()})});
dom.temperature.addEventListener('input',()=>{syncTemperatureUi();saveSettingsToCurrentChat();updateTopMeta();updatePayloadIndicator()});
for(const field of SETTINGS_NUMERIC_FIELDS)dom[field.id]?.addEventListener('input',()=>renderNumericSettingsErrors());
for(const control of [dom.webSearchToggle,dom.filesOnlyToggle,dom.semanticSearchEnabled,dom.thinkingToggle])
  control?.addEventListener('change',()=>renderNumericSettingsErrors());
dom.settingsPanel.addEventListener('click',e=>{const t=e.target.closest('[data-temp]');if(t){dom.temperature.value=t.dataset.temp;syncTemperatureUi();saveSettingsToCurrentChat();updateTopMeta();updatePayloadIndicator()}const remove=e.target.closest('[data-compare-remove]');if(remove){const model=remove.dataset.compareRemove;const selected=new Set(parseCompareModels(readSettingsSnapshot()));selected.delete(model);dom.compareModels.value=[...selected].filter(m=>m!==dom.modelInput.value.trim()).join('\n');saveSettingsToCurrentChat();renderCompareSelection();updatePayloadIndicator();return}const cb=e.target.closest('[data-compare-choice]');if(cb){if(cb.disabled)return;const selected=new Set(parseCompareModels(readSettingsSnapshot()));if(cb.checked)selected.add(cb.dataset.compareChoice);else selected.delete(cb.dataset.compareChoice);dom.compareModels.value=[...selected].filter(m=>m!==dom.modelInput.value.trim()).join('\n');saveSettingsToCurrentChat();renderCompareSelection();updatePayloadIndicator()}});
[dom.streamToggle,dom.systemPromptToggle,dom.jsonToggle,dom.structuredToggle,dom.compareToggle,dom.filesOnlyToggle,dom.citeFilesToggle,dom.sourceContextModeSelect,dom.webSearchToggle,dom.autoCompactToggle].forEach(el=>{if(el)el.addEventListener('change',()=>{if(el===dom.webSearchToggle){syncWebSearchControls(dom.webSearchToggle);if(typeof resetWebSearchStatus==='function')resetWebSearchStatus(getCurrentChat()?.id)}if(el===dom.filesOnlyToggle)syncWebSearchControls();saveSettingsToCurrentChat();updateTopMeta();updatePayloadIndicator();renderCompareSelection()})});
if(dom.webSearchResultCount)dom.webSearchResultCount.addEventListener('input',()=>{saveSettingsToCurrentChat();updateTopMeta();updatePayloadIndicator()});
[dom.compactionTriggerChars,dom.compactionRecentMessages,dom.compactionMaxSummaryChars,dom.compactionRetryAttempts].forEach(el=>{if(el)el.addEventListener('change',saveCompactionSettingsFromControls)});
dom.apiKey.addEventListener('input',()=>{const isProfileMode=typeof isConnectionProfileViewMode==='function'&&isConnectionProfileViewMode();if(isProfileMode){captureConnectionProfilePendingSave();}else{saveSettingsToCurrentChat();}invalidateModelCatalogForConnectionChange('Ключ доступа изменён. Обновите список моделей для этого ключа.');updateSendAvailability();updatePayloadIndicator()});
 dom.apiKey.addEventListener('input',()=>{
   if(connectionProfileEditorMode==='edit'||connectionProfileEditorMode==='create'){
     try{connectionProfileKeyInputUrl=normalizeConnectionBaseUrl(dom.baseUrl.value)}catch{connectionProfileKeyInputUrl='invalid'}
   }
   renderProfileKeyStorageStatus();
 });
 dom.baseUrl.addEventListener('input',renderProfileKeyStorageStatus);
 dom.profileSaveKeyToggle?.addEventListener('change',renderProfileKeyStorageStatus);
 if(dom.savePromptProfileBtn)dom.savePromptProfileBtn.addEventListener('click',saveCurrentPromptProfile);
if(dom.deletePromptProfileBtn)dom.deletePromptProfileBtn.addEventListener('click',deleteCurrentPromptProfile);
if(dom.promptProfileSelect)dom.promptProfileSelect.addEventListener('change',()=>{if(dom.promptProfileSelect.value)applyPromptProfile(dom.promptProfileSelect.value)});
dom.applyTemplateBtn.addEventListener('click',applySelectedTemplateToSystem);
dom.insertTemplateBtn.addEventListener('click',insertSelectedTemplatePrompt);
dom.sendBtn.addEventListener('click',sendMessageFromComposer);
dom.stopBtn.addEventListener('click',stopGeneration);
dom.abBtn.addEventListener('click',generateAB);
dom.messageInput.addEventListener('input',()=>{autoResizeComposer();saveDraft(state.currentChatId);schedulePersist(state.currentChatId);updateSendAvailability();updatePayloadIndicator();updateTopActions();updateMarkdownPreview()});
dom.messageInput.addEventListener('paste',e=>{const clipboard=e.clipboardData;let files=Array.from(clipboard?.files||[]).filter(file=>file.type.startsWith('image/'));if(!files.length)files=Array.from(clipboard?.items||[]).filter(item=>item.kind==='file'&&item.type.startsWith('image/')).map(item=>item.getAsFile()).filter(Boolean);if(files.length)addFiles(files)});
dom.messageInput.addEventListener('keydown',handleComposerKeydown);
dom.attachBtn.addEventListener('click',()=>dom.fileInput.click());
dom.fileInput.addEventListener('change',e=>{addFiles(e.target.files);dom.fileInput.value=''});
dom.importJsonInput.addEventListener('change',e=>{const file=e.target.files?.[0];Promise.resolve(importJsonChat(file)).finally(()=>{dom.importJsonInput.value=''})});
if(dom.importWorkspaceInput)dom.importWorkspaceInput.addEventListener('change',e=>{const file=e.target.files?.[0];Promise.resolve(importWorkspace(file)).catch(error=>console.warn('workspace restore failed',error)).finally(()=>{dom.importWorkspaceInput.value=''})});
dom.pendingFiles.addEventListener('click',e=>{const b=e.target.closest('[data-remove-file]');if(b)removePendingFile(b.dataset.removeFile)});
const _dragHasFiles=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
document.addEventListener('dragenter',e=>{if(!_dragHasFiles(e))return;e.preventDefault();if(++dragOverlayCounter===1)showDropOverlay();else scheduleDropOverlayFailsafe()});
document.addEventListener('dragleave',e=>{if(!_dragHasFiles(e))return;if(--dragOverlayCounter<=0)resetDragOverlay()});
document.addEventListener('dragover',e=>{if(!_dragHasFiles(e))return;e.preventDefault();scheduleDropOverlayFailsafe()});
document.addEventListener('drop',e=>{resetDragOverlay();if(e.dataTransfer?.files?.length){e.preventDefault();addFiles(e.dataTransfer.files)}});
document.addEventListener('dragend',resetDragOverlay);
window.addEventListener('blur',resetDragOverlay);
const syncOverlayOnViewportChange=()=>{syncOverlay();if(isDataMenuOpen())positionDataMenu()};
window.addEventListener('resize',syncOverlayOnViewportChange);
window.addEventListener('orientationchange',syncOverlayOnViewportChange);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){resetDragOverlay();flushCurrentDraftNow().catch(console.warn)}});
window.addEventListener('pagehide',()=>{flushCurrentDraftNow().catch(console.warn)});
if(dom.compactStatusRail)dom.compactStatusRail.addEventListener('click',event=>{if(event.target.closest('[data-show-compact]'))showCompactSummary()});
if(dom.compactContextBtn)dom.compactContextBtn.addEventListener('click',()=>manualCompactContext());
dom.messageList.addEventListener('click',async e=>{const settingsAction=e.target.closest('[data-error-settings]');if(settingsAction){openSettings(settingsAction);return}const citation=e.target.closest('[data-source-citation]');if(citation){focusSourceManifestCitation(citation,citation.closest('article.message'));return}const copy=e.target.closest('[data-copy-message]'),retry=e.target.closest('[data-retry-message]'),edit=e.target.closest('[data-edit-message]'),fav=e.target.closest('[data-favorite-message]'),fork=e.target.closest('[data-fork-message]'),cont=e.target.closest('[data-continue-message]'),compact=e.target.closest('[data-show-compact]'),jumpFav=e.target.closest('[data-scroll-favorite]'),code=e.target.closest('[data-copy-code]'),retryErr=e.target.closest('[data-retry-error]'),dlFile=e.target.closest('[data-download-file]'),saveWeb=e.target.closest('[data-source-save-web]'),openLocal=e.target.closest('[data-source-open-local]');if(openLocal){await openLocalProjectSourceExplicitly({sourceId:openLocal.dataset.sourceId,path:openLocal.dataset.sourcePath,kind:openLocal.dataset.sourceKind,startLine:openLocal.dataset.sourceStartLine,endLine:openLocal.dataset.sourceEndLine});return}if(saveWeb){await saveWebSourceToRegistryFromButton(saveWeb);return}if(copy){const m=currentMessages().find(x=>x.id===copy.dataset.copyMessage);if(m){await copyText(m.content||'');toast('Скопировано','success',1600)}}if(retry)retryAssistant(retry.dataset.retryMessage);if(edit)editUserMessage(edit.dataset.editMessage);if(fav)toggleFavoriteMessage(fav.dataset.favoriteMessage);if(fork)forkFromMessage(fork.dataset.forkMessage);if(cont)continueFromAssistant(cont.dataset.continueMessage);if(compact)showCompactSummary();if(jumpFav){const target=dom.messageList.querySelector('.message.is-favorite');if(target){target.scrollIntoView({block:'center',behavior:'smooth'});target.querySelector('[data-favorite-message]')?.focus({preventScroll:true})}}if(code){const pre=code.closest('.code-block')?.querySelector('pre');if(pre){await copyText(pre.textContent||'');code.textContent='Скопировано';setTimeout(()=>code.textContent='Копировать',1200)}}if(dlFile){const fb=_aiFileBlocks.get(+dlFile.dataset.downloadFile);if(fb){const blob=new Blob([fb.content],{type:fb.type||'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=fb.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)}}if(retryErr)retryFromError(retryErr.dataset.retryError)});
if(dom.insightsBody)dom.insightsBody.addEventListener('click',async e=>{const openLocal=e.target.closest('[data-insights-open-local]');if(!openLocal)return;await openLocalProjectSourceExplicitly({sourceId:openLocal.dataset.sourceId,path:openLocal.dataset.sourcePath,kind:openLocal.dataset.sourceKind,startLine:openLocal.dataset.sourceStartLine,endLine:openLocal.dataset.sourceEndLine})});
dom.exportMdBtn.addEventListener('click',exportCurrentChatMarkdown);
dom.messageList.addEventListener('click',e=>{if(e.target.closest('[data-hide-favorite-hint]'))hideFavoriteHints()});
dom.exportJsonBtn.addEventListener('click',exportCurrentChat);
dom.importJsonBtn.addEventListener('click',()=>dom.importJsonInput.click());
if(dom.exportWorkspaceBtn)dom.exportWorkspaceBtn.addEventListener('click',()=>exportWorkspace().catch(error=>toast('Резервная копия не создана: '+(error.message||error),'error',7000)));
if(dom.importWorkspaceBtn)dom.importWorkspaceBtn.addEventListener('click',()=>dom.importWorkspaceInput?.click());
if(dom.saveLocalSnapshotBtn)dom.saveLocalSnapshotBtn.addEventListener('click',()=>{saveLocalWorkspaceSnapshot({silent:false}).then(()=>refreshLocalWorkspaceSnapshots()).catch(()=>{})});
if(dom.refreshLocalSnapshotsBtn)dom.refreshLocalSnapshotsBtn.addEventListener('click',()=>{refreshLocalWorkspaceSnapshots({silent:false})});
if(dom.restoreLocalSnapshotBtn)dom.restoreLocalSnapshotBtn.addEventListener('click',()=>{restoreLocalWorkspaceSnapshot(dom.localSnapshotSelect?.value||'').catch(()=>{})});
if(dom.autoSnapshotToggle)dom.autoSnapshotToggle.addEventListener('change',()=>{exportImportController.setAutoWorkspaceSnapshotEnabled(dom.autoSnapshotToggle.checked);toast(dom.autoSnapshotToggle.checked?'Автоматические копии включены':'Автоматические копии выключены','success',2200)});
dom.clearChatBtn.addEventListener('click',clearCurrentChat);
dom.contextInspectorBtn.addEventListener('click',showContextInspector);
if(dom.insightsBtn)dom.insightsBtn.addEventListener('click',()=>openAssistantInsightsPanel(dom.insightsBtn));
if(dom.insightsCloseBtn)dom.insightsCloseBtn.addEventListener('click',closeAssistantInsightsPanel);
dom.themeBtn.addEventListener('click',()=>setThemePreference(state.theme==='dark'?'light':'dark'));
dom.openSidebarBtn.addEventListener('mousedown',e=>e.preventDefault());
dom.openSidebarBtn.addEventListener('click',openSidebar);
dom.closeSidebarBtn.addEventListener('click',closeSidebar);
dom.openSettingsBtn.addEventListener('click',()=>openSettings());
dom.closeSettingsBtn.addEventListener('click',closeSettings);
dom.overlay.addEventListener('click',closeActivePanel);
dom.commandMenuBtn.addEventListener('click',openCommandMenu);
dom.commandSearch.addEventListener('input',()=>{state.command.index=0;renderCommandMenu()});
dom.commandList.addEventListener('click',e=>{const b=e.target.closest('[data-command-id]');if(b)runCommand(b.dataset.commandId)});
bindBackdropDismiss(dom.commandBackdrop,closeCommandMenu);
dom.editSaveBtn.addEventListener('click',saveAndResend);
dom.editCancelBtn.addEventListener('click',cancelEdit);
dom.previewToggleBtn.addEventListener('click',toggleMarkdownPreview);
if(dom.closePreviewBtn)dom.closePreviewBtn.addEventListener('click',closeMarkdownPreview);
if(dom.personaList)dom.personaList.addEventListener('click',async e=>{const sel=e.target.closest('[data-persona-select]'),edit=e.target.closest('[data-persona-edit]'),del=e.target.closest('[data-persona-delete]');if(sel){setActivePersona(sel.dataset.personaSelect);renderPersonaPanel();return}if(edit){openPersonaDialog(edit.dataset.personaEdit);return}if(del){const p=(state.personas||[]).find(x=>x.id===del.dataset.personaDelete);const ok=await confirmDialog('Удалить личность?',`Личность «${p?.name||'Ассистент'}» будет удалена.`,'Удалить');if(ok){deletePersona(del.dataset.personaDelete);renderPersonaPanel()}}});
if(dom.newPersonaBtn)dom.newPersonaBtn.addEventListener('click',()=>openPersonaDialog(''));
if(dom.personaDialogSaveBtn)dom.personaDialogSaveBtn.addEventListener('click',savePersonaFromDialog);
if(dom.personaDialogCancelBtn)dom.personaDialogCancelBtn.addEventListener('click',closePersonaDialog);
if(dom.personaDialogCloseBtn)dom.personaDialogCloseBtn.addEventListener('click',closePersonaDialog);
bindBackdropDismiss(dom.personaDialogBackdrop,closePersonaDialog);
bindBackdropDismiss(dom.fileSearchBackdrop,closeFileSearch);
bindBackdropDismiss(dom.fileRegistryBackdrop,closeFileRegistry);
bindBackdropDismiss(dom.compareBackdrop,closeComparePanel);
bindBackdropDismiss(dom.projectActionBackdrop,closeProjectActionDialog);
bindBackdropDismiss(dom.dialogBackdrop,()=>{if(!dom.dialogCancel?.classList.contains('hidden'))dom.dialogCancel.click();else dom.dialogOk?.click()});
if(dom.personaTemperature)dom.personaTemperature.addEventListener('input',()=>{if(dom.personaTemperatureValue)dom.personaTemperatureValue.textContent=formatTemperatureValue(dom.personaTemperature.value)});
if(dom.agentList)dom.agentList.addEventListener('click',e=>{const sel=e.target.closest('[data-agent-select]'),edit=e.target.closest('[data-agent-edit]');if(sel)selectAgent(sel.dataset.agentSelect);if(edit)openAgentDialog(edit.dataset.agentEdit)});
if(dom.chatAgentSelect)dom.chatAgentSelect.addEventListener('change',()=>selectAgent(dom.chatAgentSelect.value,{toggle:false}));
if(dom.chatAgentCreateBtn)dom.chatAgentCreateBtn.addEventListener('click',()=>{openAgentDialog(null);dom.agentDialogBox._assignToCurrentChat=true});
if(dom.chatAgentEditBtn)dom.chatAgentEditBtn.addEventListener('click',()=>{const id=chatAgentId(getCurrentChat());if(id)openAgentDialog(id)});
if(dom.newAgentBtn)dom.newAgentBtn.addEventListener('click',()=>openAgentDialog(null));
if(dom.agentPersonaSelect)dom.agentPersonaSelect.addEventListener('change',()=>{applyPersonaToAgentEditor(dom.agentPersonaSelect.value||'');updateAgentDialogSummary()});
if(dom.agentPersonaCreateBtn)dom.agentPersonaCreateBtn.addEventListener('click',()=>openPersonaDialog(''));
if(dom.agentPersonaEditBtn)dom.agentPersonaEditBtn.addEventListener('click',()=>{const id=dom.agentPersonaSelect?.value||'';if(id)openPersonaDialog(id)});
if(dom.agentPersonaResetBtn)dom.agentPersonaResetBtn.addEventListener('click',()=>applyPersonaToAgentEditor(''));
if(dom.agentPersonaDeleteBtn)dom.agentPersonaDeleteBtn.addEventListener('click',async()=>{const id=dom.agentPersonaSelect?.value||'';if(!id)return;const p=ensurePersonas().find(x=>x.id===id);const ok=await confirmDialog('Удалить личность?',`Личность «${p?.name||'Ассистент'}» будет удалена и отвязана от агентов.`,'Удалить');if(!ok)return;const changed=state.agents.filter(a=>a.personaId===id);for(const a of changed){a.personaId='';a.updatedAt=nowIso();idbPutAgent(a).catch(console.warn)}deletePersona(id);renderAgentPersonaControl('')});
if(dom.agentDialogSave)dom.agentDialogSave.addEventListener('click',saveAgent);
if(dom.agentDeleteBtn)dom.agentDeleteBtn.addEventListener('click',deleteAgent);
if(dom.agentDialogCancel)dom.agentDialogCancel.addEventListener('click',requestAgentDialogClose);
if(dom.agentDialogCloseBtn)dom.agentDialogCloseBtn.addEventListener('click',requestAgentDialogClose);
if(dom.agentTemperature)dom.agentTemperature.addEventListener('input',()=>{if(dom.agentTemperatureValue)dom.agentTemperatureValue.textContent=formatTemperatureValue(dom.agentTemperature.value);updateAgentDialogSummary()});
if(dom.agentAdvancedToggle)dom.agentAdvancedToggle.addEventListener('change',()=>{syncAgentDisclosure(dom.agentAdvancedToggle,dom.agentAdvancedBlock);updateAgentDialogSummary()});
[dom.agentModeStreamToggle,dom.agentModeFilesOnlyToggle,dom.agentModeCiteFilesToggle,dom.agentModeAutoCompactToggle].forEach(control=>{if(!control||control._agentModesBound)return;control._agentModesBound=true;control.addEventListener('change',()=>{applyAgentModesFromDom();updateAgentDialogSummary();updateAgentDraftStatus()})});
if(dom.agentRetrievalToggle)dom.agentRetrievalToggle.addEventListener('change',()=>{syncAgentDisclosure(dom.agentRetrievalToggle,dom.agentRetrievalParams);if(dom.agentRetrievalParams)dom.agentRetrievalParams.style.display=dom.agentRetrievalToggle.checked?'':'none';updateAgentDialogSummary()});
bindAgentDialogSummaryControl(dom.agentTopK,'input');
bindAgentDialogSummaryControl(agentChunkOverlapControl(),'input');
bindAgentDialogSummaryControl(agentRetrievalThresholdControl(),'input');
bindAgentDialogSummaryControl(dom.agentOutputFormat,'change');
bindAgentDialogSummaryControl(dom.agentVerbosity,'change');
if(dom.agentDialogBox)dom.agentDialogBox.addEventListener('input',updateAgentDraftStatus);
if(dom.agentDialogBox)dom.agentDialogBox.addEventListener('change',updateAgentDraftStatus);
if(dom.agentAddFileBtn)dom.agentAddFileBtn.addEventListener('click',()=>dom.agentFileInput?.click());
if(dom.agentFileInput)dom.agentFileInput.addEventListener('change',async e=>{const files=Array.from(e.target.files||[]);for(const file of files){const parsed=await parseFile(file,0);dom.agentDialogBox._files=[...(dom.agentDialogBox._files||[]),parsed]}renderAgentDialogFiles();dom.agentFileInput.value='';updateAgentDraftStatus()});
function isExpectedStreamScroll(el){
  return streamScrollWrites.has(el)&&Math.abs(el.scrollTop-streamScrollWrites.get(el))<=1;
}
function handleChatScroll(){
  const el=dom.chatScroll;
  const expected=isExpectedStreamScroll(el);
  streamScrollWrites.delete(el);
  if(!isWritingChatScroll&&!expected){
    cancelStreamScroll(el);streamAutoScrollPinned=chatScrollDistanceToBottom()<=8;
  }
  updateScrollToBottomButton();
}
if(dom.chatScroll)dom.chatScroll.addEventListener('scroll',handleChatScroll,{passive:true});
document.addEventListener('scroll',event=>{
  const el=event.target;
  if(el instanceof HTMLElement&&el.matches('[data-thinking-content]')){
    const expected=isExpectedStreamScroll(el);streamScrollWrites.delete(el);
    if(!expected)cancelStreamScroll(el);
  }
},{capture:true,passive:true});
function interruptStreamScroll(event){
  const target=event.target instanceof Element?event.target:null;
  const thinking=target?.closest('[data-thinking-content]');
  if(thinking){streamScrollWrites.delete(thinking);cancelStreamScroll(thinking)}
  if(target&&dom.chatScroll?.contains(target)&&!thinking){
    if(event.type==='wheel'){
      for(let node=target;node&&node!==dom.chatScroll;node=node.parentElement){
        if(hasScrollableRange(node)&&canScrollByDelta(node,event.deltaX,event.deltaY))return;
      }
    }
    streamScrollWrites.delete(dom.chatScroll);
    cancelStreamScroll(dom.chatScroll);
    if(dom.chatScroll.scrollHeight<=dom.chatScroll.clientHeight)streamAutoScrollPinned=true;
    if(dom.chatScroll.scrollHeight>dom.chatScroll.clientHeight&&dom.chatScroll.scrollTop>0&&
       (event.type==='wheel'&&event.deltaY<0||event.type==='keydown'&&['ArrowUp','PageUp','Home'].includes(event.key)))streamAutoScrollPinned=false;
    if(isScrollToBottomAnimating)cancelScrollToBottomAnimation();
  }
}
for(const type of ['wheel','touchstart','pointerdown','keydown'])document.addEventListener(type,interruptStreamScroll,{capture:true,passive:true});
document.addEventListener('selectionchange',()=>{
  const selection=window.getSelection();
  if(selection&&!selection.isCollapsed)cancelStreamScroll();
});
const scrollToBottomBtn=$('scrollToBottomBtn');if(scrollToBottomBtn)scrollToBottomBtn.addEventListener('click',animateScrollToBottom);
document.addEventListener('click',e=>{const target=e.target instanceof Element?e.target:null;if(dom.topModelSearchResults&&target&&!target.closest('#topModelPicker'))hideTopModelSearchResults()});
document.addEventListener('keydown',e=>{if(e.key==='Tab'){const modal=activeDialogBackdrop();if(modal){trapFocusWithin(modal,e);return}const panel=activePanelElement();if(panel&&(activePanelOwner!=='sidebar'||window.innerWidth<=860)){trapFocusWithin(panel,e);return}}if(e.key==='Escape'){resetDragOverlay();closeChatMenu();hideTopModelSearchResults();if(dismissTopLayer()){e.preventDefault();return}if(composerToolsMenu?.open){e.preventDefault();composerToolsMenu.open=false;syncComposerToolsAria();composerToolsSummary?.focus({preventScroll:true});return}if(activePanelOwner){closeActivePanel();return}if(state.editMode.active)cancelEdit();return}if(state.command.open){if(e.key==='ArrowDown'){e.preventDefault();state.command.index=Math.min(state.command.items.length-1,state.command.index+1);renderCommandMenu()}else if(e.key==='ArrowUp'){e.preventDefault();state.command.index=Math.max(0,state.command.index-1);renderCommandMenu()}else if(e.key==='Enter'){e.preventDefault();runCommand()}return}if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='k'){e.preventDefault();openCommandMenu()}else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();showContextInspector()}});
dom.emptyState.addEventListener('click',e=>{const b=e.target.closest('[data-prompt]');if(b){dom.messageInput.value=b.dataset.prompt;autoResizeComposer();updateSendAvailability();dom.messageInput.focus();updatePayloadIndicator()}});
applyStreamingUiState();
}
