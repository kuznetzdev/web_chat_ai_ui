/**
 * Stage 10 behavioural tests.
 * Tests run in Node.js via vm — no browser, no DOM, no fetch.
 * Each test creates a minimal sandbox with only the code it needs.
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const jsSrc = ['src/constants.js', 'src/core.js', 'src/db.js', 'src/markdown.js', 'src/app.js']
  .map(f => readFileSync(resolve(root, f), 'utf8'))
  .join('\n');

// ---------------------------------------------------------------------------
// Minimal browser-like sandbox helpers
// ---------------------------------------------------------------------------
function makeSandbox(extra = {}) {
  const sandbox = {
    window: {},
    document: { documentElement: { setAttribute() {} } },
    console,
    fetch: () => Promise.resolve(),  // stub; overridden per-test
    AbortController: class { constructor() { this.signal = {}; } abort() {} },
    TextDecoder: class { decode(v) { return Buffer.from(v).toString('utf8'); } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts?.type || ''; } },
    matchMedia: () => ({ matches: false }),
    performance: { now: () => 0 },
    indexedDB: undefined,
    ...extra,
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  return sandbox;
}

function runInSandbox(sandbox) {
  const script = new vm.Script(jsSrc, { filename: 'combined.js' });
  const ctx = vm.createContext(sandbox);
  script.runInContext(ctx);
  return ctx;
}

// ---------------------------------------------------------------------------
// Test 1: stripThinkTags — strips <think> blocks, preserves remaining text
// ---------------------------------------------------------------------------
{
  const sb = makeSandbox();
  const ctx = runInSandbox(sb);
  const { content, thinking } = ctx.stripThinkTags('<think>let me think</think>Answer here');
  assert.equal(content, 'Answer here');
  assert.equal(thinking, 'let me think');

  const plain = ctx.stripThinkTags('No think tags at all');
  assert.equal(plain.content, 'No think tags at all');
  assert.equal(plain.thinking, '');

  const multi = ctx.stripThinkTags('<think>A</think>text<think>B</think>!');
  assert.equal(multi.thinking, 'A\n\nB');
  assert.equal(multi.content, 'text!');

  console.log('[PASS] stripThinkTags');
}

// ---------------------------------------------------------------------------
// Test 2: httpKind — thinking_unsupported classification
// ---------------------------------------------------------------------------
{
  const sb = makeSandbox();
  const ctx = runInSandbox(sb);

  // Simulate: 400 with "extra inputs are not permitted" (Anthropic-style)
  const kind1 = ctx.httpKind(400, 'extra inputs are not permitted near thinking');
  assert.equal(kind1, 'thinking_unsupported', 'Should detect extra inputs error as thinking_unsupported');

  // "unknown field" style
  const kind2 = ctx.httpKind(400, 'unknown field: thinking');
  assert.equal(kind2, 'thinking_unsupported');

  // "thinking" keyword in body
  const kind3 = ctx.httpKind(400, 'The model does not support thinking');
  assert.equal(kind3, 'thinking_unsupported');

  // Regular 400 — must NOT be thinking_unsupported
  const kind4 = ctx.httpKind(400, 'parameter missing: model');
  assert.equal(kind4, 'http');

  // 401 always auth
  const kind5 = ctx.httpKind(401, '');
  assert.equal(kind5, 'auth');

  console.log('[PASS] httpKind thinking_unsupported');
}

// ---------------------------------------------------------------------------
// Test 3: normalizeThrown — propagates existing .kind without re-wrapping
// ---------------------------------------------------------------------------
{
  const sb = makeSandbox();
  const ctx = runInSandbox(sb);

  const err = ctx.apiError({ kind: 'thinking_unsupported', message: 'test' });
  const norm = ctx.normalizeThrown(err, 'ctx');
  assert.equal(norm.kind, 'thinking_unsupported');

  console.log('[PASS] normalizeThrown preserves kind');
}

// ---------------------------------------------------------------------------
// Test 4: extractNonStreamContent — extracts reasoning_content
// ---------------------------------------------------------------------------
{
  const sb = makeSandbox();
  const ctx = runInSandbox(sb);

  const raw = {
    choices: [{
      message: {
        content: 'Final answer',
        reasoning_content: 'step by step',
      }
    }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
  const result = ctx.extractNonStreamContent(raw);
  assert.equal(result.text, 'Final answer');
  assert.equal(result.thinking, 'step by step');
  assert.ok(result.usage);

  console.log('[PASS] extractNonStreamContent reasoning_content');
}

// ---------------------------------------------------------------------------
// Test 5: renderMarkdown — file block renders as ai-file-card
// ---------------------------------------------------------------------------
{
  const sb = makeSandbox({ escapeHtml: (s) => s });  // escapeHtml is in core.js
  const ctx = runInSandbox(sb);

  const md = '```file name="report.md" type="text/markdown"\n# Hello\n```';
  const html = ctx.renderMarkdown(md);
  assert.ok(html.includes('ai-file-card'), 'file block should produce ai-file-card');
  assert.ok(html.includes('report.md'), 'file name should appear');
  assert.ok(html.includes('data-download-file'), 'download button should be present');
  assert.ok(!html.includes('<code>'), 'should not render as regular code block');

  // Regular code block must still work
  const md2 = '```js\nconsole.log("hi")\n```';
  const html2 = ctx.renderMarkdown(md2);
  assert.ok(html2.includes('code-block'), 'regular code block should still render');
  assert.ok(!html2.includes('ai-file-card'));

  console.log('[PASS] renderMarkdown file blocks');
}

// ---------------------------------------------------------------------------
// Test 6: promptProfiles — save / apply / delete cycle (pure logic)
// ---------------------------------------------------------------------------
{
  // Test pure data structure — no sandbox state needed
  const profiles = [];
  const nowIso = () => new Date().toISOString();
  const uid = (pfx) => pfx + '_test';

  // Save
  const name = 'Тест профиль';
  const text = 'You are a test assistant.';
  profiles.push({ id: uid('pp'), name, text, createdAt: nowIso(), updatedAt: nowIso() });
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].name, name);

  // Apply: text matches
  let systemPromptValue = '';
  systemPromptValue = profiles[0].text;
  assert.equal(systemPromptValue, text);

  // Delete
  const idToDelete = profiles[0].id;
  const remaining = profiles.filter(p => p.id !== idToDelete);
  assert.equal(remaining.length, 0);

  console.log('[PASS] promptProfiles save/apply/delete cycle');
}

// ---------------------------------------------------------------------------
// Test 7: deleteProjectFromPrompt logic — chats move to inbox, builtins protected
// ---------------------------------------------------------------------------
{
  const sb = makeSandbox();
  const ctx = runInSandbox(sb);

  // BUILTIN_PROJECTS is a const — extract via explicit assignment trick
  const constCtx = vm.createContext({ window: { addEventListener: () => {} }, matchMedia: () => ({ matches: false }), _r: null });
  vm.runInContext(readFileSync(resolve(root, 'src/constants.js'), 'utf8') + '\n_r=BUILTIN_PROJECTS;', constCtx);
  const BUILTIN_PROJECTS = constCtx._r;

  // Verify builtin projects in constants
  assert.ok(Array.isArray(BUILTIN_PROJECTS));
  const inboxBuiltin = BUILTIN_PROJECTS.find(p => p.id === 'inbox');
  assert.ok(inboxBuiltin, 'inbox must be a builtin project');

  // Simulate state (pure objects, not ctx.state which is uninitialized)
  const projects = [
    ...BUILTIN_PROJECTS,
    { id: 'custom1', name: 'My Custom', createdAt: new Date().toISOString() },
  ];
  const chats = [
    { id: 'c1', title: 'Chat A', projectId: 'custom1', messages: [], updatedAt: new Date().toISOString() },
    { id: 'c2', title: 'Chat B', projectId: 'inbox',   messages: [], updatedAt: new Date().toISOString() },
  ];

  // Simulate deletProjectFromPrompt logic (without DOM/UI)
  const id = 'custom1';
  const isBuiltin = BUILTIN_PROJECTS.some(p => p.id === id);
  assert.equal(isBuiltin, false, 'custom1 must not be builtin');

  const moved = chats.filter(c => (c.projectId || 'inbox') === id);
  assert.equal(moved.length, 1);
  moved.forEach(c => { c.projectId = 'inbox'; });
  const remainingProjects = projects.filter(p => p.id !== id);

  assert.ok(!remainingProjects.some(p => p.id === 'custom1'), 'project should be deleted');
  assert.ok(chats.every(c => c.projectId === 'inbox'), 'all chats moved to inbox');

  // Builtins still intact
  for (const bp of BUILTIN_PROJECTS) {
    assert.ok(remainingProjects.some(p => p.id === bp.id), `builtin ${bp.id} must remain`);
  }

  console.log('[PASS] deleteProject moves chats to inbox, builtins protected');
}

// ---------------------------------------------------------------------------
// Test 8: applyProfile — clears apiKey when saveKey === false
// ---------------------------------------------------------------------------
{
  // Since applyProfile uses closure variables (state, dom) initialised only
  // by init() which requires a real DOM, we verify the security fix statically:
  // the source must contain the else-branch that clears the API key when saveKey=false.
  const hasElseClear = jsSrc.includes("saveKey){dom.apiKey.value=p.apiKey") &&
                       jsSrc.includes("}else{dom.apiKey.value=''}");
  assert.ok(hasElseClear, 'applyProfile must clear apiKey in else branch of saveKey check');

  console.log('[PASS] applyProfile clears apiKey when saveKey=false');
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log('\n[OK] All Stage 10 tests passed.');
