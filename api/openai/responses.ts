import type { IncomingMessage, ServerResponse } from 'node:http'

import { sendJson } from '../../server/http'

type OpenAiRequestBody = {
  prompt?: string
  messages?: Array<{
    role: 'user' | 'assistant'
    content: string
  }>
}

export default async function handler(
  _req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  const bridgeUrl = process.env.CODEX_BRIDGE_URL?.trim()
  if (!bridgeUrl) {
    sendJson(res, 503, {
      error:
        'Codex bridge is not configured on this deployment. Set CODEX_BRIDGE_URL to your Ubuntu backend.',
    })
    return
  }

  try {
    const response = await fetch(`${bridgeUrl.replace(/\/$/, '')}/api/codex/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(((_req as { body?: unknown }).body ?? {}) as OpenAiRequestBody),
    })

    const text = await response.text()
    res.writeHead(response.status, {
      'Content-Type': response.headers.get('content-type') ?? 'application/json; charset=utf-8',
    })
    res.end(text)
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : 'Codex bridge request failed.',
    })
  }
}
