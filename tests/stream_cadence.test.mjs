import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/app_views.js', import.meta.url), 'utf8');
const match = source.match(/function calculateStreamCadence\([\s\S]*?\n}/);
assert.ok(match, 'adaptive cadence function exists');
const cadence = vm.runInNewContext('(' + match[0] + ')', {STREAM_REVEAL_MS:240});
const slow = cadence(null, 10, 1000);
const fast = cadence(slow, 80, 1100);
assert.ok(fast.duration < slow.duration, 'faster delivery shortens reveal');
assert.ok(fast.duration >= 80 && slow.duration <= 360);
assert.ok(cadence(fast, 100000, 1101).duration >= 80, 'bursts stay bounded');
assert.ok(cadence(fast, 1, 5000).duration > fast.duration, 'slower delivery lengthens reveal');
assert.ok(Number.isFinite(cadence(fast, 1, 1100).duration), 'zero interval is safe');
