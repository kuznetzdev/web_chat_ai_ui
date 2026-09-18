import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runBrowserAcceptanceSuite, waitForAppReady } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('file library bulk actions and search settings', async ({page,origin}) => {
    const missing=await page.evaluate(`['fileRegistrySelectVisible','fileRegistryDeleteSelected','fileRegistryDeleteAll','fileRegistrySelectionStatus','semanticSearchEnabled'].filter(id=>!document.getElementById(id))`);
    assert.deepEqual(missing,[],'library batch controls and an explicit semantic toggle must exist');
    await page.evaluate(`(async()=>{
      const files=['visible-one','visible-two','hidden-three'].map((name,i)=>normalizeFileRecord({id:'bulk-'+i,name:name+'.txt',type:'text/plain',text:'LIBRARY_SNAPSHOT_'+i,size:18}));
      state.fileRegistry=files;
      for(const file of files)await idbPutFile(file);
      const chat=getCurrentChat();
      chat.messages=[{id:'bulk-sent',role:'user',content:'Keep for later',attachments:[fileRecordToAttachment(files[0])],status:'complete'}];
      state.pendingFiles=[fileRecordToAttachment(files[1])];
      await persistChat(chat);
      window.__bulkSnapshots=JSON.stringify([chat.messages,state.pendingFiles]);
    })()`);
    await page.click('#fileRegistryBtn');
    for(const width of [390,768,1366]){
      await page.setViewport({width,height:900});
      const geometry=await page.evaluate(`(()=>{const box=document.querySelector('#fileRegistryBox');return{overflow:box.scrollWidth>box.clientWidth+1,checkboxLabel:document.querySelector('[data-registry-select]')?.getAttribute('aria-label'),live:document.querySelector('#fileRegistrySelectionStatus').getAttribute('aria-live')}})()`);
      assert.equal(geometry.overflow,false,`library must fit ${width}px`);
      assert.match(geometry.checkboxLabel,/visible-one.txt/);
      assert.equal(geometry.live,'polite');
    }
    await page.fill('#fileRegistrySearchInput','visible-');
    await page.click('[data-registry-select="bulk-0"]');
    assert.equal(await page.evaluate(`document.activeElement?.dataset.registrySelect`),'bulk-0','selection must keep keyboard focus on the checkbox');
    assert.equal(await page.evaluate(`document.querySelector('#fileRegistrySelectVisible').indeterminate`),true);
    await page.click('#fileRegistrySelectVisible');
    assert.equal(await page.evaluate(`document.querySelector('#fileRegistrySelectVisible').checked`),true);
    assert.equal(await page.evaluate(`document.querySelectorAll('[data-registry-select]:checked').length`),2);
    await page.click('#fileRegistryDeleteSelected');
    await page.waitFor(`document.querySelector('#dialogBackdrop').classList.contains('visible')`);
    assert.match(await page.evaluate(`document.querySelector('#dialogText').textContent`),/2/);
    await page.click('#dialogCancel');
    assert.equal(await page.evaluate(`activeRegistryFiles().length`),3);

    // Abort the actual transaction after a write to prove rollback and honest UI.
    await page.evaluate(`window.__originalFilePut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,...args){const request=window.__originalFilePut.call(this,value,...args);if(this.name==='files'&&value.deletedAt)this.transaction.abort();return request;}`);
    await page.click('#fileRegistryDeleteSelected');
    await page.click('#dialogOk');
    await page.waitFor(`document.querySelector('#toastBox').textContent.includes('Не удалось удалить')`);
    assert.deepEqual(await page.evaluate(`(async()=>({memory:activeRegistryFiles().length,persisted:(await idbAll(FILE_STORE)).filter(f=>!f.deletedAt).length}))()`),{memory:3,persisted:3});
    await page.evaluate(`IDBObjectStore.prototype.put=window.__originalFilePut;delete window.__originalFilePut;`);
    await page.click('#fileRegistryDeleteSelected');
    await page.click('#dialogOk');
    await page.waitFor(`activeRegistryFiles().length===1`);
    const selectedResult=await page.evaluate(`(async()=>({ids:(await idbAll(FILE_STORE)).filter(f=>f.deletedAt).map(f=>f.id).sort(),snapshots:JSON.stringify([getCurrentChat().messages,state.pendingFiles])===window.__bulkSnapshots,selection:document.querySelector('#fileRegistrySelectionStatus').textContent}))()`);
    assert.deepEqual(selectedResult.ids,['bulk-0','bulk-1']);
    assert.equal(selectedResult.snapshots,true);
    assert.match(selectedResult.selection,/0/);
    // The active hidden file must be deleted despite the visible-only filter.
    await page.click('#fileRegistryDeleteAll');
    await page.waitFor(`document.querySelector('#dialogBackdrop').classList.contains('visible')`);
    assert.match(await page.evaluate(`document.querySelector('#dialogText').textContent`),/все|всей/i);
    await page.click('#dialogOk');
    await page.waitFor(`activeRegistryFiles().length===0`);
    assert.equal(await page.evaluate(`(async()=>(await idbAll(FILE_STORE)).filter(f=>f.deletedAt).length)()`),3);
    assert.equal(await page.evaluate(`JSON.stringify([getCurrentChat().messages,state.pendingFiles])===window.__bulkSnapshots`),true);
    await page.click('#fileRegistryCloseBtn');

    assert.equal(await page.evaluate(`document.querySelector('#fileSearchBtn').textContent.trim()`),'Поиск по файлам');
    assert.match(await page.evaluate(`document.querySelector('#fileSearchHelp').textContent`),/только текущий чат.*библиотек/);
    assert.match(await page.evaluate(`document.querySelector('#fileSearchHelp').textContent`),/Прикрепить.*Цитат/);
    assert.equal(await page.evaluate(`document.querySelector('#semanticSearchEnabled').checked`),true);
    await page.click('#semanticSearchEnabled');
    assert.deepEqual(await page.evaluate(`(()=>({checked:readSettingsSnapshot().semanticSearchEnabled,status:document.querySelector('#semanticSearchStatus').dataset.status,disabled:document.querySelector('#semanticEmbeddingModelInput').disabled}))()`),{checked:false,status:'disabled',disabled:true});
    await page.evaluate(`persistCurrentNow()`);
    await page.navigate(origin+'/');
    await waitForAppReady(page);
    assert.equal(await page.evaluate(`readSettingsSnapshot().semanticSearchEnabled`),false,'semantic setting must survive reload');
    assert.equal(await page.evaluate(`activeRegistryFiles().length`),0,'soft-delete must survive reload');
    assert.match(await page.evaluate(`getCurrentChat().messages[0].attachments[0].snapshot.text`),/LIBRARY_SNAPSHOT_0/);
    await assertSemanticUiOutcomes(page);
    await assertSemanticToggleCancellation(page,origin);
    return ['batch selection/filter/delete/persistence/transaction rollback','sent and pending snapshots preserved','semantic toggle persistence and disabled controls','embedding check and index UI outcomes','late semantic preparation cancellation and chat isolation','background off/on/retry uses current settings','390/768/1366 layout'];
  });
}

async function assertSemanticUiOutcomes(page){
  const appliedStatus=await page.evaluate(`(()=>{
    state.semanticSearchStatus={status:'disabled',message:'Умный поиск выключен.'};
    applySettings({...readSettingsSnapshot(),semanticSearchEnabled:true});
    return semanticSearchStatusSnapshot().status;
  })()`);
  assert.equal(appliedStatus,'idle','applying enabled settings must clear a stale global disabled status');

  const checkResult=await page.evaluate(`(async()=>{
    const toggle=document.querySelector('#semanticSearchEnabled');
    if(!toggle.checked)toggle.click();
    const original={check:checkModelAvailabilityOnce,toast};
    const toasts=[];
    let release,started,signal;
    const gate=new Promise(resolve=>{release=resolve});
    const requestStarted=new Promise(resolve=>{started=resolve});
    checkModelAvailabilityOnce=async(_models,_settings,options)=>{signal=options.signal;started();await gate};
    toast=(message,type)=>toasts.push({message,type});
    try{
      const task=checkSemanticEmbeddingModel();
      await requestStarted;
      toggle.click();
      const aborted=signal?.aborted===true;
      release();
      await task;
      const success=toasts.some(item=>item.type==='success');
      toggle.click();
      checkModelAvailabilityOnce=async()=>{throw new Error('semantic check failure')};
      let error='';
      try{await checkSemanticEmbeddingModel()}catch(cause){error=String(cause?.message||cause)}
      return{aborted,success,error,status:semanticSearchStatusSnapshot().status};
    }finally{checkModelAvailabilityOnce=original.check;toast=original.toast}
  })()`);
  assert.deepEqual(checkResult,{aborted:true,success:false,error:'semantic check failure',status:'idle'},'toggle off must abort embeddings check without false success while real errors still reject');

  const indexOutcomes=await page.evaluate(`(async()=>{
    const toggle=document.querySelector('#semanticSearchEnabled');
    if(!toggle.checked)toggle.click();
    const original={start:startSemanticProjectIndex,toast};
    const toasts=[];
    toast=(message,type)=>toasts.push({message,type});
    try{
      for(const status of ['cancelled','error']){
        startSemanticProjectIndex=async()=>{publishSemanticSearchStatus({status,message:status})};
        await runSemanticProjectIndexFromUi();
      }
      startSemanticProjectIndex=async()=>{toggle.click();publishSemanticSearchStatus({status:'disabled',message:'off'})};
      await runSemanticProjectIndexFromUi();
      toggle.click();
      startSemanticProjectIndex=async()=>{publishSemanticSearchStatus({status:'ready',message:'ready'})};
      await runSemanticProjectIndexFromUi();
      return{success:toasts.filter(item=>item.type==='success').length,status:semanticSearchStatusSnapshot().status};
    }finally{startSemanticProjectIndex=original.start;toast=original.toast}
  })()`);
  assert.deepEqual(indexOutcomes,{success:1,status:'ready'},'project index UI must report success only for a ready result while semantic search remains enabled');
}

async function assertSemanticToggleCancellation(page,origin){
  const cancellation=[];
  for(const phase of ['storage','index','query']){
    const result=await page.evaluate(`(async()=>{
      const phase=${JSON.stringify(phase)};
      const toggle=document.querySelector('#semanticSearchEnabled');
      if(!toggle.checked)toggle.click();
      const chat=getCurrentChat();
      chat.projectIndex={enabled:true,status:'ready',files:[{fileId:'toggle-file',path:'toggle.txt',textPreview:'Atlas equipment ships quarterly.',fingerprint:'toggle-fp',size:38}]};
      chat.messages.push({role:'user',content:'Atlas equipment',status:'complete'});
      const original={read:idbAllSemanticChunks,write:idbPutSemanticChunk,embed:requestSemanticEmbeddings};
      let release,started,embeddings=0,writes=0;
      const blocked=new Promise(resolve=>{started=resolve});
      const gate=new Promise(resolve=>{release=resolve});
      idbAllSemanticChunks=async()=>{if(phase==='storage'){started();await gate}return[]};
      idbPutSemanticChunk=async()=>{writes++};
      requestSemanticEmbeddings=async(settings,input)=>{
        embeddings++;
        if((phase==='index'&&Array.isArray(input))||(phase==='query'&&!Array.isArray(input))){started();await gate}
        return{vectors:(Array.isArray(input)?input:[input]).map(()=>[1,0]),dimensions:2};
      };
      try{
        const task=prepareSemanticSources(chat,{...readSettingsSnapshot(),baseUrl:${JSON.stringify(origin)},semanticEmbeddingModelId:'text-embedding-3-small',semanticThreshold:0});
        await blocked;
        const before={embeddings,writes};
        toggle.click();
        release();
        const sources=await task;
        return{phase,lateEmbeddings:embeddings-before.embeddings,lateWrites:writes-before.writes,sources:sources.length,status:semanticSearchStatusSnapshot().status};
      }finally{idbAllSemanticChunks=original.read;idbPutSemanticChunk=original.write;requestSemanticEmbeddings=original.embed}
    })()`);
    cancellation.push(result);
  }
  const retry=await page.evaluate(`(async()=>{
    const toggle=document.querySelector('#semanticSearchEnabled');
    if(!toggle.checked)toggle.click();
    const original={read:idbAllSemanticChunks,write:idbPutSemanticChunk,embed:requestSemanticEmbeddings};
    let embeddings=0,model='';
    idbAllSemanticChunks=async()=>[];
    idbPutSemanticChunk=async()=>{};
    requestSemanticEmbeddings=async(settings,input)=>{embeddings++;model=settings.semanticEmbeddingModelId;return{vectors:input.map(()=>[1,0]),dimensions:2}};
    try{
      await startSemanticProjectIndex(getCurrentChat(),{...readSettingsSnapshot(),baseUrl:${JSON.stringify(origin)}});
      toggle.click();
      toggle.click();
      const input=document.querySelector('#semanticEmbeddingModelInput');input.value='embedding-retry-current';input.dispatchEvent(new Event('input',{bubbles:true}));
      embeddings=0;model='';
      let requestObserved;
      const observed=new Promise(resolve=>{requestObserved=resolve});
      requestSemanticEmbeddings=async(settings,input)=>{embeddings++;model=settings.semanticEmbeddingModelId;requestObserved();return{vectors:input.map(()=>[1,0]),dimensions:2}};
      document.querySelector('#semanticProjectRetryBtn').click();
      await Promise.race([observed,new Promise((_,reject)=>setTimeout(()=>reject(new Error('semantic retry did not request embeddings')),2000))]);
      await new Promise((resolve,reject)=>{
        const deadline=performance.now()+2000;
        const check=()=>{
          if(semanticSearchStatusSnapshot().status==='ready')return resolve();
          if(performance.now()>=deadline)return reject(new Error('semantic retry did not reach ready'));
          requestAnimationFrame(check);
        };
        check();
      });
      return{embeddings,model,status:semanticSearchStatusSnapshot().status};
    }finally{idbAllSemanticChunks=original.read;idbPutSemanticChunk=original.write;requestSemanticEmbeddings=original.embed}
  })()`);
  assert.deepEqual(cancellation,['storage','index','query'].map(phase=>({phase,lateEmbeddings:0,lateWrites:0,sources:0,status:'disabled'})),`toggle off must invalidate ongoing preparation; retry result: ${JSON.stringify(retry)}`);
  assert.deepEqual(retry,{embeddings:1,model:'embedding-retry-current',status:'ready'},'off/on/retry must use current semantic settings');
  const concurrent=await page.evaluate(`(async()=>{
    const chat=getCurrentChat();
    const other={...structuredClone(chat),id:'semantic-parallel-other'};
    state.chats.push(other);
    const original={read:idbAllSemanticChunks,write:idbPutSemanticChunk,embed:requestSemanticEmbeddings};
    let release,embeddings=0,writes=0;
    const gate=new Promise(resolve=>{release=resolve});
    idbAllSemanticChunks=async()=>{await gate;return[]};
    idbPutSemanticChunk=async()=>{writes++};
    requestSemanticEmbeddings=async(settings,input)=>{embeddings++;return{vectors:(Array.isArray(input)?input:[input]).map(()=>[1,0]),dimensions:2}};
    try{
      const settings={...readSettingsSnapshot(),baseUrl:${JSON.stringify(origin)},semanticThreshold:0};
      const requests=[chat,structuredClone(chat),other].map(target=>prepareSemanticSources(target,settings));
      document.querySelector('#semanticSearchEnabled').click();
      release();
      const sources=await Promise.all(requests);
      return{sources:sources.map(items=>items.length),embeddings,writes,status:semanticSearchStatusSnapshot().status};
    }finally{state.chats=state.chats.filter(item=>item!==other);idbAllSemanticChunks=original.read;idbPutSemanticChunk=original.write;requestSemanticEmbeddings=original.embed}
  })()`);
  assert.deepEqual(concurrent,{sources:[0,0,1],embeddings:2,writes:1,status:'disabled'},'toggle must cancel only its chat, including cloned request snapshots');
}

if(process.argv[1]===fileURLToPath(import.meta.url))await runSuite();
