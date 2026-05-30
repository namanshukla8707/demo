import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'

import {
  createSessionToken,
  verifySessionToken,
} from './studio-store'
import { parseCookies, readJsonBody, sendJson, serializeCookie } from './http'

type LoginRequestBody = {
  email?: string
  password?: string
  displayName?: string
}

type StateRequestBody = {
  activeHostId?: string
  model?: string
  basePrompt?: string
  conversations?: Record<string, unknown>
}

function getSessionEmail(req: IncomingMessage) {
  const cookies = parseCookies(req.headers.cookie)
  const token = cookies.codex_session
  if (!token) {
    return null
  }

  return verifySessionToken(token)?.email ?? null
}

function isProduction() {
  return process.env.NODE_ENV === 'production'
}

function sessionCookie(token: string) {
  return serializeCookie('codex_session', token, {
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 30,
    sameSite: 'Lax',
    secure: isProduction(),
    path: '/',
  })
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

export async function handleHealth(_req: IncomingMessage, res: ServerResponse) {
  sendJson(res, 200, { ok: true })
}

export async function handleLogin(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  try {
    const body = (await readJsonBody(req)) as LoginRequestBody
    const email = body.email?.trim().toLowerCase() ?? ''
    const password = body.password ?? ''
    const displayName = body.displayName?.trim() || email.split('@')[0] || 'User'

    if (!email || !password) {
      sendJson(res, 400, { error: 'Email and password are required.' })
      return
    }

    const user = {
      id: randomUUID(),
      email,
      displayName,
    }
    const token = createSessionToken(user)
    res.setHeader('Set-Cookie', sessionCookie(token))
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

export async function handleLogout(_req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Set-Cookie', clearedSessionCookie())
  sendJson(res, 200, { ok: true })
}

export async function handleMe(req: IncomingMessage, res: ServerResponse) {
  const token = parseCookies(req.headers.cookie).codex_session
  const session = token ? verifySessionToken(token) : null
  if (!session) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  sendJson(res, 200, {
    user: {
      id: session.id,
      email: session.email,
      displayName: session.displayName,
    },
    state: {
      activeHostId: 'ip-172-31-44-95',
      model: 'gpt-5.5',
      basePrompt:
        'Use Codex Studio to manage a host-aware chat. Keep replies concise, concrete, and action-oriented. If a host is selected, tailor the answer to that environment.',
      conversations: {},
    },
  })
}

export async function handleState(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  const token = parseCookies(req.headers.cookie).codex_session
  const session = token ? verifySessionToken(token) : null
  if (!session) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  if (req.method === 'GET') {
    sendJson(res, 200, {
      user: {
        id: session.id,
        email: session.email,
        displayName: session.displayName,
      },
      state: {
        activeHostId: 'ip-172-31-44-95',
        model: 'gpt-5.5',
        basePrompt:
          'Use Codex Studio to manage a host-aware chat. Keep replies concise, concrete, and action-oriented. If a host is selected, tailor the answer to that environment.',
        conversations: {},
      },
    })
    return
  }

  if (req.method !== 'PUT') {
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }

  const body = (await readJsonBody(req)) as StateRequestBody
  const nextState = {
    activeHostId: typeof body.activeHostId === 'string' ? body.activeHostId : 'ip-172-31-44-95',
    model: typeof body.model === 'string' ? body.model : 'gpt-5.5',
    basePrompt:
      typeof body.basePrompt === 'string'
        ? body.basePrompt
        : 'Use Codex Studio to manage a host-aware chat. Keep replies concise, concrete, and action-oriented. If a host is selected, tailor the answer to that environment.',
    conversations: body.conversations && typeof body.conversations === 'object' ? body.conversations : {},
  }

  sendJson(res, 200, {
    user: {
      id: session.id,
      email: session.email,
      displayName: session.displayName,
    },
    state: nextState,
  })
}
