import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const window = { LocalChatAI: { app: { state: { profiles: [] } } } };
const context = vm.createContext({
  window,
  state: { profiles: [] },
  console,
  URL,
  fetch: async () => { throw new Error('unexpected fetch'); },
  AbortController,
  DOMException,
  TextDecoder,
  setTimeout,
  clearTimeout,
  location: { origin: 'http://127.0.0.1:4173' },
});
for (const file of ['src/app_connections.js', 'src/app_requests.js']) {
  vm.runInContext(readFileSync(resolve(root, file), 'utf8'), context, { filename: file });
}

const result = vm.runInContext(`(() => {
  const source = apiError({ kind: 'project_api_unavailable', message: 'Не удалось обратиться к /api/project-index: Failed to fetch' });
  const normalized = normalizeThrown(source, '/api/project-index');
  state.profiles = [
    { id: 'diagnostic', apiKey: 'x' },
    { id: 'boundary', apiKey: 'secret-token' },
  ];
  const diagnostic = redactConnectionDiagnosticText('x /api/project-index Web Chat.exe');
  const boundary = redactConnectionDiagnosticText('token_secret-token_invalid secret-token_token prefixsecret-token suffixsecret-token9 9secret-token https://x.example/v1');
  return { kind: normalized.kind, message: normalized.message, diagnostic, boundary };
})()`, context);

assert.equal(result.kind, 'project_api_unavailable');
assert.equal(result.message, 'Не удалось обратиться к /api/project-index: Failed to fetch');
assert.equal(result.diagnostic, '[скрытый ключ] /api/project-index Web Chat.exe');
assert.equal(result.boundary, 'token_[скрытый ключ]_invalid [скрытый ключ]_token prefix[скрытый ключ] suffix[скрытый ключ]9 9[скрытый ключ] https://x.example/v1');
console.log('diagnostic_error_normalization: PASS');
