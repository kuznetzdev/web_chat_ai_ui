import assert from 'node:assert/strict';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

await runBrowserAcceptanceSuite('local document chat', async ({ page }) => {
  await page.click('.composer-tools-menu > summary');
  assert.equal(await page.evaluate(`Boolean(document.querySelector('#documentReadingModeToggle'))`), true,
    'the composer exposes document reading');
  await page.click('#documentReadingPanel > summary');
  const fileText = '# Архив\n\nУникальный маяк северного причала.';
  await page.evaluate(`(() => {
    const input = document.querySelector('#documentReadingInput');
    const upload = new DataTransfer();
    const longPrefix = '# Справка\\n\\n' + 'служебный '.repeat(100000) + '\\n\\n';
    upload.items.add(new File([longPrefix, ${JSON.stringify(fileText)}], 'harbor.md', { type: 'text/markdown' }));
    input.files = upload.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await page.waitFor(`document.querySelector('#documentReadingList').textContent.includes('harbor.md')`);
  await page.setChecked('#documentReadingModeToggle', true);
  await page.waitFor(`document.querySelector('#documentReadingModeToggle').checked && !document.querySelector('#documentReadingModeToggle').disabled`);
  assert.equal(await page.evaluate(`(async () => (await idbGet(CHAT_STORE, getCurrentChat().id)).documentMode)()`), true);
  await page.setChecked('#documentResearchToggle', true);
  await page.waitFor(`document.querySelector('#documentResearchToggle').checked && !document.querySelector('#documentResearchToggle').disabled`);

  await page.evaluate(`(async () => {
    getCurrentChat().settings.stream = true;
    document.querySelector('#streamToggle').checked = true;
    await window.LocalChatAI.documents.saveDocument({
      id: 'foreign-doc', chatId: 'another-chat', projectId: getCurrentChat().projectId,
      name: 'foreign.txt', text: 'isolated-foreign-sentinel', versionHash: 'v1',
    });
    const [doc] = await idbDocsByChatId(getCurrentChat().id);
    const section = (await idbDocSections(doc.id)).find(row => row.text.includes('Уникальный маяк'));
    const actions = [
      { action: 'toc', docId: doc.id },
      { action: 'search', docId: doc.id, query: 'маяк' },
      { action: 'exact', docId: doc.id, query: 'северного причала' },
      { action: 'read', docId: doc.id, sectionId: section.id },
      { action: 'answer', text: 'В документе указан маяк северного причала.' },
    ];
    const originalFetch = window.fetch;
    const bodies = [];
    const otherSources = [];
    const probe = { bodies, otherSources, docId: doc.id, stalled: 0, aborted: 0, reasoningLimit: true };
    window.__documentChatTest = probe;
    window.fetch = (resource, options) => {
      const url = new URL(typeof resource === 'string' ? resource : resource.url, location.href);
      if (/embeddings|web-search|project-(search|read)/.test(url.pathname)) otherSources.push(url.pathname);
      if (!url.pathname.endsWith('/chat/completions')) return originalFetch(resource, options);
      const payload = JSON.parse(options.body);
      bodies.push(payload);
      if (payload.stream) {
        const encoder = new TextEncoder();
        if (probe.reasoningLimit) {
          probe.reasoningLimit = false;
          return Promise.resolve(new Response(
            'data: {"choices":[{"delta":{"reasoning_content":"Сверяю прочитанный раздел"},"finish_reason":"length"}]}\\n\\ndata: [DONE]\\n\\n',
            { headers: { 'Content-Type': 'text/event-stream' } },
          ));
        }
        const event = content => encoder.encode('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\\n\\n');
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(event('В документе указан'));
            window.__documentChatTest.complete = () => {
              controller.enqueue(event(' маяк северного причала [D1].'));
              controller.enqueue(encoder.encode('data: [DONE]\\n\\n'));
              controller.close();
            };
          },
        });
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
      }
      if (probe.stallPlanning) {
        probe.stalled++;
        return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => {
          probe.aborted++;
          reject(options.signal.reason);
        }, { once: true }));
      }
      const action = actions.shift() || { action: 'answer', text: 'unexpected-extra-request' };
      return Promise.resolve(Response.json({ choices: [{ message: { content: JSON.stringify(action) } }] }));
    };
  })()`);
  await page.click('.composer-tools-menu > summary');
  await page.fill('#messageInput', 'Что говорится о маяке?');
  await page.click('#sendBtn');
  await page.waitFor(`window.__documentChatTest.bodies.length >= 6
    && (!isBusy() || getCurrentChat().messages.at(-1)?.content.includes('В документе указан'))`);
  assert.equal(await page.evaluate(`getCurrentChat().messages.at(-1)?.status`), 'streaming',
    'deep document search displays a partial answer before the provider finishes');
  await page.evaluate(`window.__documentChatTest.complete()`);
  await page.waitFor(`getCurrentChat().messages.at(-1)?.status === 'complete' && !isBusy()`);
  const observed = await page.evaluate(`window.__documentChatTest`);
  const actions = observed.bodies.slice(0, -2);
  const [firstAnswer, recoveredAnswer] = observed.bodies.slice(-2);
  assert.equal(actions.length, 5, 'the four JSON actions and their results precede generation');
  assert.ok(actions.every(body => !body.stream && !body.tools));
  assert.ok(firstAnswer.stream && recoveredAnswer.stream);
  assert.ok(recoveredAnswer.max_tokens > firstAnswer.max_tokens);
  assert.deepEqual(recoveredAnswer.messages, firstAnswer.messages, 'deep recovery uses the same evidence without repeating tool actions');
  assert.deepEqual(actions.slice(1).map(body => JSON.parse(body.messages.at(-1).content).actionResult?.action),
    ['toc', 'search', 'exact', 'read']);
  assert.match(JSON.stringify(observed.bodies.at(-1)), /Уникальный маяк северного причала/);
  assert.deepEqual(observed.otherSources, []);
  const wire = JSON.stringify(observed.bodies);
  assert.match(wire, /Уникальный маяк северного причала/);
  assert.doesNotMatch(wire, /isolated-foreign-sentinel|foreign\.txt/);

  await page.evaluate(`(() => {
    const probe = window.__documentChatTest;
    probe.stallPlanning = true;
    probe.complete = null;
    const originalTimeout = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => originalTimeout(fn, delay >= 25000 && delay <= 35000 ? 100 : delay, ...args);
    probe.restoreTimeout = () => { window.setTimeout = originalTimeout; };
  })()`);
  try {
    await page.fill('#messageInput', 'Где описан маяк северного причала?');
    await page.click('#sendBtn');
    await page.waitFor(`Boolean(window.__documentChatTest.complete) && getCurrentChat().messages.at(-1)?.status === 'streaming'
      && getCurrentChat().messages.at(-1)?.content.includes('В документе указан')`);
    const afterTimeout = await page.evaluate(`window.__documentChatTest`);
    assert.equal(afterTimeout.stalled, 1);
    assert.equal(afterTimeout.aborted, 1, 'the stalled provider request is aborted before the answer starts');
    assert.ok(await page.evaluate(`getCurrentChat().messages.at(-1).documentSteps.some(item => item.step === 'timeoutFallback')`),
      'history explains the change to local search after a timeout');
    assert.equal(afterTimeout.bodies.length, observed.bodies.length + 2);
    assert.equal(afterTimeout.bodies.at(-1).stream, true);
    assert.match(JSON.stringify(afterTimeout.bodies.at(-1)), /Уникальный маяк северного причала/);
    await page.evaluate(`window.__documentChatTest.complete()`);
    await page.waitFor(`getCurrentChat().messages.at(-1)?.status === 'complete' && !isBusy()`);
  } finally {
    await page.evaluate(`window.__documentChatTest.restoreTimeout()`);
  }

  await page.click('.composer-tools-menu > summary');
  await page.evaluate(`(async () => {
    const chat = getCurrentChat();
    await window.LocalChatAI.documents.saveDocument({ id: 'shared-doc', projectId: chat.projectId,
      name: 'shared.txt', text: 'Общий документ проекта.', versionHash: 'v1' });
    window.__documentWorkspaceBackup = await buildBackupPayloadWithDocuments();
    const originalText = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== 'race.txt') return originalText.call(this);
      return new Promise(resolve => { window.__finishDocumentUpload = () => { File.prototype.text = originalText; resolve('Отложенный текст'); }; });
    };
    const input = document.querySelector('#documentReadingInput');
    const upload = new DataTransfer();
    upload.items.add(new File(['placeholder'], 'race.txt'));
    input.files = upload.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await page.waitFor(`typeof window.__finishDocumentUpload === 'function'`);
  const restoreRejected = await page.evaluate(`(async () => {
    try { await replaceWorkspaceAtomically(window.__documentWorkspaceBackup); return false; }
    catch { return true; }
    finally { window.__finishDocumentUpload(); }
  })()`);
  await page.waitFor(`!document.querySelector('#documentReadingAdd').disabled`);
  const remaining = await page.evaluate(`(async () => {
    const confirm = confirmDialog;
    let confirmDeletion;
    confirmDialog = () => new Promise(resolve => { confirmDeletion = resolve; });
    let deleteRestoreRejected = false;
    try {
      const deleting = deleteChats([getCurrentChat().id], {confirmTitle:'Удалить чат?'});
      try { await replaceWorkspaceAtomically(window.__documentWorkspaceBackup); }
      catch { deleteRestoreRejected = true; }
      confirmDeletion(true);
      await deleting;
    } finally { confirmDialog = confirm; }
    const backup = (await buildBackupPayloadWithDocuments()).documents;
    return { owned: backup.docs.some(doc => doc.id === window.__documentChatTest.docId || doc.name === 'race.txt'),
      shared: backup.docs.some(doc => doc.id === 'shared-doc'), deleteRestoreRejected };
  })()`);
  assert.equal(restoreRejected, true, 'restore cannot race an upload to the same chat ID');
  assert.deepEqual(remaining, { owned: false, shared: true, deleteRestoreRejected: true },
    'chat deletion excludes concurrent restore, removes its documents and keeps project documents');
  return ['100k-word composer upload', 'per-chat mode', 'four local JSON actions', 'incremental deep answer recovers from a reasoning limit with unchanged evidence', 'planning timeout falls back to streaming with evidence', 'source isolation', 'no auxiliary search', 'restore guard', 'chat deletion'];
});
