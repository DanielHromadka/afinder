import { useEffect, useMemo, useState } from 'react'
import { AGENT_NAMES, type AgentKind, type AgentSession } from '@shared/agentSessions'
import { t } from '@shared/i18n'
import { match } from '@shared/matcher'
import { formatDate, formatRelative } from '../../lib/format'
import { PROFILE_BADGE } from '../ConsolePanel'

// Dev mode's history of one project: earlier Claude Code, Codex and OpenCode conversations that ran in its folder,
// read from the agents' own history (the console's "Earlier conversations" list), to resume as a tile.

const api = window.api

interface Props {
  root: string
  installed: Record<AgentKind, boolean>
  /** Resumes the conversation; false when it did not start. */
  onResume(session: AgentSession): Promise<boolean>
}

export function DevHistory(p: Props): React.JSX.Element {
  const [list, setList] = useState<AgentSession[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [seq, setSeq] = useState(0)

  useEffect(() => {
    let live = true
    setList(null)
    setError('')
    api.terminal.sessions(p.root).then(
      (l) => live && setList(l),
      (e: Error) => {
        if (!live) return
        setError(e.message)
        setList([])
      }
    )
    return () => {
      live = false
    }
  }, [p.root, seq])

  // Case and diacritics do not matter, as in the file filter.
  const shown = useMemo(() => (list ?? []).filter((s) => match(`${s.title} ${AGENT_NAMES[s.agent]}`, query, false) !== null), [list, query])

  return (
    <div className="dv-history">
      <div className="dv-task-toolbar">
        <input className="dv-input dv-history-filter" value={query} placeholder={t('devHistory.filter')} onChange={(e) => setQuery(e.target.value)} />
        <span className="dv-spacer" />
        {list && <span className="dv-muted">{t('devHistory.count', { count: shown.length })}</span>}
        <button className="dv-btn" onClick={() => setSeq((n) => n + 1)}>
          ↻ {t('devHistory.refresh')}
        </button>
      </div>
      {error && <div className="dv-history-empty">{error}</div>}
      {list === null && <div className="dv-history-empty">{t('devHistory.loading')}</div>}
      {list !== null && !error && shown.length === 0 && <div className="dv-history-empty">{t(list.length ? 'devHistory.noMatch' : 'devHistory.empty')}</div>}
      <div className="dv-history-list">
        {shown.map((s) => (
          <div key={`${s.agent}:${s.id}`} className="dv-history-row" onDoubleClick={() => p.installed[s.agent] && void p.onResume(s)}>
            <span className={`console-badge ${s.agent}`}>{PROFILE_BADGE[s.agent]}</span>
            <div className="dv-history-text">
              <div className="dv-ellipsis dv-history-title" title={s.title}>
                {s.title}
              </div>
              <div className="dv-muted dv-ellipsis" title={formatDate(s.updated)}>
                {AGENT_NAMES[s.agent]} · {formatRelative(s.updated)}
                {s.cwd !== p.root ? ` · ${s.cwd}` : ''}
              </div>
            </div>
            <button className="dv-btn" disabled={!p.installed[s.agent]} title={p.installed[s.agent] ? undefined : t('devHistory.notInstalled', { agent: AGENT_NAMES[s.agent] })} onClick={() => void p.onResume(s)}>
              ↺ {t('devHistory.resume')}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
