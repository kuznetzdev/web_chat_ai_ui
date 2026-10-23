import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, views, styles, app, db, core] = await Promise.all([
  readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_views.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/db.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/core.js', import.meta.url), 'utf8'),
]);

const categories = ['connection', 'model', 'response', 'sources', 'context', 'appearance', 'diagnostics'];
const labels = ['Подключение', 'Модель и режимы', 'Ответы', 'Источники', 'Контекст и инструкции', 'Внешний вид', 'Диагностика'];
for (const [index, category] of categories.entries()) {
  assert.match(html, new RegExp(`data-settings-nav="${category}"`), `missing settings navigation item: ${category}`);
  assert.match(html, new RegExp(`data-settings-category="${category}"`), `missing settings category panel: ${category}`);
  assert.ok(html.includes(labels[index]), `missing settings category label: ${labels[index]}`);
}
assert.match(html, /role="tablist"[^>]*aria-label="Разделы настроек"/);
assert.match(html, /role="tabpanel"[^>]*data-settings-category="connection"/);
const tabpanels = [...html.matchAll(/<(?:section|details)[^>]*role="tabpanel"[^>]*data-settings-category="([^"]+)"/g)].map((match) => match[1]);
assert.equal(tabpanels.length, categories.length, 'each navigation tab must have exactly one tabpanel');
assert.deepEqual([...tabpanels].sort(), [...categories].sort(), 'each navigation category must have one matching tabpanel');
assert.match(html, /<section class="settings-group" id="settingsCategoryContext" role="tabpanel"[^>]*data-settings-category="context"[^>]*aria-labelledby="settingsContextHeading"/, 'Context must be an always-visible category tabpanel');
const contextWorkspaceTag = html.match(/<details[^>]*id="settingsCategoryContextWorkspace"[^>]*>/)?.[0] || '';
assert.match(contextWorkspaceTag, /class="settings-group settings-disclosure"/, 'Project and instructions must stay a native disclosure');
assert.doesNotMatch(contextWorkspaceTag, /role="tabpanel"|data-settings-category=/, 'nested Project and instructions disclosure must inherit its category from the parent panel');
assert.match(views, /function activateSettingsCategory\(/, 'settings categories need one shared selection path');
assert.match(views, /ArrowDown|ArrowRight/, 'keyboard navigation must move between settings categories');
assert.match(views, /settingsNav.*addEventListener\('click'/s, 'category selection must be wired');
assert.match(styles, /\.settings-layout[\s\S]*\.settings-nav[\s\S]*\.settings-box/);
assert.match(styles, /\.settings-box\s*\{[^}]*overflow-y:\s*auto/s, 'settings content owns a vertical scroll region');
assert.match(styles, /\.settings-nav\s*\{[^}]*overflow-y:\s*auto/s, 'settings navigation owns an independent vertical scroll region');
for (const category of ['context', 'diagnostics']) {
  const panel = html.match(new RegExp(`<(?:(?:section)|(?:details))[^>]*role="tabpanel"[^>]*data-settings-category="${category}"[^>]*>`))?.[0] || '';
  const labelledBy = panel.match(/aria-labelledby="([^"]+)"/)?.[1];
  assert.ok(labelledBy, `${category} tabpanel needs an accessible name`);
  assert.match(html, new RegExp(`id="${labelledBy}"`), `${category} tabpanel label must resolve to an element`);
}
assert.match(views, /focus&&mobileOpen&&window\.innerWidth<=639[\s\S]*settings-category-back[\s\S]*focus/, 'mobile keyboard selection must move focus to visible Back control');
assert.match(styles, /@media\s*\(max-width:\s*1099px\)\s*\{\.settings-panel\{width:100vw;max-width:100vw/, 'settings must use fullscreen below desktop drawer breakpoint');
assert.doesNotMatch(html, /В простом режиме доступны основные источники; лимиты находятся в расширенном/, 'settings copy must not refer to removed simple/advanced modes');
assert.doesNotMatch(html, /data-settings-advanced-only/, 'advanced controls must use category-local disclosures');
assert.doesNotMatch(html, /Минималистичный режим|settingsThemeModeBtn|data-theme-mode/, 'minimalist mode must be removed from the settings UI');
for (const [source, label] of [[views, 'settings views'], [app, 'application bootstrap'], [db, 'persistence'], [core, 'application state'], [styles, 'styles']]) {
  assert.doesNotMatch(source, /themeMode|setThemeMode|toggle-minimal|data-theme-mode|theme-mode-btn/, `minimalist mode must be absent from ${label}`);
}
assert.doesNotMatch(styles, /\.settings-group>\.card>\.card-title>span:first-child\s*\{[^}]*display\s*:\s*none/i, 'settings card titles must not hide their first label');
assert.doesNotMatch(styles, /\.settings-group>\.card>\.card-title\s*\{[^}]*justify-content\s*:\s*flex-end/i, 'settings card titles must stay left aligned');
assert.doesNotMatch(styles, /\[data-theme="dark"\]\s+\.settings-box\s+\.card\s*\{[^}]*background\s*:\s*#151e2c/i, 'dark settings cards must use the neutral theme surface, not the legacy navy override');
assert.match(styles, /\[data-theme="light"\] \.settings-box \.card\{\s*background:#fff/, 'light settings card surface must remain unchanged');
const categoryBlock = (category) => {
  const start = html.indexOf(`data-settings-category="${category}"`);
  assert.notEqual(start, -1, `missing settings category: ${category}`);
  const next = categories.map((candidate) => html.indexOf(`data-settings-category="${candidate}"`, start + 1))
    .filter((index) => index > start);
  return html.slice(start, next.length ? Math.min(...next) : html.length);
};
const hasDisclosureFor = (block, id) => {
  const control = block.indexOf(`id="${id}"`);
  if (control < 0) return false;
  const disclosure = block.lastIndexOf('<details class="settings-advanced"', control);
  const closedDisclosure = block.lastIndexOf('</details>', control);
  return disclosure > closedDisclosure;
};
const modelSettings = categoryBlock('model');
for (const id of ['compareToggle', 'compareModelSearchInput', 'compareModels', 'imageSizeSelect', 'imageCountInput']) {
  assert.ok(hasDisclosureFor(modelSettings, id), `${id} must be disclosed inside Model`);
}
const responseSettings = categoryBlock('response');
for (const id of ['temperature', 'maxTokens', 'thinkingBudget', 'jsonToggle', 'structuredToggle']) {
  assert.ok(hasDisclosureFor(responseSettings, id), `${id} must be disclosed inside Response`);
}
const sourceSettings = categoryBlock('sources');
for (const id of ['sourceContextModeSelect', 'webSearchResultCount', 'semanticSearchEnabled', 'semanticTopKInput']) {
  assert.ok(hasDisclosureFor(sourceSettings, id), `${id} must be disclosed inside Sources`);
}
assert.match(categoryBlock('diagnostics'), /class="settings-data-details"/, 'workspace snapshot controls must belong to Diagnostics');
for (const id of ['autoSnapshotToggle', 'saveLocalSnapshotBtn', 'refreshLocalSnapshotsBtn', 'localSnapshotSelect', 'restoreLocalSnapshotBtn', 'tokenMeterFill']) {
  assert.ok(categoryBlock('diagnostics').includes(`id="${id}"`), `${id} must belong to Diagnostics`);
}
for (const id of ['filesOnlyToggle', 'citeFilesToggle', 'webSearchToggle', 'streamToggle']) {
  const block = id === 'streamToggle' ? responseSettings : sourceSettings;
  assert.ok(block.includes(`id="${id}"`), `${id} must remain a basic control in its category`);
  assert.equal(hasDisclosureFor(block, id), false, `${id} must remain visible outside advanced disclosures`);
}
for (const value of ['system', 'light', 'dark']) {
  assert.match(html, new RegExp(`data-theme-preference="${value}"`), `missing ${value} theme option`);
}
assert.match(views, /function setThemePreference\(/, 'theme preference must be distinct from effective theme');
assert.match(views, /prefers-color-scheme:\s*dark/);
assert.match(views, /addEventListener\(['"]change['"]/);
assert.match(app, /themePreference/);
assert.match(db, /themePreference/);
assert.match(db, /themePreference:\['system','light','dark'\]\.includes\(source\.themePreference\)\?source\.themePreference/, 'workspace backup export must preserve valid theme preference');
assert.match(db, /themePreference:\['system','light','dark'\]\.includes\(src\.themePreference\)/, 'workspace normalization must preserve valid theme preference');
assert.match(db, /themePreference:\['system','light','dark'\]\.includes\(source\.themePreference\)/, 'atomic restore META must preserve theme preference');
assert.match(views, /themePreference:state\.themePreference/, 'workspace snapshot must carry theme preference into export');
assert.match(core, /themePreference:'system'/, 'system must be the in-memory default when storage is unavailable');

console.log('settings redesign contracts: PASS');
