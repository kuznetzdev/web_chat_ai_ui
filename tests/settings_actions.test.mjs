import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const html = await readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8');
const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const panel = html.slice(html.indexOf('<aside class="settings-panel"'), html.indexOf('</aside>', html.indexOf('<aside class="settings-panel"')));
for (const category of ['connection','model','response','sources','context','appearance','diagnostics']) {
  assert.match(panel, new RegExp(`role="tab"[^>]*data-settings-nav="${category}"`));
}
for (const [role, ids] of Object.entries({
  primary: ['profileEditorSaveBtn','loadModelsBtn','saveLocalSnapshotBtn'],
  secondary: ['profileEditorCancelBtn','checkSelectedModelsBtn','refreshLocalSnapshotsBtn'],
  danger: ['deleteProfileBtn','restoreLocalSnapshotBtn','projectMemoryClearBtn'],
})) {
  for (const id of ids) assert.match(panel, new RegExp(`id="${id}"[^>]*data-settings-action="${role}"`));
  assert.ok(css.includes(`.btn[data-settings-action="${role}"]`));
}
assert.match(css, /\.settings-nav-item\[aria-selected="true"\]/);
assert.match(css, /\.connection-step:not\(:has\(#profileSelect option\)\) #createProfileBtn/);
assert.match(css, /\.connection-step:has\(#profileSelect option\) #editProfileBtn/);
assert.match(panel, /id="profileEditorSaveBtn"[^>]*data-settings-primary-action/);
assert.match(css, /@media\s*\(max-width:\s*\d+px\)/);
assert.match(css, /\.settings-panel[^{}]*:focus-visible|\.settings-panel[^{}]* :focus-visible/);
console.log('settings actions contract: PASS');
