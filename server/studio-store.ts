import { createHmac, pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { DEFAULT_STUDIO_STATE, type StudioState } from '../src/data/studio'

export type UserRecord = {
  id: string
  email: string
  displayName: string
  passwordHash: string
  createdAt: number
  updatedAt: number
  state: StudioState
}

export type StudioStore = {
  users: Record<string, UserRecord>
}

export type SessionToken = {
  id: string
  email: string
  displayName: string
  issuedAt: number
  expiresAt: number
}

const STORE_PATH = process.env.CODEX_STUDIO_STORE_PATH ?? '/tmp/codex-studio-store.json'
const SESSION_SECRET = process.env.CODEX_SESSION_SECRET ?? 'codex-studio-dev-secret'
const PASSWORD_ITERATIONS = 120_000

function emptyStore(): StudioStore {
  return { users: {} }
}

async function ensureParentDir(filePath: string) {
  await mkdir(path.dirname(filePath), { recursive: true })
}

export async function readStore(): Promise<StudioStore> {
  try {
    const raw = await readFile(STORE_PATH, 'utf8')
    const parsed = JSON.parse(raw) as StudioStore
    if (!parsed || typeof parsed !== 'object' || !parsed.users || typeof parsed.users !== 'object') {
      return emptyStore()
    }

    return parsed
  } catch {
    return emptyStore()
  }
}

export async function writeStore(store: StudioStore): Promise<void> {
  await ensureParentDir(STORE_PATH)
  const tempPath = `${STORE_PATH}.tmp`
  await writeFile(tempPath, JSON.stringify(store, null, 2), 'utf8')
  await rename(tempPath, STORE_PATH)
}

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

export function createPasswordHash(password: string, salt = randomBytes(16).toString('hex')) {
  const hash = pbkdf2Sync(password, salt, PASSWORD_ITERATIONS, 32, 'sha256').toString('hex')
  return `${salt}:${hash}`
}

export function verifyPassword(password: string, storedHash: string) {
  const [salt, hash] = storedHash.split(':')
  if (!salt || !hash) {
    return false
  }

  const nextHash = pbkdf2Sync(password, salt, PASSWORD_ITERATIONS, 32, 'sha256').toString('hex')
  const left = Buffer.from(hash, 'hex')
  const right = Buffer.from(nextHash, 'hex')

  if (left.length !== right.length) {
    return false
  }

  return timingSafeEqual(left, right)
}

function base64UrlEncode(value: string) {
  return Buffer.from(value, 'utf8').toString('base64url')
}

function base64UrlDecode(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8')
}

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
  return signSessionToken({
    id: session.id,
    email: session.email,
    displayName: session.displayName,
    issuedAt: now,
    expiresAt: now + ttlMs,
  })
}

export function newUser(email: string, password: string, displayName?: string): UserRecord {
  const now = Date.now()
  return {
    id: randomUUID(),
    email,
    displayName: displayName?.trim() || email.split('@')[0] || 'User',
    passwordHash: createPasswordHash(password),
    createdAt: now,
    updatedAt: now,
    state: structuredClone(DEFAULT_STUDIO_STATE),
  }
}

export function updateUserState(user: UserRecord, nextState: Partial<StudioState>): UserRecord {
  return {
    ...user,
    updatedAt: Date.now(),
    state: {
      ...user.state,
      ...nextState,
    },
  }
}
