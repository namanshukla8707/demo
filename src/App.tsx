import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

type Host = {
  id: string
  name: string
  detail: string
  accent: string
  status: 'ready' | 'idle' | 'needs key'
}

type ChatRole = 'user' | 'assistant'

type ChatMessage = {
  id: string
  role: ChatRole
  content: string
  createdAt: number
}

type ConversationMap = Record<string, ChatMessage[]>

const HOSTS: Host[] = [
  {
    id: 'ip-172-31-44-95',
    name: 'EC2 Ubuntu',
    detail: 'AWS EC2 / Ubuntu 26.04 LTS',
    accent: '#14b8a6',
    status: 'ready',
  },
  {
    id: 'Namans-Mac.local',
    name: 'Personal Mac',
    detail: 'Local Mac host / reconnects cleanly',
    accent: '#f59e0b',
    status: 'idle',
  },
]

const MODEL_OPTIONS = ['gpt-5.5', 'gpt-5.4-mini', 'gpt-5.4', 'gpt-5-mini']
const STORAGE_PREFIX = 'codex-studio:v1'
const DEFAULT_KEY_PROMPT =
  'Use Codex Studio to manage a host-aware chat. Keep replies concise, concrete, and action-oriented. If a host is selected, tailor the answer to that environment.'

function storageKey(key: string) {
  return `${STORAGE_PREFIX}:${key}`
}

function readStoredValue<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') {
    return fallback
  }

  try {
    const raw = window.localStorage.getItem(storageKey(key))
    if (raw === null) {
      return fallback
    }

    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function usePersistentState<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => readStoredValue(key, fallback))

  useEffect(() => {
    window.localStorage.setItem(storageKey(key), JSON.stringify(value))
  }, [key, value])

  return [value, setValue] as const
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
  return [
    'You are Codex Studio, a custom interface for interacting with an OpenAI model.',
    `The active host context is ${host.name} (${host.id}).`,
    `Host detail: ${host.detail}.`,
    basePrompt.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
}

function WelcomePanel({
  host,
  connected,
  apiKeyPresent,
  isSending,
}: {
  host: Host
  connected: boolean
  apiKeyPresent: boolean
  isSending: boolean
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
          A host-aware chat surface for the OpenAI Responses API. Keep one place for your EC2
          host, your Mac, and any other environment you want to reason about.
        </p>
      </div>

      <div className="welcome-grid">
        <article className="metric-card">
          <strong>Connection</strong>
          <span>{apiKeyPresent ? (connected ? 'Ready' : 'Needs attention') : 'Add API key'}</span>
        </article>
        <article className="metric-card">
          <strong>Mode</strong>
          <span>{isSending ? 'Thinking' : 'Idle'}</span>
        </article>
        <article className="metric-card">
          <strong>Host</strong>
          <span>{host.id}</span>
        </article>
      </div>
    </section>
  )
}

export default function App() {
  const [activeHostId, setActiveHostId] = usePersistentState('active-host', HOSTS[0].id)
  const [apiKey, setApiKey] = usePersistentState('api-key', '')
  const [model, setModel] = usePersistentState('model', 'gpt-5.5')
  const [basePrompt, setBasePrompt] = usePersistentState('base-prompt', DEFAULT_KEY_PROMPT)
  const [conversations, setConversations] = usePersistentState<ConversationMap>('conversations', {})
  const [draft, setDraft] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const transcriptRef = useRef<HTMLDivElement>(null)

  const activeHost = useMemo(
    () => HOSTS.find((host) => host.id === activeHostId) ?? HOSTS[0],
    [activeHostId],
  )

  const activeMessages = conversations[activeHost.id] ?? []
  const connected = Boolean(apiKey.trim()) && !isSending

  useEffect(() => {
    const viewport = transcriptRef.current
    if (!viewport) {
      return
    }

    viewport.scrollTop = viewport.scrollHeight
  }, [activeMessages.length, isSending, activeHost.id])

  useEffect(() => {
    window.localStorage.setItem(storageKey('last-active-host'), activeHost.id)
  }, [activeHost.id])

  useEffect(() => {
    if (!copied) {
      return
    }

    const timer = window.setTimeout(() => setCopied(false), 1200)
    return () => window.clearTimeout(timer)
  }, [copied])

  const updateConversation = (hostId: string, nextMessages: ChatMessage[]) => {
    setConversations((current) => ({
      ...current,
      [hostId]: nextMessages,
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

    if (!apiKey.trim()) {
      setError('Add an OpenAI API key in the sidebar first.')
      return
    }

    const userMessage: ChatMessage = {
      id: createId(),
      role: 'user',
      content,
      createdAt: Date.now(),
    }

    const nextMessages = [...activeMessages, userMessage]
    updateConversation(activeHost.id, nextMessages)
    setDraft('')
    setError('')
    setIsSending(true)

    try {
      const response = await fetch('/api/openai/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          apiKey,
          model,
          host: activeHost,
          prompt: buildPrompt(activeHost, basePrompt),
          messages: nextMessages,
        }),
      })

      const payload = (await response.json()) as
        | { text?: string; error?: string }
        | { error?: string; message?: string }

      if (!response.ok) {
        throw new Error(
          payload && 'error' in payload && payload.error
            ? payload.error
            : 'OpenAI request failed.',
        )
      }

      const assistantText =
        'text' in payload && typeof payload.text === 'string' && payload.text.trim().length > 0
          ? payload.text.trim()
          : 'No assistant text returned.'

      updateConversation(activeHost.id, [
        ...nextMessages,
        {
          id: createId(),
          role: 'assistant',
          content: assistantText,
          createdAt: Date.now(),
        },
      ])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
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

        <div className="status-pill">
          <span className={`status-dot ${connected ? 'is-online' : 'is-offline'}`} />
          <span>{connected ? 'Ready' : 'Waiting for API key'}</span>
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
                  onClick={() => setActiveHostId(host.id)}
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
            <p className="eyebrow">API</p>
            <label className="field">
              <span>OpenAI API key</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-..."
                autoComplete="off"
              />
            </label>

            <label className="field">
              <span>Model</span>
              <select value={model} onChange={(event) => setModel(event.target.value)}>
                {MODEL_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="panel-section">
            <p className="eyebrow">Session</p>
            <div className="stats-grid">
              <article className="stat-chip">
                <strong>{activeMessages.length}</strong>
                <span>Messages</span>
              </article>
              <article className="stat-chip">
                <strong>{activeHost.id}</strong>
                <span>Selected host</span>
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
            connected={connected}
            apiKeyPresent={Boolean(apiKey.trim())}
            isSending={isSending}
          />

          <div className="transcript" ref={transcriptRef}>
            {activeMessages.length === 0 ? (
              <div className="empty-state">
                <h3>Start a host-aware thread</h3>
                <p>
                  Ask a question about the selected host or paste a task you want to reason
                  through. The transcript stays local in this browser.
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
                value={basePrompt}
                onChange={(event) => setBasePrompt(event.target.value)}
              />
            </label>
          </section>

          <section className="panel-section">
            <p className="eyebrow">Notes</p>
            <ul className="bullet-list">
              <li>The OpenAI API key stays in local browser storage.</li>
              <li>The Vite dev server proxies requests to the Responses API.</li>
              <li>Host selection is local to this browser profile.</li>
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
