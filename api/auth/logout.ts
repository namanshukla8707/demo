import type { IncomingMessage, ServerResponse } from 'node:http'

import { sendJson, serializeCookie } from '../../server/http'

function isProduction() {
  return process.env.NODE_ENV === 'production'
}

function clearedSessionCookie() {
  return serializeCookie('codex_session', '', {
    httpOnly: true,
    maxAge: 0,
    sameSite: 'Lax',
    secure: isProduction(),
    path: '/',
  })
}

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Set-Cookie', clearedSessionCookie())
  sendJson(res, 200, { ok: true })
}
