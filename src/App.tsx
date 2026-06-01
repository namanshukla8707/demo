import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import {
  DEFAULT_STUDIO_STATE,
  HOSTS,
  type ChatThread,
  type ChatMessage,
  type Host,
  type StudioState,
} from './data/studio'

type User = {
  id: string
  email: string
  displayName: string
}

type MeResponse = {
  user: User
  state: StudioState
}

async function readResponsePayload(response: Response) {
  const raw = await response.text()
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    return { error: raw }
  }
}

async function readJsonObjectStream(response: Response, onPayload: (data: unknown) => void) {
  if (!response.body) {
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) {
      break
    }

    buffer += decoder.decode(value, { stream: true })
    let recordStart = buffer.indexOf('\u001e')
    while (recordStart >= 0) {
      if (recordStart > 0) {
        buffer = buffer.slice(recordStart)
        recordStart = 0
      }

      const newlineIndex = buffer.indexOf('\n', 1)
      if (newlineIndex < 0) {
        break
      }

      const payload = buffer.slice(1, newlineIndex).trim()
      buffer = buffer.slice(newlineIndex + 1)

      if (payload) {
        try {
          onPayload(JSON.parse(payload))
        } catch {
          onPayload(payload)
        }
      }

      recordStart = buffer.indexOf('\u001e')
    }
  }

  const tailStart = buffer.indexOf('\u001e')
  if (tailStart >= 0) {
    const tail = buffer.slice(tailStart)
    const newlineIndex = tail.indexOf('\n', 1)
    if (newlineIndex >= 0) {
      const payload = tail.slice(1, newlineIndex).trim()
      if (payload) {
        try {
          onPayload(JSON.parse(payload))
        } catch {
          onPayload(payload)
        }
      }
    } else {
      const payload = tail.slice(1).trim()
      if (payload) {
        try {
          onPayload(JSON.parse(payload))
        } catch {
          onPayload(payload)
        }
      }
    }
  }
}

function hostLabel(host: Host) {
  return `${host.name} · ${host.detail}`
}

function createId() {
  return window.crypto.randomUUID()
}

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat('en', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(timestamp)
}

function renderInlineText(text: string, keyPrefix: string): ReactNode[] {
  const segments = text.split(/(`[^`]*`)/g)
  return segments.flatMap((segment, index) => {
    if (!segment) {
      return []
    }

    if (segment.startsWith('`') && segment.endsWith('`') && segment.length >= 2) {
      return [
        <code key={`${keyPrefix}-code-${index}`} className="inline-code">
          {segment.slice(1, -1)}
        </code>,
      ]
    }

    const lineParts = segment.split('\n')
    return lineParts.flatMap((part, partIndex) => {
      const nodes: ReactNode[] = [part]
      if (partIndex < lineParts.length - 1) {
        nodes.push(<br key={`${keyPrefix}-br-${index}-${partIndex}`} />)
      }
      return nodes
    })
  })
}

type RichBlock =
  | { type: 'paragraph'; lines: string[] }
  | { type: 'list'; items: string[] }
  | { type: 'code'; language: string; lines: string[] }
  | { type: 'quote'; lines: string[] }

function splitRichContent(text: string): RichBlock[] {
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const blocks: RichBlock[] = []

  let paragraph: string[] = []
  let listItems: string[] = []
  let codeLines: string[] = []
  let codeLanguage = ''
  let inCode = false
  let quoteLines: string[] = []

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: 'paragraph', lines: [...paragraph] })
      paragraph = []
    }
  }

  const flushList = () => {
    if (listItems.length) {
      blocks.push({ type: 'list', items: [...listItems] })
      listItems = []
    }
  }

  const flushQuote = () => {
    if (quoteLines.length) {
      blocks.push({ type: 'quote', lines: [...quoteLines] })
      quoteLines = []
    }
  }

  const flushCode = () => {
    blocks.push({ type: 'code', language: codeLanguage, lines: [...codeLines] })
    codeLines = []
    codeLanguage = ''
    inCode = false
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()

    if (trimmed.startsWith('```')) {
      if (inCode) {
        flushCode()
      } else {
        flushParagraph()
        flushList()
        flushQuote()
        inCode = true
        codeLanguage = trimmed.slice(3).trim()
      }
      continue
    }

    if (inCode) {
      codeLines.push(rawLine)
      continue
    }

    if (!trimmed) {
      flushParagraph()
      flushList()
      flushQuote()
      continue
    }

    if (trimmed.startsWith('>')) {
      flushParagraph()
      flushList()
      quoteLines.push(trimmed.replace(/^>\s?/, ''))
      continue
    }

    const listMatch = trimmed.match(/^([-*]|\d+\.)\s+(.*)$/)
    if (listMatch) {
      flushParagraph()
      flushQuote()
      listItems.push(listMatch[2])
      continue
    }

    flushList()
    flushQuote()
    paragraph.push(rawLine)
  }

  if (inCode) {
    flushCode()
  }
  flushParagraph()
  flushList()
  flushQuote()

  if (!blocks.length) {
    return []
  }

  return blocks
}

function RichContent({
  text,
  messageId,
  collapsedCodeBlocks,
  copiedCodeBlockId,
  onToggleCodeBlock,
  onCopyCodeBlock,
}: {
  text: string
  messageId: string
  collapsedCodeBlocks: Record<string, boolean>
  copiedCodeBlockId: string | null
  onToggleCodeBlock: (blockId: string) => void
  onCopyCodeBlock: (blockId: string, text: string) => void
}) {
  const blocks = splitRichContent(text)

  if (!blocks.length) {
    return <span>{text}</span>
  }

  return (
    <div className="rich-text">
      {blocks.map((block, index) => {
        if (block.type === 'code') {
          const blockId = `${messageId}:code:${index}`
          const isCollapsed = Boolean(collapsedCodeBlocks[blockId])
          const codeText = block.lines.join('\n')
          return (
            <div
              key={`code-${index}`}
              className={`code-block${isCollapsed ? ' code-block--collapsed' : ''}`}
            >
              <div className="code-block__meta">
                <div className="code-block__meta-copy">
                  <span>{block.language || 'code'}</span>
                  <span>{block.lines.length} lines</span>
                </div>
                <div className="code-block__actions">
                  <button
                    className="ghost-button code-block__button"
                    type="button"
                    onClick={() => onCopyCodeBlock(blockId, codeText)}
                  >
                    {copiedCodeBlockId === blockId ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    className="ghost-button code-block__button"
                    type="button"
                    onClick={() => onToggleCodeBlock(blockId)}
                  >
                    {isCollapsed ? 'Expand' : 'Collapse'}
                  </button>
                </div>
              </div>
              {isCollapsed ? (
                <pre className="code-block__preview">{block.lines.slice(0, 3).join('\n')}</pre>
              ) : (
                <pre>{codeText}</pre>
              )}
            </div>
          )
        }

        if (block.type === 'list') {
          return (
            <ul key={`list-${index}`} className="rich-list">
              {block.items.map((item, itemIndex) => (
                <li key={`list-${index}-${itemIndex}`}>{renderInlineText(item, `${index}-${itemIndex}`)}</li>
              ))}
            </ul>
          )
        }

        if (block.type === 'quote') {
          return (
            <blockquote key={`quote-${index}`} className="rich-quote">
              {block.lines.map((line, lineIndex) => (
                <p key={`quote-${index}-${lineIndex}`}>{renderInlineText(line, `${index}-${lineIndex}`)}</p>
              ))}
            </blockquote>
          )
        }

        return (
          <p key={`para-${index}`} className="rich-paragraph">
            {renderInlineText(block.lines.join('\n'), `${index}`)}
          </p>
        )
      })}
    </div>
  )
}

function buildPrompt(host: Host, basePrompt: string) {
  // Keep the host context in front of the user's instruction so every request
  // reaches Codex with the environment pinned down explicitly.
  return [
    'You are Codex Studio, a custom interface for interacting with the local Codex CLI.',
    `The active host context is ${host.name} (${host.id}).`,
    `Host detail: ${host.detail}.`,
    basePrompt.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
}

function normalizeThreadTitle(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (!words.length) {
    return 'New chat'
  }

  const preview = words.slice(0, 6).join(' ')
  return words.length > 6 ? `${preview}…` : preview
}

function createThread(hostId: string, messages: ChatMessage[] = []): ChatThread {
  const now = Date.now()
  const firstUserMessage = messages.find((message) => message.role === 'user')
  const title = normalizeThreadTitle(firstUserMessage?.content ?? messages[0]?.content ?? '')

  return {
    id: `${hostId}-${createId()}`,
    title,
    createdAt: now,
    updatedAt: now,
    messages,
  }
}

function normalizeMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((message) => {
      if (!message || typeof message !== 'object') {
        return null
      }

      const entry = message as Partial<ChatMessage> & { role?: unknown; content?: unknown }
      if (entry.role !== 'user' && entry.role !== 'assistant') {
        return null
      }

      return {
        id: typeof entry.id === 'string' && entry.id ? entry.id : createId(),
        role: entry.role,
        content: typeof entry.content === 'string' ? entry.content : '',
        createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
      }
    })
    .filter((message): message is ChatMessage => Boolean(message))
}

function normalizeThreads(value: unknown, hostId: string): ChatThread[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((thread) => {
      if (!thread || typeof thread !== 'object') {
        return null
      }

      const entry = thread as Partial<ChatThread> & { messages?: unknown }
      const messages = normalizeMessages(entry.messages)
      const createdAt = typeof entry.createdAt === 'number' ? entry.createdAt : Date.now()
      const updatedAt = typeof entry.updatedAt === 'number' ? entry.updatedAt : createdAt

      return {
        id: typeof entry.id === 'string' && entry.id ? entry.id : `${hostId}-${createId()}`,
        title:
          typeof entry.title === 'string' && entry.title.trim()
            ? entry.title.trim()
            : normalizeThreadTitle(messages.find((message) => message.role === 'user')?.content ?? ''),
        createdAt,
        updatedAt,
        messages,
      }
    })
    .filter((thread): thread is ChatThread => Boolean(thread))
    .sort((left, right) => right.updatedAt - left.updatedAt)
}

function resolveThreadTitle(messages: ChatMessage[]) {
  const firstUserMessage = messages.find((message) => message.role === 'user')
  return normalizeThreadTitle(firstUserMessage?.content ?? messages[0]?.content ?? '')
}

function normalizeState(raw: unknown): StudioState {
  const fallback = DEFAULT_STUDIO_STATE
  if (!raw || typeof raw !== 'object') {
    return fallback
  }

  const input = raw as Record<string, unknown>
  const activeHostId =
    typeof input.activeHostId === 'string' && input.activeHostId
      ? input.activeHostId
      : fallback.activeHostId
  const model = typeof input.model === 'string' && input.model ? input.model : fallback.model
  const basePrompt =
    typeof input.basePrompt === 'string' && input.basePrompt.trim()
      ? input.basePrompt
      : fallback.basePrompt

  const threadsByHost: Record<string, ChatThread[]> = {}
  const activeThreadIdByHost: Record<string, string> = {}

  if (input.threadsByHost && typeof input.threadsByHost === 'object') {
    for (const [hostId, threads] of Object.entries(input.threadsByHost as Record<string, unknown>)) {
      threadsByHost[hostId] = normalizeThreads(threads, hostId)
    }
  } else if (input.conversations && typeof input.conversations === 'object') {
    for (const [hostId, messages] of Object.entries(input.conversations as Record<string, unknown>)) {
      const normalizedMessages = normalizeMessages(messages)
      if (!normalizedMessages.length) {
        continue
      }

      threadsByHost[hostId] = [
        {
          id: `${hostId}-legacy`,
          title: resolveThreadTitle(normalizedMessages),
          createdAt: normalizedMessages[0]?.createdAt ?? Date.now(),
          updatedAt: normalizedMessages[normalizedMessages.length - 1]?.createdAt ?? Date.now(),
          messages: normalizedMessages,
        },
      ]
    }
  }

  if (input.activeThreadIdByHost && typeof input.activeThreadIdByHost === 'object') {
    for (const [hostId, threadId] of Object.entries(
      input.activeThreadIdByHost as Record<string, unknown>,
    )) {
      if (typeof threadId === 'string' && threadId) {
        activeThreadIdByHost[hostId] = threadId
      }
    }
  }

  for (const [hostId, threads] of Object.entries(threadsByHost)) {
    if (!activeThreadIdByHost[hostId] && threads[0]) {
      activeThreadIdByHost[hostId] = threads[0].id
    }
  }

  return {
    activeHostId,
    model,
    basePrompt,
    activeThreadIdByHost,
    threadsByHost,
  }
}

function getThreadsForHost(state: StudioState, hostId: string) {
  return [...(state.threadsByHost[hostId] ?? [])].sort((left, right) => right.updatedAt - left.updatedAt)
}

function getActiveThreadId(state: StudioState, hostId: string) {
  const threads = getThreadsForHost(state, hostId)
  const activeThreadId = state.activeThreadIdByHost[hostId]
  if (activeThreadId && threads.some((thread) => thread.id === activeThreadId)) {
    return activeThreadId
  }

  return threads[0]?.id ?? ''
}

function stateStorageKey(email: string) {
  return `codex-studio-state:${email.toLowerCase()}`
}

function loadStoredState(email: string) {
  try {
    const raw = window.localStorage.getItem(stateStorageKey(email))
    if (!raw) {
      return null
    }

    // Ignore stale or malformed cached state and fall back to a clean session.
    return normalizeState(JSON.parse(raw))
  } catch {
    return null
  }
}

function saveStoredState(email: string, state: StudioState) {
  window.localStorage.setItem(stateStorageKey(email), JSON.stringify(state))
}

function clearStoredState(email: string) {
  window.localStorage.removeItem(stateStorageKey(email))
}

function WelcomePanel({
  host,
  user,
  isSending,
  isSynced,
}: {
  host: Host
  user: User
  isSending: boolean
  isSynced: boolean
}) {
  return (
    <section className="welcome-panel">
      <div className="welcome-hero">
        <div className="welcome-badge">
          <span
            className="welcome-dot"
            style={{
              background: host.accent,
              boxShadow: `0 0 0 6px ${host.accent}22`,
            }}
          />
          <span>{host.name}</span>
        </div>
        <h1>Codex Studio</h1>
        <p>
          A host-aware chat surface with app-local login, local Codex access, and browser-saved
          host/session state for your account.
        </p>
      </div>

      <div className="welcome-grid">
        <article className="metric-card">
          <strong>Account</strong>
          <span>{user.email}</span>
        </article>
        <article className="metric-card">
          <strong>Sync</strong>
          <span>{isSynced ? 'Saved locally' : 'Saving…'}</span>
        </article>
        <article className="metric-card">
          <strong>Mode</strong>
          <span>{isSending ? 'Thinking' : 'Idle'}</span>
        </article>
      </div>
    </section>
  )
}

function LoginScreen({
  onLogin,
  isLoading,
}: {
  onLogin: (payload: { email: string; password: string; displayName: string }) => Promise<void>
  isLoading: boolean
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState('')

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')

    try {
      await onLogin({ email, password, displayName })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Login failed.')
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="welcome-badge auth-badge">
          <span className="welcome-dot" />
          <span>Account login</span>
        </div>
        <h1>Sign in to Codex Studio</h1>
        <p>
          Use your own email and password for this app. This does not use ChatGPT account login or
          ChatGPT session export.
        </p>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </label>

          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Create or enter password"
              autoComplete="current-password"
              required
            />
          </label>

          <label className="field">
            <span>Display name</span>
            <input
              type="text"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Optional"
              autoComplete="nickname"
            />
          </label>

          {error ? <p className="error-banner">{error}</p> : null}

          <button className="primary-button auth-submit" type="submit" disabled={isLoading}>
            {isLoading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </section>
    </main>
  )
}

function StudioApp({
  user,
  state,
  onStateChange,
  onLogout,
  syncStatus,
  isSending,
  setIsSending,
}: {
  user: User
  state: StudioState
  onStateChange: (next: StudioState | ((current: StudioState) => StudioState)) => void
  onLogout: () => Promise<void>
  syncStatus: 'saved' | 'saving' | 'error'
  isSending: boolean
  setIsSending: (value: boolean) => void
}) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [copiedCodeBlockId, setCopiedCodeBlockId] = useState<string | null>(null)
  const [collapsedCodeBlocks, setCollapsedCodeBlocks] = useState<Record<string, boolean>>({})
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)

  const activeHost = useMemo(
    () => HOSTS.find((host) => host.id === state.activeHostId) ?? HOSTS[0],
    [state.activeHostId],
  )

  const activeThreads = useMemo(
    () => getThreadsForHost(state, activeHost.id),
    [state, activeHost.id],
  )
  const activeThreadId = getActiveThreadId(state, activeHost.id)
  const activeThread = activeThreads.find((thread) => thread.id === activeThreadId) ?? null
  const activeMessages = activeThread?.messages ?? []

  useEffect(() => {
    const viewport = transcriptRef.current
    if (!viewport) {
      return
    }

    // Auto-scroll after new messages land so the latest turn stays visible.
    viewport.scrollTop = viewport.scrollHeight
  }, [activeMessages.length, isSending, activeHost.id])

  useEffect(() => {
    if (!copied) {
      return
    }

    const timer = window.setTimeout(() => setCopied(false), 1200)
    return () => window.clearTimeout(timer)
  }, [copied])

  useEffect(() => {
    if (!copiedCodeBlockId) {
      return
    }

    const timer = window.setTimeout(() => setCopiedCodeBlockId(null), 1200)
    return () => window.clearTimeout(timer)
  }, [copiedCodeBlockId])

  const commitThreadMessages = (hostId: string, threadId: string, nextMessages: ChatMessage[]) => {
    onStateChange((current) => ({
      ...current,
      threadsByHost: {
        ...current.threadsByHost,
        [hostId]: (() => {
          const hostThreads = current.threadsByHost[hostId] ?? []
          const existingThread = hostThreads.find((thread) => thread.id === threadId)
          const nextThread: ChatThread = {
            id: threadId,
            title: resolveThreadTitle(nextMessages),
            createdAt: existingThread?.createdAt ?? nextMessages[0]?.createdAt ?? Date.now(),
            updatedAt: Date.now(),
            messages: nextMessages,
          }

          const nextHostThreads = existingThread
            ? hostThreads.map((thread) => (thread.id === threadId ? nextThread : thread))
            : [nextThread, ...hostThreads]

          return nextHostThreads.sort((left, right) => right.updatedAt - left.updatedAt)
        })(),
      },
      activeThreadIdByHost: {
        ...current.activeThreadIdByHost,
        [hostId]: threadId,
      },
    }))
  }

  const ensureActiveThreadId = () => {
    if (activeThreadId) {
      return activeThreadId
    }

    const thread = createThread(activeHost.id)
    commitThreadMessages(activeHost.id, thread.id, thread.messages)
    return thread.id
  }

  const createNewChat = () => {
    const thread = createThread(activeHost.id)
    onStateChange((current) => ({
      ...current,
      threadsByHost: {
        ...current.threadsByHost,
        [activeHost.id]: [thread, ...(current.threadsByHost[activeHost.id] ?? [])],
      },
      activeThreadIdByHost: {
        ...current.activeThreadIdByHost,
        [activeHost.id]: thread.id,
      },
    }))
    setError('')
  }

  const clearTranscript = () => {
    const threadId = ensureActiveThreadId()
    commitThreadMessages(activeHost.id, threadId, [])
    setError('')
  }

  const copyTranscript = async () => {
    const transcript = activeMessages
      .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
      .join('\n\n')

    await window.navigator.clipboard.writeText(transcript || `No transcript for ${activeHost.id}`)
    setCopied(true)
  }

  const copyCodeBlock = async (blockId: string, text: string) => {
    await window.navigator.clipboard.writeText(text)
    setCopiedCodeBlockId(blockId)
  }

  const toggleCodeBlock = (blockId: string) => {
    setCollapsedCodeBlocks((current) => ({
      ...current,
      [blockId]: !current[blockId],
    }))
  }

  const sendMessage = async () => {
    const content = draft.trim()
    if (!content || isSending) {
      return
    }

    const threadId = ensureActiveThreadId()
    const userMessage: ChatMessage = {
      id: createId(),
      role: 'user',
      content,
      createdAt: Date.now(),
    }
    const assistantMessageId = createId()
    let streamedAssistantText = ''
    const assistantMessage: ChatMessage = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
    }

    const nextMessages: ChatMessage[] = [...activeMessages, userMessage, assistantMessage]
    commitThreadMessages(activeHost.id, threadId, nextMessages)
    setDraft('')
    setError('')
    setIsSending(true)
    setStreamingMessageId(assistantMessageId)

    const updateAssistantMessage = (assistantText: string) => {
      const currentMessages = [
        ...nextMessages.filter((message) => message.id !== assistantMessageId),
        {
          ...assistantMessage,
          content: assistantText,
        },
      ]

      commitThreadMessages(activeHost.id, threadId, currentMessages)
    }

    try {
      // Update immediately, then replace the optimistic state with the assistant reply.
      const response = await fetch('/api/codex/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          host: activeHost,
          prompt: buildPrompt(activeHost, state.basePrompt),
          messages: nextMessages,
        }),
      })

      if (!response.ok) {
        const payload = (await readResponsePayload(response)) as
          | { text?: string; error?: string }
          | { error?: string; message?: string }
        throw new Error(
          payload && 'error' in payload && payload.error
            ? payload.error
            : 'Codex request failed.',
        )
      }

      await readJsonObjectStream(response, (data) => {
        if (!data || typeof data !== 'object' || !('type' in data)) {
          return
        }

        const payload = data as Record<string, unknown>
        const payloadType = typeof payload.type === 'string' ? payload.type : ''

        if (payloadType === 'error') {
          const message = typeof payload.error === 'string' ? payload.error : 'Codex request failed.'
          throw new Error(message)
        }

        if (
          payloadType === 'response.output_text.delta' ||
          payloadType === 'delta' ||
          payloadType === 'item.delta'
        ) {
          const delta = typeof payload.delta === 'string' ? payload.delta : ''
          if (delta) {
            streamedAssistantText += delta
            updateAssistantMessage(streamedAssistantText)
          }
          return
        }

        if (
          payloadType === 'item.completed' &&
          payload.item &&
          typeof payload.item === 'object' &&
          'text' in payload.item &&
          typeof payload.item.text === 'string'
        ) {
          const completedText = payload.item.text.trim()
          if (completedText) {
            streamedAssistantText = completedText
            updateAssistantMessage(streamedAssistantText)
          }
          return
        }

        if (payloadType === 'done') {
          const finalText = typeof payload.text === 'string' ? payload.text.trim() : streamedAssistantText.trim()
          if (finalText) {
            updateAssistantMessage(finalText)
          }
          return
        }

        if (payloadType === 'started' || payloadType === 'meta' || payloadType === 'turn.started') {
          return
        }

        if (payloadType === 'turn.completed' && 'usage' in payload) {
          return
        }
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
      // Roll back the failed send so the transcript matches the last confirmed state.
      commitThreadMessages(activeHost.id, threadId, activeMessages)
    } finally {
      setIsSending(false)
      setStreamingMessageId(null)
    }
  }

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void sendMessage()
    }
  }

  return (
    <div className="studio-shell">
      <div className="studio-glow studio-glow--left" aria-hidden="true" />
      <div className="studio-glow studio-glow--right" aria-hidden="true" />

      <header className="studio-header">
        <div>
          <p className="eyebrow">Custom interface</p>
          <h2>Codex Studio</h2>
        </div>

        <div className="status-row">
          <div className="status-pill">
            <span className="status-dot is-online" />
            <span>{user.displayName}</span>
          </div>
          <button className="ghost-button" type="button" onClick={() => void onLogout()}>
            Sign out
          </button>
        </div>
      </header>

      <main className="studio-grid">
        <aside className="panel sidebar-panel">
          <section className="panel-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Hosts</p>
                <h3>Workspace targets</h3>
              </div>
              <button className="ghost-button" type="button" onClick={() => void copyTranscript()}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>

            <div className="host-list">
              {HOSTS.map((host) => (
                <button
                  key={host.id}
                  type="button"
                  className={`host-card${host.id === activeHost.id ? ' active' : ''}`}
                  onClick={() => {
                    onStateChange((current) => ({
                      ...current,
                      activeHostId: host.id,
                    }))
                  }}
                >
                  <span className="host-card__accent" style={{ background: host.accent }} />
                  <span className="host-card__copy">
                    <strong>{host.name}</strong>
                    <span>{hostLabel(host)}</span>
                  </span>
                  <span className={`host-state host-state--${host.status}`}>{host.status}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="panel-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Recent chats</p>
                <h3>{activeHost.name}</h3>
              </div>
              <button className="ghost-button" type="button" onClick={createNewChat}>
                New chat
              </button>
            </div>

            <div className="recent-chat-list">
              {activeThreads.length === 0 ? (
                <p className="recent-chat-empty">No chats yet for this host.</p>
              ) : (
                activeThreads.map((thread) => {
                  const lastMessage = thread.messages[thread.messages.length - 1]
                  return (
                    <button
                      key={thread.id}
                      type="button"
                      className={`recent-chat-card${thread.id === activeThreadId ? ' active' : ''}`}
                      onClick={() => {
                        onStateChange((current) => ({
                          ...current,
                          activeHostId: activeHost.id,
                          activeThreadIdByHost: {
                            ...current.activeThreadIdByHost,
                            [activeHost.id]: thread.id,
                          },
                        }))
                      }}
                    >
                      <div className="recent-chat-card__title-row">
                        <strong>{thread.title}</strong>
                        <span>{formatTime(thread.updatedAt)}</span>
                      </div>
                      <p className="recent-chat-card__preview">
                        {lastMessage?.content?.trim() ||
                          'Empty thread'}
                      </p>
                    </button>
                  )
                })
              )}
            </div>
          </section>

          <section className="panel-section">
            <p className="eyebrow">Account</p>
            <div className="stats-grid">
              <article className="stat-chip">
                <strong>{user.email}</strong>
                <span>Signed in</span>
              </article>
              <article className="stat-chip">
                <strong>
                  {syncStatus === 'saved'
                    ? 'Saved'
                    : syncStatus === 'saving'
                      ? 'Saving'
                      : 'Save error'}
                </strong>
                <span>Browser state</span>
              </article>
            </div>

            <div className="action-row">
              <button className="primary-button" type="button" onClick={clearTranscript}>
                Clear host thread
              </button>
              <button className="ghost-button" type="button" onClick={() => setDraft('')}>
                Reset draft
              </button>
            </div>
          </section>
        </aside>

        <section className="panel chat-panel">
          <WelcomePanel
            host={activeHost}
            user={user}
            isSending={isSending}
            isSynced={syncStatus === 'saved'}
          />

          <div className="thread-banner">
            <div>
              <p className="eyebrow">Active chat</p>
              <h3>{activeThread?.title ?? 'New chat'}</h3>
            </div>
            <span>{activeMessages.length} messages</span>
          </div>

          <div className="transcript" ref={transcriptRef}>
            {activeMessages.length === 0 ? (
              <div className="empty-state">
                <h3>Start a host-aware thread</h3>
                <p>
                  Ask a question about the selected host or paste a task you want to reason
                  through. The transcript now syncs to your account.
                </p>
              </div>
            ) : (
              activeMessages.map((message) => {
                const isLive = message.id === streamingMessageId
                return (
                  <article
                    key={message.id}
                    className={`message message--${message.role}${isLive ? ' message--streaming' : ''}`}
                  >
                    <div className="message-meta">
                      <strong>{message.role === 'user' ? 'You' : 'Codex'}</strong>
                      <span>{formatTime(message.createdAt)}</span>
                      {isLive ? <span className="live-pill">Streaming</span> : null}
                    </div>
                    <div
                      className={`message-bubble${isLive ? ' message-bubble--streaming' : ''}`}
                    >
                      {message.content ? (
                        <RichContent
                          text={message.content}
                          messageId={message.id}
                          collapsedCodeBlocks={collapsedCodeBlocks}
                          copiedCodeBlockId={copiedCodeBlockId}
                          onToggleCodeBlock={toggleCodeBlock}
                          onCopyCodeBlock={copyCodeBlock}
                        />
                      ) : null}
                      {isLive && !message.content ? (
                        <div className="message-bubble__live-state">
                          <span className="pulse" />
                          <span className="pulse" />
                          <span className="pulse" />
                          <span>Waiting for Codex output…</span>
                        </div>
                      ) : null}
                    </div>
                  </article>
                )
              })
            )}
          </div>

          <div className="composer-shell">
            {error ? <p className="error-banner">{error}</p> : null}

            <label className="composer">
              <span className="sr-only">Message</span>
              <textarea
                rows={4}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Ask about this host, paste a plan, or describe the next change..."
              />
            </label>

            <div className="composer-actions">
              <p className="composer-hint">Press Enter to send. Shift+Enter for a new line.</p>
              <button className="primary-button" type="button" onClick={() => void sendMessage()}>
                {isSending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </div>
        </section>

        <aside className="panel details-panel">
          <section className="panel-section">
            <p className="eyebrow">Prompt</p>
            <label className="field field--textarea">
              <span>System instruction</span>
              <textarea
                rows={10}
                value={state.basePrompt}
                onChange={(event) =>
                  onStateChange((current) => ({
                    ...current,
                    basePrompt: event.target.value,
                  }))
                }
              />
            </label>
          </section>

          <section className="panel-section">
            <p className="eyebrow">Notes</p>
            <ul className="bullet-list">
              <li>Login is now handled by this app, not the ChatGPT account system.</li>
              <li>Messages are sent to the local Codex CLI on the Ubuntu machine.</li>
              <li>Host and transcript state are saved in your browser for this account.</li>
            </ul>
          </section>

          <section className="panel-section">
            <p className="eyebrow">Quick prompts</p>
            <div className="quick-actions">
              {[
                'Summarize the current host state.',
                'Draft a support update for the EC2 host.',
                'Generate a next-step plan for the custom interface.',
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="quick-button"
                  onClick={() => setDraft(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </section>
        </aside>
      </main>
    </div>
  )
}

export default function App() {
  const [booting, setBooting] = useState(true)
  const [user, setUser] = useState<User | null>(null)
  const [state, setState] = useState<StudioState>(DEFAULT_STUDIO_STATE)
  const [syncStatus, setSyncStatus] = useState<'saved' | 'saving' | 'error'>('saved')
  const [isSending, setIsSending] = useState(false)
  const [loginBusy, setLoginBusy] = useState(false)

  useEffect(() => {
    const loadSession = async () => {
      try {
        const response = await fetch('/api/me')
        if (!response.ok) {
          setUser(null)
          setState(DEFAULT_STUDIO_STATE)
          return
        }

        const payload = (await readResponsePayload(response)) as Partial<MeResponse> & {
          error?: string
        }
        if (!response.ok) {
          throw new Error(payload.error || 'Failed to load session.')
        }

        if (!payload.user) {
          throw new Error('Session response missing user.')
        }
        setUser(payload.user)
        setState(
          loadStoredState(payload.user.email) ?? normalizeState(payload.state ?? DEFAULT_STUDIO_STATE),
        )
      } finally {
        setBooting(false)
      }
    }

    void loadSession()
  }, [])

  useEffect(() => {
    if (!user) {
      return
    }

    setSyncStatus('saving')
    const timer = window.setTimeout(() => {
      try {
        saveStoredState(user.email, state)
        setSyncStatus('saved')
      } catch {
        setSyncStatus('error')
      }
    }, 200)

    return () => window.clearTimeout(timer)
  }, [state, user])

  const handleLogin = async (payload: { email: string; password: string; displayName: string }) => {
    setLoginBusy(true)
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })

      const data = (await readResponsePayload(response)) as {
        user?: User
        state?: StudioState
        error?: string
      }
      if (!response.ok) {
        throw new Error(data.error || 'Login failed.')
      }

      setUser(data.user ?? null)
      setState(
        data.user?.email
          ? loadStoredState(data.user.email) ?? normalizeState(data.state ?? DEFAULT_STUDIO_STATE)
          : normalizeState({
              ...DEFAULT_STUDIO_STATE,
              ...(data.state ?? DEFAULT_STUDIO_STATE),
            }),
      )
      setSyncStatus('saved')
    } finally {
      setLoginBusy(false)
      setBooting(false)
    }
  }

  const handleLogout = async () => {
    if (user) {
      clearStoredState(user.email)
    }

    await fetch('/api/auth/logout', {
      method: 'POST',
    })
    setUser(null)
    setState(DEFAULT_STUDIO_STATE)
    setSyncStatus('saved')
  }

  const handleStateChange = (next: StudioState | ((current: StudioState) => StudioState)) => {
    setState((current) => (typeof next === 'function' ? next(current) : next))
  }

  if (booting) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="welcome-badge auth-badge">
            <span className="welcome-dot" />
            <span>Loading</span>
          </div>
          <h1>Codex Studio</h1>
          <p>Checking your session and loading saved host data…</p>
        </section>
      </main>
    )
  }

  if (!user) {
    return <LoginScreen onLogin={handleLogin} isLoading={loginBusy} />
  }

  return (
    <StudioApp
      user={user}
      state={state}
      onStateChange={handleStateChange}
      onLogout={handleLogout}
      syncStatus={syncStatus}
      isSending={isSending}
      setIsSending={setIsSending}
    />
  )
}
