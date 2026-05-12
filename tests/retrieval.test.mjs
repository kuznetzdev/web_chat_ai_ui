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

const strict = retrieval.selectAgentChunks('unrelated kubernetes ingress', chunks, {
  topK: 5,
  threshold: 0.7
});
assert.equal(strict.length, 0);

const formatted = retrieval.formatAgentSourcesForModel(ranked);
assert.match(formatted, /\[Agent retrieval sources/);
assert.match(formatted, /--- SOURCE \[A1\]: cache-guide\.md/);
assert.match(formatted, /\[End agent retrieval sources\]/);
assert.doesNotMatch(formatted, /\[F1\]/);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'browser vm namespace export',
    'agent file chunking with overlap',
    'lexical ranking with topK and threshold',
    'agent source formatting uses A ids'
  ],
}, null, 2));
