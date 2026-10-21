import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const views=readFileSync(new URL('../src/app_views.js',import.meta.url),'utf8');
const stateSource=readFileSync(new URL('../src/app_state.js',import.meta.url),'utf8');
const dbSource=readFileSync(new URL('../src/db.js',import.meta.url),'utf8');

function between(text,first,last){
  const start=text.indexOf(first);
  const end=text.indexOf(last,start+first.length);
  assert.ok(start>=0&&end>start,'missing production section '+first);
  return text.slice(start,end);
}
const forkCode=between(views,'async function forkFromMessage(','\n// =============================================================================');
const creationCode=between(dbSource,'async function persistChatCreationAtomically(','\nasync function persistChatDeletionAtomically(');
const transactionWait=dbSource.match(/^function waitForTransaction\(.*$/m)?.[0];
const existingChatIds=stateSource.match(/^function uniqueExistingChatIds\(.*$/m)?.[0];
const deletionCode=between(stateSource,'async function deleteChats(','\nasync function deleteChat(');
assert.ok(transactionWait&&existingChatIds);
const runtimeCode=[transactionWait,creationCode,existingChatIds,deletionCode,forkCode].join('\n');

function deferred(){
  let resolve;
  const promise=new Promise(ok=>{resolve=ok});
  return {promise,resolve};
}

function harness({durable=true}={}){
  let sequence=0;
  const sourceA={
    id:'A',title:'Chat A',projectId:'inbox',connectionProfileId:'profile-A',agentId:'agent-A',
    settings:{modelId:'model-A'},messages:[{id:'a1',role:'user',content:'History A'}],draft:{text:''},
    compact:{summary:''}
  };
  const sourceB={
    id:'B',title:'Chat B',projectId:'project-B',connectionProfileId:'profile-B',agentId:'agent-B',
    settings:{modelId:'model-B',temperature:0.7},
    messages:[
      {id:'b1',role:'user',content:'History B1',attachments:[{id:'file-1',name:'info.txt'}]},
      {id:'b2',role:'assistant',content:'History B2'},
      {id:'b3',role:'user',content:'History B3'},
    ],
    draft:{text:'original B'},compact:{summary:'no copy',throughMessageId:'b1'}
  };
  const state={
    storage:{loading:false,enabled:durable},chats:[sourceA,sourceB],
    currentChatId:'A',currentProfileId:'profile-A',activeProjectId:'inbox',activeAgentId:'agent-A',
    profiles:[{id:'profile-A'},{id:'profile-B'}],projects:[{id:'inbox'},{id:'project-B'}]
  };
  const records={
    chats:new Map([[sourceA.id,structuredClone(sourceA)],[sourceB.id,structuredClone(sourceB)]]),
    meta:new Map([['app',{key:'app',currentChatId:'A',currentProfileId:'profile-A',activeProjectId:'inbox',activeAgentId:'agent-A'}]])
  };
  const notices=[];
  const metrics={renders:0,transactions:0,standaloneSaves:0,connectionSyncs:0};
  const chatMutationLock={busy:false};
  let gate=null;
  let deletionGate=null;
  let nextAbort=false;

  async function idbTransaction(names,mode,callback){
    assert.equal(mode,'readwrite');
    assert.deepEqual([...names],['meta','chats']);
    metrics.transactions++;
    const staged=Object.fromEntries(names.map(name=>[name,new Map(records[name])]));
    const tx={
      error:null,oncomplete:null,onabort:null,onerror:null,
      objectStore(name){
        assert.ok(staged[name],'transaction should own the store');
        return {
          put(value){staged[name].set(value.key||value.id,structuredClone(value));return{}},
          delete(id){staged[name].delete(id);return{}}
        };
      }
    };
    const completion=callback(tx);
    if(gate)await gate.promise;
    if(nextAbort){
      nextAbort=false;
      tx.error=new Error('transaction aborted after queued writes');
      tx.onabort?.();
    }else{
      for(const name of names)records[name]=staged[name];
      tx.oncomplete?.();
    }
    return completion;
  }

  const ctx=vm.createContext({
    state,chatMutationLock,
    META_STORE:'meta',CHAT_STORE:'chats',clone:structuredClone,
    nowIso:()=>new Date(0).toISOString(),
    uid:prefix=>prefix+'-'+(++sequence),
    currentAppMetaRecord:()=>({...records.meta.get('app')}),
    sanitizeSettingsForStorage:settings=>structuredClone(settings||{}),
    idbTransaction,
    idbPut:async()=>{metrics.standaloneSaves++;throw Error('unexpected standalone write')},
    persistChat:async()=>{metrics.standaloneSaves++;throw Error('fork must use one atomic write')},
    persistMeta:async()=>{metrics.standaloneSaves++;throw Error('fork must use one atomic write')},
    getChat:id=>state.chats.find(chat=>chat.id===id)||null,
    getCurrentChat:()=>state.chats.find(chat=>chat.id===state.currentChatId)||null,
    findMessageInChats:id=>{
      for(const chat of state.chats){
        const index=chat.messages.findIndex(message=>message.id===id);
        if(index!==-1)return {chat,index,message:chat.messages[index]};
      }
      return null;
    },
    isBusy:()=>false,
    isConnectionProfileViewMode:()=>true,
    requestConnectionProfileClose:async()=>true,
    saveDraft:id=>{
      const chat=state.chats.find(item=>item.id===id);
      if(chat)chat.draft={text:'unsaved composer from A'};
    },
    syncActiveAgentForCurrentChat:()=>{
      state.activeAgentId=state.chats.find(c=>c.id===state.currentChatId)?.agentId||'';
    },
    syncCurrentChatConnection:()=>{
      const target=state.chats.find(c=>c.id===state.currentChatId);
      state.currentProfileId=state.profiles.some(p=>p.id===target?.connectionProfileId)?target.connectionProfileId:'';
      metrics.connectionSyncs++;
    },
    applySettings:()=>{},restoreDraft:()=>{},resetWebSearchStatus:()=>{},
    renderAll:()=>{metrics.renders++},
    toast:(...args)=>notices.push(args),
    console:{warn:()=>{}},
    normalizeChatDraft:()=>({text:'',pendingFiles:[]}),
    rebuildChatSearchText:()=>{},
    activeRequests:new Map(),
    stopAssistantRequest:async()=>{},
    chatDrafts:new Map(),
    forgetWebSearchStatus:()=>{},
    confirmDialog:async()=>true,
    createEmptyChat:()=>({id:'fallback',projectId:'inbox',messages:[],settings:{}}),
    persistChatDeletionAtomically:async ids=>{
      if(deletionGate)await deletionGate.promise;
      for(const id of ids)records.chats.delete(id);
    }
  });
  vm.runInContext(runtimeCode,ctx);
  return{
    state,records,metrics,notices,chatMutationLock,
    fork:id=>ctx.forkFromMessage(id),
    remove:ids=>ctx.deleteChats(ids),
    gate:next=>{gate=next},
    deleteGate:next=>{deletionGate=next},
    abort:()=>{nextAbort=true},
  };
}

test('branch is invisible until atomic commit and restores correct recipient, project, agent and truncated messages',async()=>{
  const app=harness();
  const original=structuredClone(app.state.chats.find(chat=>chat.id==='B'));
  const hold=deferred();
  app.gate(hold);
  const pending=app.fork('b2');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(app.metrics.transactions,1);
  assert.equal(app.chatMutationLock.busy,true);
  assert.equal(app.state.chats.length,2,'no branch before commit');
  assert.equal(app.state.currentChatId,'A');
  assert.equal(app.records.chats.size,2);
  assert.equal(app.notices.some(n=>n[1]==='success'),false);
  hold.resolve();
  const fork=await pending;
  assert.ok(fork);
  assert.equal(app.state.currentChatId,fork.id);
  assert.equal(app.state.activeProjectId,'project-B');
  assert.equal(app.state.currentProfileId,'profile-B');
  assert.equal(app.state.activeAgentId,'agent-B');
  assert.equal(app.metrics.connectionSyncs,1);
  assert.deepEqual(fork.messages.map(m=>m.content),['History B1','History B2']);
  assert.equal(fork.messages.length,2);
  assert.notEqual(fork.messages[0].id,'b1');
  assert.notEqual(fork.messages[1].id,'b2');
  assert.notEqual(fork.messages[0].attachments[0].id,'file-1');
  assert.equal(fork.compact.summary,'');
  assert.equal(fork.draft.text,'');
  assert.deepEqual(app.state.chats.find(c=>c.id==='B'),original,'source chat must remain intact');
  const meta=app.records.meta.get('app');
  assert.equal(meta.currentChatId,fork.id);
  assert.equal(meta.currentProfileId,'profile-B');
  assert.equal(meta.activeProjectId,'project-B');
  assert.equal(meta.activeAgentId,'agent-B');
  assert.equal(meta.settings.modelId,'model-B');
  assert.equal(app.records.chats.get(fork.id).messages.length,2);
  assert.equal(app.records.chats.get('A').draft.text,'unsaved composer from A');
  const restored=app.records.chats.get(meta.currentChatId);
  assert.equal(restored.connectionProfileId,meta.currentProfileId);
  assert.equal(restored.messages[1].content,'History B2');
  assert.equal(app.metrics.standaloneSaves,0);
  assert.equal(app.chatMutationLock.busy,false);
  assert.ok(app.notices.some(n=>n[1]==='success'));
});

test('IndexedDB failure or abort preserves active chat, messages and original profile; no success toast',async()=>{
  const app=harness();
  const original=structuredClone(app.state.chats.find(chat=>chat.id==='B'));
  app.abort();
  const result=await app.fork('b2');
  assert.equal(result,null);
  assert.equal(app.state.chats.length,2);
  assert.equal(app.state.currentChatId,'A');
  assert.equal(app.state.currentProfileId,'profile-A');
  assert.equal(app.state.activeAgentId,'agent-A');
  assert.equal(app.state.activeProjectId,'inbox');
  assert.deepEqual(app.state.chats.find(c=>c.id==='B'),original);
  assert.equal(app.records.chats.size,2);
  assert.equal(app.records.meta.get('app').currentChatId,'A');
  assert.equal(app.metrics.renders,0);
  assert.ok(app.notices.some(n=>n[1]==='error'));
  assert.equal(app.notices.some(n=>n[1]==='success'),false);
  assert.equal(app.chatMutationLock.busy,false);
});

test('competing delete and duplicate fork cannot pass the active mutation lock',async()=>{
  const app=harness(),hold=deferred();
  app.gate(hold);
  const pending=app.fork('b2');
  await new Promise(resolve=>setImmediate(resolve));
  const deletion=await app.remove(['B']);
  assert.equal(deletion.deleted,0);
  assert.equal(deletion.cancelled,true);
  assert.ok(app.records.chats.has('B'));
  hold.resolve();
  assert.ok(await pending);
  assert.ok(app.records.chats.has('B'));
  assert.equal(app.records.chats.size,3);

  const other=harness(),deletionHold=deferred();
  other.deleteGate(deletionHold);
  const removing=other.remove(['B']);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(other.chatMutationLock.busy,true);
  assert.equal(await other.fork('b2'),null);
  assert.equal(other.state.chats.length,2);
  deletionHold.resolve();
  const removed=await removing;
  assert.equal(removed.deleted,1);
  assert.equal(other.state.chats.some(c=>c.id==='B'),false);
  assert.equal(other.records.chats.has('B'),false);
  assert.equal(other.chatMutationLock.busy,false);
});

test('memory-only fork states explicitly that it cannot survive reload',async()=>{
  const app=harness({durable:false});
  const result=await app.fork('b1');
  assert.ok(result);
  assert.equal(app.state.chats.length,3);
  assert.equal(app.metrics.transactions,0);
  assert.equal(app.records.chats.size,2);
  assert.equal(app.notices.some(n=>n[1]==='success'),false);
  assert.ok(app.notices.some(n=>n[1]==='warn'&&/сеанс|перезапуска/i.test(n[0])));
});
