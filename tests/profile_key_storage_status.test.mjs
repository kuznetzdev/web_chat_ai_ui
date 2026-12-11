import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(resolve(root, 'src/app_connections.js'), 'utf8'), context);

const getStatus = vm.runInContext('connectionKeyStorageStatus', context);
assert.equal(typeof getStatus, 'function');
assert.deepEqual(
  JSON.parse(JSON.stringify(getStatus({ saveKey: true, apiKey: 'saved' }, 'saved'))),
  { state: 'saved', message: 'Ключ сохранён в профиле на этом устройстве.' },
);
assert.deepEqual(
  JSON.parse(JSON.stringify(getStatus({ saveKey: false, apiKey: '' }, 'temporary', false))),
  { state: 'session', message: 'Ключ доступен только в этой сессии и не сохранится после перезапуска.' },
);
assert.deepEqual(
  JSON.parse(JSON.stringify(getStatus({ saveKey: false, apiKey: '' }, 'temporary', true))),
  { state: 'pending', message: 'Ключ будет сохранён после сохранения профиля.' },
);
assert.deepEqual(
  JSON.parse(JSON.stringify(getStatus({ saveKey: false, apiKey: '' }, '', false))),
  { state: 'empty', message: 'Ключ не указан.' },
);
assert.equal(
  getStatus({ saveKey: true, apiKey: 'saved' }, 'saved', true).state,
  'saved',
  'a missing save toggle should fall back to the saved profile state',
);
for (const [key, save, auth] of [['', true, 'bearer'], ['', false, 'none'], ['replacement', false, 'bearer']]) {
  const status = getStatus({saveKey:true,apiKey:'saved',authMode:'bearer'}, key, save, auth);
  assert.equal(status.state, 'pending', 'an existing persistent key remains on disk until the edit commits');
  assert.match(status.message, /удалён.*после сохранения/i);
}

const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
const state = readFileSync(resolve(root, 'src/app_state.js'), 'utf8');
const settings = readFileSync(resolve(root, 'src/app_settings.js'), 'utf8');
{
  const savedProfile = {id:'saved',baseUrl:'http://127.0.0.1:1234/v1',authMode:'bearer',saveKey:true,apiKey:'synthetic'};
  const status = {textContent:'',dataset:{}};
  const ui = vm.createContext({
    state:{profiles:[savedProfile],currentProfileId:'saved'},
    dom:{profileKeyStorageStatus:status,profileSaveKeyToggle:{checked:true},apiKey:{value:'synthetic'},baseUrl:{value:savedProfile.baseUrl},authModeSelect:{value:'bearer'}},
    connectionKeyStorageStatus:getStatus,connectionKeyForProfile:profile=>profile.apiKey,normalizeConnectionBaseUrl:value=>value,
  });
  vm.runInContext(state,ui);
  vm.runInContext("connectionProfileEditorMode='create';renderProfileKeyStorageStatus()",ui);
  assert.equal(status.dataset.state,'pending','a new profile cannot claim that the matching key has already been saved');
}
assert.match(html, /id="profileKeyStorageStatus"[^>]*role="status"/);
assert.match(views, /renderProfileKeyStorageStatus/);
assert.match(state, /renderProfileKeyStorageStatus/);
assert.match(state, /profileSaveKeyToggle[\s\S]{0,100}profile\?\.saveKey/);
assert.match(settings, /renderProfileKeyStorageStatus\(\)/, 'applying another chat/profile should refresh the key status');
assert.match(views, /if\(isNone\)dom\.apiKey\.value='';renderProfileKeyStorageStatus\(\);/, 'switching to no-auth must refresh the visible key status after clearing the key');

console.log(JSON.stringify({ ok: true, checks: ['saved, session-only and empty key states', 'profile storage status UI binding'] }, null, 2));
