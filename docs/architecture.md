# Архитектура Local Chat Adapter AI

## Текущее решение

Приложение остаётся статическим локальным клиентом без backend. Это осознанное ограничение: пользователь может открыть один HTML-файл, подключить любой OpenAI-compatible endpoint и не поднимать сервер.

Начиная со Stage 8 код нормализован на 6 модулей:

| Файл | Ответственность |
|------|----------------|
| `local_chat_ui.html` | HTML-оболочка, DOM, подключение скриптов |
| `src/styles.css` | Все стили, CSS-переменные, responsive |
| `src/constants.js` | Константы, шаблоны, DEFAULT_SETTINGS, DEFAULT_AGENT |
| `src/core.js` | State, DOM-registry, утилиты (uid, clamp, escapeHtml, …) |
| `src/db.js` | IndexedDB v2: stores chats, meta, agents, agentfiles, agentchunks |
| `src/markdown.js` | renderMarkdown, renderInlineMarkdown |
| `src/app.js` | Весь orchestration: UI, HTTP, события, lifecycle |

## Основные области ответственности

- **UI shell**: боковая панель, настройки, чат, модальные окна, топбар.
- **Storage**: IndexedDB для чатов, проектов, профилей, агентов и метаданных.
- **Chat domain**: сообщения, fork, дублирование, закрепление, избранное, edit+resend.
- **Context builder**: system prompt, compact summary, история, файлы, drag-and-drop, оценка payload.
- **API adapter**: `/models`, `/chat/completions`, streaming (SSE), fallback, `response_format`, vision, thinking mode.
- **Export**: JSON и Markdown без сохранения API key в экспорт.
- **AI Builder**: интерактивное создание конфигураций агентов через естественный язык, парсинг JSON ответов, preview и сохранение.
- **Extended features**: File Search (поиск в файлах), Compare Models (сравнение ответов LLM), Project Memory recalculation.

## Почему пока один HTML

Для локального инструмента основной критерий — низкий порог запуска. Сборщик, сервер и зависимости появятся только когда начнут мешать размер файла, тестирование или командная разработка.

## Масштабирование

Следующий архитектурный шаг — разнести код на модули без изменения поведения:

- `src/storage/idb.js` — IndexedDB и миграции.
- `src/domain/chat.js` — операции над чатами и сообщениями.
- `src/domain/context.js` — сбор payload, compact summary, оценка размера.
- `src/api/openai-compatible.js` — адаптер API и нормализация ошибок.
- `src/ui/render.js` — отрисовка списков, сообщений, настроек.
- `src/ui/events.js` — события интерфейса.

После этого можно добавить лёгкую сборку Vite и компонентные тесты, но публичный артефакт по-прежнему должен собираться в статические файлы.

## Stage 10 Компоненты (новое)

### AI Builder (Агент-конструктор)
- **Поток**: пользователь вводит критерии (имя, роль, стиль) → dialogs → LLM-prompt → JSON парсинг → preview → сохранение в IndexedDB
- **Функция**: `openAgentBuilder()` в `src/app.js`
- **Система**: `AGENT_BUILDER_SYSTEM_PROMPT` в `src/constants.js`
- **Профиль**: рекомендуется **LLMops (MWS GPT)** как основной для builder (быстрый, надёжный парсинг JSON)
- **Результат**: новый агент добавляется в список и сохраняется в store `agents`

### Thinking Mode (Режим размышлений)
- **Поддержка**: Claude (Anthropic), DeepSeek-R1, QwQ и совместимые модели
- **Контроль**: Тоггл + настройка бюджета токенов в UI (мин. 1024)
- **Payload**: передача `thinking: {type: 'enabled', budget_tokens: N}`
- **Стриминг**: выделение `delta.reasoning_content` / `delta.thinking` в отдельный буфер
- **Non-stream**: извлечение из `message.reasoning_content` / `message.thinking`
- **Rendering**: сворачиваемый блок перед основным ответом, пульс-анимация во время генерации
- **Storage**: persisted в message.thinking и восстанавливается из IndexedDB

### Server.js — Production Mode
- **Цель**: отключение браузер-кэша для свежести кода и assets
- **Headers**: Cache-Control: no-store, no-cache, must-revalidate, max-age=0; Pragma: no-cache; Expires: 0
- **Зачем**: исключение baggy cache hits при обновлении функций (как было с AI Builder)
- **Использование**: `node server.js` вместо простого python -m http.server или npm serve

## Риски и меры

- Квоты IndexedDB различаются по браузерам. Нужно сохранять graceful fallback и показывать понятную ошибку при переполнении.
- CORS зависит от провайдера API. Для рабочих endpoint нужен reverse proxy или сервер с CORS-заголовками.
- Structured Output поддерживается не всеми OpenAI-compatible API. Ошибка должна быть видимой, без тихого fallback на свободный текст.
- Compare models увеличивает стоимость и время ответа. Поэтому режим выключен по умолчанию и работает без streaming.
- Изображения (Stage 12) в base64 могут значительно раздуть payload и IndexedDB. Нужен лимит и предупреждение.

## Ближайшие улучшения (Stages 11–13)

- **Stage 11**: In-chat поиск с подсветкой (`Ctrl+F`), keyboard navigation (j/k), расширенный Command Menu.
- **Stage 12**: Syntax highlighting (highlight.js minimal), KaTeX для формул, улучшенный code copy («✓ Скопировано»).
- **Stage 13**: Поддержка изображений — drag-and-drop, paste, base64 → vision API, lightbox-просмотр.
