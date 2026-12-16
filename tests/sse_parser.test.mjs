import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function run(packet, bytewise=false) {
  const bytes=new TextEncoder().encode(packet);
  const response=new Response(new ReadableStream({start(c){
    if(bytewise)for(const byte of bytes)c.enqueue(Uint8Array.of(byte));
    else c.enqueue(bytes);
    c.close();
  }}));
  const context=vm.createContext({
    window:{LocalChatAI:{}}, console, AbortController, DOMException, TextDecoder, setTimeout, clearTimeout,
    REQUEST_TIMEOUTS:{streamIdle:5000,chat:5000}, fetch:async()=>response,
    requestDiagnosticSnapshot:()=>null, normalizeBaseUrl:x=>x, isProjectApiPath:()=>false,
  });
  vm.runInContext(readFileSync(new URL('../src/app_requests.js',import.meta.url),'utf8'),context);
  return vm.runInContext('requestChatStream',context)(
    {baseUrl:'http://localhost:1234/v1',modelId:'fixture'}, {stream:true}, [],
    new AbortController(),()=>{},()=>{}, {documentMode:true});
}

test('SSE multiline data preserves final content and split UTF-8',async()=>{
  const result=await run('data: {"choices":[\r\ndata: {"delta":{"content":"Готово"},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n',true);
  assert.equal(result.text,'Готово');
});
test('legacy independent JSON lines without blank separators and EOF',async()=>{
  const result=await run('data: {"choices":[{"delta":{"content":"А"}}]}\ndata: {"choices":[{"delta":{"content":"Б"},"finish_reason":"stop"}]}');
  assert.equal(result.text,'АБ');
});
test('unterminated inline thinking never becomes final answer',async()=>{
  await assert.rejects(run('data: {"choices":[{"delta":{"content":"<think>Черновик"},"finish_reason":"stop"}]}\n\ndata: [DONE]'),e=>e.kind==='reasoning_only');
});
test('explicit tool and filter finishes are not reasoning-only',async()=>{
  for(const reason of ['tool_calls','function_call','content_filter']){
    await assert.rejects(run('data: '+JSON.stringify({choices:[{delta:{reasoning_content:'Черновик'},finish_reason:reason}]})+'\n\ndata: [DONE]'),e=>e.kind!== 'reasoning_only' && e.kind!== 'reasoning_limit');
  }
});

test('preserves indentation and trailing whitespace of ordinary text',async()=>{
  const result=await run('data: {"choices":[{"delta":{"content":"    code\\n"},"finish_reason":"stop"}]}\n\ndata: [DONE]');
  assert.equal(result.text,'    code\n');
});
test('unsafe endings never authorize recovery',async()=>{
  for(const choice of [
    {delta:{tool_calls:[{index:0}]},finish_reason:'stop'},
    {delta:{reasoning_content:'Черновик'},finish_reason:'other'},
  ]){
    await assert.rejects(run('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]'),
      e=>!e.documentRecoverySafe);
  }
});

test('nested standalone object line remains part of multiline event',async()=>{
  const result=await run('data: {"choices":[\ndata: {"delta":{"content":"Итог"},"finish_reason":"stop"}\ndata: ]}\n\ndata: [DONE]',true);
  assert.equal(result.text,'Итог');
});
test('blocked event fails immediately before later content',async()=>{
  await assert.rejects(run('data: {"choices":[{"finish_reason":"content_filter"}]}\n\ndata: {"choices":[{"delta":{"content":"Позже"},"finish_reason":"stop"}]}\n\ndata: [DONE]'),
    e=>e.kind==='unsupported_completion'&&!e.documentRecoverySafe);
});

test('comment frames and CR-only delimiters preserve the answer',async()=>{
  const result=await run(': keepalive\r\rdata: {"choices":[{"delta":{"content":"Итог"},"finish_reason":"stop"}]}\r\rdata: [DONE]\r\r',true);
  assert.equal(result.text,'Итог');
});

test('oversized pending lines fail without authorizing a fallback',async()=>{
  await assert.rejects(run('data: ' + 'x'.repeat(1024*1024)),
    e=>e.kind==='response_too_large'&&!e.documentRecoverySafe);
});
