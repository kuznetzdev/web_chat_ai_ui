# Stage 10 Verification — Thinking Mode, Downloadable Files, Prompt Profiles, Project Management

**Дата:** 2026-05-07  
**Версия:** v0.11.0  
**Статус:** ✅ ЗАВЕРШЁН

Все изменения Stage 10 реализованы непосредственно в основных файлах проекта (`src/app.js`, `src/markdown.js`, `src/db.js`, `src/styles.css`, `local_chat_ui.html`). Отдельный runtime-слой не используется.

Тесты:
- `node tests/smoke.test.mjs` — ok: true, 128 DOM ids, Stage 10 маркеры включены
- `node tools/verify_ui.mjs local_chat_ui.html` — ok: true, Stage 10 DOM ids + функции проверены
- `node tests/stage10.test.mjs` — 8 поведенческих тестов, все PASS

---

## 1. Режим размышлений (Thinking Mode)

**Реализовано в:** `src/app.js`, `local_chat_ui.html`, `src/styles.css`, `src/constants.js`

**HTML** (`local_chat_ui.html`):
- `#thinkingToggle` — чекбокс «Режим размышлений»
- `#thinkingBudget` — поле ввода бюджета токенов (мин. 1024)
- `#thinkingBudgetField` — контейнер, скрывается когда режим выключен

**JS** (`src/app.js`):
- `readSettingsSnapshot()` — читает `thinkingMode` и `thinkingBudget`
- `applySettings()` — восстанавливает значения из сохранённых настроек, показывает/скрывает поле бюджета
- `buildPayload()` — добавляет `thinking:{type:'enabled',budget_tokens:N}` когда `settings.thinkingMode`
- `stripThinkTags(text)` — вырезает `<think>…</think>` блоки (DeepSeek-R1/QwQ), возвращает `{content, thinking}`
- `extractStreamDelta()` — читает `delta.reasoning_content` / `delta.thinking`
- `extractNonStreamContent()` — читает `message.reasoning_content` / `message.thinking`
- `runStreamRequest()` — аккумулирует `fullThinking` в отдельный буфер
- `startAssistantRequest()` — сохраняет `assistant.thinking`
- `updateStreamingMessage()` — создаёт и обновляет `<details class="thinking-block">` в реальном времени
- `createMessageNode()` — восстанавливает блок размышлений при рендере из IndexedDB

**CSS** (`.thinking-block`, `.thinking-head`, `.thinking-body`, `.thinking-streaming`):
- Сворачиваемый `<details>`; пульсирующая точка во время стриминга

**Fallback для неподдерживаемых моделей** (`httpKind`, `startAssistantRequest`):
- `httpKind()` распознаёт HTTP 400 с телом `thinking` / `extra inputs are not permitted` / `unknown field` как `thinking_unsupported`
- `startAssistantRequest()` при ошибке `thinking_unsupported` автоматически повторяет запрос без `thinking`
- Toast: «Модель не поддержала режим размышлений. Запрос повторён без него.»
- `state.thinkingUnsupportedModels` (Set) — кэш, исключает повторные ошибки в рамках сессии
- Модели из кэша получают `effectiveSettings` с `thinkingMode:false` без обращения к API

**Критерии приемки:**
- [x] Тоггл и поле бюджета в настройках
- [x] `thinking` поле в payload для поддерживаемых моделей
- [x] Автоматический стриминг мыслей в сворачиваемый блок
- [x] `<think>…</think>` теги вырезаются и помещаются в блок размышлений
- [x] Fallback без thinking при ошибке 400
- [x] Кэш `thinkingUnsupportedModels` для сессии

---

## 2. Скачиваемые файлы в ответах ИИ

**Реализовано в:** `src/markdown.js`, `src/styles.css`, `src/app.js`

**Формат:**
````
```file name="report.md" type="text/markdown"
# Заголовок
Текст файла
```
````

**markdown.js** — `renderMarkdown()`:
- Парсит `lang` блока: если начинается с `file name="…"`, создаёт карточку вместо `<code>`
- `_aiFileBlocks` (Map) — хранит `{name, type, content}` по числовому ID
- Карточка содержит: имя файла, MIME-тип, размер, preview первых 300 символов, кнопку «Скачать» (`data-download-file=N`)
- Содержимое escapeHtml'd — никогда не исполняется как HTML

**app.js** — обработчик `data-download-file`:
- Создаёт `Blob` с нужным `type`, `URL.createObjectURL`, программный `<a>.click()`
- `revokeObjectURL` через 60 сек после скачивания
- Обычные code blocks не затронуты

**CSS** — `.ai-file-card`, `.ai-file-head`, `.ai-file-info`, `.ai-file-name`, `.ai-file-meta`, `.ai-file-preview`

**Критерии приемки:**
- [x] `\`\`\`file name="…"\`\`\`` → карточка с кнопкой «Скачать»
- [x] Скачивание через Blob URL
- [x] Содержимое не выполняется как HTML
- [x] Обычные code blocks работают без изменений

---

## 3. Управление проектами (удаление)

**Реализовано в:** `src/app.js`, `local_chat_ui.html`, `src/styles.css`

**HTML** — кнопка `#deleteProjectBtn` рядом с фильтром проектов (grid-3 layout)

**JS** — `deleteProjectFromPrompt()`:
- Проверяет, что выбран конкретный проект (не «all»)
- Защищает встроенные проекты (`BUILTIN_PROJECTS`) — показывает warn toast
- Запрашивает подтверждение через `confirmDialog()`
- Переносит все чаты удаляемого проекта в `inbox`
- Удаляет проект из `state.projects`
- Сохраняет все перемещённые чаты, вызывает `persistMeta()`

**CSS** — `.grid-3` для трёх элементов в строке (select + create + delete)

**Критерии приемки:**
- [x] Кнопка удаления проекта в сайдбаре
- [x] Встроенные проекты (Общее, Код, Документы, Тендеры) защищены
- [x] Чаты переходят в «Общее» при удалении проекта
- [x] Подтверждение перед удалением

---

## 4. Профили system prompt

**Реализовано в:** `src/app.js`, `local_chat_ui.html`, `src/db.js`

**HTML** — под полем `#systemPrompt` добавлены:
- `#promptProfileSelect` — выпадающий список профилей
- `#savePromptProfileBtn` — сохранить текущий prompt
- `#deletePromptProfileBtn` — удалить выбранный профиль

**JS** (`src/app.js`):
- `renderPromptProfileSelect()` — заполняет `<select>` из `state.promptProfiles`
- `saveCurrentPromptProfile()` — запрашивает имя через `prompt()`, сохраняет или обновляет профиль
- `applyPromptProfile(id)` — копирует `text` профиля в `#systemPrompt`, вызывает `saveSettingsToCurrentChat()`
- `deleteCurrentPromptProfile()` — подтверждение, удаление из `state.promptProfiles`
- `renderAll()` вызывает `renderPromptProfileSelect()` при каждом ре-рендере

**db.js** — `persistMeta()` сохраняет `state.promptProfiles` в IndexedDB
**initStorage()** — восстанавливает `state.promptProfiles` из `meta.promptProfiles`

**Критерии приемки:**
- [x] Сохранение prompt под именем
- [x] Применение профиля копирует текст в поле
- [x] Удаление профиля с подтверждением
- [x] Профили восстанавливаются при перезагрузке (IndexedDB)

---

## 5. API key security fix

**Реализовано в:** `src/app.js`

`applyProfile()` очищает `dom.apiKey.value = ''` когда `profile.saveKey === false`. Ранее поле оставалось с предыдущим значением (утечка ключа при переключении профиля).

---

## Тестирование

```sh
node tests/smoke.test.mjs       # → ok: true, 128 DOM ids, Stage 10 маркеры
node tools/verify_ui.mjs local_chat_ui.html  # → ok: true, Stage 10 DOM + функции
node tests/stage10.test.mjs     # → 8/8 PASS
```

**tests/stage10.test.mjs** покрывает:
1. `stripThinkTags` — вырезает теги, preserves remaining text, multiple blocks
2. `httpKind` — классифицирует `thinking_unsupported` по различным вариантам ошибки 400
3. `normalizeThrown` — сохраняет существующий `.kind` без перезаписи
4. `extractNonStreamContent` — извлекает `reasoning_content` из non-stream ответа
5. `renderMarkdown` — file-блок → ai-file-card; обычные блоки не затронуты
6. `promptProfiles` — цикл save/apply/delete на чистых объектах
7. `deleteProject` — перенос чатов в inbox; встроенные проекты защищены
8. `applyProfile` — статическая проверка else-ветки очистки apiKey

---

## Файлы изменены в Stage 10

| Файл | Изменения |
|---|---|
| `src/app.js` | thinking mode UI/data/render, fallback, delete project, prompt profiles, download handler |
| `src/markdown.js` | file-блоки в renderMarkdown, `_aiFileBlocks` map |
| `src/db.js` | `promptProfiles` в persistMeta и initStorage |
| `src/styles.css` | `.thinking-block`, `.ai-file-card`, `.grid-3` |
| `local_chat_ui.html` | `#thinkingToggle`, `#thinkingBudget`, `#deleteProjectBtn`, `#promptProfileSelect`, кнопки |
| `src/constants.js` | `thinkingMode: false, thinkingBudget: 8000` в DEFAULT_SETTINGS |
| `tests/stage10.test.mjs` | 8 поведенческих тестов (новый файл) |
| `tests/smoke.test.mjs` | Stage 10 маркеры добавлены |
| `tools/verify_ui.mjs` | Stage 10 DOM ids, функции, атрибуты, lifecycle-фрагменты |

## Что осталось на Stage 11+

1. Agent Retrieval: интеграция в payload (сейчас UI есть, но в API не уходит)
2. E2E-тесты с mock fetch для полного lifecycle запроса
3. Streaming parser: тест на split chunks (SSE данные приходят частями)
4. Syntax highlighting в code blocks


## Цели Stage 10

1. Добавить управляемый режим краткого обоснования ответа.
2. Показывать обоснование отдельным компактным раскрываемым блоком в сообщении ассистента.
3. Добавить управление пользовательскими проектами.
4. Добавить сохраняемые профили system prompt.
5. Поддержать ответы ИИ в виде скачиваемых текстовых файлов.

## 1. Режим краткого обоснования

Реализовано:
- в настройках добавлена карточка «Размышления и файлы ответа»;
- добавлен переключатель режима;
- добавлен выбор глубины: brief, normal, deep;
- режим не добавляет нестандартные API-поля в payload;
- совместимость обеспечивается через обычное system-сообщение;
- если модель игнорирует инструкцию, запрос не ломается;
- если модель возвращает блок reasoning_summary, UI показывает его отдельно;
- блок свернут по умолчанию и раскрывается пользователем.

Критерии проверки:
- переключатель есть в настройках;
- при выключенном режиме дополнительная инструкция не добавляется;
- при включенном режиме добавляется только стандартное system-сообщение;
- технические теги не показываются в финальном ответе;
- блок обоснования отображается отдельно.

## 2. Скачиваемые файлы в ответах

Поддержан формат ответа модели:

    ```file name="report.md" type="text/markdown"
    # Заголовок
    Текст файла
    ```

UI превращает такой блок в карточку файла с именем, типом, размером, preview и кнопкой скачивания.

Критерии проверки:
- file-блок превращается в карточку;
- содержимое не исполняется как HTML;
- скачивание работает через Blob;
- обычные code blocks продолжают работать.

## 3. Управление проектами

Реализовано:
- Project Manager;
- создание пользовательского проекта;
- удаление пользовательского проекта;
- перенос чатов удаленного проекта в «Общее»;
- защита встроенного проекта inbox от удаления;
- встроенные проекты не удаляются, чтобы не появляться снова после reload.

## 4. Профили system prompt

Реализовано:
- сохранение текущего system prompt под именем;
- применение сохраненного профиля;
- удаление профиля;
- хранение в IndexedDB meta под ключом stage10.promptProfiles;
- fallback in-memory при недоступном IndexedDB.

## 5. Исправления качества

Реализовано:
- при переключении на профиль без сохраненного ключа поле API key очищается;
- README исправлен: DOCX извлекается через Mammoth;
- verify_ui синхронизирован со Stage 9 и больше не требует удаленный continueBtn.

## Осталось на следующий stage

1. Добавить e2e-тесты с mock fetch.
2. Проверить drag-and-drop через браузерный тест.
3. Проверить streaming parser на split chunks.
4. Добавить сборку single-file HTML, если это требование остается обязательным.
5. Решить судьбу Agent Retrieval: интегрировать в payload или убрать из активного UI до готовности.
