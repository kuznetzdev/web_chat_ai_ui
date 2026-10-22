import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../src/app_state.js',import.meta.url),'utf8');
function part(begin,end){
  const a=source.indexOf(begin),b=source.indexOf(end,a+begin.length);
  assert.ok(a>=0&&b>a,'section '+begin+' exists');
  return source.slice(a,b);
}
const code=[
  part('const chatMutationLock={busy:false};','\nfunction cleanTitleInput('),
  part('async function renameChat(','\nfunction uniqueExistingChatIds('),
  part('function uniqueExistingChatIds(','\nasync function deleteChat('),
  part('const pendingChatClearIds=new Set();','\nfunction cloneChatMessagesWithIdMap('),
  part('function cloneChatMessagesWithIdMap(','\nasync function togglePinChat('),
  part('async function togglePinChat(','\nfunction resolveNameConflict('),
  part('function resolveNameConflict(','\nasync function moveChat('),
  part('async function moveChat(','\nlet _chatMenuRepositionCleanup='),
].join('\n');
function deferred(){
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no});
  return {promise,resolve,reject};
}
function harness(){
  let nextId=1,willFail=false,createGate=null,renameGate=null;
  const state={
    storage:{loading:false,enabled:true},
    chats:[
      {id:'A',title:'Chat A',projectId:'inbox',connectionProfileId:'A',agentId:'',settings:{modelId:'ma'},messages:[{id:'a1',content:'from A'}],compact:{summary:''}},
      {id:'B',title:'Chat B',projectId:'project-b',connectionProfileId:'B',agentId:'',settings:{modelId:'mb'},messages:[{id:'b1',content:'from B'}],compact:{summary:''}}
    ],currentChatId:'A',currentProfileId:'A',activeProjectId:'inbox',
    projects:[{id:'inbox'},{id:'project-b'}],profiles:[{id:'A'},{id:'B'}],
  };
  const notices=[],stored=new Map(state.chats.map(chat=>[chat.id,structuredClone(chat)]));
  const activeRequests=new Map(),stopped=[];
  let meta={currentChatId:'A',currentProfileId:'A'};
  const api={
    state,notices,stored,activeRequests,stopped,get meta(){return meta},
    failNext(){willFail=true},gateCreate(g){createGate=g},gatePersist(g){renameGate=g},
    call:(fn,...args)=>vm.runInContext(fn,ctx)(...args)
  };
  const commit=async(task)=>{
    if(willFail){willFail=false;throw Error('simulated IndexedDB abort')}
    task();
  };
  const ctx=vm.createContext({
    state,dom:{messageInput:{value:''}},
    toast:(...args)=>notices.push(args),
    console:{warn:()=>{}},
    getChat:id=>state.chats.find(chat=>chat.id===id)||null,
    getCurrentChat:()=>state.chats.find(chat=>chat.id===state.currentChatId)||null,
    isConnectionProfileViewMode:()=>true,
    requestConnectionProfileClose:async()=>true,
    saveSettingsToCurrentChat:()=>{},
    saveDraft:()=>{},
    syncActiveAgentForCurrentChat:()=>{state.activeAgentId=state.chats.find(chat=>chat.id===state.currentChatId)?.agentId||''},
    syncCurrentChatConnection:()=>{state.currentProfileId=state.chats.find(chat=>chat.id===state.currentChatId)?.connectionProfileId||''},
    applySettings:()=>{},resetWebSearchStatus:()=>{},restoreDraft:()=>{},
    renderAll:()=>{},renderChatList:()=>{},updateCurrentHeader:()=>{},
    clone:structuredClone,uid:()=>String(nextId++),nowIso:()=>new Date(0).toISOString(),
    createEmptyChat:()=>({id:'new-'+nextId++,title:'New',projectId:'inbox',connectionProfileId:'A',agentId:'',messages:[],settings:{}}),
    persistChatCreationAtomically:async(chat,{switchTo})=>{
      if(createGate)await createGate.promise;
      await commit(()=>{stored.set(chat.id,structuredClone(chat));if(switchTo)meta={currentChatId:chat.id,currentProfileId:chat.connectionProfileId}});
    },
    persistChatDeletionAtomically:async(ids,{currentChatId,fallbackChat,currentChat})=>commit(()=>{
      for(const id of ids)stored.delete(id);
      if(fallbackChat)stored.set(fallbackChat.id,structuredClone(fallbackChat));
      meta={currentChatId,currentProfileId:currentChat?.connectionProfileId||''};
    }),
    persistChatProjectMoveAtomically:async(chat,projectId)=>commit(()=>{stored.set(chat.id,structuredClone(chat));meta={...meta,activeProjectId:projectId}}),
    persistChatMovesAtomically:async(chats,projectId)=>commit(()=>{for(const chat of chats)stored.set(chat.id,structuredClone(chat));meta={...meta,activeProjectId:projectId}}),
    persistChat:async(chat,{onCommitted}={})=>{
      if(renameGate)await renameGate.promise;
      return commit(()=>{stored.set(chat.id,structuredClone(chat));onCommitted?.()});
    },
    persistMeta:async()=>commit(()=>{meta={currentChatId:state.currentChatId,currentProfileId:state.currentProfileId}}),
    activeRequests,stopAssistantRequest:async id=>{stopped.push(id);activeRequests.delete(id)},
    chatDrafts:new Map(),forgetWebSearchStatus:()=>{},
    confirmDialog:async()=>true,
    markChatSearchDirty:()=>{},rebuildChatSearchText:()=>{},
    normalizeChatDraft:()=>({text:''}),
    cloneChatMessagesWithIdMap:()=>({messages:[],idMap:new Map()}),
    remapCopiedCompact:()=>({summary:''}),
    projectName:id=>id,emptyProjectIndex:id=>({projectId:id}),
    getOperationMode:()=> 'chat',reportPersistFailure:()=>{},
  });
  vm.runInContext(code,ctx);
  return api;
}

test('double new chat click never creates duplicate records',async()=>{
  const app=harness(),gate=deferred();app.gateCreate(gate);
  const first=app.call('createChat');
  await Promise.resolve();
  const second=await app.call('createChat');
  assert.equal(second,null);
  gate.resolve();
  const created=await first;
  assert.equal(app.state.chats.filter(c=>c.id===created.id).length,1);
  assert.equal(app.stored.size,3);
  assert.equal(app.meta.currentChatId,created.id);
});

test('a duplicate and deletion cannot overlap',async()=>{
  const app=harness(),gate=deferred();app.gateCreate(gate);
  const first=app.call('duplicateChat','B');
  await Promise.resolve();
  const removed=await app.call('deleteChats',['B']);
  assert.equal(removed.deleted,0);
  assert.equal(removed.cancelled,true);
  gate.resolve();
  const copy=await first;
  assert.ok(copy);
  assert.equal(app.stored.has('B'),true);
  assert.equal(app.state.currentProfileId,'B');
  assert.equal(app.meta.currentProfileId,'B');
  assert.equal(app.state.currentChatId,copy.id);
});

test('two simultaneous deletes remove at most once',async()=>{
  const app=harness(),gate=deferred();
  app.gatePersist(null);
  const original=app.call('deleteChats',['A']);
  const again=await app.call('deleteChats',['A']);
  assert.equal(again.deleted,0);
  assert.equal(again.cancelled,true);
  const result=await original;
  assert.equal(result.deleted,1);
  assert.equal(app.stored.has('A'),false);
  assert.equal(app.state.currentChatId,'B');
});

test('create and delete failures preserve selected chat and stored records',async()=>{
  const app=harness();
  app.failNext();
  assert.equal(await app.call('createChat'),null);
  assert.deepEqual([...app.stored.keys()],['A','B']);
  assert.equal(app.state.currentChatId,'A');
  app.failNext();
  const result=await app.call('deleteChats',['A']);
  assert.equal(result.deleted,0);
  assert.equal(app.state.currentChatId,'A');
  assert.equal(app.stored.has('A'),true);
});

test('rename and pin show no optimistic success before commit',async()=>{
  const app=harness(),gate=deferred();
  app.gatePersist(gate);
  const renaming=app.call('renameChat','A','Renamed');
  await Promise.resolve();
  assert.equal(app.state.chats[0].title,'Chat A');
  gate.resolve();
  assert.equal(await renaming,true);
  assert.equal(app.stored.get('A').title,'Renamed');
  app.gatePersist(null);
  app.failNext();
  assert.equal(await app.call('togglePinChat','A'),false);
  assert.equal(app.state.chats[0].pinned,undefined);
  assert.equal(app.stored.get('A').pinned,undefined);
});

test('move failure preserves old project; successful move updates active project atomically',async()=>{
  const app=harness();
  app.failNext();
  assert.equal(await app.call('moveChat','A','project-b'),false);
  assert.equal(app.state.chats[0].projectId,'inbox');
  assert.equal(app.stored.get('A').projectId,'inbox');
  assert.equal(await app.call('moveChat','A','project-b'),true);
  assert.equal(app.state.activeProjectId,'project-b');
  assert.equal(app.stored.get('A').projectId,'project-b');
  assert.equal(app.meta.activeProjectId,'project-b');
});

test('failed selection restores previous active chat and profile',async()=>{
  const app=harness();
  app.failNext();
  app.call('setCurrentChat','B');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(app.state.currentChatId,'A');
  assert.equal(app.state.currentProfileId,'A');
  assert.equal(app.meta.currentChatId,'A');
  assert.ok(app.notices.some(n=>n[1]==='error'));
});

test('bulk move and project copy are rollback-safe',async()=>{
  const app=harness();
  app.failNext();
  const copy=await app.call('copyChat','B','inbox');
  assert.equal(copy,null);
  assert.equal(app.stored.size,2);
  assert.equal(app.state.chats.length,2);
  assert.equal(app.stored.get('B').messages[0].content,'from B');
  app.failNext();
  const failed=await app.call('moveChats',['A'],'project-b');
  assert.equal(failed.moved,0);
  assert.equal(app.state.chats[0].projectId,'inbox');
  assert.equal(app.stored.get('A').projectId,'inbox');
  const good=await app.call('moveChats',['A'],'project-b');
  assert.equal(good.moved,1);
  assert.equal(app.state.chats[0].projectId,'project-b');
  assert.equal(app.stored.get('A').projectId,'project-b');
  assert.equal(app.meta.activeProjectId,'project-b');
});

test('second duplication waits out an unfinished copy without creating an extra chat',async()=>{
  const app=harness(),gate=deferred();
  app.gateCreate(gate);
  const first=app.call('duplicateChat','B');
  await Promise.resolve();
  const second=await app.call('duplicateChat','B');
  assert.equal(second,null);
  gate.resolve();
  const saved=await first;
  assert.ok(saved);
  assert.equal(app.state.chats.filter(c=>c.id===saved.id).length,1);
  assert.equal(app.stored.size,3);
});

test('deletion failure after stopping active generation preserves original history',async()=>{
  const app=harness();
  app.activeRequests.set('A',{aborting:false});
  app.failNext();
  const result=await app.call('deleteChats',['A']);
  assert.equal(result.deleted,0);
  assert.deepEqual(app.stopped,['A']);
  assert.equal(app.activeRequests.has('A'),false);
  assert.equal(app.state.currentChatId,'A');
  assert.equal(app.state.chats[0].messages[0].content,'from A');
  assert.equal(app.stored.get('A').messages[0].content,'from A');
});

test('chat clearing does not lose history on aborted storage transaction',async()=>{
  const app=harness();
  app.failNext();
  assert.equal(await app.call('clearCurrentChat'),false);
  assert.equal(app.state.chats[0].messages[0].content,'from A');
  assert.equal(app.stored.get('A').messages[0].content,'from A');
  app.activeRequests.set('A',{aborting:false});
  assert.equal(await app.call('clearCurrentChat'),false);
  assert.equal(app.state.chats[0].messages.length,1);
});
