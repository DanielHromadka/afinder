// Dev mode's scheduled agent tasks: at its time a task wakes an AI agent (Claude Code, Codex, OpenCode) in its
// project and hands it a structured brief. This module is the pure part, shared by main (sanitizing the
// stored tasks) and the renderer (scheduler, editor): the types, when a task runs next, the templates and the
// prompt built from a brief.

import { AGENT_KINDS, type AgentKind } from './agentSessions'

export type DevTaskSchedule =
  /** Every `minutes`, counted from the last run (or from when the task was made). */
  | { kind: 'interval'; minutes: number }
  /** At `time` ("HH:MM", local) on the given weekdays (0 = Sunday). */
  | { kind: 'daily'; time: string; days: number[] }
  /** Once, at `at` (ms). */
  | { kind: 'once'; at: number }

/** The brief: what the agent reads when it wakes. Every part is free text; empty parts are left out. */
export interface DevTaskBrief {
  goal: string
  context: string
  /** Files, folders, links, commands to read first. */
  scope: string
  steps: string
  checks: string
  donts: string
  done: string
  report: string
  escalation: string
}

export const BRIEF_PARTS = ['goal', 'context', 'scope', 'steps', 'checks', 'donts', 'done', 'report', 'escalation'] as const satisfies readonly (keyof DevTaskBrief)[]

export type EditPolicy = 'readonly' | 'edit'
export type GitPolicy = 'none' | 'branch' | 'commit'

export interface DevTaskRun {
  at: number
  result: 'started' | 'skipped' | 'failed'
  /** Why it was skipped or failed. */
  note?: string
}

export interface DevTask {
  id: string
  name: string
  /** The Dev mode project (folder) the agent works in. */
  project: string
  agent: AgentKind
  enabled: boolean
  schedule: DevTaskSchedule
  /** A run missed while aFinder was closed happens once after the start; otherwise it is skipped. */
  catchUp: boolean
  edit: EditPolicy
  git: GitPolicy
  brief: DevTaskBrief
  created: number
  lastRun: number | null
  /** Newest first, at most MAX_RUNS. */
  runs: DevTaskRun[]
}

export const MAX_DEV_TASKS = 60
export const MAX_RUNS = 12
const MAX_TEXT = 8000
export const MIN_INTERVAL = 5
const MAX_INTERVAL = 60 * 24 * 31
/** How late a missed run may still start when catching up is off (the scheduler ticks every 30 s). */
export const GRACE_MS = 10 * 60_000

// ---- schedule ------------------------------------------------------------------------------------

/** When the task runs next (ms), or null when it never will (a one-off that ran, no weekday chosen). */
export function nextRun(task: Pick<DevTask, 'schedule' | 'lastRun' | 'created'>): number | null {
  const s = task.schedule
  const base = task.lastRun ?? task.created
  switch (s.kind) {
    case 'interval':
      return base + s.minutes * 60_000
    case 'once':
      return task.lastRun === null ? s.at : null
    case 'daily': {
      if (!s.days.length) return null
      const [h, m] = s.time.split(':').map(Number)
      // The first slot after the last run; a slot already behind `now` is still returned, so it counts as due.
      const from = new Date(base)
      for (let i = 0; i <= 8; i++) {
        const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, h, m, 0, 0)
        if (d.getTime() > base && s.days.includes(d.getDay())) return d.getTime()
      }
      return null
    }
  }
}

export type Due = { run: true } | { run: false; skip?: boolean }

/**
 * Whether the scheduler starts the task now. A run due long ago (aFinder was closed) starts only with
 * catch-up on; without it the slot is skipped (`skip`: record it, so the next slot is counted from now).
 */
export function isDue(task: DevTask, now = Date.now()): Due {
  if (!task.enabled) return { run: false }
  const next = nextRun(task)
  if (next === null || next > now) return { run: false }
  if (!task.catchUp && now - next > GRACE_MS) return { run: false, skip: true }
  return { run: true }
}

// ---- templates -----------------------------------------------------------------------------------

export const TASK_TEMPLATES = ['review', 'tests', 'deps', 'morning', 'blank'] as const
export type TaskTemplate = (typeof TASK_TEMPLATES)[number]

const emptyBrief = (): DevTaskBrief => ({ goal: '', context: '', scope: '', steps: '', checks: '', donts: '', done: '', report: '', escalation: '' })

/**
 * The starting points the editor offers. Written in the user's words later; the texts here come through
 * `text(key)` (the i18n dictionary), so a template is in the user's language.
 */
export function templateTask(template: TaskTemplate, text: (key: string) => string): Pick<DevTask, 'name' | 'schedule' | 'edit' | 'git' | 'brief'> {
  const brief = emptyBrief()
  if (template !== 'blank') for (const part of BRIEF_PARTS) brief[part] = text(`devTask.tpl.${template}.${part}`)
  const schedules: Record<TaskTemplate, DevTaskSchedule> = {
    review: { kind: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] },
    tests: { kind: 'interval', minutes: 120 },
    deps: { kind: 'daily', time: '09:00', days: [1] },
    morning: { kind: 'daily', time: '07:30', days: [1, 2, 3, 4, 5] },
    blank: { kind: 'daily', time: '09:00', days: [1, 2, 3, 4, 5] }
  }
  const edit: EditPolicy = template === 'tests' || template === 'deps' ? 'edit' : 'readonly'
  const git: GitPolicy = template === 'tests' || template === 'deps' ? 'branch' : 'none'
  return { name: template === 'blank' ? '' : text(`devTask.tpl.${template}.name`), schedule: schedules[template], edit, git, brief }
}

// ---- prompt --------------------------------------------------------------------------------------

/** Where the agent writes its report, relative to the project: one file per run. */
export function reportPath(task: Pick<DevTask, 'name' | 'id'>, at: number): string {
  const d = new Date(at)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  const slug =
    task.name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || task.id
  return `.afinder/reports/${slug}-${stamp}.md`
}

/**
 * The prompt the agent starts with: a short frame (it runs unattended, by schedule), the brief's parts as
 * headed sections, the rules for files and git, and where to write the report. `text` gives the headings and
 * rules in the user's language.
 */
export function buildPrompt(task: Pick<DevTask, 'name' | 'id' | 'edit' | 'git' | 'brief'>, at: number, text: (key: string, params?: Record<string, string>) => string): string {
  const report = reportPath(task, at)
  const lines = [text('devTask.prompt.intro', { name: task.name }), '']
  for (const part of BRIEF_PARTS) {
    const body = task.brief[part].trim()
    if (!body) continue
    lines.push(`## ${text(`devTask.part.${part}`)}`, body, '')
  }
  lines.push(`## ${text('devTask.prompt.rules')}`)
  lines.push(`- ${text(`devTask.prompt.edit.${task.edit}`)}`)
  lines.push(`- ${text(`devTask.prompt.git.${task.git}`)}`)
  lines.push(`- ${text('devTask.prompt.unattended')}`)
  lines.push(`- ${text('devTask.prompt.report', { path: report })}`)
  return lines.join('\n')
}

// ---- sanitizing ----------------------------------------------------------------------------------

const AGENTS: readonly AgentKind[] = AGENT_KINDS
const str = (v: unknown, max = MAX_TEXT): string => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function sanitizeSchedule(v: unknown): DevTaskSchedule | null {
  if (typeof v !== 'object' || v === null) return null
  const s = v as Record<string, unknown>
  if (s.kind === 'interval') {
    const minutes = num(s.minutes)
    return minutes === null ? null : { kind: 'interval', minutes: Math.round(Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, minutes))) }
  }
  if (s.kind === 'daily') {
    const time = typeof s.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) ? s.time : null
    const days = Array.isArray(s.days) ? [...new Set(s.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : []
    return time ? { kind: 'daily', time, days } : null
  }
  if (s.kind === 'once') {
    const at = num(s.at)
    return at === null ? null : { kind: 'once', at }
  }
  return null
}

/** Tasks from settings.json or the renderer: anything malformed is dropped, texts are capped. */
export function sanitizeDevTasks(value: unknown): DevTask[] {
  if (!Array.isArray(value)) return []
  const out: DevTask[] = []
  const ids = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null || out.length >= MAX_DEV_TASKS) continue
    const t = raw as Record<string, unknown>
    const id = typeof t.id === 'string' && /^[\w-]{1,40}$/.test(t.id) ? t.id : null
    const schedule = sanitizeSchedule(t.schedule)
    const project = str(t.project, 4096)
    if (!id || ids.has(id) || !schedule || !project || !AGENTS.includes(t.agent as AgentKind)) continue
    ids.add(id)
    const b = (typeof t.brief === 'object' && t.brief !== null ? t.brief : {}) as Record<string, unknown>
    const brief = emptyBrief()
    for (const part of BRIEF_PARTS) brief[part] = str(b[part])
    const runs = Array.isArray(t.runs)
      ? t.runs
          .filter((r): r is DevTaskRun => typeof r === 'object' && r !== null && num((r as DevTaskRun).at) !== null && ['started', 'skipped', 'failed'].includes((r as DevTaskRun).result))
          .slice(0, MAX_RUNS)
          .map((r) => ({ at: r.at, result: r.result, ...(typeof r.note === 'string' ? { note: r.note.slice(0, 300) } : {}) }))
      : []
    out.push({
      id,
      name: str(t.name, 120),
      project,
      agent: t.agent as AgentKind,
      enabled: t.enabled === true,
      schedule,
      catchUp: t.catchUp !== false,
      edit: t.edit === 'edit' ? 'edit' : 'readonly',
      git: t.git === 'branch' || t.git === 'commit' ? t.git : 'none',
      brief,
      created: num(t.created) ?? Date.now(),
      lastRun: num(t.lastRun),
      runs
    })
  }
  return out
}

/** The task after a run (or a skipped slot): last run, newest history entry first. */
export function recordRun(task: DevTask, run: DevTaskRun): DevTask {
  return { ...task, lastRun: run.at, runs: [run, ...task.runs].slice(0, MAX_RUNS) }
}
