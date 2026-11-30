import { useCallback, useEffect, useRef, useState } from 'react'
import { STATE_LETTER, type DiffSource, type GitAction, type RepoChange, type RepoState } from '@shared/git'
import { t, type MessageKey } from '@shared/i18n'
import { joinPath } from '@shared/paths'
import { GitDiffView } from '../GitDiffView'
import { GIT_CHANGED } from '../GitPanel'

// Dev mode's Review: what the agents changed in the project, like Cursor's review of an agent's edits. Unstaged
// changes wait for review; Accept stages a file, Discard throws its change away (asked twice), and the accepted
// ones can be committed. The diff of the selected file shows side by side. "Review with agent" asks an agent to
// review everything uncommitted.

const api = window.api
const POLL_MS = 5000
/** How long a Discard button waits for the confirming second click. */
const CONFIRM_MS = 3000

type Section = 'review' | 'accepted' | 'conflicts'

interface Props {
  root: string
  /** Opens an absolute path in the explorer. */
  onOpen(path: string): void
  onAgent(prompt: string, title: string): void
  showError(err: unknown): void
}

export function DevReview(p: Props): React.JSX.Element {
  const [repo, setRepo] = useState<RepoState | null | undefined>(undefined)
  const [selected, setSelected] = useState<{ section: Section; change: RepoChange } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  /** The Discard button waiting for its second click ("all" or a path). */
  const [confirming, setConfirming] = useState<string | null>(null)
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = useCallback((): void => {
    void api.gitRepo(p.root).then(setRepo, () => setRepo(null))
  }, [p.root])

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, POLL_MS)
    window.addEventListener(GIT_CHANGED, refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener(GIT_CHANGED, refresh)
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
    }
  }, [refresh])

  // A selected change that went away (accepted, discarded, committed) gives way to the first one left.
  useEffect(() => {
    if (!repo) return
    const lists: Record<Section, RepoChange[]> = { review: repo.unstaged, accepted: repo.staged, conflicts: repo.conflicts }
    if (selected && lists[selected.section].some((c) => c.path === selected.change.path)) return
    const first = repo.unstaged[0] ? { section: 'review' as const, change: repo.unstaged[0] } : repo.staged[0] ? { section: 'accepted' as const, change: repo.staged[0] } : null
    setSelected(first)
  }, [repo, selected])

  const run = async (...actions: GitAction[]): Promise<boolean> => {
    setBusy(true)
    try {
      for (const action of actions) await api.gitAction(p.root, action)
      return true
    } catch (err) {
      p.showError(err)
      return false
    } finally {
      setBusy(false)
      refresh()
      window.dispatchEvent(new Event(GIT_CHANGED))
    }
  }

  /** First click arms the button, the second within CONFIRM_MS discards. */
  const discard = (key: string, paths: string[]): void => {
    if (confirming !== key) {
      setConfirming(key)
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
      confirmTimer.current = setTimeout(() => setConfirming(null), CONFIRM_MS)
      return
    }
    setConfirming(null)
    void run({ type: 'discard', paths })
  }

  if (repo === undefined) return <div className="dv-review"><div className="dv-empty"><p>…</p></div></div>
  if (repo === null)
    return (
      <div className="dv-review">
        <div className="dv-empty">
          <h2>{t('devReview.title')}</h2>
          <p>{t('git.noRepo')}</p>
        </div>
      </div>
    )

  const total = repo.unstaged.length + repo.staged.length + repo.conflicts.length
  const source: DiffSource | null =
    selected && selected.section !== 'conflicts'
      ? selected.section === 'accepted'
        ? { kind: 'staged', path: selected.change.path, ...(selected.change.from ? { from: selected.change.from } : {}) }
        : { kind: 'unstaged', path: selected.change.path, untracked: selected.change.state === 'untracked' }
      : null

  const row = (section: Section, c: RepoChange): React.ReactNode => {
    const current = selected?.section === section && selected.change.path === c.path
    return (
      <div key={`${section}:${c.path}`} className={`dv-check-row dv-review-row git-${c.state}${current ? ' current' : ''}`} title={c.from ? `${c.from} → ${c.path}` : c.path} onClick={() => setSelected({ section, change: c })} onDoubleClick={() => c.state !== 'deleted' && p.onOpen(joinPath(repo.root, c.path.split('/').join(repo.root.includes('\\') ? '\\' : '/')))}>
        <span className="dv-git-letter">{STATE_LETTER[c.state]}</span>
        <span className="dv-ellipsis">{c.path}</span>
        {section === 'review' && (
          <>
            <button className="dv-icon-btn dv-row-action accept" title={t('devReview.accept')} disabled={busy} onClick={(e) => (e.stopPropagation(), void run({ type: 'stage', paths: [c.path] }))}>
              ✓
            </button>
            <button className={`dv-icon-btn dv-row-action discard${confirming === c.path ? ' armed' : ''}`} title={confirming === c.path ? t('devReview.confirmDiscard') : t('devReview.discard')} disabled={busy} onClick={(e) => (e.stopPropagation(), discard(c.path, [c.path]))}>
              {confirming === c.path ? t('devReview.sure') : '✕'}
            </button>
          </>
        )}
        {section === 'accepted' && (
          <button className="dv-icon-btn dv-row-action" title={t('devReview.unaccept')} disabled={busy} onClick={(e) => (e.stopPropagation(), void run({ type: 'unstage', paths: [c.path] }))}>
            ↶
          </button>
        )}
      </div>
    )
  }

  const section = (key: Section, label: MessageKey, list: RepoChange[]): React.ReactNode =>
    list.length > 0 && (
      <>
        <div className="dv-graph-list-head">
          {t(label)} <span className="dv-muted">{list.length}</span>
        </div>
        {list.map((c) => row(key, c))}
      </>
    )

  return (
    <div className="dv-review">
      <div className="dv-graph-bar">
        <strong>{repo.branch ? `⎇ ${repo.branch}` : t('devReview.detached')}</strong>
        <span className="dv-muted">{t('devReview.count', { count: total })}</span>
        <span className="dv-spacer" />
        <button className="dv-btn" disabled={busy || total === 0} onClick={() => p.onAgent(t('devReview.agentPrompt'), `🔍 ${t('devReview.agentTitle')}`)}>
          🔍 {t('devReview.withAgent')}
        </button>
        <button className={`dv-btn${confirming === '*' ? ' danger' : ''}`} disabled={busy || repo.unstaged.length === 0} onClick={() => discard('*', repo.unstaged.map((c) => c.path))}>
          {confirming === '*' ? t('devReview.confirmDiscardAll') : t('devReview.discardAll')}
        </button>
        <button className="dv-btn primary" disabled={busy || repo.unstaged.length === 0} onClick={() => void run({ type: 'stage', paths: repo.unstaged.map((c) => c.path) })}>
          ✓ {t('devReview.acceptAll')}
        </button>
      </div>
      {total === 0 ? (
        <div className="dv-empty">
          <h2>{t('devReview.title')}</h2>
          <p>{t('devReview.clean')}</p>
        </div>
      ) : (
        <div className="dv-review-body">
          <aside className="dv-review-list">
            <div className="dv-review-files">
              {section('conflicts', 'devReview.conflicts', repo.conflicts)}
              {section('review', 'devReview.toReview', repo.unstaged)}
              {section('accepted', 'devReview.accepted', repo.staged)}
            </div>
            <div className="dv-review-commit">
              <textarea className="dv-input" rows={3} placeholder={t('devReview.message')} value={message} onChange={(e) => setMessage(e.target.value)} />
              <button
                className="dv-btn primary"
                disabled={busy || repo.staged.length === 0 || !message.trim() || repo.conflicts.length > 0}
                onClick={() => void run({ type: 'commit', message, amend: false }).then((ok) => ok && setMessage(''))}
              >
                {t('devReview.commit', { count: repo.staged.length })}
              </button>
            </div>
          </aside>
          <div className="dv-review-diff">{source ? <GitDiffView key={JSON.stringify(source)} cwd={repo.root} source={source} inline={false} /> : <div className="dv-empty"><p>{t('devReview.pick')}</p></div>}</div>
        </div>
      )}
    </div>
  )
}
