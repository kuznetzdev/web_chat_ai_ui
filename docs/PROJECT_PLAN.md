# Web Chat AI UI — Общий план проекта
> Актуальный релизный маркер: `0.22.2`. Текущая архитектура независимых запросов по чатам, per-chat agents/context, кодовой папки через `server.js`, нативного Windows-запуска и idle shutdown описана в [architecture.md](architecture.md). Полные `npm run test:nonbrowser` и `npm run verify` прошли; для `verify` минимально синхронизирован устаревший cache-bust контракт артефакта. `npm run test:browser:live` и `npm run package:windows` локально не запускались, Windows-пакеты не заявляются как проверенные. Исторические stage-разделы ниже сохранены как журнал развития и не переписываются под каждую техническую правку.

## Релиз 0.21.0 — Windows EXE и завершение по простою

- Полностью распакованный `Web Chat.exe` открывает чат; повторный запуск использует действующий PID/URL.
- Heartbeat вкладок и `pagehide` позволяют завершить сервер примерно через три минуты после закрытия всех вкладок; разработчику доступен `npm run stop:windows`.
- Скачанный архив Node.js проверяется по закреплённому SHA-256 до копирования, а временный ZIP валидируется до атомарной замены итогового ZIP в `dist`.
- Windows launcher/idle/package и аппаратный smoke — **PASS**. Живые Chromium/a11y-сценарии — **BLOCKED — HARDWARE** из-за GPU crash `0xC000001D`; полный browser PASS не заявляется.

## Релиз 0.14.0 — документационный контракт

Релиз `0.14.0` фиксирует следующие пользовательские и архитектурные контракты:

- параллельные независимые чаты: обычные chat/image/embeddings/compact операции scoped по `chatId`, а Stop действует только на текущий чат;
- файлы кодовой папки доступны через `server.js` только из корней, явно перечисленных в `WEB_CHAT_PROJECT_ROOTS` или сохранённых в `.local/web-chat-roots.json`;
- исторически в `0.14.0` Windows-запуск выполнялся через `Web Chat.vbs`; начиная с `0.21.0` его заменяет `Web Chat.exe`;
- allowlist корней защищает от выхода за пределы разрешённых директорий, но не заменяет пользовательскую дисциплину по секретам;
- источники разделены по пространствам `[F]` для пользовательских файлов, `[A]` для агента и `[P]` для файлов кодовой папки с диапазонами строк;
- крупные, бинарные, временные и запрещённые файлы могут пропускаться, обрезаться или не попадать в индекс;
- индекс кодовой папки нужен для автоматического поиска релевантных файлов и строк, а не для полного зеркала файловой системы.

## Бизнес-цели проекта

### Основная цель
Создать **локальный веб-клиент для OpenAI-compatible API**, который обеспечивает:
- Полную приватность данных (работает в браузере, без серверной части)
- Поддержку любых OpenAI-compatible endpoint (OpenAI, OpenRouter, локальные модели)
- Продвинутую работу с контекстом и файлами
- Профессиональный UX для ежедневного использования

### Целевая аудитория
- Разработчики (code review, анализ кода)
- Системные аналитики (требования, документация)
- Тендерные специалисты (анализ документов)
- Исследователи (сравнение моделей, эксперименты)

### Ключевые преимущества
1. **Приватность** — все данные в браузере, API key не экспортируется
2. **Универсальность** — работает с любым OpenAI-compatible API
3. **Контроль контекста** — видимость payload, сжатие истории
4. **Профессиональный UX** — темы, keyboard shortcuts, mobile-friendly

---

## Этапы разработки

### ✅ Stage 1 — Core Streaming Chat
**Статус:** ЗАВЕРШЁН

**Функции:**
- Базовая архитектура приложения
- Подключение к OpenAI API
- Streaming ответов (SSE)
- Fallback на non-streaming
- Остановка генерации
- Сохранение истории в IndexedDB

**Коммит:** `Add core streaming chat functionality`

---

### ✅ Stage 2 — Chat Workspace
**Статус:** ЗАВЕРШЁН

**Функции:**
- Управление чатами (создание, переключение, удаление)
- Переименование чатов
- Проекты/папки для чатов
- Поиск по чатам
- Экспорт чатов (JSON, Markdown)
- Темы (светлая/тёмная)

**Коммит:** `Add chat workspace management`

---

### ✅ Stage 3 — Files, Citations
**Статус:** ЗАВЕРШЁН

**Функции:**
- Загрузка файлов (текст, PDF, DOCX)
- Извлечение текста из файлов
- Source IDs ([F1], [F2], ...)
- Режим "только по файлам" (filesOnly)
- Цитирование источников (citeFiles)
- Ограничения на размер файлов

**Лимиты:**
- MAX_FILE_CHARS = 160 000
- MAX_TOTAL_FILE_CHARS = 520 000

**Коммит:** `Add file uploads and citations`

---

### ✅ Stage 4 — Context Inspector, Token Meter, Compact Memory
**Статус:** ЗАВЕРШЁН

**Функции:**
- Payload Indicator в topbar (realtime)
- Token Meter в настройках (визуальный бар)
- Context Inspector (Ctrl/Cmd+K)
- Compact Memory (автосжатие)
- Compact Banner с кнопкой "Показать summary"

**Лимиты:**
- COMPACT_TRIGGER_CHARS = 32 000
- MAX_COMPACT_CHARS = 8 500
- RECENT_MESSAGE_LIMIT = 18
- MAX_PAYLOAD_CHARS = 110 000

**Коммит:** `Add context inspector and token visibility`

---

## ✅ Stage 5 — Continue, Retry, Edit, A/B, Compare Models

**Статус:** ЗАВЕРШЁН

**Бизнес-цель:** Сделать работу с ответами гибкой и удобной, позволить сравнивать результаты разных моделей.

### Функциональные требования

#### 1. Continue (Продолжить ответ)
- **Описание:** Позволяет продолжить ответ с места остановки
- **Триггеры:**
  - Кнопка "Продолжить" в topbar
  - Кнопка "Continue" в действиях сообщения
  - Keyboard shortcut (опционально)
- **Логика:**
  - Добавляет user-сообщение "Продолжи предыдущий ответ с места остановки. Не повторяй уже сказанное."
  - Отправляет запрос с тем же контекстом
- **UI:**
  - Кнопка активна только если есть assistant-сообщение
  - Неактивна во время генерации

#### 2. Retry (Повторить)
- **Описание:** Перегенерировать ответ assistant
- **Триггеры:**
  - Кнопка "Retry" в действиях сообщения
- **Логика:**
  - Удаляет выбранное assistant-сообщение и все последующие
  - Отправляет запрос заново с теми же параметрами
- **UI:**
  - Кнопка только в assistant-сообщениях
  - Неактивна во время генерации

#### 3. Edit User Message (Редактировать сообщение)
- **Описание:** Редактировать user-сообщение и отправить заново
- **Триггеры:**
  - Кнопка "Edit" в действиях user-сообщения
- **Логика:**
  - Копирует текст сообщения в composer
  - Копирует attachments в pendingFiles
  - Удаляет сообщение и всю историю после него
  - Фокус на поле ввода
- **UI:**
  - Кнопка только в user-сообщениях
  - Toast-уведомление о переносе в поле ввода

#### 4. A/B Regeneration
- **Описание:** Создать два варианта ответа (A и B)
- **Триггеры:**
  - Кнопка "A/B" в topbar
- **Логика:**
  - Находит последнее user-сообщение
  - Клонирует чат до этого сообщения (baseline)
  - Отправляет два non-streaming запроса:
    - Вариант A: baseline + стандартная температура
    - Вариант B: baseline + температура +0.25 (макс. 2.0)
  - Добавляет оба ответа в чат с метками variant: "A" и "B"
- **UI:**
  - Кнопка активна только если есть user-сообщение
  - Индикатор статуса во время генерации

#### 5. Compare Models (Сравнение моделей)
- **Описание:** Параллельные ответы от нескольких моделей
- **Триггеры:**
  - Toggle "Compare models" в настройках
  - Выбор моделей в checklist или ручное введение
- **Логика:**
  - Минимум 2 модели для активации
  - Отправляет non-streaming запросы ко всем моделям
  - Каждый ответ помечается modelId и compare: true
  - Блокирует streaming на время сравнения
- **UI:**
  - Checklist доступных моделей
  - Чипсы выбранных моделей
  - Поле для ручного добавления моделей

#### 6. Structured Output (JSON Schema)
- **Описание:** response_format с json_schema для валидированного JSON
- **Триггеры:**
  - Toggle "Structured Output" в настройках
  - JSON Schema Editor
- **Логика:**
  - Валидация JSON Schema при отправке
  - Построение response_format: {type: 'json_schema', json_schema: {...}}
  - required поля: name, strict, schema
- **UI:**
  - Toggle "Structured Output"
  - Редактор JSON Schema (textarea, monospace)
  - Пресеты шаблонов

#### 7. Prompt Templates (Шаблоны)
- **Описание:** Быстрые режимы для типовых задач
- **Пресеты:**
  - **Системный аналитик:** цели, требования, риски, вопросы, следующие шаги
  - **Код-ревью:** баги, архитектура, тесты, исправления
  - **Тендерный эксперт:** требования, сроки, критерии, документы
  - **Инженер требований:** функциональные/нефункциональные/интеграционные требования
  - **Сжатие документа:** факты, числа, решения, риски
- **UI:**
  - Select с шаблонами
  - Кнопка "System prompt" (заменить system prompt)
  - Кнопка "Ввод" (добавить prompt в поле ввода)

### Технические детали реализации

```javascript
// Continue
async function continueFromAssistant(id = null) {
  const c = getCurrentChat();
  let idx = id 
    ? c.messages.findIndex(m => m.id === id) 
    : c.messages.map(m => m.role).lastIndexOf('assistant');
  if (idx < 0) return toast('Нет ответа для продолжения.', 'warn');
  
  const user = {
    id: uid('msg'),
    role: 'user',
    content: 'Продолжи предыдущий ответ с места остановки. Не повторяй уже сказанное.',
    attachments: [],
    createdAt: nowIso(),
    status: 'complete'
  };
  c.messages.push(user);
  await startAssistantRequest(c.id, settings);
}

// Retry
async function retryAssistant(id) {
  const c = getCurrentChat();
  const idx = c?.messages.findIndex(m => m.id === id && m.role === 'assistant') ?? -1;
  if (idx < 0) return;
  
  c.messages = c.messages.slice(0, idx);
  await startAssistantRequest(c.id, settings);
}

// Edit User Message
function editUserMessage(id) {
  const c = getCurrentChat();
  const idx = c?.messages.findIndex(m => m.id === id && m.role === 'user') ?? -1;
  if (idx < 0) return;
  
  const msg = c.messages[idx];
  dom.messageInput.value = msg.content || '';
  state.pendingFiles = cloneAttachments(msg.attachments || []);
  c.messages = c.messages.slice(0, idx);
  
  renderAll();
  renderPendingFiles();
  dom.messageInput.focus();
}

// A/B Regeneration
async function generateAB() {
  const c = getCurrentChat();
  const idx = c.messages.map(m => m.role).lastIndexOf('user');
  if (idx < 0) return toast('Нет пользовательского сообщения для A/B.', 'warn');
  
  const baseline = clone(c);
  baseline.messages = baseline.messages.slice(0, idx + 1);
  
  for (const variant of ['A', 'B']) {
    const assistant = {
      id: uid('msg'),
      role: 'assistant',
      modelId: settings.modelId,
      variant,
      content: '',
      createdAt: nowIso(),
      status: 'streaming'
    };
    c.messages.push(assistant);
    
    const temp = variant === 'B' ? Math.min(2, settings.temperature + 0.25) : settings.temperature;
    assistant.content = await runNonStreamRequest(baseline, {...settings, temperature: temp, stream: false});
    assistant.status = 'complete';
  }
}

// Compare Models
async function runCompareRequest(chatId, settings) {
  const models = parseCompareModels(settings);
  const baseline = clone(getChat(chatId));
  
  for (const modelId of models) {
    const assistant = {
      id: uid('msg'),
      role: 'assistant',
      modelId,
      compare: true,
      content: '',
      createdAt: nowIso(),
      status: 'streaming'
    };
    chat.messages.push(assistant);
    
    try {
      assistant.content = await runNonStreamRequest(baseline, {...settings, modelId, stream: false});
      assistant.status = 'complete';
    } catch (e) {
      assistant.content = `Ошибка модели ${modelId}: ${e.message}`;
      assistant.status = 'incomplete';
    }
  }
}
```

### Definition of Done

- [x] Continue работает для последнего assistant-сообщения
- [x] Continue работает для любого assistant-сообщения по ID
- [x] Retry перегенерирует ответ с удалением последующих сообщений
- [x] Edit копирует текст и attachments, удаляет историю
- [x] A/B создаёт два варианта с разной температурой
- [x] Compare отправляет запросы к нескольким моделям
- [x] Structured Output валидирует JSON Schema
- [x] Prompt Templates применяют системные промпты
- [x] Все кнопки неактивны во время генерации
- [x] npm test и npm run verify проходят
- [x] Добавлен docs/STAGE_5_VERIFICATION.md

**Коммит:** `Improve answer workflows and model comparison`

---

## ✅ Stage 6 — Export, Import, Mobile, Accessibility, UX Polish

**Статус:** ЗАВЕРШЁН

**Бизнес-цель:** Довести продукт до аккуратного daily-use состояния с поддержкой мобильных устройств.

### Функциональные требования

#### 1. JSON Export (чат, настройки без API key)
- Экспорт текущего чата в JSON
- Включает: messages, attachments (metadata), compact, projectId
- Не включает: apiKey (только флаг configured: boolean)
- Метаданные экспорта: exportedAt, app, session (без key)

#### 2. Markdown Export (с source ids)
- Экспорт чата в Markdown формате
- Форматирование:
  - Заголовок чата
  - Метаданные (проект, дата, количество сообщений)
  - Compact summary (если есть)
  - Сообщения по секциям
  - Attachments с source IDs

#### 3. Import JSON-чата
- Загрузка JSON файла
- Проверка схемы:
  - Наличие chat.messages
  - Валидация структуры сообщений
- Слияние или создание нового чата
- Восстановление attachments (metadata)

#### 4. API key не экспортируется/импортируется
- Безопасность: ключ остаётся в IndexedDB
- При импорте: игнорировать apiKey в файле
- Предупреждение о безопасности

#### 5. Favorites (Избранные сообщения)
- Звёздочка в действиях сообщения
- Сохранение в IndexedDB
- Фильтр "Избранные" в sidebar
- Избранные сохраняются при JSON-экспорте и импорте чата

#### 6. Command Menu (Ctrl/Cmd+Shift+K)
- Модальное окно с командами
- Поиск команд
- Категории:
  - Чаты (новый, переключить, удалить)
  - Настройки (открыть, тема)
  - Экспорт/Импорт
  - Помощь

#### 7. Mobile Layout
- Drawer sidebar (выезжающая)
- Hamburger кнопка в topbar
- Адаптивная вёрстка:
  - breakpoints: 860px, 620px, 560px
  - скрытие второстепенных элементов
- Touch-friendly размеры кнопок (мин. 44px)

#### 8. Accessibility
- ARIA атрибуты:
  - role, aria-label, aria-controls, aria-expanded
  - aria-live для сообщений
- Focus management:
  - visible focus outline
  - trap focus в диалогах
- Keyboard navigation:
  - Tab/Shift+Tab
  - Escape закрывает диалоги
  - Enter активирует кнопки
- Screen reader support:
  - sr-only классы
  - описания для иконок

### Definition of Done

- [x] JSON экспорт работает без API key
- [x] Markdown экспорт включает source IDs
- [x] Import проверяет схему JSON
- [x] Favorites сохраняются и фильтруются
- [x] Command Menu открывается по Ctrl/Cmd+Shift+K
- [x] Mobile layout работает на <860px
- [x] Accessibility: aria-label, role, focus visible
- [x] npm test и npm run verify проходят
- [x] Добавлен docs/STAGE_6_VERIFICATION.md

**Коммит:** `Polish export import mobile accessibility`

---

## ✅ Final Stage — Release Audit

**Статус:** ВЫПОЛНЕН (2026-05-12)

**Бизнес-цель:** Финальная ревизия перед production-ready оценкой.

**Итог:** аудит выполнен для версии интерфейса `0.13.0`; исправления по версии JSON-экспорта, доступности, фокусу, закрытию предпросмотра, автозагрузке моделей и документации внесены. Подробности зафиксированы в [FINAL_VERIFICATION.md](FINAL_VERIFICATION.md).

**Ограничение локальности:** данные, история и backend остаются локальными, но Google Fonts может грузиться с внешнего домена, если шрифт не закеширован. PDF/DOCX/XLS разбор также может зависеть от CDN-библиотек.

### Проверить 40 сценариев

#### Чаты (1-9)
1. Создание нового чата
2. Переключение между чатами
3. Удаление чата
4. Переименование чатов
5. Fork чата
6. Поиск по чатам
7. Проектная фильтрация
8. Закрепление чата
9. Дублирование чата

#### Модели (10-14)
10. Выбор модели из списка
11. Ручной ввод Model ID
12. Streaming режим
13. Non-streaming режим
14. Fallback при ошибке streaming

#### Ответы (15-21)
15. Получение ответа
16. Остановка генерации
17. Continue (продолжить)
18. Retry (повторить)
19. Edit user-message
20. A/B регенерация
21. Compare models

#### Файлы (22-28)
22. Загрузка текстовых файлов
23. Загрузка PDF
24. Загрузка DOCX
25. Unsupported формат
26. Files-only режим
27. Citations [F1], [F2]
28. Ограничение размера файлов

#### Контекст (29-34)
29. Payload indicator realtime
30. Token meter визуализация
31. Context Inspector (Ctrl/Cmd+K)
32. Compact Memory автоматическое
33. Compact banner отображение
34. Show summary dialog

#### UX (35-40)
35. Смена темы (светлая/тёмная)
36. Mobile responsive
37. Keyboard shortcuts
38. CORS/error handling
39. JSON export/import
40. Missing choices fallback

---

### Финальный отчёт

Создан `docs/FINAL_VERIFICATION.md` с результатами:
- Дата проверки
- Статус каждого сценария (✅/❌)
- Найденные баги
- Рекомендации

**Коммит:** не создавался в рамках текущей проверки.

---

## Промпт для Stage 5

```
## Stage 5 — Continue, Retry, Edit, A/B, Compare Models

### Задача
Улучшить workflows работы с ответами модели.

### Требования

#### 1. Continue
- Кнопка в topbar: `#continueBtn`
- Кнопка в message actions: `data-continue-message`
- Логика: добавить user-сообщение с просьбой продолжить
- Активность: только если есть assistant-сообщение

#### 2. Retry
- Кнопка в message actions: `data-retry-message`
- Логика: удалить сообщение и всё после, отправить заново
- Активность: только для assistant-сообщений

#### 3. Edit User Message
- Кнопка в message actions: `data-edit-message`
- Логика:
  - Копировать content в #messageInput
  - Копировать attachments в pendingFiles
  - Удалить сообщение и историю после
  - Фокус на поле ввода
- Активность: только для user-сообщений

#### 4. A/B Regeneration
- Кнопка в topbar: `#abBtn`
- Логика:
  - Найти последнее user-сообщение
  - Клонируйте чат до него (baseline)
  - Отправить 2 non-streaming запроса:
    - A: baseline + temperature
    - B: baseline + temperature + 0.25 (макс. 2)
  - Добавить оба ответа с variant: "A"/"B"

#### 5. Compare Models
- Toggle: `#compareToggle`
- Checklist: `#modelChecklist` с `data-compare-choice`
- Chips: `#compareModelChips`
- Поле: `#compareModels` для ручного ввода
- Логика:
  - Минимум 2 модели
  - Отправить non-streaming ко всем
  - Пометить compare: true

#### 6. Structured Output
- Toggle: `#structuredToggle`
- Editor: `#jsonSchemaEditor`
- Валидация при отправке
- response_format: {type: 'json_schema', json_schema: {...}}

#### 7. Prompt Templates
- Select: `#promptTemplateSelect`
- Кнопки: `#applyTemplateBtn`, `#insertTemplateBtn`
- Пресеты: analyst, code, tender, requirements, summary

### Функции
- `continueFromAssistant(id)` — продолжить ответ
- `retryAssistant(id)` — повторить запрос
- `editUserMessage(id)` — редактировать сообщение
- `generateAB()` — A/B регенерация
- `runCompareRequest(chatId, settings)` — сравнение моделей
- `buildJsonSchemaResponseFormat(s)` — валидация schema

### Definition of Done
- [ ] Continue работает
- [ ] Retry работает
- [ ] Edit работает
- [ ] A/B работает
- [ ] Compare models работает
- [ ] Structured Output валидирует
- [ ] Prompt Templates применяются
- [ ] npm test и npm run verify проходят
- [ ] Добавлен docs/STAGE_5_VERIFICATION.md
```

---

## Сводная таблица этапов

| Stage | Название | Статус | Функции |
|-------|----------|--------|---------|
| 1 | Core Streaming | ✅ | SSE, fallback, stop |
| 2 | Chat Workspace | ✅ | CRUD чатов, проекты, экспорт |
| 3 | Files, Citations | ✅ | Загрузка, source IDs, filesOnly |
| 4 | Context Inspector | ✅ | Payload indicator, token meter, compact |
| 5 | Workflows | ✅ | Continue, Retry, Edit, A/B, Compare |
| 6 | Polish | ✅ | Export/import, favorites, command menu, mobile, a11y |
| 7 | Advanced | ✅ | Пресеты, multi-file, templates и statistics через командное меню, search |
| 8 | Agents & Edit | ✅ | Агенты, Edit message, MD Preview, parallel chats, token counting, overflow fix, нормализация модулей |
| 9 | UX Polish | ✅ | Drag-and-drop, topbar model dropdown, выравнивание метаданных сообщений |
| 10 | Search & Navigation | 🔲 | In-chat поиск с подсветкой, keyboard shortcuts, лучшая навигация |
| 11 | Code & Markdown UX | 🔲 | Syntax highlighting, math (KaTeX), улучшенный code copy |
| 12 | Multimodal / Vision | 🔲 | Поддержка изображений, paste/drag, vision-модели |

---

## ✅ Stage 8 — Agents, Edit, Parallel Chats, Token Counting, Preview

**Статус:** ЗАВЕРШЁН (2026-05-06)

**Функции:**
- Edit user message с Edit-баннером и resend
- Реалтайм MD Preview в composer (debounce 120ms)
- Агенты — CRUD, system prompt, temperature, retrieval-параметры, файлы (IndexedDB: agents, agentfiles, agentchunks)
- Параллельные чаты — независимые AbortController per-chat; черновики per-chat
- Реальный подсчёт токенов — usage.prompt_tokens/completion_tokens, badge под сообщениями
- Overflow fix — устранён горизонтальный скролл страницы
- Нормализация — монолитный HTML → 6 модулей (`src/constants`, `core`, `db`, `markdown`, `app`, `styles`)
- IndexedDB v2: новые stores `agents`, `agentfiles`, `agentchunks`

**Файл верификации:** `docs/STAGE_8_VERIFICATION.md`

---

## ✅ Stage 9 — UX Polish: Drag-and-Drop, Model Dropdown, Message Meta Alignment

**Статус:** ЗАВЕРШЁН (2026-05-07)

**Бизнес-цель:** Улучшить повседневный UX: быстрая загрузка файлов без клика, удобный выбор модели прямо в topbar, корректное и понятное отображение метаданных сообщений.

### Реализованные изменения

#### 1. Drag-and-drop файлов
- Глобальный drag-and-drop на область `window` (dragover / dragleave / drop)
- Полупрозрачный overlay (`#dropOverlay`) с подсказкой и stacked SVG иконкой
- Counter для вложенных dragenter/dragleave (`state.dragCounter`)
- Поддерживает те же типы, что и обычная загрузка: TXT, MD, JSON, CSV, PDF, DOCX
- При дропе вызывается тот же обработчик `processFiles()`

#### 2. Dropdown модели в topbar (`#topModelSelect`)
- `<select id="topModelSelect">` вместо текстового `<input>` в заголовке чата
- `populateTopModelSelect(models, current)` заполняет при загрузке списка `/models`
- `syncTopModelSelect(modelId)` — двусторонняя синхронизация со `#modelInput`
- При ручном изменении dropdown обновляет `settings.modelId` и `#modelInput`
- При загрузке профиля/настроек sync вызывается автоматически

#### 3. Выравнивание метаданных сообщений пользователя
- `.msg-user .msg-head { justify-content: flex-end }` — «ВЫ» и «<время>» идут вместе у правого края пузырька
- Ассистент не изменён: роль + модель слева, время справа (стандартный `space-between`)

### Definition of Done
- [x] Drag-and-drop открывает overlay и загружает файлы
- [x] topModelSelect — `<select>`, обновляет modelId двусторонне
- [x] «ВЫ <время>» прижато к правому краю у user-сообщений
- [x] smoke.test.mjs ok, verify_ui.mjs ok

---

## ✅ Stage 10 — Расширенные функции: AI Builder, Thinking Mode, File Search, Compare

**Статус:** ЗАВЕРШЁН (2026-05-07)

**Бизнес-цель:** Добавить интеллектуальное создание агентов через AI Builder, поддержку extended thinking режима и улучшить навигацию по контексту.

### Реализованные функции

#### 1. Режим размышлений (Thinking Mode) ✅
- Поддержка extended thinking для Claude (Anthropic), DeepSeek-R1, QwQ и совместимых моделей
- Тоггл «Режим размышлений» в настройках с полем «Бюджет токенов» (мин. 1024)
- Передача `thinking:{type:'enabled',budget_tokens:N}` в payload
- Стриминг: считывание `delta.reasoning_content` / `delta.thinking` в отдельный буфер
- Non-stream: извлечение `message.reasoning_content` / `message.thinking`
- Автоматическое вырезание `<think>…</think>` тегов из основного текста
- Сворачиваемый блок «Размышления» перед ответом с пульс-анимацией
- Persisted в IndexedDB

#### 2. AI Builder — интерактивное создание агентов ✅
- Кнопка «🤖 AI Builder» в боковой панели (Agents section)
- Диалоговое окно: имя агента → роль → стиль коммуникации
- Отправка prompt к LLM с `AGENT_BUILDER_SYSTEM_PROMPT`
- Парсинг JSON ответа и показ preview конфигурации агента
- Сохранение агента в IndexedDB при подтверждении
- Интеграция с профилями: **LLMops (MWS GPT)** как рекомендуемая модель
- Production-ready server.js с cache-control headers для исключения кэширования

#### 3. File Search Panel ✅
- Быстрый поиск по содержимому файлов в рабочем пространстве
- Отдельная панель с результатами и фильтрацией
- Закреплённая кнопка для доступа

#### 4. Compare Models Panel ✅
- Взгляд на параллельные ответы от разных LLM
- Панель сравнения с highlight различий
- Закреплённая кнопка в UI

#### 5. Project Memory Recalculation ✅
- Автоматический пересчёт контекста при изменении размера чатов
- Оптимизация загрузки проектов с большим числом сообщений

### Технические детали

```javascript
// openAgentBuilder function
async function openAgentBuilder() {
  // Prompt for name, role, style
  const name = prompt('Название агента:');
  const role = prompt('Роль агента:');
  const style = prompt('Стиль общения:');
  
  if (!name || !role || !style) return;
  
  // Call API with AGENT_BUILDER_SYSTEM_PROMPT
  const response = await apiCall({
    messages: [{
      role: 'user',
      content: `Create agent config: name="${name}", role="${role}", style="${style}"`
    }],
    system: AGENT_BUILDER_SYSTEM_PROMPT
  });
  
  // Parse JSON response
  const config = extractJsonBlock(response.content[0].text);
  
  // Show preview dialog
  confirmDialog(`Agent preview: ${config.name}`, ...);
  
  // Save to IndexedDB
  await idbPutAgent(config);
  
  // Refresh list
  renderAgentList();
}

// bindExtendedEvents function
function bindExtendedEvents() {
  dom.agentBuilderBtn?.addEventListener('click', openAgentBuilder);
  dom.fileSearchBtn?.addEventListener('click', openFileSearch);
  dom.compareCloseBtn?.addEventListener('click', closeComparePanel);
  // ... other extended bindings
}
```

### Definition of Done
- [x] Thinking mode toggle работает для Claude, DeepSeek, QwQ
- [x] AI Builder диалог функциональный
- [x] JSON парсинг и preview показывается
- [x] Агент сохраняется в IndexedDB
- [x] File Search работает
- [x] Compare Models работает
- [x] npm test PASS (smoke test)
- [x] npm run verify PASS
- [x] server.js с cache-control headers
- [x] Документация обновлена
- [x] Git tag v0.12.0 создан

**Коммит:** `FIX: Cache invalidation for AI Builder [RESOLVED]`  
**Тег:** `v0.12.0`

---

## 🔲 Stage 11 — Search & Navigation UX

**Статус:** ЗАПЛАНИРОВАН

**Ограничение текущего релиза:** in-chat поиск, KaTeX и расширенные улучшения code copy не являются обещаниями версии `0.13.0`; это план следующего этапа.

**Бизнес-цель:** Навигация по длинным чатам становится болью при 50+ сообщениях. Добавить inline-поиск и удобные горячие клавиши.

### Планируемые функции

#### 1. In-chat поиск с подсветкой
- Кнопка/горячая клавиша (`Ctrl+F`) открывает строку поиска над лентой сообщений
- Совпадения подсвечиваются в `<mark>` прямо внутри пузырьков (без изменения DOM сообщений в state)
- Счётчик совпадений «3 / 17», кнопки ▲▼ для перехода
- При закрытии подсветка убирается
- Работает поверх уже отрендеренных `renderMarkdown` блоков (DOM highlight post-process)

#### 2. Math rendering (KaTeX)
- Lazy-load KaTeX с CDN при первом `$$` или `$...$` в ответе
- Inline формулы: `$E=mc^2$` → `<span class="katex-inline">`
- Block формулы: `$$...$$` → `<div class="katex-block">`
- Graceful fallback: если KaTeX не загрузился — показать исходный код

#### 3. Code copy improvements
- Кнопка Copy показывает «✓ Скопировано» на 2 секунды после нажатия
- Filename detection из первой строки комментария или из code-bar label
- «Download» кнопка для блоков кода > 50 строк (скачать как `.txt/.{lang}`)

### Definition of Done
- [ ] Код в ответах подсвечивается для js, py, sql, bash, json, yaml
- [ ] `$формула$` рендерится KaTeX
- [ ] Copy показывает «✓ Скопировано»
- [ ] Нет регрессий в Markdown рендеринге
- [ ] smoke.test.mjs и verify_ui.mjs ok

---

## 🔲 Stage 12 — Multimodal / Vision Support

**Статус:** ЗАПЛАНИРОВАН

**Ограничение текущего релиза:** vision, paste/drag изображений и отправка `image_url` не готовы в текущем релизе.

**Бизнес-цель:** Модели с поддержкой vision (GPT-4o, Claude, Gemini) активно используются. Нужна поддержка изображений в чате.

### Планируемые функции

#### 1. Image drag-and-drop и paste
- PNG, JPG, WEBP, GIF принимаются при drag-and-drop и `Ctrl+V` в composer
- Ограничение: ≤ 10 изображений, ≤ 5 MB каждое
- Конвертация в base64 Data URL (`FileReader`)
- Превью в `pending-chip` — миниатюра 48×48px вместо иконки файла

#### 2. Отправка в API
- В payload: `content: [{type: "text", text: "..."}, {type: "image_url", image_url: {url: "data:..."}}]`
- Vision-режим автоматически активируется при наличии изображений
- Graceful fallback: если API вернул ошибку о неподдерживаемом типе — показать понятное сообщение, не crash

#### 3. Отображение в ленте сообщений
- В user-сообщении: миниатюры изображений в `attachment-card` с лайтбокс-просмотром
- Лайтбокс: клик → overlay с полным изображением, ESC закрывает
- Не хранить base64 в IndexedDB по умолчанию (только ссылку на File, если доступна)

### Definition of Done
- [ ] PNG/JPG принимаются через drag-and-drop и paste
- [ ] Изображения уходят в API как base64 image_url
- [ ] Превью в composer и в ленте
- [ ] Лайтбокс работает
- [ ] Graceful error при vision-неподдерживающем API
- [ ] smoke.test.mjs и verify_ui.mjs ok

---

## Архитектурные принципы

1. **Zero Server** — вся логика в браузере
2. **IndexedDB First** — персистентность через IDB
3. **Progressive Enhancement** — graceful degradation
4. **Accessibility** — a11y по умолчанию
5. **Performance** — ленивая загрузка, debounce
6. **Security** — API key только в IndexedDB

---

## Технологический стек

- **HTML/CSS** — единый файл, vanilla
- **JavaScript** — ES2022, no frameworks
- **Storage** — IndexedDB (чаты, настройки)
- **API** — Fetch API, SSE streaming
- **Markdown** — кастомный рендерер
- **Icons** — inline SVG

---

## Метрики качества

| Метрика | Цель |
|---------|------|
| First Contentful Paint | < 1s |
| Time to Interactive | < 2s |
| Bundle Size | < 150KB |
| Lighthouse Performance | > 90 |
| Lighthouse Accessibility | > 90 |
| Lighthouse Best Practices | > 90 |
