import { type IncomingMessage, type ServerResponse } from 'node:http'

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

export function parseCookies(headerValue: string | undefined) {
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

export function serializeCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean
    maxAge?: number
    path?: string
    sameSite?: 'Lax' | 'Strict' | 'None'
    secure?: boolean
  } = {},
) {
  const segments = [`${name}=${encodeURIComponent(value)}`]
  segments.push(`Path=${options.path ?? '/'}`)

  if (typeof options.maxAge === 'number') {
    segments.push(`Max-Age=${Math.floor(options.maxAge)}`)
  }

  if (options.httpOnly !== false) {
    segments.push('HttpOnly')
  }

  if (options.sameSite) {
    segments.push(`SameSite=${options.sameSite}`)
  }

  if (options.secure) {
    segments.push('Secure')
  }

  return segments.join('; ')
}

export async function readJsonBody(req: IncomingMessage & { body?: unknown }) {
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

