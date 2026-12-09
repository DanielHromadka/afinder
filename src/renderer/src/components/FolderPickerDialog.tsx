import { useCallback, useMemo, useState } from 'react'
import { t } from '@shared/i18n'
import { baseName } from '@shared/paths'
import { Dialog } from './Dialog'
import type { Slots, TabReport } from './TabView'

// Choosing a folder inside aFinder instead of the system dialog: a full aFinder tab (toolbar, address bar,
// folder tree, file list, status bar) in a modal, and the folder it shows is the answer. The caller renders
// the tab, since a TabView needs the window's settings and callbacks; this only gives it slots to fill.

interface Props {
  title: string
  onPick(path: string): void
  onClose(): void
  /** The tab, rendered into the picker's slots; it reports its folder through `onReport`. */
  children(slots: Slots | null, onReport: (id: string, report: TabReport) => void): React.ReactNode
}

export function FolderPickerDialog(p: Props): React.JSX.Element {
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const [address, setAddress] = useState<HTMLDivElement | null>(null)
  const [folders, setFolders] = useState<HTMLDivElement | null>(null)
  const [status, setStatus] = useState<HTMLDivElement | null>(null)
  const [path, setPath] = useState<string | null>(null)
  const slots = useMemo<Slots | null>(
    () => (toolbar && address && folders && status ? { toolbar, address, status, folders, tasks: null, preview: null } : null),
    [toolbar, address, folders, status]
  )
  const onReport = useCallback((_id: string, r: TabReport) => setPath(r.path), [])
  const pick = (): void => {
    if (path) p.onPick(path)
  }
  return (
    <Dialog title={p.title} onClose={p.onClose} className="folder-picker" resizable>
      <div className="slot" ref={setToolbar} />
      <div className="slot" ref={setAddress} />
      <div className="fp-main">
        <div className="fp-tree" ref={setFolders} />
        <div className="pane-body">{p.children(slots, onReport)}</div>
      </div>
      <div className="slot" ref={setStatus} />
      <div className="fp-buttons">
        <span className="fp-path" title={path ?? undefined}>
          {path ?? '…'}
        </span>
        <button type="button" className="xp-button" onClick={p.onClose}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="xp-button primary" disabled={!path} onClick={pick}>
          {t('folderPicker.choose', { name: (path && baseName(path)) || path || '' })}
        </button>
      </div>
    </Dialog>
  )
}
