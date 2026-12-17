import assert from 'node:assert/strict';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

await runBrowserAcceptanceSuite('chat answer reveal', async ({page}) => {
  await page.click('#closeSettingsBtn');
  await page.waitFor(`!document.querySelector('main').inert`);
  await page.evaluate(`(() => {
    window.reveals = [];
    window.columns = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(...args) {
      if (this.matches('.msg-assistant [data-message-content]')) reveals.push(this.textContent);
      if (this.matches('.compare-col-body')) columns.push(this.textContent.trim());
      return animate.apply(this,args);
    };
    const original = window.fetch;
    let n = 0;
    window.fetch = (resource, options) => {
      const url = new URL(typeof resource==='string'?resource:resource.url, location.href);
      if (!url.pathname.endsWith('/chat/completions')) return original(resource,options);
      if (JSON.parse(options.body).stream) {
        const encode = data => new TextEncoder().encode('data: '+data+'\\n\\n');
        const stream = new ReadableStream({start(controller) {
          window.appendPart = content => controller.enqueue(encode(JSON.stringify({choices:[{delta:{content}}]})));
          window.finishParts = () => {controller.enqueue(encode('[DONE]')); controller.close();};
          appendPart('First words');
          if (window.instant) finishParts();
        }});
        return Promise.resolve(new Response(stream,{headers:{'Content-Type':'text/event-stream'}}));
      }
      return Promise.resolve(Response.json({choices:[{message:{content:'Answer-'+(++n)}}]}));
    };
    const chat = getCurrentChat();
    chat.messages.push({id:'probe',role:'user',content:'Тест',createdAt:nowIso(),status:'complete'});
    window.probeSettings = {...settingsForTargetChat(chat),stream:false};
  })()`);
  const settle = () => page.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  await page.evaluate(`startAssistantRequest(getCurrentChat().id,probeSettings).then(()=>true)`);
  await settle();
  assert.ok(await page.evaluate(`document.querySelector('#messageList').textContent.includes('Answer-1')`));
  const revealed = () => page.evaluate(`reveals.filter(text => text.includes('Answer-'))`);
  assert.deepEqual(await revealed(), ['Answer-1']);
  await page.evaluate(`renderAll()`);
  await settle();
  assert.deepEqual(await revealed(), ['Answer-1']);
  await page.evaluate(`generateAB().then(()=>true)`);
  await settle();
  assert.deepEqual(await revealed(), ['Answer-1','Answer-2','Answer-3']);
  await page.evaluate(`window.streaming = startAssistantRequest(getCurrentChat().id,{...probeSettings,stream:true}); true`);
  await page.waitFor(`document.querySelector('.stream-cursor .stream-reveal')?.textContent.includes('First words')`);
  await page.evaluate(`appendPart(' more text')`);
  await page.waitFor(`document.querySelector('.stream-inline-reveal')?.textContent.includes('more text')`);
  await page.evaluate(`finishParts(); streaming.then(()=>true)`);
  await settle();
  assert.equal(await page.evaluate(`reveals.some(text=>text.includes('First words'))`), false);
  await page.evaluate(`window.instant = true; startAssistantRequest(getCurrentChat().id,{...probeSettings,stream:true}).then(()=>true)`);
  await settle();
  assert.equal(await page.evaluate(`reveals.filter(text=>text.includes('First words')).length`), 1);
  await page.evaluate(`runCompareRequest(getCurrentChat().id,{...probeSettings,modelId:'model-a',compareModels:'model-b'}).then(()=>true)`);
  await settle();
  assert.deepEqual(await page.evaluate('columns'), ['Answer-4','Answer-5']);
  await page.evaluate(`renderComparePanel()`);
  await settle();
  assert.equal(await page.evaluate('columns.length'), 2);
  await page.evaluate(`(() => {
    const chat = getCurrentChat();
    for (const status of ['stopped','incomplete','error']) {
      const message = {id:status, role:'assistant', content:'', status:'streaming',createdAt:nowIso()};
      chat.messages.push(message);
      renderAll();
      message.status = status;
      updateStreamingMessage(chat.id,status,'Interrupted '+status,'',{final:true});
    }
  })()`);
  await settle();
  assert.equal(await page.evaluate(`reveals.some(text=>text.includes('Interrupted'))`), false);
  await page.connection.send('Emulation.setEmulatedMedia', {
    features: [{name:'prefers-reduced-motion',value:'reduce'}],
  }, page.sessionId);
  await page.evaluate(`startAssistantRequest(getCurrentChat().id,probeSettings).then(()=>true)`);
  await settle();
  assert.ok(await page.evaluate(`document.querySelector('#messageList').textContent.includes('Answer-6')`));
  assert.ok(!(await revealed()).includes('Answer-6'));
  return ['whole answer appears once','A/B','incremental and instant streams','compare','reduced motion'];
});
