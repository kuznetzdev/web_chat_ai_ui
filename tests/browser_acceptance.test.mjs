import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createStaticServer } from '../server.js';
import {
  BrowserController,
  closeServer,
  findBrowserExecutable,
  listen,
} from './browser_harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

function mockApiInitScript() {
  return String.raw`
(() => {
  const realFetch = window.fetch.bind(window);
  const requests = [];
  window.__browserAcceptance = { requests };

  function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  window.fetch = async (input, init = {}) => {
    const rawUrl = typeof input === 'string' ? input : input?.url;
    const url = new URL(rawUrl, location.href);

    if (url.pathname === '/models') {
      requests.push({ path: url.pathname, method: init.method || 'GET' });
      return jsonResponse({ data: [{ id: 'browser-mock' }, { id: 'builder-mock' }] });
    }

    if (url.pathname === '/chat/completions') {
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ path: url.pathname, method: init.method || 'POST', body });

      const isBuilder = (body.messages || []).some((message) => String(message.content || '').includes('<agent-config>'));
      if (isBuilder) {
        return jsonResponse({
          choices: [{
            message: {
              content: [
                'Р“РѕС‚РѕРІРѕ.',
                '<agent-config>',
                JSON.stringify({
                  name: 'Browser Agent',
                  systemPrompt: 'РћС‚РІРµС‡Р°Р№ С‚РѕР»СЊРєРѕ РїРѕ РїСЂРѕРІРµСЂРµРЅРЅС‹Рј РґР°РЅРЅС‹Рј РёР· Р·Р°РіСЂСѓР¶РµРЅРЅС‹С… С„Р°Р№Р»РѕРІ.',
                  temperature: 0.2,
                  modes: {
                    filesOnly: true,
                    citeFiles: true,
                    autoCompact: true,
                    stream: false,
                  },
                  retrieval: {
                    enabled: true,
                    topK: 4,
                    chunkSize: 800,
                    chunkOverlap: 80,
                    threshold: 0.2,
                  },
                  retryPolicy: {
                    maxRetries: 2,
                    timeoutMs: 45000,
                  },
                  outputStyle: {
                    language: 'ru',
                    verbosity: 'concise',
                    format: 'markdown',
                  },
                }),
                '</agent-config>',
              ].join('\n'),
            },
          }],
        });
      }

      if (body.stream) {
        const chunks = [
          'data: {"choices":[{"delta":{"reasoning_content":"РџСЂРѕРІРµСЂСЏСЋ РїСЂРёР»РѕР¶РµРЅРЅС‹Рµ РёСЃС‚РѕС‡РЅРёРєРё."}}]}',
          '',
          'data: {"choices":[{"delta":{"content":"РћС‚РІРµС‚ РёР· mock API РїРѕ С„Р°Р№Р»Р°Рј [F1]."}}]}',
          '',
          'data: [DONE]',
          '',
        ].join('\n');

        return new Response(chunks, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }

      return jsonResponse({
        choices: [{
          message: {
            content: 'РќРµСЃС‚СЂРёРјРёРЅРіРѕРІС‹Р№ РѕС‚РІРµС‚ РёР· mock API.',
          },
        }],
      });
    }

    return realFetch(input, init);
  };
})();
`;
}

async function openApp(page, origin, viewport) {
  await page.setViewport(viewport);
  await page.addInitScript(mockApiInitScript());
  await page.navigate(`${origin}/`);
  await page.waitFor('window.LocalChatAI?.app && document.querySelector("#messageInput")', 10_000);
}

async function configureMockConnection(page, origin) {
  await page.click('#openSettingsBtn');
  await page.waitFor('document.querySelector("#settingsPanel")?.classList.contains("open")');
  await page.fill('#baseUrl', origin);
  await page.fill('#apiKey', 'test-key');
  await page.fill('#modelInput', 'browser-mock');
  await page.click('#loadModelsBtn');
  await page.waitFor('Array.from(document.querySelector("#modelSelect").options).some((option) => option.value === "browser-mock")');
  await page.setChecked('#thinkingToggle', true);
}

async function uploadTextFixtures(page) {
  const uploaded = await page.evaluate(`(() => {
    const composer = document.querySelector('#composer');
    const transfer = new DataTransfer();
    transfer.items.add(new File(['Plain text fixture for browser acceptance.'], 'notes.txt', { type: 'text/plain' }));
    transfer.items.add(new File([JSON.stringify({ stage: 12, ok: true })], 'payload.json', { type: 'application/json' }));
    transfer.items.add(new File(['<article><h1>HTML fixture</h1><p>Safe body text.</p></article>'], 'page.html', { type: 'text/html' }));
    composer.dispatchEvent(new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    }));
    return transfer.files.length;
  })()`);

  assert.equal(uploaded, 3);
  await page.waitFor('document.querySelectorAll("#pendingFiles .pending-chip").length === 3', 5_000);
}

async function sendChatMessage(page) {
  await page.fill('#messageInput', 'РЎРґРµР»Р°Р№ РєСЂР°С‚РєСѓСЋ СЃРІРѕРґРєСѓ РїРѕ Р·Р°РіСЂСѓР¶РµРЅРЅС‹Рј С„Р°Р№Р»Р°Рј.');
  await page.waitFor('!document.querySelector("#sendBtn").disabled');
  await page.click('#sendBtn');
  await page.waitFor('document.querySelector("#messageList")?.textContent.includes("РћС‚РІРµС‚ РёР· mock API")', 8_000);
  await page.waitFor('document.querySelector(".thinking-block")', 5_000);
}

async function assertComposerKeyboardShortcuts(page) {
  const ctrlResult = await page.evaluate(`(() => {
    const input = document.querySelector('#messageInput');
    input.value = 'РџРµСЂРІР°СЏ СЃС‚СЂРѕРєР°';
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const beforeRequests = window.__browserAcceptance.requests.length;
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    const notCanceled = input.dispatchEvent(event);
    return {
      value: input.value,
      defaultPrevented: event.defaultPrevented || !notCanceled,
      requestsUnchanged: window.__browserAcceptance.requests.length === beforeRequests,
    };
  })()`);

  assert.deepEqual(ctrlResult, {
    value: 'РџРµСЂРІР°СЏ СЃС‚СЂРѕРєР°\n',
    defaultPrevented: true,
    requestsUnchanged: true,
  });

  const imeResult = await page.evaluate(`(() => {
    const input = document.querySelector('#messageInput');
    const beforeRequests = window.__browserAcceptance.requests.length;
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    input.dispatchEvent(event);
    return {
      defaultPrevented: event.defaultPrevented,
      requestsUnchanged: window.__browserAcceptance.requests.length === beforeRequests,
    };
  })()`);

  assert.deepEqual(imeResult, {
    defaultPrevented: false,
    requestsUnchanged: true,
  });

  await page.fill('#messageInput', 'РџСЂРѕРІРµСЂРєР° РѕС‚РїСЂР°РІРєРё РѕР±С‹С‡РЅС‹Рј Enter.');
  const beforeSend = await page.evaluate('window.__browserAcceptance.requests.length');
  await page.evaluate(`(() => {
    const input = document.querySelector('#messageInput');
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    }));
  })()`);
  await page.waitFor(`window.__browserAcceptance.requests.length > ${beforeSend}`, 8_000);
  await page.waitFor('document.querySelector("#messageInput")?.value === ""', 8_000);
}

async function inspectContext(page) {
  await page.click('#contextInspectorBtn');
  await page.waitFor('document.querySelector("#dialogBackdrop")?.classList.contains("visible")');
  const inspector = await page.evaluate(`(() => {
    const text = document.querySelector('#dialogExtra textarea')?.value || '';
    return {
      hasFileSources: text.includes('"fileSources"'),
      hasCompact: text.includes('"compact"'),
      hasAutoCompactMode: text.includes('"autoCompact"'),
      hasPayload: text.includes('"payload"'),
      hasUploadedFile: text.includes('notes.txt') && text.includes('payload.json') && text.includes('page.html'),
    };
  })()`);

  assert.deepEqual(inspector, {
    hasFileSources: true,
    hasCompact: true,
    hasAutoCompactMode: true,
    hasPayload: true,
    hasUploadedFile: true,
  });
  await page.click('#dialogOk');
  await page.waitFor('!document.querySelector("#dialogBackdrop")?.classList.contains("visible")');
}

async function assertPromptAndProjectContextToggles(page) {
  await page.click('#openSettingsBtn');
  await page.waitFor('document.querySelector("#settingsPanel")?.classList.contains("open")');
  await page.fill('#systemPrompt', 'SYS_PROMPT_AUDIT_ONLY');
  await page.evaluate(`(() => {
    const app = window.LocalChatAI?.app;
    if (app?.state) {
      app.state.projectMemories.inbox = {
        ...(app.state.projectMemories.inbox || {}),
        raw: 'PROJECT CONTEXT',
        enabled: true,
        sourceCount: 1,
        updatedAt: new Date().toISOString(),
      };
      const chat = app.state.chats.find((c) => c.id === app.state.currentChatId);
      if (chat) {
        chat.projectId = 'inbox';
        chat.useProjectMemory = true;
      }
    }
    for (const id of ['systemPromptToggle', 'chatUseProjectMemoryToggle']) {
      const el = document.querySelector('#' + id);
      if (el && !el.checked) el.click();
    }
    document.querySelector('#closeSettingsBtn')?.click();
  })()`);
  await page.waitFor('!document.querySelector("#settingsPanel")?.classList.contains("open")');

  await page.click('#contextInspectorBtn');
  await page.waitFor('document.querySelector("#dialogBackdrop")?.classList.contains("visible")');
  const enabledInspector = await page.evaluate(`(() => {
    const text = document.querySelector('#dialogExtra textarea')?.value || '';
    return {
      hasSystemPrompt: text.includes('SYS_PROMPT_AUDIT_ONLY'),
      hasProjectContext: text.includes('PROJECT CONTEXT'),
      reportsSystemPrompt: text.includes('"systemPrompt"') && text.includes('"includedInPayload": true'),
      reportsProjectContext: text.includes('"projectContext"') && text.includes('"enabled": true'),
    };
  })()`);
  assert.equal(enabledInspector.hasSystemPrompt, true);
  assert.equal(enabledInspector.hasProjectContext, true);
  assert.equal(enabledInspector.reportsSystemPrompt, true);
  assert.equal(enabledInspector.reportsProjectContext, true);
  await page.click('#dialogOk');
  await page.waitFor('!document.querySelector("#dialogBackdrop")?.classList.contains("visible")');

  await page.click('#openSettingsBtn');
  await page.waitFor('document.querySelector("#settingsPanel")?.classList.contains("open")');
  await page.evaluate(`(() => {
    for (const id of ['systemPromptToggle', 'chatUseProjectMemoryToggle']) {
      const el = document.querySelector('#' + id);
      if (el && el.checked) el.click();
    }
    document.querySelector('#closeSettingsBtn')?.click();
  })()`);
  await page.waitFor('!document.querySelector("#settingsPanel")?.classList.contains("open")');

  await page.click('#contextInspectorBtn');
  await page.waitFor('document.querySelector("#dialogBackdrop")?.classList.contains("visible")');
  const disabledInspector = await page.evaluate(`(() => {
    const text = document.querySelector('#dialogExtra textarea')?.value || '';
    return {
      hasSystemPromptInPayload: text.includes('SYS_PROMPT_AUDIT_ONLY') && text.includes('"includedInPayload": true'),
      hasProjectContextInPayload: text.includes('PROJECT CONTEXT') && text.includes('"includedInPayload": true'),
      reportsProjectContextOff: text.includes('"projectContext"') && text.includes('"enabled": false'),
    };
  })()`);
  assert.equal(disabledInspector.hasSystemPromptInPayload, false);
  assert.equal(disabledInspector.hasProjectContextInPayload, false);
  assert.equal(disabledInspector.reportsProjectContextOff, true);
  await page.click('#dialogOk');
  await page.waitFor('!document.querySelector("#dialogBackdrop")?.classList.contains("visible")');
}

async function assertSettingsPanelLayout(page) {
  await page.click('#openSettingsBtn');
  await page.waitFor('document.querySelector("#settingsPanel")?.classList.contains("open")');
  const layout = await page.evaluate(`(() => {
    const panel = document.querySelector('#settingsPanel');
    const box = panel?.querySelector('.settings-box');
    const ids = ['projectSelect', 'promptTemplateSelect', 'projectMemoryView', 'systemPrompt'];
    const cards = ids.map((id) => {
      const card = document.querySelector('#' + id)?.closest('.card');
      return card ? {
        id,
        left: card.getBoundingClientRect().left,
        right: card.getBoundingClientRect().right,
        top: card.getBoundingClientRect().top,
        bottom: card.getBoundingClientRect().bottom,
        width: card.getBoundingClientRect().width,
      } : null;
    }).filter(Boolean);
    const overlaps = cards.some((card, index) => {
      return cards.slice(index + 1).some((next) => {
        const separated = card.right <= next.left || next.right <= card.left || card.bottom <= next.top || next.bottom <= card.top;
        return !separated;
      });
    });
    const toggleRects = ['chatUseProjectMemoryToggle', 'systemPromptToggle', 'projectSelect', 'systemPrompt']
      .map((id) => document.querySelector('#' + id)?.getBoundingClientRect())
      .map((rect) => rect ? { width: rect.width, height: rect.height } : { width: 0, height: 0 });
    return {
      hasAllCards: cards.length === ids.length,
      overlaps,
      pageNoHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth + 1,
      settingsNoHorizontalScroll: box ? box.scrollWidth <= box.clientWidth + 1 : false,
      controlsVisible: toggleRects.every((rect) => rect.width > 0 && rect.height > 0),
      cardsFitPanel: box ? cards.every((card) => card.width <= box.clientWidth + 1) : false,
    };
  })()`);

  assert.deepEqual(layout, {
    hasAllCards: true,
    overlaps: false,
    pageNoHorizontalScroll: true,
    settingsNoHorizontalScroll: true,
    controlsVisible: true,
    cardsFitPanel: true,
  });
  await page.click('#closeSettingsBtn');
  await page.waitFor('!document.querySelector("#settingsPanel")?.classList.contains("open")');
}

async function assertReleaseAuditAccessibility(page) {
  const initial = await page.evaluate(`(() => {
    const panel = document.querySelector('#settingsPanel');
    const labelledToggles = Array.from(document.querySelectorAll('.toggle input[type="checkbox"]'))
      .every((input) => {
        const labelId = input.getAttribute('aria-labelledby');
        return labelId && document.getElementById(labelId)?.classList.contains('toggle-title');
      });
    return {
      settingsHidden: panel?.getAttribute('aria-hidden') === 'true',
      settingsInert: panel?.inert === true,
      labelledToggles,
      apiKeyAutocomplete: document.querySelector('#apiKey')?.getAttribute('autocomplete'),
      labels: ['renameTopBtn', 'attachBtn', 'previewToggleBtn', 'sendBtn', 'closePreviewBtn', 'agentDialogCloseBtn']
        .map((id) => [id, document.querySelector('#' + id)?.getAttribute('aria-label')]),
    };
  })()`);
  assert.equal(initial.settingsHidden, true);
  assert.equal(initial.settingsInert, true);
  assert.equal(initial.labelledToggles, true);
  assert.equal(initial.apiKeyAutocomplete, 'off');
  for (const [id, label] of initial.labels) {
    assert.equal(Boolean(label), true, `${id} must have aria-label`);
  }

  await page.click('#openSettingsBtn');
  await page.waitFor('document.querySelector("#settingsPanel")?.inert === false');
  await page.click('#closeSettingsBtn');
  await page.waitFor('document.querySelector("#settingsPanel")?.inert === true');

  await page.click('#commandMenuBtn');
  await page.waitFor('document.querySelector("#commandBackdrop")?.classList.contains("visible")');
  const commandA11y = await page.evaluate(`(() => ({
    listActive: document.querySelector('#commandList')?.getAttribute('aria-activedescendant'),
    inputActive: document.querySelector('#commandSearch')?.getAttribute('aria-activedescendant'),
    activeOptionExists: Boolean(document.getElementById(document.querySelector('#commandList')?.getAttribute('aria-activedescendant') || '')),
    focused: document.activeElement?.id,
  }))()`);
  assert.equal(Boolean(commandA11y.listActive), true);
  assert.equal(commandA11y.inputActive, commandA11y.listActive);
  assert.equal(commandA11y.activeOptionExists, true);
  assert.equal(commandA11y.focused, 'commandSearch');
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await page.waitFor('!document.querySelector("#commandBackdrop")?.classList.contains("visible")');

  await page.click('#previewToggleBtn');
  await page.waitFor('!document.querySelector("#markdownPreviewContainer")?.classList.contains("hidden")');
  await page.click('#closePreviewBtn');
  await page.waitFor('document.querySelector("#markdownPreviewContainer")?.classList.contains("hidden")');
}

async function runAiBuilder(page) {
  await page.click('#agentBuilderBtn');
  await page.waitFor('document.querySelector("#builderBackdrop")?.classList.contains("visible")');
  await page.fill('#builderInput', 'РЎРѕР±РµСЂРё Р°РіРµРЅС‚Р° РґР»СЏ Р°РЅР°Р»РёР·Р° Р»РѕРєР°Р»СЊРЅС‹С… РґРѕРєСѓРјРµРЅС‚РѕРІ.');
  await page.click('#builderSendBtn');
  await page.waitFor('document.querySelector("#builderMessages")?.textContent.includes("Browser Agent")', 8_000);
  await page.click('#builderApplyBtn');
  await page.waitFor('document.querySelector("#agentDialogBackdrop")?.classList.contains("visible")');
  const prefill = await page.evaluate(`(() => ({
    name: document.querySelector('#agentNameInput')?.value,
    prompt: document.querySelector('#agentSystemPrompt')?.value,
    temperature: document.querySelector('#agentTemperature')?.value,
    retrieval: document.querySelector('#agentRetrievalToggle')?.checked,
    topK: document.querySelector('#agentTopK')?.value,
    chunkSize: document.querySelector('#agentChunkSize')?.value,
    timeoutMs: document.querySelector('#agentTimeoutMs')?.value,
    outputLang: document.querySelector('#agentOutputLang')?.value,
    verbosity: document.querySelector('#agentVerbosity')?.value,
  }))()`);
  assert.equal(prefill.name, 'Browser Agent');
  assert.equal(prefill.prompt.length > 20, true);
  assert.equal(prefill.temperature, '0.2');
  assert.equal(prefill.retrieval, true);
  assert.equal(prefill.topK, '4');
  assert.equal(prefill.chunkSize, '800');
  assert.equal(prefill.timeoutMs, '45000');
  assert.equal(prefill.outputLang, 'ru');
  assert.equal(prefill.verbosity, 'concise');
  await page.click('#agentDialogCancel');
}

async function assertDesktopAndPayload(page) {
  const result = await page.evaluate(`(() => {
    const requests = window.__browserAcceptance.requests;
    const chatRequests = requests.filter((request) => request.path === '/chat/completions');
    const normalChat = chatRequests.find((request) => request.body.stream === true);
    const builderChat = chatRequests.find((request) => request.body.stream === false);
    const userPayload = JSON.stringify(normalChat?.body?.messages || []);
    return {
      title: document.title,
      modelsRequests: requests.filter((request) => request.path === '/models').length,
      chatRequests: chatRequests.length,
      normalRequestOk: Boolean(normalChat?.body?.messages?.length),
      normalHasLegacyThinking: Boolean(normalChat?.body?.thinking),
      normalMentionsFiles: ['notes.txt', 'payload.json', 'page.html'].every((name) => userPayload.includes(name)),
      builderHasAgentPrompt: (builderChat?.body?.messages || []).some((message) => String(message.content || '').includes('<agent-config>')),
      inputWidth: Math.round(document.querySelector('#messageInput').getBoundingClientRect().width),
      sendWidth: Math.round(document.querySelector('#sendBtn').getBoundingClientRect().width),
    };
  })()`);

  assert.equal(result.title, 'Local Chat AI UI');
  assert.equal(result.modelsRequests >= 1, true);
  assert.equal(result.chatRequests >= 2, true);
  assert.equal(result.normalRequestOk, true);
  assert.equal(result.normalHasLegacyThinking, false);
  assert.equal(result.normalMentionsFiles, true);
  assert.equal(result.builderHasAgentPrompt, true);
  assert.equal(result.inputWidth > 200, true);
  assert.equal(result.sendWidth >= 30, true);
}

async function assertEndpointAndAgentSafety(page, origin) {
  const result = await page.evaluate(`(() => {
    const app = window.LocalChatAI?.app;
    const before = {
      baseUrl: document.querySelector('#baseUrl')?.value,
      apiKey: document.querySelector('#apiKey')?.value,
      modelId: document.querySelector('#modelInput')?.value,
    };
    app.state.agents = [{
      id: 'safe-agent',
      name: 'Safe Agent',
      systemPrompt: 'SAFE_AGENT_PROMPT',
      generationParams: { temperature: 0.11 },
      modes: { stream: false, filesOnly: true, citeFiles: false, autoCompact: false },
      retrieval: { enabled: true, topK: 2, chunkSize: 300 },
      files: [{ id: 'af1', name: 'agent.txt', text: 'agent retrieval text', size: 20 }],
    }];
    app.selectAgent('safe-agent');
    return {
      endpoints: {
        chat: app.buildEndpointUrl('${origin}', 'chat'),
        images: app.buildEndpointUrl('${origin}', 'images'),
        embeddings: app.buildEndpointUrl('${origin}', 'embeddings'),
      },
      before,
      after: {
        baseUrl: document.querySelector('#baseUrl')?.value,
        apiKey: document.querySelector('#apiKey')?.value,
        modelId: document.querySelector('#modelInput')?.value,
        systemPrompt: document.querySelector('#systemPrompt')?.value,
        stream: document.querySelector('#streamToggle')?.checked,
        filesOnly: document.querySelector('#filesOnlyToggle')?.checked,
        citeFiles: document.querySelector('#citeFilesToggle')?.checked,
        autoCompact: document.querySelector('#autoCompactToggle')?.checked,
      },
    };
  })()`);
  assert.equal(result.endpoints.chat, `${origin}/chat/completions`);
  assert.equal(result.endpoints.images, `${origin}/images/generations`);
  assert.equal(result.endpoints.embeddings, `${origin}/embeddings`);
  assert.equal(result.after.baseUrl, result.before.baseUrl);
  assert.equal(result.after.apiKey, result.before.apiKey);
  assert.equal(result.after.modelId, result.before.modelId);
  assert.equal(result.after.systemPrompt, 'SAFE_AGENT_PROMPT');
  assert.equal(result.after.stream, false);
  assert.equal(result.after.filesOnly, true);
  assert.equal(result.after.citeFiles, false);
  assert.equal(result.after.autoCompact, false);
}

async function runViewportSmoke(page, origin, viewport) {
  await page.setViewport(viewport);
  await page.navigate(`${origin}/`);
  await page.waitFor('window.LocalChatAI?.app && document.querySelector("#messageInput")', 10_000);
  const result = await page.evaluate(`(() => {
    const input = document.querySelector('#messageInput').getBoundingClientRect();
    const send = document.querySelector('#sendBtn').getBoundingClientRect();
    const openSettings = document.querySelector('#openSettingsBtn').getBoundingClientRect();
    return {
      appReady: document.querySelector('#appStatus')?.textContent.length > 0,
      inputWidth: Math.round(input.width),
      sendWidth: Math.round(send.width),
      settingsVisible: openSettings.width > 0 && openSettings.height > 0,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  })()`);

  assert.equal(result.appReady, true);
  assert.equal(result.inputWidth > 120, true);
  assert.equal(result.sendWidth >= 30, true);
  assert.equal(result.settingsVisible, true);
  assert.equal(result.viewportWidth, viewport.width);
  assert.equal(result.viewportHeight, viewport.height);
}

const executablePath = findBrowserExecutable();
if (!executablePath) {
  console.log(JSON.stringify({
    ok: true,
    skipped: true,
    reason: 'Chromium-compatible browser executable was not found',
  }, null, 2));
  process.exit(0);
}

const server = createStaticServer(root);
const origin = await listen(server);
const browser = await BrowserController.launch(executablePath);

try {
  const page = await browser.newPage();

  await openApp(page, origin, { width: 1366, height: 900, mobile: false });
  await configureMockConnection(page, origin);
  await uploadTextFixtures(page);
  await sendChatMessage(page);
  await inspectContext(page);
  await assertPromptAndProjectContextToggles(page);
  await assertSettingsPanelLayout(page);
  await assertReleaseAuditAccessibility(page);
  await runAiBuilder(page);
  await assertEndpointAndAgentSafety(page, origin);
  await assertDesktopAndPayload(page);
  await assertComposerKeyboardShortcuts(page);
  await runViewportSmoke(page, origin, { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
  await runViewportSmoke(page, origin, { width: 1280, height: 720, mobile: false });

  page.assertNoBrowserErrors();

  console.log(JSON.stringify({
    ok: true,
    browser: executablePath,
    origin,
    checks: [
      'local server.js static app load',
      'mocked /models without external API',
      'mocked /chat/completions without external API',
      'message send with streaming response',
      'AI Builder modal and preview',
      'Thinking toggle request does not require legacy body.thinking',
      'rendered reasoning block',
      'txt/json/html file upload',
      'Context Inspector payload and compact markers',
      'system prompt and project context toggles',
      'settings panel control layout',
      'composer Enter send and Ctrl+Enter newline',
      'desktop viewport smoke',
      'mobile viewport smoke',
    ],
  }, null, 2));
} finally {
  await browser.close();
  await closeServer(server);
}
