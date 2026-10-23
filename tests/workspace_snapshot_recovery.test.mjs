import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(resolve(root, 'src', 'app_view_export_import.js'), 'utf8');
const bootstrap = await readFile(resolve(root, 'src', 'app.js'), 'utf8');
const views = await readFile(resolve(root, 'src', 'app_views.js'), 'utf8');
assert.match(bootstrap, /idbAllAgents\(\)/, 'startup must include locally stored agents when deciding whether IndexedDB is empty');
assert.match(bootstrap, /state\.storage\.workspaceWasEmpty=!chats\.length&&!meta&&!files\.length&&!agents\.length/, 'empty detection must use persisted records before defaults are created');
assert.match(bootstrap, /const recoveryCheck=state\.storage\.enabled&&state\.storage\.workspaceWasEmpty\?Promise\.resolve\(true\):originStatusPromise\.then\(originStatus=>state\.storage\.enabled&&Boolean\(originStatus\.changed\|\|originStatus\.status==='unavailable'\)\)/, 'empty workspaces and untrusted origins must trigger snapshot inspection');
assert.match(bootstrap, /void recoveryCheck\.then\(shouldCheck=>exportImportController\.prepareWorkspaceRecovery\(\{shouldCheck\}\)\)/, 'startup must pass the recovery decision to the snapshot gate');

assert.match(views, /if\(runtime\.recoveryBlocked\)text=runtime\.recoveryResolving\?/, 'snapshot panel must explain when automatic copies are blocked');
assert.match(source, /recoveryResolving: snapshotRuntime\.recoveryResolving/, 'snapshot runtime must expose the active recovery prompt state');

function makeBackup() {
  return {
    schemaVersion: 4,
    dbSchemaVersion: 5,
    version: '0.23.2',
    exportedAt: '2026-10-23T10:00:00.000Z',
    chats: [{ id: 'saved-chat', messages: [] }],
    projects: [],
    profiles: [{ id: 'saved-profile' }],
    promptProfiles: [],
    agents: [{ id: 'saved-agent' }],
    personas: [],
    files: [],
    settings: {},
    projectMemories: {},
    compactionSettings: {},
  };
}

function makeHarness({ listFails = false, confirm = true, restoreFails = false, snapshots = true } = {}) {
  let calls = [];
  let restoreConfirmations = 0;
  let replacements = [];
  let notices = [];
  let scheduledTimers = 0;
  let listFailsNext = listFails;
  const backup = makeBackup();
  const timers = new Map();
  let timerId = 0;
  const context = vm.createContext({
    window: { LocalChatAI: {} },
    location: { protocol: 'http:' },
    console,
    Date,
    fetch: async (path, init = {}) => {
      calls.push({ path, method: init.method || 'GET' });
      if (listFailsNext && path === '/api/workspace-backup') {
        listFailsNext = false;
        throw new Error('temporary backup API failure');
      }
      const data = path === '/api/workspace-backup/read'
        ? { ok: true, backup }
        : { ok: true, backups: snapshots ? [{ name: 'workspace-latest.json', savedAt: backup.exportedAt, bytes: 100 }] : [], retention: 10 };
      return { ok: true, status: 200, text: async () => JSON.stringify(data) };
    },
    setTimeout: (callback, delay) => {
      const id = ++timerId;
      timers.set(id, { callback, delay });
      scheduledTimers += 1;
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  new vm.Script(source, { filename: 'src/app_view_export_import.js' }).runInContext(context);
  const controller = context.window.LocalChatAI.viewExportImport.createExportImportController({
    state: { storage: { loading: false, enabled: true } },
    getWorkspace: () => ({ chats: [], agents: [] }),
    buildWorkspaceBackup: () => makeBackup(),
    normalizeWorkspaceBackup: (value) => value,
    replaceWorkspaceAtomically: async (value) => {
      if (restoreFails) throw new Error('restore transaction failed');
      replacements.push(value);
    },
    confirmDialog: async () => {
      restoreConfirmations += 1;
      return confirm;
    },
    toast: (message, type) => notices.push({ message, type }),
  });
  return {
    controller,
    calls: () => calls,
    replacements: () => replacements,
    notices: () => notices,
    confirmations: () => restoreConfirmations,
    scheduledTimers: () => scheduledTimers,
    setNextListFailure: () => { listFailsNext = true; },
  };
}

{
  const app = makeHarness();
  app.controller.scheduleAutoWorkspaceSnapshot();
  assert.equal(app.scheduledTimers(), 0, 'automatic snapshots must start blocked until startup determines whether recovery is needed');
  await app.controller.prepareWorkspaceRecovery({ shouldCheck: false });
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, false);
  app.controller.scheduleAutoWorkspaceSnapshot();
  assert.equal(app.scheduledTimers(), 1, 'normal workspaces may schedule snapshots after the startup check');
}

{
  const app = makeHarness({ confirm: false });
  const pendingCheck = app.controller.prepareWorkspaceRecovery({ shouldCheck: true });
  app.controller.scheduleAutoWorkspaceSnapshot();
  await pendingCheck;
  assert.equal(app.confirmations(), 1, 'found snapshots must be offered to the user');
  assert.equal(app.replacements().length, 0, 'declining recovery must not replace local data');
  assert.equal(app.calls().some((call) => call.path === '/api/workspace-backup/read'), false, 'declining must not fetch or restore a backup');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, true, 'declining recovery must keep automatic writes blocked');
  assert.equal(app.scheduledTimers(), 0, 'declining recovery must not schedule a snapshot that could rotate old copies');
  await app.controller.listWorkspaceSnapshots();
  assert.equal(app.confirmations(), 1, 'declining recovery must not repeat the startup prompt when the snapshot list refreshes');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryPending, false, 'declining recovery resolves the prompt while keeping the write gate closed');
}

{
  const app = makeHarness();
  const pendingCheck = app.controller.prepareWorkspaceRecovery({ shouldCheck: true });
  app.controller.scheduleAutoWorkspaceSnapshot();
  await pendingCheck;
  assert.equal(app.replacements().length, 1, 'confirmed recovery must use the existing atomic replacement callback');
  assert.equal(app.replacements()[0].agents[0].id, 'saved-agent');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, false);
  assert.equal(app.scheduledTimers(), 0, 'restoring an older snapshot must not immediately create a newer snapshot of replaced state');
}

{
  const app = makeHarness({ snapshots: false });
  const pendingCheck = app.controller.prepareWorkspaceRecovery({ shouldCheck: true });
  app.controller.scheduleAutoWorkspaceSnapshot();
  await pendingCheck;
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, false, 'a successful empty snapshot check may unlock auto-save');
  assert.equal(app.scheduledTimers(), 1, 'changes made during the check are snapshotted after a verified empty list');
}

{
  const app = makeHarness({ listFails: true });
  await app.controller.prepareWorkspaceRecovery({ shouldCheck: true });
  app.controller.scheduleAutoWorkspaceSnapshot();
  assert.equal(app.scheduledTimers(), 0, 'an unverified snapshot list must block automatic writes');
  await app.controller.saveWorkspaceSnapshotToDisk({ silent: true });
  assert.equal(app.calls().some((call) => call.method === 'POST' && call.path === '/api/workspace-backup'), false, 'a manual request must not bypass an unresolved recovery check');
  assert.equal(app.notices().some((notice) => notice.type === 'warn' && /приостановлено/.test(notice.message)), true, 'a blocked manual save must explain why it did not save');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, true);
  await app.controller.listWorkspaceSnapshots();
  assert.equal(app.confirmations(), 1, 'a successful retry must offer the previously unverified backup');
  assert.equal(app.replacements().length, 1, 'retry must restore only after user confirmation');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, false);
}

{
  const app = makeHarness();
  await app.controller.prepareWorkspaceRecovery({ shouldCheck: false });
  assert.equal(app.confirmations(), 0, 'ordinary startup must not show a recovery confirmation when no recovery check is needed');
  await app.controller.restoreWorkspaceSnapshot('workspace-latest.json');
  assert.equal(app.confirmations(), 1, 'an explicit user restore keeps its existing single confirmation');
  assert.equal(app.replacements().length, 1);
}

{
  const app = makeHarness({ restoreFails: true });
  await app.controller.prepareWorkspaceRecovery({ shouldCheck: true });
  assert.equal(app.replacements().length, 0, 'failed replacement must not be reported as restored');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, true, 'failed recovery must keep snapshots protected');
}

{
  const app = makeHarness({ confirm: false, snapshots: true });
  await app.controller.prepareWorkspaceRecovery({ shouldCheck: true });
  await app.controller.saveWorkspaceSnapshotToDisk();
  assert.equal(app.calls().some((call) => call.method === 'POST' && call.path === '/api/workspace-backup'), false, 'manual save must require separate confirmation while recovery is unresolved');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, true, 'declining manual overwrite must preserve the gate');
  assert.equal(app.confirmations(), 2, 'manual save must ask separately after declining recovery');
}

{
  const app = makeHarness({ listFails: true, confirm: true });
  await app.controller.prepareWorkspaceRecovery({ shouldCheck: true });
  await app.controller.saveWorkspaceSnapshotToDisk();
  assert.equal(app.confirmations(), 1, 'manual save must request explicit authorization after a failed list check');
  assert.equal(app.calls().some((call) => call.method === 'POST' && call.path === '/api/workspace-backup'), true, 'confirmed manual save may proceed after warning about snapshot rotation');
  assert.equal(app.controller.workspaceSnapshotRuntime().recoveryBlocked, false, 'confirmed manual save resolves the gate before writing');
}

console.log(JSON.stringify({ ok: true, checks: ['startup snapshot gate', 'explicit restore decision', 'atomic restore completion', 'empty snapshot check unlocks', 'retry after API failure', 'blocked manual save feedback', 'normal restore confirmation', 'failed restore retains protection', 'decline does not authorize overwrite', 'confirmed manual save', 'blocked status is visible'] }));
