import assert from 'node:assert/strict';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';
import { confluenceZip } from './doc_confluence_fixture.mjs';

await runBrowserAcceptanceSuite('streaming document RAG', async ({ page }) => {
  await page.click('#closeSettingsBtn');
  await page.waitFor(`!document.querySelector('main').inert`);
  await page.click('.composer-tools-menu > summary');
  await page.click('#documentReadingPanel > summary');
  await page.setChecked('#documentReadingModeToggle', true);
  await page.waitFor(`!document.querySelector('#documentReadingModeToggle').disabled`);
  const archive = confluenceZip([
    ['OPS/index.html', '<div class="wiki-content">private-index-sentinel</div>'],
    ['OPS/Rotation_26.html', '<title>Смена координатора</title><div class="wiki-content"><h2>Ротация координатора</h2><p>Код ротации хранится в конфигурации atlas-731.</p></div>'],
    ['OPS/Policy_27.html', '<title>Регламент</title><div class="wiki-content"><p>Правила работы команды описаны в регламенте.</p></div>'],
    ['OPS/Acceptance_28.html', '<title>Приемка</title><div class="wiki-content"><p>Подрядчик подписывает акт после приемки.</p></div>'],
    ['OPS/download/attachments/26/report.html', '<div class="wiki-content">private-attachment-sentinel</div>'],
  ]).toString('base64');
  await page.evaluate(`(() => {
    const input = document.querySelector('#documentReadingInput');
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(${JSON.stringify(archive)}), byte => byte.charCodeAt(0))], 'OPS.zip', {type:'application/zip'}));
    input.files = files.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await page.waitFor(`document.querySelector('#documentReadingList').textContent.includes('OPS.zip')`);

  await page.evaluate(`(async () => {
    const chat = getCurrentChat();
    chat.settings.stream = true;
    document.querySelector('#streamToggle').checked = true;
    chat.messages.push({id:'old-test-turn',role:'user',content:'private-history-sentinel'});
    await window.LocalChatAI.documents.saveDocument({
      id:'foreign-rag', name:'foreign-project-sentinel', chatId:'different-chat', projectId:chat.projectId,
      versionHash:'v1', text:'Ротация координатора atlas-731 private-foreign-sentinel.'
    });
    const original = window.fetch;
    const encoder = new TextEncoder();
    const probe = { mode:'stream', bodies:[], auxiliary:[], cancelled:0 };
    window.__rag = probe;
    window.fetch = (resource, options) => {
      const url = new URL(typeof resource === 'string' ? resource : resource.url, location.href);
      if (/embeddings|web-search|project-(search|read)/.test(url.pathname)) probe.auxiliary.push(url.pathname);
      if (!url.pathname.endsWith('/chat/completions')) return original(resource, options);
      const payload = JSON.parse(options.body);
      probe.bodies.push(payload);
      if (probe.mode === 'json' || !payload.stream) {
        return Promise.resolve(Response.json({choices:[{message:{content:'Ротация по atlas-731 [D1].'}}]}));
      }
      if (probe.mode === 'multiline' || probe.mode === 'reasoning-stop') {
        const events = [
          'data: {"choices":[{"delta":{"reasoning_content":"Сверяю код"}}]}',
          '',
          ...(probe.mode === 'multiline'
            ? ['data: {"choices":[', 'data: {"delta":{"content":"Финальный код atlas-731 [D1]."},"finish_reason":"stop"}', 'data: ]}']
            : ['data: {"choices":[{"delta":{},"finish_reason":"stop"}]}']),
          '', 'data: [DONE]', '', '',
        ];
        return Promise.resolve(new Response(events.join('\\r\\n'), {headers:{'Content-Type':'text/event-stream'}}));
      }
      if (probe.mode === 'reasoning-limit') {
        probe.mode = 'stream';
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"Проверяю раздел ротации"}}]}\\n\\n'));
            probe.finishThinking = () => {
              controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"length"}]}\\n\\ndata: [DONE]\\n\\n'));
              controller.close();
            };
          },
        });
        return Promise.resolve(new Response(stream, {headers:{'Content-Type':'text/event-stream'}}));
      }
      const event = content => encoder.encode('data: ' + JSON.stringify({choices:[{delta:{content}}]}) + '\\n\\n');
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(event('Первые слова по atlas-731'));
          probe.complete = () => {
            controller.enqueue(event(' [D1]. ![Внешнее изображение](https://no-request.invalid/pixel.png)'));
            controller.enqueue(encoder.encode('data: [DONE]\\n\\n'));
            controller.close();
          };
        },
        cancel() { probe.cancelled++; },
      });
      return Promise.resolve(new Response(stream, {headers:{'Content-Type':'text/event-stream'}}));
    };
  })()`);

  await page.click('.composer-tools-menu > summary');
  const send = async text => {
    await page.fill('#messageInput', text);
    await page.click('#sendBtn');
  };
  await send('Что сказано о ротации координатора atlas-731?');
  await page.waitFor(`window.__rag.bodies.length > 0`);
  assert.equal(await page.evaluate(`window.__rag.bodies[0].stream`), true, 'document RAG must use streaming');
  await page.waitFor(`getCurrentChat().messages.at(-1)?.content.includes('Первые слова')`);
  assert.equal(await page.evaluate(`getCurrentChat().messages.at(-1)?.status`), 'streaming');
  await page.evaluate(`window.__rag.complete()`);
  await page.waitFor(`getCurrentChat().messages.at(-1)?.status === 'complete' && !isBusy()`);
  const first = await page.evaluate(`window.__rag.bodies`);
  assert.equal(first.length, 1, 'RAG generates the answer in one request');
  assert.match(JSON.stringify(first), /Код ротации хранится/);
  assert.doesNotMatch(JSON.stringify(first), /private-(?:history|foreign|index|attachment)-sentinel|foreign-project-sentinel/);
  assert.ok(!first[0].tools && !first[0].response_format);
  assert.equal(await page.evaluate(`Boolean(document.querySelector('.msg-assistant:last-of-type img[src*="no-request.invalid"]'))`), false);
  assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-source-citation="D1"]'))`), true);
  await page.click('[data-source-citation="D1"]');
  const sourceTitle = await page.evaluate(`document.querySelector('details[data-source-manifest][open] [data-source-row="D1"]')?.textContent`);
  assert.match(sourceTitle, /Смена координатора/);

  await send('Где найти код atlas-731?');
  await page.waitFor(`window.__rag.bodies.length === 2 && getCurrentChat().messages.at(-1)?.content.includes('Первые слова')`);
  await page.click('#stopBtn');
  await page.waitFor(`getCurrentChat().messages.at(-1)?.status === 'stopped' && !isBusy()`);
  assert.match(await page.evaluate(`getCurrentChat().messages.at(-1)?.content`), /Первые слова/);
  assert.equal(await page.evaluate(`window.__rag.cancelled`), 1);

  await page.evaluate(`window.__rag.mode = 'json'`);
  await send('Где хранится atlas-731?');
  await page.waitFor(`getCurrentChat().messages.at(-1)?.status === 'complete' && !isBusy()`);
  assert.equal(await page.evaluate(`window.__rag.bodies.length`), 3, 'a regular JSON response must not trigger a duplicate request');
  assert.match(await page.evaluate(`getCurrentChat().messages.at(-1)?.content`), /Ротация по atlas-731/);

  await send('Какие правила для подрядчика?');
  await page.waitFor(`window.__rag.bodies.length === 4 && getCurrentChat().messages.at(-1)?.status === 'complete' && !isBusy()`);
  const firstPassage = await page.evaluate(`JSON.parse(window.__rag.bodies.at(-1).messages.at(-1).content).sources[0]`);
  assert.match(firstPassage.heading, /Приемка/);
  assert.match(firstPassage.text, /Подрядчик подписывает акт/);

  await page.evaluate(`window.__rag.mode = 'reasoning-limit'`);
  await send('Назови код ротации atlas-731.');
  await page.waitFor(`window.__rag.bodies.length === 5 && getCurrentChat().messages.at(-1)?.thinking?.includes('Проверяю раздел')`);
  assert.equal(await page.evaluate(`getCurrentChat().messages.at(-1).content`), '');
  await page.evaluate(`window.__rag.finishThinking()`);
  await page.waitFor(`!isBusy() || (window.__rag.bodies.length === 6 && getCurrentChat().messages.at(-1)?.content.includes('Первые слова'))`);
  assert.equal(await page.evaluate(`window.__rag.bodies.length`), 6, 'reasoning-only length response gets one recovery request');
  assert.equal(await page.evaluate(`getCurrentChat().messages.at(-1)?.status`), 'streaming');
  const recovery = await page.evaluate(`window.__rag.bodies.slice(4)`);
  assert.ok(recovery.every(body => body.stream === true));
  assert.ok(recovery[1].max_tokens > recovery[0].max_tokens);
  assert.match(JSON.stringify(recovery[1]), /Код ротации хранится/);
  await page.evaluate(`window.__rag.complete()`);
  await page.waitFor(`getCurrentChat().messages.at(-1)?.status === 'complete' && !isBusy()`);

  await page.evaluate(`window.__rag.mode = 'multiline'`);
  await send('Что это за код atlas-731?');
  await page.waitFor(`window.__rag.bodies.length >= 7 && !isBusy()`);
  assert.equal(await page.evaluate(`window.__rag.bodies.length`), 7, 'multiline SSE finishes without a duplicate request');
  assert.match(await page.evaluate(`getCurrentChat().messages.at(-1)?.content`), /Финальный код atlas-731/);

  await page.evaluate(`window.__rag.mode = 'reasoning-stop'`);
  await send('Уточни код atlas-731.');
  await page.waitFor(`window.__rag.bodies.length >= 8 && !isBusy()`);
  const stopRecovery = await page.evaluate(`window.__rag.bodies.slice(7)`);
  assert.deepEqual(stopRecovery.map(body => body.stream), [true, false], 'a clean stop without answer retries once as JSON');
  assert.deepEqual(stopRecovery[0].messages, stopRecovery[1].messages);
  assert.match(await page.evaluate(`getCurrentChat().messages.at(-1)?.content`), /Ротация по atlas-731/);
  assert.equal(await page.evaluate(`getCurrentChat().settings.stream`), true, 'a fallback leaves the stream preference enabled');
  assert.deepEqual(await page.evaluate(`window.__rag.auxiliary`), []);
  return ['Confluence HTML ZIP', 'single request', 'incremental SSE', 'clickable source', 'source isolation', 'Stop preserves partial', 'JSON response reused', 'inflected query ranks the relevant page first', 'reasoning limit retries once and streams the final answer', 'multiline SSE preserves final text', 'clean reasoning-only stop falls back to JSON once'];
});
