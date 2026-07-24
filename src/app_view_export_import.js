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
    normalizeWorkspaceBackup,
    replaceWorkspaceAtomically,
  } = deps;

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
    toast(includeImageData ? 'JSON экспорт готов (с изображениями)' : 'JSON экспорт готов', 'success');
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
      title: String(src.title || 'Импортированный чат').slice(0, 90),
      projectId: state.projects.some(project => project.id === src.projectId) ? src.projectId : 'inbox',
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
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const chat = normalizeImportedChat(raw);
      saveDraft(state.currentChatId);
      chat.draft = normalizeChatDraft(chat.draft || {}, chat);
      state.chats.unshift(chat);
      state.currentChatId = chat.id;
      state.favoriteOnly = false;
      if (chat.settings) applySettings(chat.settings, { keepApiKey: true });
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
    downloadText(`${safeFilename(chat.title)}.md`, chatToMarkdown(chat), 'text/markdown;charset=utf-8');
    toast('Markdown экспорт готов', 'success');
  }

  async function exportWorkspace() {
    if (typeof getWorkspace !== 'function' || typeof buildWorkspaceBackup !== 'function') {
      throw new Error('Полный экспорт рабочего пространства недоступен.');
    }
    const backup = buildWorkspaceBackup(getWorkspace());
    const date = String(nowIso()).slice(0, 10);
    downloadText(`web-chat-ai-workspace-${date}.json`, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
    toast('Резервная копия рабочего пространства готова', 'success');
    return backup;
  }

  async function importWorkspace(file) {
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
  };
}

window.LocalChatAI = window.LocalChatAI || {};
window.LocalChatAI.viewExportImport = { createExportImportController };
