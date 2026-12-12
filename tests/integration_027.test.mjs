import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const html=read('local_chat_ui.html');
for(const name of ['app_profile_manager.js','app_readiness.js','profile_manager.css','readiness.css','polish.css']){
  assert.ok(html.includes('src/'+name+'?v=0.27.0'),name);
  assert.ok(read('src/'+name).length);
}
for(const id of ['profileManager','chatReadiness'])assert.equal(html.split('id="'+id+'"').length,2);
assert.match(read('src/app.js'),/initProfileManager\(\)/);
assert.match(read('src/app_views.js'),/renderChatReadiness\(\)/);
assert.match(read('src/app_state.js'),/renderProfileManager\(\)/);
assert.equal(JSON.parse(read('package.json')).version,'0.27.0');
assert.match(html,/id="profileModelSlot"/);
assert.match(read('src/app_views.js'),/quickRecipientNotice/);
assert.match(read('src/app_readiness.js'),/activateSettingsCategory/);
assert.equal(html.match(/class="prompt-symbol"/g)?.length,3);
