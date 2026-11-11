import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const styles = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const dialogs = readFileSync(resolve(root, 'src/app_view_dialogs.js'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');

assert.doesNotMatch(styles, /\.msg-assistant \.bubble\{[^}]*border-left:3px/s,
  'assistant messages must not use a visual side tab');
assert.doesNotMatch(styles, /\.sidebar-head\{[^}]*border-top:4px solid/s,
  'sidebar must not use a decorative top stripe');
assert.doesNotMatch(styles, /\.topbar:before\{[^}]*height:6px/s,
  'topbar must not use a decorative pseudo stripe');
assert.doesNotMatch(styles, /\.sidebar::before[\s\S]*?width:3px;[\s\S]*?background:var\(--panel-rail\)/s,
  'panels must not use decorative side rails');
assert.match(styles, /\.token-meter-fill\{transition:background var\(--t\)/,
  'token meter must use a paint-only transition');
assert.match(styles, /\.chat-menu-item\{transition:background var\(--t\),color var\(--t\)/,
  'menu motion must not transition layout padding');
const finalTypingRule = styles.slice(styles.lastIndexOf('.typing-dot'));
assert.match(finalTypingRule, /animation:typingBreath\b/,
  'typing indicator must use the calm breathing animation');
assert.doesNotMatch(finalTypingRule, /animation:typingBounce\b/,
  'typing indicator must not jump vertically');
assert.match(styles, /@keyframes typingBreath/,
  'typing indicator must use calm opacity breathing');

const streamCursorRule = styles.slice(
  styles.lastIndexOf('.stream-cursor::after'),
  styles.indexOf('@keyframes streamCursorPulse'),
);
assert.match(streamCursorRule, /content:'\|'/,
  'streaming cursor must retain its compatibility marker');
assert.match(streamCursorRule, /color:transparent/,
  'streaming cursor must render as a visual cue rather than a raw text pipe');
assert.match(streamCursorRule, /border-radius:/,
  'streaming cursor marker must retain its calm rounded shape');
assert.match(streamCursorRule, /animation:streamCursorPulse 1\.15s ease-in-out infinite/,
  'streaming cursor must use its dedicated calm animation');
assert.match(styles, /@keyframes streamCursorPulse\{[^}]*opacity:[^}]*transform:scaleY\([^}]*\}[^}]*50%\{[^}]*opacity:[^}]*transform:scaleY\(/s,
  'streaming cursor animation must stay on compositor-friendly opacity and transform');
assert.match(styles, /@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\.stream-cursor::after[\s\S]*?animation:none!important[\s\S]*?opacity:1!important/s,
  'reduced motion must leave the streaming cursor visible without animation');
assert.doesNotMatch(views, /streamRevealPlayed|scheduleReveal\(cn\)/,
  'the scan must be scoped to markdown blocks rather than the entire response root');
assert.match(views, /function streamingStructureClasses\(node\)\{[^}]*filter\(name=>name!=='stream-reveal'\)/,
  'streaming structural comparison must ignore the scan class');
assert.match(views, /current\.tagName!==next\.tagName\|\|streamingStructureClasses\(current\)!==streamingStructureClasses\(next\)/,
  'a scan class must not replace the existing markdown node on the next chunk');
assert.doesNotMatch(views, /if\(content\.trim\(\)&&cn\.dataset\.streamRevealPlayed\)\{cn\.classList\.add\('stream-reveal'\)/,
  'stream updates must not restart the reveal animation on already visible text');
assert.match(views, /if\(!rows\[i\]\)\{section\.appendChild\(nextRows\[i\]\);scheduleReveal\(nextRows\[i\]\)/,
  'new streamed table rows must reveal as they are appended');
assert.match(views, /rows\[i\]\.appendChild\(nextCells\[j\]\);scheduleReveal\(nextCells\[j\]\)/,
  'new streamed table cells must reveal as they are appended');
assert.match(styles, /\.stream-reveal\{[^}]*opacity:1;transform:none;[^}]*animation:streamBlockIn 240ms cubic-bezier\(\.25,0,\.4,1\) both/,
  'new stream blocks must use a short, calm fade-in without animating existing content');
assert.match(styles, /@keyframes streamBlockIn\{0%\{opacity:0;transform:translateY\(3px\)\}100%\{opacity:1;transform:none\}\}/,
  'the fade-in must only animate compositor-friendly opacity and a small rise');
assert.doesNotMatch(styles, /\.stream-reveal::before/,
  'the scan overlay must be fully removed in favor of a plain block fade');
assert.doesNotMatch(styles, /streamScanSweep/,
  'the scan sweep animation must be fully removed');
assert.match(views, /const STREAM_REVEAL_MS=240;/,
  'the reveal cleanup timer must match the CSS animation duration');
assert.doesNotMatch(styles, /@keyframes streamTextReveal\{/,
  'legacy fade/translate reveal must be removed');
assert.match(styles, /@media\(prefers-reduced-motion:reduce\)\{[^}]*\.stream-reveal\{[^}]*animation:none!important[^}]*opacity:1!important[^}]*transform:none!important/s,
  'reduced motion must show streamed blocks instantly without animation');
assert.match(styles, /\.code-block\{[^}]*background:var\(--code-surface\)/,
  'stream scan must leave the existing code block surface intact');
assert.match(styles, /\.md table th\{[^}]*background:var\(--surface3\)/,
  'stream scan must leave the existing markdown table header surface intact');
assert.match(styles, /\.md-table-wrap\{[^}]*overflow-x:auto/,
  'stream scan must not introduce clipping on markdown tables');

assert.match(html, /<img id="imageLightboxImage"[^>]*\bhidden\b/,
  'lightbox image must start hidden until a source is assigned');
assert.match(dialogs, /imageLightboxImage\.hidden\s*=\s*false/,
  'opening lightbox must reveal the image after assigning its source');
assert.match(dialogs, /imageLightboxImage\.hidden\s*=\s*true/,
  'closing lightbox must hide the image before clearing its source');

console.log('impeccable_polish_contract: PASS');
