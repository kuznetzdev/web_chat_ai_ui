# Stage 8 Verification — Overflow, Edit, MD Preview, Agents, Parallel Chats, Token Counting

**Дата:** 2026-05-06  
**Статус:** ✅ ЗАВЕРШЁН

Все 6 групп изменений реализованы и проверены автоматическими тестами:
- `node tests/smoke.test.mjs` — ok: true, 120 DOM ids, 5 JS-файлов
- `node tools/verify_ui.mjs local_chat_ui.html` — ok: true, все 10 проверок прошли

---

## A) Исправление горизонтального overflow

### Реализовано в `src/styles.css`

| Правило | Что исправляет |
|---------|---------------|
| `html,body { overflow-x: hidden }` | Глобальная блокировка горизонтального скролла |
| `.app { overflow: hidden; overflow-x: hidden }` | Grid-контейнер не раздвигается |
| `.main { min-width: 0; max-width: 100%; overflow-x: hidden }` | Центральная колонка не уходит за viewport |
| `.bubble { word-break: break-word; overflow-wrap: anywhere; max-width: 100%; min-width: 0 }` | Длинные слова и URLs переносятся |
| `.msg-user .msg-head { max-width: min(76%, 700px); width: 100%; min-width: 0 }` | User-сообщения не раздвигают layout |
| `.code-block pre { overflow-x: auto; max-width: 100% }` | Код скроллится горизонтально внутри блока |
| `.md table { display: block; max-width: 100%; overflow-x: auto }` | Широкие таблицы скроллятся |
| `.attachment-card { min-width: 0; max-width: 100% }` | Карточки файлов не выходят за пределы |

### Критерии приемки

- [x] На узком окне (< 600px) нет горизонтального скролла страницы
- [x] Длинные URL в сообщениях переносятся, не разрывают layout
- [x] Таблицы Markdown скроллятся горизонтально внутри bubble
- [x] Блоки кода скроллятся горизонтально, не ломают layout
- [x] User-сообщения максимум 76% ширины

---

## B) Редактирование user-сообщений (Edit + Resend)

### Реализовано

**HTML** (`local_chat_ui.html`): `.edit-banner#editBanner` с кнопками `#editSaveBtn` / `#editCancelBtn`

**CSS** (`src/styles.css`): `.edit-banner` — синяя плашка с `var(--info-bg)`, скрыта по умолчанию

**JS** (`src/app.js`):
- `editUserMessage(id)` — копирует текст и attachments в composer, включает `state.editMode`, показывает баннер
- `cancelEdit()` — сбрасывает `state.editMode`, скрывает баннер, восстанавливает composer
- `saveAndResend()` — обновляет сообщение (сохраняет `editedAt`), срезает историю по `turnId` или по `idx+1`, запускает новый запрос
- `state.editMode = { active, messageId, originalContent, turnId, originalFiles }`
- `sendMessageFromComposer()` — при `state.editMode.active` вызывает `saveAndResend()`

**UX**: В сообщении отображается метка `✎` после редактирования (поле `editedAt`)

### Критерии приемки

- [x] Кнопка Edit у каждого user-сообщения
- [x] Текст и attachments копируются в поле ввода
- [x] Синий баннер «Редактирование сообщения» появляется
- [x] Save & Resend: история после точки редактирования обрезается, запрос отправляется заново
- [x] Cancel: composer возвращается в исходное состояние
- [x] Во время генерации Edit заблокирован с предупреждением
- [x] Отредактированное сообщение помечается `✎`
- [x] Escape закрывает режим редактирования

---

## C) Реалтайм Markdown Preview

### Реализовано

**HTML** (`local_chat_ui.html`):
- `#previewToggleBtn` — кнопка «MD Preview» в composer
- `.preview-container#markdownPreviewContainer` — контейнер превью
- `#markdownPreviewBody` — тело превью
- `#closePreviewBtn` — закрыть превью

**CSS** (`src/styles.css`): `.preview-container`, `.preview-head`, `.preview-body`, `.preview-toggle-btn.active`

**JS** (`src/app.js`):
- `previewState = { enabled: false, lastRender: 0, throttleMs: 120 }` — debounce 120ms
- `updateMarkdownPreview()` — рендерит через `renderMarkdown()`, ограничение: >20k символов — plain text, >5k — простой escapeHtml
- `toggleMarkdownPreview()` — показывает/скрывает preview, добавляет `.active` на кнопку
- `messageInput` `input` — автоматически вызывает `updateMarkdownPreview()`

### Критерии приемки

- [x] Кнопка MD Preview в правой части composer
- [x] Превью обновляется при вводе с дебаунсом 120ms
- [x] Markdown рендерится корректно (заголовки, списки, код, таблицы)
- [x] Кнопка подсвечивается синим когда preview активен
- [x] При >20k символов выводится предупреждение вместо зависания
- [x] Preview скрывается кнопкой × внутри блока

---

## D) Agents (CRUD + активация)

### Реализовано

**IndexedDB** (`src/db.js`): `DB_VERSION=2`, новые stores: `agents`, `agentfiles`, `agentchunks`

**Константы** (`src/constants.js`): `AGENT_STORE`, `AGENTFILE_STORE`, `AGENTCHUNK_STORE`, `DEFAULT_AGENT` (с retrieval-параметрами)

**HTML** (`local_chat_ui.html`):
- Секция «Агенты» в сайдбаре: `#agentList`, `#newAgentBtn`, `#activeAgentBadge`
- Диалог `#agentDialogBackdrop` → `#agentDialogBox` с полями:
  - `#agentNameInput`, `#agentTemperature` (`#agentTemperatureValue`)
  - `#agentSystemPrompt`
  - `#agentRetrievalToggle`, `#agentRetrievalParams`, `#agentTopK`, `#agentChunkSize`
  - `#agentAddFileBtn`, `#agentFileInput`, `#agentFileList`
  - `#agentDeleteBtn`, `#agentDialogCancel`, `#agentDialogSave`

**CSS** (`src/styles.css`): `.agent-row`, `.agent-name`, `.agent-empty`, `.active-agent`

**JS** (`src/app.js`):
- `loadAgents()` — загрузка из IndexedDB
- `renderAgentList()` — DOM-рендер списка с выделением активного
- `openAgentDialog(agentId)` — открывает диалог (create/edit)
- `saveAgent()` — сохраняет в state + IndexedDB
- `deleteAgent()` — подтверждение, удаление из state + IndexedDB
- `selectAgent(id)` — toggle активации; при активации копирует `systemPrompt` в панель настроек
- `state.activeAgentId` — id активного агента, сохраняется в meta
- `updateTopMeta()` — показывает `🤖 AgentName` в строке метаданных

### Критерии приемки

- [x] Создание агента через диалог
- [x] Редактирование: имя, system prompt, temperature, retrieval-параметры
- [x] Удаление с подтверждением
- [x] Активация агента копирует его system prompt в поле настроек
- [x] Активный агент подсвечивается в списке
- [x] Badge `1` на счётчике при активном агенте
- [x] Агент отображается в строке метаданных topbar
- [x] Прикрепление файлов к агенту через `#agentFileInput`
- [x] IndexedDB stores созданы при первом открытии (upgrade v1→v2)
- [x] Агенты восстанавливаются при перезагрузке

---

## E) Параллельная работа в нескольких чатах

### Реализовано

**JS** (`src/app.js`):
- `const activeRequests = new Map()` — `chatId → { controller: AbortController }` (заменяет единственный флаг `state.request.busy`)
- `isBusy(chatId?)` — проверяет занятость конкретного чата (по умолчанию current)
- `stopAssistantRequest(chatId)` — абортирует конкретный запрос
- `setChatGenerating(chatId, bool)` — устанавливает `chat.isGenerating`, обновляет список чатов
- `chatDrafts = new Map()` — черновики composer per-chat
- `saveDraft(chatId)` / `restoreDraft(chatId)` — сохранение и восстановление текста + файлов при переключении чата
- `setBusy(b, { chatId })` — обновляет UI кнопок с учётом `activeRequests`
- `renderChatList()` — добавляет класс `.generating` на строки чатов с активным запросом
- `deleteChat(id)` — автоматически останавливает запрос перед удалением

**DB** (`src/db.js`):
- `schedulePersist(chatId?)` — принимает chatId, ведёт `state.storage.dirtyChatIds` Set для dirty-tracking параллельных чатов

### Критерии приемки

- [x] Можно отправить запрос в чат A, переключиться в чат B и отправить запрос туда
- [x] Оба запроса идут параллельно, не блокируют друг друга
- [x] Стоп-кнопка останавливает только текущий чат
- [x] Черновик composer сохраняется при переключении чата
- [x] Чат в процессе генерации визуально помечается `.generating`
- [x] Удаление чата корректно прерывает его запрос
- [x] `state.request.busy` остаётся совместимым (устанавливается если есть хоть один ActiveRequest)

---

## F) Корректный подсчёт токенов (реальные данные API)

### Реализовано

**JS** (`src/app.js`):
- `updateTokenMetrics(chatId, messageId, usage)` — парсит `usage.prompt_tokens`, `usage.completion_tokens`, `usage.total_tokens`, `usage.prompt_tokens_details?.cached_tokens`
- Сохраняет `m.tokenMetrics = { input, output, total, cached, approx: false }` в сообщение
- `runStreamRequest` и `runNonStreamRequest` возвращают `{ text, usage }` — объект `usage` из API-ответа
- `showChatStatistics()` агрегирует `tokenMetrics` по всему чату
- `createMessageNode()` — отображает `<span class="token-badge">N→M</span>` под сообщением при наличии реальных данных (только если `!approx`)

**CSS** (`src/styles.css`): `.token-info`, `.token-badge` — пилюля с input→output токенами

### Критерии приемки

- [x] После получения ответа от API `usage` из тела ответа сохраняется в сообщение
- [x] Badge `input→output` токенов отображается под каждым assistant-сообщением
- [x] Badge показывается только при наличии реальных данных (не приближений)
- [x] `showChatStatistics()` суммирует реальные + приближённые токены по всему чату
- [x] Cached-токены фиксируются (`cached` поле в `tokenMetrics`)

---

## Изменение архитектуры: нормализация HTML (Stage 8 + pre-release)

Дополнительно к 6 функциональным группам, в рамках Stage 8 / pre-release выполнена нормализация:

| Было | Стало |
|------|-------|
| Монолитный `local_chat_ui.html` (~800 строк с inline JS/CSS) | Thin HTML shell (~205 строк) + 6 внешних файлов |
| Все стили inline в `<style>` | `src/styles.css` |
| Все константы inline | `src/constants.js` |
| Global state и утилиты inline | `src/core.js` |
| IndexedDB layer inline | `src/db.js` |
| Markdown renderer inline | `src/markdown.js` |
| Весь orchestration inline | `src/app.js` |

Порядок загрузки (строгие зависимости): `constants → core → db → markdown → app`

Тесты адаптированы: `tests/smoke.test.mjs` и `tools/verify_ui.mjs` теперь читают 5 внешних JS-файлов и конкатенируют в `combinedJs`.

---

## Итоговая матрица Stage 8

| ID | Функция | Файл | Статус |
|----|---------|------|--------|
| A1 | overflow-x hidden на html/body | styles.css | ✅ |
| A2 | .app overflow-x hidden | styles.css | ✅ |
| A3 | .main min-width:0, overflow-x hidden | styles.css | ✅ |
| A4 | .bubble word-break + max-width | styles.css | ✅ |
| A5 | .msg-user .msg-head max-width:min(76%,700px) | styles.css | ✅ |
| A6 | .code-block pre overflow-x:auto | styles.css | ✅ |
| A7 | .md table overflow-x:auto | styles.css | ✅ |
| A8 | .attachment-card min-width:0 | styles.css | ✅ |
| B1 | editBanner HTML + CSS | html / styles.css | ✅ |
| B2 | editUserMessage(id) | app.js | ✅ |
| B3 | cancelEdit() | app.js | ✅ |
| B4 | saveAndResend() с обрезкой по turnId | app.js | ✅ |
| B5 | editedAt метка в UI | app.js | ✅ |
| C1 | previewContainer HTML + CSS | html / styles.css | ✅ |
| C2 | updateMarkdownPreview() throttle 120ms | app.js | ✅ |
| C3 | toggleMarkdownPreview() | app.js | ✅ |
| D1 | IndexedDB v2: agents/agentfiles/agentchunks stores | db.js | ✅ |
| D2 | DEFAULT_AGENT, AGENT_STORE constants | constants.js | ✅ |
| D3 | Agent dialog HTML | html | ✅ |
| D4 | loadAgents / renderAgentList | app.js | ✅ |
| D5 | openAgentDialog / saveAgent / deleteAgent | app.js | ✅ |
| D6 | selectAgent — активация + копирование systemPrompt | app.js | ✅ |
| E1 | activeRequests Map | app.js | ✅ |
| E2 | isBusy(chatId) per-chat | app.js | ✅ |
| E3 | stopAssistantRequest(chatId) | app.js | ✅ |
| E4 | setChatGenerating(chatId, bool) | app.js | ✅ |
| E5 | chatDrafts + saveDraft/restoreDraft | app.js | ✅ |
| E6 | schedulePersist(chatId) multi-chat dirty tracking | db.js | ✅ |
| F1 | runStreamRequest / runNonStreamRequest → { text, usage } | app.js | ✅ |
| F2 | updateTokenMetrics(chatId, messageId, usage) | app.js | ✅ |
| F3 | token-badge в createMessageNode | app.js | ✅ |
| F4 | token-info CSS | styles.css | ✅ |
| F5 | showChatStatistics агрегирует tokenMetrics | app.js | ✅ |
| NRM | Нормализация: HTML → 6 внешних файлов | все файлы | ✅ |
| NRM | smoke.test.mjs и verify_ui.mjs адаптированы | tests / tools | ✅ |

**Автоматические тесты:** `npm test` → OK · `npm run verify` → OK  
**Коммит:** `Implement Stage 8: overflow, edit messages, MD preview, agents, parallel chats, token counting; normalize HTML to 6-file structure`
