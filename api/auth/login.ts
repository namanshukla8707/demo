import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { readJsonBody, sendJson, serializeCookie } from '../../server/http'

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
