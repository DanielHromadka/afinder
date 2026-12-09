import { useEffect, useState } from 'react'
import { COMPLETE_CANCELLED, contextAround } from '@shared/codeComplete'
import { setInlineCompletions, type MonacoApi } from '@renderer/lib/monaco'

// AI completion in Dev mode's editor (api.ai.completeCode: Claude Code without tools, given only the text
// around the cursor). Off by default, like every AI feature: the ✨ AI button by the editor turns it on, and the
// choice is kept in localStorage. While on and editing, a pause in typing asks for a completion; Monaco shows
// it as grey text and Tab accepts it.

const api = window.api
type Editor = ReturnType<MonacoApi['editor']['create']>

const STORAGE_KEY = 'afinder.dev.aiComplete'
/** Typing pause before asking: every request starts Claude, so not on every key. */
const PAUSE_MS = 450
const TRIGGER = 'editor.action.inlineSuggest.trigger'

export const aiCompleteStored = (): boolean => localStorage.getItem(STORAGE_KEY) === '1'
export const storeAiComplete = (on: boolean): void => localStorage.setItem(STORAGE_KEY, on ? '1' : '0')

export type CompleteStatus = { kind: 'idle' } | { kind: 'thinking' } | { kind: 'error'; message: string }

/** Models whose editor has completion on, and how to report what happens to it. */
const active = new Map<string, { fileName: string; onStatus(s: CompleteStatus): void }>()
/** Only the newest request reports its status; older ones were replaced. */
let newest = 0
/** monaco.languages.InlineCompletionTriggerKind.Explicit, without loading Monaco for the enum. */
const EXPLICIT = 1

// The provider for every model (lib/monaco.ts registers it): it answers only for models in `active`, and only
// to explicit triggers. Monaco's automatic ones come per key (and not reliably for the last one), so the hook
// below triggers once per pause in typing instead.
setInlineCompletions({
  async provideInlineCompletions(model, position, context, token) {
    const target = active.get(model.uri.toString())
    if (!target || context.triggerKind !== EXPLICIT) return { items: [] }
    const { prefix, suffix } = contextAround(model.getValue(), model.getOffsetAt(position))
    if (!prefix.trim()) return { items: [] }
    const id = ++newest
    target.onStatus({ kind: 'thinking' })
    try {
      const text = await api.ai.completeCode({ file: target.fileName, language: model.getLanguageId(), prefix, suffix })
      if (id === newest) target.onStatus({ kind: 'idle' })
      if (token.isCancellationRequested || !text) return { items: [] }
      const at = { startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: position.lineNumber, endColumn: position.column }
      return { items: [{ insertText: text, range: at }] }
    } catch (err) {
      const message = (err as Error).message
      // Replaced by a newer request: that one reports.
      if (id === newest && !message.includes(COMPLETE_CANCELLED)) target.onStatus({ kind: 'error', message })
      return { items: [] }
    }
  },
  disposeInlineCompletions() {}
})

/** Turns AI completion on for `editor` while `enabled`; returns what it is doing for the status line. */
export function useAiCompletion(editor: Editor | null, enabled: boolean, fileName: string): CompleteStatus {
  const [status, setStatus] = useState<CompleteStatus>({ kind: 'idle' })
  useEffect(() => {
    const model = editor?.getModel()
    if (!editor || !model || !enabled) return
    const key = model.uri.toString()
    active.set(key, { fileName, onStatus: setStatus })
    // No hover toolbar: Monaco builds hovers through the last created editor, which may be disposed by now.
    editor.updateOptions({ inlineSuggest: { enabled: true, showToolbar: 'never' } })
    let timer: ReturnType<typeof setTimeout> | undefined
    // Typed text only: a reload from disk or an undo does not ask again.
    const typed = editor.onDidChangeModelContent((e) => {
      clearTimeout(timer)
      if (e.isFlush || e.isUndoing || e.isRedoing) return
      timer = setTimeout(() => {
        // The action, not editor.trigger: its promise is rejected (Canceled) when typing goes on, and is caught here.
        if (editor.hasTextFocus()) editor.getAction(TRIGGER)?.run().catch(() => {})
      }, PAUSE_MS)
    })
    return () => {
      clearTimeout(timer)
      typed.dispose()
      active.delete(key)
      setStatus({ kind: 'idle' })
    }
  }, [editor, enabled, fileName])
  return status
}
