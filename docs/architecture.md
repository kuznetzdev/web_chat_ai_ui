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
- **API adapter**: `/models`, `/chat/completions`, streaming (SSE), fallback, `response_format`, vision.
- **Export**: JSON и Markdown без сохранения API key в экспорт.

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

## Риски и меры

- Квоты IndexedDB различаются по браузерам. Нужно сохранять graceful fallback и показывать понятную ошибку при переполнении.
- CORS зависит от провайдера API. Для рабочих endpoint нужен reverse proxy или сервер с CORS-заголовками.
- Structured Output поддерживается не всеми OpenAI-compatible API. Ошибка должна быть видимой, без тихого fallback на свободный текст.
- Compare models увеличивает стоимость и время ответа. Поэтому режим выключен по умолчанию и работает без streaming.
- Изображения (Stage 12) в base64 могут значительно раздуть payload и IndexedDB. Нужен лимит и предупреждение.

## Ближайшие улучшения (Stages 10–12)

- **Stage 10**: In-chat поиск с подсветкой (`Ctrl+F`), keyboard navigation (j/k), расширенный Command Menu.
- **Stage 11**: Syntax highlighting (highlight.js minimal), KaTeX для формул, улучшенный code copy («✓ Скопировано»).
- **Stage 12**: Поддержка изображений — drag-and-drop, paste, base64 → vision API, lightbox-просмотр.
