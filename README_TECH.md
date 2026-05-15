# README_TECH

Техническая документация для разработчика Local Chat Adapter AI.

Текущая версия интерфейса: `0.14.6`.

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

`server.js` нужен для локальной статической раздачи и, начиная с релиза `0.14.0`, для доступа к файлам репозитория из allowlist корней `WEB_CHAT_PROJECT_ROOTS`. В `0.14.6` Windows-запускатель двойным кликом открывает чат сразу, а репозиторий подключается позже через скрытую панель "Репо". Все `POST`-действия с репозиторием доступны только с loopback-адреса, требуют same-origin `Origin`, `Content-Type: application/json` и служебный `X-Web-Chat-Token`; выбранные корни сохраняются в `.local/web-chat-roots.json`, но `.local` закрыта для статической раздачи. Сервер не проксирует запросы к моделям, не хранит API key и не должен принимать секреты как входные данные.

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
| `server.js` | локальная HTTP-раздача приложения и файлов репозитория из разрешённых корней с проверкой путей |
| `Start Web Chat.vbs`, `Stop Web Chat.vbs` | Windows-запуск и остановка без видимого терминала |
| `tools/start-web-chat.ps1`, `tools/stop-web-chat.ps1` | запуск без выбора папки при старте, свободный порт, запуск/остановка `node server.js`, pid/url/log files в `.local` |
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
- состояние текущих запросов по чатам и их `AbortController`;
- состояние command menu, edit mode и отложенного сохранения.

Состояние отражается в DOM через функции `renderAll`, `renderChatList`, `renderMessages`, `renderProjects`, `renderFileRegistry`, `renderComparePanel` и другие узкие render-функции.

## Per-chat runtime запросов

Runtime активных запросов хранится в `activeRequests: Map<chatId, RequestRuntime>`. Запись создаётся через `beginAssistantRequest` и содержит:

- `requestId` - одноразовый идентификатор конкретного запроса;
- `controller` - `AbortController` только этого запроса;
- `assistantId` - сообщение ассистента, которое обновляется стримом;
- `phase`, `startedAt`, `settingsSnapshot`, `operationMode`;
- `aborting` - признак, что пользователь уже нажал Stop.

Все завершающие ветки используют `finishAssistantRequest(chatId, requestId)` и удаляют запись только при совпадении `requestId`. Это защищает сценарий "остановить старый запрос и сразу отправить новый в тот же чат": поздний `finally` старого запроса не может стереть runtime нового.

`stopGeneration()` берёт только `state.currentChatId` и вызывает `stopAssistantRequest(chatId)`. Остановка помечает текущую запись как `aborting`, вызывает `controller.abort()` и не трогает запросы других чатов. Список чатов получает состояние из `activeRequests`, `state.compactStatus` и последней ошибки чата.

Streaming обновляет сообщения через `updateStreamingMessage(chatId, assistantId, ...)`. Если чат не активен, DOM текущего чата не перерисовывается, но сообщение нужного чата обновляется в памяти и ставится в очередь сохранения `schedulePersist(chatId)`. Финальное сохранение также выполняется для живого чата по его `chatId`.

Удаление чата с активным запросом сначала вызывает `stopAssistantRequest(id)`, затем удаляет чат из `state.chats` и IndexedDB. Поздний ответ или `finally` проверяет `getChat(chatId)` и `requestId`; если чата уже нет, результат не применяется и чат не создаётся заново.

Compact context использует отдельные `state.compactingChats` и `state.compactStatus`, поэтому сжатие одного чата не блокирует composer другого. Compare state остаётся общим (`state.compareUi`), поэтому одновременное compare в нескольких чатах запрещено до отдельного per-chat compare redesign.

## Хранилище

Основное постоянное хранилище - IndexedDB:

- база: `web-chat-ai-ui-v4`;
- версия схемы: `3`;
- stores: `chats`, `meta`, `agents`, `agentfiles`, `agentchunks`, `files`.

`meta` хранит настройки, профили, проекты, активные фильтры, тему, выбранного агента, память проектов и параметры compact summary. Чаты сохраняются отдельно в `chats`, чтобы не перезаписывать весь workspace при каждом изменении сообщения.

`localStorage` и `sessionStorage` не используются. Это закреплено в `tools/verify_ui.mjs` и `tests/stage10.test.mjs`.

Если IndexedDB не открылась, `openDb` возвращает ошибку с причиной: нет поддержки, `blocked` или таймаут. `initStorage` переводит приложение в memory-only режим, показывает предупреждение и создаёт пустой чат. Такой режим нужен для восстановления работоспособности интерфейса, но не гарантирует сохранение после перезагрузки.

## Сервер репозитория

Файлы репозитория обслуживаются через `server.js`, но только при явном allowlist корней:

Для обычного Windows-запуска используйте `Start Web Chat.vbs`: он скрыто запускает PowerShell с `-NoProfile -ExecutionPolicy Bypass -STA`, выбирает свободный `PORT` начиная с `4173`, записывает pid/url/log files в `.local` и сразу открывает `http://127.0.0.1:<порт>/`. Папка репозитория выбирается позже из панели "Репо" через защищённый серверный маршрут.

```powershell
$env:WEB_CHAT_PROJECT_ROOTS="C:\work\project-a;D:\docs"
npm run serve
```

Контракт сервера:

- корни задаются переменной окружения `WEB_CHAT_PROJECT_ROOTS` и дополняются сохранёнными корнями из `.local/web-chat-roots.json`;
- разрешённые корни можно получить через `GET /api/project-roots`;
- новый корень можно выбрать через `POST /api/project-roots/select`;
- индекс строится через `POST /api/project-index`, поиск - через `POST /api/project-search`;
- все три `POST`-маршрута принимают только loopback-запросы с same-origin `Origin`, `Content-Type: application/json` и `X-Web-Chat-Token`;
- каждый запрошенный путь нормализуется и должен остаться внутри одного из разрешённых корней;
- `..`, нулевые байты, абсолютные подстановки и выход за пределы корня должны блокироваться;
- статические файлы приложения продолжают раздаваться с no-cache и корректными MIME-типами;
- сервер не проксирует LLM API, не читает API key из браузера и не записывает пользовательские чаты.

Для безопасности нельзя добавлять в allowlist слишком широкие директории: домашний каталог целиком, системные папки, папки с `.env`, приватными ключами, дампами баз, журналами с токенами и другими секретами. Текущий сервер пропускает `.env*`, приватные ключи, `.pem`, `.key`, `.p12`, `.pfx`, бинарные файлы, файлы с признаками секретов в содержимом и файлы больше 512 KiB.

Индекс репозитория - вспомогательная структура для поиска и отбора текстовых источников. В интерфейсе он находится в дополнительной панели, которая по умолчанию закрыта и открывается кнопкой "Репо" в панели инструментов поля ввода; кнопка показывает счётчик выбранных `[P*]` или короткий статус активного индекса. При отправке chat-запроса приложение автоматически выполняет поиск по активному индексу репозитория и добавляет релевантные `[P*]` в payload. Индекс не является архивом репозитория, не гарантирует индексацию каждого файла и может пропускать бинарные, временные, слишком крупные или запрещённые записи. Текущие верхние границы индекса: 1000 файлов, 2000 фрагментов, до 80 строк и 6000 символов на фрагмент; поиск возвращает до 100 фрагментов.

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

Источники для модели собираются с разделением пространств имён:

- `[F1]`, `[F2]` - вложения сообщения и записи file registry;
- `[A1]`, `[A2]` - retrieval-источники локального агента;
- `[P1]`, `[P2]` - фрагменты репозитория, выбранные из разрешённых корней `WEB_CHAT_PROJECT_ROOTS` или `.local/web-chat-roots.json`.

При включённом `filesOnly` payload строится так, чтобы пользовательский вопрос обрабатывался в контексте доступных файловых источников. Маркеры источников стабильны внутри конкретного payload, но не должны трактоваться как постоянные идентификаторы файлов между разными запросами.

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
5. источники репозитория `[P*]`, если они разрешены сервером, выбраны вручную или найдены автоматическим поиском перед текущим запросом;
6. последние сообщения чата;
7. draft-сообщение пользователя.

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
- `test:windows_launcher` - VBS/PowerShell запускатели, hidden PowerShell, отсутствие выбора папки при старте, pid/url/log files и отсутствие массового убийства `node.exe`;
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
- проверочные маркеры в `tools/verify_ui.mjs`, `tests/stage10.test.mjs` и `tests/windows_launcher.test.mjs`;
- явные assert версии в тестах.

Для документационного релиза `0.13.7` код поведения не менялся, но patch оправдан: лицензия, README, technical README и changelog меняют публичный контракт использования. Версия `0.13.8` добавляет ИИ-сжатие текущего compact context без удаления истории. Версия `0.13.9` добавляет метрики реального сжатия, статус выполнения и защиту от summary, которое увеличивает следующий payload. Версия `0.13.10` добавляет политику повторного сжатия и рекомендации `safe/can-compact/recommended`. Версия `0.13.11` добавляет per-chat runtime, параллельные запросы в разных чатах и защиту `requestId` от гонок cleanup. Версия `0.14.0` закрепляет независимые чаты как публичный контракт и добавляет файлы репозитория через `server.js`, allowlist корней `WEB_CHAT_PROJECT_ROOTS`, источники `[F]/[A]/[P]` и ограничения по секретам, крупным файлам и индексу. Версия `0.14.1` закрывает ревью-находки по статической раздаче секретов, symlink/junction, сигнатурам секретов и лимиту обхода дерева. Версия `0.14.2` переводит обход каталога репозитория на пошаговое чтение и блокирует голые токены `sk-*`, `github_pat_*`, `npm_*` и похожие ключи. Версия `0.14.3` переносит файлы репозитория в скрытую per-chat панель, открываемую кнопкой "Репо". Версия `0.14.4` добавляет отдельную диагностику недоступного `/api/project-index`. Версия `0.14.5` добавляет Windows-запуск двойным кликом, выбор папки репозитория через системный диалог и безопасную pid-остановку локального сервера. Версия `0.14.6` открывает чат сразу после Windows-запуска, переносит подключение репозитория в панель "Репо", защищает `POST`-маршруты репозитория loopback/same-origin/token, закрывает `.local` от статической раздачи и добавляет автопоиск `[P*]` перед запросом к ИИ.

## Лицензирование

Проект не распространяется под OSI/open-source лицензией. Условия в `LICENSE` разрешают бесплатное использование, копирование, изменение и распространение только для личных, образовательных, исследовательских и внутренних некоммерческих задач. Коммерческое использование требует отдельного письменного разрешения правообладателя.
