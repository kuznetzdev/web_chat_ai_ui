import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const root = new URL('../src/', import.meta.url);

function runImport(input) {
  const messages = [];
  const context = vm.createContext({ postMessage: message => messages.push(message) });
  context.self = context;
  context.importScripts = (...files) => {
    for (const file of files) vm.runInContext(readFileSync(new URL(file, root), 'utf8'), context);
  };
  vm.runInContext(readFileSync(new URL('doc_import_worker.js', root), 'utf8'), context);
  context.onmessage({ data: input });
  return { messages, indexApi: context.LocalChatAI.docIndex };
}

test('PDF sections preserve all page numbers and index text on the last page', () => {
  const pages = Array.from({ length: 550 }, (_, index) => ({
    pageNumber: index + 1,
    text: index === 38 ? '' : ('document content '.repeat(125) + (index === 549 ? ' endmarker' : '')),
  }));
  const { messages, indexApi } = runImport({ id: 'pdf', name: 'long.pdf', kind: 'pdf', versionHash: 'v1', pages });
  const result = messages.at(-1).result;
  assert.equal(result.warning, null);
  assert.equal(new Set(result.sections.map(section => section.pageNumber)).size, 549);
  assert.ok(result.sections.every((section, offset) => section.index === offset + 1 && section.tokenEstimate <= 620));
  const [hit] = indexApi.searchIndex(result.index, 'endmarker');
  assert.equal(result.sections.find(section => section.id === hit.sectionId).pageNumber, 550);
  assert.ok(messages.some(message => message.progress?.phase === 'sectioning' && message.progress.completed === 550));
  assert.ok(messages.some(message => message.progress?.phase === 'indexing' && message.progress.completed === result.sections.length));
});

test('a PDF without text does not become an empty searchable document', () => {
  const { messages } = runImport({ id: 'pdf', name: 'scan.pdf', kind: 'pdf', versionHash: 'v1', pages: [{ pageNumber: 1, text: '' }] });
  assert.equal(messages.at(-1).result.warning.code, 'pdf-no-text');
  assert.equal(messages.at(-1).result.index, undefined);
});
