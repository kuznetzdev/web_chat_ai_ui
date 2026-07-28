import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [views, dialogs, browserChecks] = await Promise.all([
  readFile(new URL('../src/app_views.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_view_dialogs.js', import.meta.url), 'utf8'),
  readFile(new URL('./browser_acceptance_checks.mjs', import.meta.url), 'utf8'),
]);

assert.match(views, /function isChatScrollLocked\(/);
assert.match(views, /function scrollToBottom\([\s\S]*isChatScrollLocked\(el\)[\s\S]*return/);
assert.match(views, /function animateScrollToBottom\([\s\S]*isChatScrollLocked\(el\)[\s\S]*return/);
assert.match(dialogs, /addSafeEventListener\(document, 'wheel', containActiveBackdropScroll, \{ capture: true, passive: false \}\)/);
assert.match(dialogs, /addSafeEventListener\(document, 'touchmove', containActiveBackdropScroll, \{ capture: true, passive: false \}\)/);
assert.match(browserChecks, /file search open must preserve #chatScroll/);
assert.match(browserChecks, /file search repeated open must preserve #chatScroll/);

console.log('dialog scroll containment contract: PASS');
