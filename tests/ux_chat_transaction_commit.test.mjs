import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../src/db.js',import.meta.url),'utf8');
const functions=source.slice(source.indexOf('async function idbRequest('),source.indexOf('function idbGet(',source.indexOf('async function idbRequest(')));
function setup({abort=false}={}){
  const records=new Map();
  let finish=null;
  const db={
    transaction(store,mode){
      const tx={
        oncomplete:null,onabort:null,onerror:null,error:null,
        objectStore:()=>({
          put(value){
            const req={result:value};
            queueMicrotask(()=>{req.onsuccess?.();if(abort){tx.error=new Error('transaction rolled back');tx.onabort?.();}else{finish=()=>{records.set(value.key||value.id,structuredClone(value));tx.oncomplete?.()};}});
            return req;
          },
        }),
      };
      return tx;
    },
  };
  const ctx=vm.createContext({
    state:{storage:{db,enabled:true}},
    isRecoverableDbError:()=>false,
    reconnectStorageDb:async()=>{throw Error('no reconnect')},
    invalidateStorageDb:()=>{},
  });
  vm.runInContext(functions,ctx);
  return {ctx,records,get finish(){return finish},put:value=>vm.runInContext('idbPut',ctx)('meta',value)};
}
test('write completion is delayed until transaction.oncomplete',async()=>{
  const app=setup();
  let settled=false;
  const pending=app.put({key:'app',currentChatId:'B'}).then(()=>{settled=true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(settled,false,'request success must not count as durable commit');
  assert.equal(app.records.size,0);
  assert.equal(typeof app.finish,'function');
  app.finish();
  await pending;
  assert.equal(settled,true);
  assert.equal(app.records.get('app').currentChatId,'B');
});
test('an abort after request.onsuccess rejects the write',async()=>{
  const app=setup({abort:true});
  await assert.rejects(app.put({key:'app'}),/rolled back/);
  assert.equal(app.records.size,0);
});

function workspaceTransactionHarness(){
  const stores={meta:new Map([['app',{key:'app',currentChatId:'old'}]]),chats:new Map([['old',{id:'old',messages:[{id:'m1',content:'original'}]}]])};
  let abortNext=false;
  const fakeDb={
    transaction(names,mode){
      assert.equal(mode,'readwrite');
      const staged=Object.fromEntries(names.map(name=>[name,new Map(stores[name])]));
      const tx={
        oncomplete:null,onabort:null,onerror:null,error:null,
        objectStore(name){
          assert.ok(staged[name]);
          return{
            put(record){staged[name].set(record.key||record.id,structuredClone(record));return{}},
            delete(id){staged[name].delete(id);return{}},
          };
        },
      };
      queueMicrotask(()=>{
        if(abortNext){
          abortNext=false;
          tx.error=new Error('synthetic abort after requests queued');
          tx.onabort?.();
        }else{
          for(const name of names)stores[name]=staged[name];
          tx.oncomplete?.();
        }
      });
      return tx;
    },
  };
  const a=source.indexOf('async function persistChatCreationAtomically(');
  const b=source.indexOf('\nasync function persistProjectDeletion(',a);
  const w=source.indexOf('function waitForTransaction(');
  const we=source.indexOf('\nfunction ',w+10);
  assert.ok(a>=0&&b>a&&w>=0&&we>w);
  const state={storage:{enabled:true},currentChatId:'old'};
  const ctx=vm.createContext({
    state,META_STORE:'meta',CHAT_STORE:'chats',
    documentStoreNames:()=>['docs','docSections','docIndex','docLinks'],
    enqueueScopedDocumentDeletion:()=>{},
    currentAppMetaRecord:()=>({key:'app',currentChatId:state.currentChatId,activeProjectId:'inbox',currentProfileId:'A'}),
    sanitizeSettingsForStorage:value=>value,
    clone:structuredClone,
    idbPut:async()=>{throw new Error('unexpected independent write')},
    idbTransaction:async(names,mode,work)=>work(fakeDb.transaction(names,mode)),
  });
  vm.runInContext(source.slice(w,we)+'\n'+source.slice(a,b),ctx);
  return{
    stores,abort:()=>{abortNext=true},
    create:(chat,opts)=>ctx.persistChatCreationAtomically(chat,opts),
    remove:(ids,opts)=>ctx.persistChatDeletionAtomically(ids,opts),
  };
}
test('creation transaction commits chat, recipient and metadata together for reinitialization',async()=>{
  const app=workspaceTransactionHarness();
  const chat={id:'copy-B',connectionProfileId:'B',projectId:'other',agentId:'agent-b',
    settings:{modelId:'mb',temperature:0.3},messages:[{id:'m2',content:'history B'}]};
  const outgoing={id:'old',messages:[{id:'m1',content:'original'}],draft:{text:'unsaved composer draft'}};
  app.abort();
  await assert.rejects(app.create(chat,{switchTo:true,previousChat:outgoing}),/synthetic abort/);
  assert.equal(app.stores.chats.has('copy-B'),false);
  assert.equal(app.stores.meta.get('app').currentChatId,'old');
  await app.create(chat,{switchTo:true,previousChat:outgoing});
  assert.equal(app.stores.chats.get('old').draft.text,'unsaved composer draft');
  const reloadedChat=app.stores.chats.get(app.stores.meta.get('app').currentChatId);
  assert.equal(reloadedChat.id,'copy-B');
  assert.equal(reloadedChat.connectionProfileId,'B');
  assert.equal(reloadedChat.messages[0].content,'history B');
  assert.equal(app.stores.meta.get('app').currentProfileId,'B');
  assert.equal(app.stores.meta.get('app').activeProjectId,'other');
  assert.equal(app.stores.meta.get('app').settings.modelId,'mb');
});
test('deletion abort rolls back all removals and replacement active chat',async()=>{
  const app=workspaceTransactionHarness();
  const fallback={id:'fallback',connectionProfileId:'A',projectId:'inbox',messages:[],settings:{}};
  app.abort();
  await assert.rejects(app.remove(['old'],{currentChatId:'fallback',currentChat:fallback,fallbackChat:fallback}),/synthetic abort/);
  assert.equal(app.stores.chats.has('old'),true);
  assert.equal(app.stores.chats.has('fallback'),false);
  assert.equal(app.stores.meta.get('app').currentChatId,'old');
  await app.remove(['old'],{currentChatId:'fallback',currentChat:fallback,fallbackChat:fallback});
  assert.equal(app.stores.chats.has('old'),false);
  assert.equal(app.stores.chats.has('fallback'),true);
  assert.equal(app.stores.meta.get('app').currentChatId,'fallback');
});
