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
runBrowserScript(context, 'src/provider_adapter.js');

const { core } = context.LocalChatAI;
const providerAdapter = context.LocalChatAI.providerAdapter;

assert.equal(core.normalizeImageInputOverride('auto'), null);
assert.equal(core.normalizeImageInputOverride('true'), true);
assert.equal(core.normalizeImageInputOverride('false'), false);
assert.equal(core.normalizeImageInputOverride(undefined), null);

const forceOn = core.modelCapabilitiesOverrideFromImageInput(true);
assert.equal(forceOn.imageInput, true);
const forceOff = core.modelCapabilitiesOverrideFromImageInput(false);
assert.equal(forceOff.imageInput, false);
assert.equal(core.modelCapabilitiesOverrideFromImageInput(null), undefined);

const forced = providerAdapter.inferModelCapabilities({
  baseUrl: 'https://compatible.example/v1',
  modelId: 'vendor/unknown-chat',
  userOverride: core.modelCapabilitiesOverrideFromImageInput(true),
});
assert.equal(forced.imageInput, true);
assert.equal(forced.reason, 'user-override');

const denied = providerAdapter.inferModelCapabilities({
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  modelObjectFromModels: { modalities: ['text', 'image'] },
  userOverride: core.modelCapabilitiesOverrideFromImageInput(false),
});
assert.equal(denied.imageInput, false);
assert.equal(denied.reason, 'user-override');

const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const settings = readFileSync(resolve(root, 'src/app_settings.js'), 'utf8');
assert.match(html, /id="imageInputOverrideSelect"/);
assert.match(settings, /imageInputOverrideSelect/);
assert.match(settings, /modelCapabilitiesOverride/);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'normalizeImageInputOverride',
    'modelCapabilitiesOverrideFromImageInput',
    'provider adapter honors UI override',
    'DOM and settings wiring markers',
  ],
}, null, 2));
