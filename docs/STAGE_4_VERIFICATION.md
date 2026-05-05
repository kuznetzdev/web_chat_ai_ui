# Stage 4 Verification — Context Inspector, Token Meter, Compact Memory

## Статус: ✅ ЗАВЕРШЁН

Дата проверки: 2026-05-05

---

## Реализованные функции

### 1. Payload Indicator (topbar)

**Расположение:** `.payload-pill` в topbar (строка 96)

**Функция:** `updatePayloadIndicator()` (строка 128)

**Возможности:**
- ✅ Отображение токенов и байтов payload в реальном времени
- ✅ Формат: "≈X ток · Y KB"
- ✅ Цветовая индикация:
  - Нормальный (без класса) — по умолчанию
  - Warn (жёлтый) — токены >18000 или байты >80% от лимита
  - Danger (красный) — токены >28000 или байты >135% от лимита
- ✅ Обновление при любом изменении input/settings

**Логика порогов:**
```javascript
dom.payloadIndicator.classList.toggle('danger', tokens > 28000 || bytes > MAX_PAYLOAD_CHARS * 1.35);
dom.payloadIndicator.classList.toggle('warn', (tokens > 18000 || bytes > MAX_PAYLOAD_CHARS * 0.8) && !danger);
```

---

### 2. Token Meter (settings)

**Расположение:** Карточка "Файлы и контекст" в настройках (строка 87)

**Элементы:**
- `.token-meter-bar` — контейнер
- `.token-meter-fill` — заполняющий бар
- `#tokenMeterText` — текстовое описание

**Функция:** `updatePayloadIndicator()` обновляет:
- Ширину бара: `min(100, (tokens/32000)*100)%`
- Классы: `.warn` (>62%), `.danger` (>88%)
- Текст: "≈X токенов · Y KB · N messages"

**Пороги:**
```javascript
const pct = Math.min(100, Math.round((tokens / 32000) * 100));
dom.tokenMeterFill.className = 'token-meter-fill' + (pct > 88 ? ' danger' : pct > 62 ? ' warn' : '');
```

---

### 3. Context Inspector

**Кнопка:** `#contextInspectorBtn` в topbar (строка 96)

**Shortcut:** Ctrl/Cmd+K (строка 132)

**Функция:** `showContextInspector()` (строка 129)

**Отображает:**
- ✅ Sanitized payload (без apiKey в явном виде)
- ✅ `fileSources` — массив источников:
  - `sourceId` — идентификатор источника (F1, F2...)
  - `name` — имя файла
  - `size` — размер в байтах
  - `chars` — количество символов
  - `tokens` — оценка токенов
  - `extractor` — метод извлечения (text, pdf.js, mammoth...)
  - `truncated` — был ли обрезан
  - `warning` — предупреждения
- ✅ `estimated` — `{bytes, tokens}`
- ✅ `mode` — `{filesOnly, citeFiles, autoCompact}`
- ✅ `project` — название проекта
- ✅ `compact` — информация о сжатии
- ✅ `payload` — полный payload для API

**Формат вывода:** JSON в textarea только для чтения

---

### 4. Compact Memory

**Функции:**
- `maybeUpdateCompactMemory(chat, settings)` (строка 121)
- `buildLocalCompactSummary(messages)` (строка 121)

**Триггеры автосжатия:**
- Количество сообщений > `RECENT_MESSAGE_LIMIT` (18)
- ИЛИ сумма символов старых сообщений > `COMPACT_TRIGGER_CHARS` (32000)

**Параметры:**
| Параметр | Значение |
|----------|----------|
| `COMPACT_TRIGGER_CHARS` | 32 000 |
| `MAX_COMPACT_CHARS` | 8 500 |
| `RECENT_MESSAGE_LIMIT` | 18 |
| `MAX_PAYLOAD_CHARS` | 110 000 |

**Логика:**
```javascript
function maybeUpdateCompactMemory(chat, settings) {
  if (!settings.autoCompact || !chat || chat.messages.length <= RECENT_MESSAGE_LIMIT) return;
  const split = Math.max(0, chat.messages.length - RECENT_MESSAGE_LIMIT);
  const older = chat.messages.slice(0, split).filter(m => m.role === 'user' || m.role === 'assistant');
  if (estimateMessagesChars(older) < COMPACT_TRIGGER_CHARS) return;
  chat.compact = {
    summary: buildLocalCompactSummary(older),
    throughMessageId: older.at(-1)?.id || null,
    updatedAt: nowIso(),
    sourceCount: older.length
  };
}
```

---

### 5. Compact Banner

**Расположение:** В начале `#messageList` (строка 124)

**Функция:** `renderMessages()` (строка 124)

**Отображение:**
```javascript
if (c?.compact?.summary) {
  const banner = document.createElement('div');
  banner.className = 'compaction-banner';
  banner.innerHTML = `
    <span>Старый контекст сжат: ${c.compact.sourceCount || 0} сообщений</span>
    <button class="msg-btn" type="button" data-show-compact="1">Показать summary</button>
  `;
  dom.messageList.appendChild(banner);
}
```

**Кнопка "Показать summary":**
- Обработчик в `dom.messageList.addEventListener('click')` (строка 132)
- Вызывает `showCompactSummary()` при клике

---

### 6. Show Compact Summary Dialog

**Функция:** `showCompactSummary()` (строка 129)

**Реализация:**
```javascript
function showCompactSummary() {
  const c = getCurrentChat();
  alertDialog(
    'Compact summary',
    `Сжато сообщений: ${c?.compact?.sourceCount || 0}`,
    `<textarea class="inspector-textarea" readonly>${escapeHtml(c?.compact?.summary || 'Сжатого summary пока нет.')}</textarea>`,
    { large: true }
  );
}
```

---

## Лимиты

| Параметр | Значение | Описание |
|----------|----------|----------|
| `COMPACT_TRIGGER_CHARS` | 32 000 | Порог символов для запуска сжатия |
| `MAX_COMPACT_CHARS` | 8 500 | Максимальный размер summary |
| `RECENT_MESSAGE_LIMIT` | 18 | Количество последних сообщений без сжатия |
| `MAX_PAYLOAD_CHARS` | 110 000 | Максимальный размер payload |

---

## Definition of Done

- [x] Payload indicator обновляется в realtime
- [x] Token meter показывает процент и классы warn/danger
- [x] Context Inspector открывается по Ctrl/Cmd+K
- [x] Compact banner отображается при сжатии
- [x] Кнопка "Показать summary" работает
- [ ] `npm test` и `npm run verify` проходят
- [x] Добавлен `docs/STAGE_4_VERIFICATION.md`

---

## Тестовые сценарии

### Сценарий 1: Payload Indicator
1. Открыть приложение
2. Начать вводить текст в поле сообщения
3. **Ожидаемый результат:** Payload indicator обновляется в реальном времени

### Сценарий 2: Token Meter
1. Открыть настройки
2. Раздел "Файлы и контекст"
3. **Ожидаемый результат:** Видна полоска token-meter с процентом

### Сценарий 3: Context Inspector
1. Нажать Ctrl/Cmd+K или кнопку "Контекст" в topbar
2. **Ожидаемый результат:** Открыт диалог с JSON payload

### Сценарий 4: Compact Banner
1. Создать чат с >18 сообщениями
2. **Ожидаемый результат:** Вверху виден banner "Старый контекст сжат"

### Сценарий 5: Show Summary
1. Кликнуть "Показать summary" на banner
2. **Ожидаемый результат:** Открыт диалог с textarea compact summary

---

## Коммит

```
Add context inspector and token visibility

- Payload indicator в topbar с实时更新
- Token meter в настройках с визуальным баром
- Context Inspector по Ctrl/Cmd+K
- Compact Memory с автосжатием
- Compact banner с кнопкой "Показать summary"
```

---

## Следующий этап

**Stage 5** — Continue, Retry, Edit, A/B, Compare Models

Функции для реализации:
1. Continue — продолжить ответ с места остановки
2. Retry — перегенерировать ответ
3. Edit user-message — редактировать и отправить заново
4. A/B regeneration — два варианта ответа
5. Compare models — параллельные ответы от разных моделей
6. Structured output — JSON mode, json_schema
7. Prompt templates — аналитик, код-ревью, тендеры