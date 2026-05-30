import { type IncomingMessage, type ServerResponse } from 'node:http'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

type ChatMessage = {
  role: 'user' | 'assistant'
  content: string
}

type ProxyRequestBody = {
  apiKey: string
  model: string
  prompt: string
  messages: ChatMessage[]
  host?: {
    id: string
    name: string
    detail: string
  }
}

function readBody(req: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []

    req.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })

    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'))
    })

    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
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

function openAiProxy(): Plugin {
  return {
    name: 'codex-studio-openai-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method === 'GET' && req.url === '/api/health') {
          sendJson(res, 200, { ok: true })
          return
        }

        if (req.method !== 'POST' || req.url !== '/api/openai/responses') {
          next()
          return
        }

        try {
          const rawBody = await readBody(req)
          const parsed = JSON.parse(rawBody || '{}') as ProxyRequestBody

          if (!parsed.apiKey?.trim()) {
            sendJson(res, 400, { error: 'Missing OpenAI API key.' })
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
              model: parsed.model,
              instructions: parsed.prompt,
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
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), openAiProxy()],
})
