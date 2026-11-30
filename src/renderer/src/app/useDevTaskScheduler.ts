import { useEffect, useRef } from 'react'
import { buildPrompt, isDue, recordRun, type DevTask, type DevTaskRun } from '@shared/devTasks'
import { t, type MessageKey } from '@shared/i18n'
import type { Settings, TerminalProfiles } from '@shared/types'
import type { ConsoleSessions } from './useConsoleSessions'

// Wakes Dev mode's scheduled agent tasks (@shared/devTasks): every TICK_MS the main window looks for due tasks
// and starts each as an ordinary agent session with its brief as the first prompt, so it shows as a tile in Dev
// mode and the console. Only the main window schedules, or every open window would start the same task.
// A task whose previous run still works is skipped rather than started twice.

const TICK_MS = 30_000
const api = window.api

export interface DevTaskScheduler {
  /** Starts the task now (the editor's Run now), whatever its schedule. */
  runNow(task: DevTask): Promise<void>
  /** The session the task's last run started in this window, while it is still open. */
  sessionOf(taskId: string): string | null
}

/** The texts of the prompt in the user's language (keys from @shared/devTasks). */
export const promptText = (key: string, params?: Record<string, string>): string => t(key as MessageKey, params)

export function useDevTaskScheduler(options: {
  settings: Settings | null
  updateSettings(patch: Partial<Settings>): void
  consoles: ConsoleSessions
  profiles: TerminalProfiles | null
}): DevTaskScheduler {
  const latest = useRef(options)
  latest.current = options
  /** Task id → session id of its last run. */
  const sessions = useRef(new Map<string, string>())
  const busy = useRef(new Set<string>())
  const main = api.initialPath === null

  /** Tasks written but not yet back from settings: two runs recorded in one tick must not undo each other. */
  const written = useRef<DevTask[] | null>(null)
  const stored = options.settings?.devTasks
  useEffect(() => {
    written.current = null
  }, [stored])
  /** Saves a run into the newest list of tasks (the user may have edited them meanwhile). */
  const record = (id: string, run: DevTaskRun): void => {
    const tasks = written.current ?? latest.current.settings?.devTasks ?? []
    const next = tasks.map((x) => (x.id === id ? recordRun(x, run) : x))
    written.current = next
    latest.current.updateSettings({ devTasks: next })
  }

  const alive = (taskId: string): boolean => {
    const id = sessions.current.get(taskId)
    const s = id ? latest.current.consoles.sessions.find((x) => x.id === id) : undefined
    return !!s && s.exitCode === null && s.agent?.running !== false
  }

  const start = async (task: DevTask): Promise<void> => {
    if (busy.current.has(task.id)) return
    const now = Date.now()
    if (alive(task.id)) return record(task.id, { at: now, result: 'skipped', note: t('devTask.run.stillRunning') })
    if (latest.current.profiles && !latest.current.profiles[task.agent]) return record(task.id, { at: now, result: 'failed', note: t('devTask.run.notInstalled') })
    busy.current.add(task.id)
    try {
      const id = await latest.current.consoles.open(task.agent, task.project, buildPrompt(task, now, promptText), `⏰ ${task.name}`)
      if (id) sessions.current.set(task.id, id)
      record(task.id, id ? { at: now, result: 'started' } : { at: now, result: 'failed', note: t('devTask.run.startFailed') })
    } finally {
      busy.current.delete(task.id)
    }
  }

  useEffect(() => {
    if (!main) return
    const tick = (): void => {
      const tasks = latest.current.settings?.devTasks ?? []
      const now = Date.now()
      for (const task of tasks) {
        const due = isDue(task, now)
        if (due.run) void start(task)
        else if (due.skip) record(task.id, { at: now, result: 'skipped', note: t('devTask.run.missed') })
      }
    }
    // The first look waits for the installed agents (and lets the window settle after a start).
    const first = setTimeout(tick, 5000)
    const timer = setInterval(tick, TICK_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [main])

  return {
    runNow: start,
    sessionOf: (taskId) => (alive(taskId) ? (sessions.current.get(taskId) ?? null) : null)
  }
}
