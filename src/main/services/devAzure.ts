// Dev mode's Azure view: a project's resources read from Azure Resource Graph through the Azure CLI (`az`), which
// already holds the user's sign-in; aFinder stores no token. az runs with an argument array and the login shell's
// PATH; on Windows az is a .cmd shim, so its own Python is started instead (no shell). The project's Terraform is
// read here and linked to the resources in @shared/devAzure. AFINDER_AZ_CMD swaps az for a stand-in in the smoke test.

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { shell, type WebContents } from 'electron'
import {
  ALL_GROUPS_QUERY,
  canStream,
  graphRows,
  insightsQuery,
  isGuid,
  isRoleName,
  parseActivity,
  parseInsights,
  groupsQuery,
  isGroupName,
  parseGroups,
  parseResources,
  parseSubscriptions,
  portalUrl,
  resourcesQuery,
  safeWebUrl,
  sanitizeScope,
  suggestGroups,
  terraformIndex,
  type AzureActivity,
  type AzureLogEvent,
  type AzureLogRow,
  type AzureProblem,
  type AzureSetup,
  type AzureStatus,
  type AzureSubscription
} from '@shared/devAzure'
import { t } from '@shared/i18n'
import { IPC } from '@shared/types'
import { loginPath } from './devChecks'
import * as files from './fileSystem'
import { sessionEnv } from './terminals'
import * as vfs from './vfs'

const TIMEOUT_MS = 60_000
const MAX_OUTPUT = 32 * 1024 * 1024
const GRAPH_URL = 'https://management.azure.com/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01'
const GRAPH_PAGES = 5
/** Terraform reading limits: enough for real infrastructure folders, cheap for a big monorepo. */
const MAX_TF_FILES = 400
const MAX_TF_BYTES = 512 * 1024
const MAX_DEPTH = 8
/** Folders never read; other dot folders are (infrastructure often lives in .infrastructure or .azure). */
const SKIP = new Set(['.git', '.terraform', '.terragrunt-cache', '.venv', '.next', '.cache', '.idea', '.vscode', '.afinder', '.turbo', '.yarn', 'node_modules', 'dist', 'out', 'build', 'vendor', 'venv', 'target', 'bin', 'obj'])

class AzError extends Error {
  constructor(
    message: string,
    readonly kind: AzureProblem | 'other'
  ) {
    super(message)
  }
}

let commandPromise: Promise<{ file: string; prefix: string[] }> | null = null

/** How to start az: the command itself, or on Windows the Python next to az.cmd (what the shim runs). */
function azCommand(PATH: string): Promise<{ file: string; prefix: string[] }> {
  commandPromise ??= (async () => {
    if (process.env.AFINDER_AZ_CMD) return { file: process.env.AFINDER_AZ_CMD, prefix: [] }
    if (process.platform !== 'win32') return { file: 'az', prefix: [] }
    for (const dir of PATH.split(path.delimiter).filter(Boolean)) {
      const python = path.join(dir, '..', 'python.exe')
      try {
        await fs.access(path.join(dir, 'az.cmd'))
        await fs.access(python)
        return { file: python, prefix: ['-IBm', 'azure.cli'] }
      } catch {
        // not in this folder
      }
    }
    return { file: 'az', prefix: [] }
  })()
  return commandPromise
}

async function azEnv(): Promise<{ env: Record<string, string>; cmd: { file: string; prefix: string[] } }> {
  const PATH = await loginPath()
  const env = { ...sessionEnv(), PATH, AZURE_CORE_NO_COLOR: '1', AZURE_CORE_ONLY_SHOW_ERRORS: '1', AZURE_CORE_COLLECT_TELEMETRY: 'no', AZURE_CORE_SURVEY_MESSAGE: 'no' }
  return { env, cmd: await azCommand(PATH) }
}

async function az(args: string[]): Promise<string> {
  const { env, cmd } = await azEnv()
  return new Promise((resolve, reject) => {
    execFile(cmd.file, [...cmd.prefix, ...args, '--only-show-errors', '--output', 'json'], { env, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve(String(stdout))
      const text = `${stderr}`.trim()
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new AzError(t('devAzure.noAz'), 'noAz'))
      if (/az login|AADSTS|not logged in|no subscription found|refresh token|interactive authentication/i.test(text)) return reject(new AzError(t('devAzure.notSignedIn'), 'notSignedIn'))
      reject(new AzError(text.replace(/^ERROR:\s*/i, '').split('\n').slice(0, 4).join('\n') || err.message, 'other'))
    })
  })
}

/** A Resource Graph query (core az, no extension needed), following its pages. */
async function graph(query: string, subscriptions?: string[]): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let skipToken: string | undefined
  for (let page = 0; page < GRAPH_PAGES; page++) {
    const body = JSON.stringify({ query, ...(subscriptions ? { subscriptions } : {}), options: { $top: 1000, resultFormat: 'objectArray', ...(skipToken ? { $skipToken: skipToken } : {}) } })
    const json = JSON.parse(await az(['rest', '--method', 'post', '--url', GRAPH_URL, '--body', body])) as { $skipToken?: unknown }
    rows.push(...graphRows(json))
    skipToken = typeof json.$skipToken === 'string' ? json.$skipToken : undefined
    if (!skipToken) break
  }
  return rows
}

async function subscriptions(): Promise<AzureSubscription[]> {
  return parseSubscriptions(JSON.parse(await az(['account', 'list'])))
}

async function localRoot(root: unknown): Promise<string> {
  const dir = files.validatePath(root)
  if (await vfs.isVirtual(dir)) throw new Error(t('dev.graph.localOnly'))
  return dir
}

/** The project's .tf and .tfvars files (relative paths with '/'), within the limits. */
async function terraformFiles(root: string): Promise<{ file: string; text: string }[]> {
  const out: { file: string; text: string }[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || out.length >= MAX_TF_FILES) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (out.length >= MAX_TF_FILES) return
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) await walk(full, depth + 1)
      } else if (e.isFile() && /\.(tf|tfvars)$/.test(e.name)) {
        try {
          const stat = await fs.stat(full)
          if (stat.size > MAX_TF_BYTES) continue
          out.push({ file: path.relative(root, full).split(path.sep).join('/'), text: await fs.readFile(full, 'utf8') })
        } catch {
          // unreadable: skipped
        }
      }
    }
  }
  await walk(root, 0)
  return out
}

const problemOf = (err: unknown): AzureProblem | null => (err instanceof AzError && err.kind !== 'other' ? err.kind : null)

/** Subscriptions and resource groups for the scope dialog, with the groups the project's Terraform names. */
export async function setup(root: unknown): Promise<AzureSetup> {
  const dir = await localRoot(root)
  try {
    const [subs, rows, tf] = await Promise.all([subscriptions(), graph(ALL_GROUPS_QUERY), terraformFiles(dir)])
    const groups = rows
      .map((r) => ({ subscription: String(r.subscriptionId ?? '').toLowerCase(), name: String(r.name ?? ''), location: String(r.location ?? '') }))
      .filter((g) => g.subscription && isGroupName(g.name))
    return { problem: null, subscriptions: subs, groups, suggested: suggestGroups(terraformIndex(tf).groupNames, groups) }
  } catch (err) {
    const problem = problemOf(err)
    if (problem) return { problem, subscriptions: [], groups: [], suggested: [] }
    throw err
  }
}

/** The scope's resource groups and resources with their state, addresses and Terraform blocks. */
export async function status(root: unknown, scopeInput: unknown): Promise<AzureStatus> {
  const dir = await localRoot(root)
  const scope = sanitizeScope(scopeInput)
  if (!scope) throw new Error('Bad Azure scope.')
  try {
    const [subs, resourceRows, groupRows, tfFiles] = await Promise.all([
      subscriptions(),
      graph(resourcesQuery(scope.groups), [scope.subscription]),
      graph(groupsQuery(scope.groups), [scope.subscription]),
      terraformFiles(dir)
    ])
    const tf = terraformIndex(tfFiles).resources
    return {
      problem: null,
      subscription: subs.find((s) => s.id === scope.subscription) ?? null,
      groups: parseGroups(scope, groupRows, tf),
      resources: parseResources(resourceRows, tf),
      terraform: { files: tfFiles.filter((f) => f.file.endsWith('.tf')).length, resources: tf.length }
    }
  } catch (err) {
    const problem = problemOf(err)
    if (problem) return { problem, subscription: null, groups: [], resources: [], terraform: { files: 0, resources: 0 } }
    throw err
  }
}

/** Opens a resource or resource group in the Azure portal. */
export async function openPortal(tenant: unknown, id: unknown): Promise<void> {
  const url = portalUrl(tenant, id)
  if (!url) throw new Error('Not an Azure resource.')
  await shell.openExternal(url)
}

/** Opens a resource's web address in the system browser. */
export async function openUrl(url: unknown): Promise<void> {
  const safe = safeWebUrl(url)
  if (!safe) throw new Error('Not a web address.')
  await shell.openExternal(safe)
}

// ---- Activity, telemetry and live logs ----

const ARM_ID = /^\/subscriptions\/([0-9a-f-]{36})\/resourceGroups\/([^/?#\\]+)(\/providers\/[^?#\\]+)?$/i

/** A resource or group id from the renderer, with its subscription and group. */
function armId(input: unknown): { id: string; subscription: string; group: string; resource: boolean } {
  const m = typeof input === 'string' && input.length < 1000 ? ARM_ID.exec(input) : null
  if (!m || !isGuid(m[1]) || !isGroupName(decodeURIComponent(m[2])) || input!.toString().split('/').some((s) => s === '..')) throw new Error('Not an Azure resource.')
  return { id: input as string, subscription: m[1], group: m[2], resource: !!m[3] }
}

/** The last week of the group's activity log, of one resource when the id is a resource's. */
export async function activity(id: unknown): Promise<AzureActivity[]> {
  const target = armId(id)
  const json = JSON.parse(await az(['monitor', 'activity-log', 'list', '--subscription', target.subscription, '--resource-group', target.group, '--offset', '7d', '--max-events', '500']))
  return parseActivity(json, target.resource ? target.id : null).slice(0, 200)
}

/** The last day of an Application Insights resource's telemetry, of one role (a resource's name) or all. */
export async function insights(appId: unknown, role: unknown, errorsOnly: unknown): Promise<AzureLogRow[]> {
  if (!isGuid(appId)) throw new Error('Bad Application Insights id.')
  if (role !== null && !isRoleName(role)) throw new Error('Bad role name.')
  const body = JSON.stringify({ query: insightsQuery(role, errorsOnly === true) })
  const url = `https://api.applicationinsights.io/v1/apps/${appId.toLowerCase()}/query`
  return parseInsights(JSON.parse(await az(['rest', '--method', 'post', '--url', url, '--resource', 'https://api.applicationinsights.io', '--body', body])))
}

const streams = new Map<string, { owner: WebContents; child: ChildProcess }>()
let streamSeq = 0
const MAX_BATCH = 200

function emit(owner: WebContents, event: AzureLogEvent): void {
  if (!owner.isDestroyed()) owner.send(IPC.azureLog, event)
}

/** Streams a web app's log (`az webapp log tail`) to the window until stopped, the window goes or az ends. */
export async function startLog(owner: WebContents, id: unknown, type: unknown): Promise<string> {
  const target = armId(id)
  if (typeof type !== 'string' || !canStream(type) || !/\/providers\/Microsoft\.Web\/sites\//i.test(target.id)) throw new Error('This resource has no log stream.')
  const { env, cmd } = await azEnv()
  const stream = `azlog-${++streamSeq}`
  const child = spawn(cmd.file, [...cmd.prefix, 'webapp', 'log', 'tail', '--ids', target.id], { env, windowsHide: true })
  streams.set(stream, { owner, child })
  let pending = ''
  let errors = ''
  const flush = (text: string): void => {
    const lines = (pending + text).split(/\r?\n/)
    pending = lines.pop() ?? ''
    for (let i = 0; i < lines.length; i += MAX_BATCH) emit(owner, { stream, lines: lines.slice(i, i + MAX_BATCH) })
  }
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  child.stdout?.on('data', flush)
  // az writes its "connected" notice to stderr: shown like the log; real errors end the stream with their text.
  child.stderr?.on('data', (text: string) => {
    if (/^WARNING:/m.test(text)) flush(text.replace(/^WARNING:\s*/gm, ''))
    else errors += text
  })
  const end = (error?: string): void => {
    if (!streams.delete(stream)) return
    if (pending) emit(owner, { stream, lines: [pending] })
    emit(owner, { stream, end: true, ...(error ? { error } : {}) })
  }
  child.on('error', (err: NodeJS.ErrnoException) => end(err.code === 'ENOENT' ? t('devAzure.noAz') : err.message))
  child.on('close', (code) => end(code && errors.trim() ? errors.trim().replace(/^ERROR:\s*/i, '').split('\n').slice(0, 4).join('\n') : undefined))
  owner.once('destroyed', () => stopLog(stream))
  return stream
}

export function stopLog(stream: unknown): void {
  const s = typeof stream === 'string' ? streams.get(stream) : undefined
  if (!s) return
  streams.delete(stream as string)
  s.child.kill()
  emit(s.owner, { stream: stream as string, end: true })
}
