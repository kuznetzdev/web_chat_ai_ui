# Local Chat Adapter AI

Локальный веб-клиент для OpenAI-compatible API. Приложение работает как статический HTML, хранит историю в IndexedDB и помогает контролировать, какой контекст уходит в модель.

## Возможности

### Подключение и модели
- Профили подключений: разные `Base URL`, модель и опционально ключ в локальном IndexedDB.
- Загрузка списка моделей с `/models`; ручной ввод Model ID.
- Streaming (SSE) с автоматическим fallback на non-streaming при ошибке.
- JSON mode (`response_format: json_object`) и Structured Output (`response_format: json_schema`).
- Compare models — параллельные non-streaming ответы от нескольких моделей.

### Чаты и рабочее пространство
- Проекты для чатов; закрепление, дублирование, fork от конкретного сообщения.
- Поиск по названиям, истории сообщений и тексту прикреплённых файлов.
- Избранные сообщения с фильтром по избранным в сайдбаре.
- Видимый compact summary старой истории с автосжатием.

### Работа с ответами
- Continue — продолжить ответ с места остановки.
- Retry — перегенерировать ответ ассистента.
- **Edit user message** — отредактировать своё сообщение и отправить заново с обрезкой истории.
- A/B regeneration — два варианта ответа с разной температурой.

### Загрузка файлов
- **Drag-and-drop** — перетащить файлы прямо в окно браузера (overlay-подсказка при перетаскивании).

### Агенты (новое в Stage 8)
- Создание агентов с именем, system prompt и temperature.
- Retrieval-параметры: Top K, chunk size, threshold.
- Прикрепление файлов к агенту.
- Активация агента копирует его system prompt в настройки.
- Агенты хранятся в IndexedDB (store `agents`).

### AI Builder (новое в Stage 10)
- **Интерактивное создание агентов** — интерпретирует естественный язык в конфигурацию агента
- Диалоговое окно: имя агента → роль → стиль коммуникации
- Отправляет prompt с `AGENT_BUILDER_SYSTEM_PROMPT` к LLM
- Парсит JSON ответ и предпросмотр конфигурацию
- Сохраняет в IndexedDB при подтверждении
- Интеграция с профилями: LLMops (MWS GPT) — рекомендуемая модель для builder

### Файлы и контекст
- До 15 файлов на запрос: TXT, MD, JSON, CSV, PDF-текст (pdfjs), DOCX (Mammoth CDN).
- Citations [F1], [F2] — режим только по файлам.
- Панель контекста (`Ctrl/Cmd+K`): payload, файлы, summary и примерный размер перед отправкой.
- **Реальный подсчёт токенов** из ответа API (`usage.prompt_tokens / completion_tokens`) — badge под каждым сообщением.

### UX и инструменты
- **Реалтайм Markdown Preview** в composer с debounce 120ms.
- **Параллельная работа**: можно вести генерацию в нескольких чатах одновременно; черновик composer сохраняется per-chat.
- **Dropdown выбора модели** в topbar — синхронизируется с панелью настроек; обновляется при загрузке списка моделей.
- 12 шаблонов system prompt: аналитика, тендеры, требования, QA, DevOps, исследования, правовой обзор, протокол встречи, перевод и др.
- Командное меню `Ctrl/Cmd+Shift+K` с поиском.
- JSON / Markdown экспорт и импорт. API key не экспортируется.
- Статистика чата: сообщения, файлы, токены (реальные + аппроксимация).
- Светлая/тёмная тема. Мобильный responsive layout (< 860px, drawer sidebar).

## Структура файлов

```
local_chat_ui.html     — HTML-оболочка, DOM
src/styles.css         — все стили
src/constants.js       — константы, шаблоны, DEFAULT_SETTINGS, DEFAULT_AGENT
src/core.js            — state, dom-registry, утилиты
src/db.js              — IndexedDB v2 (stores: chats, meta, agents, agentfiles, agentchunks)
src/markdown.js        — renderMarkdown, renderInlineMarkdown
src/app.js             — весь orchestration, UI, HTTP, события
```

## Запуск

```powershell
start .\local_chat_ui.html
```

Через локальный статический сервер (с cache-busting headers):

```powershell
node server.js
```

Или npm script:

```powershell
npm run serve
```

## Проверка

```powershell
npm test
npm run verify
```

Smoke-тест проверяет синтаксис всех JS-файлов, DOM-ids, collectDom-ссылки и наличие ключевых фрагментов. Verify-скрипт дополнительно проверяет все функции, action-атрибуты и фрагменты lifecycle.

## Безопасность

API key не сохраняется в историю чатов и не экспортируется. В профиле подключения ключ сохраняется только если явно включить переключатель «Сохранять ключ в профиле»; данные остаются в IndexedDB текущего браузера.

## Changelog

### Stage 10 (2026-05-07) ✅ ЗАВЕРШЁН
- **Режим размышлений (Thinking mode)** — поддержка extended thinking для Claude (Anthropic), DeepSeek-R1, QwQ и совместимых моделей
  - Тоггл «Режим размышлений» в настройках с полем «Бюджет токенов» (мин. 1024)
  - Передаёт `thinking:{type:'enabled',budget_tokens:N}` в payload
  - Стриминг: считывает `delta.reasoning_content` / `delta.thinking` в отдельный буфер
  - Non-stream: извлекает `message.reasoning_content` / `message.thinking`
  - Автоматически вырезает `<think>…</think>` теги (DeepSeek-R1/QwQ) из основного текста
  - Сворачиваемый блок «Размышления» перед ответом; анимирует пульс во время генерации
  - Блок размышлений сохраняется и восстанавливается из IndexedDB

- **AI Builder — интерактивное создание агентов** (новое)
  - Кнопка «🤖 AI Builder» в боковой панели (Agents section)
  - Диалоговое окно для ввода: имя агента → роль → стиль
  - Отправляет prompt к LLM с `AGENT_BUILDER_SYSTEM_PROMPT`
  - Парсит JSON ответ, показывает preview конфигурации
  - Сохраняет агента в IndexedDB
  - Рекомендуемая модель: **LLMops (MWS GPT)** как основной профиль

- **File Search & Compare Panels** (новое)
  - File Search: быстрый поиск по содержимому файлов в рабочем пространстве
  - Compare Models: взгляду на параллельные ответы от разных LLM
  - Закреплённые кнопки в UI для доступа к этим режимам

- **Project Memory Recalculation**
  - Автоматический пересчёт контекста при изменении размера чатов
  - Оптимизация загрузки проектов с большим числом сообщений

- **Production-ready server.js**
  - Cache-Control headers (no-store, no-cache, must-revalidate, max-age=0)
  - Отключение кэширования для всех статических файлов
  - Graceful asset serving с правильными MIME-types

### Stage 9 (2026-05-07)
- **Drag-and-drop файлов** — перетаскивание файлов в любую область браузера с overlay-подсказкой; поддерживает все те же типы (TXT, MD, JSON, CSV, PDF, DOCX)
- **Dropdown модели в topbar** — `<select>` вместо `<input>` в заголовке; синхронизируется с настройками двусторонне (`syncTopModelSelect`, `populateTopModelSelect`)
- **Выравнивание метаданных сообщений** — «ВЫ <время>» прижато к правому верхнему краю пузырька пользователя (`justify-content:flex-end`); ассистент — без изменений (роль + модель слева, время справа)

### Stage 8 (2026-05-06)
- **Edit user message** — редактирование своего сообщения с обрезкой истории и повторной отправкой
- **Реалтайм MD Preview** — превью Markdown в composer, debounce 120ms, ограничение >20k символов
- **Агенты** — CRUD с system prompt, temperature, retrieval-параметрами и файлами; хранятся в IndexedDB
- **Параллельные чаты** — независимые AbortController per-chat; черновики composer per-chat
- **Реальный подсчёт токенов** — `usage` из API, badge `in→out` под сообщениями
- **Overflow fix** — устранён горизонтальный скролл на длинных строках, таблицах, коде
- **Нормализация** — монолитный HTML разбит на 6 файлов (`src/constants`, `core`, `db`, `markdown`, `app`, `styles`)
- IndexedDB v2: добавлены stores `agents`, `agentfiles`, `agentchunks`

### Stage 7 (ранее)
- Compact memory с автосжатием истории
- Профили подключений с сохранением ключа
- Статистика чата и Context Inspector

### Stage 6 (ранее)
- JSON / Markdown экспорт и импорт
- Избранные сообщения
- Командное меню (`Ctrl/Cmd+Shift+K`)
- Мобильный layout, accessibility (ARIA, focus trap)

### Stage 5 (ранее)
- Continue, Retry, A/B, Compare models
- Structured Output (JSON Schema editor)
- 12 шаблонов system prompt

## Архитектура развития

Сейчас проект оставлен статическим и простым для локального использования. План масштабирования описан в [docs/architecture.md](docs/architecture.md).

