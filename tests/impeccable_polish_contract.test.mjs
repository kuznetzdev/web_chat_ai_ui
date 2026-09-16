import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const styles = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const dialogs = readFileSync(resolve(root, 'src/app_view_dialogs.js'), 'utf8');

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

assert.match(html, /<img id="imageLightboxImage"[^>]*\bhidden\b/,
  'lightbox image must start hidden until a source is assigned');
assert.match(dialogs, /imageLightboxImage\.hidden\s*=\s*false/,
  'opening lightbox must reveal the image after assigning its source');
assert.match(dialogs, /imageLightboxImage\.hidden\s*=\s*true/,
  'closing lightbox must hide the image before clearing its source');

console.log('impeccable_polish_contract: PASS');
