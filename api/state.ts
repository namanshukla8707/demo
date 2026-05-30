import type { IncomingMessage, ServerResponse } from 'node:http'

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

function parseCookies(headerValue: string | undefined) {
  const cookies: Record<string, string> = {}
  if (!headerValue) {
    return cookies
  }

  for (const part of headerValue.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) {
      continue
    }

    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    cookies[key] = decodeURIComponent(value)
  }

  return cookies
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

function loadSession(req: IncomingMessage) {
  const value = parseCookies(req.headers.cookie).codex_session
  if (!value) {
    return null
  }

  try {
    const session = JSON.parse(value) as SessionPayload
    if (!session.id || !session.email || !session.displayName) {
      return null
    }

    return session
  } catch {
    return null
  }
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  const session = loadSession(req)
  if (!session) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  if (req.method === 'GET') {
    sendJson(res, 200, {
      user: session,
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

  const body = (await readJsonBody(req)) as Record<string, unknown>
  sendJson(res, 200, {
    user: session,
    state: {
      activeHostId:
        typeof body.activeHostId === 'string' ? body.activeHostId : 'ip-172-31-44-95',
      model: typeof body.model === 'string' ? body.model : 'gpt-5.5',
      basePrompt:
        typeof body.basePrompt === 'string'
          ? body.basePrompt
          : 'Use Codex Studio to manage a host-aware chat. Keep replies concise, concrete, and action-oriented. If a host is selected, tailor the answer to that environment.',
      conversations:
        body.conversations && typeof body.conversations === 'object' ? body.conversations : {},
    },
  })
}
