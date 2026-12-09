import { useEffect, useState } from 'react'
import { t } from '@shared/i18n'
import type { GitState, GitStatus } from '@shared/git'
import { DEBUGGABLE } from '@shared/devDebug'
import { joinPath, relativeTo } from '@shared/paths'
import type { FileEntry, ThemeId } from '@shared/types'
import { Icon } from '../Icon'
import { Preview } from '../Preview'

// Dev mode's right panel: the active project's files as a lazily loaded tree (or only the files git reports as
// changed) over the opened file, which shows in the same viewer and editor as the preview pane.

const api = window.api

/** Folders nobody browses in a project; they would only slow the tree down. */
const SKIPPED = new Set(['.git', 'node_modules', '.DS_Store'])

/** A file to show, e.g. from the code graph; `seq` makes the same file and line count as a new request. */
export interface OpenRequest {
  path: string
  line: number
  seq: number
  /** The file as main listed it (its kind picks the preview); the code graph knows only the path. */
  entry?: FileEntry
}

interface Props {
  root: string
  open: OpenRequest | null
  /** Debugs a JS/TS file (Dev mode's debugger). */
  onDebug(path: string): void
  git: GitStatus | null
  theme: string
  showError(err: unknown): void
}

/** The git state of an item: its own, or "modified" for a folder holding changes. */
function stateOf(git: GitStatus | null, root: string, entry: FileEntry): GitState | null {
  if (!git) return null
  const rel = relativeTo(entry.path, root).replace(/\\/g, '/')
  const own = git.files[rel] ?? git.files[`${rel}/`]
  if (own) return own
  if (!entry.isDir) return null
  const prefix = `${rel}/`
  for (const [path, state] of Object.entries(git.files)) if (path.startsWith(prefix) && state !== 'ignored') return 'modified'
  return null
}

export function DevExplorer(p: Props): React.JSX.Element {
  const [tab, setTab] = useState<'files' | 'changes'>('files')
  const [children, setChildren] = useState<Record<string, FileEntry[]>>({})
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set([p.root]))
  const [file, setFile] = useState<FileEntry | null>(null)
  const [line, setLine] = useState<number | undefined>()
  const [generation, setGeneration] = useState(0)

  const load = (dir: string): void =>
    void api.list(dir).then(
      (listing) => {
        const entries = listing.entries
          .filter((e) => !SKIPPED.has(e.name))
          .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.isDir ? -1 : 1))
        setChildren((c) => ({ ...c, [dir]: entries }))
      },
      (err) => {
        setChildren((c) => ({ ...c, [dir]: [] }))
        p.showError(err)
      }
    )

  // The open folders are read again on Refresh (agents keep changing files).
  useEffect(() => {
    for (const dir of open) load(dir)
  }, [generation])

  // Opened from outside (the code graph): the file at its line.
  useEffect(() => {
    if (!p.open) return
    const name = p.open.path.split(/[\\/]/).at(-1) ?? p.open.path
    setFile(p.open.entry ?? { name, path: p.open.path, isDir: false, isSymlink: false, hidden: name.startsWith('.'), kind: 'text', size: null, modified: p.open.seq })
    setLine(p.open.line)
  }, [p.open])

  const toggle = (dir: string): void => {
    const next = new Set(open)
    if (next.has(dir)) next.delete(dir)
    else {
      next.add(dir)
      if (!children[dir]) load(dir)
    }
    setOpen(next)
  }

  const renderEntries = (dir: string, depth: number): React.ReactNode =>
    (children[dir] ?? []).map((e) => {
      const state = stateOf(p.git, p.root, e)
      const expanded = e.isDir && open.has(e.path)
      return (
        <div key={e.path}>
          <div
            className={`dv-tree-row${file?.path === e.path ? ' current' : ''}${e.hidden ? ' hidden-item' : ''}${state ? ` git-${state}` : ''}`}
            style={{ paddingLeft: 8 + depth * 12 }}
            title={e.path}
            onClick={() => {
              if (e.isDir) return toggle(e.path)
              setFile(e)
              setLine(undefined)
            }}
          >
            <span className={`dv-twisty${expanded ? ' open' : ''}`}>{e.isDir ? '›' : ''}</span>
            <Icon name={e.kind} size={14} />
            <span className="dv-ellipsis">{e.name}</span>
            {state && !e.isDir && <span className="dv-git-letter">{state[0].toUpperCase()}</span>}
          </div>
          {expanded && renderEntries(e.path, depth + 1)}
        </div>
      )
    })

  const changes = p.git ? Object.entries(p.git.files).filter(([, state]) => state !== 'ignored') : []
  const openChange = (rel: string, state: GitState): void => {
    if (state === 'deleted' || rel.endsWith('/')) return
    const path = joinPath(p.root, rel.split('/').join(p.root.includes('\\') ? '\\' : '/'))
    const name = rel.split('/').at(-1) ?? rel
    // Enough of an entry for the viewer; it reads the file itself.
    setFile({ name, path, isDir: false, isSymlink: false, hidden: name.startsWith('.'), kind: 'text', size: null, modified: Date.now() })
    setLine(undefined)
  }

  return (
    <aside className={`dv-explorer${file ? ' with-file' : ''}`}>
      <div className="dv-explorer-head">
        <button className={`dv-tab${tab === 'files' ? ' on' : ''}`} onClick={() => setTab('files')}>
          {t('dev.explorer')}
        </button>
        <button className={`dv-tab${tab === 'changes' ? ' on' : ''}`} onClick={() => setTab('changes')}>
          {t('dev.changes')}
          {changes.length > 0 && <span className="dv-pill">{changes.length}</span>}
        </button>
        <span className="dv-spacer" />
        <button className="dv-icon-btn" title={t('dev.refresh')} onClick={() => setGeneration(generation + 1)}>
          ↻
        </button>
      </div>
      <div className="dv-tree">
        {tab === 'files' && renderEntries(p.root, 0)}
        {tab === 'changes' &&
          (changes.length === 0 ? (
            <div className="dv-side-empty">{t('dev.noChanges')}</div>
          ) : (
            changes.map(([rel, state]) => (
              <div key={rel} className={`dv-tree-row git-${state}`} title={rel} onClick={() => openChange(rel, state)}>
                <span className="dv-ellipsis">{rel}</span>
                <span className="dv-git-letter">{state[0].toUpperCase()}</span>
              </div>
            ))
          ))}
      </div>
      {file && (
        <div className="dv-file">
          <div className="dv-file-head">
            <span className="dv-ellipsis" title={file.path}>
              {relativeTo(file.path, p.root)}
              {line ? `:${line}` : ''}
            </span>
            {DEBUGGABLE.test(file.name) && (
              <button className="dv-icon-btn" title={t('devDebug.debugFile')} onClick={() => p.onDebug(file.path)}>
                🐞
              </button>
            )}
            <button className="dv-icon-btn" title={t('dev.closeFile')} onClick={() => setFile(null)}>
              ✕
            </button>
          </div>
          <div className="dv-file-body">
            <Preview entry={file} theme={p.theme as ThemeId} mode="pane" onError={p.showError} line={line} />
          </div>
        </div>
      )}
    </aside>
  )
}
