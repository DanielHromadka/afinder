import { describe, expect, it } from 'vitest'
import { ciFixPrompt, latestPerWorkflow, overall, parseRuns, runState, trimFailedLog } from './devCi'

const raw = [
  { databaseId: 3, workflowName: 'Release', status: 'completed', conclusion: 'failure', headBranch: 'main', headSha: 'abcdef1234', event: 'push', displayTitle: 'B', url: 'https://github.com/o/r/actions/runs/3', createdAt: '2026-11-30T12:00:00Z', updatedAt: '2026-11-30T12:05:00Z' },
  { databaseId: 2, workflowName: 'CI', status: 'in_progress', conclusion: '', headBranch: 'main', headSha: 'abcdef1234', event: 'push', displayTitle: 'B', url: 'https://github.com/o/r/actions/runs/2', createdAt: '2026-11-30T12:00:01Z', updatedAt: '2026-11-30T12:01:00Z' },
  { databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'success', headBranch: 'main', headSha: '0000000', event: 'push', displayTitle: 'A', url: 'https://github.com/o/r/actions/runs/1', createdAt: '2026-11-29T10:00:00Z', updatedAt: '2026-11-29T10:05:00Z' },
  { databaseId: 4, workflowName: 'CI', status: 'completed', conclusion: 'success', headBranch: 'feature', headSha: '1', event: 'pull_request', displayTitle: 'F', url: 'https://github.com/o/r/actions/runs/4', createdAt: '2026-11-28T10:00:00Z', updatedAt: '' },
  { databaseId: 5, workflowName: 'Evil', url: 'javascript:alert(1)' }
]

describe('devCi', () => {
  const runs = parseRuns(raw)

  it('parses runs, newest first, drops bad urls and marks deployments', () => {
    expect(runs.map((r) => r.id)).toEqual([2, 3, 1, 4])
    expect(runs.find((r) => r.id === 3)).toMatchObject({ state: 'failure', deploy: true, workflow: 'Release' })
    expect(runs[0]).toMatchObject({ state: 'running', deploy: false })
  })

  it('maps statuses', () => {
    expect(runState('queued', '')).toBe('queued')
    expect(runState('completed', 'timed_out')).toBe('failure')
    expect(runState('completed', 'cancelled')).toBe('cancelled')
  })

  it('summarises the newest run per workflow, deployments first, and the worst state', () => {
    expect(latestPerWorkflow(runs, 'main').map((r) => r.id)).toEqual([3, 2])
    expect(latestPerWorkflow(runs, 'feature').map((r) => r.id)).toEqual([4])
    expect(overall(runs, 'main')).toBe('failure')
    expect(overall(runs, 'feature')).toBe('success')
    expect(overall(runs, 'nope')).toBeNull()
  })

  it('trims failed logs and builds the fix brief', () => {
    const log = 'build\tRun npm\t2026-11-30T12:02:49.4317920Z Error: boom\nbuild\tRun npm\t2026-11-30T12:02:49.5Z ##[error]exit 1\n'
    expect(trimFailedLog(log)).toBe('Error: boom\n##[error]exit 1')
    const prompt = ciFixPrompt(runs[1], 'Error: boom', (k, p) => `[${k}${p ? ' ' + Object.values(p).join('|') : ''}]`)
    expect(prompt).toContain('[devCi.fix.intro Release|main|abcdef1|https://github.com/o/r/actions/runs/3]')
    expect(prompt).toContain('```\nError: boom\n```')
  })
})
