# Stage 1 Verification: Core stability gate

## Scope

Stage 1 does not add user-facing product features. It adds a repeatable quality gate for the single-file `local_chat_ui.html` before deeper feature work continues.

## Implemented checks

`npm test` and `npm run verify` now check the local UI file for:

- inline JavaScript syntax;
- duplicate DOM ids;
- `collectDom` references pointing to existing HTML ids;
- forbidden browser storage references: `localStorage` and `sessionStorage`;
- required DOM ids for chats, composer, settings, files, context and model workflow;
- required core functions for payload, request lifecycle, streaming, non-streaming, files, context inspector and export;
- required message and chat action attributes;
- request lifecycle markers such as `AbortController`, `getReader`, `[DONE]`, fallback and `setBusy(false...)`;
- export safety marker showing that API key is not exported directly;
- central payload path markers: `buildPayloadMessages` and `buildPayload`.

## Commands

```bash
npm test
npm run verify
```

## What this stage guarantees

- The main inline script is parseable by Node.
- DOM registry regressions are caught early.
- Accidental use of `localStorage` or `sessionStorage` is caught.
- Core feature blocks cannot be accidentally removed without test failure.
- GitHub Actions runs the same checks on push and pull request.

## What this stage does not guarantee

- It does not perform browser E2E testing.
- It does not call a real OpenAI-compatible API.
- It does not validate visual layout screenshots.
- It does not prove PDF/DOCX extraction quality.
- It does not prove every runtime branch, but it raises the baseline and blocks common structural regressions.

## Next stage

Stage 2 should focus on the chat workspace:

- create chat;
- switch chat;
- rename chat;
- delete chat;
- duplicate chat;
- pin chat;
- fork from message;
- search across titles, messages, file names and extracted file text;
- preserve history and active request isolation across chat switching.
