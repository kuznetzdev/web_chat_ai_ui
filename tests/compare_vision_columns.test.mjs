import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function createBrowserSandbox() {
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return vm.createContext(sandbox);
}

function runBrowserScript(context, relativePath) {
  const code = readFileSync(resolve(root, relativePath), 'utf8');
  vm.runInContext(code, context, { filename: relativePath });
}

const context = createBrowserSandbox();
runBrowserScript(context, 'src/constants.js');
runBrowserScript(context, 'src/core.js');

const {
  buildCompareVisionSkipError,
  shouldSkipCompareModelForVision,
} = context.LocalChatAI.core;

assert.equal(typeof buildCompareVisionSkipError, 'function');
assert.equal(typeof shouldSkipCompareModelForVision, 'function');

const err = buildCompareVisionSkipError('text-only-model');
assert.equal(err.kind, 'vision_unsupported');
assert.match(err.title, /не отправлен|vision|изображен/i);
assert.match(err.message, /text-only-model/);
assert.match(err.message, /не поддерж/i);
assert.ok(err.hint);

assert.equal(shouldSkipCompareModelForVision({ imageInput: false }, true), true);
assert.equal(shouldSkipCompareModelForVision({ imageInput: true }, true), false);
assert.equal(shouldSkipCompareModelForVision({ imageInput: null }, true), false);
assert.equal(shouldSkipCompareModelForVision({ imageInput: false }, false), false);
assert.equal(shouldSkipCompareModelForVision(null, true), false);

const requests = readFileSync(resolve(root, 'src/app_requests.js'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
const css = readFileSync(resolve(root, 'src/styles.css'), 'utf8');

assert.match(requests, /shouldSkipCompareModelForVision|buildCompareVisionSkipError/);
assert.match(requests, /vision_unsupported|compareModelVisionSkip/);
assert.match(views, /compare-error-card/);
assert.match(css, /\.compare-error-card/);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'compare vision skip error builder',
    'shouldSkipCompareModelForVision matrix',
    'compare request/view/css wiring markers',
  ],
}, null, 2));
