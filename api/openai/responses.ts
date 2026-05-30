import type { IncomingMessage, ServerResponse } from 'node:http'

type OpenAiRequestBody = {
  prompt?: string
  messages?: Array<{
    role: 'user' | 'assistant'
    content: string
  }>
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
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
    const bridgeToken = process.env.CODEX_BRIDGE_TOKEN?.trim()
    const response = await fetch(`${bridgeUrl.replace(/\/$/, '')}/api/codex/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(bridgeToken ? { 'x-codex-bridge-token': bridgeToken } : {}),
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
