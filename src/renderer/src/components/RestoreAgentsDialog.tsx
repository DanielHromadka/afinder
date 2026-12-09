import { useState } from 'react'
import { t } from '@shared/i18n'
import { AGENT_NAMES, type AgentKind } from '@shared/agentSessions'
import { openAgentKey, type OpenAgent } from '@shared/agentRestore'
import { DialogTitleBar, useModalDialog } from './Dialog'
import { formatDate, formatRelative } from '@renderer/lib/format'
import { folderLabel } from '@renderer/lib/places'
import { PROFILE_BADGE } from './ConsolePanel'

interface Props {
  list: OpenAgent[]
  installed: Record<AgentKind, boolean>
  onRestore(entries: OpenAgent[]): void
  /** Forget the checked ones for good. */
  onDismiss(entries: OpenAgent[]): void
  onClose(): void
}

/** The agent conversations that were open in the console last time (before a restart or quit), to resume at once. */
export function RestoreAgentsDialog({ list, installed, onRestore, onDismiss, onClose }: Props): React.JSX.Element {
  const modal = useModalDialog(onClose)
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set())
  const checked = list.filter((e) => !unchecked.has(openAgentKey(e)))
  const restorable = checked.filter((e) => installed[e.agent])
  const toggle = (key: string): void =>
    setUnchecked((set) => {
      const next = new Set(set)
      if (!next.delete(key)) next.add(key)
      return next
    })

  return (
    <dialog ref={modal.ref} className="xp-window dialog agent-sessions-dialog" aria-labelledby="restore-agents-title" onCancel={modal.onCancel}>
      <DialogTitleBar title={t('console.restore.title')} titleId="restore-agents-title" onClose={onClose} />
      <div className="agent-sessions-content">
        <p className="settings-note">{t('console.restore.intro')}</p>
        <div className="agent-sessions-list" role="list">
          {list.length === 0 && <p className="settings-note">{t('console.restore.none')}</p>}
          {list.map((e) => {
            const key = openAgentKey(e)
            return (
              <label key={key} role="listitem" className={`as-item${installed[e.agent] ? '' : ' unavailable'}`} title={`${e.cwd}\n${formatDate(e.seen)}`}>
                <input type="checkbox" checked={!unchecked.has(key)} onChange={() => toggle(key)} />
                <span className={`console-badge ${e.agent}`}>{PROFILE_BADGE[e.agent]}</span>
                <span className="as-title">{e.title ?? AGENT_NAMES[e.agent]}</span>
                <span className="as-place">{folderLabel(e.cwd)}</span>
                <span className="as-time">{formatRelative(e.seen)}</span>
              </label>
            )
          })}
        </div>
      </div>
      <div className="dialog-buttons">
        <button className="xp-button" autoFocus disabled={restorable.length === 0} onClick={() => onRestore(restorable)}>
          {t('console.restore.resume')}
        </button>
        <button className="xp-button" disabled={checked.length === 0} onClick={() => onDismiss(checked)}>
          {t('console.restore.dismiss')}
        </button>
        <button className="xp-button" onClick={onClose}>
          {t('console.restore.later')}
        </button>
      </div>
    </dialog>
  )
}
