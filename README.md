# Codex Studio

Custom web interface for interacting with OpenAI models and keeping host-specific chat threads.

## Run

```bash
npm install
npm run dev
```

## Notes

- Enter your OpenAI API key in the sidebar.
- The Vite dev server proxies `/api/openai/responses` to the OpenAI Responses API.
- Host selection and transcripts are stored locally in the browser.
