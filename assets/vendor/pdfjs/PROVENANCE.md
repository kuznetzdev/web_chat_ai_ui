# PDF.js 6.5.438

Официальная браузерная сборка Mozilla `pdfjs-dist@6.5.438` без изменений. Исходный выпуск [v6.5.438](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438), коммит `0a41533`.

- [Архив npm](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz)
- Проверенный SHA-512 (SRI) `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`
- SHA-256 `build/pdf.min.mjs` – `3a88402882cfa3e7e72c2c9b5149f52f0f88baf1c5b62aa11a41abdbc2072440`
- SHA-256 `build/pdf.worker.min.mjs` – `1e64c8240e54735ec5913b37acd5134747799cb8c6bb3777c70adbc01232d2aa`

Из архива сохранены два модуля API и worker, таблицы `cmaps/`, `standard_fonts/` и оригинальные лицензии. Таблицы и шрифты нужны для сопоставления кодов символов с текстом. Слой просмотра, движок форм, декодеры изображений и WASM для извлечения текста не используются. Лицензии находятся в `LICENSE`, `cmaps/LICENSE`, `standard_fonts/LICENSE_FOXIT` и `standard_fonts/LICENSE_LIBERATION`.
