# README_TECH

Техническая документация для разработчика Local Chat Adapter AI.

Текущая версия интерфейса: `0.13.10`.

## Архитектурная модель

Проект устроен как single-page app без сборки. Точка входа - `local_chat_ui.html`, стили - `src/styles.css`, логика разбита на браузерные скрипты из `src/`. Скрипты подключаются обычными `<script src="...">` в фиксированном порядке, поэтому каждый модуль публикует нужные функции в `window.LocalChatAI` или в глобальную область страницы.

```mermaid
flowchart LR
  HTML[local_chat_ui.html] --> APP[src/app.js]
  HTML --> CSS[src/styles.css]
  APP --> CORE[src/core.js]
  APP --> DB[src/db.js]
  APP --> PARSERS[src/file_parsers.js]
  APP --> RETRIEVAL[src/retrieval.js]
  APP --> PROVIDER[src/provider_adapter.js]
  APP --> MARKDOWN[src/markdown.js]
  DB --> IDB[(IndexedDB)]
  APP --> API[OpenAI-compatible API]
```

`server.js` нужен только для локальной статической раздачи. Он не является backend приложения: не проксирует запросы к моделям, не хранит API key, не принимает пользовательские данные.

## Ключевые файлы

| Файл | Ответственность |
| --- | --- |
| `local_chat_ui.html` | DOM-каркас, модальные окна, настройки, панель чата, composer, библиотека файлов, compare dialog, lightbox |
| `src/styles.css` | адаптивная вёрстка, состояния модальных окон, карточки сообщений, file registry, compare panel, image preview |
| `src/constants.js` | версия, имена IndexedDB stores, лимиты, встроенные профили, шаблоны, настройки по умолчанию, agent config |
| `src/core.js` | общие функции, классификация ошибок API, thinking policy, разбор `<agent-config>`, очистка секретов |
| `src/db.js` | IndexedDB, сохранение meta/chats/agents/files, экспорт и импорт workspace, recovery при сбое |
| `src/markdown.js` | безопасный рендер Markdown и вспомогательные действия для артефактов |
| `src/file_parsers.js` | извлечение текста из файлов, лимиты, предупреждения, normalizing metadata |
| `src/retrieval.js` | чанки файлов агента, отбор источников и форматирование retrieval-контекста |
| `src/provider_adapter.js` | определение provider, capabilities, payload для image/embeddings, разбор ответов |
| `src/app.js` | состояние UI, события, отправка запросов, чаты, проекты, файлы, compare, lightbox, AI Builder |
| `tools/verify_ui.mjs` | статическая проверка DOM, порядка скриптов, маркеров версии и запрещённого storage |
| `tests/*.test.mjs` | модульные, статические и браузерные проверки |

## Загрузка приложения

Порядок скриптов проверяется тестами и должен оставаться таким:

```html
src/constants.js
src/core.js
src/db.js
src/markdown.js
src/file_parsers.js
src/retrieval.js
src/provider_adapter.js
src/app.js
```

Причина простая: проект не использует сборщик и `import`. Поздние скрипты опираются на функции и константы, созданные ранними скриптами.

## Состояние

Главный объект состояния находится в `src/app.js` как `state`. В нём лежат:

- настройки текущей модели и provider;
- список чатов и текущий чат;
- проекты, фильтры и память проектов;
- профили подключений;
- локальные агенты;
- pending-файлы текущего сообщения;
- сохранённый реестр файлов;
- список моделей;
- тема интерфейса;
- состояние compare dialog;
- состояние текущего запроса и `AbortController`;
- состояние command menu, edit mode и отложенного сохранения.

Состояние отражается в DOM через функции `renderAll`, `renderChatList`, `renderMessages`, `renderProjects`, `renderFileRegistry`, `renderComparePanel` и другие узкие render-функции.

## Хранилище

Основное постоянное хранилище - IndexedDB:

- база: `web-chat-ai-ui-v4`;
- версия схемы: `3`;
- stores: `chats`, `meta`, `agents`, `agentfiles`, `agentchunks`, `files`.

`meta` хранит настройки, профили, проекты, активные фильтры, тему, выбранного агента, память проектов и параметры compact summary. Чаты сохраняются отдельно в `chats`, чтобы не перезаписывать весь workspace при каждом изменении сообщения.

`localStorage` и `sessionStorage` не используются. Это закреплено в `tools/verify_ui.mjs` и `tests/stage10.test.mjs`.

Если IndexedDB не открылась, `openDb` возвращает ошибку с причиной: нет поддержки, `blocked` или таймаут. `initStorage` переводит приложение в memory-only режим, показывает предупреждение и создаёт пустой чат. Такой режим нужен для восстановления работоспособности интерфейса, но не гарантирует сохранение после перезагрузки.

## Секреты и экспорт

API key хранится только в runtime-настройках и в профиле, если пользователь явно включил `saveKey`. Перед сохранением и экспортом применяются:

- `sanitizeSettingsForStorage`;
- `sanitizeProfilesForStorage`;
- `redactWorkspaceSecrets`;
- `stripSecretFields`.

Экспорт чата и workspace включает признак `apiKey.configured`, но не включает сам ключ. Это обязательный контракт безопасности.

## File registry и вложения

Есть два разных уровня работы с файлами:

- pending attachments - файлы, прикреплённые к текущему сообщению или уже сохранённые в сообщении;
- file registry - сохранённая библиотека нормализованных файлов в IndexedDB store `files`.

`normalizeFileRecord` приводит запись к стабильному виду: id, имя, тип, размер, текст, extractor, warning, `deletedAt` и служебные даты. `addFilesToRegistry` добавляет новые записи, `activeRegistryFiles` скрывает мягко удалённые, `addRegistryFileToPending` повторно прикрепляет файл без повторного чтения с диска.

Удаление файла из pending или сообщения отвязывает конкретный снимок. Удаление в библиотеке ставит `deletedAt`, чтобы запись исчезла из активного поиска и списка.

Источники для модели собираются через `collectFileSources` и форматируются как блоки с `[F1]`, `[F2]`. При включённом `filesOnly` payload строится так, чтобы пользовательский вопрос обрабатывался в контексте файлов.

## Разбор файлов

`src/file_parsers.js` работает в браузере и возвращает нормализованный результат:

- `text` - извлечённый текст;
- `warning` - предупреждение о fallback, лимите или неполном разборе;
- `truncated` - признак обрезки;
- `extractor` - способ извлечения;
- `metadata` - дополнительные сведения.

Лимиты задаются в `src/constants.js`: `MAX_FILE_CHARS`, `MAX_TOTAL_FILE_CHARS`, `MAX_FILES`, `MAX_PAYLOAD_CHARS`. Их нельзя менять без проверки payload и браузерных тестов.

PDF, DOCX и таблицы могут зависеть от браузерных библиотек. Если библиотека недоступна, parser обязан вернуть предупреждение, а не выдуманный текст.

## Image preview и lightbox

Результаты `/images/generations` нормализуются в `provider_adapter.parseImageGenerationResponse`: URL или `b64_json` превращается в `src`. `src/app.js` рендерит компактную сетку `.message-image-preview` в сообщении.

Клик по элементу с `data-image-preview-src` открывает lightbox:

- backdrop: `imageLightboxBackdrop`;
- изображение: `imageLightboxImage`;
- заголовок: `imageLightboxTitle`;
- закрытие по кнопке, backdrop и общим обработчикам модальных окон.

Тест `browser_acceptance.test.mjs` проверяет, что миниатюры не раздувают чат, имеют доступные подписи и открываются в полноразмерном просмотре.

## Provider и capability detection

`src/provider_adapter.js` определяет provider по `Base URL`:

- `openai` для `api.openai.com/v1`;
- `openrouter` для `openrouter.ai/api/v1`;
- `local` для `localhost`, `127.0.0.1`, `[::1]` с `/v1`;
- `compatible` для остальных endpoint.

`inferModelCapabilities` оценивает модель: chat, image, embeddings, reasoning. `operationSupport` решает, можно ли отправить выбранный режим. Для неизвестных OpenAI-compatible endpoint используется осторожное разрешение с предупреждением; для известных несовместимых сочетаний отправка блокируется.

Маршруты задаются в `src/app.js`:

- chat: `/chat/completions`;
- images: `/images/generations`;
- embeddings: `/embeddings`.

Ошибки API уточняют локальное знание о неподдерживаемых режимах. Для thinking используется отдельная политика в `src/core.js`: `thinkingPayloadPolicy`, `classifyApiError`, локальная отметка `thinking_unsupported`.

## Compare models

Compare mode читает базовую модель из `modelInput` и дополнительные модели из `compareModels`. Запросы выполняются без streaming, потому что результаты нужно показать рядом и синхронизировать. `renderComparePanel` строит колонки, поддерживает сворачивание, копирование, перенос ответа в чат и синхронную прокрутку.

Риск: каждый выбранный model id означает отдельный API-запрос и отдельную стоимость у provider.

## Context builder

Центральный путь сборки запроса находится в `buildPayloadMessages` и `buildPayload`:

1. system prompt, если он включён;
2. project context, если включён для чата;
3. compact summary, если есть и режим не files-only;
4. источники файлов и retrieval-источники агента;
5. последние сообщения чата;
6. draft-сообщение пользователя.

Context Inspector использует тот же путь, поэтому его вывод можно применять для проверки фактического payload перед отправкой.

Ручное `manualCompactContext` не удаляет `chat.messages`: оно обновляет `chat.compact`, а старые сообщения исключаются из следующего payload через `throughMessageId`. `buildCompactSource` отправляет модели только очищенный текст, роли, даты и метаданные файлов без полного текста вложений, base64 и `data:image`; после уже успешного сжатия он берёт только новую сжимаемую часть после предыдущего `throughMessageId`, оставляя последние `RECENT_MESSAGE_LIMIT` сообщений полными. Перед записью summary код считает `chat.compact.metrics.beforeTokens/beforeBytes` и `afterTokens/afterBytes` через реальный `buildPayload`; если `afterTokens >= beforeTokens`, LLM-summary не применяется молча и включается локальный fallback/trim либо предупреждение.

`getCompactState` классифицирует текущий контекст как `safe`, `can-compact` или `recommended`. Базовый бюджет берётся из метаданных модели, если они доступны, иначе используется 32k токенов. Ручное сжатие разрешается при >= 35% бюджета или >= 1200 новых сжимаемых токенов после предыдущего compact; статус `recommended` включается при >= 70% бюджета или >= 4000 новых сжимаемых токенов. Эти пороги не агрессивные: 35% даёт возможность заранее убрать старый хвост, а 70% оставляет запас под ответ модели и служебные инструкции.

## AI Builder и агенты

Агент - локальная конфигурация: имя, system prompt, generation params, режимы, retrieval, retry policy, output style и файлы. Конфиг хранится в IndexedDB и не должен содержать API key.

AI Builder отправляет служебный чат с `AGENT_BUILDER_SYSTEM_PROMPT`, ждёт блок `<agent-config>`, разбирает JSON через `parseAgentConfigBlock`, проверяет через `validateAgentConfig` и открывает редактор агента с подготовленными полями.

## Тесты и команды

```powershell
npm.cmd run verify
npm.cmd run test:stage10
npm.cmd test
```

Основные группы проверок:

- `verify` - порядок скриптов, DOM ids, синтаксис JS, запрет `localStorage`/`sessionStorage`, маркеры версии;
- `test:stage10` - статические маркеры ключевых функций, DOM и endpoint;
- `test:file_parsers` - расширения, fallback и лимиты разбора файлов;
- `test:api_compat` - provider detection, thinking policy, payload;
- `test:storage_migration` - IndexedDB schema, blocked fallback, очистка секретов;
- `test:browser_acceptance` - реальный браузерный сценарий, если найден Chromium-compatible executable.

## Release workflow

Проект использует semver-подход для интерфейса:

- patch - исправления, документационные релизы, уточнение поведения без изменения формата данных;
- minor - новые пользовательские функции или расширение возможностей;
- major - несовместимые изменения хранилища, API-контрактов или пользовательских данных.

При релизе нужно синхронизировать:

- `package.json.version`;
- `src/constants.js APP_VERSION`;
- `README.md`;
- `README_TECH.md`;
- `CHANGELOG.md`;
- проверочные маркеры в `tools/verify_ui.mjs` и `tests/stage10.test.mjs`;
- явные assert версии в тестах.

Для документационного релиза `0.13.7` код поведения не менялся, но patch оправдан: лицензия, README, technical README и changelog меняют публичный контракт использования. Версия `0.13.8` добавляет ИИ-сжатие текущего compact context без удаления истории. Версия `0.13.9` добавляет метрики реального сжатия, статус выполнения и защиту от summary, которое увеличивает следующий payload. Версия `0.13.10` добавляет политику повторного сжатия и рекомендации `safe/can-compact/recommended`.

## Лицензирование

Проект не распространяется под OSI/open-source лицензией. Условия в `LICENSE` разрешают бесплатное использование, копирование, изменение и распространение только для личных, образовательных, исследовательских и внутренних некоммерческих задач. Коммерческое использование требует отдельного письменного разрешения правообладателя.
