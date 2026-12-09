import { useCallback, useEffect, useState } from 'react'
import { openAgentKey, type OpenAgent } from '@shared/agentRestore'
import type { AgentSession } from '@shared/agentSessions'
import type { TerminalProfiles } from '@shared/types'
import { folderLabel } from '@renderer/lib/places'

// Agent conversations that ran in the console before aFinder quit or the computer restarted, and run nowhere
// now: main keeps the list, every window shows the same one and follows its changes.

const api = window.api

export interface RestorableAgents {
  list: OpenAgent[]
  /** Resumes them one by one in their folders (agents not installed are skipped). */
  restore(entries: OpenAgent[]): Promise<void>
  /** Stops offering them; null = all. */
  dismiss(entries: OpenAgent[] | null): void
}

/** What resuming a remembered conversation takes. */
export const asSession = (e: OpenAgent): AgentSession => ({ agent: e.agent, id: e.id, cwd: e.cwd, title: e.title ?? folderLabel(e.cwd), updated: e.seen })

export function useRestorableAgents(options: { profiles: TerminalProfiles | null; resume(session: AgentSession): Promise<boolean>; showError(err: unknown): void }): RestorableAgents {
  const { profiles, resume, showError } = options
  const [list, setList] = useState<OpenAgent[]>([])

  useEffect(() => {
    let live = true
    const load = (): void => void api.terminal.restorable().then((l) => live && setList(l), () => undefined)
    load()
    const off = api.terminal.onRestorableChanged(load)
    return () => {
      live = false
      off()
    }
  }, [])

  const restore = useCallback(
    async (entries: OpenAgent[]): Promise<void> => {
      // In order, so the sessions keep it and the last one ends up shown.
      for (const e of entries) {
        if (profiles && !profiles[e.agent]) continue
        await resume(asSession(e))
      }
    },
    [profiles, resume]
  )

  const dismiss = useCallback(
    (entries: OpenAgent[] | null): void => {
      void api.terminal.dismissRestorable(entries ? entries.map(openAgentKey) : null).catch(showError)
    },
    [showError]
  )

  return { list, restore, dismiss }
}
