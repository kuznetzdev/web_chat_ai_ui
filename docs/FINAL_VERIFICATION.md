# Final Release Audit — 2026-05-12

## Итог

Версия интерфейса: `0.13.0`.

Final Release Audit после коммита `Complete stage 6 and 7 features` выполнен 2026-05-12. Проверены README, `docs/PROJECT_PLAN.md`, `docs/STAGE_6_PLUS_PLAN.md`, `local_chat_ui.html`, `src/app.js`, `src/styles.css`, тестовые и статические маркеры.

Вердикт: релиз готов к локальной pre-release проверке при известных ограничениях ниже.

## Проверенные области

- Экспорт и импорт JSON/Markdown без сохранения API key.
- Доступность основных иконок, переключателей, командного меню и панели настроек.
- Фокус и закрытие для Markdown preview, settings panel, agent dialog, command menu, file search, compare panel и AI Builder.
- Автозагрузка моделей: сетевой запрос не выполняется без API key.
- Командное меню: активный пункт связан через `aria-activedescendant`.
- Верхняя панель: сжатие и перенос действий на промежуточной ширине около 900-1000 px.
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

## Известные ограничения

- Stage 11 in-chat search, KaTeX и расширенный code copy остаются запланированными и не входят в текущий релиз.
- Stage 12 vision, paste/drag изображений и payload `image_url` остаются запланированными и не входят в текущий релиз.
- Интерфейс локален по данным и backend, но Google Fonts может загружать шрифт с внешнего домена, если он не закеширован.
- Разбор PDF/DOCX/XLS зависит от доступности CDN-библиотек и может работать в fallback-режиме.
- `.doc` остаётся best-effort форматом.
- Ошибки CORS и ограничения выбранного OpenAI-compatible provider не устраняются статическим клиентом.
