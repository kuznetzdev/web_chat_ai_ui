'use strict';
// context_window.js - единый резолвер окна контекста модели.
// Не зависит от DOM. Используется compactModelWindow() в app_views.js
// и бюджетом источников в app_compaction.js.
(function initContextWindow(global) {
  const ns = global.LocalChatAI = global.LocalChatAI || {};

  // Ручное значение 2048/4096/8192 должно приниматься как есть.
  const MIN_CONTEXT_WINDOW_TOKENS = 512;
  const MAX_CONTEXT_WINDOW_TOKENS = 2000000;
  const CHAT_FALLBACK_WINDOW_TOKENS = 32000;
  // В режиме документов неизвестная модель не должна получать 32000.
  const DOC_MODE_FALLBACK_WINDOW_TOKENS = 4096;
  const WIRE_RESERVE_TOKENS = 64;
  const DEFAULT_RESPONSE_RESERVE_TOKENS = 1400;
  // В режиме документов ответ не должен съедать всё окно: вход — главный payload.
  const DOC_MODE_RESPONSE_RATIO = 0.25;

  const MODEL_WINDOW_KEYS = Object.freeze([
    'contextWindow',
    'context_window',
    'context_length',
    'max_context_tokens',
    'maxContextTokens',
    'maxInputTokens',
    'inputTokenLimit',
  ]);

  function normalizeContextWindowTokens(value, options = {}) {
    const min = Number.isFinite(Number(options.min)) ? Number(options.min) : MIN_CONTEXT_WINDOW_TOKENS;
    const max = Number.isFinite(Number(options.max)) ? Number(options.max) : MAX_CONTEXT_WINDOW_TOKENS;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (n < min) return null;
    return Math.floor(Math.min(max, n));
  }

  function pickWindowFromRecord(record, options = {}) {
    if (!record || typeof record !== 'object') return null;
    for (const key of MODEL_WINDOW_KEYS) {
      const value = normalizeContextWindowTokens(record[key], options);
      if (value) return value;
    }
    return null;
  }

  function resolveModelContextWindow(settings = {}, options = {}) {
    const manual = normalizeContextWindowTokens(settings?.contextWindowTokens, options);
    if (manual) return manual;

    const modelId = String(settings?.modelId || '').trim();
    const modelDetails = options.modelDetails && typeof options.modelDetails === 'object' ? options.modelDetails : {};
    const models = Array.isArray(options.models) ? options.models : [];

    const candidates = [];
    if (modelId && modelDetails[modelId]) candidates.push(modelDetails[modelId]);
    const match = models.find((item) => item && typeof item === 'object'
      && (item.id === modelId || item.name === modelId || item.model === modelId));
    if (match) candidates.push(match);

    for (const candidate of candidates) {
      const value = pickWindowFromRecord(candidate, options);
      if (value) return value;
    }

    const explicitFallback = normalizeContextWindowTokens(options.fallbackTokens, options);
    if (explicitFallback) return explicitFallback;

    // Режим документов: консервативный дефолт вместо 32000.
    if (options.docReadingMode || settings?.docReadingMode || settings?.operationMode === 'doc_read') {
      return DOC_MODE_FALLBACK_WINDOW_TOKENS;
    }
    return CHAT_FALLBACK_WINDOW_TOKENS;
  }

  function resolveResponseReserve(settings = {}, options = {}) {
    const maxTokens = Number(settings?.maxTokens);
    if (Number.isInteger(maxTokens) && maxTokens > 0) return maxTokens;
    const fallback = Number(options.defaultResponseReserve);
    return Number.isFinite(fallback) && fallback >= 0 ? Math.floor(fallback) : DEFAULT_RESPONSE_RESERVE_TOKENS;
  }

  // Бюджет входа: окно минус ответ и служебный запас. Нижняя граница не
  // поднимает бюджет выше реального окна (это ломало 2048/4096).
  function resolveInputTokenBudget(settings = {}, options = {}) {
    const windowTokens = resolveModelContextWindow(settings, options);
    const docMode = Boolean(options.docReadingMode || settings?.docReadingMode || settings?.operationMode === 'doc_read');
    const requestedReserve = resolveResponseReserve(settings, options);
    const ratio = Number.isFinite(Number(options.responseReserveRatio))
      ? Math.max(0, Math.min(1, Number(options.responseReserveRatio)))
      : (docMode ? DOC_MODE_RESPONSE_RATIO : 1);
    // Ответ не может занимать всё окно: иначе вход остаётся без места.
    const responseReserve = Math.max(0, Math.min(
      requestedReserve,
      Math.floor(windowTokens * ratio),
      Math.floor(windowTokens * 0.75),
    ));
    const wireReserve = Number.isFinite(Number(options.wireReserve)) ? Math.max(0, Number(options.wireReserve)) : WIRE_RESERVE_TOKENS;
    const available = windowTokens - responseReserve - wireReserve;
    return {
      windowTokens,
      responseReserve,
      wireReserve,
      budgetTokens: Math.max(0, Math.floor(available)),
      clamped: available < 0,
      docMode,
    };
  }

  ns.contextWindow = Object.freeze({
    MIN_CONTEXT_WINDOW_TOKENS,
    MAX_CONTEXT_WINDOW_TOKENS,
    CHAT_FALLBACK_WINDOW_TOKENS,
    DOC_MODE_FALLBACK_WINDOW_TOKENS,
    WIRE_RESERVE_TOKENS,
    DEFAULT_RESPONSE_RESERVE_TOKENS,
    DOC_MODE_RESPONSE_RATIO,
    normalizeContextWindowTokens,
    pickWindowFromRecord,
    resolveModelContextWindow,
    resolveResponseReserve,
    resolveInputTokenBudget,
  });
})(typeof window !== 'undefined' ? window : globalThis);
