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
assert.match(browserChecks, /const surfaceDiagnostic = \(selector\) =>/);
assert.match(browserChecks, /backgroundImageVisible[\s\S]*backgroundVisible\s*=\s*Boolean\(backgroundColorVisible\s*\|\|\s*backgroundImageVisible\)/);
for (const marker of ['sidebarSurface', 'settingsSurface', 'commandSurface', 'registrySurface', 'compareSurface']) {
  assert.ok(browserChecks.includes(marker), `missing interactive surface diagnostic: ${marker}`);
}
assert.match(browserChecks, /chatScroll\.scrollTop\s*=\s*controlledChatScrollTop[\s\S]*await twoAnimationFrames\(\)[\s\S]*settingsBackgroundBefore/);
assert.match(browserChecks, /settingsBaselineStable[\s\S]*settingsBackgroundScrollStable/);

console.log('dialog scroll containment contract: PASS');
