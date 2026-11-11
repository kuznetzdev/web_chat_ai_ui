import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const styles = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');

// 1. Theme icon: a centred sun disc with slim rays, and a visually centred crescent.
assert.match(
  views,
  /dom\.themeIcon\.innerHTML=state\.theme==='dark'\?'<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"\/><path d="M12 2\.6v2\.2M12 19\.2v2\.2M2\.6 12h2\.2M19\.2 12h2\.2M5\.35 5\.35l1\.56 1\.56M18\.65 5\.35l-1\.56 1\.56M18\.65 18\.65l-1\.56-1\.56M5\.35 18\.65l1\.56-1\.56" stroke-linecap="round" stroke-width="1\.4"\/>/,
  'dark-theme sun icon must be a filled disc with slim separated rays, not a dotted ring',
);
assert.match(
  views,
  /state\.theme==='dark'\?'<circle[^']*':\'<g transform="translate\(1\.6 -1\.6\)"><path d="M21 12\.79A9 9 0 1 1 11\.21 3 7 7 0 0 0 21 12\.79z"\/><\/g>'/,
  'light-theme crescent must be shifted so the glyph sits centred in its button',
);

// 2. Theme button: the glyph must be centred inside the button at every width.
assert.match(
  styles,
  /\.top-actions>#themeBtn\{display:inline-flex;align-items:center;justify-content:center;\}/,
  'theme button must centre its glyph horizontally and vertically',
);

// 3. Mobile topbar: the chat title stays visible and is never covered by the actions.
const mobileTopbar = styles.slice(styles.lastIndexOf('@media(max-width:860px){'));
assert.match(
  mobileTopbar,
  /\.topbar\{grid-template-columns:44px minmax\(0,1fr\) 44px 44px;/,
  'mobile topbar must reserve one column per action so the title keeps its own space',
);
assert.match(
  mobileTopbar,
  /\.top-main\{display:grid;grid-column:2;grid-row:1;[^}]*padding-right:34px;/,
  'mobile title column must stay visible and reserve room for the status indicator',
);
assert.match(
  mobileTopbar,
  /\.top-actions>#themeBtn\{display:inline-flex!important;grid-column:3;grid-row:1;[^}]*justify-content:center;/,
  'mobile theme button must occupy its own grid column and stay centred',
);
assert.doesNotMatch(
  styles,
  /\.chat-title\{display:none\}/,
  'the chat title must never be removed from the topbar layout',
);

// 4. Collapsed mobile status pill: absolute, first row, and clear of the action buttons.
assert.match(
  styles,
  /\.top-actions>\.status-pill:has\(\.dot\.streaming\)[^}]*\{[^}]*position:absolute;[^}]*top:22px;[^}]*right:112px;/,
  'collapsed status pill must stay on the first topbar row and clear the theme/menu buttons',
);
assert.match(
  styles,
  /\.top-actions>\.status-pill:has\(\.dot\.streaming\) \.dot,\s*\.top-actions>\.status-pill:has\(\.dot\.sending\) \.dot,\s*\.top-actions>\.status-pill:has\(\.dot\.checking\) \.dot,\s*\.top-actions>\.status-pill:has\(\.dot\.aborting\) \.dot\{[^}]*width:10px;height:10px[^}]*box-shadow:0 0 0 3px color-mix\(in srgb,var\(--warning\) 22%,transparent\)[^}]*\}/,
  'collapsed in-flight status dot must grow and carry a soft warning halo ring',
);
assert.match(
  styles,
  /\.top-actions>\.status-pill:has\(\.dot\.failed\) \.dot,\s*\.top-actions>\.status-pill:has\(\.dot\.error\) \.dot\{[^}]*color:var\(--danger\)[^}]*box-shadow:0 0 0 3px color-mix\(in srgb,var\(--danger\) 22%,transparent\)[^}]*\}/,
  'collapsed failed status dot must carry a danger halo ring',
);

// 5. Code block late layer: dedicated code palette, rounded header, softer inline code.
assert.match(
  styles,
  /\.code-block\{border:1px solid var\(--code-border\);border-radius:10px;background:var\(--code-surface\);box-shadow:var\(--shadow-sm\)\}/,
  'late code block layer must use the code surface/border palette with a gentle shadow',
);
assert.match(
  styles,
  /\.code-bar\{min-height:38px;padding:7px 11px;border-bottom:1px solid var\(--code-border\);border-radius:9px 9px 0 0;background:var\(--code-header\);color:var\(--code-muted\)\}/,
  'late code bar layer must use the code header palette and rounded top corners',
);
assert.match(
  styles,
  /\.md code\.inline-code\{padding:2px 6px;border:1px solid var\(--border\);border-radius:5px;background:var\(--surface3\)\}/,
  'inline code late layer must keep a soft surface3 chip look',
);
assert.match(
  styles,
  /\.code-copy\{margin-left:auto;min-height:30px;padding:\.28rem \.55rem;border:1px solid color-mix\(in srgb,var\(--code-border\) 80%,transparent\);border-radius:var\(--r-xs\);background:transparent;color:var\(--code-muted\)/,
  'code copy button must be a calm ghost button on the code header',
);
assert.match(
  styles,
  /\.code-language\{font:700 \.72rem\/1 var\(--mono\);letter-spacing:\.06em;text-transform:uppercase;color:var\(--code-muted\)\}/,
  'code language label must read as a quiet uppercase label',
);

// 6. Composer thinking control: a quiet state dot next to the label.
assert.match(
  styles,
  /\.composer-thinking\{display:flex;align-items:center;gap:\.4rem;min-width:0;font-size:\.8rem;cursor:pointer;\}/,
  'composer thinking control must stay a single calm row',
);
assert.match(
  styles,
  /\.composer-thinking span:before\{content:'';width:9px;height:9px;flex:0 0 auto;border-radius:50%;background:var\(--muted\)/,
  'composer thinking control must show a small state dot before the label',
);
assert.match(
  styles,
  /\.composer-thinking input:checked\+span:before\{background:var\(--primary\);box-shadow:0 0 0 3px color-mix\(in srgb,var\(--primary\) 18%,transparent\)[^}]*\}/,
  'enabled thinking control must show a primary state dot',
);

console.log('code_visual_polish_contract: PASS');
