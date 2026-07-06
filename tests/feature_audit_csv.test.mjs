import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const csvPath = resolve(root, 'docs/feature_audit/FEATURE_STATUS.csv');
const text = readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '');
const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');

function parseCsvLine(line) {
  const fields = [];
  let value = '';
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (inQuotes && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === ',' && !inQuotes) {
      fields.push(value);
      value = '';
      continue;
    }
    value += char;
  }
  assert.equal(inQuotes, false, `Unclosed quote in CSV line: ${line}`);
  fields.push(value);
  return fields;
}

function evidenceDetailsFromRef(ref) {
  const raw = String(ref || '').trim();
  const lineRefMatch = raw.match(/^(.+?):(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)$/);
  if (lineRefMatch && existsSync(resolve(root, lineRefMatch[1]))) {
    return { path: lineRefMatch[1], lineRefs: lineRefMatch[2] };
  }
  const colonIndex = raw.indexOf(':');
  if (colonIndex > 0) {
    const beforeColon = raw.slice(0, colonIndex);
    if (existsSync(resolve(root, beforeColon))) return { path: beforeColon, lineRefs: '' };
  }
  return { path: raw, lineRefs: '' };
}

const lineCountCache = new Map();

function lineCountForEvidencePath(evidencePath) {
  if (!lineCountCache.has(evidencePath)) {
    const fileText = readFileSync(resolve(root, evidencePath), 'utf8');
    lineCountCache.set(evidencePath, fileText.split(/\r?\n/).length);
  }
  return lineCountCache.get(evidencePath);
}

function assertEvidenceLineRefs(rowId, evidenceRef, evidencePath, lineRefs) {
  if (!lineRefs) return;
  const lineCount = lineCountForEvidencePath(evidencePath);
  for (const lineRef of lineRefs.split(',')) {
    const [startRaw, endRaw] = lineRef.split('-');
    const start = Number(startRaw);
    const end = Number(endRaw || startRaw);
    assert.equal(Number.isInteger(start) && start > 0, true, `${rowId} evidence line must be positive: ${evidenceRef}`);
    assert.equal(Number.isInteger(end) && end >= start, true, `${rowId} evidence line range must be ordered: ${evidenceRef}`);
    assert.equal(end <= lineCount, true, `${rowId} evidence line range must fit ${evidencePath} (${lineCount} lines): ${evidenceRef}`);
  }
}

const header = parseCsvLine(lines[0]);
assert.deepEqual(header, [
  'feature_id',
  'area',
  'user_story',
  'expected_behavior',
  'evidence_files',
  'current_test_coverage',
  'feature_status',
  'test_status',
  'last_test_command',
  'error_id',
  'error_summary',
  'fix_status',
  'retest_status',
  'notes',
]);

const ids = new Set();
for (const [lineIndex, line] of lines.slice(1).entries()) {
  const lineNumber = lineIndex + 2;
  const fields = parseCsvLine(line);
  assert.equal(fields.length, header.length, `FEATURE_STATUS.csv line ${lineNumber} must have ${header.length} columns`);
  const row = Object.fromEntries(header.map((name, index) => [name, fields[index]]));
  assert.equal(row.feature_id.trim().length > 0, true, `line ${lineNumber} must have feature_id`);
  assert.equal(ids.has(row.feature_id), false, `duplicate feature_id: ${row.feature_id}`);
  assert.equal(row.feature_status, 'covered', `${row.feature_id} must have covered feature_status`);
  assert.match(row.test_status, /^(?:passed_current_turn|behavior_retested_current_turn)$/, `${row.feature_id} must have current test_status`);
  assert.equal(row.user_story.trim().length > 0, true, `${row.feature_id} must have user_story`);
  assert.equal(row.expected_behavior.trim().length > 0, true, `${row.feature_id} must have expected_behavior`);
  assert.equal(row.evidence_files.trim().length > 0, true, `${row.feature_id} must have evidence_files`);
  for (const evidenceRef of row.evidence_files.split(';').map((item) => item.trim()).filter(Boolean)) {
    const evidenceDetails = evidenceDetailsFromRef(evidenceRef);
    assert.equal(
      existsSync(resolve(root, evidenceDetails.path)),
      true,
      `${row.feature_id} evidence file must exist: ${evidenceRef}`,
    );
    assertEvidenceLineRefs(row.feature_id, evidenceRef, evidenceDetails.path, evidenceDetails.lineRefs);
  }
  assert.equal(row.current_test_coverage.trim().length > 0, true, `${row.feature_id} must have current_test_coverage`);
  assert.equal(row.last_test_command.trim().length > 0, true, `${row.feature_id} must have last_test_command`);
  if (row.error_id.trim()) {
    assert.match(row.error_id, /^ERR-\d{4}-\d{2}-\d{2}_[a-z0-9-]+$/, `${row.feature_id} error_id must be an ERR-YYYY-MM-DD_slug identifier`);
  }
  assert.equal(row.retest_status.trim().length > 0, true, `${row.feature_id} must have retest_status`);
  assert.equal(row.notes.trim().length > 0, true, `${row.feature_id} must have notes`);
  ids.add(row.feature_id);
}

assert.equal(ids.size, 102, 'FEATURE_STATUS.csv must keep the canonical 102 feature rows');

console.log(JSON.stringify({
  ok: true,
  rows: ids.size,
  checks: [
    'canonical header',
    'exact column count',
    'unique feature_id',
    'covered status',
    'current test status',
    'structured error_id format',
    'existing evidence files',
    'valid evidence line ranges',
    'non-empty user stories',
    'non-empty evidence and retest notes',
  ],
}, null, 2));
