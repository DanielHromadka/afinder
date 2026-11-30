// Dev mode's CI and deployment status: GitHub Actions runs of a project through the GitHub CLI (`gh`), which
// already holds the user's sign-in; aFinder stores no token. gh runs with an argument array in the project folder,
// found in the login shell's PATH. AFINDER_GH_CMD replaces it with a stand-in for the smoke test.

import { execFile } from 'node:child_process'
import { parseRuns, trimFailedLog, type CiStatus } from '@shared/devCi'
import { t } from '@shared/i18n'
import { loginPath } from './devChecks'
import * as files from './fileSystem'
import { sessionEnv } from './terminals'
import * as vfs from './vfs'

const FIELDS = 'databaseId,workflowName,status,conclusion,headBranch,headSha,event,displayTitle,url,createdAt,updatedAt'
const TIMEOUT_MS = 30_000
const MAX_LOG = 4 * 1024 * 1024

class GhError extends Error {
  constructor(
    message: string,
    readonly kind: 'noGh' | 'notSignedIn' | 'noRepo' | 'other'
  ) {
    super(message)
  }
}

async function gh(cwd: string, args: string[]): Promise<string> {
  const env = { ...sessionEnv(), PATH: await loginPath(), GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' }
  return new Promise((resolve, reject) => {
    execFile(process.env.AFINDER_GH_CMD || 'gh', args, { cwd, env, timeout: TIMEOUT_MS, maxBuffer: MAX_LOG, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve(String(stdout))
      const text = `${stderr}`.trim()
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new GhError(t('devCi.noGh'), 'noGh'))
      if (/gh auth login|not logged|authentication/i.test(text)) return reject(new GhError(t('devCi.notSignedIn'), 'notSignedIn'))
      if (/no git remote|not a git repository|none of the git remotes|could not determine/i.test(text)) return reject(new GhError(t('devCi.noRepo'), 'noRepo'))
      reject(new GhError(text.split('\n').slice(-3).join('\n') || err.message, 'other'))
    })
  })
}

async function localRoot(root: unknown): Promise<string> {
  const dir = files.validatePath(root)
  if (await vfs.isVirtual(dir)) throw new Error(t('dev.graph.localOnly'))
  return dir
}

const runId = (id: unknown): string => {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw new Error('Bad run id.')
  return String(id)
}

/** The project's latest runs; a missing gh, sign-in or GitHub remote is a state, not an error. */
export async function status(root: unknown): Promise<CiStatus> {
  const dir = await localRoot(root)
  try {
    const [repo, runs] = await Promise.all([gh(dir, ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']), gh(dir, ['run', 'list', '--limit', '40', '--json', FIELDS])])
    return { repo: repo.trim() || null, runs: parseRuns(JSON.parse(runs)), problem: null }
  } catch (err) {
    if (err instanceof GhError && err.kind !== 'other') return { repo: null, runs: [], problem: err.kind }
    throw err
  }
}

/** The failed steps' log of a run, trimmed to what is worth reading. */
export async function failedLog(root: unknown, id: unknown): Promise<string> {
  return trimFailedLog(await gh(await localRoot(root), ['run', 'view', runId(id), '--log-failed']))
}

/** Runs the failed jobs of a run again. */
export async function rerun(root: unknown, id: unknown): Promise<void> {
  await gh(await localRoot(root), ['run', 'rerun', runId(id), '--failed'])
}
