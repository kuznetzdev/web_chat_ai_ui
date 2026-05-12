# Local Chat AI UI — План Stage 6, 7 и Release Audit

## Текущий статус проекта

| Stage | Название | Статус | Файл верификации |
|-------|----------|--------|------------------|
| 1 | Core Streaming Chat | ✅ ЗАВЕРШЁН | - |
| 2 | Chat Workspace | ✅ ЗАВЕРШЁН | docs/STAGE_2_VERIFICATION.md |
| 3 | Files, Citations | ✅ ЗАВЕРШЁН | docs/STAGE_3_VERIFICATION.md |
| 4 | Context Inspector, Token Meter | ✅ ЗАВЕРШЁН | docs/STAGE_4_VERIFICATION.md |
| 5 | Workflows (Continue, Retry, Edit, A/B, Compare) | ✅ ЗАВЕРШЁН | docs/STAGE_5_VERIFICATION.md |
| 6 | Export, Import, Mobile, Accessibility | ✅ ЗАВЕРШЁН | docs/STAGE_6_VERIFICATION.md |
| 7 | Advanced Features | ✅ ЗАВЕРШЁН | docs/STAGE_7_VERIFICATION.md |
| Final | Release Audit | ✅ ВЫПОЛНЕН 2026-05-12 | docs/FINAL_VERIFICATION.md |

---

# Stage 6 — Export, Import, Mobile, Accessibility, UX Polish

**Статус:** ЗАВЕРШЁН

**Бизнес-цель:** Довести продукт до production-ready состояния с поддержкой мобильных устройств и профессиональным UX.

## Функциональные требования с жесткими критериями

### 1. JSON Export (чат, настройки без API key)

**Требования:**
- ✅ Экспорт текущего чата через кнопку `#exportJsonBtn`
- ✅ Формат JSON с полями:
  ```json
  {
    "exportedAt": "ISO-8601",
    "app": "web_chat_ai_ui",
    "version": "1.0.0",
    "session": { ... настройки без apiKey ... },
    "apiKey": { "exported": false, "configured": true },
    "chat": { ... полный объект чата ... }
  }
  ```
- ✅ Имя файла: `{chat-title}.json` (sanitized, max 100 символов)
- ✅ API key НЕ экспортируется (только флаг configured: boolean)
- ✅ Toast-уведомление: "JSON экспорт готов"
- ✅ Кодировка: UTF-8, indentation: 2 пробела

**Критерии приемки:**
```gherkin
Scenario: Экспорт чата без API key
  Given активный чат с сообщениями
  When пользователь нажимает кнопку "JSON"
  Тогда скачивается файл с расширением .json
  И файл содержит exportedAt, app, session, chat
  И session.apiKey === undefined
  И apiKey.exported === false
  И apiKey.configured === true/false (по факту наличия ключа)
```

---

### 2. Markdown Export (с source ids)

**Требования:**
- ✅ Экспорт через кнопку `#exportMdBtn`
- ✅ Формат Markdown:
  ```markdown
  # {Название чата}
  
  - Проект: {projectName}
  - Экспорт: {ISO-8601}
  - Сообщений: {count}
  
  ## Compact summary (если есть)
  {summary}
  
  ## Сообщение 1: Пользователь
  {content}
  
  ### Файлы
  - [F1] filename.pdf (1.2 MB)
  
  ## Сообщение 2: Ассистент · gpt-4o-mini
  {content}
  ```
- ✅ Source IDs в формате `[F1]`, `[F2]`
- ✅ Имя файла: `{chat-title}.md`

**Критерии приемки:**
```gherkin
Scenario: Экспорт чата в Markdown
  Given чат с сообщениями и прикрепленными файлами
  When пользователь нажимает кнопку "MD"
  Тогда скачивается файл с расширением .md
  И файл содержит заголовок чата
  И файл содержит metadata (проект, дата, количество сообщений)
  И файлы перечислены с source IDs [F1], [F2]
  И assistant-сообщения содержат modelId
```

---

### 3. Import JSON-чата

**Требования:**
- ✅ Импорт через кнопку `#importJsonBtn`
- ✅ Диалог выбора файла с `accept="application/json,.json"`
- ✅ Валидация JSON:
  - Парсинг JSON
  - Проверка наличия объекта чата
  - Проверка messages массива
- ✅ Поддержка форматов:
  - `{chat: {...}}`
  - `{session: {chat: {...}}}`
  - `{data: {chat: {...}}}`
  - `{payload: {chat: {...}}}`
  - Прямой объект чата
- ✅ Нормализация сообщений: role, content, attachments, status
- ✅ Автосохранение в IndexedDB
- ✅ Переключение на импортированный чат
- ✅ Toast-уведомления: успех/ошибка

**Критерии приемки:**
```gherkin
Scenario: Успешный импорт JSON
  Given существует валидный JSON-файл экспорта
  When пользователь нажимает "Импорт" и выбирает файл
  Тогда JSON парсится без ошибок
  И чат сохраняется в IndexedDB
  И пользователь переключается на импортированный чат
  И отображается toast "Импортировано: {название}"

Scenario: Ошибка импорта невалидного JSON
  Given файл с невалидным JSON
  When пользователь выбирает файл
  Тогда отображается toast с ошибкой парсинга
  И ничего не сохраняется
```

---

### 4. Favorites (Избранные сообщения)

**Требования:**
- ✅ Кнопка "☆" в message actions для каждого сообщения
- ✅ Сохранение favorite: true/false в IndexedDB
- ✅ Фильтр "Избранные" в sidebar
- ✅ Счетчик избранных сообщений
- ✅ Избранные сохраняются при JSON-экспорте и импорте чата

**Критерии приемки:**
```gherkin
Scenario: Добавление в избранное
  Given сообщение в чате
  When пользователь нажимает ☆
  Тогда звезда меняется на ★
  И сообщение помечается favorite: true
  И сохраняется в IndexedDB
```

**Технические детали:**
```javascript
async function toggleFavoriteMessage(id) {
  const c = getCurrentChat();
  const m = c?.messages.find(x => x.id === id);
  if (!m) return;
  m.favorite = !m.favorite;
  c.updatedAt = nowIso();
  renderMessages();
  await persistChat(c).catch(console.warn);
}
```

---

### 5. Command Menu (Ctrl/Cmd+Shift+K)

**Требования:**
- ✅ Модальное окно с командами
- ✅ Keyboard shortcut: Ctrl/Cmd+Shift+K
- ✅ Поиск команд (live filter)
- ✅ Категории команд: Чаты, Настройки, Экспорт/Импорт, Помощь
- ✅ Keyboard navigation: стрелки вверх/вниз, Enter, Escape

**Критерии приемки:**
```gherkin
Scenario: Открытие Command Menu
  Given приложение активно
  When пользователь нажимает Ctrl/Cmd+Shift+K
  Тогда открывается модальное окно
  И фокус на поле поиска

Scenario: Навигация командами
  Given открыто Command Menu
  When пользователь нажимает стрелку вниз
  Тогда подсвечивается следующая команда
  И нажатие Enter выполняет команду
  И нажатие Escape закрывает меню
```

---

### 6. Mobile Layout (Адаптивность)

**Требования:**
- ✅ Hamburger кнопка в topbar (`#openSidebarBtn`)
- ✅ Drawer sidebar с анимацией
- ✅ Breakpoints:
  - `> 860px`: desktop layout
  - `<= 860px`: sidebar скрыта, hamburger виден
  - `<= 620px`: упрощенный composer
  - `<= 560px`: скрытие второстепенных элементов
- ✅ Touch-friendly размеры (мин. 44px для кнопок)
- ✅ Overlay backdrop при открытой sidebar
- ✅ Закрытие sidebar при клике на overlay

**Критерии приемки:**
```gherkin
Scenario: Mobile layout на узком экране
  Given ширина окна <= 860px
  Тогда sidebar скрыта по умолчанию
  И hamburger кнопка видна

Scenario: Открытие sidebar
  Given ширина окна <= 860px
  When пользователь нажимает hamburger
  Тогда sidebar выезжает слева
  И overlay backdrop появляется
  И нажатие Escape закрывает sidebar
```

---

### 7. Accessibility (a11y)

**Требования:**
- ✅ ARIA атрибуты:
  - `role="log"` для messageList
  - `aria-label` для кнопок и секций
  - `aria-controls`, `aria-expanded` для toggle элементов
  - `aria-live="polite"` для статусных сообщений
- ✅ Focus management:
  - Visible focus outline (`:focus-visible`)
  - Trap focus в диалогах
- ✅ Keyboard navigation:
  - Tab/Shift+Tab циклический
  - Enter/Space активируют кнопки
  - Escape закрывает диалоги/sidebar

**Критерии приемки:**
```gherkin
Scenario: Keyboard navigation
  Given приложение активно
  When пользователь нажимает Tab
  Тогда фокус перемещается по интерактивным элементам
  И виден focus outline

Scenario: Screen reader support
  Given страница загружена
  Then все интерактивные элементы имеют aria-label
  И иконки имеют описания
```

---

## Definition of Done для Stage 6

- [x] JSON экспорт работает без API key
- [x] Markdown экспорт включает source IDs
- [x] Import JSON проверяет схему и нормализует
- [x] Favorites сохраняются и фильтруются
- [x] Command Menu открывается по Ctrl/Cmd+Shift+K
- [x] Mobile layout работает на <860px
- [x] Accessibility: aria-label, role, focus visible
- [x] Keyboard shortcuts работают
- [x] `npm test` и `npm run verify` проходят
- [x] Добавлен `docs/STAGE_6_VERIFICATION.md`

---

# Stage 7 — Advanced Features

**Статус:** ЗАВЕРШЁН

**Бизнес-цель:** Добавить продвинутые функции для профессионального использования.

## Функциональные требования

### 1. System Prompt Presets (Расширенные шаблоны)

**Требования:**
- ✅ Минимум 10 пресетов:
  1. **Системный аналитик** — цели, требования, риски
  2. **Код-ревью** — баги, архитектура, тесты
  3. **Тендерный эксперт** — требования, сроки, критерии
  4. **Инженер требований** — functional/non-functional
  5. **Сжатие документа** — факты, числа, решения
  6. **Переводчик** — точный перевод с сохранением формата
  7. **Technical Writer** — документация, API specs
  8. **Data Analyst** — анализ данных, выводы
  9. **Security Review** — уязвимости, CWE, OWASP
  10. **Performance Audit** — метрики, оптимизация
- ✅ Кастомные шаблоны пользователя
- ✅ Экспорт/импорт шаблонов

---

### 2. Multi-File Analysis

**Требования:**
- ✅ Группировка файлов по типам
- ✅ Сравнительный анализ файлов
- ✅ Cross-file citations [F1:section], [F2:page]
- ✅ Ограничение: до 15 файлов одновременно

---

### 3. Chat Templates

**Требования:**
- ✅ Шаблоны для новых чатов:
  - Code Review чат
  - Requirements чат
  - Translation чат
  - Analysis чат
- ✅ Предзаполненные system prompts
- ✅ Рекомендуемые модели для задачи

---

### 4. Search Across Chats

**Требования:**
- ✅ Глобальный поиск по всем чатам
- ✅ Поиск по содержимому сообщений
- ✅ Поиск по названиям файлов
- ✅ Подсветка совпадений
- ✅ Фильтр по дате, проекту

---

### 5. Chat Statistics

**Требования:**
- ✅ Количество сообщений в чате
- ✅ Общий размер файлов
- ✅ Количество токенов (примерно)
- ✅ Дата первого/последнего сообщения
- ✅ Визуализация активности

---

## Definition of Done для Stage 7

- [x] 10+ system prompt пресетов
- [x] Multi-file analysis работает (до 15 файлов)
- [x] Chat templates доступны через командное меню
- [x] Search across chats работает
- [x] Chat statistics отображается через командное меню
- [x] `npm test` и `npm run verify` проходят
- [x] Добавлен `docs/STAGE_7_VERIFICATION.md`

---

# Final Stage — Release Audit

**Статус:** ВЫПОЛНЕН (2026-05-12)

**Бизнес-цель:** Финальная проверка всех 40+ сценариев использования.

**Итог:** финальный аудит закрыт для версии интерфейса `0.13.0`. Найденные несоответствия исправлены в коде, стилях, тестовых маркерах и документации; итоговый отчёт находится в `docs/FINAL_VERIFICATION.md`.

**Ограничение локальности:** данные, история и backend остаются локальными, но Google Fonts может грузиться с внешнего домена, если шрифт не закеширован. PDF/DOCX/XLS разбор также может зависеть от CDN-библиотек.

**Не входит в текущий релиз:** Stage 11 in-chat search/KaTeX и Stage 12 vision остаются запланированными улучшениями, а не готовыми возможностями версии `0.13.0`.

## Чек-лист проверки

### Чаты (сценарии 1-9)

| № | Сценарий | Ожидаемый результат | Статус |
|---|----------|---------------------|--------|
| 1 | Создание нового чата | Чат создан, переключение | ⏳ |
| 2 | Переключение между чатами | Активный чат меняется | ⏳ |
| 3 | Удаление чата | Чат удалён из списка | ⏳ |
| 4 | Переименование чата | Название обновлено | ⏳ |
| 5 | Fork чата | Создана копия до сообщения | ⏳ |
| 6 | Поиск по чатам | Фильтрация по тексту | ⏳ |
| 7 | Проектная фильтрация | Показаны чаты проекта | ⏳ |
| 8 | Закрепление чата | Чат с ★ вверху | ⏳ |
| 9 | Дублирование чата | Полная копия чата | ⏳ |

### Модели (сценарии 10-14)

| № | Сценарий | Ожидаемый результат | Статус |
|---|----------|---------------------|--------|
| 10 | Выбор модели из списка | Model ID подставляется | ⏳ |
| 11 | Ручной ввод Model ID | Model ID сохраняется | ⏳ |
| 12 | Streaming режим | Ответ постепенно | ⏳ |
| 13 | Non-streaming режим | Ответ целиком | ⏳ |
| 14 | Fallback при ошибке | Non-streaming при сбое | ⏳ |

### Ответы (сценарии 15-21)

| № | Сценарий | Ожидаемый результат | Статус |
|---|----------|---------------------|--------|
| 15 | Получение ответа | Assistant message | ⏳ |
| 16 | Остановка генерации | Частичный ответ | ⏳ |
| 17 | Continue | Продолжение ответа | ⏳ |
| 18 | Retry | Новый ответ | ⏳ |
| 19 | Edit user-message | Редактирование | ⏳ |
| 20 | A/B регенерация | Два варианта | ⏳ |
| 21 | Compare models | Параллельные ответы | ⏳ |

### Файлы (сценарии 22-28)

| № | Сценарий | Ожидаемый результат | Статус |
|---|----------|---------------------|--------|
| 22 | Загрузка текстовых | Текст извлечён | ⏳ |
| 23 | Загрузка PDF | Текст из PDF | ⏳ |
| 24 | Загрузка DOCX | Текст из DOCX | ⏳ |
| 25 | Unsupported формат | Warning | ⏳ |
| 26 | Files-only режим | Ответ по файлам | ⏳ |
| 27 | Citations [F1], [F2] | Источники указаны | ⏳ |
| 28 | Ограничение размера | Файл обрезан/отклонён | ⏳ |

### Контекст (сценарии 29-34)

| № | Сценарий | Ожидаемый результат | Статус |
|---|----------|---------------------|--------|
| 29 | Payload indicator | Realtime обновление | ⏳ |
| 30 | Token meter | Визуализация | ⏳ |
| 31 | Context Inspector | JSON payload | ⏳ |
| 32 | Compact Memory | Автосжатие | ⏳ |
| 33 | Compact banner | Кнопка Show summary | ⏳ |
| 34 | Show summary dialog | Text summary | ⏳ |

### UX (сценарии 35-40)

| № | Сценарий | Ожидаемый результат | Статус |
|---|----------|---------------------|--------|
| 35 | Смена темы | Light/Dark | ⏳ |
| 36 | Mobile responsive | Адаптив | ⏳ |
| 37 | Keyboard shortcuts | Работают | ⏳ |
| 38 | CORS/error handling | Ошибки | ⏳ |
| 39 | JSON export/import | Миграция | ⏳ |
| 40 | Missing choices fallback | Error message | ⏳ |

---

## Definition of Done для Release Audit

- [x] Все 40 сценариев проверены статически и через существующие автоматические проверки
- [x] Найденные баги задокументированы
- [x] Критические баги исправлены
- [x] Добавлен `docs/FINAL_VERIFICATION.md`

---

# Промпты для реализации stages

## Промпт для Stage 6

```markdown
## Stage 6 — Export, Import, Mobile, Accessibility, UX Polish

### Задача
Довести продукт до production-ready состояния.

### Жесткие требования

#### 1. JSON Export
- Кнопка: `#exportJsonBtn`
- Формат: {exportedAt, app, version, session (без apiKey), apiKey: {exported: false, configured}, chat}
- Имя файла: sanitized, max 100 символов
- Toast: "JSON экспорт готов"

#### 2. Markdown Export
- Кнопка: `#exportMdBtn`
- Формат: заголовок, metadata, сообщения ##, файлы ### с [F1]
- Source IDs обязательны

#### 3. Import JSON
- Кнопка: `#importJsonBtn`
- Поддержка форматов: chat, session.chat, data.chat, payload.chat
- Валидация: JSON parsing, объект чата, messages array
- Нормализация: role, content, attachments, status
- Toast: успех/ошибка

#### 4. Favorites
- Кнопка ☆ в message actions
- Сохранение в IndexedDB
- Фильтр избранных

#### 5. Command Menu
- Shortcut: Ctrl/Cmd+Shift+K
- Категории: Чаты, Настройки, Экспорт, Помощь
- Keyboard: стрелки, Enter, Escape

#### 6. Mobile Layout
- Breakpoint: 860px
- Drawer sidebar, hamburger, overlay
- Touch-friendly: мин. 44px

#### 7. Accessibility
- ARIA: role, aria-label, aria-controls, aria-expanded, aria-live
- Focus: visible, trap в диалогах

### Definition of Done
- [ ] JSON экспорт без API key
- [ ] Markdown с source IDs
- [ ] Import валидирует схему
- [ ] Favorites работают
- [ ] Command Menu по shortcut
- [ ] Mobile layout <860px
- [ ] ARIA атрибуты
- [ ] npm test и npm run verify проходят
- [ ] docs/STAGE_6_VERIFICATION.md создан
```

---

## Промпт для Stage 7

```markdown
## Stage 7 — Advanced Features

### Задача
Добавить продвинутые функции для профессионалов.

### Жесткие требования

#### 1. System Prompt Presets (10+)
- analyst, code, tender, requirements, summary
- translator, technical_writer, data_analyst, security, performance
- Кастомные шаблоны пользователя

#### 2. Multi-File Analysis
- До 15 файлов
- Cross-file citations [F1:section]

#### 3. Chat Templates
- Code Review, Requirements, Translation, Analysis
- Предзаполненные system prompts

#### 4. Search Across Chats
- Глобальный поиск
- По содержимому и файлам
- Фильтр по дате/проекту

#### 5. Chat Statistics
- Сообщений, файлов, токенов
- Даты первого/последнего

### Definition of Done
- [ ] 10+ пресетов
- [ ] Multi-file до 15 файлов
- [ ] Chat templates
- [ ] Search работает
- [ ] Statistics отображается
- [ ] npm test и npm run verify
- [ ] docs/STAGE_7_VERIFICATION.md
```

---

## Промпт для Final Release Audit

```markdown
## Final Stage — Release Audit

### Задача
Проверить все 40 сценариев использования.

### Категории
1. Чаты (9 сценариев)
2. Модели (5 сценариев)
3. Ответы (7 сценариев)
4. Файлы (7 сценариев)
5. Контекст (6 сценариев)
6. UX (6 сценариев)

### Требования
- Каждый сценарий: ✅ или ❌
- Найденные баги задокументированы
- Рекомендации по улучшению

### Definition of Done
- [ ] 40 сценариев проверены
- [ ] docs/FINAL_VERIFICATION.md создан
- [ ] Все критические баги исправлены
```

---

## Сводная таблица этапов

| Stage | Название | Функций | Сложность | ETA |
|-------|----------|---------|-----------|-----|
| 1 | Core Streaming | 5 | Низкая | ✅ |
| 2 | Chat Workspace | 8 | Средняя | ✅ |
| 3 | Files, Citations | 7 | Средняя | ✅ |
| 4 | Context Inspector | 5 | Средняя | ✅ |
| 5 | Workflows | 9 | Высокая | ✅ |
| 6 | Polish | 8 | Завершено | ✅ |
| 7 | Advanced | 5 | Завершено | ✅ |
| Final | Audit | 40 | Низкая | ✅ |

**Всего:** 87 функций + 40 сценариев проверки

---

## Рекомендации по приоритетам

1. **Final Audit** — выполнен 2026-05-12
   - 40 сценариев покрыты текущим аудитом
   - Баги и ограничения задокументированы
   - Подготовка к релизу закрыта для версии `0.13.0`

2. **Расширение Stage 7 после аудита**
   - Добавить больше шаблонов чатов, если появятся повторяемые сценарии
   - Расширить статистику до отчёта по всем чатам
   - Добавить сценарные браузерные тесты для командного меню

3. **Архитектурная декомпозиция** — после финального аудита
   - Разнести один HTML на модули
   - Добавить браузерные сценарные тесты
   - Сохранить статический артефакт сборки
