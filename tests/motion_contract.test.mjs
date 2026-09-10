import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const motion = readFileSync(resolve(root, 'src/app_motion.js'), 'utf8');

const scripts = [...html.matchAll(/<script\s+[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g)].map((match) => match[1]);
const animeIndex = scripts.findIndex((src) => src.includes('anime.umd.min.js'));
const motionIndex = scripts.findIndex((src) => src.includes('app_motion.js'));
const appIndex = scripts.findIndex((src) => src.includes('src/app.js'));

assert.ok(animeIndex >= 0, 'the local Anime.js UMD bundle must be loaded');
assert.equal(scripts.some((src) => src.includes('anime_runtime_shim.js')), false, 'production must not load a VM-only animation shim');
assert.ok(motionIndex > animeIndex, 'motion module must load after Anime.js');
assert.ok(appIndex > motionIndex, 'motion module must load before application bootstrap');
assert.match(motion, /prefers-reduced-motion/);
assert.match(motion, /anime\.animate/);
assert.match(motion, /composer-tools-menu/);
assert.match(motion, /cancel\(\)/, 'repeated interactions must cancel the previous animation');
assert.match(motion, /clipPath|clip-path/);
assert.match(motion, /120|180|200|220|240/, 'motion duration must stay within the routine interaction budget');

const bundle = readFileSync(resolve(root, 'assets/vendor/anime.umd.min.js'), 'utf8');
assert.match(bundle, /Anime\.js/);
assert.match(bundle, /v4\.5\.0/);
const animeLicense = readFileSync(resolve(root, 'assets/vendor/ANIMEJS-LICENSE.md'), 'utf8');
assert.match(animeLicense, /MIT License/);
assert.match(animeLicense, /Copyright \(c\) 2026 Julian Garnier/);
assert.doesNotMatch(animeLicense, /Copyright \(c\) 2025 Julian Garnier/);

console.log('motion_contract: PASS');
