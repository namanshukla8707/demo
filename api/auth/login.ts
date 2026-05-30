import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

type LoginRequestBody = {
  email?: string
  password?: string
  displayName?: string
}

type SessionPayload = {
  id: string
  email: string
  displayName: string
}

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

async function readJsonBody(req: IncomingMessage & { body?: unknown }) {
  if (typeof req.body === 'string') {
    return JSON.parse(req.body || '{}') as unknown
  }

  if (req.body && typeof req.body === 'object') {
    return req.body
  }

  return await new Promise<unknown>((resolve, reject) => {
    const chunks: Buffer[] = []

    req.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch (error) {
        reject(error)
      }
    })

    req.on('error', reject)
  })
}

function isProduction() {
  return process.env.NODE_ENV === 'production'
}

function sessionCookie(payload: SessionPayload) {
  return serializeCookie('codex_session', JSON.stringify(payload), {
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 30,
    sameSite: 'Lax',
    secure: isProduction(),
    path: '/',
  })
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  try {
    const body = (await readJsonBody(req)) as LoginRequestBody
    const email = body.email?.trim().toLowerCase() ?? ''
    const password = body.password ?? ''
    const displayName = body.displayName?.trim() || email.split('@')[0] || 'User'

    if (!email || !password) {
      sendJson(res, 400, { error: 'Email and password are required.' })
      return
    }

    const user: SessionPayload = {
      id: randomUUID(),
      email,
      displayName,
    }

    res.setHeader('Set-Cookie', sessionCookie(user))
    sendJson(res, 200, {
      user,
      state: {
        activeHostId: 'ip-172-31-44-95',
        model: 'gpt-5.5',
        basePrompt:
          'Use Codex Studio to manage a host-aware chat. Keep replies concise, concrete, and action-oriented. If a host is selected, tailor the answer to that environment.',
        conversations: {},
      },
    })
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : 'Login failed.',
    })
  }
}
