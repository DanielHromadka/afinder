import { useEffect, useRef, useState } from 'react'
import { azureCategory, canStream, hasTelemetry, typeLabel, type AzureActivity, type AzureGroup, type AzureLogRow, type AzureResource, type AzureSubscription, type TfRef } from '@shared/devAzure'
import { t } from '@shared/i18n'
import { formatDate, formatRelative } from '../../lib/format'
import { AzureIcon } from './DevAzure'
import { AzureTypeIcon } from './azureIcons'

// The detail of a resource or group in Dev mode's Azure view: its facts and links, the last week of its activity
// log (who changed what, what failed and why), and its logs: a web app's live log stream (az webapp log tail) and
// the last day of telemetry an Application Insights resource of the scope holds for it.

const api = window.api
/** Lines of a live log kept on screen. */
const MAX_LINES = 5000

export type AzureItem = { kind: 'group'; group: AzureGroup } | { kind: 'resource'; resource: AzureResource }

interface Props {
  item: AzureItem
  subscription: AzureSubscription | null
  /** Every resource of the scope: Application Insights among them can hold this one's telemetry. */
  resources: AzureResource[]
  onOpenTerraform(refs: TfRef[], e: React.MouseEvent): void
  onClose(): void
  showError(err: unknown): void
}

type Tab = 'overview' | 'activity' | 'logs'

export function DevAzureDetail(p: Props): React.JSX.Element {
  const r = p.item.kind === 'resource' ? p.item.resource : null
  const g = p.item.kind === 'group' ? p.item.group : null
  const id = r?.id ?? g!.id
  const insightsSources = p.resources.filter((x) => x.type === 'microsoft.insights/components' && x.appId)
  const logs = !!r && (canStream(r.type) || (r.type === 'microsoft.insights/components' && !!r.appId) || (hasTelemetry(r.type) && insightsSources.length > 0))
  const [tab, setTab] = useState<Tab>('overview')
  const shown: Tab = tab === 'logs' && !logs ? 'overview' : tab

  return (
    <aside className="dv-ci-detail dv-az-detail">
      <div className="dv-checks-detail-head">
        <AzureTypeIcon category={r ? azureCategory(r.type, r.kind) : 'group'} />
        <strong className="dv-ellipsis" title={r?.name ?? g!.name}>
          {r?.name ?? g!.name}
        </strong>
        <span className="dv-spacer" />
        <button className="dv-icon-btn" title={t('devExplain.close')} onClick={p.onClose}>
          ✕
        </button>
      </div>
      <div className="dv-az-tabs" role="tablist">
        {(['overview', 'activity', ...(logs ? ['logs' as const] : [])] as Tab[]).map((x) => (
          <button key={x} role="tab" aria-selected={shown === x} className={shown === x ? 'on' : ''} onClick={() => setTab(x)}>
            {t(`devAzure.tab.${x}`)}
          </button>
        ))}
      </div>
      {shown === 'overview' && <Overview {...p} />}
      {shown === 'activity' && <Activity key={id} id={id} group={!r} showError={p.showError} />}
      {shown === 'logs' && r && <Logs key={id} resource={r} sources={r.type === 'microsoft.insights/components' ? [r] : insightsSources} />}
    </aside>
  )
}

function Overview(p: Props): React.JSX.Element {
  const r = p.item.kind === 'resource' ? p.item.resource : null
  const g = p.item.kind === 'group' ? p.item.group : null
  const id = r?.id ?? g!.id
  const tf = r?.tf ?? g!.tf
  const copy = (text: string): void => void api.copyText(text).catch(p.showError)
  const fact = (label: string, value: React.ReactNode, title?: string): React.ReactNode =>
    value ? (
      <>
        <dt>{label}</dt>
        <dd title={title}>{value}</dd>
      </>
    ) : null
  return (
    <div className="dv-az-pane">
      <div className="dv-ci-actions">
        {r?.url && (
          <button className="dv-btn primary" onClick={() => void api.azure.openUrl(r.url!).catch(p.showError)}>
            ↗ {t('devAzure.openSite')}
          </button>
        )}
        {p.subscription && !g?.missing && (
          <button className="dv-btn" onClick={() => void api.azure.openPortal(p.subscription!.tenant, id).catch(p.showError)}>
            ↗ {t('devAzure.openPortal')}
          </button>
        )}
        {tf.length > 0 && (
          <button className="dv-btn" onClick={(e) => p.onOpenTerraform(tf, e)}>
            ⬡ {t('devAzure.terraform')}
          </button>
        )}
        <button className="dv-btn" onClick={() => copy(id)}>
          {t('devAzure.copyId')}
        </button>
      </div>
      <dl className="dv-az-facts">
        {fact(t('devAzure.col.type'), r ? typeLabel(r.type, r.kind) : t('devAzure.group'), r ? `${r.type}${r.kind ? ` (${r.kind})` : ''}` : undefined)}
        {fact(
          t('devAzure.col.state'),
          <>
            <AzureIcon state={r?.state ?? (g!.missing ? 'failed' : g!.state)} /> {g?.missing ? t('devAzure.missing') : t(`devAzure.state.${r?.state ?? g!.state}`)}
            {r?.stateText && <span className="dv-muted"> ({r.stateText})</span>}
          </>
        )}
        {fact(
          t('devAzure.col.address'),
          r?.endpoint && (
            <button className="dv-az-copy" title={t('devAzure.copy', { text: r.endpoint })} onClick={() => copy(r.endpoint!)}>
              {r.endpoint}
            </button>
          )
        )}
        {fact(t('devAzure.sku'), r?.sku)}
        {fact(t('devAzure.col.location'), r?.location ?? g!.location)}
        {fact(t('devAzure.group'), r?.group)}
        {fact(t('devAzure.subscription'), p.subscription?.name)}
        {fact(
          t('devAzure.terraform'),
          tf.length > 0 &&
            tf.map((x) => (
              <div key={`${x.file}:${x.line}`} className="dv-muted">
                {x.address} · {x.file}:{x.line}
                {x.exact ? '' : ` (${t('devAzure.guess')})`}
              </div>
            ))
        )}
        {r &&
          fact(
            t('devAzure.tags'),
            Object.keys(r.tags).length > 0 &&
              Object.entries(r.tags).map(([k, v]) => (
                <div key={k}>
                  <span className="dv-muted">{k}</span> {v}
                </div>
              ))
          )}
        {fact('ID', <code className="dv-az-id">{id}</code>)}
      </dl>
    </div>
  )
}

function Activity(p: { id: string; group: boolean; showError(err: unknown): void }): React.JSX.Element {
  const [list, setList] = useState<AzureActivity[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const load = (): void => {
    setLoading(true)
    setError(null)
    void api.azure
      .activity(p.id)
      .then(setList, (err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false))
  }
  useEffect(load, [p.id])
  return (
    <div className="dv-az-pane">
      <div className="dv-az-pane-bar">
        <span className="dv-muted">{t('devAzure.activityHint')}</span>
        <span className="dv-spacer" />
        {loading && <span className="status-dot working" />}
        <button className="dv-btn" disabled={loading} onClick={load}>
          ↻ {t('devAzure.refresh')}
        </button>
      </div>
      {error && <div className="dv-checks-error">{error}</div>}
      {list?.length === 0 && <div className="dv-muted dv-az-note">{t('devAzure.noActivity')}</div>}
      <div className="dv-az-events">
        {list?.map((a, i) => {
          const key = `${i}:${a.time}`
          return (
            <div key={key} className={`dv-az-event${a.failed ? ' failed' : ''}`} onClick={() => setOpen(open === key ? null : key)}>
              <div className="dv-az-event-head">
                <span className="dv-az-time" title={formatDate(a.time)}>
                  {formatRelative(a.time)}
                </span>
                <strong className="dv-ellipsis" title={a.operation}>
                  {a.operation}
                </strong>
                <span className={`dv-az-status${a.failed ? ' failed' : ''}`}>{a.status}</span>
              </div>
              <div className="dv-muted dv-ellipsis">
                {p.group && a.resource ? `${a.resource} · ` : ''}
                {a.caller}
              </div>
              {a.message && (open === key || a.failed) && <pre className="dv-az-message">{a.message}</pre>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Logs(p: { resource: AzureResource; sources: AzureResource[] }): React.JSX.Element {
  const live = canStream(p.resource.type)
  const [mode, setMode] = useState<'insights' | 'live'>(p.sources.length ? 'insights' : 'live')
  return (
    <div className="dv-az-pane">
      {live && p.sources.length > 0 && (
        <div className="dv-segment dv-az-mode" role="tablist">
          <button role="tab" aria-selected={mode === 'insights'} className={mode === 'insights' ? 'on' : ''} onClick={() => setMode('insights')}>
            {t('devAzure.logs.insights')}
          </button>
          <button role="tab" aria-selected={mode === 'live'} className={mode === 'live' ? 'on' : ''} onClick={() => setMode('live')}>
            {t('devAzure.logs.live')}
          </button>
        </div>
      )}
      {/* Both stay mounted, so a running stream survives a look at the telemetry. */}
      {live && (
        <div className="dv-az-logs" hidden={mode !== 'live' && p.sources.length > 0}>
          <LiveLog resource={p.resource} />
        </div>
      )}
      {p.sources.length > 0 && (
        <div className="dv-az-logs" hidden={mode !== 'insights'}>
          <Insights resource={p.resource} sources={p.sources} />
        </div>
      )}
    </div>
  )
}

function LiveLog({ resource }: { resource: AzureResource }): React.JSX.Element {
  const [lines, setLines] = useState<string[]>([])
  const [state, setState] = useState<'idle' | 'connecting' | 'live'>('idle')
  const [error, setError] = useState<string | null>(null)
  const stream = useRef<string | null>(null)
  const box = useRef<HTMLPreElement>(null)
  const follow = useRef(true)

  useEffect(() => {
    const off = api.azure.onLog((e) => {
      if (e.stream !== stream.current) return
      if (e.lines) {
        setState('live')
        setLines((old) => [...old, ...e.lines!].slice(-MAX_LINES))
      }
      if (e.end) {
        stream.current = null
        setState('idle')
        if (e.error) setError(e.error)
      }
    })
    return () => {
      off()
      if (stream.current) api.azure.stopLog(stream.current)
      stream.current = null
    }
  }, [])
  // New lines keep the view at the end unless the user scrolled up.
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines])

  const start = (): void => {
    setError(null)
    setLines([])
    setState('connecting')
    void api.azure.startLog(resource.id, resource.type).then(
      (id) => {
        stream.current = id
      },
      (err: unknown) => {
        setState('idle')
        setError(err instanceof Error ? err.message : String(err))
      }
    )
  }
  const stop = (): void => {
    if (stream.current) api.azure.stopLog(stream.current)
  }
  return (
    <>
      <div className="dv-az-pane-bar">
        {state === 'idle' ? (
          <button className="dv-btn primary" onClick={start}>
            ▶ {t('devAzure.logs.start')}
          </button>
        ) : (
          <button className="dv-btn" onClick={stop}>
            ■ {t('devAzure.logs.stop')}
          </button>
        )}
        {state !== 'idle' && <span className="status-dot working" />}
        <span className="dv-muted dv-ellipsis">{state === 'connecting' ? t('devAzure.logs.connecting') : state === 'live' ? t('devAzure.logs.streaming') : t('devAzure.logs.liveHint')}</span>
        <span className="dv-spacer" />
        {lines.length > 0 && (
          <button className="dv-btn" onClick={() => setLines([])}>
            {t('devAzure.logs.clear')}
          </button>
        )}
      </div>
      {error && <div className="dv-checks-error">{error}</div>}
      <pre
        ref={box}
        className="dv-az-stream"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
      >
        {lines.join('\n')}
      </pre>
    </>
  )
}

function Insights({ resource, sources }: { resource: AzureResource; sources: AzureResource[] }): React.JSX.Element {
  const [source, setSource] = useState(sources[0].id)
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [rows, setRows] = useState<AzureLogRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const app = sources.find((s) => s.id === source) ?? sources[0]
  // An Application Insights resource shows all its telemetry; another resource only its own (its role name).
  const role = resource.type === 'microsoft.insights/components' ? null : resource.name
  const load = (): void => {
    setLoading(true)
    setError(null)
    void api.azure
      .insights(app.appId!, role, errorsOnly)
      .then(setRows, (err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false))
  }
  useEffect(load, [app.appId, role, errorsOnly])
  return (
    <>
      <div className="dv-az-pane-bar">
        {sources.length > 1 ? (
          <select className="dv-input" value={source} aria-label={t('devAzure.logs.source')} onChange={(e) => setSource(e.target.value)}>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="dv-muted dv-ellipsis" title={app.name}>
            {app.name}
          </span>
        )}
        <label className="dv-az-toggle">
          <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
          {t('devAzure.logs.errorsOnly')}
        </label>
        <span className="dv-spacer" />
        {loading && <span className="status-dot working" />}
        <button className="dv-btn" disabled={loading} onClick={load}>
          ↻ {t('devAzure.refresh')}
        </button>
      </div>
      {error && <div className="dv-checks-error">{error}</div>}
      {rows?.length === 0 && <div className="dv-muted dv-az-note">{t('devAzure.logs.none')}</div>}
      <div className="dv-az-events">
        {rows?.map((x, i) => (
          <div key={i} className={`dv-az-log${x.failed ? ' failed' : ''}${open === i ? ' open' : ''}`} onClick={() => setOpen(open === i ? null : i)}>
            <span className="dv-az-time" title={formatDate(x.time)}>
              {new Date(x.time).toLocaleTimeString()}
            </span>
            <span className={`dv-az-kind ${x.kind}`}>{x.kind}</span>
            <span className={open === i ? 'dv-az-log-text' : 'dv-az-log-text dv-ellipsis'} title={x.detail || undefined}>
              {x.text}
              {open === i && x.detail && <span className="dv-muted">{`\n${x.detail}`}</span>}
            </span>
            <span className="dv-muted dv-az-code">
              {x.code}
              {x.duration !== null ? ` · ${x.duration} ms` : ''}
            </span>
          </div>
        ))}
      </div>
    </>
  )
}
