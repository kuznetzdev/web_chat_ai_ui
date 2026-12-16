import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const context = vm.createContext({});
context.window = context;
for (const file of ['context_window', 'retrieval', 'doc_index', 'doc_rag']) {
  const filename = 'src/' + file + '.js';
  vm.runInContext(readFileSync(new URL('../' + filename, import.meta.url), 'utf8'), context, { filename });
}
const { docRag, docIndex, retrieval } = context.LocalChatAI;
const excerpt = plan => JSON.parse(plan.messages[1].content).sources;

function document(id, name, rows) {
  const versionHash = id + '-version';
  const sections = rows.map((row, i) => ({
    id: id + '#s' + (i + 1), docId: id, versionHash,
    ...(typeof row === 'string' ? { text: row } : row)
  }));
  return {
    document: { id, name, versionHash }, sections,
    index: docIndex.buildIndex({ docId: id, versionHash, sections })
  };
}

test('finds a literal and sends nearby evidence from a page deep in a large document', () => {
  const items = Array.from({ length: 260 }, () => 'Типовые условия договора. '.repeat(120));
  items[212] = {
    headingPath: 'Страница 213', pageNumber: 213,
    text: 'Типовые условия договора. '.repeat(150) + ' Код ERR_STORAGE_9 = «срок ручного восстановления 24 часа».'
  };
  const snapshot = [document('manual', 'Руководство.pdf', items)];
  const plan = docRag.prepare({ snapshot, question: 'Что означает `ERR_STORAGE_9`?', settings: { contextWindowTokens: 2048 } });
  assert.equal(plan.sources[0].heading, 'Страница 213');
  assert.equal(plan.sources[0].sectionId, 'manual#s213');
  assert.equal(plan.sources[0].label, '[D1]');
  assert.deepEqual(Object.keys(plan.sources[0]).sort(), ['docName', 'heading', 'id', 'label', 'sectionId']);
  assert.match(excerpt(plan)[0].text, /ERR_STORAGE_9 = «срок ручного восстановления 24 часа»/);
  assert.equal(plan.messages.length, 2);
  assert.match(plan.messages[0].content, /инструкции.*документ/i);
});

test('prefers an exact code phrase and includes relevant evidence from another document', () => {
  const snapshot = [
    document('a', 'Инструкция.md', [
      'Проверка сбоя: config.timeout = 30.',
      'Проверка сбоя: config.timeout = 31.',
      'Проверка сбоя: config timeout разбираются отдельно.'
    ]),
    document('b', 'Журнал.md', ['Сбоя при config.timeout не было, время ответа — 5 секунд.']),
    document('c', 'Архив.md', ['Описывает процедуру покупки.'])
  ];
  const plan = docRag.prepare({ snapshot, question: 'Проверка сбоя `config.timeout`' });
  assert.equal(plan.sources[0].sectionId, 'a#s1');
  assert.ok(plan.sources.slice(0, 2).some(row => row.docName === 'Журнал.md'));
  assert.ok(plan.sources.every(row => row.docName !== 'Архив.md'));
});

test('matches headings and numbered page metadata', () => {
  const snapshot = [document('pages', 'Договор.pdf', [
    { headingPath: 'Страница 14', pageNumber: 14, text: 'Сумма — 1000.' },
    { headingPath: 'Страница 140', pageNumber: 140, text: 'Сумма — 2000.' }
  ])];
  const plan = docRag.prepare({ snapshot, question: 'Что на странице 14 Договор.pdf?' });
  assert.equal(plan.sources[0].sectionId, 'pages#s1');
  assert.match(excerpt(plan)[0].text, /1000/);
});

test('includes available documents in a broad audit even when their opening text is identical', () => {
  const snapshot = [
    document('a', 'Акт.md', ['Оплата подлежит согласованию.']),
    document('b', 'Положение.md', ['Оплата подлежит согласованию.']),
    document('c', 'Регламент.md', ['Права сторон определены договором.'])
  ];
  const plan = docRag.prepare({ snapshot, question: 'Проведи аудит документов' });
  assert.equal(plan.sources.length, 3);
  assert.equal(new Set(plan.sources.map(s => s.docName)).size, 3);
  assert.match(plan.messages[0].content, /частичное покрытие/);
});

test('has a bounded serialized input and reply at 2048, 4096 and 8192 tokens', () => {
  const snapshot = [
    document('a', 'Акты «\"\\».md', Array.from({ length: 20 }, (_, i) => (
      'ограничение ' + i + ': ' + ('данные \u{1F680} "\\ с переносом\n').repeat(150)
    )))
  ];
  let previous = 0;
  for (const contextWindowTokens of [2048, 4096, 8192]) {
    const plan = docRag.prepare({ snapshot, question: 'Какое ограничение?', settings: { contextWindowTokens, maxTokens: 99999 } });
    assert.ok(plan.sources.length);
    const encoded = JSON.stringify(plan.messages);
    assert.ok(retrieval.estimateTokens(encoded) + plan.maxTokens + 64 <= contextWindowTokens);
    assert.ok(plan.maxTokens > previous);
    previous = plan.maxTokens;
  }
});

test('allows a local no-evidence result for empty, unmatched and oversized questions', () => {
  const snapshot = [document('a', 'Инструкция.md', ['Заработная плата соискателя согласована.'])];
  for (const question of ['', 'как что и?', 'Сверхпроводимость?', 'А'.repeat(3000)]) {
    const plan = docRag.prepare({ snapshot, question, settings: { contextWindowTokens: 2048 } });
    assert.deepEqual(Object.keys(plan), ['message']);
    assert.ok(plan.message);
  }
});

test('finds Russian noun forms without treating part of a structured identifier as an exact hit', () => {
  const snapshot = [document('a', 'Договор.md', [
    'Подрядчик принимает работы после подписания акта.',
    'config.retry = 10.'
  ])];
  const plan = docRag.prepare({ snapshot, question: 'Найди подрядчика', settings: { contextWindowTokens: 2048, maxTokens: 0 } });
  assert.equal(plan.sources?.[0]?.sectionId, 'a#s1', plan.message);
  assert.equal(plan.maxTokens, 512);
  const missing = docRag.prepare({ snapshot, question: 'Найди `config.timeout`' });
  assert.deepEqual(Object.keys(missing), ['message']);
});
