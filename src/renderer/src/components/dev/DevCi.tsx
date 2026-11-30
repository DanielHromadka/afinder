import { useEffect, useState } from 'react'
import { ciFixPrompt, latestPerWorkflow, type CiRun, type CiStatus, type RunState } from '@shared/devCi'
import { t } from '@shared/i18n'
import { promptText } from '../../app/useDevTaskScheduler'
import { formatDate } from '../../lib/format'

// Dev mode's CI and deployments of one project: GitHub Actions through the GitHub CLI. The latest deployment
// (release, deploy, pages … workflows), the latest run of each workflow on the current branch and the recent runs.
// A failed run shows its failed steps' log, can run again, and "Fix CI with agent" hands the log to an agent.

const api = window.api

export const RUN_ICON: Record<RunState, string> = { success: '✓', failure: '✗', running: '●', queued: '○', cancelled: '⊘', skipped: '–', neutral: '•' }

interface Props {
  root: string
  branch: string | null
  status: CiStatus | null | undefined
  error: string | null
  loading: boolean
  onRefresh(): void
  onAgent(prompt: string, title: string): void
  showError(err: unknown): void
}

export function DevCi(p: Props): React.JSX.Element {
  const [selected, setSelected] = useState<number | null>(null)
  const [log, setLog] = useState<{ id: number; text: string | null; error: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const runs = p.status?.runs ?? []
  const run = runs.find((r) => r.id === selected) ?? null

  // A failed run's log loads when it is picked.
  useEffect(() => {
    if (!run || run.state !== 'failure' || log?.id === run.id) return
    setLog({ id: run.id, text: null, error: null })
    void api.ci.failedLog(p.root, run.id).then(
      (text) => setLog({ id: run.id, text, error: null }),
      (err: unknown) => setLog({ id: run.id, text: null, error: err instanceof Error ? err.message : String(err) })
    )
  }, [run, log, p.root])

  if (p.status?.problem || (!p.status && p.error)) {
    const key = p.status?.problem ? (`devCi.${p.status.problem}` as const) : null
    return (
      <div className="dv-ci">
        <div className="dv-empty">
          <h2>{t('devCi.title')}</h2>
          <p>{key ? t(key) : p.error}</p>
          {p.status?.problem === 'notSignedIn' && <code className="dv-ci-cmd">gh auth login</code>}
          {p.status?.problem === 'noGh' && <code className="dv-ci-cmd">brew install gh</code>}
          <button className="dv-btn" disabled={p.loading} onClick={p.onRefresh}>
            ↻ {t('devCi.refresh')}
          </button>
        </div>
      </div>
    )
  }

  const deploys = latestPerWorkflow(runs.filter((r) => r.deploy))
  const workflows = latestPerWorkflow(runs.filter((r) => !r.deploy), p.branch)

  const card = (r: CiRun): React.ReactNode => (
    <button key={r.id} className={`dv-ci-card ${r.state}${r.id === selected ? ' current' : ''}`} onClick={() => setSelected(r.id)}>
      <span className={`dv-ci-icon ${r.state}`}>{RUN_ICON[r.state]}</span>
      <span className="dv-ci-card-text">
        <strong className="dv-ellipsis">{r.workflow}</strong>
        <span className="dv-muted dv-ellipsis">
          {t(`devCi.state.${r.state}`)} · {r.branch} · {formatDate(r.updated || r.created)}
        </span>
      </span>
    </button>
  )

  const rerun = (r: CiRun): void => {
    setBusy(true)
    void api.ci
      .rerun(p.root, r.id)
      .then(p.onRefresh, p.showError)
      .finally(() => setBusy(false))
  }

  return (
    <div className="dv-ci">
      <div className="dv-graph-bar">
        <strong>{p.status?.repo ?? '…'}</strong>
        {p.branch && <span className="dv-muted">⎇ {p.branch}</span>}
        <span className="dv-spacer" />
        {p.loading && <span className="status-dot working" />}
        <button className="dv-btn" disabled={p.loading} onClick={p.onRefresh}>
          ↻ {t('devCi.refresh')}
        </button>
      </div>
      {p.error && <div className="dv-checks-error">{p.error}</div>}
      <div className="dv-ci-body">
        <div className="dv-ci-main">
          {deploys.length > 0 && (
            <>
              <div className="dv-graph-list-head">{t('devCi.deployments')}</div>
              <div className="dv-ci-cards">{deploys.map(card)}</div>
            </>
          )}
          <div className="dv-graph-list-head">{p.branch ? t('devCi.workflowsOn', { branch: p.branch }) : t('devCi.workflows')}</div>
          <div className="dv-ci-cards">{workflows.length ? workflows.map(card) : <span className="dv-muted dv-ci-none">{t('devCi.noRuns')}</span>}</div>
          <div className="dv-graph-list-head">{t('devCi.recent')}</div>
          {runs.map((r) => (
            <div key={r.id} className={`dv-check-row${r.id === selected ? ' current' : ''}`} title={r.title} onClick={() => setSelected(r.id)}>
              <span className={`dv-ci-icon ${r.state}`}>{RUN_ICON[r.state]}</span>
              <span className="dv-ci-workflow dv-ellipsis">{r.workflow}</span>
              <span className="dv-ellipsis">{r.title}</span>
              <span className="dv-muted">
                {r.branch} · {r.sha.slice(0, 7)} · {formatDate(r.created)}
              </span>
            </div>
          ))}
        </div>
        {run && (
          <aside className="dv-ci-detail">
            <div className="dv-checks-detail-head">
              <span className={`dv-ci-icon ${run.state}`}>{RUN_ICON[run.state]}</span>
              <strong className="dv-ellipsis">
                {run.workflow} · {t(`devCi.state.${run.state}`)}
              </strong>
              <span className="dv-spacer" />
              <button className="dv-icon-btn" title={t('devExplain.close')} onClick={() => setSelected(null)}>
                ✕
              </button>
            </div>
            <div className="dv-ci-facts">
              <div>{run.title}</div>
              <div className="dv-muted">
                ⎇ {run.branch} · {run.sha.slice(0, 7)} · {run.event} · {formatDate(run.created)}
              </div>
              <div className="dv-ci-actions">
                <button className="dv-btn" onClick={() => void api.ci.open(run.url).catch(p.showError)}>
                  {t('devCi.openGithub')}
                </button>
                {(run.state === 'failure' || run.state === 'cancelled') && (
                  <button className="dv-btn" disabled={busy} onClick={() => rerun(run)}>
                    ↻ {t('devCi.rerun')}
                  </button>
                )}
                {run.state === 'failure' && (
                  <button
                    className="dv-btn primary"
                    disabled={!log?.text}
                    onClick={() => log?.text && p.onAgent(ciFixPrompt(run, log.text, promptText), `🛠 ${run.workflow}`)}
                  >
                    🛠 {t('devCi.fixWithAgent')}
                  </button>
                )}
              </div>
            </div>
            {run.state === 'failure' && (
              <pre className="dv-ci-log">{log?.id !== run.id || (!log.text && !log.error) ? t('devCi.loadingLog') : (log.error ?? log.text)}</pre>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
