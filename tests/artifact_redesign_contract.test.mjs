import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [css, html, packageJsonText, appState, appViews, appProjectSources] = await Promise.all([
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8'),
  readFile(new URL('../package.json', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_state.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_views.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_project_sources.js', import.meta.url), 'utf8'),
]);
const packageJson = JSON.parse(packageJsonText);

assert.match(html, /<html\s+lang="ru"\s+data-theme="dark"/);
assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
assert.match(html, /href="src\/fonts\.css\?v=0\.24\.1-onest-local-r1"[\s\S]*href="src\/styles\.css/);
assert.match(html, /<link rel="icon" href="data:,">/);
assert.match(html, /class="sidebar-projects"/);
assert.match(html, /class="section-heading-row"[\s\S]*?>Проекты<[\s\S]*?id="newProjectBtn"/);
assert.match(html, /<details class="composer-tools-menu"/);
assert.match(html, /<summary[^>]*>Контекст и инструменты<\/summary>/);
assert.equal((html.match(/class="quick-btn"/g) || []).length, 3);
assert.doesNotMatch(html, /Production checklist|Локальный клиент для OpenAI-compatible API/);
assert.match(html, /id="topModelSearchInput"[^>]*placeholder="Выбрать модель"/);
assert.match(html, /class="top-actions"[\s\S]*class="top-model-picker"[\s\S]*id="commandMenuBtn"/);
assert.match(html, /id="commandMenuBtn"[^>]*title="Ещё"[^>]*aria-label="Открыть меню"/);
assert.doesNotMatch(html, /id="commandMenuBtn"[\s\S]{0,500}<span>Ещё<\/span>/);
assert.match(html, /class="sidebar-foot data-menu-footer"[\s\S]*id="openSettingsBtn"[\s\S]*>Настройки<\/span>[\s\S]*id="dataMenuTrigger"/);
assert.doesNotMatch(html, /<header[\s\S]*id="openSettingsBtn"/);
assert.match(appViews, /dom\.openSettingsBtn\.addEventListener\('click',\(\)=>openSettings\(\)\)/);
assert.match(appViews, /id:'open-settings'[\s\S]{0,300}run:\(\)=>openSettings\(dom\.commandMenuBtn\)/);
assert.match(html, /class="project-context-toggle"[^>]*title="Контекст проекта"[\s\S]*<span class="toggle-title">Контекст проекта<\/span>[\s\S]*id="chatUseProjectMemoryToggle"[^>]*aria-label="Контекст проекта"/);
assert.match(appProjectSources, /function chatUsesProjectMemory\(chat\)/);
assert.match(appProjectSources, /chatUseProjectMemoryToggle\.checked=chatUsesProjectMemory\(c\)/);
assert.match(html, /<details class="composer-tools-menu"[^>]*>[\s\S]*<summary[^>]*aria-controls="composerToolsPopover"[^>]*aria-expanded="false"/);
assert.match(html, /<div class="composer-tools-popover" id="composerToolsPopover"/);
assert.match(html, /class="composer-tools-section-label"[^>]*role="heading"[^>]*>[\s\S]*?Режим<\/div>[\s\S]*class="composer-tools-section-label"[^>]*role="heading"[^>]*>[\s\S]*?Источники<\/div>[\s\S]*id="documentReadingAdd"[\s\S]*id="documentReadingPanel"[\s\S]*class="composer-tools-section-label"[^>]*role="heading"[^>]*>[\s\S]*?Агент текущего чата<\/div>[\s\S]*class="composer-tools-section-label"[^>]*role="heading"[^>]*>[\s\S]*?Контекст<\/div>/);
assert.match(html, /id="documentReadingAdd"[^>]*class="btn btn-primary|class="btn btn-primary[^>]*id="documentReadingAdd"/);
assert.match(appViews, /composerToolsMenu\.addEventListener\('toggle'/);
assert.match(appViews, /if\(composerToolsMenu\?\.open\)[\s\S]{0,180}composerToolsMenu\.open=false/);
assert.match(html, /id="contextInspectorBtn"[^>]*>[\s\S]*<svg[^>]*aria-hidden="true"/);
assert.match(html, /for="agentTemperature">Креативность/);
assert.match(html, /id="agentPersonaCreateBtn"[^>]*>Новая личность<\/button>/);
assert.match(html, /Показывать ответ по мере генерации[\s\S]{0,260}id="agentModeStreamToggle"/);
assert.match(html, /data-profile-summary="name"/);
assert.match(html, /data-profile-summary="endpoint"/);
assert.match(html, /data-profile-summary="model"/);
assert.match(appState, /function connectionProfileSummaryData\(\)/);
assert.match(appState, /submitButton\.textContent=mode==='rename'\?'Сохранить название':'Сохранить и проверить'/);
assert.match(appViews, /function agentDialogSummaryText\(/);
assert.match(appViews, /Без личности/);
assert.match(appViews, /Креативность/);
assert.match(appViews, /Ответ по мере генерации/);
assert.doesNotMatch(appViews, /target\.textContent=`Личность: \$\{persona\} · t°/);

const layerMatch = css.match(
  /\/\*\s*Artifact template redesign: calm local workspace\s*\*\/([\s\S]*)$/,
);
assert.ok(layerMatch, 'styles.css must end with the artifact-template redesign layer');

const layer = layerMatch[1];
for (const token of [
  '--bg:#101112',
  '--surface:#171819',
  '--surface2:#1b1d1f',
  '--surface3:#242628',
  '--text:#f2f2f2',
  '--muted:#a5a7aa',
  '--accent:#ff0032',
  '--accent-hover:#e6002d',
  '--accent-pressed:#c70027',
  '--accent-action:#d9002b',
  '--accent-soft:rgba(255,0,50,.12)',
  '--focus-ring:#ff0032',
  '--primary:var(--accent)',
  '--divider:#232628',
  '--border:#686c70',
  '--sidebar:280px',
  '--chat-max:800px',
  "--font:'Onest',system-ui,-apple-system,'Segoe UI',sans-serif",
  '--faint:#717477',
]) {
  assert.ok(layer.includes(token), `missing stable redesign token: ${token}`);
}

for (const lightToken of [
  '--bg:#f7f6f4',
  '--surface:#efeeeb',
  '--surface2:#ffffff',
  '--surface3:#e7e5e3',
  '--text:#191a1b',
  '--muted:#606367',
  '--border:#85817b',
  '--accent-text:#a90021',
  '--composer-zone:#f4f3f1',
]) {
  assert.match(layer, new RegExp(`\\[data-theme="light"\\][\\s\\S]*${lightToken.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}`), `missing light theme token: ${lightToken}`);
}

assert.match(layer, /\.topbar\s*\{[^}]*min-height:56px[^}]*max-height:56px/);
assert.match(layer, /\.chat-inner[^}]*max-width:var\(--chat-max\)/);
assert.match(layer, /\.composer-inner[^}]*max-width:var\(--chat-max\)/);
assert.match(layer, /\.composer-inner[^}]*background:var\(--surface2\)/);
assert.match(layer, /\.composer-tools-popover[^}]*display:grid[^}]*grid-template-columns:minmax\(0,1fr\)/);
assert.match(layer, /\.composer-tools-menu:not\(\[open\]\)>\.composer-tools-popover\{display:none\}/);
assert.match(layer, /\.composer-tools-popover>\.composer-toolbar-right\{display:grid[^}]*grid-template-columns:minmax\(0,1fr\)/);
assert.match(layer, /\.composer-tools-popover \.composer-mode-switch\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
assert.match(layer, /\.composer-tools-popover \.composer-file-actions\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
assert.match(layer, /\.sidebar-head,\.sidebar-actions,\.sidebar-scroll,\.sidebar-foot[^}]*padding-inline:16px/);
assert.match(layer, /\.msg-assistant\s+\.bubble\s*\{[^}]*background:transparent[^}]*border:0/);
assert.match(layer, /\.msg-user\s+\.bubble\s*\{[^}]*background:var\(--surface2\)/);
assert.match(layer, /\.settings-box\s+\.card[^}]*box-shadow:none/);
assert.match(layer, /#agentDialogBox[^}]*width:min\(760px,calc\(100vw - 24px\)\)/);
assert.match(layer, /@media\(max-width:760px\)[\s\S]*?\.composer-inner\s*\{[^}]*max-width:100%/);
assert.match(layer, /html,body,\.app,\.main[^}]*background-image:none/);
assert.match(layer, /\.top-actions>\.storage-safety-status\[data-mobile-safety\][^}]*display:inline-flex/);
assert.match(layer, /\.top-actions>\.status-pill:has\(\.dot\.failed/);
assert.match(layer, /@media\(max-width:440px\)[\s\S]*?\.topbar\s*\{[^}]*grid-template-columns:34px minmax\(0,1fr\)/);
assert.match(layer, /@media\(max-width:440px\)[\s\S]*?\.top-actions\s*\{[^}]*grid-column:1\/-1/);
assert.match(layer, /@media\(max-width:440px\)[\s\S]*?\.composer-toolbar\s*\{[^}]*grid-template-columns:1fr/);
assert.match(layer, /@media\(max-width:440px\)[\s\S]*?\.composer-mode-switch\s*\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
assert.match(layer, /\.empty-icon\s*\{[^}]*display:none/);
assert.match(layer, /\.quick-prompts\s*\{[^}]*display:flex/);
assert.match(layer, /\.composer-inner\s*\{[^}]*border:1px solid var\(--border\)/);
assert.match(layer, /\.composer-box\s*\{[^}]*border:0/);
assert.match(layer, /\.composer-tools-popover\s*\{[^}]*position:absolute/);
assert.match(layer, /\.composer-tools-popover \.operation-choice,\.composer-tools-popover \.composer-file-actions \.btn\{[^}]*min-height:44px/);
assert.match(layer, /\.composer-tools-popover \.operation-choice,\.composer-tools-popover \.composer-file-actions \.btn\{[^}]*align-items:center[^}]*justify-content:center[^}]*font-weight:500[^}]*text-align:center/);
assert.match(layer, /\.composer-tools-popover \.operation-choice,\.composer-tools-popover \.composer-file-actions \.btn\{[^}]*width:100%/);
assert.match(layer, /\.settings-head\{[^}]*min-height:64px[^}]*padding:16px 24px/);
assert.match(layer, /\.settings-box\{[^}]*gap:24px[^}]*padding:24px 24px 40px/);
assert.match(layer, /\.chat-inner\{[^}]*max-width:800px[^}]*padding-inline:28px/);
assert.match(layer, /\.empty-state,#messageList\{[^}]*max-width:var\(--content-max\)/);
assert.match(layer, /\.composer-inner\{[^}]*max-width:var\(--content-max\)/);
assert.match(layer, /#storageBadge:not\(\[aria-label\*="выключено"\]\):not\(\[aria-label\*="Ошибка"\]\)[^}]*display:none/);
assert.match(layer, /#storageBadge\[aria-label\*="выключено"\][^}]*display:inline-flex/);
assert.doesNotMatch(layer, /\[data-settings-view-mode="simple"\]/, 'settings categories must not be hidden by a global simple mode');
assert.doesNotMatch(html, /data-settings-advanced-only/, 'advanced settings must use category-local disclosures');
assert.match(html, /<details class="settings-advanced"><summary>Сравнение моделей/);
assert.match(layer, /@media\(hover:hover\) and \(pointer:fine\)/);
assert.match(layer, /@media\(prefers-reduced-motion:reduce\)[\s\S]*?transition:none!important/);
assert.doesNotMatch(layer, /linear-gradient|radial-gradient|filter:\s*drop-shadow|text-shadow/);
assert.doesNotMatch(layer, /:active[^}]*transform:\s*scale/);
assert.match(layer, /\/\* MTS red theme: single final cascade authority\. \*\//);
const finalTheme = layer.split('/* MTS red theme: single final cascade authority. */')[1];
assert.ok(finalTheme, 'missing final MTS theme cascade');
assert.doesNotMatch(finalTheme, /#7dd3fc|#a7e3ff|#256180|#1d4f69|rgba\(125,211,252|rgba\(82,124,153|\b(?:blue|cyan|aqua|turquoise)\b/i);
assert.doesNotMatch(finalTheme, /color-mix\([^)]*(?:#7dd3fc|#256180|blue|cyan)/i);
function assertRedesignEffectsAllowed(theme) {
  const normalRingGradient = 'background:conic-gradient(var(--primary) var(--context-window-progress),var(--border) 0)';
  const overLimitRingGradient = 'background:conic-gradient(var(--danger,var(--primary)) 100%,var(--border) 0)';
  assert.equal(theme.split(normalRingGradient).length - 1, 1, 'normal context ring must use its one approved conic gradient');
  assert.equal(theme.split(overLimitRingGradient).length - 1, 1, 'over-limit context ring must use its one approved conic gradient');
  assert.match(theme, /\.context-window-ring\{[^}]*background:conic-gradient\(var\(--primary\) var\(--context-window-progress\),var\(--border\) 0\)/);
  assert.match(theme, /\.context-window-indicator\.over-limit \.context-window-ring\{[^}]*background:conic-gradient\(var\(--danger,var\(--primary\)\) 100%,var\(--border\) 0\)/);
  const themeWithoutApprovedRingGradients = theme
    .replace(normalRingGradient, '')
    .replace(overLimitRingGradient, '');
  assert.doesNotMatch(themeWithoutApprovedRingGradients, /(?:linear|radial|conic)-gradient|filter:\s*drop-shadow|text-shadow/);
}

assertRedesignEffectsAllowed(finalTheme);
for (const effect of [
  'background:linear-gradient(red,blue);',
  'background:radial-gradient(red,blue);',
  'filter:drop-shadow(0 0 2px red);',
  'text-shadow:0 0 2px red;',
]) {
  const mutatedTheme = finalTheme.replace(
    '.context-window-ring{',
    `.context-window-ring{${effect}`,
  );
  assert.throws(
    () => assertRedesignEffectsAllowed(mutatedTheme),
    `context-window-ring must reject ${effect}`,
  );
}
assert.match(finalTheme, /\.app,\.main,\.chat-scroll\{background:var\(--bg\)/);
assert.match(finalTheme, /\.sidebar,\.sidebar-head,\.sidebar-actions,\.sidebar-foot,\.topbar,\.composer\{background:var\(--surface\)/);
assert.match(finalTheme, /\.composer-inner,\.composer-box,\.msg-user \.bubble,\.input,\.select,\.textarea,\.top-model-input\{background(?:-color)?:var\(--surface2\)/);
assert.match(finalTheme, /\.btn-primary,\.send-btn[^}]*background:var\(--accent-action\)[^}]*color:var\(--accent-action-foreground\)/);
assert.match(finalTheme, /\.chat-row\.active[^}]*background:var\(--accent-soft\)[^}]*border:1px solid var\(--accent\)[^}]*box-shadow:none/);
assert.match(finalTheme, /:focus-visible\{outline:2px solid var\(--focus-ring\)/);
assert.match(finalTheme, /input\[type="checkbox"\],input\[type="radio"\],input\[type="range"\][^}]*accent-color:var\(--accent\)/);
assert.match(finalTheme, /:disabled,\[aria-disabled="true"\][^}]*cursor:not-allowed/);
assert.match(finalTheme, /\.btn-primary:active:not\(:disabled\),\.send-btn:active:not\(:disabled\)[^}]*background:var\(--accent-pressed\)/);
assert.match(finalTheme, /@media\(hover:hover\) and \(pointer:fine\)[\s\S]*?\.btn-primary:hover:not\(:disabled\)/);
assert.match(finalTheme, /\.btn-danger[^}]*border-style:solid[^}]*font-weight:600/);
assert.match(finalTheme, /@media\(prefers-reduced-motion:reduce\)[\s\S]*?animation:none!important/);
assert.match(finalTheme, /:is\(\[data-theme="dark"\],\[data-theme="light"\]\) \.composer-box[^}]*background:var\(--surface2\)/);
assert.match(finalTheme, /:is\(\[data-theme="dark"\],\[data-theme="light"\]\) \.settings-panel[^}]*background:var\(--surface\)/);
assert.match(finalTheme, /:is\(\[data-theme="dark"\],\[data-theme="light"\]\) \.chat-row\.active[^}]*background:var\(--accent-soft\)/);
assert.match(finalTheme, /\.sidebar #newChatBtn[^}]*background:var\(--accent-action\)/);
assert.match(finalTheme, /html\[data-theme="dark"\] body,html\[data-theme="light"\] body[^}]*background-color:var\(--bg\)!important/);
assert.match(finalTheme, /:is\(\[data-theme="dark"\],\[data-theme="light"\]\) \.sidebar[^}]*background:var\(--surface\)!important/);
assert.match(finalTheme, /:is\(\[data-theme="dark"\],\[data-theme="light"\]\) \.chat-scroll[^}]*background:var\(--bg\)!important/);
assert.match(finalTheme, /\.sidebar::before\{content:none\}/);
assert.match(finalTheme, /\.composer \.send-btn[^}]*background:var\(--accent-action\)[^}]*color:#fff/);
assert.match(finalTheme, /\.composer \.send-btn:disabled[^}]*background:var\(--surface3\)[^}]*opacity:1/);
assert.match(finalTheme, /\.chat-meta[^}]*text-overflow:ellipsis[^}]*white-space:nowrap/);
assert.match(finalTheme, /\.chat-name,\.agent-name,\.sidebar \.btn,\.sidebar \.select[^}]*font-weight:500/);
assert.match(finalTheme, /\.chat-row\.active \.chat-name,\.agent-row\.active-agent \.agent-name[^}]*font-weight:600/);
assert.match(finalTheme, /\.composer-tools-popover \.operation-choice:has\(input:checked\)[^}]*background:var\(--accent-soft\)[^}]*border-color:var\(--accent\)/);
assert.match(finalTheme, /\.composer-mode-switch \.operation-choice input:checked\+span[^}]*background:transparent[^}]*box-shadow:none/);

assert.match(finalTheme, /\.msg-assistant \.bubble[,\{][^}]*font-weight:400/);
assert.match(finalTheme, /\.msg-user \.bubble[,\{][^}]*font-weight:500/);
assert.match(finalTheme, /@media\(max-width:760px\)[\s\S]*?\.topbar\{[^}]*grid-template-columns:44px minmax\(0,1fr\) 44px[^}]*gap:8px[^}]*padding-inline:8px[^}]*padding-block:0/);
assert.match(finalTheme, /@media\(max-width:760px\)[\s\S]*?\.top-actions\{[^}]*display:contents/);
assert.match(finalTheme, /@media\(max-width:760px\)[\s\S]*?\.top-actions \.top-model-picker\{[^}]*grid-column:2[^}]*min-width:0/);
assert.match(finalTheme, /@media\(max-width:760px\)[\s\S]*?\.top-actions>#commandMenuBtn\{[^}]*grid-column:3[^}]*width:44px[^}]*height:44px/);

assert.match(finalTheme, /#messageInput\{[^}]*height:44px[^}]*min-height:44px[^}]*border-color:transparent!important[^}]*outline:none!important[^}]*box-shadow:none!important/);
assert.match(finalTheme, /\.composer-box\{[^}]*align-items:center[^}]*padding:8px 12px/);
assert.match(finalTheme, /\.composer-box\s+#attachBtn,\.composer-box\s+\.composer-actions \.round-btn\{[^}]*width:44px[^}]*height:44px/);
assert.match(finalTheme, /\.composer-box\{[^}]*border:0!important[^}]*box-shadow:none!important/);
assert.match(finalTheme, /\.composer-box:focus-within\{[^}]*border:0!important[^}]*box-shadow:none!important/);
assert.match(finalTheme, /\.composer-inner:has\(#messageInput:focus-visible\)\{[^}]*border-color:var\(--focus-ring\)!important[^}]*box-shadow:0 0 0 2px var\(--accent-soft\)!important/);
assert.match(finalTheme, /\.composer-tools-menu>summary:focus-visible\{[^}]*outline:2px solid var\(--focus-ring\)/);

assert.equal(packageJson.scripts['test:artifact_redesign'], 'node tests/artifact_redesign_contract.test.mjs');
assert.equal(packageJson.scripts.verify.split(' && ').includes('npm run test:artifact_redesign'), true);

console.log('artifact_redesign_contract.test.mjs: ok');
