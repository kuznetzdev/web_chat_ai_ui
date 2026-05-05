# Web Chat AI UI — Общий план проекта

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

## ⏳ Stage 5 — Continue, Retry, Edit, A/B, Compare Models

**Статус:** В РАЗРАБОТКЕ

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

- [ ] Continue работает для последнего assistant-сообщения
- [ ] Continue работает для любого assistant-сообщения по ID
- [ ] Retry перегенерирует ответ с удалением последующих сообщений
- [ ] Edit копирует текст и attachments, удаляет историю
- [ ] A/B создаёт два варианта с разной температурой
- [ ] Compare отправляет запросы к нескольким моделям
- [ ] Structured Output валидирует JSON Schema
- [ ] Prompt Templates применяют системные промпты
- [ ] Все кнопки неактивны во время генерации
- [ ] npm test и npm run verify проходят
- [ ] Добавлен docs/STAGE_5_VERIFICATION.md

**Коммит:** `Improve answer workflows and model comparison`

---

## ⏳ Stage 6 — Export, Import, Mobile, Accessibility, UX Polish

**Статус:** ЗАПЛАНИРОВАН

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
- Экспорт избранных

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

- [ ] JSON экспорт работает без API key
- [ ] Markdown экспорт включает source IDs
- [ ] Import проверяет схему JSON
- [ ] Favorites сохраняются и фильтруются
- [ ] Command Menu открывается по Ctrl/Cmd+Shift+K
- [ ] Mobile layout работает на <860px
- [ ] Accessibility: aria-label, role, focus visible
- [ ] npm test и npm run verify проходят
- [ ] Добавлен docs/STAGE_6_VERIFICATION.md

**Коммит:** `Polish export import mobile accessibility`

---

## ⏳ Final Stage — Release Audit

**Статус:** ЗАПЛАНИРОВАН

**Бизнес-цель:** Финальная ревизия перед production-ready оценкой.

### Проверить 40 сценариев

#### Чаты (1-9)
1. Создание нового чата
2. Переключение между чатами
3. Удаление чата
4. Переименование чата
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

Создать `docs/FINAL_VERIFICATION.md` с результатами:
- Дата проверки
- Статус каждого сценария (✅/❌)
- Найденные баги
- Рекомендации

**Коммит:** `Finalize local chat AI UI release audit`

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
| 5 | Workflows | ⏳ | Continue, Retry, Edit, A/B, Compare |
| 6 | Polish | ⏳ | Export/import, mobile, a11y |
| Final | Release Audit | ⏳ | 40 сценариев проверки |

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
</content>
<task_progress>
- [x] Изучить текущую структуру local_chat_ui.html
- [x] Реализовать Stage 4 (уже завершён)
- [x] Создать docs/STAGE_4_VERIFICATION.md
- [x] Создать общий план проекта docs/PROJECT_PLAN.md
- [ ] Stage 5 — Continue, Retry, Edit, A/B, Compare Models
- [ ] Stage 6 — Export, Import, Mobile, Accessibility
- [ ] Final Stage — Release Audit
</task_progress>
