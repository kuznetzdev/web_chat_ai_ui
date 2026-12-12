import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const css = readFileSync(new URL('../src/polish.css', import.meta.url), 'utf8');
for (const selector of ['.sidebar', '.topbar', '.composer-inner', '.settings-nav-item', '.theme-preference-option']) {
  assert.ok(css.includes(selector), `Missing polish for ${selector}`);
}
assert.match(css, /:focus-visible/);
assert.match(css, /@media\s*\(max-width:\s*639px\)/);
assert.match(css, /prefers-reduced-motion/);
assert.doesNotMatch(css, /(?:overflow|display)\s*:\s*hidden\s*!important/);
console.log('0.27 polish contract passed');
