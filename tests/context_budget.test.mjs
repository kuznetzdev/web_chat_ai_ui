import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(resolve(root, 'src/constants.js'), 'utf8'), context);
vm.runInContext(readFileSync(resolve(root, 'src/context_window.js'), 'utf8'), context);
vm.runInContext(readFileSync(resolve(root, 'src/app_compaction.js'), 'utf8'), context);

const contextWindow = vm.runInContext('window.LocalChatAI.contextWindow', context);
const resolveModelContextWindow = contextWindow.resolveModelContextWindow;
const resolveInputTokenBudget = contextWindow.resolveInputTokenBudget;
const sourceContextTokenBudget = vm.runInContext('sourceContextTokenBudget', context);

// --- Ручное окно контекста должно приниматься как есть -----------------------
assert.equal(resolveModelContextWindow({ contextWindowTokens: 2048 }), 2048, 'manual 2048 window must be honored');
assert.equal(resolveModelContextWindow({ contextWindowTokens: 4096 }), 4096, 'manual 4096 window must be honored');
assert.equal(resolveModelContextWindow({ contextWindowTokens: 8192 }), 8192, 'manual 8192 window must be honored');
assert.equal(resolveModelContextWindow({ contextWindowTokens: '8192' }), 8192, 'manual window may arrive as a string');
assert.equal(resolveModelContextWindow({ contextWindowTokens: 128 }), contextWindow.CHAT_FALLBACK_WINDOW_TOKENS, 'absurdly small manual window must fall back to the chat default');
assert.equal(resolveModelContextWindow({ contextWindowTokens: 99999999 }), contextWindow.MAX_CONTEXT_WINDOW_TOKENS, 'manual window must be capped');

// --- Неизвестная модель: doc-режим не должен получать 32000 -----------------
assert.equal(
  resolveModelContextWindow({ modelId: 'unknown-model' }, { docReadingMode: true }),
  contextWindow.DOC_MODE_FALLBACK_WINDOW_TOKENS,
  'unknown model in doc mode must use the conservative 4096 default',
);
assert.equal(
  resolveModelContextWindow({ modelId: 'unknown-model' }),
  contextWindow.CHAT_FALLBACK_WINDOW_TOKENS,
  'unknown model in chat mode keeps the historical 32000 default',
);
assert.equal(
  resolveModelContextWindow({ modelId: 'unknown-model', operationMode: 'doc_read' }),
  contextWindow.DOC_MODE_FALLBACK_WINDOW_TOKENS,
  'operationMode=doc_read must select the doc default',
);
assert.equal(
  resolveModelContextWindow({ modelId: 'known', docReadingMode: true }, { modelDetails: { known: { contextWindow: 8192 } } }),
  8192,
  'known model metadata must win over the doc default',
);

// --- Бюджет входа не должен превышать реальное окно -------------------------
const tiny = resolveInputTokenBudget({ contextWindowTokens: 2048, maxTokens: 256 }, { docReadingMode: true });
assert.equal(tiny.windowTokens, 2048);
assert.equal(tiny.responseReserve, 256);
assert.equal(tiny.budgetTokens, 2048 - 256 - contextWindow.WIRE_RESERVE_TOKENS);
assert.ok(tiny.budgetTokens > 0 && tiny.budgetTokens < 2048, 'input budget must stay inside the window');

const docDefault = resolveInputTokenBudget({ contextWindowTokens: 8192 }, { docReadingMode: true });
assert.equal(docDefault.windowTokens, 8192);
assert.ok(docDefault.budgetTokens > 0 && docDefault.budgetTokens < 8192, 'doc budget must stay inside the window');

const chatDefault = resolveInputTokenBudget({ modelId: 'unknown-model' });
assert.ok(chatDefault.budgetTokens > 0 && chatDefault.budgetTokens < 32000, 'chat budget must stay inside the window');

// Ни один ручной размер окна не должен давать бюджет больше окна.
for (const windowTokens of [2048, 4096, 8192]) {
  for (const maxTokens of [null, 256, 512, 4096]) {
    const budget = resolveInputTokenBudget({ contextWindowTokens: windowTokens, maxTokens }, { docReadingMode: true });
    assert.ok(budget.budgetTokens >= 0, `budget must not be negative for ${windowTokens}/${maxTokens}`);
    assert.ok(
      budget.budgetTokens <= windowTokens,
      `budget ${budget.budgetTokens} must not exceed window ${windowTokens} (maxTokens ${maxTokens})`,
    );
  }
}

// --- Бюджет источников больше не поднимает пол до 4096 ----------------------
const sourceBudget2048 = sourceContextTokenBudget({ contextWindowTokens: 2048, maxTokens: 512, docReadingMode: true });
assert.ok(sourceBudget2048 > 0, 'a 2048 window must still leave some source budget');
assert.ok(sourceBudget2048 <= 2048 - 512, `source budget ${sourceBudget2048} must fit the remaining window`);

const sourceBudgetDocUnknown = sourceContextTokenBudget({ modelId: 'unknown-model', docReadingMode: true });
assert.ok(sourceBudgetDocUnknown > 0);
assert.ok(sourceBudgetDocUnknown <= contextWindow.DOC_MODE_FALLBACK_WINDOW_TOKENS, 'doc source budget must use the 4096 window, not 32000');

const sourceBudgetExplicit = sourceContextTokenBudget({ contextWindowTokens: 2048, sourceContextTokenBudget: 999999 });
assert.ok(sourceBudgetExplicit <= 24000, 'explicit source budget must remain bounded');

const sourceBudgetNoRoom = sourceContextTokenBudget({ contextWindowTokens: 2048, maxTokens: 2048 });
assert.equal(sourceBudgetNoRoom, 0, 'a response reserve that consumes the window must not fabricate source budget');

// --- Статические контракты подключения --------------------------------------
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
const settings = readFileSync(resolve(root, 'src/app_settings.js'), 'utf8');

assert.match(html, /src="src\/context_window\.js\?v=[^"]+"><\/script>/, 'context_window.js must be loaded by the page');
const viewsIndex = html.indexOf('src/app_views.js');
const contextIndex = html.indexOf('src/context_window.js');
assert.ok(contextIndex >= 0 && viewsIndex >= 0 && contextIndex < viewsIndex, 'context_window.js must load before app_views.js');
assert.match(views, /LocalChatAI\?\.contextWindow/, 'compactModelWindow must delegate to the shared resolver');
assert.match(settings, /contextWindowTokensInput',label:'[^']+',min:512,/, 'manual context window must accept 2048');
assert.match(html, /id="contextWindowTokensInput"[^>]*min="512"/, 'the manual window input must accept 2048');

console.log(JSON.stringify({
  ok: true,
  checks: [
    'manual 2048/4096/8192 windows honored',
    'doc-mode unknown model falls back to 4096',
    'input budget never exceeds the window',
    'source budget is not floored at 4096',
    'shared resolver wired into ui and settings',
  ],
}, null, 2));
