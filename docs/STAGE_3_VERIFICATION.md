# Stage 3 Verification — Files, Source IDs, Files-Only Mode, Citations

**Статус:** ✅ Завершён  
**Дата проверки:** 2026-05-05  
**Коммит:** `Improve file workflow and citations`

---

## Цель Stage 3

Сделать работу с файлами прозрачной и пригодной для анализа документов.

---

## Реализованные функции

### 1. Добавление файлов через input (fileInput) ✅

- Элемент `<input id="fileInput" type="file" multiple>` скрыт в DOM
- Кнопка `attachBtn` открывает диалог выбора файлов
- Обработчик: `dom.fileInput.addEventListener('change', ...)`
- Файлы добавляются через `addFiles(e.target.files)`

### 2. Добавление файлов через drag-and-drop (drop zone) ✅

- Drop zone: область composer (`dom.composer`)
- События: `dragover`, `dragenter`, `dragleave`, `drop`
- Визуальная обратная связь: класс `drop-active`
- Обработчик drop: `addFiles(e.dataTransfer.files)`

### 3. Pending attachments — файлы до отправки ✅

- Массив `state.pendingFiles` хранит файлы до отправки
- Контейнер: `<div id="pendingFiles">`
- Рендер: `renderPendingFiles()`
- Отображаются как chip-элементы с названием и размером

### 4. Удаление файла до отправки (кнопка × у pending) ✅

- Кнопка удаления в каждом pending-chip
- Атрибут: `data-remove-file="${file.id}"`
- Обработчик: `removePendingFile(id)` в `dom.pendingFiles.addEventListener`

### 5. Удаление файла из уже отправленного user-message ✅

- Кнопка × в attachment-card для каждого файла
- Атрибут: `data-remove-message-file="${messageId}:${fileId}"`
- Функция: `removeFileFromMessage(raw)`
- Обработчик в `dom.messageList.addEventListener('click', ...)`

### 6. Извлечение текста из текстовых файлов (readAsText) ✅

- Функция: `isTextLikeFile(file)` определяет текстовые форматы
- Поддерживаемые расширения включают: txt, md, markdown, mdx, json, jsonl, ipynb, csv, tsv, log, html, css, js, mjs, cjs, jsx, ts, mts, cts, tsx, vue, svelte, astro, py, sql, xml, yaml, yml, toml, ini, cfg, conf, env, sh, bash, bat, ps1, java, cs, cpp, c, go, rs, rb, php, swift, kt, kts, scala, groovy, gradle, mk, cmake, r, lua, dart, graphql, gql, proto, prisma, tf, tfvars, hcl, dockerfile, Dockerfile.*, Makefile, CMakeLists.txt. Фактический список хранится в `SUPPORTED_TEXT_EXTENSIONS`, `SUPPORTED_CODE_EXTENSIONS` и `SUPPORTED_CODE_FILENAMES`.
- Извлечение: `file.text()` через FileReader API

### 7. PDF extraction через pdf.js (CDN) ✅

- Функция: `tryPdfJs(file)`
- CDN: `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js`
- Worker: `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js`
- Извлечение текста постранично через `page.getTextContent()`
- Форматирование: `--- page N ---` маркеры

### 8. PDF best-effort fallback (простой парсинг) ✅

- Функция: `fallbackPdf(file)`
- Извлечение текстовых слоёв через regex: `/\((?:\\.|[^\\)]){2,}\)\s*Tj/g`
- Декодирование escape-последовательностей: `decodePdfLiteral()`
- Warning при использовании fallback

### 9. DOCX extraction через Mammoth (CDN) ✅

- Функция: `tryMammoth(file)`
- CDN: `https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js`
- Метод: `mammoth.extractRawText({arrayBuffer})`
- Возвращает raw text из DOCX

### 10. Warning при unsupported/binary файлах ✅

- Attachment model поле `warning: string | null`
- Предупреждения для:
  - Бинарных файлов
  - Файлов с неподдерживаемым форматом
  - Обрезанных файлов (truncated)
  - Недоступных CDN (pdf.js, mammoth)
- Отображение: `.attachment-warn` в UI

### 11. Stable source ids: F1, F2, F3... ✅

- Функция: `assignSourceIds(chat, files)`
- Анализ существующих sourceId в сообщениях чата
- Инкремент: `F${++n}` где n — максимальный использованный номер
- Сохраняется в `attachment.sourceId`

### 12. Режим "Только по файлам" (toggle filesOnly) ✅

- Toggle: `dom.filesOnlyToggle` (input type="checkbox")
- Настройка: `settings.filesOnly`
- System instruction при filesOnly:
  ```
  FILES-ONLY MODE: answer only using attached file sources present in the conversation.
  If the answer is not supported by file sources, say that it is not found in the files.
  Cite sources as [F1], [F2] after claims.
  ```
- Блокировка отправки без файлов: валидация `validateForSend()`
- Payload: последний пользовательский вопрос + file sources

### 13. Цитирование [F1], [F2] в ответах ✅

- Функция: `renderDetectedSourceChips(text)`
- Regex: `/\[F\d+\]/g` для поиска citations
- Отображение: `.source-chip` элементы
- Toggle: `dom.citeFilesToggle` включает/выключает требование цитирования

### 14. UI-подсветка citations в assistant-message ✅

- CSS класс: `.source-chip` (синий chip с `.info-bg`)
- Автоматическое обнаружение в контенте ассистента
- Отображение в `.source-list` под сообщением
- Связь с attachment cards через `[F1]` маркеры

---

## Attachment Model

```javascript
{
  id: string (file-<uuid>),
  sourceId: string (F1, F2...),
  name: string,
  type: string (mime),
  size: number,
  text: string | null,
  extractor: string | null,
  truncated: boolean,
  warning: string | null,
  createdAt: number
}
```

### Поля модели

| Поле | Тип | Описание |
|------|-----|----------|
| `id` | string | Уникальный идентификатор `file-<uuid>` |
| `sourceId` | string | Source ID для цитирования `F1`, `F2`, ... |
| `name` | string | Имя файла |
| `type` | string | MIME тип файла |
| `size` | number | Размер в байтах |
| `text` | string\|null | Извлечённый текст или null |
| `extractor` | string\|null | Метод извлечения: `text`, `pdf.js`, `pdf-best-effort`, `mammoth`, `metadata` |
| `truncated` | boolean | true если текст обрезан по лимиту |
| `warning` | string\|null | Предупреждение или null |
| `createdAt` | number | Timestamp создания |

---

## Лимиты

| Параметр | Значение |
|----------|----------|
| `MAX_FILE_CHARS` | 160 000 символов на файл |
| `MAX_TOTAL_FILE_CHARS` | 520 000 символов на все файлы |
| `MAX_PAYLOAD_CHARS` | 110 000 символов в payload |

---

## PDF Обработка

### Приоритет методов

1. **pdf.js (CDN)** — основной метод
   - Точное извлечение текста
   - Поддержка многостраничных PDF
   - Требует доступ к CDN

2. **Best-effort fallback** — резервный метод
   - Regex парсинг текстовых слоёв
   - Может не работать со сложными PDF
   - Добавляет warning

3. **Metadata only** — если текст не извлечён
   - Только metadata файла в payload
   - Warning о невозможности извлечения

### Предупреждения для PDF

- Не гарантируется точность для:
  - Сканированных документов (изображения)
  - Сложных таблиц
  - Защищённых PDF
  - PDF с нестандартными шрифтами

---

## DOCX Обработка

### Приоритет методов

1. **Mammoth (CDN)** — основной метод
   - Извлечение raw text
   - Сохранение структуры документа

2. **Warning** — если Mammoth недоступен
   - Требуется текстовый экспорт вручную
   - Старый .doc не поддерживается без backend

---

## Files-Only Mode

### Поведение

- Toggle в настройках чата
- Если нет файлов — отправка блокируется (disable send button)
- Tooltip с причиной блокировки

### Payload

- Последний пользовательский вопрос + file sources
- Старая переписка не используется как основание для фактов

### System Instruction

```
Отвечай только по источникам файлов. Если ответа нет в файлах, скажи, что информация не найдена в файлах. Указывай источники как [F1], [F2]. Не выдумывай источники.
```

---

## Citations

### Source ID Format

- Каждый файл получает source id: `F1`, `F2`, `F3`...
- Нумерация сквозная в рамках чата
- Сохраняется при дублировании чата

### UI Подсветка

- CSS класс: `.source-chip`
- Стиль: синий chip с `.info-bg`
- Автоматическое обнаружение в тексте ответа
- Контекстный инспектор показывает mapping F1 → filename

### Context Inspector

- Кнопка: `dom.contextInspectorBtn`
- Shortcut: `Ctrl/Cmd+K`
- Показывает:
  - `fileSources` — список файлов с sourceId
  - `payload` — sanitized payload для API
  - `estimated` — токены и байты

---

## Definition of Done Stage 3

- [x] Текстовые файлы читаются (readAsText)
- [x] PDF/DOCX дают extractor или warning
- [x] Файл удаляется из pending и из sent message
- [x] Files-only без файлов блокирует отправку
- [x] Citations отображаются в UI (подсветка)
- [x] npm test проходит
- [x] npm run verify проходит
- [x] Добавлен docs/STAGE_3_VERIFICATION.md

---

## Тесты

### Smoke Test (tests/smoke.test.mjs)

```json
{
  "ok": true,
  "htmlBytes": 121607,
  "domIds": 84,
  "collectDomRefs": 80,
  "checks": [
    "required feature snippets",
    "no forbidden browser storage",
    "no duplicate DOM ids",
    "inline JavaScript syntax",
    "collectDom references",
    "central payload path"
  ]
}
```

### Verify UI (tools/verify_ui.mjs)

```json
{
  "ok": true,
  "file": "local_chat_ui.html",
  "htmlBytes": 121607,
  "domIds": 84,
  "collectDomRefs": 80,
  "checks": [
    "inline JavaScript syntax",
    "duplicate DOM ids",
    "collectDom references",
    "forbidden browser storage",
    "required DOM ids",
    "core functions",
    "message/chat action attributes",
    "request lifecycle fragments",
    "central payload path markers"
  ]
}
```

### Проверенные функции в тестах

- `parseFile` — извлечение текста из файлов
- `formatAttachmentsForModel` — форматирование для API
- `collectFileSources` — сбор всех источников
- `assignSourceIds` — назначение stable source ids
- `renderPendingFiles` — отображение pending файлов
- `removePendingFile` — удаление pending файла
- `removeFileFromMessage` — удаление из сообщения
- `renderDetectedSourceChips` — подсветка citations
- `showContextInspector` — контекстный инспектор

---

## Сценарии использования

### Сценарий 1: Анализ текстового файла

1. Пользователь перетаскивает `.txt` файл в composer
2. Файл появляется в pending с названием и размером
3. Пользователь добавляет вопрос и отправляет
4. Файл получает sourceId `F1`
5. Ответ модели содержит цитаты `[F1]`

### Сценарий 2: Анализ PDF документа

1. Пользователь выбирает PDF через кнопку attachments
2. pdf.js извлекает текст из каждой страницы
3. При неудаче — fallback на regex парсинг
4. Warning добавляется если точность не гарантируется

### Сценарий 3: Files-Only режим

1. Пользователь включает toggle "Только по файлам"
2. Добавляет один или несколько файлов
3. Send button активен только с файлами
4. Модель получает строгую инструкцию отвечать только по файлам

### Сценарий 4: Удаление файла

1. Пользователь нажимает × на pending chip
2. Файл удаляется до отправки
3. Или нажимает × на attachment в сообщении
4. Файл удаляется из истории сообщения

### Сценарий 5: Context Inspector

1. Пользователь нажимает Ctrl/Cmd+K
2. Открывается диалог с payload inspector
3. Показывает mapping F1 → filename
4. Показывает estimated токены и байты

---

## Известные ограничения

1. **PDF сканы** — изображения не извлекаются, только текстовые слои
2. **Защищённые PDF** — могут не извлекаться
3. **DOCX без Mammoth** — требует доступ к CDN или ручной экспорт
4. **Старый .doc** — не поддерживается без backend
5. **Бинарные файлы** — только metadata, без текста

---

## Архитектурные решения

### Почему inline script?

- Single file deployment
- Нет зависимостей npm для UI
- Быстрая загрузка без bundle

### Почему IndexedDB?

- Сохранение истории между сессиями
- Поддержка больших объёмов данных
- Работает offline

### Почему CDN для pdf.js и Mammoth?

- Нет npm зависимостей
- Lazy загрузка только при необходимости
- Надёжные CDN (cdnjs, jsdelivr)

### Почему stable source ids?

- Предсказуемое цитирование
- Сохранение при дублировании чата
- Прозрачная навигация по источникам

---

## Следующие этапы

- **Stage 4** — Context Inspector, token meter, compact memory
- **Stage 5** — Continue, Retry, Edit, A/B, Compare models
- **Stage 6** — Export, import, mobile, accessibility, UX polish
- **Final** — Release audit
