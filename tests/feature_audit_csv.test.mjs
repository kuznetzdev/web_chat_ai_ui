import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  assert.equal(row.current_test_coverage.trim().length > 0, true, `${row.feature_id} must have current_test_coverage`);
  assert.equal(row.last_test_command.trim().length > 0, true, `${row.feature_id} must have last_test_command`);
  if (row.error_id.trim()) {
    assert.match(row.error_id, /^ERR-\d{4}-\d{2}-\d{2}_[a-z0-9-]+$/, `${row.feature_id} error_id must be an ERR-YYYY-MM-DD_slug identifier`);
  }
  assert.equal(row.retest_status.trim().length > 0, true, `${row.feature_id} must have retest_status`);
  assert.equal(row.notes.trim().length > 0, true, `${row.feature_id} must have notes`);
  ids.add(row.feature_id);
}

assert.equal(ids.size, 100, 'FEATURE_STATUS.csv must keep the canonical 100 feature rows');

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
    'non-empty user stories',
    'non-empty evidence and retest notes',
  ],
}, null, 2));
