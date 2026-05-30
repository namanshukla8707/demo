# Codex Studio

Custom web interface for interacting with the local Codex CLI and keeping host-specific chat threads.

## Run

```bash
npm install
npm run dev
```

## Environment

Set these on your local Ubuntu machine:

- `CODEX_SESSION_SECRET` for signed login cookies
- `CODEX_STUDIO_STORE_PATH` optional local JSON store path
- `OPENAI_API_KEY` is no longer required for this mode

## Notes

- Sign in with your own app email and password.
- Messages are sent to the local Codex CLI via `/api/codex/responses`.
- Host selection and transcripts sync through `/api/state`.
