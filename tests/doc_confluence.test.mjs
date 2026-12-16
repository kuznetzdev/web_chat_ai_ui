import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { confluenceExport, confluenceZip } from './doc_confluence_fixture.mjs';

const root = new URL('../src/', import.meta.url);

async function runImport(bytes) {
  const messages = [];
  const context = vm.createContext({ Blob, DecompressionStream, TextDecoder, postMessage: message => messages.push(message) });
  context.self = context;
  context.window = context;
  context.importScripts = (...files) => {
    for (const file of files) vm.runInContext(readFileSync(new URL(file, root), 'utf8'), context);
  };
  context.importScripts('doc_import_worker.js', 'doc_protocol.js');
  await context.onmessage({ data: { id: 'confluence', name: 'ops.zip', kind: 'confluence', versionHash: 'v1', archive: new Blob([bytes]) } });
  return { messages, protocol: context.LocalChatAI.docProtocol };
}

test('one Confluence export contains searchable page and section names without navigation or attachments', async () => {
  const { messages, protocol } = await runImport(confluenceExport());
  const { result } = messages.at(-1);
  assert.equal(result.warning, null);
  assert.equal(result.kind, 'confluence');
  assert.equal(result.pageCount, 2);
  assert.equal(result.emptyPageCount, 1, 'only the unrecognized HTML page is counted, excluding the index and attachments');
  const combined = result.sections.map(section => section.text).join(' ');
  for (const text of ['индекснавигации', 'частьнавигации', 'дубльоглавления', 'скрытыйскрипт', 'скрытыйфрейм', 'подвалэкспорта', 'вложениемаркер', 'посторонняястраница', 'invalid.example']) {
    assert.ok(!combined.includes(text), text);
  }
  assert.ok(combined.includes('инструкцию'));
  assert.ok(combined.includes('ssh host\n  run check'));
  assert.equal(result.links.length, 0);
  const snapshot = [{ document: { id: 'confluence', versionHash: 'v1' }, sections: result.sections, index: result.index }];
  const hits = protocol.runAction(snapshot, { action: 'search', query: 'резервмаркер' });
  assert.equal(hits.matches[0].heading, 'Восстановление & проверка › Команды 🚀');
  assert.equal(result.sections.find(section => section.id === hits.matches[0].sectionId).sourcePath, 'OPS/Восстановление_12.html');
  const titleHits = protocol.runAction(snapshot, { action: 'search', query: 'сетевые параметры' });
  assert.equal(titleHits.matches[0].heading, 'Сетевые параметры › Прокси');
  assert.ok(messages.some(message => message.progress?.phase === 'extracting' && message.progress?.unit === 'pages'));
});

test('unexpected content and invalid or excessive archives do not produce an index', async () => {
  const validPage = '<div class="wiki-content">Данные</div>';
  const invalidArchives = [
    [Buffer.from('abc'), /ZIP/],
    [confluenceZip([['../page.html', validPage]]), /путь/],
    [confluenceZip([['Page.html', validPage], ['page.html', validPage]]), /повторяющ/],
    [confluenceZip([['first.html', validPage], ['broken.html', validPage, { size: 10 }]]), /распаковки/],
    [confluenceZip([['wrong-crc.html', validPage, { checksum: 0 }]]), /Контрольная сумма/],
    [confluenceZip([['huge.html', validPage, { size: 2 * 1024 * 1024 + 1 }]]), /2 МиБ/],
    [confluenceZip([['dense.html', `<div class="wiki-content">${'x'.repeat(90000)}</div>`]]), /сжат/],
    [confluenceZip([['index.html', validPage], ['foreign.html', '<p>Other data</p>']]), /Confluence/],
  ];
  for (const [bytes, expected] of invalidArchives) {
    const { messages } = await runImport(bytes);
    assert.match(messages.at(-1).error, expected);
    assert.ok(!messages.some(message => message.result));
  }
});
