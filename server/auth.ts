import type { IncomingMessage, ServerResponse } from 'node:http'

import { DEFAULT_STUDIO_STATE } from '../src/data/studio'
import {
  createSessionToken,
  newUser,
  normalizeEmail,
  readStore,
  type UserRecord,
  updateUserState,
  verifyPassword,
  verifySessionToken,
  writeStore,
} from './studio-store'
import { parseCookies, readJsonBody, sendJson, serializeCookie } from './http'

type LoginRequestBody = {
  email?: string
  password?: string
  displayName?: string
}

type StateRequestBody = Partial<typeof DEFAULT_STUDIO_STATE>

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
    const email = normalizeEmail(body.email ?? '')
    const password = body.password ?? ''

    if (!email || !password) {
      sendJson(res, 400, { error: 'Email and password are required.' })
      return
    }

    const store = await readStore()
    const existing = store.users[email]

    let user: UserRecord = existing ?? newUser(email, password, body.displayName)
    if (existing) {
      if (!verifyPassword(password, existing.passwordHash)) {
        sendJson(res, 401, { error: 'Invalid email or password.' })
        return
      }

      const displayName = body.displayName?.trim()
      if (displayName && displayName !== existing.displayName) {
        user = {
          ...existing,
          displayName,
          updatedAt: Date.now(),
        }
        store.users[email] = user
        await writeStore(store)
      }
    } else {
      store.users[email] = user
      await writeStore(store)
    }

    const token = createSessionToken(email)
    res.setHeader('Set-Cookie', sessionCookie(token))
    sendJson(res, 200, {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
      },
      state: user.state,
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
  const email = getSessionEmail(req)
  if (!email) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  const store = await readStore()
  const user = store.users[email]
  if (!user) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  sendJson(res, 200, {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
    },
    state: user.state,
  })
}

export async function handleState(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  const email = getSessionEmail(req)
  if (!email) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  const store = await readStore()
  const user = store.users[email]
  if (!user) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  if (req.method === 'GET') {
    sendJson(res, 200, {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
      },
      state: user.state,
    })
    return
  }

  if (req.method !== 'PUT') {
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }

  const body = (await readJsonBody(req)) as StateRequestBody
  const nextState = {
    ...DEFAULT_STUDIO_STATE,
    ...user.state,
    ...body,
  }

  const updatedUser = updateUserState(user, nextState)
  store.users[email] = updatedUser
  await writeStore(store)

  sendJson(res, 200, {
    user: {
      id: updatedUser.id,
      email: updatedUser.email,
      displayName: updatedUser.displayName,
    },
    state: updatedUser.state,
  })
}

