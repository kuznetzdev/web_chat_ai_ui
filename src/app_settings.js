'use strict';
// app_settings.js - SETTINGS

// =============================================================================
// SETTINGS
// =============================================================================
const MAX_COMPARE_MODELS=5;
const THINKING_BUDGET_MIN=1024;
const THINKING_BUDGET_MAX=100000;
const SETTINGS_NUMERIC_FIELDS=[
  {id:'temperature',label:'Температура',min:0,max:2,integer:false,scope:'chat'},
  {id:'maxTokens',label:'Max tokens',min:1,max:262144,integer:true,scope:'chat'},
  {id:'contextWindowTokensInput',label:'Окно контекста модели',min:4096,max:2000000,integer:true,scope:'chat'},
  {id:'semanticTopKInput',label:'Количество фрагментов',min:1,max:12,integer:true,scope:'semantic'},
  {id:'semanticMaxIndexBatchInput',label:'Размер пакета индекса',min:1,max:128,integer:true,scope:'semantic'},
  {id:'semanticMaxProjectFilesInput',label:'Число файлов проекта',min:1,max:400,integer:true,scope:'semantic'},
  {id:'semanticMaxBackgroundProjectFilesInput',label:'Число фоновых файлов',min:1,max:5000,integer:true,scope:'semantic'},
  {id:'semanticMaxCacheRecordsInput',label:'Размер кеша',min:1,max:50000,integer:true,scope:'semantic'},
  {id:'webSearchResultCount',label:'Число результатов поиска',min:1,max:8,integer:true,scope:'web'},
  {id:'thinkingBudget',label:'Бюджет размышлений',min:THINKING_BUDGET_MIN,max:THINKING_BUDGET_MAX,integer:true,scope:'thinking'}
];
function activeNumericSettingsIssues(){
  const chat=getOperationMode()==='chat';
  const active={
    chat,
    semantic:chat&&dom.semanticSearchEnabled?.checked!==false,
    web:chat&&Boolean(dom.webSearchToggle?.checked)&&!dom.filesOnlyToggle?.checked,
    thinking:chat&&Boolean(dom.thinkingToggle?.checked)
  };
  const issues=[];
  for(const field of SETTINGS_NUMERIC_FIELDS){
    if(!active[field.scope])continue;
    const control=dom[field.id];
    if(!control)continue;
    const raw=String(control.value??'').trim();
    if(!raw&&!control.validity?.badInput)continue;
    const value=Number(raw);
    if(control.validity?.badInput||!Number.isFinite(value)||value<field.min||value>field.max||(field.integer&&!Number.isInteger(value))){
      issues.push({id:field.id,message:`${field.label}: укажите ${field.integer?'целое ':''}число от ${field.min} до ${field.max}.`});
    }
  }
  return issues;
}
function renderNumericSettingsErrors({focusFirst=false}={}){
  const issues=activeNumericSettingsIssues();
  if(typeof document==='undefined')return issues;
  for(const field of SETTINGS_NUMERIC_FIELDS){
    const control=dom[field.id];
    if(!control)continue;
    const id='settings-error-'+field.id;
    const issue=issues.find(item=>item.id===field.id);
    const message=document.getElementById(id);
    const existing=String(control.getAttribute('aria-describedby')||'').split(/\s+/).filter(token=>token&&token!==id);
    if(issue){
      control.setAttribute('aria-invalid','true');
      if(!message){
        const node=document.createElement('div');
        node.id=id;
        node.className='field-desc settings-field-error';
        node.setAttribute('aria-live','polite');
        (control.closest('.field')||control.parentElement)?.appendChild(node);
      }
      const displayed=document.getElementById(id);
      if(displayed)displayed.textContent=issue.message;
      control.setAttribute('aria-describedby',[...existing,id].join(' '));
    }else{
      control.removeAttribute('aria-invalid');
      if(message)message.remove();
      if(existing.length)control.setAttribute('aria-describedby',existing.join(' '));
      else control.removeAttribute('aria-describedby');
    }
  }
  if(focusFirst&&issues.length){
    if(!dom.settingsPanel?.classList?.contains('open')&&typeof openSettings==='function')openSettings(dom.sendBtn);
    if(typeof setSettingsViewMode==='function')setSettingsViewMode('advanced',{persist:false});
    const control=dom[issues[0].id];
    for(let detail=control?.closest('details');detail;detail=detail.parentElement?.closest('details'))detail.open=true;
    control?.focus?.({preventScroll:true});
    control?.scrollIntoView?.({block:'center'});
  }
  return issues;
}
function readSettingsFormSnapshot(){const raw=String(dom.maxTokens.value||'').trim();const mt=raw===''?null:parseInt(raw,10);const semanticModel=String(dom.semanticEmbeddingModelInput?.value||state.semanticEmbeddingModelId||DEFAULT_SETTINGS.semanticEmbeddingModelId||'').trim();const semanticTopK=parseInt(dom.semanticTopKInput?.value||'',10);const semanticMaxIndexBatch=parseInt(dom.semanticMaxIndexBatchInput?.value||'',10);const semanticMaxProjectFiles=parseInt(dom.semanticMaxProjectFilesInput?.value||'',10);const semanticMaxBackgroundProjectFiles=parseInt(dom.semanticMaxBackgroundProjectFilesInput?.value||'',10);const semanticMaxCacheRecords=parseInt(dom.semanticMaxCacheRecordsInput?.value||'',10);const webSearchResultCount=parseInt(dom.webSearchResultCount?.value||'',10);const numericErrors=activeNumericSettingsIssues().map(issue=>issue.message);const s={numericErrors,imageSize:dom.imageSizeSelect?.value||'1024x1024',imageCount:Number(dom.imageCountInput?.value||1),baseUrl:normalizeBaseUrl(dom.baseUrl.value),apiKey:dom.apiKey.value.trim(),authMode:dom.authModeSelect?.value==='none'?'none':'bearer',modelId:dom.modelInput.value.trim(),semanticSearchEnabled:dom.semanticSearchEnabled?.checked!==false,semanticEmbeddingModelId:semanticModel,semanticTopK:Number.isFinite(semanticTopK)?semanticTopK:undefined,semanticMaxIndexBatch:Number.isFinite(semanticMaxIndexBatch)?semanticMaxIndexBatch:undefined,semanticMaxProjectFiles:Number.isFinite(semanticMaxProjectFiles)?semanticMaxProjectFiles:undefined,semanticMaxBackgroundProjectFiles:Number.isFinite(semanticMaxBackgroundProjectFiles)?semanticMaxBackgroundProjectFiles:undefined,semanticMaxCacheRecords:Number.isFinite(semanticMaxCacheRecords)?semanticMaxCacheRecords:undefined,operationMode:getOperationMode(),temperature:clamp(parseFloat(dom.temperature.value),0,2),maxTokens:raw===''?null:Number(raw),maxTokensRaw:raw,contextWindowTokens:String(dom.contextWindowTokensInput?.value||'').trim()===''?null:Number(dom.contextWindowTokensInput.value),systemPrompt:dom.systemPrompt.value.trim(),systemPromptEnabled:dom.systemPromptToggle?dom.systemPromptToggle.checked:true,stream:dom.streamToggle.checked,jsonMode:dom.jsonToggle.checked,structuredMode:dom.structuredToggle.checked,jsonSchema:dom.jsonSchemaEditor.value.trim(),compareMode:dom.compareToggle.checked,compareModels:dom.compareModels.value.trim(),filesOnly:dom.filesOnlyToggle.checked,citeFiles:dom.citeFilesToggle.checked,sourceContextMode:normalizeSourceContextMode(dom.sourceContextModeSelect?.value),webSearch:Boolean(dom.webSearchToggle?.checked),webSearchResultCount:Number.isFinite(webSearchResultCount)?Math.max(1,Math.min(8,webSearchResultCount)):DEFAULT_SETTINGS.webSearchResultCount,autoCompact:dom.autoCompactToggle.checked,thinkingMode:Boolean(dom.thinkingToggle?.checked),thinkingBudget:Math.min(THINKING_BUDGET_MAX,Math.max(THINKING_BUDGET_MIN,parseInt(dom.thinkingBudget?.value||'8000',10)||8000)),modelCapabilitiesOverride:(typeof modelCapabilitiesOverrideFromImageInput==='function'?modelCapabilitiesOverrideFromImageInput(dom.imageInputOverrideSelect?.value):undefined)};return Object.freeze(s)}
function readSettingsSnapshot({forModelCatalog=false}={}){
  const form=readSettingsFormSnapshot();
  const editorMode=typeof connectionProfileEditorMode!=='undefined'?connectionProfileEditorMode:'';
  if(!forModelCatalog&&(editorMode==='create'||editorMode==='edit')){
    let baseUrl='',connectionError='';
    try{baseUrl=normalizeConnectionBaseUrl(dom.baseUrl.value)}catch(error){connectionError=String(error?.message||error)}
    const authMode=dom.authModeSelect?.value==='none'?'none':'bearer';
    return Object.freeze({...form,baseUrl,authMode,apiKey:authMode==='none'?'':dom.apiKey.value.trim(),profileId:editorMode==='create'?'draft':String(state.currentProfileId||'default'),connectionError});
  }
  if(typeof resolveRequestConnection!=='function')return form;
  // Listing models uses the saved profile and does not send chat history.
  const chat=!forModelCatalog&&typeof getCurrentChat==='function'?getCurrentChat():null;
  const connection=resolveRequestConnection({chatId:chat?.id,operation:form.operationMode,strict:false});
  return Object.freeze({...form,...connection});
}
function applySettings(settings,{keepApiKey=true}={}){const s={...DEFAULT_SETTINGS,...(settings||{})};if(dom.semanticSearchEnabled)dom.semanticSearchEnabled.checked=s.semanticSearchEnabled!==false;if(s.semanticSearchEnabled!==false&&state.semanticSearchStatus?.status==='disabled')state.semanticSearchStatus=typeof emptySemanticSearchStatus==='function'?emptySemanticSearchStatus({status:'idle',message:'Умный поиск включён.'}):{status:'idle',message:'Умный поиск включён.'};state.semanticEmbeddingModelId=String(s.semanticEmbeddingModelId||DEFAULT_SETTINGS.semanticEmbeddingModelId||'').trim();if(dom.semanticEmbeddingModelInput)dom.semanticEmbeddingModelInput.value=state.semanticEmbeddingModelId;if(dom.semanticTopKInput)dom.semanticTopKInput.value=String(s.semanticTopK||6);if(dom.semanticMaxIndexBatchInput)dom.semanticMaxIndexBatchInput.value=String(s.semanticMaxIndexBatch||48);if(dom.semanticMaxProjectFilesInput)dom.semanticMaxProjectFilesInput.value=String(s.semanticMaxProjectFiles||80);if(dom.semanticMaxBackgroundProjectFilesInput)dom.semanticMaxBackgroundProjectFilesInput.value=String(s.semanticMaxBackgroundProjectFiles||400);if(dom.semanticMaxCacheRecordsInput)dom.semanticMaxCacheRecordsInput.value=String(s.semanticMaxCacheRecords||3000);dom.baseUrl.value=s.baseUrl||'';if(!keepApiKey)dom.apiKey.value='';if(dom.authModeSelect){dom.authModeSelect.value=s.authMode==='none'?'none':'bearer';if(dom.apiKey?.closest('.field'))dom.apiKey.closest('.field').hidden=dom.authModeSelect.value==='none';if(dom.authModeSelect.value==='none'&&!keepApiKey&&dom.apiKey)dom.apiKey.value='';}dom.modelInput.value=s.modelId||'';if(dom.topModelSelect)syncTopModelSelect(s.modelId||'');dom.temperature.value=String(clamp(s.temperature,0,2));if(dom.temperatureValue)dom.temperatureValue.textContent=formatTemperatureValue(dom.temperature.value);dom.maxTokens.value=(s.maxTokens===null||s.maxTokens===undefined||s.maxTokens==='')?'':String(s.maxTokens);if(dom.contextWindowTokensInput)dom.contextWindowTokensInput.value=s.contextWindowTokens?String(s.contextWindowTokens):'';dom.systemPrompt.value=s.systemPrompt||'';if(dom.systemPromptToggle)dom.systemPromptToggle.checked=s.systemPromptEnabled!==false;dom.streamToggle.checked=Boolean(s.stream);dom.jsonToggle.checked=Boolean(s.jsonMode);dom.structuredToggle.checked=Boolean(s.structuredMode);dom.jsonSchemaEditor.value=s.jsonSchema||DEFAULT_SCHEMA;dom.compareToggle.checked=Boolean(s.compareMode);dom.compareModels.value=s.compareModels||'';dom.filesOnlyToggle.checked=Boolean(s.filesOnly);dom.citeFilesToggle.checked=s.citeFiles!==false;if(dom.sourceContextModeSelect)dom.sourceContextModeSelect.value=normalizeSourceContextMode(s.sourceContextMode);if(dom.webSearchToggle)dom.webSearchToggle.checked=Boolean(s.webSearch);if(dom.webSearchResultCount)dom.webSearchResultCount.value=String(Math.max(1,Math.min(8,Number(s.webSearchResultCount)||DEFAULT_SETTINGS.webSearchResultCount)));dom.autoCompactToggle.checked=s.autoCompact!==false;if(s.operationMode)setOperationMode(s.operationMode,{silent:true});if(dom.thinkingToggle){dom.thinkingToggle.checked=Boolean(s.thinkingMode);if(dom.thinkingBudget){dom.thinkingBudget.min=String(THINKING_BUDGET_MIN);dom.thinkingBudget.max=String(THINKING_BUDGET_MAX);dom.thinkingBudget.value=String(s.thinkingBudget||8000);}const bf=document.getElementById('thinkingBudgetField');if(bf)bf.classList.toggle('hidden',!s.thinkingMode)}if(dom.imageInputOverrideSelect){const core=window.LocalChatAI?.core;const overrideValue=core?.readImageInputOverrideFromSettings?core.readImageInputOverrideFromSettings(s):(s.modelCapabilitiesOverride&&Object.prototype.hasOwnProperty.call(s.modelCapabilitiesOverride,'imageInput')?s.modelCapabilitiesOverride.imageInput:null);dom.imageInputOverrideSelect.value=core?.imageInputOverrideSelectValue?core.imageInputOverrideSelectValue(overrideValue):(overrideValue===true?'true':overrideValue===false?'false':'auto')}syncModelSelectToInput();syncTemperatureUi();renderCompareSelection();updateTopMeta();updateSendAvailability();updateSystemPromptGlobalIndicator();updatePayloadIndicator();updateCapabilityUi();if(typeof renderSemanticSearchStatus==='function')renderSemanticSearchStatus();if(typeof renderProfileKeyStorageStatus==='function')renderProfileKeyStorageStatus()}
function saveSettingsToCurrentChat({schedule=true}={}){if(state.storage?.loading)return;if(typeof isConnectionProfileViewMode==='function'&&!isConnectionProfileViewMode())return;const c=getCurrentChat();if(!c)return;const form=readSettingsFormSnapshot();if(form.numericErrors.length)return false;const connection=typeof resolveRequestConnection==='function'?resolveRequestConnection({chatId:c.id,operation:form.operationMode,modelId:form.modelId,strict:false}):form;const next=sanitizeSettingsForStorage({...form,...connection});if(JSON.stringify(c.settings)!==JSON.stringify(next))c.connectionRevision=(Number(c.connectionRevision)||0)+1;c.settings=next;c.updatedAt=nowIso();updateSystemPromptGlobalIndicator();if(schedule)schedulePersist()}

// === ФИЧА 2: ГЛОБАЛЬНЫЙ СИСТЕМНЫЙ ПРОМПТ ===
async function saveGlobalSystemPrompt(text){
  if(state.storage?.enabled===false)throw new Error('Локальное хранилище недоступно.');
  const previous=state.globalSystemPrompt;
  const previousEnabled=state.globalSystemPromptEnabled;
  const next=String(text||'').trim()||DEFAULT_GLOBAL_SYSTEM_PROMPT;
  state.globalSystemPrompt=next;
  state.globalSystemPromptEnabled=true;
  try{
    await persistMeta();
  }catch(error){
    state.globalSystemPrompt=previous;
    state.globalSystemPromptEnabled=previousEnabled;
    throw error;
  }
  if(dom.globalSystemPrompt)dom.globalSystemPrompt.value=next;
  updateSystemPromptGlobalIndicator();
  return next;
}
function applyGlobalSystemPromptToCurrentChat(){const prompt=String(state.globalSystemPrompt||DEFAULT_GLOBAL_SYSTEM_PROMPT).trim();if(!prompt||!dom.systemPrompt)return'';dom.systemPrompt.value=prompt;if(dom.systemPromptToggle)dom.systemPromptToggle.checked=true;saveSettingsToCurrentChat();updateTopMeta();updatePayloadIndicator();return prompt}
function updateSystemPromptGlobalIndicator(){const indicator=dom.systemPromptDefaultStatus;if(!indicator||!dom.systemPrompt)return;const prompt=String(dom.systemPrompt.value||'').trim();const globalPrompt=String(state.globalSystemPrompt||DEFAULT_GLOBAL_SYSTEM_PROMPT).trim();const matches=Boolean(globalPrompt&&prompt===globalPrompt);indicator.textContent=matches?'✓ Глобальный':'• Переопределён';indicator.classList?.toggle('is-global',matches);indicator.classList?.toggle('is-overridden',!matches)}
function boundedInt(value,fallback,bounds){const n=parseInt(value,10);const base=Number.isFinite(n)?n:fallback;return Math.floor(clamp(base,bounds.min,bounds.max))}
function normalizeCompactionSettings(raw={}){const base={...DEFAULT_COMPACTION_SETTINGS,...(raw||{})};const b=COMPACTION_SETTINGS_BOUNDS;return{...base,triggerChars:boundedInt(base.triggerChars,DEFAULT_COMPACTION_SETTINGS.triggerChars,b.triggerChars),recentMessages:boundedInt(base.recentMessages,DEFAULT_COMPACTION_SETTINGS.recentMessages,b.recentMessages),maxSummaryChars:boundedInt(base.maxSummaryChars,DEFAULT_COMPACTION_SETTINGS.maxSummaryChars,b.maxSummaryChars),retryAttempts:boundedInt(base.retryAttempts,DEFAULT_COMPACTION_SETTINGS.retryAttempts,b.retryAttempts)}}
function currentCompactionSettings(){state.compactionSettings=normalizeCompactionSettings(state.compactionSettings);return state.compactionSettings}
function applyCompactionSettingsToControls(settings=state.compactionSettings){const cfg=normalizeCompactionSettings(settings);state.compactionSettings=cfg;const map={compactionTriggerChars:cfg.triggerChars,compactionRecentMessages:cfg.recentMessages,compactionMaxSummaryChars:cfg.maxSummaryChars,compactionRetryAttempts:cfg.retryAttempts};Object.entries(map).forEach(([id,value])=>{if(dom[id]&&!dom[id].matches(':focus'))dom[id].value=String(value)})}
function readCompactionSettingsControls(){return normalizeCompactionSettings({...(state.compactionSettings||{}),triggerChars:dom.compactionTriggerChars?.value,recentMessages:dom.compactionRecentMessages?.value,maxSummaryChars:dom.compactionMaxSummaryChars?.value,retryAttempts:dom.compactionRetryAttempts?.value})}
function saveCompactionSettingsFromControls(){state.compactionSettings=readCompactionSettingsControls();applyCompactionSettingsToControls(state.compactionSettings);updatePayloadIndicator();persistMeta().catch(console.warn)}
function providerAdapter(){return window.LocalChatAI?.providerAdapter}
function getOperationMode(){const checked=document.querySelector('input[name="operationMode"]:checked');const mode=checked?.value||state.operationMode||'chat';return['chat','image','embeddings'].includes(mode)?mode:'chat'}
function setOperationMode(mode,{silent=false}={}){const next=['chat','image','embeddings'].includes(mode)?mode:'chat';state.operationMode=next;const radio=document.querySelector(`input[name="operationMode"][value="${next}"]`);if(radio)radio.checked=true;if(dom.imageOptions)dom.imageOptions.hidden=next!=='image';if(dom.embeddingsFilesToggleRow)dom.embeddingsFilesToggleRow.hidden=next!=='embeddings';if(dom.messageInput){const meta={chat:{placeholder:'Сообщение…',label:'Введите сообщение'},image:{placeholder:'Опишите изображение…',label:'Запрос для генерации изображения'},embeddings:{placeholder:'Текст для embeddings…',label:'Текст для embeddings'}}[next];dom.messageInput.placeholder=meta.placeholder;dom.messageInput.setAttribute('aria-label',meta.label)}if(!silent)saveSettingsToCurrentChat();updateCapabilityUi();updateSendAvailability();updatePayloadIndicator()}
function capabilityCacheKey(settingsOrModel){const s=typeof settingsOrModel==='string'?{modelId:settingsOrModel,baseUrl:dom?.baseUrl?.value||''}:settingsOrModel||{};const adapter=providerAdapter();const base=normalizeBaseUrl(s.baseUrl||'');const provider=adapter?.providerKindFromBaseUrl?adapter.providerKindFromBaseUrl(base):'unknown';return`${provider}|${base}|${String(s.modelId||'')}`}
function getUnsupportedOperations(settingsOrModel){const key=capabilityCacheKey(settingsOrModel);const m=state.capabilityUnsupportedModels||{};return Array.isArray(m[key])?m[key]:[]}
function markUnsupportedCapability(settingsOrModel,operation){if(!settingsOrModel||!operation)return;if(!state.capabilityUnsupportedModels)state.capabilityUnsupportedModels={};const key=capabilityCacheKey(settingsOrModel);const cur=new Set(getUnsupportedOperations(settingsOrModel));cur.add(operation);state.capabilityUnsupportedModels[key]=[...cur]}
function getModelCapabilities(settings=readSettingsSnapshot()){const adapter=providerAdapter();const details=(settings.modelObjectFromModels)||(state.modelDetails&&settings.modelId?state.modelDetails[settings.modelId]:null);return adapter?.inferModelCapabilities?adapter.inferModelCapabilities({baseUrl:settings.baseUrl,modelId:settings.modelId,modelObjectFromModels:details,userOverride:settings.modelCapabilitiesOverride}):{provider:'unknown',modelId:settings.modelId||'',chat:true,image:false,imageInput:null,imageOutput:false,embeddings:false,confidence:'low'}}
function getOperationSupport(mode=getOperationMode(),settings=readSettingsSnapshot()){const adapter=providerAdapter();const caps=getModelCapabilities(settings);return adapter?.operationSupport?adapter.operationSupport(mode,caps,getUnsupportedOperations(settings)):{operation:mode,supported:mode==='chat',confidence:'low',reason:mode==='chat'?'assumed_compatible':'unknown'}}
function operationUnsupportedText(mode,support){if(support?.reason==='marked_unsupported')return'Провайдер уже вернул ошибку: этот режим для выбранной модели не поддержан.';if(mode==='image')return'Выбранная модель не выглядит моделью генерации изображений. Используйте gpt-image-* или dall-e-*.';if(mode==='embeddings')return'Выбранная модель не выглядит embedding-моделью. Используйте text-embedding-* или модель с embedding/embed в названии.';return'Выбранная модель не подходит для chat/completions. Переключите режим или модель.'}
function updateCapabilityUi(){updateThinkingUi();if(!dom.modelCapabilityBadge&&!dom.capabilityGrid)return;const s=readSettingsSnapshot();const caps=getModelCapabilities(s);const support=getOperationSupport(s.operationMode,s);const desc=providerAdapter()?.describeCapabilities?providerAdapter().describeCapabilities(caps):(caps.chat?'chat':'unknown');if(dom.modelCapabilityBadge){dom.modelCapabilityBadge.textContent=desc;dom.modelCapabilityBadge.className='model-capability-badge '+(support.supported?'ok':'warn')}if(dom.capabilityHelp){const vision=caps.imageInput===true?'vision on':caps.imageInput===false?'vision off':'vision ?';const override=s.modelCapabilitiesOverride&&Object.prototype.hasOwnProperty.call(s.modelCapabilitiesOverride,'imageInput')?' · override':'';dom.capabilityHelp.textContent=`${caps.provider} · ${caps.confidence} · ${vision}${override}`}if(dom.capabilityGrid){const labels={chat:'Чат',image:'Изображение',embeddings:'Векторы'};const modes=['chat','image','embeddings'];const visionClass=caps.imageInput===true?'ok':caps.imageInput===false?'warn':'';const visionLabel=caps.imageInput===true?'ON':caps.imageInput===false?'OFF':'?';dom.capabilityGrid.innerHTML=modes.map(mode=>{const st=getOperationSupport(mode,s);return`<div class="capability-item ${st.supported?'ok':'warn'}"><span>${labels[mode]||mode}</span><strong>${st.supported?'OK':'—'}</strong></div>`}).join('')+`<div class="capability-item ${visionClass}"><span>Vision</span><strong>${visionLabel}</strong></div>`}if(dom.unsupportedNotice){dom.unsupportedNotice.textContent=support.supported?'':operationUnsupportedText(s.operationMode,support);dom.unsupportedNotice.classList.toggle('hidden',support.supported)}}
function validationDraftChat(chat,text,files){const draft=chat?clone(chat):{messages:[]};if(!Array.isArray(draft.messages))draft.messages=[];const content=String(text||'').trim();if(content||(files||[]).length)draft.messages.push({id:'__validation_draft__',role:'user',content:content||'Проанализируй прикреплённые файлы.',attachments:files||[],createdAt:typeof nowIso==='function'?nowIso():'',status:'complete'});return draft}
function estimateChatInputTokensForSend(s,text,files,chat){try{if(typeof buildPayload!=='function'||typeof approxTokens!=='function')return null;const payload=buildPayload(validationDraftChat(chat,text,files),{...s,maxTokens:null},false);return approxTokens(JSON.stringify(payload.messages||payload))}catch(e){console.warn('Context window validation skipped:',e);return null}}
function contextWindowErrorForSend(s,text,files,chat){if(!Number.isInteger(s.maxTokens)||s.maxTokens<1)return'';const inputTokens=estimateChatInputTokensForSend(s,text,files,chat);const windowTokens=typeof compactModelWindow==='function'?compactModelWindow(s):DEFAULT_CONTEXT_WINDOW_TOKENS;if(!Number.isFinite(inputTokens)||!Number.isFinite(windowTokens)||windowTokens<1)return'';const total=inputTokens+s.maxTokens;if(total<=windowTokens)return'';return`Запрос не помещается в окно контекста: вход ≈${inputTokens.toLocaleString()} ток. + max tokens ${s.maxTokens.toLocaleString()} > лимит модели ≈${windowTokens.toLocaleString()} ток.`}
function hasCurrentImageAttachments(files=[]){return(files||[]).some(raw=>{const f=resolveAttachmentSnapshot(raw);return f.mediaKind==='image'||f.image})}
function hasImageAttachments(chat,files=[]){return collectFileSources(chat,{pendingFiles:files}).some(f=>f.mediaKind==='image'||f.image)}
function validateForSend(s,text,files,chat){const errors=[];for(const message of s.numericErrors||[])errors.push(message);const mode=s.operationMode||getOperationMode();const support=getOperationSupport(mode,s);const caps=getModelCapabilities(s);const currentImageAttached=hasCurrentImageAttachments(files);if(s.connectionError)errors.push(s.connectionError);else{if(!s.baseUrl)errors.push('Заполните Base URL.');if(s.authMode!=='none'&&!s.apiKey)errors.push('Введите ключ в настройках подключения или выберите режим без авторизации.')}if(!s.modelId)errors.push('Выберите или введите Model ID.');if(!support.supported)errors.push(operationUnsupportedText(mode,support));if(currentImageAttached&&mode==='image')errors.push('Вложения-изображения нельзя отправить в режим генерации изображений. Переключите режим на чат с vision-моделью.');if(currentImageAttached&&mode==='embeddings')errors.push('Вложения-изображения нельзя отправить в embeddings. Используйте текстовые файлы или чат с vision-моделью.');if(mode==='chat'&&currentImageAttached&&caps.imageInput===false)errors.push('Выбранная chat-модель не поддерживает входные изображения. Выберите vision-модель или уберите изображения.');if(mode==='image'&&!String(text||'').trim())errors.push('Для генерации изображения нужен текстовый запрос.');else if(mode==='embeddings'){const hasFileInput=Boolean(dom.embeddingsIncludeFilesToggle?.checked&&collectFileSources(chat,{pendingFiles:files}).some(f=>String(f.text||'').trim()));if(!String(text||'').trim()&&!hasFileInput)errors.push('Для embeddings нужен текст или включённый текст файлов.')}else if(!String(text||'').trim()&&(!files||!files.length))errors.push('Введите сообщение или добавьте файл.');if(mode==='chat'&&s.maxTokensRaw&&(!Number.isInteger(Number(s.maxTokensRaw))||Number(s.maxTokensRaw)<1||Number(s.maxTokensRaw)>262144))errors.push('Max tokens должен быть положительным числом или пустым.');if(mode==='chat'&&s.structuredMode){try{buildJsonSchemaResponseFormat(s)}catch(e){errors.push(e.message)}}if(mode==='chat'&&s.compareMode){const compareCount=parseCompareModels(s).length;if(compareCount<2)errors.push('Для сравнения укажите минимум две модели.');else if(compareCount>MAX_COMPARE_MODELS)errors.push(`Для сравнения можно выбрать не больше ${MAX_COMPARE_MODELS} моделей за один запуск. Сейчас выбрано: ${compareCount}.`)}if(mode==='chat'){const windowError=contextWindowErrorForSend(s,text,files,chat);if(windowError)errors.push(windowError)}const activeAgent=getActiveAgent(chat);const agentFilesReady=Boolean(activeAgent?.retrieval?.enabled&&Array.isArray(activeAgent.files)&&activeAgent.files.length);if(mode==='chat'&&s.filesOnly&&!collectFileSources(chat,{pendingFiles:files}).length&&!repoContextReady(chat)&&!agentFilesReady)errors.push('Режим «только по файлам» требует файл в чате, текущем сообщении, кодовой папке или активном агенте.');return errors}

function thinkingUiState(reason,checked){
  if(reason==='model_marked_unsupported')return{state:'unavailable',label:'недоступны',title:'Модель уже вернула ошибку: размышления для неё не поддерживаются. В запрос они не попадут.'};
  if(reason==='unsafe_or_unknown_provider')return{state:'unknown',label:'не определено',title:`Предпочтение ${checked?'включено':'выключено'}, но для этого подключения ещё не определён способ отправки размышлений — поле в запрос не попадёт.`};
  return{state:checked?'on':'off',label:checked?'включены':'выключены',title:'Предпочтение размышлений для текущего чата.'};
}
function updateThinkingUi(){
  const toggle=dom.thinkingToggle,status=dom.thinkingStatus;if(!toggle||!status)return;
  const settings=readSettingsSnapshot();const policy=window.LocalChatAI?.core?.thinkingPayloadPolicy({...settings,thinkingMode:true,thinkingUnsupported:Boolean(state.thinkingUnsupportedModels?.has(settings.modelId))});
  const effective=Boolean(policy?.enabled)&&toggle.checked;
  const thinking=thinkingUiState(policy?.reason,effective);
  status.textContent=thinking.label;status.dataset.state=thinking.state;status.dataset.effective=String(effective);
  toggle.title=thinking.title;
  status.title=toggle.title;
}
