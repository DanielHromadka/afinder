// Dev mode's Checks view: the project's tests (Vitest or Jest), type errors (tsc) and lint problems (ESLint),
// run by main (services/devChecks.ts) with machine-readable output. This module is the pure part: the types,
// the parsers of each tool's output and the brief that hands a failure to an agent ("Debug with agent").

export type TestRunner = 'vitest' | 'jest'

export interface ChecksSupport {
  tests: TestRunner | null
  /** tsconfig files to type-check, relative to the project. */
  typecheck: string[]
  lint: boolean
}

export type TestStatus = 'passed' | 'failed' | 'skipped' | 'todo'

export interface TestCase {
  /** describe › … › test */
  name: string
  status: TestStatus
  duration: number | null
  /** 1-based; null when the runner did not report it. */
  line: number | null
  /** The failure: message and stack. */
  message: string | null
}

export interface TestFile {
  /** Relative to the project, '/'-separated. */
  file: string
  status: 'passed' | 'failed' | 'skipped'
  /** A file that failed to load (syntax error, import) has no tests, only this message. */
  message: string | null
  tests: TestCase[]
}

export interface TestReport {
  files: TestFile[]
  passed: number
  failed: number
  skipped: number
  /** ms */
  took: number
  /** The runner's own output when it produced no report (a crash, a config error). */
  output: string | null
}

export interface Problem {
  file: string
  line: number
  column: number
  severity: 'error' | 'warning'
  message: string
  /** "TS2345", "react-hooks/exhaustive-deps" */
  code: string | null
  source: 'tsc' | 'eslint'
}

/** Relative, '/'-separated path of an absolute one under `root` (both as the tool printed them). */
export function relativeFile(file: string, root: string): string {
  const f = file.replace(/\\/g, '/')
  const r = root.replace(/\\/g, '/').replace(/\/$/, '')
  return f.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? f.slice(r.length + 1) : f.replace(/^\.\//, '')
}

// ---- tests ---------------------------------------------------------------------------------------

interface JestAssertion {
  ancestorTitles?: string[]
  title?: string
  fullName?: string
  status?: string
  duration?: number | null
  failureMessages?: string[]
  location?: { line?: number } | null
}
interface JestFile {
  name?: string
  status?: string
  message?: string
  assertionResults?: JestAssertion[]
}

const testStatus = (s: string | undefined): TestStatus => (s === 'passed' ? 'passed' : s === 'failed' ? 'failed' : s === 'todo' ? 'todo' : 'skipped')

/** The JSON report of Vitest (`--reporter=json`) or Jest (`--json`); both use Jest's format. */
export function parseTestJson(json: unknown, root: string, took: number): TestReport {
  const data = (json ?? {}) as { testResults?: JestFile[] }
  const files: TestFile[] = []
  let passed = 0
  let failed = 0
  let skipped = 0
  for (const f of data.testResults ?? []) {
    const tests: TestCase[] = (f.assertionResults ?? []).map((a) => {
      const status = testStatus(a.status)
      if (status === 'passed') passed++
      else if (status === 'failed') failed++
      else skipped++
      const path = [...(a.ancestorTitles ?? []).filter(Boolean), a.title ?? a.fullName ?? '?']
      return {
        name: path.join(' › '),
        status,
        duration: typeof a.duration === 'number' ? Math.round(a.duration) : null,
        line: typeof a.location?.line === 'number' ? a.location.line : null,
        message: a.failureMessages?.length ? ownFrames(stripAnsi(a.failureMessages.join('\n\n'))) : null
      }
    })
    const message = f.message ? stripAnsi(f.message) : null
    const anyFailed = tests.some((x) => x.status === 'failed')
    // A file that did not even load counts as one failure.
    if (!tests.length && f.status === 'failed') failed++
    files.push({
      file: relativeFile(f.name ?? '?', root),
      status: anyFailed || f.status === 'failed' ? 'failed' : tests.length && tests.every((x) => x.status !== 'passed') ? 'skipped' : 'passed',
      message: message || null,
      tests
    })
  }
  files.sort((a, b) => (a.status === 'failed') === (b.status === 'failed') ? a.file.localeCompare(b.file) : a.status === 'failed' ? -1 : 1)
  return { files, passed, failed, skipped, took, output: null }
}

// ---- type errors ---------------------------------------------------------------------------------

/** `tsc --pretty false` lines: "src/a.ts(12,5): error TS2345: Argument …", continued on indented lines. */
export function parseTscOutput(output: string, root: string): Problem[] {
  const problems: Problem[] = []
  const re = /^(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.*)$/
  for (const line of stripAnsi(output).split(/\r?\n/)) {
    const m = re.exec(line)
    if (m) {
      problems.push({ file: relativeFile(m[1], root), line: Number(m[2]), column: Number(m[3]), severity: m[4] as Problem['severity'], code: m[5], message: m[6], source: 'tsc' })
    } else if (/^\s{2,}\S/.test(line) && problems.length) {
      // The rest of a multi-line message (a type that does not fit, "Types of property … are incompatible").
      problems[problems.length - 1].message += `\n${line.trim()}`
    }
  }
  return problems
}

// ---- lint ----------------------------------------------------------------------------------------

/** `eslint -f json`: [{ filePath, messages: [{ line, column, severity (1 warn, 2 error), message, ruleId }] }]. */
export function parseEslintJson(json: unknown, root: string): Problem[] {
  const problems: Problem[] = []
  for (const f of Array.isArray(json) ? json : []) {
    for (const m of (f?.messages ?? []) as { line?: number; column?: number; severity?: number; message?: string; ruleId?: string | null }[]) {
      problems.push({
        file: relativeFile(String(f.filePath ?? '?'), root),
        line: m.line ?? 1,
        column: m.column ?? 1,
        severity: m.severity === 2 ? 'error' : 'warning',
        message: m.message ?? '',
        code: m.ruleId ?? null,
        source: 'eslint'
      })
    }
  }
  return problems
}

/** Errors first, then by file and line. */
export function sortProblems(list: Problem[]): Problem[] {
  return [...list].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column)
}

// ---- debug with an agent -------------------------------------------------------------------------

export type DebugSubject = { kind: 'test'; file: string; test: TestCase | null; fileMessage: string | null; runner: TestRunner } | { kind: 'problem'; problem: Problem }

/** At most this much of a failure goes into the prompt; stacks of big frameworks run to pages. */
const MAX_MESSAGE = 6000

/**
 * The prompt that hands a failure to an agent, in the spirit of Cursor's Debug mode: reproduce it first, find the
 * cause (with temporary logging if needed), fix it minimally, prove it with the same check, clean up.
 */
export function debugPrompt(subject: DebugSubject, text: (key: string, params?: Record<string, string>) => string): string {
  const lines: string[] = [text('devChecks.debug.intro'), '']
  if (subject.kind === 'test') {
    const where = subject.test?.line ? `${subject.file}:${subject.test.line}` : subject.file
    lines.push(`## ${text('devChecks.debug.failure')}`, text('devChecks.debug.test', { name: subject.test?.name ?? subject.file, where }), '')
    const message = subject.test?.message ?? subject.fileMessage
    if (message) lines.push('```', message.slice(0, MAX_MESSAGE), '```', '')
    const filter = subject.test ? ` -t "${subject.test.name.split(' › ').at(-1)!.replace(/"/g, '\\"')}"` : ''
    const command = subject.runner === 'vitest' ? `npx vitest run ${subject.file}${filter}` : `npx jest ${subject.file}${filter}`
    lines.push(`## ${text('devChecks.debug.reproduce')}`, '`' + command + '`', '')
  } else {
    const p = subject.problem
    lines.push(`## ${text('devChecks.debug.failure')}`, `${p.file}:${p.line}:${p.column} ${p.code ? `${p.code} ` : ''}(${p.source})`, '```', p.message.slice(0, MAX_MESSAGE), '```', '')
    lines.push(`## ${text('devChecks.debug.reproduce')}`, text(p.source === 'tsc' ? 'devChecks.debug.reproduceTsc' : 'devChecks.debug.reproduceLint'), '')
  }
  lines.push(`## ${text('devChecks.debug.steps')}`, text('devChecks.debug.stepsText'), '')
  lines.push(`## ${text('devChecks.debug.donts')}`, text('devChecks.debug.dontsText'))
  return lines.join('\n')
}

/** tsconfig files are JSON with comments and trailing commas. */
export function stripJsonComments(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i] ?? ''
      else if (c === '"') inString = false
    } else if (c === '"') {
      inString = true
      out += c
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2)
      if (i < 0) break
      i++
    } else out += c
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

/** A failure's stack without the test runner's own frames (node_modules, node internals): the project's lines stay. */
export function ownFrames(message: string): string {
  return message
    .split('\n')
    .filter((line) => !/^\s*at .*(node_modules|node:internal|\(native\)|new Promise \(<anonymous>\))/.test(line))
    .join('\n')
}

export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
}
