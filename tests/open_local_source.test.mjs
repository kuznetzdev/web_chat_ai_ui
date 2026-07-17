import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function loadInsightsHelpers() {
  const calls = { open: [], reads: [], toasts: [] };
  const window = { LocalChatAI: { constants: {} } };
  const context = vm.createContext({
    window,
    document: { createElement() { return {}; } },
    escapeHtml: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    toast: (m, k) => calls.toasts.push({ m, k }),
    getCurrentChat: () => ({
      id: 'c1',
      projectId: 'inbox',
      projectIndex: {
        enabled: true,
        status: 'ready',
        rootId: 'root1',
        rootPath: 'C:/repo',
        rootLabel: 'repo',
        fileResults: [{ sourceId: 'P1', path: 'src/app.js', startLine: 10, endLine: 20, text: 'snippet' }],
        lastSearchResults: [],
        results: [],
        chunks: [],
        files: [],
        selectedSourceIds: [],
        panelOpen: false,
      },
    }),
    nowIso: () => '2026-07-16T00:00:00.000Z',
    setProjectFilesPanelOpen(open) { calls.open.push(open); },
    projectReadTarget(chat) {
      const idx = chat.projectIndex;
      return { rootId: idx.rootId, rootPath: idx.rootPath, rootLabel: idx.rootLabel };
    },
    projectSourceById(sourceId, chat) {
      const wanted = String(sourceId || '').toUpperCase();
      return (chat.projectIndex.fileResults || []).find((s) => s.sourceId === wanted) || null;
    },
    normalizeProjectSource(raw, index = 0) {
      return {
        sourceId: String(raw.sourceId || `P${index + 1}`).toUpperCase(),
        path: String(raw.path || ''),
        startLine: Number(raw.startLine) || 1,
        endLine: Number(raw.endLine) || 1,
        text: String(raw.text || ''),
      };
    },
    getChatProjectIndex(chat) { return chat.projectIndex; },
    setProjectIndexPatch(chat, patch) {
      Object.assign(chat.projectIndex, patch);
      calls.open.push(['patch', patch.panelOpen]);
    },
    async readProjectSourceFromPanel(sourceId) { calls.reads.push(sourceId); },
    visibleProjectSources(chat) { return chat.projectIndex.fileResults || []; },
    insightsText: (v) => String(v || '').trim(),
    insightsKindLabel: (kind) => kind || 'Источник',
  });
  // Load only the functions we need by evaluating excerpts via full modules carefully.
  // Insights renderRelatedSources lives in app_insights.js which depends on many globals.
  // Instead test the explicit opener from app_project_sources by injecting the function source.
  const projectSrc = readFileSync(resolve(root, 'src/app_project_sources.js'), 'utf8');
  const match = projectSrc.match(/async function openLocalProjectSourceExplicitly[\s\S]*?\n(?=async function |function |$)/);
  assert.ok(match, 'openLocalProjectSourceExplicitly must exist in app_project_sources.js');
  new vm.Script(match[0], { filename: 'openLocalProjectSourceExplicitly' }).runInContext(context);

  const insightsSrc = readFileSync(resolve(root, 'src/app_insights.js'), 'utf8');
  const renderMatch = insightsSrc.match(/function renderRelatedSources[\s\S]*?\n(?=function |$)/);
  assert.ok(renderMatch, 'renderRelatedSources must exist');
  new vm.Script(renderMatch[0], { filename: 'renderRelatedSources' }).runInContext(context);

  const manifestSrc = readFileSync(resolve(root, 'src/app_source_manifest.js'), 'utf8');
  assert.match(manifestSrc, /data-source-open-local/);
  assert.match(manifestSrc, /sourceManifestCanOpenLocal/);

  return { context, calls };
}

{
  const { context, calls } = loadInsightsHelpers();
  const html = context.renderRelatedSources([
    { kind: 'project', sourceId: 'P1', title: 'src/app.js', path: 'src/app.js', startLine: 10, endLine: 20, tokens: 12, score: 0.9, includedInPayload: true, origin: 'sourceManifest' },
    { kind: 'web', sourceId: 'W1', title: 'Example', url: 'https://example.com', path: '', origin: 'web' },
  ]);
  assert.match(html, /data-insights-open-local/);
  assert.match(html, /data-source-path="src\/app\.js"/);
  assert.equal(/data-source-id="W1"[^>]*data-insights-open-local/.test(html), false);
  assert.equal(html.includes('data-source-kind="web"') && html.includes('data-insights-open-local="1" data-source-id="W1"'), false);

  await context.openLocalProjectSourceExplicitly({ path: 'src/app.js', sourceId: 'P1', startLine: 10, endLine: 20 });
  assert.deepEqual(calls.open.filter((x) => x === true), [true]);
  assert.deepEqual(calls.reads, ['P1']);
}

{
  const { context, calls } = loadInsightsHelpers();
  await context.openLocalProjectSourceExplicitly({ path: '', sourceId: 'P9' });
  assert.equal(calls.reads.length, 0);
  assert.ok(calls.toasts.some((t) => /пути/i.test(t.m)));
}

console.log('open_local_source.test.mjs: ok');
