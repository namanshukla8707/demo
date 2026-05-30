import type { IncomingMessage, ServerResponse } from 'node:http'

import { DEFAULT_STUDIO_STATE, type StudioState } from '../src/data/studio'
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

type ChatMessage = {
  role: 'user' | 'assistant'
  content: string
}

type OpenAiRequestBody = {
  model?: string
  prompt?: string
  messages?: ChatMessage[]
}

type LoginRequestBody = {
  email?: string
  password?: string
  displayName?: string
}

type StateRequestBody = Partial<StudioState>

function extractText(payload: any): string {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim()
  }

  const parts: string[] = []
  const output = Array.isArray(payload?.output) ? payload.output : []

  for (const item of output) {
    const content = Array.isArray(item?.content) ? item.content : []
    for (const part of content) {
      if (typeof part?.text === 'string' && part.text.trim()) {
        parts.push(part.text.trim())
      }
    }
  }

  return parts.join('\n\n').trim()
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
    const email = normalizeEmail(body.email ?? '')
    const password = body.password ?? ''

    if (!email || !password) {
      sendJson(res, 400, { error: 'Email and password are required.' })
      return
    }

    const store = await readStore()
    const existing = store.users[email]

    let user: UserRecord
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
      user = newUser(email, password, body.displayName)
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

export async function handleOpenAiResponse(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  const email = getSessionEmail(req)
  if (!email) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) {
    sendJson(res, 500, { error: 'Missing OPENAI_API_KEY on the server.' })
    return
  }

  try {
    const body = (await readJsonBody(req)) as OpenAiRequestBody
    if (!body.model?.trim()) {
      sendJson(res, 400, { error: 'Missing model.' })
      return
    }

    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      sendJson(res, 400, { error: 'Missing messages.' })
      return
    }

    const input = body.messages.map((message) => ({
      role: message.role,
      content: [{ type: 'input_text', text: message.content }],
    }))

    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: body.model.trim(),
        instructions: typeof body.prompt === 'string' ? body.prompt : '',
        input,
      }),
    })

    const data = await response.json()

    if (!response.ok) {
      sendJson(res, response.status, {
        error: data?.error?.message ?? data?.message ?? 'OpenAI request failed.',
      })
      return
    }

    sendJson(res, 200, {
      id: data?.id,
      text: extractText(data),
      usage: data?.usage ?? null,
    })
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : 'Proxy request failed.',
    })
  }
}
