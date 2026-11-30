import { describe, expect, it } from 'vitest'
import { buildPrompt, GRACE_MS, isDue, nextRun, recordRun, reportPath, sanitizeDevTasks, templateTask, type DevTask } from './devTasks'

const at = (y: number, mo: number, d: number, h = 0, mi = 0): number => new Date(y, mo - 1, d, h, mi).getTime()

const task = (over: Partial<DevTask> = {}): DevTask => ({
  id: 't1',
  name: 'Ranní kontrola',
  project: '/p',
  agent: 'claude',
  enabled: true,
  schedule: { kind: 'interval', minutes: 60 },
  catchUp: true,
  edit: 'readonly',
  git: 'none',
  brief: { goal: 'Find bugs', context: '', scope: 'src/', steps: '', checks: 'npm test', donts: 'No commits', done: '', report: '', escalation: '' },
  created: at(2026, 11, 30, 8),
  lastRun: null,
  runs: [],
  ...over
})

describe('nextRun', () => {
  it('counts intervals from the last run, or from creation', () => {
    expect(nextRun(task())).toBe(at(2026, 11, 30, 9))
    expect(nextRun(task({ lastRun: at(2026, 11, 30, 10, 30) }))).toBe(at(2026, 11, 30, 11, 30))
  })

  it('finds the next daily slot on an allowed weekday', () => {
    // 2026-11-30 is a Monday; weekdays only, at 07:30.
    const daily = { kind: 'daily' as const, time: '07:30', days: [1, 2, 3, 4, 5] }
    expect(nextRun(task({ schedule: daily, created: at(2026, 11, 30, 6) }))).toBe(at(2026, 11, 30, 7, 30))
    expect(nextRun(task({ schedule: daily, lastRun: at(2026, 11, 30, 7, 30) }))).toBe(at(2026, 12, 1, 7, 30))
    // Friday's run → Monday.
    expect(nextRun(task({ schedule: daily, lastRun: at(2026, 12, 4, 7, 31) }))).toBe(at(2026, 12, 7, 7, 30))
    expect(nextRun(task({ schedule: { ...daily, days: [] } }))).toBeNull()
  })

  it('runs a one-off once', () => {
    expect(nextRun(task({ schedule: { kind: 'once', at: 5 } }))).toBe(5)
    expect(nextRun(task({ schedule: { kind: 'once', at: 5 }, lastRun: 6 }))).toBeNull()
  })
})

describe('isDue', () => {
  it('is due once the time has come, never when disabled', () => {
    expect(isDue(task(), at(2026, 11, 30, 8, 59))).toEqual({ run: false })
    expect(isDue(task(), at(2026, 11, 30, 9))).toEqual({ run: true })
    expect(isDue(task({ enabled: false }), at(2026, 11, 30, 12))).toEqual({ run: false })
  })

  it('catches a missed run up, or skips it when catching up is off', () => {
    const late = at(2026, 11, 30, 9) + GRACE_MS + 1
    expect(isDue(task(), late)).toEqual({ run: true })
    expect(isDue(task({ catchUp: false }), late)).toEqual({ run: false, skip: true })
    expect(isDue(task({ catchUp: false }), at(2026, 11, 30, 9, 5))).toEqual({ run: true })
  })

  it('counts the next slot from a recorded run', () => {
    const ran = recordRun(task(), { at: at(2026, 11, 30, 9), result: 'started' })
    expect(ran.runs).toHaveLength(1)
    expect(isDue(ran, at(2026, 11, 30, 9, 30))).toEqual({ run: false })
  })
})

describe('prompt', () => {
  const text = (key: string, params?: Record<string, string>): string => `[${key}${params ? ' ' + Object.values(params).join(',') : ''}]`

  it('puts the filled parts under headings, then the rules and the report path', () => {
    const prompt = buildPrompt(task(), at(2026, 11, 30, 9, 5), text)
    expect(prompt).toContain('[devTask.prompt.intro Ranní kontrola]')
    expect(prompt).toContain('## [devTask.part.goal]\nFind bugs')
    expect(prompt).toContain('## [devTask.part.donts]\nNo commits')
    expect(prompt).not.toContain('devTask.part.context')
    expect(prompt).toContain('[devTask.prompt.edit.readonly]')
    expect(prompt).toContain('[devTask.prompt.git.none]')
    expect(prompt).toContain('.afinder/reports/ranni-kontrola-2026-11-30-0905.md')
  })

  it('names reports after the task without diacritics', () => {
    expect(reportPath({ name: 'Žluťoučký kůň!', id: 'x' }, at(2026, 1, 2, 3, 4))).toBe('.afinder/reports/zlutoucky-kun-2026-01-02-0304.md')
    expect(reportPath({ name: '', id: 'abc' }, at(2026, 1, 2))).toBe('.afinder/reports/abc-2026-01-02-0000.md')
  })

  it('fills templates from the dictionary', () => {
    const t = templateTask('tests', (k) => k)
    expect(t.brief.goal).toBe('devTask.tpl.tests.goal')
    expect(t.edit).toBe('edit')
    expect(templateTask('blank', (k) => k).brief.goal).toBe('')
  })
})

describe('sanitizeDevTasks', () => {
  it('keeps valid tasks and drops the rest', () => {
    const list = sanitizeDevTasks([
      task(),
      task({ id: 't1' }), // duplicate id
      { ...task({ id: 'bad agent' }), agent: 'gpt' },
      { ...task({ id: 't2' }), schedule: { kind: 'interval', minutes: 1 } },
      { ...task({ id: 't3' }), schedule: { kind: 'daily', time: '25:00', days: [1] } },
      { ...task({ id: 't4' }), git: 'force-push', brief: { goal: 7 } }
    ])
    expect(list.map((x) => x.id)).toEqual(['t1', 't2', 't4'])
    expect(list[1].schedule).toEqual({ kind: 'interval', minutes: 5 })
    expect(list[2].git).toBe('none')
    expect(list[2].brief.goal).toBe('')
  })
})
