import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const checksSource = await readFile(new URL('./browser_acceptance_checks.mjs', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const htmlSource = await readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8');
const actionIds = [
  'exportMdBtn',
  'exportJsonBtn',
  'importJsonBtn',
  'exportWorkspaceBtn',
  'importWorkspaceBtn',
  'clearChatBtn',
];

assert.match(
  checksSource,
  /async function openDataMenuForAction\(page\)[\s\S]*#dataMenuTrigger[\s\S]*#dataMenuDropdown/,
  'browser checks must centralize opening the data menu',
);
assert.match(
  checksSource,
  /async function clickDataMenuAction\(page, selector\)[\s\S]*openDataMenuForAction\(page\)[\s\S]*getClientRects\(\)[\s\S]*page\.click\(selector\)/,
  'visible data actions must wait for the opened menu before clicking',
);

for (const id of actionIds) {
  assert.doesNotMatch(
    checksSource,
    new RegExp(`await page\\\\.click\\\\(['"]#${id}['"]\\\\)`),
    `direct visible click must use clickDataMenuAction: #${id}`,
  );
}

assert.match(
  checksSource,
  /clickDataMenuAction\(page, '#importJsonBtn'\)/,
  'chat import story must open the data menu before clicking import',
);
assert.match(
  checksSource,
  /clickDataMenuAction\(page, '#clearChatBtn'\)/,
  'clear-chat focus story must open the data menu before clicking clear',
);

assert.match(
  stylesSource,
  /\.sidebar-foot\.data-menu-footer\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:2px;padding:8px 16px 10px\}/,
  'sidebar footer must keep settings and data actions in a compact two-column layout',
);
assert.match(htmlSource, /id="openSettingsBtn"[\s\S]*>Настройки<\/span>/, 'settings action must remain visible');
assert.match(htmlSource, /id="dataMenuTrigger"[\s\S]*>Данные и копии<\/button>/, 'data action must remain visible');

console.log('data menu browser actions contract: PASS');
