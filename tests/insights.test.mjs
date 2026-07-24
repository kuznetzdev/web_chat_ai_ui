import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const insightsJs = readFileSync(resolve(root, 'src/app_insights.js'), 'utf8');
const markdownJs = readFileSync(resolve(root, 'src/markdown.js'), 'utf8');

function loadInsights() {
  const context = {
    console,
    state: { fileRegistry: [] },
    dom: {},
    getCurrentChat: () => null,
    approxTokens: (value) => Math.ceil(String(value || '').length / 4),
    escapeHtml: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
  };
  context.globalThis = context;
  vm.createContext(context);
  new vm.Script(markdownJs, { filename: 'src/markdown.js' }).runInContext(context);
  new vm.Script(`${insightsJs}\nglobalThis.__insightsTestApi={renderInsightsMarkdown,insightsValueScore,latestAssistantInsightsSnapshot,collectRelatedSources};`, { filename: 'src/app_insights.js' }).runInContext(context);
  return context.__insightsTestApi;
}

const insights = loadInsights();

{
  const html = insights.renderInsightsMarkdown('## Итог\n\n**Решение:** включить `feature`.\n\n| Риск | Статус |\n| --- | --- |\n| XSS | закрыт |\n\n[документ](https://example.com) ![изображение](https://example.com/a.png) &quot;');
  assert.match(html, /<h2>Итог<\/h2>/, 'insights must render headings');
  assert.match(html, /<table>/, 'insights must render tables');
  assert.match(html, /<a href="https:\/\/example\.com"/, 'insights must render safe links');
  assert.match(html, /&quot;/, 'entity source must remain browser-decodable');
  assert.doesNotMatch(html, /message-image-preview|<img\b/i, 'insights must not render images');
  assert.doesNotMatch(html, /<script\b|onerror=/i, 'insights markdown must not allow raw HTML');
}

{
  assert.equal(insights.insightsValueScore('Всё готово.'), 0, 'generic completion must not be valuable');
  assert.ok(insights.insightsValueScore('Изменить src/app_insights.js:126 и проверить [P3].') >= 3, 'path or source-backed action must be valuable');
}

{
  const chat = { messages: [
    { role: 'assistant', status: 'complete', content: 'Решение: обновить src/app_insights.js:126. Источник [P1].', sourceManifest: [{ kind: 'project', sourceId: 'P1', path: 'src/app_insights.js', title: 'app_insights.js', includedInPayload: true }] },
    { role: 'assistant', status: 'complete', content: 'Готово, всё работает.' },
  ], projectIndex: { fileResults: [{ sourceId: 'P1', path: 'src/app_insights.js' }, { sourceId: 'P9', path: 'secrets.env' }], results: [{ sourceId: 'P8', path: 'noise.js' }], files: [] } };
  const snapshot = insights.latestAssistantInsightsSnapshot(chat);
  assert.equal(snapshot.index, 0, 'generic newest reply must not replace the last valuable snapshot');
  assert.deepEqual(Array.from(snapshot.sources, (source) => source.sourceId), ['P1'], 'unrelated index results must not be shown as sources');
}

{
  const structured = { messages: [{ role: 'assistant', status: 'complete', content: '# Итог\n- Задержка вызвана лимитом.\n\n## Решения\n- Повторить запрос после сброса лимита.\n\n## Действия\n- Проверить статус через 3 шага.' }] };
  const generic = { messages: [{ role: 'assistant', status: 'complete', content: 'Всё готово, продолжаем работу.' }] };
  assert.equal(insights.latestAssistantInsightsSnapshot(structured).valuable, true, 'structured unsourced conclusion must remain a useful snapshot');
  assert.equal(insights.latestAssistantInsightsSnapshot(generic).valuable, false, 'generic slogan must not become a useful snapshot');
}

{
  const chat = {
    messages: [{
      role: 'assistant',
      status: 'complete',
      content: '## Вывод\nЗадержка ответа составляет 120 мс по источнику [P1].\n\n## Детали\n- Время обработки составляет 120 мс по источнику [P1].',
      sourceManifest: [{ kind: 'project', sourceId: 'P1', path: 'src/app_insights.js' }],
    }],
  };
  const texts = insights.latestAssistantInsightsSnapshot(chat).keyThoughtGroups
    .flatMap((group) => group.items)
    .map((item) => String(item.text || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase());
  assert.equal(
    texts.filter((text) => text.includes('120 мс') && text.includes('[p1]')).length,
    2,
    'semantically similar but textually different insight statements must not be fuzzy-merged',
  );
}

{
  const duplicateText = 'Метрика задержки 120 мс подтверждена источником [P1].';
  const chat = {
    messages: [{
      role: 'assistant',
      status: 'complete',
      content: `## Вывод\n**${duplicateText}**\n\n## Детали\n- метрика   задержки 120 мс подтверждена источником [P1].`,
      sourceManifest: [{ kind: 'project', sourceId: 'P1', path: 'src/app_insights.js' }],
    }],
  };
  const snapshot = insights.latestAssistantInsightsSnapshot(chat);
  const fixtureGroupKeys = Array.from(snapshot.keyThoughtGroups, (group) => group.key);
  assert.equal(
    fixtureGroupKeys.length >= 2 && fixtureGroupKeys.includes('summary') && fixtureGroupKeys.includes('data'),
    true,
    'dedup fixture must exercise at least two insight groups',
  );
  const normalizedDuplicates = snapshot.keyThoughtGroups
    .flatMap((group) => group.items)
    .map((item) => String(item.text || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase())
    .filter((text) => text === duplicateText.toLocaleLowerCase());
  assert.equal(
    normalizedDuplicates.length,
    1,
    'exact-normalized insight text must be deduplicated across summary, important, data, and structure groups',
  );
}

console.log(JSON.stringify({ ok: true, checks: ['insight markdown safety', 'valuable snapshot scoring', 'related sources only', 'cross-group exact-normalized deduplication'] }, null, 2));
