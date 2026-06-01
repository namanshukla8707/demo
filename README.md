# Codex Studio

Custom web interface for interacting with the local Codex CLI and keeping host-specific chat threads.

## Run

```bash
npm install
npm run dev
```

## Bridge

Run this on the Ubuntu machine that has the Codex CLI installed:

```bash
CODEX_BRIDGE_TOKEN=your_shared_token npm run bridge
```

The bridge listens on `http://0.0.0.0:8787` by default and exposes:

- `GET /health`
- `POST /api/codex/responses`

For a persistent setup on the Ubuntu host, install and enable the `codex-bridge.service`
user unit under `~/.config/systemd/user/` and keep the shared token in
`~/.config/codex-studio/bridge.env`.

## Environment

Set these on your local Ubuntu machine:

- `CODEX_SESSION_SECRET` for signed login cookies
- `CODEX_BRIDGE_TOKEN` optional shared token between Vercel and the Ubuntu bridge
- `CODEX_BIN` optional path to the local Codex binary
- `PORT` optional bridge port, default `8787`
- `HOST` optional bind host, default `0.0.0.0`

Set these on Vercel:

- `CODEX_BRIDGE_URL` pointing at your Ubuntu bridge, for example `http://YOUR_EC2_PUBLIC_IP:8787`
- `CODEX_BRIDGE_TOKEN` matching the Ubuntu bridge token

## Notes

- Sign in with your own app email and password.
- Messages are sent to the local Codex CLI via the Ubuntu bridge.
- Host selection and transcripts sync through `/api/state`.
