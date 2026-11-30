import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { excerpt } from '@shared/codeExplain'
import { getLanguage, t } from '@shared/i18n'
import type { Block, Inline } from '@renderer/lib/miniMarkdown'
import { parseMarkdown } from '@renderer/lib/miniMarkdown'
import type { MonacoApi } from '@renderer/lib/monaco'

// "Explain" in Dev mode's editor: a click on an identifier shows a small ✨ button by the word, and the button asks
// an AI (api.ai.explainCode: Claude Code without tools, given only an excerpt around the line) what the symbol is
// and what it is for. The answer opens in a popover by the word. Nothing is sent before the button is clicked.

const api = window.api
type Editor = ReturnType<MonacoApi['editor']['create']>

/** Answers by file, line and symbol, kept while the app runs: asking again costs nothing. */
const answers = new Map<string, string>()

interface Anchor {
  symbol: string
  line: number
  column: number
}

interface Props {
  editor: Editor
  /** Shown in the prompt as the file's name (not the full path). */
  fileName: string
  filePath: string
}

export function ExplainLayer({ editor, fileName, filePath }: Props): React.JSX.Element | null {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const [popup, setPopup] = useState<(Anchor & { status: 'loading' | 'done' | 'error'; text: string }) | null>(null)
  const [, setScroll] = useState(0)
  const request = useRef(0)

  useEffect(() => {
    const subs = [
      editor.onMouseUp((e) => {
        const pos = e.target.position
        const model = editor.getModel()
        // 6 = MouseTargetType.CONTENT_TEXT: a click on the text itself, not the gutter or empty space.
        if (!pos || !model || e.target.type !== 6 || !editor.getSelection()?.isEmpty()) return setAnchor(null)
        const word = model.getWordAtPosition(pos)
        if (!word || !/^[A-Za-z_$]/.test(word.word) || word.word.length < 2) return setAnchor(null)
        setAnchor({ symbol: word.word, line: pos.lineNumber, column: word.startColumn })
      }),
      editor.onDidScrollChange(() => {
        setAnchor(null)
        setScroll((n) => n + 1)
      }),
      editor.onKeyDown((e) => {
        if (e.browserEvent.key === 'Escape') {
          setAnchor(null)
          setPopup(null)
        }
      }),
      editor.onDidChangeModelContent(() => setAnchor(null))
    ]
    return () => subs.forEach((s) => s.dispose())
  }, [editor])

  // A click anywhere else closes the popover.
  useEffect(() => {
    if (!popup) return
    const close = (e: MouseEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.dv-explain')) setPopup(null)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [popup])

  /** Window coordinates of a place in the editor; null when it is scrolled out of view. */
  const at = (a: Anchor): { x: number; y: number; height: number } | null => {
    const p = editor.getScrolledVisiblePosition({ lineNumber: a.line, column: a.column })
    const dom = editor.getDomNode()
    if (!p || !dom) return null
    const r = dom.getBoundingClientRect()
    if (p.top < 0 || p.top > r.height) return null
    return { x: r.left + p.left, y: r.top + p.top, height: p.height }
  }

  const explain = (a: Anchor): void => {
    const model = editor.getModel()
    if (!model) return
    setAnchor(null)
    const key = `${filePath}:${a.line}:${a.symbol}`
    const cached = answers.get(key)
    if (cached) return setPopup({ ...a, status: 'done', text: cached })
    const id = ++request.current
    setPopup({ ...a, status: 'loading', text: '' })
    const { code, firstLine } = excerpt(model.getValue(), a.line)
    void api.ai
      .explainCode({ file: fileName, language: model.getLanguageId().replace(/^tm\./, ''), symbol: a.symbol, line: a.line, code, firstLine, answerLanguage: getLanguage() })
      .then(
        (text) => {
          answers.set(key, text)
          if (request.current === id) setPopup({ ...a, status: 'done', text })
        },
        (err: unknown) => request.current === id && setPopup({ ...a, status: 'error', text: err instanceof Error ? err.message : String(err) })
      )
  }

  const chip = anchor && at(anchor)
  const box = popup && at(popup)
  const width = 440
  const left = box ? Math.max(8, Math.min(box.x, window.innerWidth - width - 8)) : 0
  // Below the word when there is room, above it otherwise.
  const below = box ? box.y + box.height + 6 + 260 < window.innerHeight : true

  return createPortal(
    <>
      {chip && (
        <button className="dv-explain dv-explain-chip" style={{ left: chip.x, top: Math.max(4, chip.y - 26) }} onMouseDown={(e) => e.preventDefault()} onClick={() => explain(anchor)}>
          ✨ {t('devExplain.button')}
        </button>
      )}
      {popup && box && (
        <div
          className="dv-explain dv-explain-popup"
          role="dialog"
          aria-label={t('devExplain.title', { symbol: popup.symbol })}
          style={below ? { left, top: box.y + box.height + 6, width } : { left, bottom: window.innerHeight - box.y + 6, width }}
        >
          <div className="dv-explain-head">
            <span className="dv-ellipsis">
              ✨ <code>{popup.symbol}</code>
            </span>
            <span className="dv-spacer" />
            {popup.status === 'done' && (
              <button className="dv-icon-btn" title={t('devExplain.copy')} onClick={() => void api.copyText(popup.text)}>
                ⧉
              </button>
            )}
            <button className="dv-icon-btn" title={t('devExplain.close')} onClick={() => setPopup(null)}>
              ✕
            </button>
          </div>
          <div className="dv-explain-body">
            {popup.status === 'loading' && (
              <p className="dv-muted">
                <span className="status-dot working" /> {t('devExplain.thinking')}
              </p>
            )}
            {popup.status === 'error' && <p className="dv-explain-error">{popup.text}</p>}
            {popup.status === 'done' && <Markdown text={popup.text} />}
          </div>
        </div>
      )}
    </>,
    document.body
  )
}

function Spans({ inline }: { inline: Inline[] }): React.JSX.Element {
  return (
    <>
      {inline.map((s, i) => (s.kind === 'bold' ? <strong key={i}>{s.text}</strong> : s.kind === 'italic' ? <em key={i}>{s.text}</em> : s.kind === 'code' ? <code key={i}>{s.text}</code> : <span key={i}>{s.text}</span>))}
    </>
  )
}

/** An AI answer as React elements (lib/miniMarkdown.ts): never as HTML. */
export function Markdown({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      {parseMarkdown(text).map((b: Block, i) =>
        b.kind === 'heading' ? (
          <h4 key={i}>
            <Spans inline={b.inline} />
          </h4>
        ) : b.kind === 'paragraph' ? (
          <p key={i}>
            <Spans inline={b.inline} />
          </p>
        ) : b.kind === 'code' ? (
          <pre key={i}>{b.text}</pre>
        ) : b.ordered ? (
          <ol key={i}>
            {b.items.map((item, j) => (
              <li key={j}>
                <Spans inline={item} />
              </li>
            ))}
          </ol>
        ) : (
          <ul key={i}>
            {b.items.map((item, j) => (
              <li key={j}>
                <Spans inline={item} />
              </li>
            ))}
          </ul>
        )
      )}
    </>
  )
}
