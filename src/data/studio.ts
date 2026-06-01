export type Host = {
  id: string
  name: string
  detail: string
  accent: string
  status: 'ready' | 'idle' | 'needs key'
}

export type ChatRole = 'user' | 'assistant'

export type ChatMessage = {
  id: string
  role: ChatRole
  content: string
  createdAt: number
}

export type ConversationMap = Record<string, ChatMessage[]>

export type ChatThread = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
}

export type ThreadMap = Record<string, ChatThread[]>
export type ActiveThreadMap = Record<string, string>

export type StudioState = {
  activeHostId: string
  model: string
  basePrompt: string
  activeThreadIdByHost: ActiveThreadMap
  threadsByHost: ThreadMap
}

export const HOSTS: Host[] = [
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

export const MODEL_OPTIONS = ['gpt-5.5', 'gpt-5.4-mini', 'gpt-5.4', 'gpt-5-mini']

export const DEFAULT_BASE_PROMPT =
  'Use Codex Studio to manage a host-aware chat. Keep replies concise, concrete, and action-oriented. If a host is selected, tailor the answer to that environment.'

export const DEFAULT_STUDIO_STATE: StudioState = {
  activeHostId: HOSTS[0].id,
  model: MODEL_OPTIONS[0],
  basePrompt: DEFAULT_BASE_PROMPT,
  activeThreadIdByHost: {},
  threadsByHost: {},
}
