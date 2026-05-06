# Stage 5 Verification — Continue, Retry, Edit, A/B, Compare Models

## Статус: ✅ ЗАВЕРШЁН

Дата проверки: 2026-05-05

---

## Реализованные функции

### 0. Export/Import JSON — Миграция чатов

**Кнопки:** `#exportJsonBtn`, `#importJsonBtn` в sidebar-foot (строка 53)

**Функции:**
- `exportCurrentChat()` — экспорт текущего чата в JSON
- `importJsonChat()` — импорт чата из JSON файла
- `normalizeImportedChat(raw)` — нормализация импортированного JSON

**Возможности:**
- ✅ Экспорт чата с полным сохранением структуры (сообщения, файлы, настройки, compact)
- ✅ Импорт из JSON с авто-определением формата (chat, session.chat, data.chat, payload.chat)
- ✅ Нормализация сообщений: role, content, attachments, status
- ✅ Извлечение текста из вложений (PDF, DOCX, TXT, MD)
- ✅ Автосохранение импортированного чата в IndexedDB
- ✅ Toast уведомления об успехе/ошибке

**Реализация экспорта:**
```javascript
function exportCurrentChat() {
  const c = getCurrentChat();
  if (!c) return;
  downloadText(
    `${safeFilename(c.title)}.json`,
    JSON.stringify({
      exportedAt: nowIso(),
      app: 'web_chat_ai_ui',
      session: sanitizeSettingsForStorage(readSettingsSnapshot()),
      apiKey: { exported: false, configured: Boolean(readSettingsSnapshot().apiKey) },
      chat: clone(c)
    }, null, 2),
    'application/json;charset=utf-8'
  );
  toast('JSON экспорт готов', 'success');
}
```

**Реализация импорта:**
```javascript
async function importJsonChat() {
  try {
    if (state.request.busy) {
      toast('Сначала остановите генерацию.', 'warn');
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    const file = await new Promise(res => {
      input.onchange = () => res(input.files?.[0] || null);
      input.click();
    });
    if (!file) return;
    const text = await file.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error(`Не удалось разобрать JSON: ${e.message || e}`);
    }
    const chat = normalizeImportedChat(data);
    state.chats.unshift(chat);
    state.currentChatId = chat.id;
    renderAll();
    await persistChat(chat).catch(console.warn);
    await persistMeta().catch(console.warn);
    toast(`Импортировано: ${chat.title}`, 'success');
  } catch (e) {
    toast(e.message || String(e), 'error', 7000);
  }
}
```

**Нормализация импортированного JSON:**
```javascript
function normalizeImportedChat(raw) {
  const wrap = raw?.chat ? raw 
    : raw?.session?.chat ? raw.session 
    : raw?.data?.chat ? raw.data 
    : raw?.payload?.chat ? raw.payload 
    : raw;
  const chat = wrap?.chat || wrap;
  // ... извлечение title, projectId, messages, attachments, compact, settings
  // ... нормализация role (assistant/user/error), content, attachments
  return {
    id: uid('chat'),
    title,
    projectId,
    pinned: false,
    createdAt,
    updatedAt,
    messages: normMsgs,
    compact,
    settings
  };
}
```

**Формат JSON:**
```json
{
  "exportedAt": "2026-05-05T...",
  "app": "web_chat_ai_ui",
  "session": { ... настройки ... },
  "apiKey": { "exported": false, "configured": true },
  "chat": {
    "id": "chat_...",
    "title": "...",
    "projectId": "...",
    "messages": [...],
    "compact": { "summary": "...", "throughMessageId": "..." },
    "settings": { ... }
  }
}
```

---

### 1. Continue — Продолжить ответ с места остановки

**Кнопка:** `#continueBtn` в topbar (строка 96)

**Функция:** `continueFromAssistant(id)` (строка 125)

**Возможности:**
- ✅ Продолжение последнего ответа assistant
- ✅ Автоматическое добавление user-сообщения с инструкцией "Продолжи предыдущий ответ"
- ✅ Кнопка в topbar (активируется при наличии assistant-сообщений)
- ✅ Кнопка в actions каждого assistant-сообщения

**Реализация:**
```javascript
async function continueFromAssistant(id = null) {
  if (state.request.busy) return;
  const c = getCurrentChat();
  if (!c) return;
  let idx = id 
    ? c.messages.findIndex(m => m.id === id) 
    : c.messages.map(m => m.role).lastIndexOf('assistant');
  if (idx < 0) {
    toast('Нет ответа для продолжения.', 'warn');
    return;
  }
  const s = readSettingsSnapshot();
  const user = {
    id: uid('msg'),
    role: 'user',
    content: 'Продолжи предыдущий ответ с места остановки. Не повторяй уже сказанное.',
    attachments: [],
    createdAt: nowIso(),
    status: 'complete'
  };
  c.messages.push(user);
  c.updatedAt = nowIso();
  renderAll();
  await startAssistantRequest(c.id, s);
}
```

**UI:**
- Кнопка в topbar: `<button id="continueBtn">Продолжить</button>`
- Кнопка в message actions: `<button data-continue-message="${id}">Continue</button>`

---

### 2. Retry — Перегенерировать ответ assistant

**Функция:** `retryAssistant(id)` (строка 125)

**Возможности:**
- ✅ Удаление assistant-сообщения и всех последующих
- ✅ Повторный запрос с теми же настройками
- ✅ Кнопка в actions каждого assistant-сообщения

**Реализация:**
```javascript
async function retryAssistant(id) {
  if (state.request.busy) {
    toast('Дождитесь завершения текущего ответа.', 'warn');
    return;
  }
  const c = getCurrentChat();
  const idx = c?.messages.findIndex(m => m.id === id && m.role === 'assistant') ?? -1;
  if (idx < 0) return;
  const s = readSettingsSnapshot();
  c.messages = c.messages.slice(0, idx);
  c.updatedAt = nowIso();
  renderAll();
  await startAssistantRequest(c.id, s);
}
```

---

### 3. Edit User Message — Редактировать и отправить заново

**Функция:** `editUserMessage(id)` (строка 126)

**Возможности:**
- ✅ Перенос содержимого сообщения в composer
- ✅ Перенос прикрепленных файлов
- ✅ Удаление истории после редактируемого сообщения

**Реализация:**
```javascript
function editUserMessage(id) {
  if (state.request.busy) {
    toast('Сначала остановите генерацию.', 'warn');
    return;
  }
  const c = getCurrentChat();
  const idx = c?.messages.findIndex(m => m.id === id && m.role === 'user') ?? -1;
  if (idx < 0) return;
  const msg = c.messages[idx];
  dom.messageInput.value = msg.content || '';
  state.pendingFiles = cloneAttachments(msg.attachments || []);
  c.messages = c.messages.slice(0, idx);
  c.updatedAt = nowIso();
  renderAll();
  renderPendingFiles();
  autoResizeComposer();
  dom.messageInput.focus();
  updateSendAvailability();
  toast('Сообщение перенесено в поле ввода. История после него удалена.', 'info');
}
```

---

### 4. A/B Regeneration — Два варианта ответа

**Кнопка:** `#abBtn` в topbar (строка 96)

**Функция:** `generateAB()` (строка 125)

**Возможности:**
- ✅ Генерация двух вариантов ответа (A и B)
- ✅ Вариант B использует температуру +0.25
- ✅ Отображение с метками variant

**Реализация:**
```javascript
async function generateAB() {
  if (state.request.busy) return;
  const c = getCurrentChat();
  if (!c) return;
  const idx = c.messages.map(m => m.role).lastIndexOf('user');
  if (idx < 0) {
    toast('Нет пользовательского сообщения для A/B.', 'warn');
    return;
  }
  const s = readSettingsSnapshot();
  const baseline = clone(c);
  baseline.messages = baseline.messages.slice(0, idx + 1);
  setBusy(true);
  setAppStatus('sending', 'A/B regeneration…');
  try {
    for (const variant of ['A', 'B']) {
      const a = {
        id: uid('msg'),
        role: 'assistant',
        modelId: s.modelId,
        variant,
        content: '',
        createdAt: nowIso(),
        status: 'streaming'
      };
      c.messages.push(a);
      renderAll();
      const temp = variant === 'B' ? Math.min(2, s.temperature + 0.25) : s.temperature;
      a.content = await runNonStreamRequest(baseline, {...s, temperature: temp, stream: false});
      a.status = 'complete';
      updateStreamingMessage(c.id, a.id, a.content, {final: true});
    }
    toast('A/B варианты готовы', 'success');
  } finally {
    c.updatedAt = nowIso();
    renderAll();
    setBusy(false, {keepStatus: true});
  }
}
```

---

### 5. Compare Models — Параллельные ответы от разных моделей

**Элементы управления:**
- Toggle: `#compareToggle` (строка 71)
- Checklist: `#modelChecklist` (строка 72)
- Chips: `#compareModelChips` (строка 72)
- Textarea: `#compareModels` (строка 73)

**Функция:** `runCompareRequest(chatId, settings)` (строка 125)

**Возможности:**
- ✅ Отправка одного запроса в несколько моделей
- ✅ Non-streaming режим
- ✅ Отображение modelId в заголовке

**Реализация:**
```javascript
async function runCompareRequest(chatId, settings) {
  const chat = getChat(chatId);
  if (!chat || state.request.busy) return;
  const models = parseCompareModels(settings);
  const baseline = clone(chat);
  setBusy(true);
  setAppStatus('sending', `Сравнение моделей: ${models.length}`);
  try {
    for (const modelId of models) {
      const a = {
        id: uid('msg'),
        role: 'assistant',
        modelId,
        compare: true,
        content: '',
        createdAt: nowIso(),
        status: 'streaming'
      };
      chat.messages.push(a);
      renderAll();
      try {
        a.content = await runNonStreamRequest(baseline, {...settings, modelId, stream: false});
        a.status = 'complete';
      } catch (e) {
        const n = normalizeThrown(e, modelId);
        a.content = `Ошибка модели ${modelId}: ${n.message}`;
        a.status = 'incomplete';
      }
      updateStreamingMessage(chatId, a.id, a.content, {final: true});
    }
    setAppStatus('complete', 'Сравнение завершено');
  } finally {
    chat.updatedAt = nowIso();
    renderAll();
    setBusy(false, {keepStatus: true});
  }
}
```

**Парсинг моделей:**
```javascript
function parseCompareModels(s) {
  const raw = `${s.modelId || ''}\n${s.compareModels || ''}`;
  return [...new Set(raw.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean))];
}
```

---

### 6. Structured Output — JSON Schema валидация

**Элементы управления:**
- Toggle: `#structuredToggle` (строка 80)
- Editor: `#jsonSchemaEditor` (строка 81)

**Функция:** `buildJsonSchemaResponseFormat(s)` (строка 121)

**Валидация:**
- ✅ Проверка валидности JSON
- ✅ Проверка type: object
- ✅ Автоматическая генерация name из title

**Default Schema:**
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "summary": { "type": "string" },
    "items": { "type": "array", "items": { "type": "string" } }
  },
  "required": ["summary", "items"]
}
```

---

### 7. Prompt Templates — Шаблоны для различных задач

**Элементы управления:**
- Select: `#promptTemplateSelect` (строка 90)
- Кнопка System: `#applyTemplateBtn`
- Кнопка Insert: `#insertTemplateBtn`

**Встроенные шаблоны:**

| ID | Название | System Prompt |
|----|----------|---------------|
| `analyst` | Системный аналитик | Ты системный аналитик. Выделяй цели, требования, ограничения, риски, открытые вопросы и следующие шаги. |
| `code` | Код-ревью | Ты senior code reviewer. Сначала перечисляй дефекты и риски, затем исправления и тесты. |
| `tender` | Тендерный эксперт | Ты эксперт по тендерной документации. Отвечай только по источникам, указывай цитаты [F1], [F2]. |
| `requirements` | Инженер требований | Ты инженер требований. Разделяй функциональные, нефункциональные, интеграционные требования и критерии приемки. |
| `summary` | Сжатие документа | Ты редактор-аналитик. Делай краткое резюме, сохраняй факты, числа, решения и риски. |

---

## Definition of Done

- [x] Export JSON работает
- [x] Import JSON работает
- [x] Continue работает
- [x] Retry работает
- [x] Edit работает
- [x] A/B работает
- [x] Compare models работает
- [x] Structured Output валидирует
- [x] Prompt Templates применяются
- [x] `npm test` проходит
- [x] `npm run verify` проходит
- [x] Добавлен `docs/STAGE_5_VERIFICATION.md`

---

## Тестовые сценарии

### Сценарий 1: Continue
1. Получить ответ от assistant
2. Нажать кнопку "Продолжить" в topbar
3. **Ожидаемый результат:** Добавляется user-сообщение "Продолжи предыдущий ответ" и генерируется продолжение

### Сценарий 2: Retry
1. Получить ответ от assistant
2. Нажать "Retry" в actions assistant-сообщения
3. **Ожидаемый результат:** Сообщение удаляется, генерируется новый ответ

### Сценарий 3: Edit User Message
1. Отправить user-сообщение
2. Нажать "Edit" в actions
3. **Ожидаемый результат:** Содержимое переносится в composer, история удаляется

### Сценарий 4: A/B Regeneration
1. Отправить user-сообщение, получить ответ
2. Нажать кнопку "A/B" в topbar
3. **Ожидаемый результат:** Два варианта ответа с метками A и B

### Сценарий 5: Compare Models
1. Включить "Compare models", выбрать несколько моделей
2. Отправить сообщение
3. **Ожидаемый результат:** Ответы от всех моделей отображаются параллельно

### Сценарий 6: Structured Output
1. Включить "Structured Output"
2. Отправить сообщение
3. **Ожидаемый результат:** Модель возвращает JSON по schema

### Сценарий 7: Prompt Templates
1. Выбрать шаблон, нажать "System prompt"
2. **Ожидаемый результат:** System prompt заполняется шаблоном

### Сценарий 8: Export JSON
1. Нажать кнопку "JSON" в sidebar-foot
2. **Ожидаемый результат:** Файл `.json` скачивается, toast "JSON экспорт готов"

### Сценарий 9: Import JSON
1. Нажать кнопку "Импорт" в sidebar-foot
2. Выбрать JSON файл
3. **Ожидаемый результат:** Чат импортирован, отображается в списке, toast "Импортировано: ..."

---

## Лимиты и пороги

| Параметр | Значение |
|----------|----------|
| `MAX_PAYLOAD_CHARS` | 110 000 |
| `COMPACT_TRIGGER_CHARS` | 32 000 |
| `RECENT_MESSAGE_LIMIT` | 18 |
| `MAX_COMPACT_CHARS` | 8 500 |
| `MAX_FILE_CHARS` | 160 000 |
| `MAX_TOTAL_FILE_CHARS` | 520 000 |

---

## Коммит

```
Add Stage 5 features: Continue, Retry, Edit, A/B, Compare Models, Export/Import JSON

- Export/Import JSON: миграция чатов
- Continue: продолжить ответ assistant
- Retry: перегенерировать ответ
- Edit: редактировать user-сообщение
- A/B: два варианта ответа
- Compare models: параллельные ответы
- Structured Output: JSON schema
- Prompt templates: 5 шаблонов
- docs/STAGE_5_VERIFICATION.md
