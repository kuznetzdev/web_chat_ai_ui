import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [css, html, acceptance, appRequests, packageJsonText] = await Promise.all([
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8'),
  readFile(new URL('./browser_acceptance_checks.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_requests.js', import.meta.url), 'utf8'),
  readFile(new URL('../package.json', import.meta.url), 'utf8'),
]);
const packageJson = JSON.parse(packageJsonText);

assert.match(
  css,
  /@media\(max-width:768px\),\(hover:none\) and \(pointer:coarse\)\{/,
  'touch-target expansion must require a small viewport or a genuinely coarse no-hover pointer',
);
assert.doesNotMatch(css, /@media\(hover:none\),\(pointer:coarse\),\(max-width:768px\)/);
assert.match(css, /@media\(max-width:768px\),\(hover:none\) and \(pointer:coarse\)\{[\s\S]*?\.top-actions\{[^}]*padding-inline:\s*6px/);
assert.match(css, /@media\(max-width:620px\)\{[\s\S]*?\.top-actions \.local-user-pill\{[^}]*width:\s*32px[^}]*height:\s*32px/);
assert.match(css, /@media\(max-width:768px\),\(hover:none\) and \(pointer:coarse\)\{[\s\S]*?\.top-actions \.local-user-pill\{[^}]*position:\s*relative[\s\S]*?\.top-actions \.local-user-pill::after\{[^}]*width:\s*44px[^}]*height:\s*44px/);
assert.doesNotMatch(css, /\.top-actions \.local-user-pill\{[^}]*min-height:\s*44px/);

for (const id of ['abBtn', 'contextInspectorBtn', 'insightsBtn', 'commandMenuBtn', 'openSettingsBtn']) {
  assert.match(
    html,
    new RegExp(`<button[^>]+id=["']${id}["'][^>]+aria-label=["'][^"']+["']`),
    `${id} must retain an accessible name when its visible label is compacted`,
  );
}

assert.match(acceptance, /const LOCAL_USER_TOP_ACTION_VIEWPORTS = \[[\s\S]*?width:\s*320[\s\S]*?width:\s*390[\s\S]*?width:\s*768[\s\S]*?width:\s*769[^\n]*mobile:\s*false/);
assert.match(acceptance, /async function assertLocalUserTopActionsResponsive\(/);
assert.match(acceptance, /localUser\.onboarded\s*=\s*false[\s\S]*assertLocalUserTopActionsResponsive[\s\S]*localUser\.onboarded\s*=\s*true[\s\S]*assertLocalUserTopActionsResponsive/);
assert.match(acceptance, /primaryControlsVisible[\s\S]*primaryControlsClickable[\s\S]*documentNoHorizontalOverflow[\s\S]*accessibleNamesPresent[\s\S]*touchTargetsPreserved/);
assert.match(acceptance, /primaryControlIds\s*=\s*\['openSidebarBtn', 'topModelSearchInput', 'commandMenuBtn'\]/);
const secondaryCommandIds = acceptance.match(/const secondaryCommandIds = \[([\s\S]*?)\];/)?.[1] || '';
assert.match(secondaryCommandIds, /'open-settings'[\s\S]*'context'[\s\S]*'theme'/);
assert.doesNotMatch(secondaryCommandIds, /toggle-minimal/);
for (const selector of ['#openSidebarBtn', '#commandMenuBtn', '[data-command-id="context"]']) {
  assert.equal(acceptance.includes(`await page.click('${selector}')`), true, `${selector} must be exercised in the browser contract`);
}
assert.match(acceptance, /const touchRequired = \$\{viewport\.mobile[^}]+\}[\s\S]*!touchRequired/);
assert.match(acceptance, /getComputedStyle\(node, '::before'\)[\s\S]*getComputedStyle\(node, '::after'\)[\s\S]*Math\.max/);
assert.match(acceptance, /favorite\?\.scrollIntoView\(\{\s*block:\s*'center',\s*inline:\s*'center'\s*\}\)[\s\S]*requestAnimationFrame\(\(\)\s*=>\s*requestAnimationFrame\(resolve\)\)/);
assert.match(acceptance, /favoriteOwner[\s\S]*document\.elementFromPoint\(favoritePoint\.x,\s*favoritePoint\.y\)[\s\S]*favoriteOwnsPoint/);
assert.match(acceptance, /assert\.equal\(state\.favoriteOwnsPoint,\s*true[\s\S]*Input\.dispatchTouchEvent/);
assert.doesNotMatch(acceptance, /const hidden\s*=\s*rect\.width\s*===\s*0\s*&&\s*rect\.height\s*===\s*0/);
assert.match(acceptance, /const isHiddenThroughContainer\s*=\s*\(element, boundary\)\s*=>/);
assert.match(acceptance, /while\s*\(current instanceof HTMLElement\)[\s\S]*current\.hidden[\s\S]*currentStyle\.display\s*===\s*'none'[\s\S]*currentStyle\.visibility\s*===\s*'hidden'[\s\S]*currentStyle\.visibility\s*===\s*'collapse'/);
assert.match(acceptance, /if\s*\(current\s*===\s*boundary\)\s*break[\s\S]*current\s*=\s*current\.parentElement/);
assert.match(acceptance, /const hidden\s*=\s*isHiddenThroughContainer\(node,\s*container\)/);
// The text status is intentionally hidden at narrow widths; the dot and its
// title/ARIA label remain the actionable status surface for assistive tech.
assert.match(acceptance, /const LOCAL_USER_TOP_ACTION_VIEWPORTS = \[[\s\S]*?width:\s*320[\s\S]*?width:\s*390[\s\S]*?width:\s*768/);
assert.match(html, /class="dot" id="appDot"/);
assert.match(html, /id="appStatus"/);
assert.match(appRequests, /dom\.appDot\.className=`dot \$\{phase\}`/);
assert.match(appRequests, /dom\.appStatus\.title=value/);
assert.match(appRequests, /pill\.setAttribute\('aria-label',value\)/);
assert.match(css, /@media\(max-width:620px\)\{[\s\S]*?\.top-actions \.status-pill\{display:none\}/);

assert.equal(packageJson.scripts['test:top_actions_responsive'], 'node tests/top_actions_responsive.test.mjs');
assert.equal(packageJson.scripts['test:nonbrowser'].split(' && ').includes('npm run test:top_actions_responsive'), true);

console.log('top_actions_responsive.test.mjs: ok');
