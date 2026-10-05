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
  isProjectApiPath: path => String(path).startsWith('/api/project'),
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
const network=await vm.runInContext(`(async()=>{
  const settings={profileId:'original',modelId:'model'};
  state.profiles=[{id:'original',name:'Original recipient',apiKey:'secret-token'}];
  fetch=async()=>{state.profiles=[{id:'original',name:'Changed recipient'}];throw new TypeError('Failed to fetch https://user:password@example.com/v1/chat/completions?key=secret-token#private')};
  let failed;
  try{await fetchWithTimeout('https://user:password@example.com/v1/chat/completions?key=secret-token#private',{},1000,'/chat/completions',settings)}catch(error){failed=normalizeThrown(error,'/chat/completions')}
  state.profiles=[{id:'original',name:'Body recipient'}];
  fetch=async()=>({ok:true,body:{getReader(){return{async read(){throw new TypeError('body network failure')},async cancel(){},releaseLock(){}}}}});
  const response=await fetchWithTimeout('https://example.com/v1/chat/completions?private=1',{},1000,'/chat/completions',settings);
  state.profiles=[{id:'original',name:'Changed after headers'}];
  let bodyFailed;
  try{await readResponseTextSafe(response)}catch(error){bodyFailed=normalizeThrown(error,'/chat/completions')}
  fetch=async()=>({ok:false,status:401,body:{getReader(){return{async read(){throw new TypeError('body network failure')},async cancel(){},releaseLock(){}}}}});
  let auth;
  try{await ensureOk(await fetchWithTimeout('https://example.com/v1/chat/completions',{},1000,'/chat/completions',settings),'/chat/completions')}catch(error){auth=normalizeThrown(error,'/chat/completions')}
  return{failed:{kind:failed?.kind,message:failed?.message,hint:failed?.hint,requestSnapshot:failed?.requestSnapshot},serializedFailure:JSON.stringify(failed),bodyFailed:{kind:bodyFailed?.kind,requestSnapshot:bodyFailed?.requestSnapshot},auth:{kind:auth?.kind,status:auth?.status}};
})()`,context);
assert.match(network.failed.message,/Не удалось связаться с подключением/);
assert.equal(network.failed.kind,'network');
assert.doesNotMatch(network.failed.hint,/reverse proxy/);
assert.deepEqual(JSON.parse(JSON.stringify(network.failed.requestSnapshot)),{endpoint:'https://example.com/v1/chat/completions',recipient:'Original recipient'});
assert.deepEqual(JSON.parse(JSON.stringify(network.bodyFailed)),{kind:'network',requestSnapshot:{endpoint:'https://example.com/v1/chat/completions',recipient:'Body recipient'}});
assert.deepEqual(JSON.parse(JSON.stringify(network.auth)),{kind:'auth',status:401},'known HTTP auth failure must survive a failed error-body read');
assert.doesNotMatch(JSON.stringify(network),/password|secret-token|private|Changed/);
console.log('diagnostic_error_normalization: PASS');
