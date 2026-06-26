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
function projectSemanticFiles(chat,settings){
  const idx=typeof getChatProjectIndex==='function'?getChatProjectIndex(chat):chat?.projectIndex;
  if(idx?.enabled!==true||idx?.status!=='ready'||!Array.isArray(idx.files))return[];
  const options=semanticSourceOptions(settings);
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
      lineCount:Number(file.lineCount)||0,
    };
  }).filter(Boolean);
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
  const agent=typeof getActiveAgent==='function'?getActiveAgent():null;
  const agentFiles=agent?.retrieval?.enabled&&Array.isArray(agent.files)?agent.files:[];
  if(agentFiles.length)groups.push({sourceKind:'agent_file',prefix:'S',files:agentFiles});
  const projectFiles=[...projectSemanticFiles(chat,settings),...transientProjectReadSemanticFiles(settings)];
  if(projectFiles.length)groups.push({sourceKind:'project_file',prefix:'S',files:projectFiles});
  return groups;
}
async function requestSemanticEmbeddings(settings,input,{signal=null,context='/embeddings semantic'}={}){
  const modelId=semanticEmbeddingModelId(settings);
  if(!modelId)throw apiError({kind:'semantic_embeddings_unconfigured',message:'Semantic embeddings model is not configured.'});
  const payload=providerAdapter().buildEmbeddingPayload({modelId,input});
  const endpoint=buildEndpointUrl(settings.baseUrl,'embeddings');
  const response=await fetchWithTimeout(endpoint,{method:'POST',headers:headersFor(settings),body:JSON.stringify(payload),signal},requestTimeouts().embeddings,context);
  await ensureOk(response,context);
  const json=await parseJsonStrict(response,context);
  const result=providerAdapter().parseEmbeddingResponse(json);
  const expected=Array.isArray(input)?input.length:1;
  if(result.count!==expected)throw apiError({kind:'semantic_embedding_shape',message:`${context}: expected ${expected} vector(s), got ${result.count}.`});
  return result;
}
async function ensureSemanticRecordsForGroup(group,settings,records,{signal=null,status=null}={}){
  const semantic=window.LocalChatAI?.semanticIndex;
  const retrieval=window.LocalChatAI?.retrieval;
  if(!semantic?.planSemanticIndexing||!semantic?.createSemanticChunkRecords||!retrieval?.chunkAgentFiles)return[];
  const modelId=semanticEmbeddingModelId(settings);
  const options=semanticSourceOptions(settings);
  const chunks=retrieval.chunkAgentFiles(group.files,options);
  if(!chunks.length)return[];
  const relevantRecords=(Array.isArray(records)?records:[]).filter(record=>record?.sourceKind===group.sourceKind&&record?.embeddingModel===modelId);
  const plan=semantic.planSemanticIndexing(chunks,relevantRecords,{sourceKind:group.sourceKind,embeddingModel:modelId});
  const groupStatus={sourceKind:group.sourceKind,sourceCount:group.files.length,chunkCount:chunks.length,reusedCount:plan.reusedRecords.length,indexedCount:0,staleCount:plan.staleRecordIds?.length||0,skippedByBatchCount:0};
  if(plan.staleRecordIds?.length){
    await Promise.all(plan.staleRecordIds.map(id=>idbDeleteSemanticChunk(id).catch(error=>console.warn('Semantic stale chunk delete skipped:',error))));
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
  const nextRecords=semantic.createSemanticChunkRecords({
    sourceKind:group.sourceKind,
    embeddingModel:modelId,
    dimensions:result.dimensions,
    chunks:toIndex,
    vectors:result.vectors,
    updatedAt:nowIso(),
  });
  await Promise.all(nextRecords.map(record=>idbPutSemanticChunk(record)));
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
async function prepareSemanticSources(chat,settings,{signal=null}={}){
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
  publishSemanticSearchStatus(status);
  try{
    const allRecords=await idbAllSemanticChunks();
    const scopedRecords=[];
    for(const group of groups){
      const records=await ensureSemanticRecordsForGroup(group,settings,allRecords,{signal,status});
      scopedRecords.push(...records);
    }
    if(!scopedRecords.length){
      publishSemanticSearchStatus({...status,status:'empty',message:'Семантический индекс не дал готовых чанков.'});
      return[];
    }
    const queryResult=await requestSemanticEmbeddings(settings,query,{signal,context:'/embeddings semantic query'});
    const selected=semantic.selectSemanticChunks(queryResult.vectors[0],scopedRecords,{
      ...options,
      maxSourceTokens:semanticSourceBudget(settings,{filesOnly:Boolean(settings?.filesOnly)}),
    });
    const sources=selected.map((record,index)=>({
      ...record,
      sourceId:semanticSourceDisplayId(record,index),
      semantic:true,
      embeddingModel:modelId,
    }));
    publishSemanticSearchStatus({
      ...status,
      status:sources.length?'ready':'empty',
      message:sources.length?'Семантические источники выбраны для следующего prompt.':'Подходящих semantic chunks по порогу не найдено.',
      selectedCount:sources.length,
      estimatedSourceTokens:sources.reduce((sum,source)=>sum+(Number(source.tokenEstimate)||sourceTokenEstimate(source.text||'')),0),
      selectedSources:sources.map((source,index)=>({sourceId:source.sourceId,originalSourceId:source.originalSourceId||source.sourceId,sourceKind:source.sourceKind,fileId:source.fileId||'',fileName:source.fileName,path:source.path,sourceKey:source.sourceKey||'',semanticRecordId:source.id||'',fingerprint:source.fingerprint||'',chunkIndex:Number(source.chunkIndex)||0,score:Number(source.score)||0,tokens:Number(source.tokenEstimate)||sourceTokenEstimate(source.text||''),range:[Number(source.start)||0,Number(source.end)||0],embeddingModel:source.embeddingModel,reason:semanticSelectionReason(source,{...options,embeddingModel:modelId}),selectionReason:semanticSelectionDetails(source,{...options,embeddingModel:modelId},index)})),
    });
    return sources;
  }catch(error){
    const normalized=typeof normalizeThrown==='function'?normalizeThrown(error,'semantic search'):error;
    if(normalized?.kind==='abort')throw normalized;
    console.warn('Semantic search fallback:',{kind:normalized?.kind||'unknown',message:String(normalized?.message||normalized).slice(0,220)});
    publishSemanticSearchStatus({...status,status:'fallback',message:`Semantic fallback: ${String(normalized?.message||normalized).slice(0,180)}`});
    return[];
  }
}
function formatSemanticSourcesForModel(sources){
  if(!Array.isArray(sources)||!sources.length)return'';
  const totalTokens=sources.reduce((sum,source)=>sum+(Number(source.tokenEstimate)||sourceTokenEstimate(source.text||'')),0);
  const parts=[`\n\n[Semantic file search sources. Relevant persisted vector chunks were selected for the current task. Estimated source tokens: ${totalTokens}. Use source ids like [S1] when citing.]`];
  sources.forEach(source=>{
    const path=source.path||source.fileName||source.fileId||'semantic source';
    parts.push(`\n--- SEMANTIC SOURCE [${source.sourceId||'?'}]: ${path} ---`);
    parts.push(`kind: ${source.sourceKind||'file'}; original: ${source.originalSourceId||source.sourceId||''}; chunk: ${Number(source.chunkIndex)||0}; tokens: ${Number(source.tokenEstimate)||sourceTokenEstimate(source.text||'')}; score: ${(Number(source.score)||0).toFixed(3)}; range: ${Number(source.start)||0}-${Number(source.end)||0}; model: ${source.embeddingModel||''}`);
    parts.push(`content:\n${String(source.text||'')}`);
  });
  parts.push('\n[End semantic file search sources]');
  return parts.join('\n');
}
