import type { IncomingMessage, ServerResponse } from 'node:http'

import { parseCookies, sendJson } from '../server/http'

type SessionPayload = {
  id: string
  email: string
  displayName: string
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

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const session = loadSession(req)
  if (!session) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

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
}
