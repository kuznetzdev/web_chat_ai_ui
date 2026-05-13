# Changelog

## Unreleased

### Добавлено

- Документация режимов Chat/Image/Embeddings и provider adapter.

### Уточнено

- OpenAI-compatible чат использует `/chat/completions`; `/responses` не входит в текущую совместимость.
- Image и Embeddings зависят от поддержки `/images/generations` и `/embeddings` выбранным провайдером.

## 0.13.0 — Stage 12-16 local pre-release

Дата: 2026-05-08

### Добавлено

- Документация по Stage 12-16: проверка UX polish, release checklist и известные ограничения.
- UX-стили для модальных окон, командного меню, AI Builder, блоков Thinking/reasoning и карточек файлов.
- Защита от горизонтальной прокрутки для длинных ссылок, кода, имён файлов, source chips и мобильного компоновщика.

### Уточнено

- README и архитектура описывают текущий режим как production-like local pre-release.
- Ограничения CDN, `.doc` и retrieval вынесены в отдельные проверочные пункты.

### Известные ограничения

- Это не production-ready релиз, а локальная pre-release сборка для проверки.
- Разбор PDF/DOCX/XLS зависит от доступности браузерных библиотек из CDN.
- `.doc` поддерживается только в best-effort режиме.
- Retrieval-сценарии агента требуют ручной проверки качества на реальных файлах.
