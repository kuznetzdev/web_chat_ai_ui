'use strict';
// app_semantic_sources.js - PERSISTENT SEMANTIC SOURCE PREPARATION

const SEMANTIC_SOURCE_DEFAULTS=Object.freeze({
  topK:6,
  threshold:.30,
  perFileLimit:2,
  chunkSize:900,
  chunkOverlap:120,
  maxQueryChars:4000,
  maxIndexBatch:48,
  maxProjectFiles:80,
  maxBackgroundProjectFiles:400,
  maxCacheRecords:3000,
  indexRetryAttempts:2,
  contextExpansionChunks:1,
});

function semanticEmbeddingModelId(settings={}){
  const explicit=String(settings.semanticEmbeddingModelId||settings.embeddingModelId||settings.embeddingsModelId||settings.embeddingModel||'').trim();
  if(explicit)return explicit;
  const adapter=providerAdapter?.();
  const caps=adapter?.inferModelCapabilities?adapter.inferModelCapabilities({baseUrl:settings.baseUrl,modelId:settings.modelId}):null;
  return caps?.embeddings?String(settings.modelId||'').trim():'';
}
function semanticQueryForPayload(chat,settings){
  const q=typeof payloadQuery==='function'?payloadQuery(chat,settings):String((chat?.messages||[]).filter(m=>m.role==='user').at(-1)?.content||'');
  return String(q||'').replace(/\s+/g,' ').trim().slice(0,SEMANTIC_SOURCE_DEFAULTS.maxQueryChars);
}
function semanticSourceBudget(settings,{filesOnly=false}={}){
  const split=typeof splitSourceTokenBudget==='function'?splitSourceTokenBudget(settings,{filesOnly}):{attached:900,agent:320,project:540};
  return Math.max(1,Math.floor((split.attached||0)+(split.agent||0)+(split.project||0)));
}
function semanticRecordsAvailable(){
  return typeof idbAllSemanticChunks==='function'&&typeof idbPutSemanticChunk==='function'&&typeof idbDeleteSemanticChunk==='function';
}
function semanticSourceOptions(settings){
  return{
    ...SEMANTIC_SOURCE_DEFAULTS,
    topK:Math.max(1,Math.min(12,parseInt(settings?.semanticTopK||SEMANTIC_SOURCE_DEFAULTS.topK,10)||SEMANTIC_SOURCE_DEFAULTS.topK)),
    threshold:Number.isFinite(Number(settings?.semanticThreshold))?Math.max(-1,Math.min(1,Number(settings.semanticThreshold))):SEMANTIC_SOURCE_DEFAULTS.threshold,
    chunkSize:Math.max(200,Math.min(2400,parseInt(settings?.semanticChunkSize||SEMANTIC_SOURCE_DEFAULTS.chunkSize,10)||SEMANTIC_SOURCE_DEFAULTS.chunkSize)),
    chunkOverlap:Math.max(0,Math.min(400,parseInt(settings?.semanticChunkOverlap||SEMANTIC_SOURCE_DEFAULTS.chunkOverlap,10)||SEMANTIC_SOURCE_DEFAULTS.chunkOverlap)),
    maxIndexBatch:Math.max(1,Math.min(128,parseInt(settings?.semanticMaxIndexBatch||SEMANTIC_SOURCE_DEFAULTS.maxIndexBatch,10)||SEMANTIC_SOURCE_DEFAULTS.maxIndexBatch)),
    maxProjectFiles:Math.max(1,Math.min(400,parseInt(settings?.semanticMaxProjectFiles||SEMANTIC_SOURCE_DEFAULTS.maxProjectFiles,10)||SEMANTIC_SOURCE_DEFAULTS.maxProjectFiles)),
    maxBackgroundProjectFiles:Math.max(1,Math.min(5000,parseInt(settings?.semanticMaxBackgroundProjectFiles||SEMANTIC_SOURCE_DEFAULTS.maxBackgroundProjectFiles,10)||SEMANTIC_SOURCE_DEFAULTS.maxBackgroundProjectFiles)),
    maxCacheRecords:Math.max(1,Math.min(50000,parseInt(settings?.semanticMaxCacheRecords||SEMANTIC_SOURCE_DEFAULTS.maxCacheRecords,10)||SEMANTIC_SOURCE_DEFAULTS.maxCacheRecords)),
    indexRetryAttempts:Math.max(1,Math.min(5,parseInt(settings?.semanticIndexRetryAttempts||SEMANTIC_SOURCE_DEFAULTS.indexRetryAttempts,10)||SEMANTIC_SOURCE_DEFAULTS.indexRetryAttempts)),
    contextExpansionChunks:Math.max(0,Math.min(3,parseInt(settings?.semanticContextExpansionChunks||SEMANTIC_SOURCE_DEFAULTS.contextExpansionChunks,10)||SEMANTIC_SOURCE_DEFAULTS.contextExpansionChunks)),
  };
}
function emptySemanticSearchStatus(patch={}){
  return{
    status:'idle',
    message:'Семантический поиск еще не запускался.',
    model:'',
    updatedAt:'',
    groupCount:0,
    reusedCount:0,
    indexedCount:0,
    staleCount:0,
    skippedByBatchCount:0,
    selectedCount:0,
    supportingContextCount:0,
    estimatedSourceTokens:0,
    limits:{...SEMANTIC_SOURCE_DEFAULTS},
    groups:[],
    selectedSources:[],
    ...patch,
  };
}
function publishSemanticSearchStatus(status){
  const next=emptySemanticSearchStatus({...status,updatedAt:status?.updatedAt||nowIso()});
  if(typeof state!=='undefined')state.semanticSearchStatus=next;
  if(typeof renderSemanticSearchStatus==='function')renderSemanticSearchStatus(next);
  return next;
}
function semanticSearchStatusSnapshot(){
  return emptySemanticSearchStatus(typeof state!=='undefined'?state.semanticSearchStatus||{}:{});
}
function semanticSelectionReason(source,options){
  if(source?.supportingContext)return `supporting context for ${source.supportingSourceId||'selected chunk'}; adjacent chunk ${Number(source?.chunkIndex)||0}`;
  const score=(Number(source?.score)||0).toFixed(3);
  const threshold=(Number(options?.threshold)||0).toFixed(3);
  const tokens=Number(source?.tokenEstimate)||sourceTokenEstimate(source?.text||'');
  const start=Number(source?.start)||0;
  const end=Number(source?.end)||0;
  const model=String(source?.embeddingModel||options?.embeddingModel||'').trim();
  return `score ${score} >= threshold ${threshold}; tokens ${tokens}; range ${start}-${end}; model ${model}`;
}
function semanticSelectionDetails(source,options,index){
  const tokens=Number(source?.tokenEstimate)||sourceTokenEstimate(source?.text||'');
  if(source?.supportingContext)return{type:'supporting_context',rank:index+1,score:Number(source?.score)||0,threshold:Number(options?.threshold)||0,tokens,withinTokenBudget:true,model:String(source?.embeddingModel||options?.embeddingModel||'').trim(),supportingSourceId:String(source.supportingSourceId||'')};
  return{
    type:'vector_similarity',
    rank:index+1,
    score:Number(source?.score)||0,
    threshold:Number(options?.threshold)||0,
    tokens,
    withinTokenBudget:true,
    model:String(source?.embeddingModel||options?.embeddingModel||'').trim(),
  };
}
function semanticQueryNeedsSupportingContext(query){
  const q=String(query||'').toLowerCase();
  return /\b(detail|details|include|also|risk|risks|owner|owners|responsible|rollback|reason|why|compare|dependency|dependencies|impact|edge case|edge cases)\b/.test(q)||/(подроб|детал|также|ещ[её]|риск|ответствен|владел|rollback|откат|причин|почему|сравн|зависим|последств|нюанс)/i.test(q);
}
function semanticRecordTokens(record){
  return Math.max(1,Math.ceil(Number(record?.tokenEstimate)||sourceTokenEstimate(record?.text||'')));
}
function expandSemanticSupportingContext(selected,records,options,query,maxSourceTokens){
  const base=Array.isArray(selected)?selected:[];
  if(!base.length||!semanticQueryNeedsSupportingContext(query)||!Number(options?.contextExpansionChunks))return base;
  const radius=Math.max(0,Math.min(3,Number(options.contextExpansionChunks)||0));
  const selectedIds=new Set(base.map(record=>String(record?.id||'')).filter(Boolean));
  const bySource=new Map();
  for(const record of Array.isArray(records)?records:[]){
    const key=String(record?.sourceKey||record?.fileId||'');
    if(!key)continue;
    if(!bySource.has(key))bySource.set(key,[]);
    bySource.get(key).push(record);
  }
  for(const group of bySource.values())group.sort((a,b)=>(Number(a?.chunkIndex)||0)-(Number(b?.chunkIndex)||0)||(Number(a?.start)||0)-(Number(b?.start)||0)||String(a?.id||'').localeCompare(String(b?.id||'')));
  const expanded=[...base];
  let usedTokens=expanded.reduce((sum,record)=>sum+semanticRecordTokens(record),0);
  const budget=Math.max(1,Math.floor(Number(maxSourceTokens)||semanticSourceBudget(options)));
  for(const record of base){
    const group=bySource.get(String(record?.sourceKey||record?.fileId||''))||[];
    if(!group.length)continue;
    const chunkIndex=Number(record?.chunkIndex)||0;
    for(let distance=1;distance<=radius;distance+=1){
      for(const targetIndex of[chunkIndex-distance,chunkIndex+distance]){
        const candidate=group.find(item=>(Number(item?.chunkIndex)||0)===targetIndex);
        if(!candidate||selectedIds.has(String(candidate.id||'')))continue;
        const tokens=semanticRecordTokens(candidate);
        if(usedTokens+tokens>budget)continue;
        selectedIds.add(String(candidate.id||''));
        usedTokens+=tokens;
        expanded.push({...candidate,score:Number(record.score)||0,supportingContext:true,supportingSourceId:String(record.id||record.sourceId||'')});
      }
    }
  }
  return expanded;
}
function projectSemanticFiles(chat,settings){
  const idx=typeof getChatProjectIndex==='function'?getChatProjectIndex(chat):chat?.projectIndex;
  if(idx?.enabled!==true||idx?.status!=='ready'||!Array.isArray(idx.files))return[];
  const options=semanticSourceOptions(settings);
  const semanticNamespace=projectSemanticNamespace(chat);
  return idx.files.slice(0,options.maxProjectFiles).map((file,index)=>{
    const text=String(file?.textPreview||file?.text||'').trim();
    if(!text)return null;
    const id=String(file.fileId||file.path||`project-file-${index+1}`);
    return{
      id,
      fileId:id,
      sourceId:String(file.sourceId||`P${index+1}`),
      name:String(file.path||id),
      fileName:String(file.path||id),
      path:String(file.path||id),
      type:String(file.language||file.ext||'text/plain'),
      size:Number(file.size)||text.length,
      text,
      fingerprint:String(file.fingerprint||file.hash||`${idx.indexFingerprint||idx.updatedAt||''}:${id}:${text.length}`),
      semanticNamespace,
      lineCount:Number(file.lineCount)||0,
    };
  }).filter(Boolean);
}
function semanticProjectFilesForIndex(chat,settings){
  const idx=typeof getChatProjectIndex==='function'?getChatProjectIndex(chat):chat?.projectIndex;
  if(idx?.enabled!==true||idx?.status!=='ready'||!Array.isArray(idx.files))return[];
  const options=semanticSourceOptions(settings);
  const semanticNamespace=projectSemanticNamespace(chat);
  return idx.files.slice(0,options.maxBackgroundProjectFiles).map((file,index)=>{
    const text=String(file?.textPreview||file?.text||'').trim();
    if(!text)return null;
    const id=String(file.fileId||file.path||`project-file-${index+1}`);
    return{id,fileId:id,sourceId:String(file.sourceId||`P${index+1}`),name:String(file.path||id),fileName:String(file.path||id),path:String(file.path||id),type:String(file.language||file.ext||'text/plain'),size:Number(file.size)||text.length,text,fingerprint:String(file.fingerprint||file.hash||`${idx.indexFingerprint||idx.updatedAt||''}:${id}:${text.length}`),semanticNamespace,lineCount:Number(file.lineCount)||0};
  }).filter(Boolean);
}
function projectSemanticNamespace(chat){
  const idx=typeof getChatProjectIndex==='function'?getChatProjectIndex(chat):chat?.projectIndex;
  if(!idx)return'';
  const root=String(idx.rootId||idx.rootPath||chat?.projectId||'project').trim();
  const fingerprint=String(idx.indexFingerprint||idx.indexedAt||idx.updatedAt||'').trim();
  return `${root}:${fingerprint}`;
}
function transientProjectReadSemanticFiles(settings){
  return (Array.isArray(settings?.transientProjectReadSources)?settings.transientProjectReadSources:[]).map((source,index)=>{
    const text=String(source?.text||'').trim();
    if(!text)return null;
    const id=String(source.fileId||source.path||`project-read-${index+1}`);
    return{
      id,
      fileId:id,
      sourceId:String(source.sourceId||`P${index+1}`),
      name:String(source.path||id),
      fileName:String(source.path||id),
      path:String(source.path||id),
      type:String(source.language||'text/plain'),
      size:Number(source.size)||text.length,
      text,
      fingerprint:String(source.fingerprint||source.hash||`${source.path||id}:${text.length}`),
    };
  }).filter(Boolean);
}
function collectSemanticSourceGroups(chat,settings){
  const groups=[];
  const attached=typeof normalizeAttachedRetrievalFiles==='function'?normalizeAttachedRetrievalFiles(chat):[];
  const attachedSelection=attached.length&&typeof selectAttachedFileSources==='function'?selectAttachedFileSources(chat,settings,{filesOnly:Boolean(settings?.filesOnly)}):{mode:'none',sources:[]};
  if(attached.length&&(settings?.filesOnly||attachedSelection.mode==='search'))groups.push({sourceKind:'attachment',prefix:'S',files:attached});
  const agent=typeof getActiveAgent==='function'?getActiveAgent(chat):null;
  const agentFiles=agent?.retrieval?.enabled&&Array.isArray(agent.files)?agent.files:[];
  if(agentFiles.length)groups.push({sourceKind:'agent_file',prefix:'S',files:agentFiles});
  const projectFiles=[...projectSemanticFiles(chat,settings),...transientProjectReadSemanticFiles(settings)];
  if(projectFiles.length)groups.push({sourceKind:'project_file',prefix:'S',files:projectFiles,semanticNamespace:projectSemanticNamespace(chat)});
  return groups;
}
const semanticPreparationControllers=new Map();
function cancelSemanticPreparations(chat){for(const controller of semanticPreparationControllers.get(chat?.id||chat)||[])controller.abort()}
function throwIfSemanticAborted(signal){if(signal?.aborted)throw apiError({kind:'abort',message:'Semantic search cancelled.'})}
async function requestSemanticEmbeddings(settings,input,{signal=null,context='/embeddings semantic'}={}){
  throwIfSemanticAborted(signal);
  const modelId=semanticEmbeddingModelId(settings);
  if(!modelId)throw apiError({kind:'semantic_embeddings_unconfigured',message:'Semantic embeddings model is not configured.'});
  const payload=providerAdapter().buildEmbeddingPayload({modelId,input});
  const endpoint=buildEndpointUrl(settings.baseUrl,'embeddings');
  const response=await fetchWithTimeout(endpoint,{method:'POST',headers:headersFor(settings),body:JSON.stringify(payload),signal},requestTimeouts().embeddings,context);
  try{
    throwIfSemanticAborted(signal);
    await ensureOk(response,context);
    throwIfSemanticAborted(signal);
    const json=await parseJsonStrict(response,context);
    throwIfSemanticAborted(signal);
    const result=providerAdapter().parseEmbeddingResponse(json);
    const expected=Array.isArray(input)?input.length:1;
    if(result.count!==expected)throw apiError({kind:'semantic_embedding_shape',message:`${context}: expected ${expected} vector(s), got ${result.count}.`});
    return result;
  }finally{if(responseRequestLifecycle(response))await discardResponseBody(response,context)}
}
async function ensureSemanticRecordsForGroup(group,settings,records,{signal=null,status=null}={}){
  throwIfSemanticAborted(signal);
  const semantic=window.LocalChatAI?.semanticIndex;
  const retrieval=window.LocalChatAI?.retrieval;
  if(!semantic?.planSemanticIndexing||!semantic?.createSemanticChunkRecords||!retrieval?.chunkAgentFiles)return[];
  const modelId=semanticEmbeddingModelId(settings);
  const options=semanticSourceOptions(settings);
  const chunks=retrieval.chunkAgentFiles(group.files,options).map(chunk=>group.semanticNamespace?{...chunk,semanticNamespace:group.semanticNamespace}:chunk);
  if(!chunks.length)return[];
  const relevantRecords=(Array.isArray(records)?records:[]).filter(record=>record?.sourceKind===group.sourceKind&&record?.embeddingModel===modelId&&(!group.semanticNamespace||record?.sourceNamespace===group.semanticNamespace));
  const plan=semantic.planSemanticIndexing(chunks,relevantRecords,{sourceKind:group.sourceKind,embeddingModel:modelId});
  const groupStatus={sourceKind:group.sourceKind,sourceCount:group.files.length,chunkCount:chunks.length,reusedCount:plan.reusedRecords.length,indexedCount:0,staleCount:plan.staleRecordIds?.length||0,skippedByBatchCount:0};
  if(plan.staleRecordIds?.length){
    for(const id of plan.staleRecordIds){throwIfSemanticAborted(signal);await idbDeleteSemanticChunk(id).catch(error=>console.warn('Semantic stale chunk delete skipped:',error))}
    throwIfSemanticAborted(signal);
  }
  if(!plan.sourcesToIndex.length){
    if(status){
      status.reusedCount+=groupStatus.reusedCount;
      status.staleCount+=groupStatus.staleCount;
      status.groups.push(groupStatus);
    }
    return plan.reusedRecords;
  }
  const toIndex=plan.sourcesToIndex.slice(0,options.maxIndexBatch);
  groupStatus.skippedByBatchCount=Math.max(0,plan.sourcesToIndex.length-toIndex.length);
  const input=toIndex.map(chunk=>String(chunk.text||''));
  const result=await requestSemanticEmbeddings(settings,input,{signal,context:`/embeddings semantic index ${group.sourceKind}`});
  throwIfSemanticAborted(signal);
  const nextRecords=semantic.createSemanticChunkRecords({
    sourceKind:group.sourceKind,
    embeddingModel:modelId,
    dimensions:result.dimensions,
    chunks:toIndex,
    vectors:result.vectors,
    updatedAt:nowIso(),
  });
  for(const record of nextRecords){throwIfSemanticAborted(signal);await idbPutSemanticChunk(record)}
  throwIfSemanticAborted(signal);
  groupStatus.indexedCount=nextRecords.length;
  if(status){
    status.reusedCount+=groupStatus.reusedCount;
    status.indexedCount+=groupStatus.indexedCount;
    status.staleCount+=groupStatus.staleCount;
    status.skippedByBatchCount+=groupStatus.skippedByBatchCount;
    status.groups.push(groupStatus);
  }
  return [...plan.reusedRecords,...nextRecords];
}
function semanticSourceDisplayId(record,index){
  return `S${index+1}`;
}
let semanticProjectIndexJob=null;
function semanticProjectIndexJobIsCurrent(job){if(!job?.chat||job.disabled||job.chat.projectId!==job.projectId)return false;return !job.storedAtStart||getChat(job.chat.id)===job.chat}
function semanticProjectStatusPatch(job,patch={}){
  const total=Math.max(0,Number(job?.totalFiles)||0);
  const indexed=Math.max(0,Number(job?.indexedCount)||0);
  const reused=Math.max(0,Number(job?.reusedCount)||0);
  const done=Math.min(total,indexed+reused);
  const pending=Math.max(0,total-done);
  return{operation:'project_index',model:job?.modelId||'',totalFiles:total,pendingCount:pending,indexedCount:indexed,reusedCount:reused,retryCount:Number(job?.retryCount)||0,progress:total?Math.round(done/total*100):0,cache:job?.cache||{recordCount:0,evictedCount:0},...patch};
}
function publishSemanticProjectIndexStatus(job,patch={}){
  if(!semanticProjectIndexJobIsCurrent(job))return semanticSearchStatusSnapshot();
  const status=emptySemanticSearchStatus(semanticProjectStatusPatch(job,patch));
  if(job?.chat){
    const semanticIndex={...(job.chat.projectIndex?.semanticIndex||{}),...status,updatedAt:status.updatedAt||nowIso()};
    job.chat.projectIndex={...(job.chat.projectIndex||{}),semanticIndex};
    job.chat.updatedAt=typeof nowIso==='function'?nowIso():job.chat.updatedAt;
    if(typeof renderProjectFilesPanel==='function')try{renderProjectFilesPanel()}catch{}
    if(typeof schedulePersist==='function'&&job.chat.id)try{schedulePersist(job.chat.id)}catch{}
  }
  return publishSemanticSearchStatus(status);
}
async function evictSemanticCache(records,{maxRecords=SEMANTIC_SOURCE_DEFAULTS.maxCacheRecords,protectedIds=new Set(),isCurrent=()=>true}={}){
  const list=Array.isArray(records)?records:[];
  const initialCount=list.length;
  const limit=Math.max(1,protectedIds.size,Math.floor(Number(maxRecords)||SEMANTIC_SOURCE_DEFAULTS.maxCacheRecords));
  if(list.length<=limit)return{recordCount:list.length,evictedCount:0,retainedCount:list.length};
  const removable=list.filter(record=>!protectedIds.has(record?.id)).sort((a,b)=>String(a?.updatedAt||'').localeCompare(String(b?.updatedAt||''))||String(a?.id||'').localeCompare(String(b?.id||'')));
  const deleteCount=Math.min(removable.length,list.length-limit);
  const doomed=removable.slice(0,deleteCount);
  for(const record of doomed){if(!isCurrent())return{recordCount:initialCount,evictedCount:0,retainedCount:initialCount};await idbDeleteSemanticChunk(record.id)}
  const retainedCount=Math.max(0,initialCount-doomed.length);
  return{recordCount:retainedCount,evictedCount:doomed.length,retainedCount};
}
async function requestSemanticEmbeddingsWithRetry(settings,input,{signal=null,context='/embeddings semantic background',attempts=1,job=null}={}){
  let lastError=null;
  for(let attempt=1;attempt<=attempts;attempt+=1){
    try{return await requestSemanticEmbeddings(settings,input,{signal,context})}
    catch(error){
      lastError=error;
      const normalized=typeof normalizeThrown==='function'?normalizeThrown(error,context):error;
      if(normalized?.kind==='abort'||attempt>=attempts)throw error;
      if(job)job.retryCount+=1;
      publishSemanticProjectIndexStatus(job,{status:'running',message:`Повторяю batch semantic index: ${attempt+1}/${attempts}.`,limits:semanticSourceOptions(settings)});
    }
  }
  throw lastError;
}
async function startSemanticProjectIndex(chat=getCurrentChat(),settings=readSettingsSnapshot(),{signal=null}={}){
  if(settings?.semanticSearchEnabled===false){publishSemanticSearchStatus({status:'disabled',operation:'project_index',message:'Умный поиск выключен.'});return[]}
  const semantic=window.LocalChatAI?.semanticIndex;
  const retrieval=window.LocalChatAI?.retrieval;
  const modelId=semanticEmbeddingModelId(settings);
  const options=semanticSourceOptions(settings);
  if(!chat||!modelId||!semantic?.planSemanticIndexing||!semantic?.createSemanticChunkRecords||!retrieval?.chunkAgentFiles||!semanticRecordsAvailable()){
    publishSemanticSearchStatus({status:'unavailable',operation:'project_index',message:'Фоновый semantic index недоступен.',model:modelId,limits:options});
    return[];
  }
  const files=semanticProjectFilesForIndex(chat,settings);
  if(!files.length){
    publishSemanticSearchStatus({status:'idle',operation:'project_index',message:'Нет project files для фонового semantic index.',model:modelId,limits:options,totalFiles:0,pendingCount:0,cache:{recordCount:0,evictedCount:0}});
    return[];
  }
  const controller=signal?null:new AbortController();
  const job={chat,projectId:chat.projectId,storedAtStart:getChat(chat.id),settings:{...settings},modelId,totalFiles:files.length,indexedCount:0,reusedCount:0,retryCount:0,paused:false,canceled:false,signal:signal||controller.signal,controller,cache:{recordCount:0,evictedCount:0}};
  semanticProjectIndexJob=job;
  publishSemanticProjectIndexStatus(job,{status:'running',message:'Запускаю фоновый semantic index проекта.',limits:options});
  try{
    const backgroundOptions={...options,topK:Math.max(options.topK,files.length)};
    const semanticNamespace=projectSemanticNamespace(chat);
    const chunks=retrieval.chunkAgentFiles(files,backgroundOptions).map(chunk=>({...chunk,semanticNamespace}));
    const allRecords=await idbAllSemanticChunks();
    if(!semanticProjectIndexJobIsCurrent(job))return[];
    const relevantRecords=allRecords.filter(record=>record?.sourceKind==='project_file'&&record?.embeddingModel===modelId&&record?.sourceNamespace===semanticNamespace);
    const plan=semantic.planSemanticIndexing(chunks,relevantRecords,{sourceKind:'project_file',embeddingModel:modelId});
    if(plan.staleRecordIds?.length)for(const id of plan.staleRecordIds){if(!semanticProjectIndexJobIsCurrent(job))return[];await idbDeleteSemanticChunk(id)}
    job.reusedCount=plan.reusedRecords.length;
    const protectedIds=new Set(plan.reusedRecords.map(record=>record.id).filter(Boolean));
    const pending=[...plan.sourcesToIndex];
    const indexedRecords=[];
    while(pending.length){
      if(job.canceled)throw apiError({kind:'abort',message:'Semantic project index cancelled.'});
      if(job.paused){
        publishSemanticProjectIndexStatus(job,{status:'paused',message:'Фоновый semantic index поставлен на паузу.',limits:options});
        return indexedRecords;
      }
      const batch=pending.splice(0,options.maxIndexBatch);
      const input=batch.map(chunk=>String(chunk.text||''));
      const result=await requestSemanticEmbeddingsWithRetry(settings,input,{signal:job.signal,context:'/embeddings semantic project index',attempts:options.indexRetryAttempts,job});
      if(!semanticProjectIndexJobIsCurrent(job))return[];
      const nextRecords=semantic.createSemanticChunkRecords({sourceKind:'project_file',embeddingModel:modelId,dimensions:result.dimensions,chunks:batch,vectors:result.vectors,updatedAt:nowIso()});
      for(const record of nextRecords){if(!semanticProjectIndexJobIsCurrent(job))return[];await idbPutSemanticChunk(record);protectedIds.add(record.id)}
      indexedRecords.push(...nextRecords);
      job.indexedCount+=nextRecords.length;
      publishSemanticProjectIndexStatus(job,{status:'running',message:`Индексирую проект: ${job.indexedCount+job.reusedCount}/${job.totalFiles}.`,limits:options});
    }
    const afterRecords=await idbAllSemanticChunks();
    if(!semanticProjectIndexJobIsCurrent(job))return[];
    job.cache=await evictSemanticCache(afterRecords,{maxRecords:options.maxCacheRecords,protectedIds,isCurrent:()=>semanticProjectIndexJobIsCurrent(job)});
    if(!semanticProjectIndexJobIsCurrent(job))return[];
    publishSemanticProjectIndexStatus(job,{status:'ready',message:`Фоновый semantic index готов: ${job.indexedCount} новых, ${job.reusedCount} reused.`,limits:options});
    return indexedRecords;
  }catch(error){
    if(!semanticProjectIndexJobIsCurrent(job))return[];
    const normalized=typeof normalizeThrown==='function'?normalizeThrown(error,'semantic project index'):error;
    if(normalized?.kind==='abort'){
      publishSemanticProjectIndexStatus(job,{status:'cancelled',message:'Фоновый semantic index отменен.',limits:options});
      return[];
    }
    publishSemanticProjectIndexStatus(job,{status:'error',message:String(normalized?.message||normalized).slice(0,180),limits:options});
    return[];
  }finally{
    const status=semanticSearchStatusSnapshot();
    if(semanticProjectIndexJob===job&&!semanticProjectIndexJobIsCurrent(job)&&status?.status==='running'&&status.operation==='project_index'){
      publishSemanticSearchStatus(emptySemanticSearchStatus(semanticProjectStatusPatch(job,{status:'cancelled',message:'Фоновый semantic index отменен: проект или чат изменен.',limits:options})));
    }
  }
}
function pauseSemanticProjectIndexing(){if(semanticProjectIndexJob)semanticProjectIndexJob.paused=true;return semanticSearchStatusSnapshot()}
function cancelSemanticProjectIndexing({disabled=false,chat=null}={}){if(semanticProjectIndexJob&&(!chat||semanticProjectIndexJob.chat.id===chat.id)){if(disabled)semanticProjectIndexJob.disabled=true;semanticProjectIndexJob.canceled=true;try{semanticProjectIndexJob.controller?.abort()}catch{}}return semanticSearchStatusSnapshot()}
async function retrySemanticProjectIndexing(){if(!semanticProjectIndexJob)return[];const job=semanticProjectIndexJob;const chat=getChat(job.chat.id);if(job.storedAtStart&&!chat)return[];const settings=chat?settingsForTargetChat(chat):{...job.settings,...job.chat.settings};return startSemanticProjectIndex(chat||job.chat,settings)}
async function prepareSemanticSources(chat,settings,{signal=null}={}){
  if(settings?.semanticSearchEnabled===false){publishSemanticSearchStatus({status:'disabled',message:'Умный поиск выключен.'});return[]}
  const modelId=semanticEmbeddingModelId(settings);
  const semantic=window.LocalChatAI?.semanticIndex;
  const options=semanticSourceOptions(settings);
  if(settings?.compareMode){
    publishSemanticSearchStatus({status:'skipped',message:'Семантический поиск отключен для compare mode.',model:modelId,limits:options});
    return[];
  }
  if(!modelId||!semantic?.selectSemanticChunks||!semanticRecordsAvailable()){
    publishSemanticSearchStatus({status:'unavailable',message:'Семантический поиск недоступен: нет модели embeddings или хранилища.',model:modelId,limits:options});
    return[];
  }
  const query=semanticQueryForPayload(chat,settings);
  if(!query){
    publishSemanticSearchStatus({status:'skipped',message:'Нет короткого запроса для semantic retrieval.',model:modelId,limits:options});
    return[];
  }
  const groups=collectSemanticSourceGroups(chat,settings);
  if(!groups.length){
    publishSemanticSearchStatus({status:'idle',message:'Нет файловых источников для семантического поиска.',model:modelId,limits:options});
    return[];
  }
  const status=emptySemanticSearchStatus({status:'running',message:'Готовлю семантические источники.',model:modelId,groupCount:groups.length,limits:options,groups:[]});
  const requestSignal=signal;
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  requestSignal?.addEventListener('abort',cancel,{once:true});
  if(requestSignal?.aborted)cancel();
  signal=controller.signal;
  const scope=chat?.id||chat;
  const controllers=semanticPreparationControllers.get(scope)||new Set();
  controllers.add(controller);
  semanticPreparationControllers.set(scope,controllers);
  const publishStatus=next=>{if(!signal.aborted&&(!getChat(chat?.id)||chat.id===state.currentChatId))publishSemanticSearchStatus(next)};
  publishStatus(status);
  try{
    throwIfSemanticAborted(signal);
    const allRecords=await idbAllSemanticChunks();
    throwIfSemanticAborted(signal);
    const scopedRecords=[];
    for(const group of groups){
      const records=await ensureSemanticRecordsForGroup(group,settings,allRecords,{signal,status});
      throwIfSemanticAborted(signal);
      scopedRecords.push(...records);
    }
    if(!scopedRecords.length){
      publishStatus({...status,status:'empty',message:'Семантический индекс не дал готовых чанков.'});
      return[];
    }
    const queryResult=await requestSemanticEmbeddings(settings,query,{signal,context:'/embeddings semantic query'});
    throwIfSemanticAborted(signal);
    const sourceBudget=semanticSourceBudget(settings,{filesOnly:Boolean(settings?.filesOnly)});
    const selected=semantic.selectSemanticChunks(queryResult.vectors[0],scopedRecords,{
      ...options,
      maxSourceTokens:sourceBudget,
    });
    const expanded=expandSemanticSupportingContext(selected,scopedRecords,options,query,sourceBudget);
    const supportingContextCount=expanded.filter(source=>source?.supportingContext).length;
    const sources=expanded.map((record,index)=>({
      ...record,
      sourceId:semanticSourceDisplayId(record,index),
      semantic:true,
      embeddingModel:modelId,
    }));
    publishStatus({
      ...status,
      status:sources.length?'ready':'empty',
      message:sources.length?'Семантические источники выбраны для следующего prompt.':'Подходящих semantic chunks по порогу не найдено.',
      selectedCount:sources.length,
      supportingContextCount,
      estimatedSourceTokens:sources.reduce((sum,source)=>sum+(Number(source.tokenEstimate)||sourceTokenEstimate(source.text||'')),0),
      selectedSources:sources.map((source,index)=>({sourceId:source.sourceId,originalSourceId:source.originalSourceId||source.sourceId,sourceKind:source.sourceKind,fileId:source.fileId||'',fileName:source.fileName,path:source.path,sourceKey:source.sourceKey||'',semanticRecordId:source.id||'',fingerprint:source.fingerprint||'',chunkIndex:Number(source.chunkIndex)||0,score:Number(source.score)||0,tokens:Number(source.tokenEstimate)||sourceTokenEstimate(source.text||''),range:[Number(source.start)||0,Number(source.end)||0],embeddingModel:source.embeddingModel,reason:semanticSelectionReason(source,{...options,embeddingModel:modelId}),selectionReason:semanticSelectionDetails(source,{...options,embeddingModel:modelId},index)})),
    });
    return sources;
  }catch(error){
    if(signal.aborted&&!requestSignal?.aborted)return[];
    const normalized=typeof normalizeThrown==='function'?normalizeThrown(error,'semantic search'):error;
    if(normalized?.kind==='abort')throw normalized;
    console.warn('Semantic search fallback:',{kind:normalized?.kind||'unknown',message:String(normalized?.message||normalized).slice(0,220)});
    publishStatus({...status,status:'fallback',message:`Semantic fallback: ${String(normalized?.message||normalized).slice(0,180)}`});
    return[];
  }finally{
    requestSignal?.removeEventListener('abort',cancel);
    controllers.delete(controller);
    if(!controllers.size)semanticPreparationControllers.delete(scope);
  }
}
function formatSemanticSourcesForModel(sources,{onSource}={}){
  if(!Array.isArray(sources)||!sources.length)return'';
  const totalTokens=sources.reduce((sum,source)=>sum+(Number(source.tokenEstimate)||sourceTokenEstimate(source.text||'')),0);
  const parts=[`\n\n[Semantic file search sources. Relevant persisted vector chunks were selected for the current task. Estimated source tokens: ${totalTokens}. Use source ids like [S1] when citing.]`];
  const safeSemanticText=value=>{
    const escaped=String(value||'').replace(/^\s*(\[End semantic file search sources\]|\[Semantic file search sources[^\]]*\]|---\s*SEMANTIC SOURCE\s*\[[^\]]+\][^\n]*)/gim,'[escaped semantic delimiter]');
    return typeof safeSourceContentForModel==='function'?safeSourceContentForModel(escaped):escaped;
  };
  sources.forEach(source=>{
    const path=typeof safeSourceLabelForModel==='function'?safeSourceLabelForModel(source.path||source.fileName||source.fileId||'semantic source'):(source.path||source.fileName||source.fileId||'semantic source');
    parts.push(`\n--- SEMANTIC SOURCE [${source.sourceId||'?'}]: ${path} ---`);
    parts.push(`kind: ${source.sourceKind||'file'}; original: ${source.originalSourceId||source.sourceId||''}; chunk: ${Number(source.chunkIndex)||0}; tokens: ${Number(source.tokenEstimate)||sourceTokenEstimate(source.text||'')}; score: ${(Number(source.score)||0).toFixed(3)}; range: ${Number(source.start)||0}-${Number(source.end)||0}; model: ${source.embeddingModel||''}`);
    const body=safeSemanticText(source.text);
    parts.push(`content:\n${body}`);
    if(onSource)recordFormattedSource(onSource,source,parts,body);
  });
  parts.push('\n[End semantic file search sources]');
  return parts.join('\n');
}
