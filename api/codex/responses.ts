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

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs = 10_000) {
  const controller = new AbortController()
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timeout)
  }
}

async function fetchBridge(bridgeUrl: string, bridgeToken: string, body: unknown) {
  return await fetchWithTimeout(
    `${bridgeUrl.replace(/\/$/, '')}/api/codex/responses`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(bridgeToken ? { 'x-codex-bridge-token': bridgeToken } : {}),
      },
      body: JSON.stringify(body),
    },
    120_000,
  )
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
    const bridgeBase = bridgeUrl.replace(/\/$/, '')
    const health = await fetchWithTimeout(`${bridgeBase}/health`, { method: 'GET' }, 15_000)
    if (!health.ok) {
      sendJson(res, 502, {
        error: `Codex bridge health check failed with HTTP ${health.status}.`,
      })
      return
    }

    const response = await fetchBridge(
      bridgeBase,
      bridgeToken,
      ((_req as { body?: unknown }).body ?? {}) as OpenAiRequestBody,
    )

    res.writeHead(response.status, {
      'Content-Type': response.headers.get('content-type') ?? 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })

    if (!response.body) {
      res.end()
      return
    }

    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      res.write(Buffer.from(chunk))
    }
    res.end()
  } catch (error) {
    const bridgeHost = (() => {
      try {
        return new URL(bridgeUrl).host
      } catch {
        return bridgeUrl
      }
    })()
    sendJson(res, 500, {
      error:
        error instanceof Error
          ? `Codex bridge request failed for ${bridgeHost}: ${error.message}`
          : `Codex bridge request failed for ${bridgeHost}.`,
    })
  }
}
