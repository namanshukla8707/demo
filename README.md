# Codex Studio

Custom web interface for interacting with OpenAI models and keeping host-specific chat threads.

## Run

```bash
npm install
npm run dev
```

## Environment

Set these on your local machine or in Vercel:

- `OPENAI_API_KEY` for server-side model calls
- `CODEX_SESSION_SECRET` for signed login cookies
- `CODEX_STUDIO_STORE_PATH` optional local JSON store path

## Notes

- Sign in with your own app email and password.
- OpenAI access is server-side only; the browser never sends an API key.
- Host selection and transcripts sync through `/api/state`.
