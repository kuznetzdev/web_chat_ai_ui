import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { createProjectIndex, searchProject } from '../src/project_files.js';

const root = resolve(import.meta.dirname, '..');

function createBrowserSandbox() {
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return vm.createContext(sandbox);
}

function runBrowserScript(context, relativePath) {
  const code = readFileSync(resolve(root, relativePath), 'utf8');
  vm.runInContext(code, context, { filename: relativePath });
}

const context = createBrowserSandbox();
runBrowserScript(context, 'src/retrieval.js');

const { retrieval } = context.LocalChatAI;

assert.equal(typeof retrieval.chunkAgentFiles, 'function');
assert.equal(typeof retrieval.selectAgentChunks, 'function');
assert.equal(typeof retrieval.formatAgentSourcesForModel, 'function');

const chunks = retrieval.chunkAgentFiles([
  {
    id: 'guide',
    name: 'cache-guide.md',
    text: [
      'Redis cache stores session data and product cards.',
      'Use short ttl values for volatile shopping cart records.',
      'Postgres is the durable source of truth for orders.',
      'Operational note: keep metrics, owners, dashboards, and incident links nearby.',
      'Redis ttl cache policy for cart records must expire quickly after checkout.'
    ].join('\n')
  },
  {
    id: 'ops',
    name: 'ops-notes.md',
    text: 'Backups run every night. Alerting tracks disk usage and queue lag.'
  }
], { chunkSize: 120, chunkOverlap: 15 });

assert.ok(chunks.length >= 3);
assert.equal(chunks[0].sourceId, 'A1');
assert.equal(chunks[1].sourceId, 'A2');
assert.equal(chunks[0].fileName, 'cache-guide.md');
assert.ok(chunks[1].start < chunks[1].end);
assert.ok(chunks[1].start < chunks[0].end, 'chunk overlap must preserve trailing context');

const ranked = retrieval.selectAgentChunks('Which ttl should Redis cache use for carts?', chunks, {
  topK: 2,
  threshold: 0.35
});

assert.equal(ranked.length, 2);
assert.equal(ranked[0].sourceId, 'A1');
assert.equal(ranked[1].sourceId, 'A2');
assert.equal(ranked[1].originalSourceId, 'A3');
assert.ok(ranked.every((chunk) => chunk.score >= 0.35));
assert.match(ranked[0].text, /Redis cache/i);

const defaultThresholdRanked = retrieval.selectAgentChunks('Which ttl should Redis cache use for carts?', chunks, {
  topK: 2
});
assert.ok(defaultThresholdRanked.length >= 1, 'default retrieval threshold must keep practical multi-term matches');

const strict = retrieval.selectAgentChunks('unrelated kubernetes ingress', chunks, {
  topK: 5,
  threshold: 0.7
});
assert.equal(strict.length, 0);

const semanticChunks = retrieval.chunkAgentFiles([
  {
    id: 'cart-policy',
    name: 'cart-policy.md',
    text: [
      'Redis ttl policy for cart records.',
      'Expire carts quickly after checkout and keep abandoned cart cleanup cheap.',
      'UNRELATED_FULL_FILE_SHOULD_NOT_BE_SENT '.repeat(80),
    ].join('\n')
  },
  {
    id: 'ops-dashboard',
    name: 'ops-dashboard.md',
    text: 'Dashboard notes for queue depth, error rates, and worker uptime.'
  }
], { chunkSize: 120, chunkOverlap: 0 });

const semanticRanked = retrieval.selectAgentChunks('How long should baskets stay alive after purchase?', semanticChunks, {
  topK: 2,
  threshold: 0.2,
  maxSourceTokens: 46,
  perFileLimit: 1,
});
assert.equal(
  semanticRanked[0]?.fileName,
  'cart-policy.md',
  'semantic retrieval must match basket/purchase/lifetime to cart/checkout/ttl',
);
assert.match(semanticRanked[0].text, /Expire carts quickly after checkout/);
assert.equal(semanticRanked[0].text.includes('UNRELATED_FULL_FILE_SHOULD_NOT_BE_SENT'), false);
assert.equal(
  semanticRanked.reduce((sum, chunk) => sum + chunk.tokenEstimate, 0) <= 46,
  true,
  'semantic retrieval must respect source token budget',
);

const broadSemanticOnly = retrieval.selectAgentChunks('basket duration', retrieval.chunkAgentFiles([
  {
    id: 'archive',
    name: 'archive-policy.md',
    text: 'Order retention archive policy keeps historical invoices for audit reports.'
  }
], { chunkSize: 120, chunkOverlap: 0 }), {
  topK: 1,
  threshold: 0.15,
});
assert.equal(broadSemanticOnly.length, 0, 'broad semantic-only matches must not pass without a strong concept match');

const exactAndSemantic = retrieval.selectAgentChunks('basket duration', retrieval.chunkAgentFiles([
  {
    id: 'exact',
    name: 'basket-duration.md',
    text: 'Basket duration rules are documented for checkout support.'
  },
  {
    id: 'semantic',
    name: 'cart-ttl.md',
    text: 'Redis ttl policy for cart records after checkout.'
  }
], { chunkSize: 120, chunkOverlap: 0 }), {
  topK: 2,
  threshold: 0.1,
});
assert.equal(exactAndSemantic[0]?.fileName, 'basket-duration.md', 'exact matches must outrank broader semantic matches');

const noisyBudgetChunks = retrieval.chunkAgentFiles([
  {
    id: 'repeat',
    name: 'repeat.md',
    text: Array.from({ length: 18 }, (_, index) => `SearchWidget repeated filler ${index}`).join('\n')
  },
  {
    id: 'precise',
    name: 'precise.md',
    text: 'SearchWidget ranked-path anchor-signal should win because all task terms are present together.'
  },
  {
    id: 'runbook',
    name: 'runbook.md',
    text: 'SearchWidget rollback owner and incident runbook provide a second useful source.'
  }
], { chunkSize: 90, chunkOverlap: 0 });

const budgeted = retrieval.selectAgentChunks('SearchWidget ranked-path anchor-signal rollback owner', noisyBudgetChunks, {
  topK: 8,
  threshold: 0.15,
  maxSourceTokens: 46,
  perFileLimit: 1,
});
assert.ok(budgeted.length >= 2, 'budgeted retrieval must keep more than one relevant file when budget allows it');
assert.equal(budgeted[0].fileName, 'precise.md', 'multi-term exact source must beat repeated single-term noise');
assert.equal(budgeted.filter((chunk) => chunk.fileName === 'repeat.md').length <= 1, true, 'perFileLimit must prevent one noisy file from filling the context');
assert.equal(budgeted.every((chunk) => Number.isFinite(chunk.tokenEstimate) && chunk.tokenEstimate > 0), true, 'budgeted retrieval must expose per-chunk token estimates');
assert.equal(
  budgeted.reduce((sum, chunk) => sum + (chunk.tokenEstimate || 0), 0) <= 46,
  true,
  'selected retrieval chunks must stay inside maxSourceTokens',
);

const formatted = retrieval.formatAgentSourcesForModel(ranked);
assert.match(formatted, /\[Agent retrieval sources/);
assert.match(formatted, /--- SOURCE \[A1\]: cache-guide\.md/);
assert.match(formatted, /\[End agent retrieval sources\]/);
assert.doesNotMatch(formatted, /\[F1\]/);

const projectTemp = await mkdtemp(join(tmpdir(), 'web-chat-retrieval-'));
try {
  await mkdir(join(projectTemp, 'src'), { recursive: true });
  await writeFile(join(projectTemp, 'README.md'), [
    'Repository overview.',
    'NeedleWidget is configured here for small-file retrieval.',
  ].join('\n'));
  await writeFile(join(projectTemp, 'src', 'large.js'), Array.from({ length: 150 }, (_, index) => (
    index === 119
      ? 'export const NeedleWidget = buildNeedleWidget({ mode: "ranked-file-first" });'
      : `export const filler${index} = ${index};`
  )).join('\n'));

  const rootRealPath = await realpath(projectTemp);
  const projectRoot = { id: 'R1', path: rootRealPath, name: 'repo', realPath: rootRealPath };
  const indexPayload = await createProjectIndex([projectRoot], { rootId: 'R1' });
  assert.equal(indexPayload.chunks.length, 0);
  assert.equal(indexPayload.files.length, 2);
  assert.match(indexPayload.files.find((file) => file.path === 'README.md')?.textPreview || '', /Repository overview/);
  assert.ok(indexPayload.files.every((file) => file.textPreview.trim().length > 0));

  const smallResult = await searchProject([projectRoot], { rootId: 'R1', query: 'Repository overview', limit: 5 });
  assert.equal(smallResult.chunks.length, 0);
  assert.equal(smallResult.meta.chunks, 0);
  assert.equal(smallResult.meta.scanCacheHit, true);
  assert.equal(typeof smallResult.meta.scanFingerprint, 'string');
  assert.equal(smallResult.meta.scanFingerprint, indexPayload.meta.scanFingerprint);
  assert.ok(smallResult.meta.scanFingerprint.length > 0);
  assert.equal(smallResult.meta.ranges, 1);
  assert.equal(smallResult.files[0].sourceId, 'P1');
  assert.equal(smallResult.files[0].path, 'README.md');
  assert.deepEqual(smallResult.files[0].ranges.map((range) => [range.startLine, range.endLine]), [[1, 2]]);
  assert.match(smallResult.files[0].text, /NeedleWidget is configured/);

  const cachedSmallResult = await searchProject([projectRoot], { rootId: 'R1', query: 'Repository overview', limit: 5 });
  assert.equal(cachedSmallResult.meta.scanCacheHit, true);
  assert.equal(cachedSmallResult.meta.scanFingerprint, smallResult.meta.scanFingerprint);
  assert.equal(cachedSmallResult.files[0].path, 'README.md');
  assert.match(cachedSmallResult.files[0].text, /NeedleWidget is configured/);

  await writeFile(join(projectTemp, 'README.md'), [
    'Repository overview.',
    'FreshNeedle is now configured here after cache invalidation.',
  ].join('\n'));

  const changedSmallResult = await searchProject([projectRoot], { rootId: 'R1', query: 'FreshNeedle', limit: 5 });
  assert.equal(changedSmallResult.meta.scanCacheHit, false);
  assert.notEqual(changedSmallResult.meta.scanFingerprint, smallResult.meta.scanFingerprint);
  assert.equal(changedSmallResult.files[0].path, 'README.md');
  assert.match(changedSmallResult.files[0].text, /FreshNeedle is now configured/);

  const indexedAfterSearchCache = await createProjectIndex([projectRoot], { rootId: 'R1' });
  assert.equal(indexedAfterSearchCache.meta.scanCacheHit, false);
  assert.equal(indexedAfterSearchCache.meta.indexFingerprint, changedSmallResult.meta.scanFingerprint);

  const largeResult = await searchProject([projectRoot], { rootId: 'R1', query: 'NeedleWidget ranked-file-first', limit: 5 });
  assert.equal(largeResult.meta.scanCacheHit, true);
  assert.equal(largeResult.files[0].sourceId, 'P1');
  assert.equal(largeResult.files[0].path, 'src/large.js');
  assert.ok(largeResult.files[0].ranges.some((range) => range.startLine <= 120 && range.endLine >= 120));
  assert.doesNotMatch(largeResult.files[0].text, /filler149/);

  await writeFile(join(projectTemp, 'src', 'repeated.js'), [
    'export const repeated = [',
    Array.from({ length: 24 }, () => '  "SearchWidget",').join('\n'),
    '];',
  ].join('\n'));
  await writeFile(join(projectTemp, 'src', 'precise.js'), [
    'export const precise = "SearchWidget ranked-path anchor-signal";',
  ].join('\n'));
  const multiTermResult = await searchProject([projectRoot], {
    rootId: 'R1',
    query: 'SearchWidget ranked-path anchor-signal',
    limit: 5,
  });
  assert.equal(multiTermResult.files[0].path, 'src/precise.js');
  assert.match(multiTermResult.files[0].text, /SearchWidget ranked-path anchor-signal/);
} finally {
  await rm(projectTemp, { recursive: true, force: true });
}

console.log(JSON.stringify({
  ok: true,
  checks: [
    'browser vm namespace export',
    'agent file chunking with overlap',
    'lexical ranking with topK and threshold',
    'agent source formatting uses A ids',
    'project file ranking returns file sources and line ranges',
    'project file ranking rewards multi-term coverage',
    'project file scan cache hit and invalidation'
  ],
}, null, 2));
