// Remembers which agent conversations run in the console (<userData>/open-agents.json), so after a restart,
// a quit or a closed window they can be resumed. A conversation is forgotten only when the user ends it: closes
// its session or quits the agent while aFinder runs. Once the app starts quitting the list is frozen, since the
// shells and agents dying with it are not the user's choice.

import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { IPC } from '@shared/types'
import { MAX_OPEN_AGENTS, openAgentKey, sanitizeOpenAgents, type OpenAgent } from '@shared/agentRestore'
import type { AgentKind } from '@shared/agentSessions'
import { readJsonFile, writeJsonFile } from './jsonStore'

export class OpenAgents {
  private entries: Map<string, OpenAgent> | null = null
  /** Console session id → the conversation running in it. */
  private live = new Map<string, string>()
  private frozen = false
  private offered = false

  constructor(private readonly file = (): string => path.join(app.getPath('userData'), 'open-agents.json')) {}

  /** Read on first use: userData is final only once the app has started. */
  private list(): Map<string, OpenAgent> {
    if (this.entries) return this.entries
    const read = readJsonFile<unknown>(this.file())
    const stored = read.status === 'ok' ? sanitizeOpenAgents(read.value) : []
    this.entries = new Map(stored.map((e) => [openAgentKey(e), e]))
    return this.entries
  }

  /** The agent in console session `terminal` runs this conversation (the id may change: /clear, a new thread). */
  seen(terminal: string, agent: AgentKind, id: string, cwd: string, title: string | null): void {
    if (this.frozen) return
    const entries = this.list()
    const key = openAgentKey({ agent, id })
    const before = this.live.get(terminal)
    if (before && before !== key) entries.delete(before)
    this.live.set(terminal, key)
    const known = entries.get(key)
    const changed = !known || known.cwd !== cwd || (title !== null && known.title !== title) || before !== key
    // `seen` moves only on real changes, so a running agent does not rewrite the file every poll.
    entries.set(key, { agent, id, cwd, title: title ?? known?.title ?? null, seen: changed ? Date.now() : (known?.seen ?? Date.now()) })
    if (changed) this.save()
  }

  /** The user ended the conversation in this session (closed it, or quit the agent). */
  ended(terminal: string): void {
    if (this.frozen) return
    const key = this.live.get(terminal)
    this.live.delete(terminal)
    if (key && this.list().delete(key)) this.save()
  }

  /** The session went away with its window: the conversation stays restorable. */
  detach(terminal: string): void {
    this.live.delete(terminal)
    this.changed()
  }

  /** The app is quitting: whatever still runs is what to offer next time. */
  freeze(): void {
    this.frozen = true
  }

  /** Conversations not running in any session, newest first. */
  restorable(): OpenAgent[] {
    const running = new Set(this.live.values())
    return [...this.list().entries()].filter(([key]) => !running.has(key)).map(([, e]) => e).sort((a, b) => b.seen - a.seen)
  }

  /** restorable(), but only on the first ask of this run (the offer when the first window opens). */
  offer(): OpenAgent[] {
    if (this.offered) return []
    this.offered = true
    return this.restorable()
  }

  /** Forgets conversations the user does not want back (all restorable ones with null). */
  dismiss(keys: string[] | null): void {
    const drop = new Set(keys ?? this.restorable().map(openAgentKey))
    const running = new Set(this.live.values())
    let any = false
    for (const key of drop) if (!running.has(key) && this.list().delete(key)) any = true
    if (any) this.save()
  }

  private save(): void {
    const newest = [...this.list().values()].sort((a, b) => b.seen - a.seen).slice(0, MAX_OPEN_AGENTS)
    try {
      writeJsonFile(this.file(), newest)
    } catch (err) {
      console.error('open-agents.json not saved', err)
    }
    this.changed()
  }

  /** Every window's list of restorable conversations follows. */
  private changed(): void {
    for (const win of BrowserWindow.getAllWindows()) if (!win.webContents.isDestroyed()) win.webContents.send(IPC.agentsRestorableChanged)
  }
}
