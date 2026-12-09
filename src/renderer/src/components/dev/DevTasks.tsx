import { useEffect, useMemo, useState } from 'react'
import { AGENT_KINDS, AGENT_NAMES, type AgentKind } from '@shared/agentSessions'
import {
  BRIEF_PARTS,
  buildPrompt,
  MIN_INTERVAL,
  nextRun,
  TASK_TEMPLATES,
  templateTask,
  type DevTask,
  type DevTaskSchedule,
  type TaskTemplate
} from '@shared/devTasks'
import { t, type MessageKey } from '@shared/i18n'
import { joinPath } from '@shared/paths'
import type { FileEntry, TerminalProfiles } from '@shared/types'
import { promptText } from '../../app/useDevTaskScheduler'
import { formatDate } from '../../lib/format'
import type { MenuItem, MenuState } from '../ContextMenu'
import { PROFILE_BADGE } from '../ConsolePanel'

// Dev mode's scheduled agent tasks of one project: the list (schedule, next and last run, on/off) and the
// editor of the selected task. A task's brief is structured – goal, where to look, steps, checks, what not to do,
// when it is done, the report – and becomes the agent's first prompt (@shared/devTasks buildPrompt), shown
// below the editor exactly as the agent will get it. The agents' reports land in .afinder/reports.

const api = window.api
const REPORTS = '.afinder/reports'

interface Props {
  project: string
  /** The task to select first (opened from the sidebar's overview). */
  initialTask?: string
  tasks: DevTask[]
  profiles: TerminalProfiles | null
  onChange(tasks: DevTask[]): void
  onRunNow(task: DevTask): void
  /** The task's live session, if its last run still works. */
  sessionOf(taskId: string): string | null
  onShowSession(id: string): void
  onOpenFile(path: string): void
  showMenu(menu: MenuState): void
}

const newId = (): string => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Weekday names in the UI language, Monday first as on a European calendar. */
function weekdays(): { day: number; label: string }[] {
  const format = new Intl.DateTimeFormat(document.documentElement.lang || undefined, { weekday: 'short' })
  // 2026-11-30 was a Monday.
  return [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, label: format.format(new Date(2026, 10, 29 + (day === 0 ? 7 : day))) }))
}

export function scheduleLabel(s: DevTaskSchedule): string {
  if (s.kind === 'interval') return s.minutes % 60 === 0 ? t('devTask.everyHours', { count: s.minutes / 60 }) : t('devTask.everyMinutes', { count: s.minutes })
  if (s.kind === 'once') return t('devTask.onceAt', { when: formatDate(s.at) })
  const names = weekdays()
  const days = s.days.length === 7 ? t('devTask.everyDay') : s.days.length === 5 && [1, 2, 3, 4, 5].every((d) => s.days.includes(d)) ? t('devTask.workdays') : names.filter((n) => s.days.includes(n.day)).map((n) => n.label).join(' ')
  return `${days} ${s.time}`
}

/** "2026-11-30T09:00" for a datetime-local input. */
const localInput = (ms: number): string => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

export function DevTasks(p: Props): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(p.initialTask ?? p.tasks[0]?.id ?? null)
  const [draft, setDraft] = useState<DevTask | null>(null)
  const [reports, setReports] = useState<FileEntry[]>([])
  const [, setTick] = useState(0)
  const task = draft ?? p.tasks.find((x) => x.id === selected) ?? null
  const dirty = draft !== null

  // "Next run" and "running" move with the clock.
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 15_000)
    return () => clearInterval(timer)
  }, [])

  const reportsDir = joinPath(p.project, REPORTS.split('/').join(p.project.includes('\\') ? '\\' : '/'))
  const lastRunKey = p.tasks.map((x) => x.lastRun).join()
  useEffect(() => {
    void api.list(reportsDir).then(
      (l) => setReports(l.entries.filter((e) => !e.isDir && e.name.endsWith('.md')).sort((a, b) => b.modified - a.modified).slice(0, 30)),
      () => setReports([])
    )
  }, [reportsDir, lastRunKey])

  const edit = (patch: Partial<DevTask>): void => {
    if (task) setDraft({ ...task, ...patch })
  }
  const editBrief = (part: (typeof BRIEF_PARTS)[number], value: string): void => {
    if (task) setDraft({ ...task, brief: { ...task.brief, [part]: value } })
  }

  const create = (template: TaskTemplate): void => {
    const base = templateTask(template, (k) => t(k as MessageKey))
    const agent = AGENT_KINDS.find((a) => p.profiles?.[a]) ?? 'claude'
    const fresh: DevTask = { id: newId(), project: p.project, agent, enabled: false, catchUp: true, created: Date.now(), lastRun: null, runs: [], ...base }
    setSelected(fresh.id)
    setDraft(fresh)
  }
  const newMenu = (e: React.MouseEvent): void => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const items: MenuItem[] = TASK_TEMPLATES.map((tpl) => ({ label: t(`devTask.template.${tpl}`), onClick: () => create(tpl) }))
    p.showMenu({ x: r.left, y: r.bottom + 2, items })
  }

  const save = (): void => {
    if (!draft) return
    const named = { ...draft, name: draft.name.trim() || t('devTask.untitled') }
    const exists = p.tasks.some((x) => x.id === named.id)
    p.onChange(exists ? p.tasks.map((x) => (x.id === named.id ? named : x)) : [...p.tasks, named])
    setDraft(null)
  }
  const remove = (id: string): void => {
    p.onChange(p.tasks.filter((x) => x.id !== id))
    setDraft(null)
    setSelected(p.tasks.find((x) => x.id !== id)?.id ?? null)
  }
  const toggle = (x: DevTask): void => p.onChange(p.tasks.map((y) => (y.id === x.id ? { ...y, enabled: !y.enabled } : y)))
  const select = (id: string): void => {
    setDraft(null)
    setSelected(id)
  }

  const preview = useMemo(() => (task ? buildPrompt(task, Date.now(), promptText) : ''), [task])
  const setSchedule = (kind: DevTaskSchedule['kind']): void => {
    if (!task || task.schedule.kind === kind) return
    edit({ schedule: kind === 'interval' ? { kind, minutes: 60 } : kind === 'daily' ? { kind, time: '09:00', days: [1, 2, 3, 4, 5] } : { kind, at: Date.now() + 3_600_000 } })
  }

  return (
    <div className="dv-tasks">
      <aside className="dv-task-list">
        <div className="dv-graph-list-head dv-task-list-head">
          <span>{t('devTask.title')}</span>
          <button className="dv-btn" onClick={newMenu}>
            + {t('devTask.new')}
          </button>
        </div>
        {p.tasks.map((x) => {
          const next = x.enabled ? nextRun(x) : null
          const last = x.runs[0]
          const running = p.sessionOf(x.id)
          return (
            <div key={x.id} className={`dv-task${x.id === task?.id ? ' current' : ''}${x.enabled ? '' : ' off'}`} onClick={() => select(x.id)}>
              <div className="dv-task-line">
                <span className={`console-badge ${x.agent}`}>{PROFILE_BADGE[x.agent]}</span>
                <span className="dv-ellipsis dv-task-name">{x.name}</span>
                <label className="dv-switch" title={t(x.enabled ? 'devTask.disable' : 'devTask.enable')} onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={x.enabled} onChange={() => toggle(x)} />
                  <span />
                </label>
              </div>
              <div className="dv-task-sub">⏰ {scheduleLabel(x.schedule)}</div>
              <div className="dv-task-sub">
                {running ? (
                  <button className="dv-link" onClick={(e) => (e.stopPropagation(), p.onShowSession(running))}>
                    <span className="status-dot working" /> {t('devTask.running')}
                  </button>
                ) : next !== null ? (
                  t('devTask.next', { when: formatDate(Math.max(next, Date.now())) })
                ) : (
                  t(x.enabled ? 'devTask.noNext' : 'devTask.disabled')
                )}
              </div>
              {last && <div className={`dv-task-sub dv-run ${last.result}`}>{t(`devTask.run.${last.result}`, { when: formatDate(last.at) })}{last.note ? ` · ${last.note}` : ''}</div>}
            </div>
          )
        })}
        {p.tasks.length === 0 && <div className="dv-side-empty">{t('devTask.empty')}</div>}
        {reports.length > 0 && (
          <>
            <div className="dv-graph-list-head">{t('devTask.reports')}</div>
            {reports.map((r) => (
              <div key={r.path} className="dv-graph-item" title={r.path} onClick={() => p.onOpenFile(r.path)}>
                <span className="dv-ellipsis">{r.name}</span>
              </div>
            ))}
          </>
        )}
      </aside>

      {task ? (
        <section className="dv-task-editor">
          <div className="dv-task-toolbar">
            <input className="dv-input dv-task-title" value={task.name} placeholder={t('devTask.name')} onChange={(e) => edit({ name: e.target.value })} />
            <span className="dv-spacer" />
            {dirty && <span className="dv-muted">{t('devTask.unsaved')}</span>}
            <button className="dv-btn" disabled={!p.tasks.some((x) => x.id === task.id) || dirty} title={t('devTask.runNowHint')} onClick={() => p.onRunNow(task)}>
              ▶ {t('devTask.runNow')}
            </button>
            {p.tasks.some((x) => x.id === task.id) && (
              <button className="dv-btn" onClick={() => remove(task.id)}>
                {t('devTask.delete')}
              </button>
            )}
            {dirty && (
              <button className="dv-btn" onClick={() => setDraft(null)}>
                {t('devTask.discard')}
              </button>
            )}
            <button className="dv-btn primary" disabled={!dirty} onClick={save}>
              {t('devTask.save')}
            </button>
          </div>

          <div className="dv-task-form">
            <div className="dv-form-row">
              <label>{t('devTask.agent')}</label>
              <select className="dv-input" value={task.agent} onChange={(e) => edit({ agent: e.target.value as AgentKind })}>
                {AGENT_KINDS.map((a) => (
                  <option key={a} value={a}>
                    {AGENT_NAMES[a]}
                    {p.profiles && !p.profiles[a] ? ` (${t('devTask.notInstalled')})` : ''}
                  </option>
                ))}
              </select>
              <label className="dv-check">
                <input type="checkbox" checked={task.enabled} onChange={(e) => edit({ enabled: e.target.checked })} /> {t('devTask.enabled')}
              </label>
            </div>

            <div className="dv-form-row">
              <label>{t('devTask.schedule')}</label>
              <select className="dv-input" value={task.schedule.kind} onChange={(e) => setSchedule(e.target.value as DevTaskSchedule['kind'])}>
                <option value="daily">{t('devTask.kind.daily')}</option>
                <option value="interval">{t('devTask.kind.interval')}</option>
                <option value="once">{t('devTask.kind.once')}</option>
              </select>
              {task.schedule.kind === 'interval' && (
                <>
                  <input
                    className="dv-input dv-narrow"
                    type="number"
                    min={MIN_INTERVAL}
                    step={5}
                    value={task.schedule.minutes}
                    onChange={(e) => edit({ schedule: { kind: 'interval', minutes: Math.max(MIN_INTERVAL, Number(e.target.value) || MIN_INTERVAL) } })}
                  />
                  <span className="dv-muted">{t('devTask.minutes')}</span>
                </>
              )}
              {task.schedule.kind === 'daily' &&
                (() => {
                  const s = task.schedule
                  return (
                    <>
                      <input className="dv-input dv-narrow" type="time" value={s.time} onChange={(e) => e.target.value && edit({ schedule: { ...s, time: e.target.value } })} />
                      <div className="dv-days">
                        {weekdays().map(({ day, label }) => (
                          <button
                            key={day}
                            className={s.days.includes(day) ? 'on' : ''}
                            onClick={() => edit({ schedule: { ...s, days: s.days.includes(day) ? s.days.filter((d) => d !== day) : [...s.days, day].sort() } })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </>
                  )
                })()}
              {task.schedule.kind === 'once' && (
                <input
                  className="dv-input"
                  type="datetime-local"
                  value={localInput(task.schedule.at)}
                  onChange={(e) => {
                    const at = new Date(e.target.value).getTime()
                    if (Number.isFinite(at)) edit({ schedule: { kind: 'once', at } })
                  }}
                />
              )}
              <label className="dv-check" title={t('devTask.catchUpHint')}>
                <input type="checkbox" checked={task.catchUp} onChange={(e) => edit({ catchUp: e.target.checked })} /> {t('devTask.catchUp')}
              </label>
            </div>

            <div className="dv-form-row">
              <label>{t('devTask.permissions')}</label>
              <select className="dv-input" value={task.edit} onChange={(e) => edit({ edit: e.target.value as DevTask['edit'] })}>
                <option value="readonly">{t('devTask.edit.readonly')}</option>
                <option value="edit">{t('devTask.edit.edit')}</option>
              </select>
              <select className="dv-input" value={task.git} onChange={(e) => edit({ git: e.target.value as DevTask['git'] })}>
                <option value="none">{t('devTask.git.none')}</option>
                <option value="branch">{t('devTask.git.branch')}</option>
                <option value="commit">{t('devTask.git.commit')}</option>
              </select>
            </div>

            {BRIEF_PARTS.map((part) => (
              <div key={part} className="dv-brief-part">
                <label>
                  <strong>{t(`devTask.part.${part}`)}</strong>
                  <span className="dv-muted">{t(`devTask.hint.${part}`)}</span>
                </label>
                <textarea className="dv-input" rows={part === 'goal' || part === 'context' ? 2 : 4} value={task.brief[part]} onChange={(e) => editBrief(part, e.target.value)} spellCheck={false} />
              </div>
            ))}

            <details className="dv-prompt-preview">
              <summary>{t('devTask.preview')}</summary>
              <pre>{preview}</pre>
            </details>
          </div>
        </section>
      ) : (
        <div className="dv-empty">
          <h2>{t('devTask.title')}</h2>
          <p>{t('devTask.intro')}</p>
          <button className="dv-btn primary" onClick={newMenu}>
            + {t('devTask.new')}
          </button>
        </div>
      )}
    </div>
  )
}
