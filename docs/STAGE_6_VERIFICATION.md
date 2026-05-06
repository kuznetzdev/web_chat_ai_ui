# Stage 6 Verification — Export, Import, Mobile, Accessibility, UX Polish

## Статус: ✅ ЗАВЕРШЁН

Дата проверки: 2026-05-06

## Реализованные функции

### 1. JSON Export

- [x] Кнопка `#exportJsonBtn` экспортирует текущий чат.
- [x] Экспорт включает `exportedAt`, `app`, `version`, `session`, `apiKey.exported=false`, `apiKey.configured` и `chat`.
- [x] `apiKey` не попадает в `session`.
- [x] Имя файла строится через `safeFilename()`.

### 2. Markdown Export

- [x] Кнопка `#exportMdBtn` экспортирует текущий чат в Markdown.
- [x] Экспорт содержит заголовок, проект, дату, количество сообщений.
- [x] Вложения выводятся с source IDs `[F1]`, `[F2]`.
- [x] Assistant-сообщения сохраняют `modelId`, если он есть.

### 3. JSON Import

- [x] Кнопка `#importJsonBtn` открывает скрытый `#importJsonInput`.
- [x] Поддерживаются форматы `{chat}`, `{session.chat}`, `{data.chat}`, `{payload.chat}` и прямой объект чата.
- [x] `normalizeImportedChat()` проверяет наличие `messages[]`.
- [x] Сообщения и вложения получают новые локальные `id`.
- [x] Импортированный чат сохраняется в IndexedDB и становится текущим.
- [x] Ошибки парсинга показываются через toast, без записи в хранилище.

### 4. Favorites

- [x] У каждого user/assistant-сообщения есть кнопка `☆/★`.
- [x] `favorite: true/false` сохраняется в сообщении и IndexedDB.
- [x] `#favoriteFilterBtn` фильтрует список чатов до чатов с избранными сообщениями.
- [x] `#favoriteCount` показывает общее число избранных сообщений.
- [x] Состояние фильтра сохраняется в meta IndexedDB.

### 5. Command Menu

- [x] `#commandMenuBtn` открывает командное меню.
- [x] `Ctrl/Cmd+Shift+K` открывает командное меню.
- [x] Поиск фильтрует команды по названию и категории.
- [x] `ArrowUp`, `ArrowDown`, `Enter`, `Escape` работают внутри меню.
- [x] Команды покрывают чаты, настройки, контекст, экспорт/импорт и тему.

### 6. Mobile Layout

- [x] При ширине `<=860px` sidebar становится drawer-панелью.
- [x] В topbar отображается hamburger-кнопка.
- [x] Overlay закрывает sidebar и настройки.
- [x] На `<=620px` composer упрощается.
- [x] На `<=560px` второстепенный текст в кнопках скрывается.

### 7. Accessibility

- [x] Основные области имеют `aria-label`, `role`, `aria-live`.
- [x] Command Menu использует `role="dialog"` и `role="listbox"`.
- [x] Фильтр избранного использует `aria-pressed`.
- [x] Видимый фокус задан через `:focus-visible`.
- [x] `Escape` закрывает диалоги, панели и командное меню.

## Проверки

```powershell
npm test
npm run verify
```

Обе команды проходят. Проверки дополнены маркерами Stage 6: DOM ids импорта, избранного и командного меню, функции `importJsonChat`, `normalizeImportedChat`, `commandDefinitions`, `openCommandMenu`, а также action-атрибуты `data-favorite-message` и `data-command-id`.

## Известные ограничения

- Проверки остаются статическими и не заменяют полноценный браузерный сценарный набор.
- Импорт восстанавливает текст и metadata вложений, но не восстанавливает исходные бинарные файлы.
- Focus trap в обычном диалоге не реализован как строгий цикл Tab/Shift+Tab; есть видимый фокус и закрытие через Escape.
- CORS по-прежнему зависит от выбранного API endpoint.

## Следующий этап

Final Release Audit: пройти 40 сценариев из `docs/STAGE_6_PLUS_PLAN.md`, зафиксировать найденные баги и добавить `docs/FINAL_VERIFICATION.md`.
