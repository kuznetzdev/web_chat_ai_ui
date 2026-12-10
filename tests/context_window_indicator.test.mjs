import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(resolve(root, 'src/constants.js'), 'utf8'), context);
vm.runInContext(readFileSync(resolve(root, 'src/app_compaction.js'), 'utf8'), context);

const meterState = vm.runInContext('contextWindowMeterState', context);
assert.equal(vm.runInContext('typeof contextWindowIndicatorState', context), 'function', 'mode-aware meter state should be independently testable');
const indicatorState = vm.runInContext('contextWindowIndicatorState', context);
assert.equal(typeof meterState, 'function', 'meter calculation should be independently testable');
assert.deepEqual(
  JSON.parse(JSON.stringify(meterState(213000, 262144, 4096))),
  { usedTokens: 213000, windowTokens: 262144, budgetTokens: 257984, percent: 83, overLimit: false },
);
assert.deepEqual(
  JSON.parse(JSON.stringify(meterState(32000, 16000, 2000))),
  { usedTokens: 32000, windowTokens: 16000, budgetTokens: 13936, percent: 100, overLimit: true },
);
assert.equal(meterState(1, 1000, 2000).percent, 100, 'nonzero usage with no input budget should show full utilization');
assert.equal(meterState(0, 1000, 2000).percent, 0, 'empty request with no input budget should remain at zero');
assert.equal(meterState(-10, 0, 0).percent, 0);
assert.equal(meterState(0, 1000).budgetTokens, 0, 'a response reserve larger than the window must not fabricate an input token');
assert.equal(indicatorState('image', 100, 32000), null, 'the chat input meter should not appear for image generation');
assert.equal(indicatorState('embeddings', 100, 32000), null, 'the chat input meter should not appear for embeddings');
assert.equal(indicatorState('chat', 100, 32000).usedTokens, 100);

const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const css = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
const settings = readFileSync(resolve(root, 'src/app_settings.js'), 'utf8');
assert.match(html, /id="contextWindowIndicator"/);
assert.match(html, /id="contextWindowTokens"/);
assert.match(html, /id="contextWindowTokensInput"/);
assert.match(html, /id="contextWindowIndicator" role="group"/, 'the frequently updated meter must not be a live region');
assert.match(css, /\.context-window-indicator[\s\S]*conic-gradient/);
assert.match(css, /\.context-window-indicator\[hidden\]\{display:none\}/, 'hidden modes must not reserve composer space');
assert.match(css, /\.context-window-ring:after\{[^}]*background:var\(--composer-zone\)/, 'ring center should match the composer background');
assert.match(views, /contextWindowIndicatorState\(/);
assert.match(views, /DEFAULT_RESPONSE_RESERVE_TOKENS/);
assert.match(views, /contextWindowIndicatorState\(/);
assert.match(views, /contextWindowTokens/);
const resolveWindow = views.match(/function compactModelWindow\(settings=\{\}\)\{([\s\S]*?)\nfunction compactStatusLabel/);
assert.ok(resolveWindow, 'effective context window resolver should be present');
assert.doesNotMatch(resolveWindow[1], /document\.getElementById/, 'context window resolution must not depend on another chat’s live form');
assert.match(views, /formatPayloadTokenCount\(meter\.budgetTokens\)/, 'displayed denominator should match the percentage budget');
assert.match(views, /contextWindowTokens\.textContent=`≈\$\{formatPayloadTokenCount\(tokens\)\} токенов · ≈\$\{formatPayloadTokenCount\(meter\.budgetTokens\)\} токенов · \$\{meter\.percent\}%`/, 'visible meter label should use readable token units and separators, not placeholders');
assert.match(views, /\\u0414\\u043e\\u0441\\u0442\\u0443\\u043f\\u043d\\u044b\\u0439 \\u0431\\u044e\\u0434\\u0436\\u0435\\u0442 \\u0432\\u0445\\u043e\\u0434\\u0430/, 'meter label should clarify that it shows input budget, not total context occupancy');
assert.match(settings, /contextWindowTokensInput/);
assert.match(settings, /label:'Окно контекста модели',min:4096,max:2000000,integer:true/);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'context usage percentage and overflow',
    'composer meter and manual window setting contract',
    'effective context window integration',
  ],
}, null, 2));
