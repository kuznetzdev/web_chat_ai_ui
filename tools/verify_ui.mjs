import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2] || 'local_chat_ui.html';
const html = readFileSync(file, 'utf8');
const match = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/);
if (!match) throw new Error('Inline script not found');
new vm.Script(match[1], { filename: 'inline.js' });
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicates.length) throw new Error(`Duplicate ids: ${[...new Set(duplicates)].join(', ')}`);
const registry = match[1].match(/\[([^\]]+)\]\.forEach\(id=>\{dom\[id\]/);
if (!registry) throw new Error('DOM registry not found');
const refs = [...registry[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const missing = refs.filter((id) => !ids.includes(id));
if (missing.length) throw new Error(`Missing ids: ${missing.join(', ')}`);
for (const text of ['function buildPayload(', 'function buildPayloadMessages(', 'AbortController', 'getReader()', 'function setBusy(']) {
  if (!html.includes(text)) throw new Error(`Missing: ${text}`);
}
console.log(JSON.stringify({ ok: true, ids: new Set(ids).size, refs: refs.length }, null, 2));
