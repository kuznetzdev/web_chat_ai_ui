import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const html = await readFile(resolve(root, 'local_chat_ui.html'), 'utf8');
const exportImport = await readFile(resolve(root, 'src', 'app_view_export_import.js'), 'utf8');
const views = await readFile(resolve(root, 'src', 'app_views.js'), 'utf8');
const db = await readFile(resolve(root, 'src', 'db.js'), 'utf8');

const checks = [];
function check(name, condition, message) {
  assert.equal(condition, true, message || name);
  checks.push(name);
}

// Настройки содержат понятный блок локальных копий с явными подписями.
for (const id of [
  'localSnapshotBadge',
  'localSnapshotStatus',
  'autoSnapshotToggle',
  'saveLocalSnapshotBtn',
  'refreshLocalSnapshotsBtn',
  'localSnapshotSelect',
  'restoreLocalSnapshotBtn',
]) {
  check(`html id ${id}`, html.includes(`id="${id}"`), `settings must expose #${id}`);
}
check(
  'snapshot card explains storage location',
  html.includes('.local/backups') && html.includes('Ключи API в копию не входят'),
  'snapshot card must explain where copies live and that keys are excluded',
);
check(
  'snapshot select is labelled',
  html.includes('for="localSnapshotSelect"'),
  'snapshot select must have a label',
);
check(
  'snapshot status is announced',
  /id="localSnapshotStatus"[^>]*aria-live="polite"/.test(html),
  'snapshot status must be announced to assistive tech',
);
check(
  'topbar exposes persistent storage safety status',
  /id="storageSafetyStatus"[^>]*role="status"[^>]*aria-live="polite"/.test(html),
  'topbar must expose #storageSafetyStatus as a polite live status',
);
check(
  'origin-change status has a dismiss control',
  /id="storageSafetyStatus"[^>]*aria-live="polite"[^>]*>[\s\S]*?<\/span>\s*<button[^>]*id="storageSafetyDismissBtn"[^>]*type="button"[^>]*aria-label="Скрыть предупреждение о смене адреса"[^>]*hidden/.test(html)
    && /id="storageSafetyDismissBtn"[\s\S]*?<svg[^>]*aria-hidden="true"/.test(html),
  'origin-change warning must have a hidden-by-default accessible dismiss button with a decorative icon',
);
check(
  'snapshot card warns before origin or site-data changes',
  html.includes('Перед очисткой данных сайта или сменой адреса сначала создайте и скачайте копию.')
    && html.includes('Ключи API в копию не входят.'),
  'snapshot card must warn about a copy before clearing site data or changing origin',
);

// Контроллер использует существующий безопасный сборщик копии и серверный маршрут.
check('controller route', exportImport.includes("'/api/workspace-backup'"), 'controller must call the backup route');
check('controller read route', exportImport.includes("'/api/workspace-backup/read'"), 'controller must call the read route');
check(
  'controller reuses safe backup builder',
  exportImport.includes('buildWorkspaceBackup(getWorkspace())'),
  'snapshot payload must reuse the redacted workspace backup builder',
);
check(
  'controller sends project token',
  exportImport.includes('projectApiAuthHeaders') && exportImport.includes('ensureProjectRootsToken'),
  'snapshot requests must carry the local session token',
);
check(
  'controller refuses file protocol',
  exportImport.includes("location.protocol === 'file:'"),
  'snapshot transport must be disabled for file:// pages',
);
check(
  'restore validates envelope before replacing',
  /validateWorkspaceBackupEnvelope\(data\.backup\)/.test(exportImport),
  'restore must validate the snapshot envelope before replacing the workspace',
);
check(
  'restore asks for confirmation',
  exportImport.includes('Восстановить рабочее пространство из локальной копии?'),
  'restore must be confirmed explicitly',
);
check(
  'restore uses the atomic replace path',
  exportImport.includes('await replaceWorkspaceAtomically(backup)'),
  'restore must go through the atomic workspace replace',
);

// Автоматический бэкап ограничен дебаунсом, минимальным интервалом и состоянием хранилища.
check('auto debounce', /SNAPSHOT_DEBOUNCE_MS\s*=\s*\d+/.test(exportImport), 'auto snapshot must be debounced');
check(
  'auto min interval',
  /SNAPSHOT_MIN_INTERVAL_MS\s*=\s*\d+/.test(exportImport),
  'auto snapshot must keep a minimal interval',
);
check(
  'auto respects memory-only storage',
  exportImport.includes('state.storage.enabled === false'),
  'auto snapshot must not run while storage is memory-only',
);
check(
  'auto stops after transport failure',
  exportImport.includes('snapshotRuntime.available === false'),
  'auto snapshot must stop retrying after a transport failure',
);
check(
  'auto can be switched off',
  exportImport.includes('setAutoWorkspaceSnapshotEnabled'),
  'user must be able to disable automatic snapshots',
);

// Persist-путь планирует копию, но не ломается без контроллера.
check(
  'persist schedules snapshot',
  db.includes('requestAutoWorkspaceSnapshot()') && db.includes("typeof scheduleAutoWorkspaceSnapshot!=='function'"),
  'successful persist must schedule a snapshot defensively',
);
check(
  'persist snapshot hook is guarded',
  /catch\(error\)\{console\.warn\('Auto workspace snapshot scheduling failed'/.test(db),
  'snapshot scheduling must never break persistence',
);

// UI подключён и не расширяет публичный API приложения тестовыми хелперами.
for (const marker of [
  'renderLocalSnapshotPanel',
  'saveLocalWorkspaceSnapshot',
  'refreshLocalWorkspaceSnapshots',
  'restoreLocalWorkspaceSnapshot',
  'scheduleAutoWorkspaceSnapshot',
]) {
  check(`views wiring ${marker}`, views.includes(marker), `app_views must wire ${marker}`);
}
check(
  'settings open refreshes snapshots',
  views.includes('void refreshLocalWorkspaceSnapshots()'),
  'opening settings must refresh the snapshot list',
);
check(
  'snapshot controls are bound',
  views.includes("dom.saveLocalSnapshotBtn.addEventListener('click'")
    && views.includes("dom.restoreLocalSnapshotBtn.addEventListener('click'")
    && views.includes("dom.autoSnapshotToggle.addEventListener('change'"),
  'snapshot controls must be bound to handlers',
);
check(
  'snapshot dom ids are collected',
  /'localSnapshotBadge','localSnapshotStatus','autoSnapshotToggle','saveLocalSnapshotBtn','refreshLocalSnapshotsBtn','localSnapshotSelect','restoreLocalSnapshotBtn'/.test(views),
  'collectDom must map the snapshot controls',
);
check(
  'storage safety status explains memory-only and origin change',
  views.includes('storageSafetyStatus')
    && views.includes('только в памяти до перезагрузки')
    && views.includes('previousOrigin'),
  'storage status must explain memory-only mode and the previous origin',
);
check(
  'origin-change warning dismissal is local and wired',
  /'storageSafetyStatus','storageSafetyDismissBtn'/.test(views)
    && views.includes('originChangedWarningDismissed')
    && views.includes("dom.storageSafetyDismissBtn.addEventListener('click'")
    && views.includes("mobileSafety==='origin-changed'"),
  'origin-change warning must use a local dismissed flag and a dedicated click handler',
);

// Снимок никогда не отправляет ключи: клиент не собирает payload вручную.
check(
  'no raw api key in snapshot payload',
  !/backup[^\n]*apiKey\s*:/.test(exportImport),
  'snapshot payload must not assemble raw API keys',
);

console.log(JSON.stringify({ ok: true, checks }, null, 2));
