import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, views, css] = await Promise.all([
  readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_views.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

assert.match(html, /id="abBtn"[^>]*aria-label="A\/B-сравнение ответов"/);
assert.match(html, /id="insightsBtn"[^>]*aria-label="Открыть инсайты"/);
assert.match(views, /id:'ab-compare'[^\n]*run:generateAB/);
assert.match(views, /id:'open-insights'[^\n]*run:\(\)=>openAssistantInsightsPanel\(dom\.commandMenuBtn\)/);

const finalTheme = css.split('/* MTS red theme: single final cascade authority. */')[1];
assert.ok(finalTheme, 'final MTS cascade must exist');

assert.match(
  finalTheme,
  /\.select,\.top-model-select\{[^}]*background-image:url\("data:image\/svg\+xml/,
  'select controls must restore a theme-neutral CSS chevron after the global image reset',
);
assert.match(finalTheme, /\.select,\.top-model-select\{[^}]*background-position:/);
assert.match(finalTheme, /\.select,\.top-model-select\{[^}]*padding-right:/);

assert.match(
  finalTheme,
  /@media\(min-width:861px\)[\s\S]*?\.top-main\{[^}]*max-width:calc\(var\(--content-max\) - var\(--top-actions-reserved\)\)/,
  'desktop title must reserve space for model/actions',
);
assert.match(
  finalTheme,
  /@media\(min-width:861px\)[\s\S]*?\.top-actions\{[^}]*width:min\(100%,var\(--top-actions-reserved\)\)/,
  'desktop actions must stay inside the reserved column',
);

assert.match(
  finalTheme,
  /@media\(max-width:760px\)[\s\S]*?\.top-actions>\.storage-safety-status\[data-mobile-safety\][^}]*position:absolute/,
  'mobile storage warning must not become an implicit grid row',
);
assert.match(
  finalTheme,
  /@media\(max-width:760px\)[\s\S]*?\.top-actions>\.status-pill:has\([^}]*position:absolute/,
  'mobile app status must not become an implicit grid row',
);
assert.match(finalTheme, /@media\(max-width:760px\)[\s\S]*?\.topbar\{[^}]*grid-auto-flow:column/);

assert.match(finalTheme, /\[data-theme-mode="minimal"\] \.msg-assistant \.bubble\{[^}]*background:transparent[^}]*border:0/);
assert.match(finalTheme, /\[data-theme-mode="minimal"\] \.msg-user \.bubble\{[^}]*background:var\(--surface2\)/);

console.log('topbar_minimal_surface_contract.test.mjs: ok');
