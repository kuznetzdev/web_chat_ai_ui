import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');

assert.match(
  views,
  /c\.useProjectMemory=Boolean\(dom\.chatUseProjectMemoryToggle\.checked\);c\.updatedAt=nowIso\(\);renderProjectMemoryPanel\(\);updatePayloadIndicator\(\);try\{await persistChat\(c\);await persistMeta\(\)\}/,
  'project context toggle must persist the current chat before the handler resolves',
);
assert.doesNotMatch(
  views,
  /c\.useProjectMemory=Boolean\(dom\.chatUseProjectMemoryToggle\.checked\);c\.updatedAt=nowIso\(\);renderProjectMemoryPanel\(\);updatePayloadIndicator\(\);schedulePersist\(c\.id\);await persistMeta\(\)/,
  'project context toggle must not rely only on deferred chat persistence',
);

console.log(JSON.stringify({ ok: true, checks: ['project context chat persistence contract'] }, null, 2));
