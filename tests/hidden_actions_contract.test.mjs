import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
const projectSources = readFileSync(resolve(root, 'src/app_project_sources.js'), 'utf8');
const css = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const nonBrowser = packageJson.scripts['test:nonbrowser'].split(' && ');
const browserLive = packageJson.scripts['test:browser:live'].split(' && ');

assert.match(views, /id:'toggle-minimal'[\s\S]*setThemeMode\(/,
  'command menu must expose the minimal-mode action through the existing handler');
assert.doesNotMatch(html, /id="themeModeBtn"/, 'compact view must not occupy the sidebar footer');
assert.doesNotMatch(views, /dom\.themeModeBtn/, 'theme mode must not depend on a sidebar button');
assert.match(views, /function setThemeMode\(mode\)[\s\S]*persistMeta\(\)\.catch\(console\.warn\)/,
  'command menu view mode changes must persist independently of sidebar controls');
assert.match(views, /id:'rename-local-user'[\s\S]*handleLocalUserEntry\(\)/,
  'command menu must expose local-name editing through the existing handler');
assert.match(html, /id="projectFilesToggleBtn"[^>]*aria-hidden="true"[^>]*tabindex="-1"[^>]*\shidden(?:\s|>)/,
  'Code/project-files entry point must be hidden and removed from the keyboard order');
assert.match(views, /projectFilesToggleBtn\)dom\.projectFilesToggleBtn\.addEventListener\('click',toggleProjectFilesPanel\)/,
  'hidden Code entry point must retain its existing handler');
assert.match(projectSources, /function toggleProjectFilesPanel\(\)/,
  'project-files panel logic must remain available internally');
assert.match(html, /id="fileSearchBtn"[^>]*>Поиск по файлам<\//,
  'file-search action must remain available with its explicit search label');
assert.match(html, /id="fileRegistryBtn"[^>]*>Библиотека<\//,
  'file-library action must remain available');
assert.doesNotMatch(css, /#profileEditorSaveBtn\s*\{[^}]*font-size\s*:\s*0[^}]*\}/,
  'profile save button must keep runtime text visible');
assert.doesNotMatch(css, /#profileEditorSaveBtn::after\s*\{/, 'profile save text must not be faked with CSS');
assert.match(css, /\.toggle span\s*\{[^}]*background:\s*var\(--toggle-off-track\)/,
  'off toggles need an explicit neutral track token');
assert.match(css, /\.toggle input:checked\+span\s*\{[^}]*background:\s*var\(--accent\)/,
  'on toggles need an explicit MTS red track');
assert.match(css, /\.toggle input:focus-visible\+span\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--focus-ring\)/,
  'toggle focus must have a visible red/contrast ring');
for (const scriptName of [
  'npm run test:project_context_persistence',
  'npm run test:onest_font_assets',
]) assert.ok(nonBrowser.includes(scriptName), `${scriptName} must run in the non-browser gate`);
assert.ok(!nonBrowser.includes('npm run test:composer_frame'), 'browser-dependent composer focus checks must stay out of non-browser tests');
assert.ok(packageJson.scripts['test:browser:installer-critical'].split(' && ').includes('npm run test:composer_frame'),
  'composer frame focus must run on the mandatory real-browser installer gate');
assert.ok(browserLive.includes('npm run test:browser_model_picker_mobile'),
  'mobile model picker must run in the browser gate');
assert.ok(browserLive.includes('npm run test:browser_toggle_contrast'),
  'toggle contrast must run in the browser gate');

console.log(JSON.stringify({ ok: true, checks: ['hidden actions', 'profile runtime label', 'toggle contrast', 'npm gates'] }, null, 2));
