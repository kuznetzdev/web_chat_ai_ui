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
