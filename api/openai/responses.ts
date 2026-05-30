type ChatMessage = {
  role: 'user' | 'assistant'
  content: string
}

type RequestBody = {
  apiKey?: string
  model?: string
  prompt?: string
  messages?: ChatMessage[]
}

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

function sendJson(res: any, statusCode: number, payload: unknown) {
  res.status(statusCode).json(payload)
}

export default async function handler(req: any, res: any) {
  if (req.method === 'GET') {
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body ?? {})
    const parsed = body as RequestBody

    if (!parsed.apiKey?.trim()) {
      sendJson(res, 400, { error: 'Missing OpenAI API key.' })
      return
    }

    if (!parsed.model?.trim()) {
      sendJson(res, 400, { error: 'Missing model.' })
      return
    }

    if (!Array.isArray(parsed.messages) || parsed.messages.length === 0) {
      sendJson(res, 400, { error: 'Missing messages.' })
      return
    }

    const input = parsed.messages.map((message) => ({
      role: message.role,
      content: [{ type: 'input_text', text: message.content }],
    }))

    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${parsed.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: parsed.model.trim(),
        instructions: typeof parsed.prompt === 'string' ? parsed.prompt : '',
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
