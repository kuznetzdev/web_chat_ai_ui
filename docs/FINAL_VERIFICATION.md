# Final Release Audit — 2026-05-15

## Дополнение 0.14.7 — кодовые файлы

- Ручные вложения и библиотека файлов используют общий список текстовых и кодовых форматов из `src/constants.js` и `src/file_parsers.js`.
- Поддержаны современные форматы разработки: `.py`, `.js`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts`, `.cts`, `.vue`, `.svelte`, `.astro`, `.md`, `.json`, `.ipynb`, `.graphql`, `.proto`, `.tf`, `.tfvars`, `.gradle`, `.mk`, `.cmake`, `Dockerfile.*`, `Makefile`, `CMakeLists.txt` и близкие безопасные текстовые файлы.
- Индекс репозитория через сервер по-прежнему читает не расширения как таковые, а безопасные небинарные текстовые файлы внутри разрешённого корня; тесты закрепляют набор популярных кодовых форматов.

## Дополнение 0.14.6 — репозиторий

- `Start Web Chat.vbs` открывает чат сразу без выбора папки при запуске.
- Репозиторий подключается позже через скрытую панель "Репо"; серверный выбор папки защищён loopback, same-origin `Origin` и `X-Web-Chat-Token`.
- Разрешённые корни репозитория сохраняются в `.local/web-chat-roots.json`.
- При запросе к ИИ выполняется автопоиск по активному индексу репозитория, а релевантные `[P*]` добавляются в payload.

## Дополнение 0.14.5 — Windows launcher

- Добавлен пользовательский запуск без терминала: `Start Web Chat.vbs` скрыто запускает PowerShell и открывает локальный адрес `http://127.0.0.1:<порт>/`.
- Добавлена остановка через `Stop Web Chat.vbs`: используется только pid из `.local`, массовое завершение `node.exe` запрещено.
- Проверка релиза дополняется командой `npm run test:windows_launcher`; файлы репозитория по-прежнему доступны только через локальный `server.js`, а не через `file://`.

## Итог

Версия интерфейса: `0.14.7`.

Final Release Audit обновлён 2026-05-15 после расширения поддержки кодовых файлов, перевода подключения репозитория в скрытую панель "Репо", защиты `POST`-маршрутов репозитория и автопоиска `[P*]` перед запросом к ИИ. Проверены README, `docs/architecture.md`, `local_chat_ui.html`, `server.js`, `src/app.js`, `src/file_parsers.js`, `src/core.js`, тестовые и статические маркеры.

Вердикт: релиз готов к локальной pre-release проверке при известных ограничениях ниже. Генерация изображений и векторов зависит от поддержки `/images/generations` и `/embeddings` выбранным провайдером.

## Проверенные области

- Экспорт и импорт JSON/Markdown без сохранения API key.
- Доступность основных иконок, переключателей, командного меню и панели настроек.
- Фокус и закрытие для Markdown preview, settings panel, agent dialog, command menu, file search, compare panel и AI Builder.
- Автозагрузка моделей: сетевой запрос не выполняется без API key.
- Командное меню: активный пункт связан через `aria-activedescendant`.
- Верхняя панель: сжатие и перенос действий на промежуточной ширине около 900-1000 px.
- Режимы модели: Chat отправляет запросы в `/chat/completions`, Image — в `/images/generations`, Embeddings — в `/embeddings`.
- Provider adapter: эвристическое определение возможностей по provider, base URL и model ID, предупреждение для unknown OpenAI-compatible и блокировка известных неподдерживаемых сочетаний.
- Non-chat поведение: retry/edit для Image и Embeddings не переводят результат в чат, а показывают понятное уведомление.
- Документация Stage 6/7 и финального аудита.

## Исправленные несоответствия

- JSON export использует `APP_VERSION` вместо старого значения `0.7.0`.
- `#closePreviewBtn` добавлен в `collectDom` и закрывает предпросмотр Markdown.
- Для `renameTopBtn`, `attachBtn`, `previewToggleBtn`, `sendBtn`, `closePreviewBtn`, `agentDialogCloseBtn` добавлены явные `aria-label`.
- Для `#apiKey` выставлен `autocomplete="off"` без изменения архитектуры формы.
- Закрытая `#settingsPanel` получает `inert` и `aria-hidden`, при открытии фокус ставится внутрь, при закрытии возвращается на открывавший элемент.
- Кастомные `.toggle input[type=checkbox]` получают доступное имя через соседний `.toggle-title`.
- Добавлен видимый фокус для `.toggle input:focus-visible + span`.
- Command menu получил стабильные id вариантов и `aria-activedescendant`.
- Stage 6/7 уточнены как реализованные; chat templates и статистика доступны через командное меню.
- Добавлен `src/provider_adapter.js` с кэшем неподдерживаемых сочетаний по ключу `provider|baseUrl|modelId`.
- UI получил режимы Chat/Image/Embeddings рядом с вводом.
- `/responses` не внедрён: текущий OpenAI-compatible путь для чата — `/chat/completions`.

## Известные ограничения

- Stage 11 in-chat search, KaTeX и расширенный code copy остаются запланированными и не входят в текущий релиз.
- Stage 12 vision, paste/drag изображений и payload `image_url` остаются запланированными и не входят в текущий релиз.
- Image и Embeddings работают только если выбранный провайдер реально поддерживает соответствующий endpoint.
- Интерфейс локален по данным и backend, но Google Fonts может загружать шрифт с внешнего домена, если он не закеширован.
- Разбор PDF/DOCX/XLS зависит от доступности CDN-библиотек и может работать в fallback-режиме.
- `.doc` остаётся best-effort форматом.
- Ошибки CORS и ограничения выбранного OpenAI-compatible provider не устраняются статическим клиентом.

## Проверки

- `npm run verify` — пройдено у code worker.
- `npm run api_compat` — пройдено у code worker.
- `npm run browser_acceptance` — пройдено у code worker.
- `npm test` — пройдено у code worker.
