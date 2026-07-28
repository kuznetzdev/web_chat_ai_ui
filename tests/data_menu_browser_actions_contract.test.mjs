import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const checksSource = await readFile(new URL('./browser_acceptance_checks.mjs', import.meta.url), 'utf8');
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

console.log('data menu browser actions contract: PASS');
