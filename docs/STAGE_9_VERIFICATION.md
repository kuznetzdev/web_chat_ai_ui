# Stage 9 Verification — Drag-and-Drop, Topbar Model Dropdown, UX Polish

**Дата:** 2026-05-07  
**Статус:** ✅ ЗАВЕРШЁН

Все 3 группы изменений реализованы и проверены автоматическими тестами:
- `node tests/smoke.test.mjs` — ok: true, 124 DOM ids, 5 JS-файлов
- `node tools/verify_ui.mjs local_chat_ui.html` — ok: true, все 10 проверок прошли

Дополнительно исправлены post-Stage-9 баги (коммит `588e2d1`):
- `verify_ui.mjs` — убрана ссылка на удалённый `continueBtn`
- `applyProfile()` — утечка API-ключа при смене профиля (теперь очищается когда `!p.saveKey`)
- README — неверное название библиотеки `docx4js` исправлено на `Mammoth CDN`

---

## A) Drag-and-Drop файлов

### Реализовано

**HTML** (`local_chat_ui.html`):
- `#dropOverlay` — полноэкранный overlay с подсказкой «Перетащите файлы сюда»

**CSS** (`src/styles.css`):
- `.drop-overlay` — фиксированный полупрозрачный overlay, скрыт по умолчанию (`hidden`)
- Удаляет класс `hidden` при драге; `.drop-overlay-text` — крупный текст в центре

**JS** (`src/app.js`):
- `_dragCnt` — счётчик входа курсора (нужен из-за bubble-up `dragleave` в дочерних элементах)
- `_dragHasFiles(e)` — проверяет `e.dataTransfer.types.includes('Files')` (игнорирует текстовый drag)
- `document` `dragenter` — инкрементирует счётчик, показывает overlay на первом входе
- `document` `dragleave` — декрементирует счётчик, скрывает overlay когда счётчик ≤ 0
- `document` `dragover` — вызывает `e.preventDefault()` для разрешения drop
- `document` `drop` — сбрасывает счётчик, скрывает overlay, вызывает `addFiles(e.dataTransfer.files)`
- `dom.dropOverlay` добавлен в `collectDom`

### Критерии приемки

- [x] При перетаскивании файла из ОС появляется полноэкранный overlay
- [x] Overlay исчезает при выходе курсора за пределы браузера
- [x] Overlay исчезает при успешном drop
- [x] Файлы добавляются в `pendingFiles` (те же типы: TXT, MD, JSON, CSV, PDF, DOCX)
- [x] Текстовый drag (выделенный текст) не вызывает overlay
- [x] Drag внутри приложения не вызывает ложных срабатываний (счётчик корректен)

---

## B) Dropdown модели в topbar

### Реализовано

**HTML** (`local_chat_ui.html`):
- `#topModelSelect` — `<select>` в заголовке страницы (вместо `<input>`)

**CSS** (`src/styles.css`):
- `.top-model-select` — компактный `<select>` в topbar, адаптирован под тёмную/светлую тему

**JS** (`src/app.js`):
- `syncTopModelSelect(modelId)` — синхронизирует значение `topModelSelect` из любого изменения `modelInput` или `modelSelect`; если значение ещё не в `<option>`, добавляет его
- `populateTopModelSelect(models, current)` — заполняет `topModelSelect` полным списком после загрузки моделей; сохраняет текущее значение
- `applySettings()` / `applyProfile()` — вызывают `syncTopModelSelect(...)` при восстановлении настроек
- `topModelSelect` `change` — копирует значение в `modelInput`, вызывает `syncModelSelectToInput()`, сохраняет настройки
- `topModelSelect` `mousedown` — если список моделей пуст, вызывает `silentLoadModels()` (тихая загрузка без UI-блокировки)
- `dom.topModelSelect` добавлен в `collectDom`

### Критерии приемки

- [x] Dropdown отображается в заголовке рядом с названием приложения
- [x] Изменение модели в настройках синхронизируется в topbar и наоборот
- [x] После загрузки моделей (`Загрузить модели`) список заполняется в обоих `<select>`
- [x] При первом клике на topbar-dropdown модели загружаются автоматически (silentLoadModels)
- [x] Если модель введена вручную (не из списка), она добавляется в dropdown как отдельный `<option>`

---

## C) Выравнивание метаданных сообщений

### Реализовано

**CSS** (`src/styles.css`):
- `.msg-user .msg-head { justify-content: flex-end }` — «ВЫ · <время>» прижато к правому краю шапки bubble
- `.msg-user .msg-actions { justify-content: flex-end }` — кнопки действий (Copy, Edit, Delete и др.) выровнены по правому краю

**UX**: Сообщения пользователя отображаются симметрично: текст пузырька — справа, метаданные — вверх-справа. Сообщения ассистента не затронуты (роль + модель слева, время справа — как было).

### Критерии приемки

- [x] У user-сообщений «ВЫ · <время>» в правом верхнем углу пузырька
- [x] Кнопки действий у user-сообщений выровнены вправо
- [x] Сообщения ассистента: метаданные не изменились
- [x] На мобильных экранах выравнивание корректно

---

## D) Прочие UX-улучшения (Stage 9 minor)

- **Enter = отправить, Shift+Enter = новая строка** — `keydown` обработчик на `messageInput`; plain Enter без Shift отправляет сообщение
- **Убран «Продолжить» из topbar** — кнопка перенесена на уровень отдельного сообщения (`data-continue-message`); `continueBtn` DOM-id и ссылки удалены из тестов
- **Увеличены отступы между сообщениями** — `.message-group { gap: 1.4rem }`
- **Quick prompts — 3 колонки** при ширине ≥ 721px
- **Иконка пустого состояния** — 66px

---

## Тестирование

```
node tests/smoke.test.mjs
# → { ok: true, domIds: 124, collectDomRefs: 118, jsFiles: 5, ... }

node tools/verify_ui.mjs local_chat_ui.html
# → { ok: true, domIds: 124, collectDomRefs: 118, ... }
```

Все проверки пройдены. Коммиты Stage 9: `a730c0e` (tag: v0.10.0), `588e2d1` (hotfix).
# Stage 9 Verification — Drag-and-Drop, Top Model Select, Message Metadata Polish

**Дата:** 2026-05-07  
**Статус:** ✅ ЗАВЕРШЁН

Все изменения реализованы и проверены автоматическими тестами:
- `node tests/smoke.test.mjs` — ok: true
- `node tools/verify_ui.mjs local_chat_ui.html` — ok: true

---

## A) Drag-and-Drop загрузка файлов

### Реализовано

**HTML** (`local_chat_ui.html`):
- `#dropOverlay` — полноэкранный overlay с пунктирной рамкой: «Перетащите файлы сюда»
- Overlay добавлен последним дочерним элементом `<body>` для z-index 900

**CSS** (`src/styles.css`):
- `.drop-overlay` — `position: fixed; inset: 0; z-index: 900; backdrop-filter: blur(3px)`; по умолчанию скрыт через `.hidden`
- `.drop-overlay-inner` — визуальная рамка с пунктиром, SVG-иконка загрузки, текст

**JS** (`src/app.js`):
- `_dragCnt` — счётчик вложенных `dragenter` / `dragleave` событий для корректного отображения overlay
- `_dragHasFiles(e)` — проверяет `e.dataTransfer.types.includes('Files')` — реагирует только на файлы
- `document.addEventListener('dragenter')` — инкрементирует счётчик, показывает overlay при первом вхождении
- `document.addEventListener('dragleave')` — декрементирует счётчик, скрывает overlay при выходе за пределы страницы
- `document.addEventListener('dragover')` — `e.preventDefault()` для разрешения drop
- `document.addEventListener('drop')` — сбрасывает счётчик, скрывает overlay, передаёт `e.dataTransfer.files` в `addFiles()`

**Регистрация DOM:**
- `dom['dropOverlay']` — добавлен в `collectDom()` наряду с остальными элементами

### Критерии приемки

- [x] При перетаскивании файла на страницу появляется полноэкранный overlay
- [x] Overlay исчезает при отпускании файла (drop) или уходе с области (dragleave)
- [x] Файлы, брошенные через drag-and-drop, попадают в `pendingFiles` так же, как через кнопку скрепки
- [x] Overlay не срабатывает при перетаскивании текста / ссылок (только `Files`)
- [x] Вложенные `dragenter`/`dragleave` (при переходе между дочерними элементами) не мерцают overlay

---

## B) Выпадающий список модели в topbar (Top Model Select)

### Реализовано

**HTML** (`local_chat_ui.html`):
- `<select id="topModelSelect" class="top-model-select">` — заменил `<input type="text">` в `.title-line` topbar
- Начальная опция: `<option value="">— модель —</option>`

**CSS** (`src/styles.css`):
- `.top-model-select` — компактный `height: 30px`, `max-width: 200px`, кастомный `background-image` chevron, `appearance: none`
- Медиазапрос `@media(max-width: 560px)` — `max-width: 100px; min-width: 70px`

**JS** (`src/app.js`):
- `syncTopModelSelect(modelId)` — синхронизирует выбранное значение dropdown; если значение отсутствует в опциях — добавляет его динамически
- `populateTopModelSelect(models, current)` — полностью перезаполняет dropdown после `loadModels()`; если текущий modelId не в списке — дописывает его отдельной опцией
- `applySettings()` — вызывает `syncTopModelSelect` при применении профиля / загрузке настроек
- `applyProfile()` — синхронизирует dropdown при переключении профиля
- `renderModelOptions()` — вызывает `populateTopModelSelect` после загрузки моделей с API
- `syncModelSelectToInput()` — синхронизирует все три элемента: `#modelSelect`, `#modelInput`, `#topModelSelect`
- `dom.topModelSelect.addEventListener('change')` — при выборе из dropdown обновляет `#modelInput`, `#modelSelect`, сохраняет настройки, обновляет topbar-метаданные

### Синхронизация трёх элементов

| Действие пользователя | Результат |
|---|---|
| Выбрал из `#topModelSelect` | Обновляет `#modelInput` + `#modelSelect` + сохраняет настройки |
| Ввёл вручную в `#modelInput` | Обновляет `#topModelSelect` + `#modelSelect` |
| Выбрал из `#modelSelect` (настройки) | Обновляет `#modelInput` + `#topModelSelect` |
| `loadModels()` загрузил список | `populateTopModelSelect()` перезаполняет все dropdown |

### Критерии приемки

- [x] В topbar отображается `<select>` вместо `<input>` для выбора модели
- [x] После нажатия «Загрузить модели» выпадающий список заполняется моделями
- [x] Выбор из topbar dropdown синхронизируется с `#modelInput` в настройках
- [x] Изменение `#modelInput` синхронизируется с topbar dropdown
- [x] При ручном вводе модели, отсутствующей в списке, она добавляется как отдельная опция
- [x] Адаптивная ширина на мобильных экранах

---

## C) Выравнивание метаданных в сообщениях пользователя

### Реализовано

**CSS** (`src/styles.css`) — правила добавлены в конец файла:
- `.msg-user .msg-head { justify-content: flex-end }` — блок «ВЫ <время>» прижат к правому краю
- `.msg-user .msg-head .role { margin-right: 0.5rem }` — небольшой отступ между «ВЫ» и временем
- `.msg-user .msg-head .time { margin-left: 0.5rem }` — зеркальный отступ

### Было / Стало

| | До | После |
|---|---|---|
| Выравнивание `.msg-user .msg-head` | `justify-content: space-between` (из общего правила) | `justify-content: flex-end` — оба элемента прижаты вправо |
| «ВЫ» | Левый край блока | Правый верхний угол сообщения |
| Время | Правый край (разрыв между ВЫ и временем) | Рядом с «ВЫ», без разрыва |
| Ассистент `.msg-head` | Не изменилось | Левый край, без изменений |

### Критерии приемки

- [x] «ВЫ <время>» находятся вместе у правого верхнего края пузыря пользователя
- [x] «Ассистент + модель» остаются у левого верхнего края сообщения ассистента
- [x] Выравнивание не смещает кнопки действий (copy, retry и т.д.)
- [x] Корректно отображается в светлой и тёмной теме
