import type { IncomingMessage, ServerResponse } from 'node:http'

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function serializeCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean
    maxAge?: number
    path?: string
    sameSite?: 'Lax' | 'Strict' | 'None'
    secure?: boolean
  } = {},
) {
  const segments = [`${name}=${encodeURIComponent(value)}`]
  segments.push(`Path=${options.path ?? '/'}`)

  if (typeof options.maxAge === 'number') {
    segments.push(`Max-Age=${Math.floor(options.maxAge)}`)
  }

  if (options.httpOnly !== false) {
    segments.push('HttpOnly')
  }

  if (options.sameSite) {
    segments.push(`SameSite=${options.sameSite}`)
  }

  if (options.secure) {
    segments.push('Secure')
  }

  return segments.join('; ')
}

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
