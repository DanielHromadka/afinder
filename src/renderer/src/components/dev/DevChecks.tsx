import { useEffect, useMemo, useState } from 'react'
import { debugPrompt, type ChecksSupport, type DebugSubject, type Problem, type TestCase, type TestFile, type TestReport } from '@shared/devChecks'
import { t } from '@shared/i18n'
import { promptText } from '../../app/useDevTaskScheduler'

// Dev mode's Checks of one project, like the Testing and Problems views of VS Code or Cursor: the project's own
// test runner (Vitest, Jest), type check and ESLint run in main (services/devChecks.ts). Every failure opens at its
// line, and "Debug with agent" hands it to an AI agent with a brief to reproduce, find the cause, fix and verify.

const api = window.api

/** What the view shows, kept by the workspace per project while Dev mode is open. */
export interface ChecksState {
  tab: 'tests' | 'problems'
  report: TestReport | null
  problems: Problem[] | null
  /** What is running: 'tests', 'typecheck', 'lint'. */
  busy: string | null
  error: string | null
  /** "file" or "file\ntest name". */
  selected: string | null
  onlyFailed: boolean
}

export const emptyChecks = (): ChecksState => ({ tab: 'tests', report: null, problems: null, busy: null, error: null, selected: null, onlyFailed: false })

interface Props {
  root: string
  state: ChecksState
  onState(update: (s: ChecksState) => ChecksState): void
  onOpen(file: string, line: number): void
  /** Starts an agent in the project with the prompt. */
  onDebug(prompt: string, title: string): void
}

const ICON = { passed: '✓', failed: '✗', skipped: '○', todo: '○' } as const

export function DevChecks(p: Props): React.JSX.Element {
  const s = p.state
  const set = (patch: Partial<ChecksState>): void => p.onState((x) => ({ ...x, ...patch }))
  const [support, setSupport] = useState<ChecksSupport | null>(null)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    void api.checks.support(p.root).then(setSupport, () => setSupport({ tests: null, typecheck: [], lint: false }))
  }, [p.root])

  const fail = (err: unknown): void => p.onState((x) => ({ ...x, busy: null, error: err instanceof Error ? err.message : String(err) }))

  const runTests = (file: string | null = null, name: string | null = null): void => {
    set({ busy: 'tests', error: null, tab: 'tests' })
    void api.checks.tests(p.root, file, name).then((report) => {
      p.onState((x) => {
        // A partial run (one file or test) updates those entries and keeps the rest of the last full report.
        const merged = file && x.report ? mergeReport(x.report, report) : report
        return { ...x, busy: null, report: merged }
      })
      // Failed files open, so the failures show without a click.
      setOpen((o) => new Set([...o, ...report.files.filter((f) => f.status === 'failed').map((f) => f.file)]))
    }, fail)
  }

  const runProblems = async (kinds: ('typecheck' | 'lint')[]): Promise<void> => {
    set({ busy: kinds[0], error: null, tab: 'problems' })
    const all: Problem[] = []
    try {
      for (const kind of kinds) {
        set({ busy: kind })
        all.push(...(await api.checks.problems(p.root, kind)))
      }
      // Problems of a check that was not run stay from the previous run.
      p.onState((x) => ({ ...x, busy: null, problems: [...(x.problems ?? []).filter((q) => !kinds.includes(q.source === 'tsc' ? 'typecheck' : 'lint')), ...all] }))
    } catch (err) {
      fail(err)
    }
  }

  const debug = (subject: DebugSubject, title: string): void => p.onDebug(debugPrompt(subject, promptText), `🐞 ${title}`)

  const toggle = (file: string): void =>
    setOpen((o) => {
      const next = new Set(o)
      if (!next.delete(file)) next.add(file)
      return next
    })

  const report = s.report
  const files = useMemo(() => (report ? report.files.filter((f) => !s.onlyFailed || f.status === 'failed') : []), [report, s.onlyFailed])
  const selectedTest = useMemo((): { file: TestFile; test: TestCase | null } | null => {
    if (!s.selected || !report) return null
    const [file, name] = s.selected.split('\n')
    const f = report.files.find((x) => x.file === file)
    if (!f) return null
    return { file: f, test: name ? (f.tests.find((x) => x.name === name) ?? null) : null }
  }, [s.selected, report])

  const problems = useMemo(() => s.problems ?? [], [s.problems])
  const byFile = useMemo(() => {
    const map = new Map<string, Problem[]>()
    for (const q of problems) map.set(q.file, [...(map.get(q.file) ?? []), q])
    return [...map]
  }, [problems])
  const errors = problems.filter((q) => q.severity === 'error').length
  const selectedProblem = s.tab === 'problems' && s.selected ? problems.find((q) => key(q) === s.selected) ?? null : null

  return (
    <div className="dv-checks">
      <div className="dv-graph-bar">
        <div className="dv-segment">
          <button className={s.tab === 'tests' ? 'on' : ''} onClick={() => set({ tab: 'tests', selected: null })}>
            {t('devChecks.tests')}
            {report && report.failed > 0 && <span className="dv-pill failed">{report.failed}</span>}
          </button>
          <button className={s.tab === 'problems' ? 'on' : ''} onClick={() => set({ tab: 'problems', selected: null })}>
            {t('devChecks.problems')}
            {s.problems && <span className={`dv-pill${errors ? ' failed' : ''}`}>{problems.length}</span>}
          </button>
        </div>
        {s.tab === 'tests' ? (
          <>
            <button className="dv-btn primary" disabled={!support?.tests || s.busy !== null} onClick={() => runTests()}>
              ▶ {t('devChecks.runAll')}
            </button>
            {report && (
              <span className="dv-checks-summary">
                <span className="passed">✓ {report.passed}</span>
                <span className="failed">✗ {report.failed}</span>
                <span className="dv-muted">○ {report.skipped}</span>
                <span className="dv-muted">{(report.took / 1000).toFixed(1)} s</span>
              </span>
            )}
            <label className="dv-check">
              <input type="checkbox" checked={s.onlyFailed} onChange={(e) => set({ onlyFailed: e.target.checked })} /> {t('devChecks.onlyFailed')}
            </label>
          </>
        ) : (
          <>
            <button className="dv-btn primary" disabled={(!support?.typecheck.length && !support?.lint) || s.busy !== null} onClick={() => void runProblems([...(support?.typecheck.length ? ['typecheck' as const] : []), ...(support?.lint ? ['lint' as const] : [])])}>
              ▶ {t('devChecks.runAllChecks')}
            </button>
            <button className="dv-btn" disabled={!support?.typecheck.length || s.busy !== null} onClick={() => void runProblems(['typecheck'])}>
              {t('devChecks.typecheck')}
            </button>
            <button className="dv-btn" disabled={!support?.lint || s.busy !== null} onClick={() => void runProblems(['lint'])}>
              {t('devChecks.lint')}
            </button>
          </>
        )}
        <span className="dv-spacer" />
        {s.busy && (
          <>
            <span className="dv-muted">
              <span className="status-dot working" /> {t(`devChecks.running.${s.busy}` as 'devChecks.running.tests')}
            </span>
            <button className="dv-btn" onClick={() => api.checks.cancel(p.root)}>
              {t('devChecks.cancel')}
            </button>
          </>
        )}
      </div>

      {s.error && <div className="dv-checks-error">{s.error}</div>}

      <div className="dv-checks-body">
        <div className="dv-checks-list">
          {s.tab === 'tests' &&
            (support && !support.tests ? (
              <div className="dv-side-empty">{t('devChecks.noTests')}</div>
            ) : !report ? (
              <div className="dv-side-empty">{t('devChecks.testsIntro')}</div>
            ) : report.output ? (
              <pre className="dv-checks-output">{report.output}</pre>
            ) : (
              files.map((f) => {
                const expanded = open.has(f.file)
                const tests = s.onlyFailed ? f.tests.filter((x) => x.status === 'failed') : f.tests
                return (
                  <div key={f.file}>
                    <div className={`dv-check-row file ${f.status}${s.selected === f.file ? ' current' : ''}`} onClick={() => (toggle(f.file), set({ selected: f.file }))}>
                      <span className={`dv-twisty${expanded ? ' open' : ''}`}>›</span>
                      <span className={`dv-status-icon ${f.status}`}>{ICON[f.status]}</span>
                      <span className="dv-ellipsis">{f.file}</span>
                      <span className="dv-muted">{f.tests.length}</span>
                      <button className="dv-icon-btn dv-row-action" title={t('devChecks.runFile')} disabled={s.busy !== null} onClick={(e) => (e.stopPropagation(), runTests(f.file))}>
                        ▶
                      </button>
                    </div>
                    {expanded &&
                      tests.map((x) => {
                        const id = `${f.file}\n${x.name}`
                        return (
                          <div
                            key={id}
                            className={`dv-check-row test ${x.status}${s.selected === id ? ' current' : ''}`}
                            title={x.name}
                            onClick={() => set({ selected: id })}
                            onDoubleClick={() => p.onOpen(f.file, x.line ?? 1)}
                          >
                            <span className={`dv-status-icon ${x.status}`}>{ICON[x.status]}</span>
                            <span className="dv-ellipsis">{x.name}</span>
                            {x.duration !== null && <span className="dv-muted">{x.duration} ms</span>}
                            <button className="dv-icon-btn dv-row-action" title={t('devChecks.runTest')} disabled={s.busy !== null} onClick={(e) => (e.stopPropagation(), runTests(f.file, x.name))}>
                              ▶
                            </button>
                          </div>
                        )
                      })}
                  </div>
                )
              })
            ))}

          {s.tab === 'problems' &&
            (support && !support.typecheck.length && !support.lint ? (
              <div className="dv-side-empty">{t('devChecks.noProblemTools')}</div>
            ) : !s.problems ? (
              <div className="dv-side-empty">{t('devChecks.problemsIntro')}</div>
            ) : problems.length === 0 ? (
              <div className="dv-side-empty">✓ {t('devChecks.clean')}</div>
            ) : (
              byFile.map(([file, list]) => (
                <div key={file}>
                  <div className="dv-check-row file">
                    <span className="dv-ellipsis">{file}</span>
                    <span className="dv-muted">{list.length}</span>
                  </div>
                  {list.map((q) => (
                    <div key={key(q)} className={`dv-check-row problem ${q.severity}${s.selected === key(q) ? ' current' : ''}`} onClick={() => set({ selected: key(q) })} onDoubleClick={() => p.onOpen(q.file, q.line)}>
                      <span className={`dv-status-icon ${q.severity === 'error' ? 'failed' : 'warning'}`}>{q.severity === 'error' ? '✗' : '⚠'}</span>
                      <span className="dv-ellipsis">{q.message.split('\n')[0]}</span>
                      <span className="dv-muted">
                        {q.code ?? q.source} · {q.line}:{q.column}
                      </span>
                    </div>
                  ))}
                </div>
              ))
            ))}
        </div>

        {s.tab === 'tests' && selectedTest && (selectedTest.test?.status === 'failed' || (!selectedTest.test && selectedTest.file.status === 'failed')) && (
          <div className="dv-checks-detail">
            <div className="dv-checks-detail-head">
              <strong className="dv-ellipsis">{selectedTest.test?.name ?? selectedTest.file.file}</strong>
              <span className="dv-spacer" />
              <button className="dv-btn" onClick={() => p.onOpen(selectedTest.file.file, selectedTest.test?.line ?? 1)}>
                {t('devChecks.open')}
              </button>
              <button
                className="dv-btn primary"
                onClick={() =>
                  debug({ kind: 'test', file: selectedTest.file.file, test: selectedTest.test, fileMessage: selectedTest.file.message, runner: support?.tests ?? 'vitest' }, selectedTest.test?.name.split(' › ').at(-1) ?? selectedTest.file.file)
                }
              >
                🐞 {t('devChecks.debug')}
              </button>
            </div>
            <pre>{selectedTest.test?.message ?? selectedTest.file.message ?? selectedTest.file.tests.filter((x) => x.status === 'failed').map((x) => `✗ ${x.name}\n${x.message ?? ''}`).join('\n\n')}</pre>
          </div>
        )}
        {selectedProblem && (
          <div className="dv-checks-detail">
            <div className="dv-checks-detail-head">
              <strong className="dv-ellipsis">
                {selectedProblem.file}:{selectedProblem.line}
              </strong>
              <span className="dv-spacer" />
              <button className="dv-btn" onClick={() => p.onOpen(selectedProblem.file, selectedProblem.line)}>
                {t('devChecks.open')}
              </button>
              <button className="dv-btn primary" onClick={() => debug({ kind: 'problem', problem: selectedProblem }, `${selectedProblem.code ?? selectedProblem.source} ${selectedProblem.file.split('/').at(-1)}`)}>
                🐞 {t('devChecks.fix')}
              </button>
            </div>
            <pre>{selectedProblem.message}</pre>
          </div>
        )}
      </div>
    </div>
  )
}

const key = (q: Problem): string => `${q.source}\n${q.file}\n${q.line}\n${q.column}\n${q.code ?? ''}`

/** A partial run's files replace the same files of the full report; the counts follow. */
function mergeReport(full: TestReport, partial: TestReport): TestReport {
  if (partial.output) return partial
  const replaced = new Map(partial.files.map((f) => [f.file, f]))
  const files = full.files.map((f) => {
    const next = replaced.get(f.file)
    if (!next) return f
    // One test of the file ran: the others keep their earlier result.
    const tests = f.tests.map((x) => next.tests.find((y) => y.name === x.name && y.status !== 'skipped') ?? x)
    const failed = tests.some((x) => x.status === 'failed') || (next.message !== null && next.status === 'failed')
    return { ...f, tests, message: next.message, status: failed ? ('failed' as const) : ('passed' as const) }
  })
  for (const f of partial.files) if (!full.files.some((x) => x.file === f.file)) files.push(f)
  const all = files.flatMap((f) => f.tests)
  return { ...full, files, passed: all.filter((x) => x.status === 'passed').length, failed: all.filter((x) => x.status === 'failed').length + files.filter((f) => !f.tests.length && f.status === 'failed').length, skipped: all.filter((x) => x.status === 'skipped' || x.status === 'todo').length, took: partial.took }
}
