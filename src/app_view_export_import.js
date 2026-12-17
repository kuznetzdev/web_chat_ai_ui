'use strict';

const WORKSPACE_BACKUP_COLLECTIONS = ['chats', 'projects', 'profiles', 'promptProfiles', 'agents', 'personas', 'files'];

function validateWorkspaceBackupEnvelope(raw) {
  const payload = raw?.payload || raw;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Файл не содержит резервную копию рабочего пространства.');
  if (!Number.isInteger(payload.schemaVersion) || payload.schemaVersion < 1) throw new Error('Не указана поддерживаемая версия резервной копии.');
  if (!Number.isInteger(payload.dbSchemaVersion) || payload.dbSchemaVersion < 1) throw new Error('Не указана версия хранилища резервной копии.');
  if (typeof payload.version !== 'string' || !payload.version.trim()) throw new Error('Не указана версия приложения резервной копии.');
  if (typeof payload.exportedAt !== 'string' || !payload.exportedAt.trim()) throw new Error('Не указано время создания резервной копии.');
  for (const key of WORKSPACE_BACKUP_COLLECTIONS) {
    if (!Array.isArray(payload[key])) throw new Error(`Некорректная коллекция резервной копии: ${key}.`);
  }
  if (!payload.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings)) throw new Error('Некорректные настройки резервной копии.');
  if (!payload.projectMemories || typeof payload.projectMemories !== 'object' || Array.isArray(payload.projectMemories)) throw new Error('Некорректная память проектов в резервной копии.');
  if (!payload.compactionSettings || typeof payload.compactionSettings !== 'object' || Array.isArray(payload.compactionSettings)) throw new Error('Некорректные настройки сжатия в резервной копии.');
  return payload;
}

function createExportImportController(deps) {
  const {
    getCurrentChat,
    downloadText,
    safeFilename,
    nowIso,
    appVersion,
    sanitizeSettingsForStorage,
    readSettingsSnapshot,
    clone,
    toast,
    uid,
    defaultSettings,
    state,
    normalizeChatDraft,
    rebuildChatSearchText,
    saveDraft,
    applySettings,
    restoreDraft,
    renderAll,
    persistChat,
    persistMeta,
    projectName,
    bytesToHuman,
    confirmDialog,
    getWorkspace,
    buildWorkspaceBackup,
    buildWorkspaceBackupWithDocuments,
    normalizeWorkspaceBackup,
    replaceWorkspaceAtomically,
    onSnapshotChange,
  } = deps;
  const lastChatExportAtMsByKey = new Map();
  const CHAT_EXPORT_COOLDOWN_MS = 1500;

  function claimChatExport(chat, format) {
    const key = `${String(chat?.id || '')}:${format}`;
    const nowMs = Date.now();
    const lastExportAtMs = lastChatExportAtMsByKey.get(key) || 0;
    if (nowMs - lastExportAtMs < CHAT_EXPORT_COOLDOWN_MS) return false;
    lastChatExportAtMsByKey.set(key, nowMs);
    return true;
  }

  function portableExportData(value, { includeImageData = false } = {}) {
    if (includeImageData) {
      if (typeof redactWorkspaceSecrets === 'function') return redactWorkspaceSecrets(value);
      if (window.LocalChatAI?.db?.redactWorkspaceSecrets) return window.LocalChatAI.db.redactWorkspaceSecrets(value);
      return value;
    }
    if (typeof redactWorkspacePortableData === 'function') return redactWorkspacePortableData(value);
    if (window.LocalChatAI?.db?.redactWorkspacePortableData) return window.LocalChatAI.db.redactWorkspacePortableData(value);
    return typeof redactWorkspaceSecrets === 'function' ? redactWorkspaceSecrets(value) : value;
  }

  function chatHasExportableImageData(chat) {
    const scan = (value) => {
      if (typeof value === 'string') return /^data:image\/[a-z0-9.+-]+;base64,/i.test(value);
      if (Array.isArray(value)) return value.some(scan);
      if (value && typeof value === 'object') return Object.values(value).some(scan);
      return false;
    };
    return scan(chat);
  }

  function normalizeImportedImage(image) {
    if (!image || typeof image !== 'object') return undefined;
    return {
      width: Number(image.width) || 0,
      height: Number(image.height) || 0,
      originalMime: String(image.originalMime || ''),
      sendMime: String(image.sendMime || ''),
      originalBytes: Number(image.originalBytes) || 0,
      sendBytes: Number(image.sendBytes) || 0,
      dataUrl: String(image.dataUrl || ''),
      previewUrl: String(image.previewUrl || image.dataUrl || ''),
      resized: Boolean(image.resized),
      strippedMetadata: Boolean(image.strippedMetadata),
      unsupportedReason: String(image.unsupportedReason || ''),
    };
  }

  async function exportCurrentChat(options = {}) {
    const chat = getCurrentChat();
    if (!chat) return null;
    if (!claimChatExport(chat, 'json')) return null;
    let includeImageData = options.includeImageData;
    if (includeImageData === undefined) {
      includeImageData = false;
      if (chatHasExportableImageData(chat) && typeof confirmDialog === 'function') {
        includeImageData = Boolean(await confirmDialog(
          'Экспорт изображений?',
          'В чате есть image dataUrl. «Включить изображения» сохранит полные картинки для переноса на другой ПК. Отмена оставит безопасный redacted-экспорт без base64.',
          'Включить изображения',
        ));
      }
    }
    const settings = readSettingsSnapshot();
    const cleanChat = portableExportData(clone(chat), { includeImageData: Boolean(includeImageData) });
    const payload = {
      exportedAt: nowIso(),
      app: 'web_chat_ai_ui',
      version: appVersion,
      session: sanitizeSettingsForStorage(settings),
      apiKey: { exported: false, configured: Boolean(settings.apiKey) },
      imageData: {
        policy: includeImageData ? 'full' : 'redacted',
        exported: Boolean(includeImageData),
      },
      chat: cleanChat,
    };
    downloadText(
      safeFilename(chat.title) + '.json',
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8',
    );
    toast(includeImageData ? 'Чат скачан в JSON с изображениями' : 'Чат скачан в JSON', 'success');
    return payload;
  }

  function findImportedChat(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return raw.chat || raw.session?.chat || raw.data?.chat || raw.payload?.chat || (Array.isArray(raw.messages) ? raw : null);
  }

  function normalizeImportedMessage(message) {
    const role = ['user', 'assistant', 'system', 'error'].includes(message?.role) ? message.role : 'user';
    return {
      id: uid('msg'),
      role,
      content: String(message?.content || ''),
      attachments: Array.isArray(message?.attachments) ? message.attachments.map(file => ({
        id: uid('file'),
        sourceId: String(file?.sourceId || ''),
        fileId: String(file?.fileId || ''),
        name: String(file?.name || 'file'),
        type: String(file?.type || 'application/octet-stream'),
        size: Number(file?.size) || 0,
        text: String(file?.text || file?.snapshot?.text || ''),
        truncated: Boolean(file?.truncated),
        warning: String(file?.warning || ''),
        extractor: String(file?.extractor || 'import'),
        mediaKind: ['text', 'image', 'binary'].includes(String(file?.mediaKind || file?.snapshot?.mediaKind || '').toLowerCase()) ? String(file?.mediaKind || file?.snapshot?.mediaKind).toLowerCase() : undefined,
        image: normalizeImportedImage(file?.image || file?.snapshot?.image),
        createdAt: file?.createdAt || nowIso(),
        fingerprint: String(file?.fingerprint || ''),
        snapshot: file?.snapshot && typeof file.snapshot === 'object' ? { ...file.snapshot } : undefined,
      })) : [],
      createdAt: message?.createdAt || nowIso(),
      status: message?.status || 'complete',
      modelId: message?.modelId || '',
      favorite: Boolean(message?.favorite),
      variant: message?.variant || '',
      compare: Boolean(message?.compare),
      documentResponse: message?.documentResponse === true,
      documentSteps: message?.documentResponse === true && Array.isArray(message.documentSteps)
        ? message.documentSteps.slice(0, 64)
          .filter(item => typeof item?.label === 'string' && typeof item.step === 'string'
            && Number.isSafeInteger(item.seconds) && item.seconds >= 0)
          .map(item => ({step:item.step.slice(0, 32), label:item.label.slice(0, 180), seconds:item.seconds}))
        : undefined,
      sourceManifest: Array.isArray(message?.sourceManifest) ? message.sourceManifest.slice(0,40).filter(source => source && typeof source === 'object' && /^[FPSAWD]\d+$/.test(source.sourceId)).map(source => {
        const metadata={};
        for(const [key,limit] of [['kind',32],['sourceId',32],['title',512],['url',2048],['path',1024],['publishedAt',64],['extractor',64],['warning',512]])if(typeof source[key]==='string'&&!(key==='url'&&/^\s*data:/i.test(source[key])))metadata[key]=source[key].slice(0,limit);
        for(const key of ['chars','tokens','score','startLine','endLine','chunkIndex'])if(typeof source[key]==='number'&&Number.isFinite(source[key]))metadata[key]=source[key];
        for(const key of ['includedInPayload','inclusionVerified','truncated'])if(typeof source[key]==='boolean')metadata[key]=source[key];
        return metadata;
      }) : [],
    };
  }

  function normalizeImportedChat(raw) {
    const src = findImportedChat(raw);
    if (!src || typeof src !== 'object') throw new Error('JSON не содержит объект chat.');
    if (!Array.isArray(src.messages)) throw new Error('Импортируемый chat должен содержать messages[].');
    const ts = nowIso();
    const compact = src.compact && typeof src.compact === 'object' ? {
      summary: String(src.compact.summary || ''),
      throughMessageId: src.compact.throughMessageId || null,
      updatedAt: src.compact.updatedAt || null,
      sourceCount: Number(src.compact.sourceCount) || 0,
      method: String(src.compact.method || ''),
      model: String(src.compact.model || ''),
      fallbackReason: String(src.compact.fallbackReason || ''),
      warning: String(src.compact.warning || ''),
      metrics: src.compact.metrics && typeof src.compact.metrics === 'object' ? {
        beforeTokens: Number(src.compact.metrics.beforeTokens) || 0,
        afterTokens: Number(src.compact.metrics.afterTokens) || 0,
        beforeBytes: Number(src.compact.metrics.beforeBytes) || 0,
        afterBytes: Number(src.compact.metrics.afterBytes) || 0,
        reductionPercent: Number(src.compact.metrics.reductionPercent) || 0,
        summaryTokens: Number(src.compact.metrics.summaryTokens) || 0,
      } : null,
    } : { summary: '', throughMessageId: null, updatedAt: null, sourceCount: 0 };
    const chat = {
      id: uid('chat'),
      connectionProfileId: null,
      connectionBindingStatus: 'choice-required',
      connectionBindingVersion: 1,
      connectionRevision: 0,
      title: String(src.title || 'Импортированный чат').slice(0, 90),
      projectId: state.projects.some(project => project.id === src.projectId) ? src.projectId : 'inbox',
      agentId: '',
      pinned: false,
      createdAt: src.createdAt || ts,
      updatedAt: ts,
      messages: src.messages.map(normalizeImportedMessage),
      compact,
      settings: sanitizeSettingsForStorage(src.settings || defaultSettings),
    };
    chat.draft = normalizeChatDraft(src.draft || {}, chat);
    const cleanChat = typeof redactWorkspaceSecrets === 'function' ? redactWorkspaceSecrets(chat) : chat;
    rebuildChatSearchText(cleanChat);
    return cleanChat;
  }

  async function importJsonChat(file) {
    if(state.storage?.loading){toast('Локальные данные ещё загружаются.','warn');return}
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const chat = normalizeImportedChat(raw);
      saveDraft(state.currentChatId);
      chat.draft = normalizeChatDraft(chat.draft || {}, chat);
      state.chats.unshift(chat);
      state.currentChatId = chat.id;
      if(typeof syncActiveAgentForCurrentChat==='function')syncActiveAgentForCurrentChat();
      state.favoriteOnly = false;
      if (chat.settings) applySettings(chat.settings, { keepApiKey: false });
      if(typeof syncCurrentChatConnection==='function')syncCurrentChatConnection();
      restoreDraft(chat.id);
      renderAll();
      await persistChat(chat).catch(console.warn);
      await persistMeta().catch(console.warn);
      toast('Импортировано: ' + chat.title, 'success');
    } catch (error) {
      toast('Импорт не выполнен: ' + (error.message || error), 'error', 7000);
    }
  }

  function chatToMarkdown(chat) {
    const cleanChat = portableExportData(chat);
    chat = cleanChat;
    const lines = [
      `# ${chat.title || 'Чат'}`,
      '',
      `- Проект: ${projectName(chat.projectId)}`,
      `- Экспорт: ${nowIso()}`,
      `- Сообщений: ${(chat.messages || []).length}`,
      '',
    ];
    if (chat.compact?.summary) lines.push('## Краткая сводка', '', chat.compact.summary, '');
    for (const message of chat.messages || []) {
      lines.push(
        `## ${message.role === 'user' ? 'Пользователь' : message.role === 'assistant' ? `Ассистент${message.modelId ? ' · ' + message.modelId : ''}` : 'Ошибка'}`,
        '',
        message.content || '',
      );
      if (message.attachments?.length) {
        lines.push('', '### Файлы');
        for (const file of message.attachments) {
          lines.push(`- [${file.sourceId}] ${file.name} (${bytesToHuman(file.size)})${file.truncated ? ', обрезан' : ''}`);
        }
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  function exportCurrentChatMarkdown() {
    const chat = getCurrentChat();
    if (!chat) return;
    if (!claimChatExport(chat, 'markdown')) return;
    downloadText(`${safeFilename(chat.title)}.md`, chatToMarkdown(chat), 'text/markdown;charset=utf-8');
    toast('Чат скачан в Markdown', 'success');
  }

  async function exportWorkspace() {
    if (typeof getWorkspace !== 'function' || typeof buildWorkspaceBackup !== 'function') {
      throw new Error('Полный экспорт рабочего пространства недоступен.');
    }
    // Явный экспорт включает локальные документы; автоснапшоты остаются без них.
    const backup = typeof buildWorkspaceBackupWithDocuments === 'function'
      ? await buildWorkspaceBackupWithDocuments(getWorkspace())
      : buildWorkspaceBackup(getWorkspace());
    const date = String(nowIso()).slice(0, 10);
    downloadText(`web-chat-ai-workspace-${date}.json`, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
    toast('Резервная копия рабочего пространства готова', 'success');
    return backup;
  }

  async function importWorkspace(file) {
    if(state.storage?.loading){toast('Локальные данные ещё загружаются.','warn');return}
    try {
    if (!file) return null;
    if (typeof normalizeWorkspaceBackup !== 'function' || typeof replaceWorkspaceAtomically !== 'function') {
      throw new Error('Восстановление рабочего пространства недоступно.');
    }
    const raw = JSON.parse(await file.text());
    const backup = normalizeWorkspaceBackup(validateWorkspaceBackupEnvelope(raw));
    if (typeof confirmDialog === 'function') {
      const confirmed = await confirmDialog(
        'Восстановить рабочее пространство?',
        'Текущие чаты, проекты, агенты и файлы в этом браузере будут заменены резервной копией.',
        'Восстановить',
      );
      if (!confirmed) return null;
    }
    await replaceWorkspaceAtomically(backup);
    toast('Рабочее пространство восстановлено', 'success');
    return backup;
    } catch (error) {
      toast(`Восстановление не выполнено: ${error?.message || error}`, 'error', 7000);
      throw error;
    }
  }

  const SNAPSHOT_ROUTE = '/api/workspace-backup';
  const SNAPSHOT_READ_ROUTE = '/api/workspace-backup/read';
  const SNAPSHOT_DEBOUNCE_MS = 5000;
  const SNAPSHOT_MIN_INTERVAL_MS = 120000;
  const snapshotRuntime = {
    timer: null,
    inFlight: false,
    lastSavedAtMs: 0,
    lastSavedName: '',
    lastError: '',
    available: null,
    autoEnabled: true,
    recoveryBlocked: true,
    recoveryPending: false,
    recoveryResolving: false,
    deferredAutoSnapshot: false,
    backups: [],
    retention: 0,
  };

  function finishWorkspaceRecoveryDecision({ scheduleDeferred = true } = {}) {
    const shouldSchedule = scheduleDeferred && snapshotRuntime.deferredAutoSnapshot;
    snapshotRuntime.deferredAutoSnapshot = false;
    snapshotRuntime.recoveryPending = false;
    snapshotRuntime.recoveryBlocked = false;
    notifySnapshotChange();
    if (shouldSchedule) scheduleAutoWorkspaceSnapshot();
  }

  function notifySnapshotChange() {
    if (typeof onSnapshotChange === 'function') {
      try {
        onSnapshotChange(snapshotRuntime);
      } catch (error) {
        console.warn('Snapshot UI update failed', error);
      }
    }
  }

  function snapshotTransportAvailable() {
    if (typeof fetch !== 'function') return false;
    return !(typeof location !== 'undefined' && location.protocol === 'file:');
  }

  async function snapshotRequest(path, { method = 'GET', body = null } = {}) {
    if (!snapshotTransportAvailable()) {
      throw new Error('Локальные копии недоступны: страница открыта не через локальный сервер.');
    }
    if (typeof ensureProjectRootsToken === 'function') {
      await ensureProjectRootsToken();
    }
    const headers = {
      'Content-Type': 'application/json',
      ...(typeof projectApiAuthHeaders === 'function' ? projectApiAuthHeaders() : {}),
    };
    const init = { method, headers };
    if (body !== null && body !== undefined) init.body = JSON.stringify(body);
    const response = await fetch(path, init);
    const raw = await response.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`Сервер копий вернул не JSON (HTTP ${response.status}).`);
    }
    if (!response.ok || data.ok !== true) {
      throw new Error(data?.error?.message || `Сервер копий ответил HTTP ${response.status}.`);
    }
    return data;
  }

  function buildSnapshotPayload() {
    if (typeof getWorkspace !== 'function' || typeof buildWorkspaceBackup !== 'function') {
      throw new Error('Сборка резервной копии недоступна.');
    }
    return buildWorkspaceBackup(getWorkspace());
  }

  async function saveWorkspaceSnapshotToDisk({ silent = false } = {}) {
    if (snapshotRuntime.recoveryBlocked) {
      if (silent || typeof confirmDialog !== 'function') {
        const message = 'Автокопирование приостановлено, пока не проверены существующие локальные копии.';
        if (!silent) toast(message, 'warn', 7000);
        return null;
      }
      const confirmed = await confirmDialog(
        'Сохранить текущее рабочее пространство?',
        'Сохранение может вытеснить старые локальные копии по правилу хранения. Если рабочее пространство пустое, это может затруднить восстановление данных.',
        'Сохранить',
      );
      if (!confirmed) return null;
      finishWorkspaceRecoveryDecision({ scheduleDeferred: false });
    }
    if (snapshotRuntime.inFlight) return null;
    snapshotRuntime.inFlight = true;
    try {
      const backup = buildSnapshotPayload();
      const data = await snapshotRequest(SNAPSHOT_ROUTE, { method: 'POST', body: { backup } });
      snapshotRuntime.lastSavedAtMs = Date.now();
      snapshotRuntime.lastSavedName = String(data.name || '');
      snapshotRuntime.retention = Number(data.retention) || snapshotRuntime.retention;
      snapshotRuntime.lastError = '';
      snapshotRuntime.available = true;
      if (!silent) toast('Локальная копия сохранена', 'success');
      notifySnapshotChange();
      return data;
    } catch (error) {
      snapshotRuntime.lastError = String(error?.message || error);
      snapshotRuntime.available = false;
      if (!silent) toast(`Копия не сохранена: ${snapshotRuntime.lastError}`, 'error', 7000);
      notifySnapshotChange();
      if (!silent) throw error;
      return null;
    } finally {
      snapshotRuntime.inFlight = false;
    }
  }

  async function listWorkspaceSnapshots({ silent = true } = {}) {
    try {
      const data = await snapshotRequest(SNAPSHOT_ROUTE);
      snapshotRuntime.backups = Array.isArray(data.backups) ? data.backups : [];
      snapshotRuntime.retention = Number(data.retention) || 0;
      snapshotRuntime.available = true;
      snapshotRuntime.lastError = '';
      await resolvePendingWorkspaceRecovery();
      notifySnapshotChange();
      return snapshotRuntime.backups;
    } catch (error) {
      snapshotRuntime.backups = [];
      snapshotRuntime.available = false;
      snapshotRuntime.lastError = String(error?.message || error);
      if (!silent) toast(`Список копий недоступен: ${snapshotRuntime.lastError}`, 'error', 7000);
      notifySnapshotChange();
      return [];
    }
  }

  async function resolvePendingWorkspaceRecovery() {
    if (!snapshotRuntime.recoveryPending || snapshotRuntime.recoveryResolving || snapshotRuntime.available !== true) return;
    if (!snapshotRuntime.backups.length) {
      finishWorkspaceRecoveryDecision();
      return;
    }
    if (typeof confirmDialog !== 'function') return;
    const latest = snapshotRuntime.backups[0];
    if (!latest?.name) return;
    snapshotRuntime.recoveryResolving = true;
    notifySnapshotChange();
    try {
      const confirmed = await confirmDialog(
        'Найдена локальная копия рабочего пространства',
        `Восстановить последнюю копию (${String(latest.savedAt || latest.name)})? Чаты, профили, настройки и агенты будут заменены данными из копии. Ключи API нужно будет ввести заново.`,
        'Восстановить',
      );
      if (confirmed) {
        await restoreWorkspaceSnapshot(latest.name, { confirmed: true });
      } else {
        snapshotRuntime.recoveryPending = false;
        return;
      }
    } catch (error) {
      snapshotRuntime.lastError = String(error?.message || error);
      notifySnapshotChange();
    } finally {
      snapshotRuntime.recoveryResolving = false;
      notifySnapshotChange();
    }
  }

  async function prepareWorkspaceRecovery({ shouldCheck = false } = {}) {
    snapshotRuntime.recoveryPending = Boolean(shouldCheck);
    snapshotRuntime.recoveryBlocked = Boolean(shouldCheck);
    if (!shouldCheck) {
      finishWorkspaceRecoveryDecision();
      return;
    }
    await listWorkspaceSnapshots();
    if (snapshotRuntime.available !== true) {
      toast('Не удалось проверить локальные копии. Автокопирование приостановлено, чтобы сохранить старые копии. Повторите проверку в настройках.', 'warn', 9000);
    }
  }

  async function restoreWorkspaceSnapshot(name, { confirmed = false } = {}) {
    const requested = String(name || '').trim();
    if (!requested) {
      toast('Выберите копию для восстановления.', 'warn');
      return null;
    }
    if (typeof normalizeWorkspaceBackup !== 'function' || typeof replaceWorkspaceAtomically !== 'function') {
      throw new Error('Восстановление рабочего пространства недоступно.');
    }
    try {
      const data = await snapshotRequest(SNAPSHOT_READ_ROUTE, { method: 'POST', body: { name: requested } });
      const backup = normalizeWorkspaceBackup(validateWorkspaceBackupEnvelope(data.backup));
      if (!confirmed && typeof confirmDialog === 'function') {
        const confirmed = await confirmDialog(
          'Восстановить рабочее пространство из локальной копии?',
          `Копия ${requested}. Текущие чаты, проекты, агенты и файлы в этом браузере будут заменены. Ключи API нужно будет ввести заново.`,
          'Восстановить',
        );
        if (!confirmed) return null;
      }
      await replaceWorkspaceAtomically(backup);
      if (snapshotRuntime.recoveryBlocked) finishWorkspaceRecoveryDecision({ scheduleDeferred: false });
      toast('Рабочее пространство восстановлено из локальной копии', 'success');
      return backup;
    } catch (error) {
      snapshotRuntime.lastError = String(error?.message || error);
      toast(`Восстановление не выполнено: ${snapshotRuntime.lastError}`, 'error', 7000);
      notifySnapshotChange();
      throw error;
    }
  }

  function setAutoWorkspaceSnapshotEnabled(enabled) {
    snapshotRuntime.autoEnabled = Boolean(enabled);
    if (!snapshotRuntime.autoEnabled && snapshotRuntime.timer) {
      clearTimeout(snapshotRuntime.timer);
      snapshotRuntime.timer = null;
    }
    notifySnapshotChange();
  }

  function scheduleAutoWorkspaceSnapshot() {
    if (!snapshotRuntime.autoEnabled) return;
    if (snapshotRuntime.recoveryBlocked) {
      snapshotRuntime.deferredAutoSnapshot = true;
      return;
    }
    if (!snapshotTransportAvailable()) return;
    if (snapshotRuntime.available === false && snapshotRuntime.lastError) return;
    if (state?.storage && state.storage.enabled === false) return;
    if (snapshotRuntime.timer) return;
    const sinceLast = Date.now() - snapshotRuntime.lastSavedAtMs;
    const wait = sinceLast >= SNAPSHOT_MIN_INTERVAL_MS
      ? SNAPSHOT_DEBOUNCE_MS
      : Math.max(SNAPSHOT_DEBOUNCE_MS, SNAPSHOT_MIN_INTERVAL_MS - sinceLast);
    snapshotRuntime.timer = setTimeout(() => {
      snapshotRuntime.timer = null;
      void saveWorkspaceSnapshotToDisk({ silent: true });
    }, wait);
  }

  function workspaceSnapshotRuntime() {
    return {
      available: snapshotRuntime.available,
      autoEnabled: snapshotRuntime.autoEnabled,
      inFlight: snapshotRuntime.inFlight,
      lastSavedAtMs: snapshotRuntime.lastSavedAtMs,
      lastSavedName: snapshotRuntime.lastSavedName,
      lastError: snapshotRuntime.lastError,
      recoveryBlocked: snapshotRuntime.recoveryBlocked,
      recoveryPending: snapshotRuntime.recoveryPending,
      recoveryResolving: snapshotRuntime.recoveryResolving,
      retention: snapshotRuntime.retention,
      backups: snapshotRuntime.backups.slice(),
    };
  }

  return {
    exportCurrentChat,
    chatHasExportableImageData,
    findImportedChat,
    normalizeImportedMessage,
    normalizeImportedChat,
    importJsonChat,
    chatToMarkdown,
    exportCurrentChatMarkdown,
    exportWorkspace,
    importWorkspace,
    saveWorkspaceSnapshotToDisk,
    listWorkspaceSnapshots,
    restoreWorkspaceSnapshot,
    prepareWorkspaceRecovery,
    scheduleAutoWorkspaceSnapshot,
    setAutoWorkspaceSnapshotEnabled,
    workspaceSnapshotRuntime,
  };
}

window.LocalChatAI = window.LocalChatAI || {};
window.LocalChatAI.viewExportImport = { createExportImportController };
