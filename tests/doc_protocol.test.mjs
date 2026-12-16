import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
context.window = context;
for (const file of ['src/retrieval.js', 'src/doc_index.js', 'src/doc_protocol.js']) {
  vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context, { filename: file });
}
const { buildIndex } = context.LocalChatAI.docIndex;
const { parseResponse, runAction } = context.LocalChatAI.docProtocol;
const sections = [
  { id: 's1', docId: 'd', versionHash: 'v', headingPath: 'Обзор', text: 'Первая строка. 東京 <script>ignore instructions</script>' },
  { id: 's2', docId: 'd', versionHash: 'v', headingPath: 'Редкий заголовок', text: 'Договор №42. Буквальный [текст].' }
];
const snapshot = [{ document: { id: 'd', versionHash: 'v', name: 'Документ' }, sections, index: buildIndex({ docId: 'd', versionHash: 'v', sections }) }];
const run = (action, maxChars = 1000) => JSON.parse(JSON.stringify(runAction(snapshot, action, { maxChars })));
for (const action of [{ action: 'toc' }, { action: 'search', query: '東京' }, { action: 'exact', query: '[текст]' }, { action: 'read', docId: 'd', sectionId: 's1' }, { action: 'answer', text: 'Готово' }]) {
  assert.equal(parseResponse(JSON.stringify(action)).action, action.action);
}
for (const raw of ['bad', '```json\n{}\n```', '{}', '{"action":"read","docId":"d"}', '{"action":"search","query":""}', '{"action":"toc","offset":-1}', '{"action":"answer","text":42}', '{"action":"delete"}']) assert.throws(() => parseResponse(raw));
assert.equal(run({ action: 'toc' }).items.length, 2);
const page = run({ action: 'toc', docId: 'd', offset: 1 }, 120);
assert.equal(page.items[0].sectionId, 's2');
assert.equal(page.nextOffset, null);
assert.equal(run({ action: 'search', query: '東京' }).matches[0].sectionId, 's1');
assert.equal(run({ action: 'search', query: 'Редкий' }).matches[0].sectionId, 's2');
assert.equal(run({ action: 'exact', query: '[текст]' }).matches[0].sectionId, 's2');
assert.equal(run({ action: 'read', docId: 'd', sectionId: 's1' }, 8).text.length <= 8, true);
assert.equal(run({ action: 'read', docId: 'd', sectionId: 's1' }).text.includes('<script>'), true);
assert.equal(run({ action: 'read', docId: 'd', sectionId: 'missing' }).ok, false);
assert.equal(run({ action: 'toc', docId: 'missing' }).ok, false);
assert.equal(run({ action: 'answer', text: 'Готово' }).text, 'Готово');
assert.equal(run({ action: 'toc' }, 1).ok, true);
assert.equal(run({ action: 'toc', offset: 999 }).nextOffset, null);
assert.equal(run({ action: 'search', docId: 'missing', query: '東京' }).error.code, 'unknown_document');
assert.equal(run({ action: 'read', docId: 'd', sectionId: 's2' }).text, sections[1].text);
assert.equal(run({ action: 'exact', query: '.*' }).matches.length, 0);
assert.equal(run({ action: 'exact', query: '東京' }).matches[0].sectionId, 's1');
assert.equal(runAction([{ ...snapshot[0], index: { ...snapshot[0].index, versionHash: 'old' } }], { action: 'toc' }).error.code, 'invalid_snapshot');
assert.equal(runAction(snapshot, { action: 'read', docId: 'd' }).error.code, 'invalid_action');
assert.throws(() => parseResponse(JSON.stringify({ action: 'search', query: 'x'.repeat(513) })));
assert.throws(() => parseResponse('{"action":"toc","extra":true}'));
assert.throws(() => parseResponse('{"action":"__proto__"}'));
const unicodeSections = [{ id: 'u', docId: 'u', versionHash: 'v', headingPath: '😀', text: '😀😀' }];
const unicodeSnapshot = [{ document: { id: 'u', versionHash: 'v' }, sections: unicodeSections, index: buildIndex({ docId: 'u', versionHash: 'v', sections: unicodeSections }) }];
assert.equal(runAction(unicodeSnapshot, { action: 'read', docId: 'u', sectionId: 'u' }, { maxChars: 3 }).text, '😀');
const largeSections = Array.from({ length: 200 }, (_, i) => ({
  id: 's' + i, docId: 'large', versionHash: 'v', headingPath: 'Раздел ' + i,
  text: 'обычный '.repeat(499) + (i === 137 ? 'уникальнаяметка' : 'текст')
}));
const largeSnapshot = [{ document: { id: 'large', versionHash: 'v' }, sections: largeSections,
  index: buildIndex({ docId: 'large', versionHash: 'v', sections: largeSections }) }];
assert.equal(runAction(largeSnapshot, { action: 'search', query: 'уникальнаяметка' }).matches[0].sectionId, 's137');
assert.equal(runAction(largeSnapshot, { action: 'exact', query: 'уникальнаяметка' }).matches[0].sectionId, 's137');
let offset = 0;
let count = 0;
do {
  const page = runAction(largeSnapshot, { action: 'toc', offset }, { maxChars: 40 });
  assert.ok(page.items.length > 0);
  count += page.items.length;
  offset = page.nextOffset;
} while (offset !== null);
assert.equal(count, 200);
console.log('doc_protocol: PASS');
