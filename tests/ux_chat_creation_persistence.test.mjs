import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const stateSource=await readFile(new URL('../src/app_state.js',import.meta.url),'utf8');
const dbSource=await readFile(new URL('../src/db.js',import.meta.url),'utf8');
const connectionSource=await readFile(new URL('../src/app_connections.js',import.meta.url),'utf8');

function section(text,start,end){
  const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,'Missing source section '+start);
  return text.slice(a,b);
}
const createSource=section(stateSource,'async function createChat(','\nfunction cleanTitleInput(');
const duplicateSource=section(stateSource,'async function duplicateChat(','\nasync function togglePinChat(');

function scenario({enabled=true,persist=async()=>{}}={}){
  const existing={id:'old',title:'Original',projectId:'inbox',messages:[],compact:{summary:''},settings:{}};
  const state={storage:{loading:false,enabled},chats:[existing],currentChatId:'old',activeProjectId:'inbox',currentProfileId:'A',profiles:[{id:'A'},{id:'B'}]};
  const notifications=[];
  let rendered=0;
  const context=vm.createContext({
    state,
    chatMutationLock:{busy:false},
    isConnectionProfileViewMode:()=>true,
    requestConnectionProfileClose:async()=>true,
    saveSettingsToCurrentChat:()=>{},
    saveDraft:()=>{},
    createEmptyChat:()=>({id:'new',projectId:'inbox',agentId:'',settings:{},messages:[]}),
    syncActiveAgentForCurrentChat:()=>{},
    syncCurrentChatConnection:()=>{const chat=state.chats.find(c=>c.id===state.currentChatId);state.currentProfileId=state.profiles?.some(p=>p.id===chat?.connectionProfileId)?chat.connectionProfileId:'';},
    applySettings:()=>{},
    resetWebSearchStatus:()=>{},
    restoreDraft:()=>{},
    renderAll:()=>{rendered++},
    persistChatCreationAtomically:persist,
    persistChat:async()=>{},
    persistMeta:async()=>{},
    toast:(...args)=>notifications.push(args),
    console:{warn:()=>{}},
    getChat:id=>state.chats.find(chat=>chat.id===id),
    getCurrentChat:()=>state.chats.find(chat=>chat.id===state.currentChatId)||null,
    clone:obj=>JSON.parse(JSON.stringify(obj)),
    uid:()=> 'copy',
    nowIso:()=> '2026-10-21T00:00:00.000Z',
    cloneChatMessagesWithIdMap:messages=>({messages:(messages||[]).map(m=>({...m,id:'copy-'+m.id})),idMap:new Map((messages||[]).map(m=>[m.id,'copy-'+m.id]))}),
    remapCopiedCompact:()=>({summary:''}),
    normalizeChatDraft:()=>({text:''}),
    rebuildChatSearchText:()=>{},
  });
  vm.runInContext(createSource+'\n'+duplicateSource,context);
  return {state,notifications,get rendered(){return rendered},create:opts=>vm.runInContext('createChat',context)(opts),duplicate:id=>vm.runInContext('duplicateChat',context)(id)};
}

test('failed create leaves previous chat selected and does not announce success',async()=>{
  const app=scenario({persist:async()=>{throw Error('disk full')}});
  const result=await app.create();
  assert.equal(result,null);
  assert.deepEqual(app.state.chats.map(x=>x.id),['old']);
  assert.equal(app.state.currentChatId,'old');
  assert.equal(app.rendered,0);
  assert.ok(app.notifications.some(x=>x[1]==='error'));
});

test('create waits for storage confirmation before showing new chat',async()=>{
  let release;
  const app=scenario({persist:()=>new Promise(resolve=>{release=resolve})});
  const pending=app.create();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof release,'function');
  assert.deepEqual(app.state.chats.map(x=>x.id),['old']);
  assert.equal(app.state.currentChatId,'old');
  release();
  const chat=await pending;
  assert.equal(chat.id,'new');
  assert.deepEqual(app.state.chats.map(x=>x.id),['new','old']);
  assert.equal(app.state.currentChatId,'new');
});

test('failed duplication preserves original list and does not announce success',async()=>{
  const app=scenario({persist:async()=>{throw Error('quota')}});
  const result=await app.duplicate('old');
  assert.equal(result,null);
  assert.deepEqual(app.state.chats.map(x=>x.id),['old']);
  assert.equal(app.state.currentChatId,'old');
  assert.ok(app.notifications.some(x=>x[1]==='error'));
  assert.equal(app.notifications.some(x=>x[1]==='success'),false);
});

test('memory-only create and duplicate disclose non-durable state',async()=>{
  let calls=0;
  const app=scenario({enabled:false,persist:async()=>{calls++}});
  await app.create();
  await app.duplicate('old');
  assert.equal(calls,0);
  assert.equal(app.state.chats.length,3);
  assert.ok(app.notifications.filter(x=>x[1]==='warn'&&/сеанс|не сохранятся/i.test(x[0])).length>=2);
  assert.equal(app.notifications.some(x=>x[1]==='success'),false);
});

test('duplicating chat B while A is selected synchronizes recipient without rewriting source binding',async()=>{
  const app=scenario();
  app.state.chats[0].connectionProfileId='A';
  app.state.chats.push({id:'other',title:'Chat B',projectId:'other-project',
    connectionProfileId:'B',messages:[{id:'msg-b',content:'B history'}],
    compact:{summary:''},settings:{baseUrl:'https://server-b.example/v1',modelId:'model-b'}});
  const copy=await app.duplicate('other');
  assert.equal(app.state.currentChatId,copy.id);
  assert.equal(copy.connectionProfileId,'B');
  assert.equal(app.state.currentProfileId,'B','active profile must switch to B');
  assert.equal(app.state.activeProjectId,'other-project');
  assert.equal(copy.messages[0].content,'B history');
  assert.equal(copy.messages[0].id,'copy-msg-b');
  assert.equal(app.state.chats.find(c=>c.id==='old').connectionProfileId,'A');
  assert.equal(app.state.chats.find(c=>c.id==='other').connectionProfileId,'B');
});

test('created active chat and metadata commit in one IndexedDB transaction',async()=>{
  const a=dbSource.indexOf('async function persistChatCreationAtomically(');
  const b=dbSource.indexOf('\nasync function persistChatDeletionAtomically(',a);
  assert.ok(a>=0&&b>a,'creation transaction must exist');
  const writes=[];
  const ctx=vm.createContext({
    state:{storage:{enabled:true},currentChatId:'old',activeAgentId:'old-agent',activeProjectId:'inbox'},
    META_STORE:'meta',CHAT_STORE:'chats',
    currentAppMetaRecord:()=>({key:'app',currentChatId:'old',activeAgentId:'old-agent',activeProjectId:'inbox'}),
    sanitizeSettingsForStorage:v=>v,
    clone:v=>JSON.parse(JSON.stringify(v)),
    idbPut:async()=>{throw Error('do not split active writes')},
    waitForTransaction:()=>Promise.resolve(),
    idbTransaction:async(stores,mode,callback)=>{
      writes.push({stores:Array.from(stores),mode});
      return callback({objectStore:name=>({put:value=>writes.push({name,value})})});
    },
  });
  vm.runInContext(dbSource.slice(a,b),ctx);
  ctx.newChat={id:'new',agentId:'agent-x',connectionProfileId:'B',projectId:'other',settings:{temperature:0.4}};
  await vm.runInContext('persistChatCreationAtomically(newChat,{switchTo:true})',ctx);
  assert.equal(writes[0].mode,'readwrite');
  assert.deepEqual(writes[0].stores,['meta','chats']);
  assert.equal(writes.find(x=>x.name==='chats').value.id,'new');
  const meta=writes.find(x=>x.name==='meta').value;
  assert.equal(meta.currentChatId,'new');
  assert.equal(meta.activeAgentId,'agent-x');
  assert.equal(meta.currentProfileId,'B');
  assert.equal(meta.activeProjectId,'other');
  assert.equal(meta.settings.temperature,0.4);
});

function requestBinding(app,chatId){
  const a=connectionSource.indexOf('function resolveRequestConnection(');
  const b=connectionSource.indexOf('\nfunction ',a+10);
  assert.ok(a>=0&&b>a);
  const ctx=vm.createContext({
    state:app.state,
    getChat:id=>app.state.chats.find(chat=>chat.id===id)||null,
    normalizeConnectionBaseUrl:value=>String(value).endsWith('/')?String(value).slice(0,-1):String(value),
    connectionKeyForProfile:()=>'',connectionAuthRevision:()=> 'v1',
  });
  vm.runInContext(connectionSource.slice(a,b),ctx);
  return ctx.resolveRequestConnection({chatId,strict:true});
}
test('request recipient uses copied chat binding rather than previously active A',async()=>{
  const app=scenario();
  app.state.chats[0].connectionProfileId='A';
  app.state.profiles=[
    {id:'A',baseUrl:'https://server-a.example/v1',authMode:'none'},
    {id:'B',baseUrl:'https://server-b.example/v1',authMode:'none'},
  ];
  app.state.chats.push({id:'source-b',title:'B',connectionProfileId:'B',projectId:'inbox',
    messages:[{id:'mb',content:'History B'}],compact:{summary:''},settings:{modelId:'model-b'}});
  const copy=await app.duplicate('source-b');
  const recipient=requestBinding(app,copy.id);
  assert.equal(recipient.profileId,'B');
  assert.equal(recipient.baseUrl,'https://server-b.example/v1');
  assert.equal(app.state.profiles[0].baseUrl,'https://server-a.example/v1');
});
test('deleted or missing profile stays unresolved and does not silently use another API',async()=>{
  const app=scenario();
  app.state.currentProfileId='A';
  app.state.profiles=[{id:'A',baseUrl:'https://server-a.example/v1',authMode:'none'}];
  app.state.chats.push({id:'unbound',title:'Orphan',connectionProfileId:'missing',projectId:'inbox',
    messages:[],compact:{summary:''},settings:{}});
  const copy=await app.duplicate('unbound');
  assert.equal(copy.connectionProfileId,'missing');
  assert.equal(app.state.currentProfileId,'','deleted connection must not be selected in UI');
  assert.throws(()=>requestBinding(app,copy.id),/Выберите подключение/);
});

test('new chat and duplication both pass outgoing draft for atomic persistence',async()=>{
  const writes=[];
  const app=scenario({persist:async(_chat,options)=>{writes.push(options)}});
  app.state.chats[0].draft={text:'draft before create'};
  await app.create();
  assert.equal(writes[0].previousChat.id,'old');
  assert.equal(writes[0].previousChat.draft.text,'draft before create');
  await app.duplicate('old');
  assert.equal(writes[1].previousChat.id,'new');
});


test('template chat is fully initialized before the first durable write',async()=>{
  let complete;
  let saved=null;
  const app=scenario({persist:async chat=>{
    saved=structuredClone(chat);
    await new Promise(resolve=>{complete=resolve});
  }});
  const pending=app.create({switchTo:true,template:{
    title:'Ревью кода',systemPrompt:'Проверяй код',prompt:'Проверь этот модуль'
  }});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof complete,'function');
  assert.equal(app.state.currentChatId,'old');
  assert.equal(app.state.chats.length,1,'UI must not show an uncommitted template chat');
  assert.equal(saved.title,'Ревью кода');
  assert.equal(saved.settings.systemPrompt,'Проверяй код');
  assert.equal(saved.draft.text,'Проверь этот модуль');
  complete();
  const chat=await pending;
  assert.equal(chat.title,saved.title);
  assert.equal(chat.settings.systemPrompt,saved.settings.systemPrompt);
  assert.equal(chat.draft.text,saved.draft.text);
  assert.equal(app.state.currentChatId,chat.id);
});

test('template creation failure does not leave a partial chat or report success',async()=>{
  const app=scenario({persist:async()=>{throw Error('transaction aborted')}});
  const result=await app.create({switchTo:true,template:{
    title:'Анализ',systemPrompt:'Анализируй',prompt:'Изучи документ'
  }});
  assert.equal(result,null);
  assert.equal(app.state.currentChatId,'old');
  assert.deepEqual(app.state.chats.map(chat=>chat.id),['old']);
  assert.equal(app.notifications.some(message=>message[1]==='success'),false);
  assert.ok(app.notifications.some(message=>message[1]==='error'));
});

test('template command passes initial data to createChat and reports success only on success',async()=>{
  const viewsSource=await readFile(new URL('../src/app_views.js',import.meta.url),'utf8');
  const wrapper=section(viewsSource,'async function createChatFromTemplate(','\nfunction showChatStatistics(');
  const notices=[],calls=[];
  let failed=true;
  const context=vm.createContext({
    TEMPLATES:[{id:'review',title:'Ревью',systemPrompt:'Проверь',prompt:'Текст'}],
    createChat:async options=>{calls.push(options);return failed?null:{id:'created'}},
    toast:(...args)=>notices.push(args),
  });
  vm.runInContext(wrapper,context);
  assert.equal(await context.createChatFromTemplate('review'),null);
  assert.equal(notices.some(message=>message[1]==='success'),false);
  assert.equal(calls[0].template.title,'Ревью');
  assert.equal(calls[0].template.prompt,'Текст');
  assert.equal(calls[0].template.systemPrompt,'Проверь');
  failed=false;
  assert.equal((await context.createChatFromTemplate('review')).id,'created');
  assert.equal(notices.filter(message=>message[1]==='success').length,1);
});
