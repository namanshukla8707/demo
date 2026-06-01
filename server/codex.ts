import type { IncomingMessage, ServerResponse } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { parseCookies, readJsonBody, sendJson } from './http'
import { verifySessionToken } from './studio-store'

type OpenAiRequestBody = {
  prompt?: string
  messages?: Array<{
    role: 'user' | 'assistant'
    content: string
  }>
}

const CODEX_BIN = process.env.CODEX_BIN ?? '/home/ubuntu/.local/bin/codex'

function getSessionEmail(req: IncomingMessage) {
  const cookies = parseCookies(req.headers.cookie)
  const token = cookies.codex_session
  if (!token) {
    return null
  }

  return verifySessionToken(token)?.email ?? null
}

function buildCodexPrompt(body: OpenAiRequestBody) {
  const transcript = (body.messages ?? [])
    .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
    .join('\n\n')

  const systemPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''

  // Build a fixed instruction stack first, then append the user transcript.
  // That keeps the local CLI focused on the current host and latest turn.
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

async function runLocalCodex(prompt: string) {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'codex-studio-'))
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

  return await new Promise<{ text: string; usage: unknown | null }>((resolve, reject) => {
    const child = spawn(CODEX_BIN, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let lastAssistantText = ''
    let usage: unknown | null = null
    let finished = false
    let stdoutBuffer = ''
    const timeout = globalThis.setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('Codex request timed out.'))
    }, 120000)

    const finish = async (error?: Error) => {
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
    child.stdout.on('data', (chunk: string) => {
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
          const event = JSON.parse(trimmed) as any
          if (event?.type === 'item.completed' && event?.item?.type === 'agent_message') {
            lastAssistantText = typeof event.item.text === 'string' ? event.item.text : lastAssistantText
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
    child.stderr.on('data', (chunk: string) => {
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

export async function handleCodexResponse(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  const email = getSessionEmail(req)
  if (!email) {
    sendJson(res, 401, { error: 'Not authenticated.' })
    return
  }

  try {
    const body = (await readJsonBody(req)) as OpenAiRequestBody
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      sendJson(res, 400, { error: 'Missing messages.' })
      return
    }

    const prompt = buildCodexPrompt(body)
    const result = await runLocalCodex(prompt)

    sendJson(res, 200, {
      id: `local-codex-${Date.now()}`,
      text: result.text,
      usage: result.usage,
    })
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : 'Codex request failed.',
    })
  }
}
