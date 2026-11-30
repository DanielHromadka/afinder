// Dev mode's CI and deployment status: GitHub Actions runs of a project, read through the GitHub CLI
// (services/devCi.ts runs `gh run list --json …`). This module is the pure part: the types, the parser of gh's
// JSON, which runs count as deployments, the summary per workflow and the brief that hands a failure to an agent.

export type RunState = 'success' | 'failure' | 'running' | 'queued' | 'cancelled' | 'skipped' | 'neutral'

export interface CiRun {
  id: number
  workflow: string
  title: string
  branch: string
  sha: string
  event: string
  state: RunState
  url: string
  created: number
  updated: number
  /** A deploy, release or publish workflow. */
  deploy: boolean
}

export interface CiStatus {
  /** null when the project is not on GitHub (or gh cannot tell). */
  repo: string | null
  runs: CiRun[]
  /** Why there are no runs: gh is missing, not signed in, … (null when all is well). */
  problem: 'noGh' | 'notSignedIn' | 'noRepo' | null
}

/** Workflow names that publish something: their latest run is the deployment status. */
const DEPLOY = /deploy|release|publish|pages|\bcd\b|ship|production|staging/i

export function runState(status: string, conclusion: string): RunState {
  if (status === 'in_progress') return 'running'
  if (status === 'queued' || status === 'waiting' || status === 'pending' || status === 'requested') return 'queued'
  switch (conclusion) {
    case 'success':
      return 'success'
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
    case 'action_required':
      return 'failure'
    case 'cancelled':
      return 'cancelled'
    case 'skipped':
      return 'skipped'
    default:
      return 'neutral'
  }
}

/** `gh run list --json databaseId,workflowName,status,conclusion,headBranch,headSha,event,displayTitle,url,createdAt,updatedAt` */
export function parseRuns(json: unknown): CiRun[] {
  if (!Array.isArray(json)) return []
  const out: CiRun[] = []
  for (const r of json as Record<string, unknown>[]) {
    const id = typeof r.databaseId === 'number' ? r.databaseId : null
    const url = typeof r.url === 'string' && r.url.startsWith('https://github.com/') ? r.url : null
    if (id === null || !url) continue
    const workflow = String(r.workflowName ?? '')
    out.push({
      id,
      workflow,
      title: String(r.displayTitle ?? ''),
      branch: String(r.headBranch ?? ''),
      sha: String(r.headSha ?? ''),
      event: String(r.event ?? ''),
      state: runState(String(r.status ?? ''), String(r.conclusion ?? '')),
      url,
      created: Date.parse(String(r.createdAt ?? '')) || 0,
      updated: Date.parse(String(r.updatedAt ?? '')) || 0,
      deploy: DEPLOY.test(workflow)
    })
  }
  return out.sort((a, b) => b.created - a.created)
}

/** The newest run of each workflow (on `branch` when given), deployments first, then by name. */
export function latestPerWorkflow(runs: readonly CiRun[], branch?: string | null): CiRun[] {
  const seen = new Map<string, CiRun>()
  for (const r of runs) if ((!branch || r.branch === branch) && !seen.has(r.workflow)) seen.set(r.workflow, r)
  return [...seen.values()].sort((a, b) => Number(b.deploy) - Number(a.deploy) || a.workflow.localeCompare(b.workflow))
}

/** One word for the project in the sidebar: the worst state among the latest runs of its workflows. */
export function overall(runs: readonly CiRun[], branch?: string | null): RunState | null {
  const latest = latestPerWorkflow(runs, branch)
  if (!latest.length) return null
  for (const state of ['failure', 'running', 'queued', 'cancelled', 'success'] as const) if (latest.some((r) => r.state === state)) return state
  return 'neutral'
}

/** The lines of a failed log worth reading: the tail of each failed step, with gh's job/step prefixes and timestamps removed. */
export function trimFailedLog(log: string, maxLines = 400): string {
  const lines = log
    .split(/\r?\n/)
    // "job\tstep\t2026-11-30T12:02:49.4317920Z message" → "message"
    .map((l) => l.replace(/^[^\t]*\t[^\t]*\t/, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ''))
    .filter((l) => l.trim() !== '')
  return lines.slice(-maxLines).join('\n')
}

/** The brief for "Fix CI with agent". */
export function ciFixPrompt(run: CiRun, log: string, text: (key: string, params?: Record<string, string>) => string): string {
  return [
    text('devCi.fix.intro', { workflow: run.workflow, branch: run.branch, sha: run.sha.slice(0, 7), url: run.url }),
    '',
    `## ${text('devCi.fix.log')}`,
    '```',
    log.slice(-12000),
    '```',
    '',
    `## ${text('devChecks.debug.steps')}`,
    text('devCi.fix.steps'),
    '',
    `## ${text('devChecks.debug.donts')}`,
    text('devCi.fix.donts')
  ].join('\n')
}
