import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
context.window = context;
for (const file of ['src/retrieval.js', 'src/doc_index.js']) {
  vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context, { filename: file });
}
const { buildIndex, searchIndex } = context.LocalChatAI.docIndex;
const section = (id, text, docId = 'doc', versionHash = 'v1') => ({ id, docId, versionHash, headingPath: [], text });
const sections = [
  section('a', 'common common common обычный'),
  section('b', 'common редкостный 東京'),
  section('c', 'common common common обычный')
];
const index = buildIndex({ docId: 'doc', versionHash: 'v1', sections });
assert.equal(index.docId, 'doc');
assert.equal(index.versionHash, 'v1');
assert.ok(index.id);
assert.ok(!JSON.stringify(index).includes('редкостный 東京'));
const hits = (idx, query, options) => Array.from(searchIndex(idx, query, options), hit => hit.sectionId);
assert.equal(hits(structuredClone(index), 'редкостный common')[0], 'b');
assert.deepEqual(hits(index, 'обычный'), ['a', 'c']);
assert.deepEqual(hits(index, '東京'), ['b']);
assert.deepEqual(hits(index, ''), []);
assert.deepEqual(hits(index, 'unknownword'), []);
assert.equal(hits(index, 'common', { limit: 1 }).length, 1);
assert.deepEqual(hits(index, 'common', { limit: 0 }), []);
assert.throws(() => buildIndex({ docId: 'doc', versionHash: 'v1', sections: [section('x', 'text', 'other')] }));
assert.throws(() => buildIndex({ docId: 'doc', versionHash: 'v1', sections: [section('x', 'text', 'doc', 'v2')] }));
assert.throws(() => buildIndex({ docId: 'doc', versionHash: 'v1', sections: [section('x', 'text'), section('x', 'more')] }));
const large = Array.from({ length: 200 }, (_, i) => section(String(i), 'common '.repeat(499) + (i === 137 ? 'needle' : 'ordinary')));
const largeIndex = buildIndex({ docId: 'doc', versionHash: 'v1', sections: large });
assert.equal(hits(largeIndex, 'needle')[0], '137');
assert.equal(hits(largeIndex, 'common', { limit: 3 }).length, 3);
console.log('doc_index: PASS');
