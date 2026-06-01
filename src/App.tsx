import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import {
  DEFAULT_STUDIO_STATE,
  HOSTS,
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

  const emitObject = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      return
    }

    try {
      onPayload(JSON.parse(trimmed))
    } catch {
      onPayload(trimmed)
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) {
      break
    }

    buffer += decoder.decode(value, { stream: true })
    while (buffer.length > 0) {
      const startIndex = buffer.indexOf('{')
      if (startIndex === -1) {
        buffer = ''
        break
      }

      if (startIndex > 0) {
        buffer = buffer.slice(startIndex)
      }

      let depth = 0
      let inString = false
      let escaped = false
      let endIndex = -1

      for (let index = 0; index < buffer.length; index += 1) {
        const char = buffer[index]

        if (inString) {
          if (escaped) {
            escaped = false
          } else if (char === '\\') {
            escaped = true
          } else if (char === '"') {
            inString = false
          }
          continue
        }

        if (char === '"') {
          inString = true
          continue
        }

        if (char === '{') {
          depth += 1
        } else if (char === '}') {
          depth -= 1
          if (depth === 0) {
            endIndex = index + 1
            break
          }
        }
      }

      if (endIndex === -1) {
        break
      }

      emitObject(buffer.slice(0, endIndex))
      buffer = buffer.slice(endIndex)
    }
  }

  const tail = buffer.trim()
  if (tail) {
    emitObject(tail)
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
    return JSON.parse(raw) as StudioState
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
  const transcriptRef = useRef<HTMLDivElement>(null)

  const activeHost = useMemo(
    () => HOSTS.find((host) => host.id === state.activeHostId) ?? HOSTS[0],
    [state.activeHostId],
  )

  const activeMessages = state.conversations[activeHost.id] ?? []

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

  const updateConversation = (hostId: string, nextMessages: ChatMessage[]) => {
    onStateChange((current) => ({
      ...current,
      conversations: {
        ...current.conversations,
        [hostId]: nextMessages,
      },
    }))
  }

  const clearTranscript = () => {
    updateConversation(activeHost.id, [])
    setError('')
  }

  const copyTranscript = async () => {
    const transcript = activeMessages
      .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
      .join('\n\n')

    await window.navigator.clipboard.writeText(transcript || `No transcript for ${activeHost.id}`)
    setCopied(true)
  }

  const sendMessage = async () => {
    const content = draft.trim()
    if (!content || isSending) {
      return
    }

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
    updateConversation(activeHost.id, nextMessages)
    setDraft('')
    setError('')
    setIsSending(true)

    const updateAssistantMessage = (assistantText: string) => {
      onStateChange((current) => {
        const currentMessages = current.conversations[activeHost.id] ?? []
        return {
          ...current,
          conversations: {
            ...current.conversations,
            [activeHost.id]: currentMessages.map((message) =>
              message.id === assistantMessageId
                ? {
                    ...message,
                    content: assistantText,
                  }
                : message,
            ),
          },
        }
      })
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
      updateConversation(activeHost.id, activeMessages)
    } finally {
      setIsSending(false)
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
              activeMessages.map((message) => (
                <article key={message.id} className={`message message--${message.role}`}>
                  <div className="message-meta">
                    <strong>{message.role === 'user' ? 'You' : 'Codex'}</strong>
                    <span>{formatTime(message.createdAt)}</span>
                  </div>
                  <div className="message-bubble">{message.content}</div>
                </article>
              ))
            )}

            {isSending ? (
              <article className="message message--assistant">
                <div className="message-meta">
                  <strong>Codex</strong>
                  <span>Thinking</span>
                </div>
                <div className="message-bubble message-bubble--loading">
                  <span className="pulse" />
                  <span className="pulse" />
                  <span className="pulse" />
                </div>
              </article>
            ) : null}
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
        setState(loadStoredState(payload.user.email) ?? payload.state ?? DEFAULT_STUDIO_STATE)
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
          ? loadStoredState(data.user.email) ?? data.state ?? DEFAULT_STUDIO_STATE
          : {
              ...DEFAULT_STUDIO_STATE,
              ...(data.state ?? DEFAULT_STUDIO_STATE),
            },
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
