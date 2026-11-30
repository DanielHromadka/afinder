// Dev mode's Checks: runs the project's own test runner (Vitest or Jest), TypeScript compiler and ESLint with
// machine-readable output and parses it (@shared/devChecks). Each tool is the project's installed copy, started
// as `node <its bin script>` with an argument array: no shell string, no .cmd shims on Windows. Apps started
// from the Dock get a minimal PATH, so `node` is looked up in the PATH of the user's login shell (read once).

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseEslintJson, relativeFile, stripJsonComments, parseTestJson, parseTscOutput, sortProblems, stripAnsi, type ChecksSupport, type Problem, type TestReport, type TestRunner } from '@shared/devChecks'
import { t } from '@shared/i18n'
import * as files from './fileSystem'
import { sessionEnv, shellArgs, userShell } from './terminals'
import * as vfs from './vfs'

const isWindows = process.platform === 'win32'
const TIMEOUT_MS = 10 * 60_000
/** Parent folders searched for node_modules (monorepo packages use the root's). */
const MAX_UP = 4
const MAX_OUTPUT = 20 * 1024 * 1024
const ESLINT_CONFIGS = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml']

/** Running checks by project and kind ("<root>\n<kind>"): a second run of the same check, or Cancel, stops it. */
const running = new Map<string, ChildProcess>()

let pathPromise: Promise<string> | null = null

/** PATH as the user's login shell sets it (nvm, Homebrew, Volta …); the app's own on Windows. */
export function loginPath(): Promise<string> {
  pathPromise ??= new Promise((resolve) => {
    const fallback = process.env.PATH ?? ''
    if (isWindows) return resolve(fallback)
    const shell = userShell()
    // A fixed script: nothing from the renderer or the project goes into it.
    execFile(shell, [...shellArgs(shell), '-c', 'printf "__PATH__%s" "$PATH"'], { timeout: 8000, env: sessionEnv() }, (_err, stdout) => {
      const m = /__PATH__(.*)$/s.exec(String(stdout ?? ''))
      resolve(m?.[1]?.trim() || fallback)
    })
  })
  return pathPromise
}

async function env(): Promise<Record<string, string>> {
  return { ...sessionEnv(), PATH: await loginPath(), CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }
}

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(stripJsonComments(await fs.readFile(file, 'utf8'))) as Record<string, unknown>
  } catch {
    return null
  }
}

/** The bin script of an installed package (its package.json `bin`), looking up through parent folders. */
async function binScript(root: string, pkg: string, bin: string): Promise<string | null> {
  let dir = root
  for (let i = 0; i <= MAX_UP; i++) {
    const pkgDir = path.join(dir, 'node_modules', pkg)
    const json = await readJson(path.join(pkgDir, 'package.json'))
    if (json) {
      const b = json.bin
      const rel = typeof b === 'string' ? b : b && typeof b === 'object' ? (b as Record<string, string>)[bin] : undefined
      if (rel) return path.join(pkgDir, rel)
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/** Tools print real paths (macOS: /private/var for /var): problems and tests are made relative to both. */
async function relativeToReal<T extends { file: string }>(dir: string, list: T[]): Promise<T[]> {
  const real = await fs.realpath(dir).catch(() => dir)
  return real === dir ? list : list.map((x) => ({ ...x, file: relativeFile(x.file, real) }))
}

async function localRoot(root: unknown): Promise<string> {
  const dir = files.validatePath(root)
  if (await vfs.isVirtual(dir)) throw new Error(t('dev.graph.localOnly'))
  return dir
}

/** The configs worth type-checking: the root tsconfig, or the projects a solution-style one references. */
async function tsconfigs(root: string): Promise<string[]> {
  const main = await readJson(path.join(root, 'tsconfig.json'))
  if (!main) return []
  const refs = Array.isArray(main.references) ? (main.references as { path?: string }[]).map((r) => r.path).filter((p): p is string => typeof p === 'string') : []
  const solution = refs.length > 0 && Array.isArray(main.files) && main.files.length === 0 && !main.include
  if (!solution) return ['tsconfig.json']
  return refs.map((r) => (r.endsWith('.json') ? r : path.join(r, 'tsconfig.json'))).map((r) => r.split(path.sep).join('/').replace(/^\.\//, ''))
}

export async function support(root: unknown): Promise<ChecksSupport> {
  const dir = await localRoot(root)
  const pkg = await readJson(path.join(dir, 'package.json'))
  const deps = { ...((pkg?.dependencies as object) ?? {}), ...((pkg?.devDependencies as object) ?? {}) } as Record<string, string>
  const tests: TestRunner | null = deps.vitest && (await binScript(dir, 'vitest', 'vitest')) ? 'vitest' : deps.jest && (await binScript(dir, 'jest', 'jest')) ? 'jest' : null
  const typecheck = (await binScript(dir, 'typescript', 'tsc')) ? await tsconfigs(dir) : []
  let lint = false
  if (await binScript(dir, 'eslint', 'eslint')) {
    for (const name of ESLINT_CONFIGS) if (await fs.stat(path.join(dir, name)).then(() => true, () => false)) lint = true
  }
  return { tests, typecheck, lint }
}

/** Runs `node script ...args` in the project; resolves with the output whatever the exit code. */
async function run(root: string, kind: string, script: string, args: string[]): Promise<{ stdout: string; stderr: string; code: number | null }> {
  const key = `${root}\n${kind}`
  running.get(key)?.kill()
  const child = spawn('node', [script, ...args], { cwd: root, env: await env(), windowsHide: true })
  running.set(key, child)
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS)
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += d.toString()
    })
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < MAX_OUTPUT) stderr += d.toString()
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      if (running.get(key) === child) running.delete(key)
      reject((err as NodeJS.ErrnoException).code === 'ENOENT' ? new Error(t('devChecks.noNode')) : err)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (running.get(key) === child) running.delete(key)
      if (signal) reject(new Error(t('devChecks.stopped')))
      else resolve({ stdout, stderr, code })
    })
  })
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function tests(root: unknown, file: unknown, name: unknown): Promise<TestReport> {
  const dir = await localRoot(root)
  const runner = (await support(dir)).tests
  if (!runner) throw new Error(t('devChecks.noTests'))
  const script = (await binScript(dir, runner, runner))!
  const filter: string[] = []
  // The file and name come from an earlier report; they are passed as single arguments, never through a shell.
  if (typeof file === 'string' && file && !file.startsWith('-')) filter.push(file)
  const pattern = typeof name === 'string' && name ? escapeRegExp(name.split(' › ').at(-1)!) : null
  const out = path.join(os.tmpdir(), `afinder-tests-${process.pid}-${Date.now()}.json`)
  const args =
    runner === 'vitest'
      ? ['run', '--reporter=json', `--outputFile=${out}`, '--includeTaskLocation', ...filter, ...(pattern ? ['-t', pattern] : [])]
      : ['--json', `--outputFile=${out}`, '--testLocationInResults', ...(filter.length ? ['--runTestsByPath', ...filter] : []), ...(pattern ? ['-t', pattern] : [])]
  const start = Date.now()
  const result = await run(dir, 'tests', script, args)
  try {
    const json = JSON.parse(await fs.readFile(out, 'utf8'))
    const report = parseTestJson(json, dir, Date.now() - start)
    return { ...report, files: await relativeToReal(dir, report.files) }
  } catch {
    // No report: the runner itself failed (config error, missing dependency); its output says why.
    return { files: [], passed: 0, failed: 0, skipped: 0, took: Date.now() - start, output: stripAnsi(`${result.stdout}\n${result.stderr}`).trim().slice(-20000) || t('devChecks.noReport') }
  } finally {
    void fs.rm(out, { force: true })
  }
}

export async function problems(root: unknown, kind: unknown): Promise<Problem[]> {
  const dir = await localRoot(root)
  if (kind === 'typecheck') {
    const script = await binScript(dir, 'typescript', 'tsc')
    if (!script) throw new Error(t('devChecks.noTsc'))
    const list: Problem[] = []
    for (const config of await tsconfigs(dir)) {
      const { stdout } = await run(dir, 'typecheck', script, ['--noEmit', '--pretty', 'false', '-p', config])
      list.push(...(await relativeToReal(dir, parseTscOutput(stdout, dir))))
    }
    // The same file in two configs reports its errors twice.
    const seen = new Set<string>()
    return sortProblems(list.filter((p) => !seen.has(`${p.file}:${p.line}:${p.column}:${p.code}`) && seen.add(`${p.file}:${p.line}:${p.column}:${p.code}`)))
  }
  if (kind === 'lint') {
    const script = await binScript(dir, 'eslint', 'eslint')
    if (!script) throw new Error(t('devChecks.noEslint'))
    const out = path.join(os.tmpdir(), `afinder-eslint-${process.pid}-${Date.now()}.json`)
    const result = await run(dir, 'lint', script, ['.', '-f', 'json', '-o', out])
    try {
      return sortProblems(await relativeToReal(dir, parseEslintJson(JSON.parse(await fs.readFile(out, 'utf8')), dir)))
    } catch {
      throw new Error(stripAnsi(result.stderr || result.stdout).trim().slice(-4000) || t('devChecks.noReport'))
    } finally {
      void fs.rm(out, { force: true })
    }
  }
  throw new Error('Unknown check.')
}

export function cancel(root: unknown): void {
  if (typeof root !== 'string') return
  for (const [key, child] of running) if (key.startsWith(`${root}\n`)) child.kill()
}
