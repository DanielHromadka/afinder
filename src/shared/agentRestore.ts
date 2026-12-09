// Agent conversations that were open in the console when aFinder last ran (it quit, the computer restarted,
// the window closed), so they can be resumed in their folders. Pure parts, shared with the tests.

import { AGENT_KINDS, validSessionId, type AgentKind } from './agentSessions'

export interface OpenAgent {
  agent: AgentKind
  /** The agent's own conversation id (what `claude --resume` takes). */
  id: string
  /** The folder it ran in; agents resume only there. */
  cwd: string
  /** The thread's name as the agent reported it; null until it had one. */
  title: string | null
  /** When it was last seen running (ms). */
  seen: number
}

/** More would be a wall of terminals; the newest win. */
export const MAX_OPEN_AGENTS = 40

const MAX_TITLE = 200

export const openAgentKey = (a: Pick<OpenAgent, 'agent' | 'id'>): string => `${a.agent}:${a.id}`

const absolute = (p: string): boolean => p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\')

/** Valid entries of a stored list, one per conversation (the newest copy), newest first. */
export function sanitizeOpenAgents(raw: unknown): OpenAgent[] {
  if (!Array.isArray(raw)) return []
  const out = new Map<string, OpenAgent>()
  for (const v of raw) {
    if (typeof v !== 'object' || v === null) continue
    const e = v as Record<string, unknown>
    const agent = AGENT_KINDS.find((k) => k === e.agent)
    if (!agent || typeof e.id !== 'string' || !validSessionId(agent, e.id)) continue
    if (typeof e.cwd !== 'string' || !absolute(e.cwd) || e.cwd.length > 4096) continue
    const title = typeof e.title === 'string' && e.title.trim() ? e.title.trim().slice(0, MAX_TITLE) : null
    const seen = typeof e.seen === 'number' && Number.isFinite(e.seen) ? e.seen : 0
    const entry: OpenAgent = { agent, id: e.id, cwd: e.cwd, title, seen }
    const key = openAgentKey(entry)
    const known = out.get(key)
    if (!known || known.seen < seen) out.set(key, entry)
  }
  return [...out.values()].sort((a, b) => b.seen - a.seen).slice(0, MAX_OPEN_AGENTS)
}
