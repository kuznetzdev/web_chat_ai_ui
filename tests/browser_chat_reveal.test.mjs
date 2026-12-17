import assert from 'node:assert/strict';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

await runBrowserAcceptanceSuite('chat answer reveal', async ({page}) => {
  await page.click('#closeSettingsBtn');
  await page.waitFor(`!document.querySelector('main').inert`);
  await page.evaluate(`(() => {
    window.reveals = [];
    window.columns = [];
    window.thoughts = [];
    window.wholeThoughts = [];
    window.paintedThoughts = [];
    document.addEventListener('animationstart', ({target}) => {
      if (target.matches('[data-thinking-content] .stream-inline-reveal')) {
        thoughts.push({text:target.textContent, duration:parseFloat(getComputedStyle(target).animationDuration)});
      }
    });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(...args) {
      if (this.matches('[data-thinking-content]')) {
        wholeThoughts.push(this.textContent);
        requestAnimationFrame(() => {
          if (this.isConnected) paintedThoughts.push(this.textContent);
        });
      }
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
          window.think = reasoning_content => controller.enqueue(encode(JSON.stringify({choices:[{delta:{reasoning_content}}]})));
          if (window.instant) {
            think('One thought');
            appendPart('First words');
            finishParts();
          } else think('A');
        }});
        return Promise.resolve(new Response(stream,{headers:{'Content-Type':'text/event-stream'}}));
      }
      const message = {content:'Answer-'+(++n)};
      if (n===1) message.reasoning_content='Whole thought';
      return Promise.resolve(Response.json({choices:[{message}]}));
    };
    const chat = getCurrentChat();
    chat.messages.push({id:'probe',role:'user',content:'Тест',createdAt:nowIso(),status:'complete'});
    window.probeSettings = {...settingsForTargetChat(chat),stream:false};
  })()`);
  const settle = () => page.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  await page.evaluate(`window.trackScroll = el => {
    const frames = [el.scrollTop];
    window.scrollFrames = frames;
    function sample() {
      frames.push(el.scrollTop);
      if (window.scrollFrames===frames && frames.length<300) requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  }; true`);
  async function assertSmooth(target) {
    await page.waitFor(`(${target}).scrollHeight-(${target}).clientHeight-(${target}).scrollTop < 3`);
    await settle();
    const frames = await page.evaluate('scrollFrames');
    const travel = frames.at(-1)-frames[0];
    assert.ok(travel > 150, 'probe must overflow');
    assert.ok(new Set(frames).size > 4, 'expected intermediate frames for '+target);
    assert.ok(frames.every((y,i) => !i || (y >= frames[i-1] && y-frames[i-1]<travel*.5)), 'smooth progress for '+target);
  }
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
  assert.deepEqual(await page.evaluate('paintedThoughts'), ['Whole thought']);
  await page.evaluate('wholeThoughts.length = 0');
  await page.evaluate(`window.streaming = startAssistantRequest(getCurrentChat().id,{...probeSettings,stream:true}); true`);
  await page.waitFor(`document.querySelector('.thinking-streaming [data-thinking-content]')?.textContent === 'A'`);
  await settle();
  assert.deepEqual(await page.evaluate('thoughts.map(t=>t.text)'), ['A']);
  const suffix = ' <b>plain text</b> ' + 'длинный фрагмент\n'.repeat(30) + 'конец';
  await page.evaluate(`trackScroll(document.querySelector('.thinking-streaming [data-thinking-content]')); think(${JSON.stringify(suffix)})`);
  await page.waitFor(`document.querySelector('.thinking-streaming [data-thinking-content]').textContent.endsWith('конец')`);
  await settle();
  assert.deepEqual(await page.evaluate('thoughts.map(t=>t.text)'), ['A',suffix]);
  assert.ok(await page.evaluate('thoughts[1].duration < thoughts[0].duration'));
  assert.equal(await page.evaluate(`document.querySelector('[data-thinking-content] b') !== null`), false);
  await page.evaluate(`window.bodyProbe=document.querySelector('.thinking-streaming [data-thinking-content]'); true`);
  assert.ok(await page.evaluate('bodyProbe.scrollHeight > bodyProbe.clientHeight'));
  await assertSmooth('bodyProbe');
  assert.ok(await page.evaluate('bodyProbe.scrollHeight-bodyProbe.clientHeight-bodyProbe.scrollTop < 3'), 'follow long reasoning');
  await page.evaluate(`bodyProbe.scrollTop=0; think(' ещё')`);
  await page.waitFor(`bodyProbe.textContent.endsWith('ещё')`);
  await settle();
  assert.equal(await page.evaluate('bodyProbe.scrollTop'), 0);
  const beforeSelection = await page.evaluate(`(() => {
    bodyProbe.scrollTop = bodyProbe.scrollHeight;
    const range = document.createRange();
    range.selectNodeContents(bodyProbe);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return bodyProbe.scrollTop;
  })()`);
  await page.evaluate(`think('\\nпоследняя строка')`);
  await page.waitFor(`bodyProbe.textContent.endsWith('строка')`);
  assert.equal(await page.evaluate('bodyProbe.scrollTop'), beforeSelection);
  assert.ok(await page.evaluate(`getSelection().toString().startsWith('A')`));
  await page.evaluate('getSelection().removeAllRanges()');
  await page.evaluate(`appendPart('First words')`);
  await page.waitFor(`document.querySelector('.stream-cursor .stream-reveal')?.textContent.includes('First words')`);
  await page.evaluate(`appendPart(' more text')`);
  await page.waitFor(`document.querySelector('.stream-cursor .stream-inline-reveal')?.textContent.includes('more text')`);
  await page.evaluate(`trackScroll(dom.chatScroll); appendPart('\\n\\nLong paragraph.'.repeat(32))`);
  await page.waitFor(`dom.chatScroll.scrollHeight-dom.chatScroll.clientHeight-scrollFrames[0]>150`);
  await page.evaluate(`appendPart('\\n\\nMoving target.'.repeat(5))`);
  await assertSmooth('dom.chatScroll');
  await page.evaluate(`(() => {
    const code=document.createElement('pre');
    code.style.cssText='overflow:auto;height:36px;position:absolute;top:0';
    code.textContent='nested\\n'.repeat(20);
    dom.chatScroll.append(code);
    code.scrollTop=50;
    code.dispatchEvent(new WheelEvent('wheel',{deltaY:-20,bubbles:true}));
    code.remove();
  })()`);
  assert.ok(await page.evaluate('streamAutoScrollPinned'), 'nested scrolling must not unpin the chat');
  await page.evaluate(`dom.chatScroll.scrollBy({top:-400,behavior:'instant'})`);
  await settle();
  const manualTop = await page.evaluate('dom.chatScroll.scrollTop');
  await page.evaluate(`appendPart('\\n\\nAfter manual scroll')`);
  await page.waitFor(`dom.messageList.textContent.includes('After manual scroll')`);
  await settle();
  assert.equal(await page.evaluate('dom.chatScroll.scrollTop'), manualTop);
  const thinkingHeight = await page.evaluate('bodyProbe.clientHeight');
  await page.evaluate(`finishParts(); streaming.then(()=>true)`);
  await settle();
  assert.equal(await page.evaluate('bodyProbe.clientHeight'), thinkingHeight, 'finishing must not expand long thinking');
  await page.evaluate('renderMessages()');
  assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('[data-thinking-content]')).at(-1).clientHeight`), thinkingHeight);
  assert.equal(await page.evaluate(`reveals.some(text=>text.includes('First words'))`), false);
  assert.equal(await page.evaluate('thoughts.length'), 3);
  assert.deepEqual(await page.evaluate('wholeThoughts'), []);
  assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('[data-thinking-content]')).at(-1).textContent`), 'A'+suffix+' ещё\nпоследняя строка');
  await page.evaluate(`window.instant = true; startAssistantRequest(getCurrentChat().id,{...probeSettings,stream:true}).then(()=>true)`);
  await settle();
  assert.equal(await page.evaluate(`reveals.filter(text=>text.includes('First words')).length`), 1);
  assert.deepEqual(await page.evaluate('wholeThoughts'), ['One thought']);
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
  await page.evaluate(`window.instant=false; window.streaming=startAssistantRequest(getCurrentChat().id,{...probeSettings,stream:true}); true`);
  await page.waitFor(`document.querySelector('.thinking-streaming [data-thinking-content]')?.textContent === 'A'`);
  await page.evaluate(`appendPart('Finished'); finishParts(); streaming.then(()=>true)`);
  await settle();
  assert.equal(await page.evaluate('thoughts.length'), 3);
  assert.deepEqual(await page.evaluate('wholeThoughts'), ['One thought']);
  return ['whole answer appears once','A/B','adaptive thinking','instant thinking','incremental and instant streams','compare','reduced motion'];
});
