import { createHmac, timingSafeEqual } from 'node:crypto'

export type SessionToken = {
  id: string
  email: string
  displayName: string
  issuedAt: number
  expiresAt: number
}

const SESSION_SECRET = process.env.CODEX_SESSION_SECRET ?? 'codex-studio-dev-secret'

function base64UrlEncode(value: string) {
  return Buffer.from(value, 'utf8').toString('base64url')
}

function base64UrlDecode(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8')
}

// The token is opaque to the client and only verifiable with the shared secret.
export function signSessionToken(token: SessionToken) {
  const payload = base64UrlEncode(JSON.stringify(token))
  const signature = createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

export function verifySessionToken(value: string): SessionToken | null {
  const [payload, signature] = value.split('.')
  if (!payload || !signature) {
    return null
  }

  const expected = createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url')
  const left = Buffer.from(signature)
  const right = Buffer.from(expected)
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return null
  }

  try {
    const token = JSON.parse(base64UrlDecode(payload)) as SessionToken
    if (
      !token.id ||
      !token.email ||
      !token.displayName ||
      typeof token.issuedAt !== 'number' ||
      typeof token.expiresAt !== 'number'
    ) {
      return null
    }

    if (token.expiresAt < Date.now()) {
      return null
    }

    return token
  } catch {
    return null
  }
}

export function createSessionToken(
  session: Pick<SessionToken, 'id' | 'email' | 'displayName'>,
  ttlMs = 1000 * 60 * 60 * 24 * 30,
) {
  const now = Date.now()
  // Embed issuance and expiry so the server can reject stale sessions without DB lookups.
  return signSessionToken({
    id: session.id,
    email: session.email,
    displayName: session.displayName,
    issuedAt: now,
    expiresAt: now + ttlMs,
  })
}
