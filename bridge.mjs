import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const PORT = Number.parseInt(process.env.PORT ?? '8787', 10)
const HOST = process.env.HOST ?? '0.0.0.0'
const CODEX_BIN = process.env.CODEX_BIN ?? '/home/ubuntu/.local/bin/codex'
const BRIDGE_TOKEN = process.env.CODEX_BRIDGE_TOKEN?.trim() ?? ''

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function sendNdjsonHeaders(res) {
  res.writeHead(200, {
    'Content-Type': 'application/json-seq; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  })
}

function sendNdjson(res, payload) {
  res.write(`\u001E${JSON.stringify(payload)}\n`)
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []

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

function requireBridgeAuth(req, res) {
  if (!BRIDGE_TOKEN) {
    return true
  }

  // Keep the bridge private when a shared token is configured.
  const value = req.headers['x-codex-bridge-token']
  if (value !== BRIDGE_TOKEN) {
    sendJson(res, 401, { error: 'Unauthorized bridge request.' })
    return false
  }

  return true
}

function buildCodexPrompt(body) {
  const transcript = Array.isArray(body.messages)
    ? body.messages
        .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
        .join('\n\n')
    : ''
  const systemPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''

  return [
    'You are Codex running on the local Ubuntu machine.',
    'Respond as the assistant to the conversation below.',
    'Do not modify files unless the user explicitly asks you to.',
    systemPrompt ? `System context:\n${systemPrompt}` : '',
    transcript ? `Conversation:\n${transcript}` : '',
    'Respond to the latest user message.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

async function runLocalCodex(prompt, options = {}) {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'codex-studio-bridge-'))
  const lastMessagePath = path.join(tempDir, 'last-message.txt')
  const args = [
    '--dangerously-bypass-approvals-and-sandbox',
    'exec',
    '--ephemeral',
    '--json',
    '--skip-git-repo-check',
    '-o',
    lastMessagePath,
    '-',
  ]

  return await new Promise((resolve, reject) => {
    const child = spawn(CODEX_BIN, args, {
      cwd: process.cwd(),
      env: { ...process.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let lastAssistantText = ''
    let usage = null
    let finished = false
    let stdoutBuffer = ''

    const timeout = globalThis.setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('Codex request timed out.'))
    }, 240000)

    const finish = async (error) => {
      if (finished) {
        return
      }
      finished = true
      clearTimeout(timeout)

      try {
        const fileText = await readFile(lastMessagePath, 'utf8').catch(() => '')
        const text = fileText.trim() || lastAssistantText.trim() || stdout.trim()
        if (error) {
          reject(error)
          return
        }

        if (!text) {
          reject(new Error(stderr.trim() || 'Codex returned no message.'))
          return
        }

        resolve({ text, usage })
      } catch (readError) {
        reject(readError instanceof Error ? readError : new Error('Codex request failed.'))
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => {})
      }
    }

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      stdoutBuffer += chunk
      let newlineIndex = stdoutBuffer.indexOf('\n')
      while (newlineIndex >= 0) {
        const line = stdoutBuffer.slice(0, newlineIndex)
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1)
        const trimmed = line.trim()
        if (!trimmed) {
          newlineIndex = stdoutBuffer.indexOf('\n')
          continue
        }

        try {
          const event = JSON.parse(trimmed)
          if (typeof options.onEvent === 'function') {
            options.onEvent(event)
          }
          if (event?.type === 'item.completed' && event?.item?.type === 'agent_message') {
            lastAssistantText =
              typeof event.item.text === 'string' ? event.item.text : lastAssistantText
          }
          if (event?.type === 'turn.completed' && 'usage' in event) {
            usage = event.usage ?? usage
          }
        } catch {
          // ignore non-JSON lines
        }
        newlineIndex = stdoutBuffer.indexOf('\n')
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })

    child.on('error', (error) => {
      void finish(error instanceof Error ? error : new Error('Failed to start Codex.'))
    })

    child.on('exit', (code) => {
      if (code !== 0) {
        void finish(new Error(stderr.trim() || `Codex exited with code ${code ?? 'unknown'}.`))
        return
      }
      void finish()
    })

    child.stdin.write(prompt)
    child.stdin.end()
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method !== 'POST' || url.pathname !== '/api/codex/responses') {
    sendJson(res, 404, { error: 'Not found.' })
    return
  }

  if (!requireBridgeAuth(req, res)) {
    return
  }

  try {
    const body = await readRequestBody(req)
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      sendJson(res, 400, { error: 'Missing messages.' })
      return
    }

    sendNdjsonHeaders(res)
    sendNdjson(res, { type: 'started' })
    const heartbeat = globalThis.setInterval(() => {
      sendNdjson(res, { type: 'heartbeat' })
    }, 15000)

    const prompt = buildCodexPrompt(body)
    try {
      const result = await runLocalCodex(prompt, {
        onEvent(event) {
          const eventType = typeof event?.type === 'string' ? event.type : ''

          if (eventType === 'thread.started' || eventType === 'turn.started') {
            sendNdjson(res, { type: eventType })
            return
          }

          if (eventType === 'item.completed' && event?.item?.type === 'agent_message') {
            sendNdjson(res, {
              type: 'message',
              id: event.item.id ?? null,
              text: typeof event.item.text === 'string' ? event.item.text : '',
            })
            return
          }

          if (eventType === 'response.output_text.delta' || eventType === 'delta' || eventType === 'item.delta') {
            sendNdjson(res, {
              type: 'delta',
              delta: typeof event.delta === 'string' ? event.delta : '',
            })
            return
          }

          if (eventType === 'turn.completed' && event?.usage) {
            sendNdjson(res, {
              type: 'usage',
              usage: event.usage,
            })
            return
          }
        },
      })
      sendNdjson(res, {
        type: 'done',
        id: `local-codex-${Date.now()}`,
        text: result.text,
        usage: result.usage,
      })
    } finally {
      clearInterval(heartbeat)
      res.end()
    }
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : 'Codex request failed.',
      })
      return
    }
    sendNdjson(res, {
      type: 'error',
      error: error instanceof Error ? error.message : 'Codex request failed.',
    })
    res.end()
  }
})

server.listen(PORT, HOST, () => {
  console.log(`Codex bridge listening on http://${HOST}:${PORT}`)
})
