import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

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
runBrowserScript(context, 'src/semantic_index.js');

const { semanticIndex, retrieval } = context.LocalChatAI;

assert.equal(typeof semanticIndex.sourceFingerprint, 'function');
assert.equal(typeof semanticIndex.planSemanticIndexing, 'function');
assert.equal(typeof semanticIndex.createSemanticChunkRecords, 'function');
assert.equal(typeof semanticIndex.selectSemanticChunks, 'function');
assert.equal(typeof semanticIndex.estimateSemanticIndexLoad, 'function');

const files = [
  {
    id: 'cart-policy',
    sourceId: 'F1',
    name: 'cart-policy.md',
    text: 'Redis ttl policy for cart records. Expire carts quickly after checkout.',
    fingerprint: 'cart-v1',
  },
  {
    id: 'ops',
    sourceId: 'F2',
    name: 'ops.md',
    text: 'Worker uptime and queue dashboard notes.',
    fingerprint: 'ops-v1',
  },
];

const chunks = retrieval.chunkAgentFiles(files, { chunkSize: 140, chunkOverlap: 0 });
const cartChunk = chunks.find((chunk) => chunk.fileId === 'cart-policy');
const opsChunk = chunks.find((chunk) => chunk.fileId === 'ops');
assert.equal(Number.isInteger(cartChunk.chunkIndex), true, 'retrieval chunks must expose stable per-file chunk indexes');
assert.equal(cartChunk.chunkIndex, 0, 'first chunk in a file must have chunkIndex 0');

const records = semanticIndex.createSemanticChunkRecords({
  sourceKind: 'attachment',
  embeddingModel: 'test-embedding',
  dimensions: 3,
  chunks,
  vectors: chunks.map((chunk) => (chunk.fileId === 'cart-policy' ? [1, 0, 0] : [0, 1, 0])),
});

assert.equal(records.length, chunks.length);
assert.equal(records.every((record) => record.embeddingModel === 'test-embedding'), true);
assert.equal(records.every((record) => record.fingerprint.length > 8), true);
assert.equal(records.find((record) => record.fileId === cartChunk.fileId).sourceKind, 'attachment');
assert.equal(records.find((record) => record.fileId === cartChunk.fileId).chunkIndex, cartChunk.chunkIndex, 'semantic records must preserve stable retrieval chunk indexes');

const samePathChunks = [
  { ...cartChunk, fileId: 'src/index.js', path: 'src/index.js', fileName: 'src/index.js', semanticNamespace: 'root-a:fingerprint-a' },
  { ...cartChunk, fileId: 'src/index.js', path: 'src/index.js', fileName: 'src/index.js', semanticNamespace: 'root-b:fingerprint-b' },
];
const namespacedRecords = semanticIndex.createSemanticChunkRecords({
  sourceKind: 'project_file',
  embeddingModel: 'test-embedding',
  dimensions: 3,
  chunks: samePathChunks,
  vectors: [[1, 0, 0], [1, 0, 0]],
});
assert.notEqual(namespacedRecords[0].sourceKey, namespacedRecords[1].sourceKey, 'project semantic source keys must include the project namespace');
assert.equal(namespacedRecords[0].sourceNamespace, 'root-a:fingerprint-a');

const unchangedPlan = semanticIndex.planSemanticIndexing(files, records, {
  sourceKind: 'attachment',
  embeddingModel: 'test-embedding',
});
assert.equal(unchangedPlan.sourcesToIndex.length, 0);
assert.equal(unchangedPlan.reusedRecords.length, records.length);
assert.equal(unchangedPlan.staleRecordIds.length, 0);

const changedPlan = semanticIndex.planSemanticIndexing([
  { ...files[0], text: `${files[0].text}\nNew checkout retention line.`, fingerprint: 'cart-v2' },
  files[1],
], records, {
  sourceKind: 'attachment',
  embeddingModel: 'test-embedding',
});
assert.equal(changedPlan.sourcesToIndex.map((source) => source.id).join(','), 'cart-policy');
assert.equal(changedPlan.staleRecordIds.some((id) => id.includes('cart-policy')), true);
assert.equal(changedPlan.sourcesToIndex.some((source) => source.id === 'ops'), false);

// Файл уменьшился: старые лишние чанки не должны оставаться в кэше.
const longFile = [{ id: 'long-doc', sourceId: 'F9', name: 'long.md', text: 'alpha '.repeat(120), fingerprint: 'long-v1' }];
const longChunks = retrieval.chunkAgentFiles(longFile, { chunkSize: 50, chunkOverlap: 0 });
assert.ok(longChunks.length > 1, 'fixture must produce more than one chunk');
const longRecords = semanticIndex.createSemanticChunkRecords({
  sourceKind: 'attachment',
  embeddingModel: 'test-embedding',
  dimensions: 3,
  chunks: longChunks,
  vectors: longChunks.map(() => [1, 0, 0]),
});
const shrunkPlan = semanticIndex.planSemanticIndexing([longChunks[0]], longRecords, {
  sourceKind: 'attachment',
  embeddingModel: 'test-embedding',
});
assert.equal(shrunkPlan.reusedRecords.length, 0, 'a partial chunk match must not reuse the cached group');
assert.equal(shrunkPlan.sourcesToIndex.length, 1, 'the shrunk file must be reindexed from its current chunks');
assert.equal(
  shrunkPlan.staleRecordIds.length,
  longRecords.length,
  'every cached chunk of a partially matching file must be marked stale',
);

const selected = semanticIndex.selectSemanticChunks([0.96, 0.04, 0], records, {
  topK: 2,
  threshold: 0.2,
  maxSourceTokens: 60,
  perFileLimit: 1,
});

assert.equal(selected[0].fileId, 'cart-policy');
assert.equal(selected[0].sourceId, 'S1');
assert.equal(selected[0].originalSourceId, records.find((record) => record.fileId === cartChunk.fileId).sourceId);
assert.equal(selected.some((record) => record.fileId === 'ops'), false);
assert.equal(selected.reduce((sum, record) => sum + record.tokenEstimate, 0) <= 60, true);

const broadBudget = semanticIndex.selectSemanticChunks([0.8, 0.2, 0], records, {
  topK: 10,
  threshold: 0.05,
  maxSourceTokens: Math.max(1, Math.floor((cartChunk.tokenEstimate || 1) / 2)),
  perFileLimit: 1,
});
assert.equal(broadBudget.length, 0, 'semantic vector search must not include a first chunk that exceeds token budget too much');

const load = semanticIndex.estimateSemanticIndexLoad(records);
assert.equal(load.chunkCount, records.length);
assert.equal(load.dimensions, 3);
assert.equal(load.vectorBytes, records.length * 3 * 4);
assert.equal(load.estimatedTotalBytes > load.vectorBytes, true);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'semantic chunk record creation',
    'fingerprint invalidation plan',
    'cosine ranking with source token budget',
    'semantic index load estimate',
  ],
}, null, 2));
