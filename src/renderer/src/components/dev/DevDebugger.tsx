import { useCallback, useEffect, useRef, useState } from 'react'
import { DEBUGGABLE, type DebugCommand, type DebugEvent, type DebugFrame, type DebugScope, type DebugVariable } from '@shared/devDebug'
import { t } from '@shared/i18n'
import { joinPath, relativeTo } from '@shared/paths'
import { previewUrl } from '@shared/preview'
import type { ThemeId } from '@shared/types'
import { loadMonaco, type MonacoApi } from '@renderer/lib/monaco'
import { loadDevTokenRules, textMateLanguage } from '@renderer/lib/textmate'
import { editorTheme } from '../Preview'

// Dev mode's debugger view: a project's JS/TS file runs under `node --inspect-brk` (services/devDebugger.ts).
// Breakpoints are clicked into the editor's margin and kept per project; when the program stops, the editor shows
// the paused line, with the call stack, the variables of each scope (expandable), watch expressions and the
// program's output. Keys as in VS Code: F5 start / continue, F10 step over, F11 step into, ⇧F11 step out, ⇧F5 stop.

const api = window.api
type Editor = ReturnType<MonacoApi['editor']['create']>

/** Breakpoints of a project: absolute file → 1-based lines (localStorage, like the tools' inputs). */
const storeKey = (root: string): string => `afinder.dev.breakpoints.${root}`
function loadBreakpoints(root: string): Record<string, number[]> {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(root)) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, number[]>) : {}
  } catch {
    return {}
  }
}

interface Props {
  root: string
  /** Shown while the view is not on screen; the session keeps running. */
  visible: boolean
  /** A file to debug, e.g. from the explorer ("seq" makes a repeat count). */
  request: { path: string; seq: number } | null
  theme: string
  showError(err: unknown): void
}

type State = 'idle' | 'starting' | 'running' | 'paused'

interface Tree {
  [objectId: string]: DebugVariable[] | 'loading'
}

export function DevDebugger(p: Props): React.JSX.Element {
  const [program, setProgram] = useState(() => localStorage.getItem(`afinder.dev.program.${p.root}`) ?? '')
  const [file, setFile] = useState<string | null>(null)
  const [breakpoints, setBreakpoints] = useState<Record<string, number[]>>(() => loadBreakpoints(p.root))
  const [session, setSession] = useState<string | null>(null)
  const [state, setState] = useState<State>('idle')
  const [frames, setFrames] = useState<DebugFrame[]>([])
  const [frame, setFrame] = useState(0)
  const [scopes, setScopes] = useState<DebugScope[]>([])
  const [tree, setTree] = useState<Tree>({})
  const [output, setOutput] = useState<{ stream: string; text: string }[]>([])
  const [watches, setWatches] = useState<string[]>(() => JSON.parse(localStorage.getItem(`afinder.dev.watches.${p.root}`) ?? '[]') as string[])
  const [watchValues, setWatchValues] = useState<Record<string, DebugVariable>>({})
  const [watchInput, setWatchInput] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)
  const decorations = useRef<string[]>([])
  const outputEnd = useRef<HTMLDivElement>(null)
  const sessionRef = useRef<string | null>(null)
  sessionRef.current = session

  const programPath = program ? joinPath(p.root, program.split('/').join(p.root.includes('\\') ? '\\' : '/')) : null
  const paused = frames[frame]
  const shownFile = state === 'paused' && paused && !paused.file.startsWith('node:') ? paused.file : (file ?? programPath)

  const shownRef = useRef(shownFile)
  shownRef.current = shownFile
  const [decorationsTick, setDecorationsTick] = useState(0)
  /** Monaco loads asynchronously: the effects that need the editor wait for this. */
  const [editorReady, setEditorReady] = useState(false)

  useEffect(() => {
    localStorage.setItem(storeKey(p.root), JSON.stringify(breakpoints))
  }, [breakpoints, p.root])
  useEffect(() => {
    localStorage.setItem(`afinder.dev.program.${p.root}`, program)
  }, [program, p.root])
  useEffect(() => {
    localStorage.setItem(`afinder.dev.watches.${p.root}`, JSON.stringify(watches))
  }, [watches, p.root])

  // "Debug this file" from the explorer.
  useEffect(() => {
    if (!p.request) return
    setProgram(relativeTo(p.request.path, p.root).replace(/\\/g, '/'))
    setFile(p.request.path)
  }, [p.request, p.root])

  // Events of this window's session.
  useEffect(
    () =>
      api.debug.onEvent((e: DebugEvent) => {
        if (e.id !== sessionRef.current) return
        if (e.kind === 'output') setOutput((o) => [...o.slice(-2000), { stream: e.stream, text: e.text }])
        else if (e.kind === 'resumed') {
          setState('running')
          setFrames([])
          setScopes([])
        } else if (e.kind === 'paused') {
          setState('paused')
          setFrames(e.frames)
          // The first frame of the project's own code, not a library's.
          setFrame(Math.max(0, e.frames.findIndex((f) => f.own)))
        } else if (e.kind === 'exited') {
          setOutput((o) => [...o, { stream: 'info', text: `\n${t('devDebug.exited', { code: String(e.code ?? '–') })}\n` }])
          setSession(null)
          setState('idle')
          setFrames([])
          setScopes([])
        }
      }),
    []
  )

  // Variables and watches of the selected frame.
  const refreshWatches = useCallback(
    (frameIndex: number | null) => {
      const id = sessionRef.current
      if (!id) return
      for (const w of watches) void api.debug.evaluate(id, frameIndex, w).then((v) => setWatchValues((x) => ({ ...x, [w]: v })), () => undefined)
    },
    [watches]
  )
  useEffect(() => {
    if (state !== 'paused' || !session) return
    setTree({})
    void api.debug.scopes(session, frame).then(setScopes, p.showError)
    refreshWatches(frame)
  }, [state, frame, session, frames, refreshWatches, p.showError])

  useEffect(() => {
    outputEnd.current?.scrollIntoView({ block: 'end' })
  }, [output])

  // The editor: created once, given each shown file as a model.
  useEffect(() => {
    let disposed = false
    void loadMonaco().then((monaco) => {
      if (disposed || !host.current) return
      const editor = monaco.editor.create(host.current, {
        readOnly: true,
        automaticLayout: true,
        glyphMargin: true,
        minimap: { enabled: false },
        fontFamily: "Menlo, Consolas, 'DejaVu Sans Mono', monospace",
        fontSize: 12,
        scrollBeyondLastLine: false,
        lineNumbersMinChars: 3,
        renderLineHighlight: 'none',
        stickyScroll: { enabled: false }
      })
      editorRef.current = editor
      setEditorReady(true)
      editor.onMouseDown((e) => {
        // 2 = glyph margin, 3 = line numbers: a click there toggles a breakpoint.
        const line = e.target.position?.lineNumber
        if (!line || (e.target.type !== 2 && e.target.type !== 3)) return
        if (shownRef.current) toggleRef.current(shownRef.current, line)
      })
    })
    return () => {
      disposed = true
      editorRef.current?.getModel()?.dispose()
      editorRef.current?.dispose()
      editorRef.current = null
    }
  }, [])

  const toggle = (target: string, line: number): void => {
    const lines = breakpoints[target] ?? []
    const next = lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line].sort((a, b) => a - b)
    setBreakpoints({ ...breakpoints, [target]: next })
    if (session) void api.debug.setBreakpoints(session, target, next).catch(p.showError)
  }
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle

  // Load the shown file into the editor.
  useEffect(() => {
    if (!shownFile) return
    let cancelled = false
    void (async () => {
      const [monaco, text] = await Promise.all([loadMonaco(), fetch(previewUrl(shownFile)).then((r) => (r.ok ? r.text() : ''))])
      const editor = editorRef.current
      if (cancelled || !editor || !host.current) return
      const name = shownFile.split(/[\\/]/).pop() ?? ''
      const [language] = await Promise.all([textMateLanguage(monaco, name), loadDevTokenRules()])
      if (cancelled) return
      // One model per file, kept by Monaco under its own URI.
      const uri = monaco.Uri.from({ scheme: 'afinder-debug', path: `/${encodeURIComponent(shownFile)}` })
      const old = editor.getModel()
      if (old?.uri.toString() !== uri.toString()) {
        editor.setModel(monaco.editor.getModel(uri) ?? monaco.editor.createModel(text, language ?? 'javascript', uri))
        if (old && old !== editor.getModel()) old.dispose()
      } else if (old.getValue() !== text) old.setValue(text)
      monaco.editor.setTheme(editorTheme(monaco, host.current, p.theme as ThemeId))
      setDecorationsTick((n) => n + 1)
    })()
    return () => {
      cancelled = true
    }
  }, [shownFile, p.theme, editorReady])

  // Breakpoint dots and the paused line.
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !shownFile) return
    const lines = breakpoints[shownFile] ?? []
    const here = state === 'paused' && paused && paused.file === shownFile ? paused.line : null
    decorations.current = editor.deltaDecorations(decorations.current, [
      ...lines.map((line) => ({ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 }, options: { glyphMarginClassName: line === here ? 'dv-bp dv-bp-here' : 'dv-bp' } })),
      ...(here ? [{ range: { startLineNumber: here, startColumn: 1, endLineNumber: here, endColumn: 1 }, options: { isWholeLine: true, className: 'dv-paused-line', ...(lines.includes(here) ? {} : { glyphMarginClassName: 'dv-bp-arrow' }) } }] : [])
    ])
    if (here) editor.revealLineInCenterIfOutsideViewport(here)
  }, [breakpoints, shownFile, state, paused, decorationsTick])

  const start = async (): Promise<void> => {
    if (!programPath || !DEBUGGABLE.test(programPath)) return p.showError(new Error(t('devDebug.badProgram')))
    if (session) api.debug.stop(session)
    setOutput([])
    setState('starting')
    setFile(programPath)
    try {
      const list = Object.entries(breakpoints).flatMap(([f, lines]) => lines.map((line) => ({ file: f, line })))
      const id = await api.debug.start(p.root, programPath, list)
      setSession(id)
      setState((s) => (s === 'starting' ? 'running' : s))
    } catch (err) {
      setState('idle')
      p.showError(err)
    }
  }
  const run = (cmd: DebugCommand): void => {
    if (session) void api.debug.command(session, cmd).catch(p.showError)
  }
  const stop = (): void => {
    if (session) api.debug.stop(session)
  }

  // VS Code's keys, while the view is on screen.
  const keys = useRef({ start, run, stop, state })
  keys.current = { start, run, stop, state }
  useEffect(() => {
    if (!p.visible) return
    const onKey = (e: KeyboardEvent): void => {
      const k = keys.current
      const handled =
        e.key === 'F5' && e.shiftKey ? (k.stop(), true)
        : e.key === 'F5' || e.key === 'F8' ? (k.state === 'paused' ? k.run('continue') : k.state === 'idle' ? void k.start() : undefined, true)
        : e.key === 'F10' && k.state === 'paused' ? (k.run('stepOver'), true)
        : e.key === 'F11' && k.state === 'paused' ? (k.run(e.shiftKey ? 'stepOut' : 'stepInto'), true)
        : false
      if (handled) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [p.visible])

  const expand = (objectId: string): void => {
    if (tree[objectId]) return setTree(({ [objectId]: _, ...rest }) => rest)
    if (!session) return
    setTree((x) => ({ ...x, [objectId]: 'loading' }))
    void api.debug.properties(session, objectId).then((v) => setTree((x) => ({ ...x, [objectId]: v })), p.showError)
  }

  const variable = (v: DebugVariable, depth: number, key: string): React.ReactNode => {
    const children = v.objectId ? tree[v.objectId] : undefined
    return (
      <div key={key}>
        <div className="dv-var" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => v.objectId && expand(v.objectId)}>
          <span className={`dv-twisty${children ? ' open' : ''}`}>{v.objectId ? '›' : ''}</span>
          <span className="dv-var-name">{v.name}</span>
          <span className={`dv-var-value ${v.type}`}>{v.value}</span>
        </div>
        {children === 'loading' && <div className="dv-var dv-muted" style={{ paddingLeft: 22 + depth * 14 }}>…</div>}
        {Array.isArray(children) && children.map((c, i) => variable(c, depth + 1, `${key}/${i}`))}
      </div>
    )
  }

  const allBreakpoints = Object.entries(breakpoints).flatMap(([f, lines]) => lines.map((line) => ({ file: f, line })))
  const live = state === 'running' || state === 'paused'

  return (
    <div className="dv-debug">
      <div className="dv-graph-bar">
        <form
          className="dv-url"
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
        >
          <input className="dv-input dv-search" value={program} placeholder={t('devDebug.program')} onChange={(e) => setProgram(e.target.value)} spellCheck={false} />
        </form>
        {!live ? (
          <button className="dv-btn primary" disabled={state === 'starting' || !program} onClick={() => void start()} title="F5">
            ▶ {t('devDebug.start')}
          </button>
        ) : (
          <>
            {state === 'paused' ? (
              <button className="dv-btn primary" onClick={() => run('continue')} title="F5">
                ▶ {t('devDebug.continue')}
              </button>
            ) : (
              <button className="dv-btn" onClick={() => run('pause')}>
                ⏸ {t('devDebug.pause')}
              </button>
            )}
            <button className="dv-icon-btn" disabled={state !== 'paused'} title={`${t('devDebug.stepOver')} (F10)`} onClick={() => run('stepOver')}>
              ⤼
            </button>
            <button className="dv-icon-btn" disabled={state !== 'paused'} title={`${t('devDebug.stepInto')} (F11)`} onClick={() => run('stepInto')}>
              ⤓
            </button>
            <button className="dv-icon-btn" disabled={state !== 'paused'} title={`${t('devDebug.stepOut')} (⇧F11)`} onClick={() => run('stepOut')}>
              ⤒
            </button>
            <button className="dv-icon-btn" title={`${t('devDebug.restart')}`} onClick={() => void start()}>
              ↻
            </button>
            <button className="dv-icon-btn dv-stop" title={`${t('devDebug.stop')} (⇧F5)`} onClick={stop}>
              ■
            </button>
          </>
        )}
        <span className={`dv-debug-state ${state}`}>{t(`devDebug.state.${state}`)}</span>
      </div>
      <div className="dv-debug-body">
        <div className="dv-debug-main">
          <div className="dv-file-head dv-debug-file">
            <span className="dv-ellipsis">{shownFile ? relativeTo(shownFile, p.root) : t('devDebug.noFile')}</span>
            <span className="dv-muted">{t('devDebug.marginHint')}</span>
          </div>
          <div className="dv-debug-editor" ref={host} />
          <div className="dv-debug-output">
            <div className="dv-graph-list-head">{t('devDebug.output')}</div>
            <pre>
              {output.map((o, i) => (
                <span key={i} className={o.stream}>
                  {o.text}
                </span>
              ))}
              <div ref={outputEnd} />
            </pre>
          </div>
        </div>
        <aside className="dv-debug-side">
          <div className="dv-graph-list-head">{t('devDebug.stack')}</div>
          {frames.length === 0 && <div className="dv-side-empty">{t(live ? 'devDebug.runningHint' : 'devDebug.idleHint')}</div>}
          {frames.map((f) => (
            <div key={f.index} className={`dv-check-row dv-frame${f.index === frame ? ' current' : ''}${f.own ? '' : ' foreign'}`} title={`${f.file}:${f.line}`} onClick={() => setFrame(f.index)}>
              <span className="dv-ellipsis">{f.name}</span>
              <span className="dv-muted">
                {f.file.split(/[\\/]/).pop()}:{f.line}
              </span>
            </div>
          ))}
          <div className="dv-graph-list-head">{t('devDebug.variables')}</div>
          {scopes.map((s, i) => (
            <div key={i}>
              <div className="dv-scope">{s.name}</div>
              {s.variables.map((v, j) => variable(v, 0, `${i}/${j}`))}
            </div>
          ))}
          <div className="dv-graph-list-head">{t('devDebug.watch')}</div>
          {watches.map((w) => (
            <div key={w} className="dv-var" style={{ paddingLeft: 8 }}>
              <span className="dv-var-name">{w}</span>
              <span className={`dv-var-value ${watchValues[w]?.type ?? ''}`}>{live ? (watchValues[w]?.value ?? '…') : '–'}</span>
              <button className="dv-icon-btn dv-row-action" onClick={() => setWatches(watches.filter((x) => x !== w))}>
                ✕
              </button>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const w = watchInput.trim()
              if (!w || watches.includes(w)) return
              setWatches([...watches, w])
              setWatchInput('')
              if (session) void api.debug.evaluate(session, state === 'paused' ? frame : null, w).then((v) => setWatchValues((x) => ({ ...x, [w]: v })), () => undefined)
            }}
          >
            <input className="dv-input dv-watch-input" value={watchInput} placeholder={t('devDebug.addWatch')} onChange={(e) => setWatchInput(e.target.value)} spellCheck={false} />
          </form>
          <div className="dv-graph-list-head">{t('devDebug.breakpoints')}</div>
          {allBreakpoints.length === 0 && <div className="dv-side-empty">{t('devDebug.noBreakpoints')}</div>}
          {allBreakpoints.map((b) => (
            <div key={`${b.file}:${b.line}`} className="dv-check-row" title={b.file} onClick={() => setFile(b.file)}>
              <span className="dv-bp-dot" />
              <span className="dv-ellipsis">
                {relativeTo(b.file, p.root)}:{b.line}
              </span>
              <button className="dv-icon-btn dv-row-action" onClick={(e) => (e.stopPropagation(), toggle(b.file, b.line))}>
                ✕
              </button>
            </div>
          ))}
        </aside>
      </div>
    </div>
  )
}
