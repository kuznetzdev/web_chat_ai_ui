import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function setup(protocol) {
  const context = vm.createContext({ window: {}, AbortController, DOMException, setTimeout, clearTimeout });
  for (const file of ['doc_protocol.js', 'doc_chat.js']) {
    vm.runInContext(readFileSync('src/' + file, 'utf8'), context);
  }
  if (protocol) context.window.LocalChatAI.docProtocol = {...context.window.LocalChatAI.docProtocol, ...protocol};
  return context.window.LocalChatAI.docChat;
}

test('answers after empty search or missing read cannot invent evidence', async () => {
  for (const first of [{action:'search',query:'unknown'}, {action:'read',docId:'missing',sectionId:'missing'}]) {
    const chat = setup({runAction:(_snapshot, action) => action.action === 'search'
      ? {ok:true,action:'search',matches:[]} : {ok:false,action:action.action,error:{code:'missing'}}});
    let calls = 0;
    const result = await chat.run({snapshot:snapshot(),question:'unknown',windowSize:4096,
      request:async () => JSON.stringify(calls++ ? {action:'answer',text:'Invented'} : first)});
    assert.doesNotMatch(result.text, /Invented/);
    assert.match(result.text, /фрагмент/i);
  }
});

test('overflow changes the next request even before any evidence is read', async () => {
  const calls = [];
  await setup({runAction:(_snapshot, action) => action.action === 'search'
    ? {ok:true,action:'search',matches:[{docId:'d1',sectionId:'s1'}]}
    : {ok:true,action:'read',docId:'d1',sectionId:'s1',text:'Текст'}})
    .run({snapshot:snapshot(),question:'Условия',windowSize:4096,request:async request => {
      calls.push(request);
      if (calls.length === 1) throw Object.assign(new Error('context length'), {kind:'context_length'});
      return '{"action":"answer","text":"Ответ"}';
    }});
  assert.ok(calls[1].maxTokens < calls[0].maxTokens);
});

test('deadline prevents additional requests', async () => {
  let time = 0, calls = 0;
  await assert.rejects(setup().run({snapshot:snapshot(),question:'Условия',windowSize:4096,
    now:()=>time,request:async () => { calls++; time = 90001; return '{"action":"toc"}'; }}), /время/);
  assert.equal(calls, 1);
});

test('initial answer triggers one fallback and is regenerated from evidence', async () => {
  const chat = setup({runAction:(_snapshot, action) => action.action === 'search'
    ? {ok:true,action:'search',matches:[{docId:'d1',sectionId:'s1'}]}
    : {ok:true,action:'read',docId:'d1',sectionId:'s1',text:'Подтверждение'}});
  let calls = 0;
  const result = await chat.run({snapshot:snapshot(),question:'условия',windowSize:4096,
    request:async ({messages}) => {
      if (calls++) assert.match(messages[1].content, /Подтверждение/);
      return JSON.stringify({action:'answer',text:'Ответ'});
    }});
  assert.equal(calls, 2);
  assert.match(result.text, /Ответ/);
});

function snapshot() {
  const document = { id:'d1', versionHash:'v1', name:'Документ' };
  const sections = [{ id:'s1', docId:'d1', versionHash:'v1', headingPath:'Тема', text:'Условия договора' }];
  return [{ document, sections, index:{docId:'d1', versionHash:'v1'} }];
}

test('document chat budgets are bounded at small context windows', () => {
  const context = vm.createContext({ window: {}, AbortController });
  vm.runInContext(readFileSync('src/doc_chat.js', 'utf8'), context);
  const { budget } = context.window.LocalChatAI.docChat;
  for (const windowSize of [2048, 4096, 8192]) {
    const result = budget(windowSize);
    assert.ok(result.inputChars > 0 && result.inputChars < windowSize * 4);
    assert.ok(result.maxTokens > 0 && result.maxTokens < windowSize);
    assert.ok(result.maxChars > 0 && result.maxChars <= result.inputChars);
  }
});

test('repair omits invalid response and retries overflow once', async () => {
  const chat = setup({runAction:(_snapshot, action) => action.action === 'search'
    ? {ok:true,action:'search',matches:[{docId:'d1',sectionId:'s1'}]}
    : {ok:true,action:'read',docId:'d1',sectionId:'s1',text:'Условия договора'}});
  const calls = [];
  const result = await chat.run({ snapshot:snapshot(), question:'Условия договора', windowSize:4096,
    signal:new AbortController().signal, request:async request => {
      calls.push(JSON.stringify(request.messages));
      if (calls.length === 1) return 'BAD_PRIVATE_RESPONSE';
      if (calls.length === 2) throw Object.assign(new Error('maximum context length'), {kind:'context_length'});
      return '{"action":"answer","text":"Условия указаны."}';
    } });
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => !call.includes('BAD_PRIVATE_RESPONSE')));
  assert.match(result.text, /Условия указаны/);
});

test('aborted requests never reach transport', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  await assert.rejects(setup().run({snapshot:snapshot(), question:'Условия', windowSize:2048,
    signal:controller.signal, request:async () => { calls++; }}), {name:'AbortError'});
  assert.equal(calls, 0);
});

test('tool results are returned to the model between actions', async () => {
  const actions = [
    {action:'toc',docId:'d1'},
    {action:'search',docId:'d1',query:'Условия'},
    {action:'exact',docId:'d1',query:'Условия'},
    {action:'read',docId:'d1',sectionId:'s1'},
    {action:'answer',text:'Готово'},
  ];
  let index = 0;
  await setup().run({snapshot:snapshot(), question:'Условия', windowSize:8192, request:async ({messages}) => {
    const data = JSON.parse(messages[1].content);
    if (index) assert.equal(data.actionResult.action, actions[index - 1].action);
    return JSON.stringify(actions[index++]);
  }});
  assert.equal(index, 5);
});

test('a clipped table of contents resumes immediately after the delivered rows', async () => {
  const rows = Array.from({length: 24}, (_, number) => ({docId:'d1', sectionId:`s${number}`, heading:'Тема'.repeat(20)}));
  let calls = 0;
  const chat = setup({runAction:() => ({ok:true, action:'toc', items:rows, nextOffset:31})});
  await chat.run({snapshot:snapshot(), question:'Покажи оглавление', windowSize:2048, request:async ({messages}) => {
    if (!calls++) return '{"action":"toc","docId":"d1","offset":7}';
    const result = JSON.parse(messages[1].content).actionResult;
    assert.ok(result.items.length < rows.length);
    assert.equal(result.nextOffset, 7 + result.items.length);
    return '{"action":"answer","text":"Готово"}';
  }});
});
