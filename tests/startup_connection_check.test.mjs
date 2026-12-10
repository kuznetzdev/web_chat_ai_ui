import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(import.meta.dirname, '..', 'src', 'app.js'), 'utf8');
const init = source.slice(source.indexOf('async function init('));

assert.match(init, /const readiness=readSettingsSnapshot\(\)/,
  'startup must inspect the effective connection selected for the current chat');
assert.match(init, /state\.profiles\.find\(profile=>profile\.id===readiness\.profileId\)/,
  'startup must require an existing selected profile');
assert.match(init, /readiness\.baseUrl&&!readiness\.connectionError&&\(readiness\.authMode==='none'\|\|readiness\.apiKey\)/,
  'startup must check only profiles with a valid endpoint and required credentials');
assert.match(init, /if\(canCheckConnection\)checkConnection\(\)\.catch\(error=>console\.warn\('Connection check unavailable',error\)\);else silentLoadModels\(\)\.catch\(error=>console\.warn\('Model catalog unavailable',error\)\)/,
  'startup must use one forced connection check for valid profiles and skip the network check otherwise');

console.log('startup_connection_check: PASS');
