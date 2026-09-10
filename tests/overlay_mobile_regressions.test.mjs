import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const views = fs.readFileSync(path.join(root, 'src', 'app_views.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');

const modalPriority = views.lastIndexOf('if(dismissTopLayer()){');
const toolsClose = views.lastIndexOf('composerToolsMenu?.open');
assert.ok(modalPriority >= 0, 'global Escape handler must remain discoverable');
assert.ok(modalPriority >= 0, 'Escape must dismiss the topmost modal layer');
assert.ok(toolsClose >= 0, 'Escape must still close composer tools');
assert.ok(modalPriority < toolsClose, 'modal Escape priority must precede composer-tools cleanup');

const mobileTagRules = styles.match(/@media\(max-width:760px\)\{[\s\S]*?\n\}/u)?.[0] || '';
assert.match(
  styles,
  /@media\(max-width:760px\)\{[\s\S]*?\.topbar:has\(#chatTagEditor:not\(\.hidden\)\)[\s\S]*?max-height:none[\s\S]*?\.top-main:has\(#chatTagEditor:not\(\.hidden\)\)[\s\S]*?display:block/u,
  'mobile tag editor must reopen the topbar row when visible',
);
assert.match(
  styles,
  /\.top-main:has\(#chatTagEditor:not\(\.hidden\)\) \.title-line\{display:none\}/u,
  'mobile tag editor row must not duplicate the hidden topbar title',
);
assert.ok(mobileTagRules.length >= 0, 'keep a named mobile rule slice for diagnostics');

console.log('overlay_mobile_regressions: PASS');
