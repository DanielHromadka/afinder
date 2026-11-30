import { useEffect, useRef, useState } from 'react'
import { devUrl } from '@shared/devBrowser'
import { t } from '@shared/i18n'
import { quotePaths } from '@renderer/lib/consoleStream'
import type { MenuItem, MenuState } from '../ContextMenu'
import { PROFILE_BADGE, type ConsoleSession } from '../ConsolePanel'

// Dev mode's browser: the project's dev server in a frame (localhost only, sandboxed, no top navigation), so the
// UI the agents build can be checked next to them. "Screenshot for agent" saves the frame's area as a PNG in
// .afinder/screens (main takes it: the page cannot read a cross-origin frame) and types its path into an agent,
// or starts one with it: agents like Claude Code read images from a path.

const api = window.api
const PORTS_POLL_MS = 5000

export interface BrowserState {
  url: string | null
  /** Bumped to reload the frame. */
  reload: number
}

export const emptyBrowser = (): BrowserState => ({ url: null, reload: 0 })

interface Props {
  root: string
  state: BrowserState
  onState(update: (s: BrowserState) => BrowserState): void
  /** The project's running agents, to hand the screenshot to. */
  agents: ConsoleSession[]
  onSendToAgent(id: string, text: string): void
  onStartAgent(prompt: string, title: string): void
  showMenu(menu: MenuState): void
  showError(err: unknown): void
}

export function DevBrowser(p: Props): React.JSX.Element {
  const [input, setInput] = useState(p.state.url ?? '')
  const [ports, setPorts] = useState<number[]>([])
  const [shot, setShot] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)

  // Dev servers come and go with the agents' shells.
  useEffect(() => {
    let alive = true
    const probe = (): void => void api.devBrowser.ports().then((list) => alive && setPorts(list), () => undefined)
    probe()
    const timer = setInterval(probe, PORTS_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  // The first dev server found opens by itself, once, and never over what the user typed.
  const autoOpened = useRef(false)
  useEffect(() => {
    if (autoOpened.current || p.state.url || !ports.length || input.trim()) return
    autoOpened.current = true
    go(String(ports[0]))
  })

  const go = (text: string): void => {
    const url = devUrl(text)
    if (!url) return p.showError(new Error(t('devBrowser.onlyLocal')))
    // aFinder's own page (the dev build runs on localhost too): a same-origin frame could reach window.api.
    if (new URL(url).origin === window.location.origin) return p.showError(new Error(t('devBrowser.ownOrigin')))
    setInput(url)
    p.onState((s) => ({ url, reload: s.url === url ? s.reload + 1 : s.reload }))
  }

  const capture = async (): Promise<string | null> => {
    const r = frame.current?.getBoundingClientRect()
    if (!r) return null
    try {
      const path = await api.devBrowser.capture(p.root, { x: r.left, y: r.top, width: r.width, height: r.height })
      setShot(path)
      return path
    } catch (err) {
      p.showError(err)
      return null
    }
  }

  const sendMenu = async (e: React.MouseEvent): Promise<void> => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const path = await capture()
    if (!path) return
    const note = t('devBrowser.lookAt', { url: p.state.url ?? '' })
    const items: MenuItem[] = [
      ...p.agents.map((s) => ({ label: `${PROFILE_BADGE[s.profile]}  ${s.agent?.thread || s.title}`, onClick: () => p.onSendToAgent(s.id, `${note} ${quotePaths([path])} `) })),
      ...(p.agents.length ? ['separator' as const] : []),
      { label: t('devBrowser.newAgent'), onClick: () => p.onStartAgent(`${t('devBrowser.prompt', { url: p.state.url ?? '' })}\n\n${path}`, `🖼 ${t('devBrowser.title')}`) }
    ]
    p.showMenu({ x: r.left, y: r.bottom + 2, items })
  }

  const url = p.state.url
  return (
    <div className="dv-browser">
      <div className="dv-graph-bar">
        <button className="dv-icon-btn" title={t('devBrowser.reload')} disabled={!url} onClick={() => p.onState((s) => ({ ...s, reload: s.reload + 1 }))}>
          ↻
        </button>
        <form
          className="dv-url"
          onSubmit={(e) => {
            e.preventDefault()
            go(input)
          }}
        >
          <input
            className="dv-input dv-search"
            value={input}
            placeholder={t('devBrowser.placeholder')}
            onChange={(e) => {
              autoOpened.current = true
              setInput(e.target.value)
            }}
            spellCheck={false}
          />
        </form>
        {ports.map((port) => (
          <button key={port} className={`dv-chip${url && new URL(url).port === String(port) ? ' on' : ''}`} title={`http://localhost:${port}`} onClick={() => go(String(port))}>
            :{port}
          </button>
        ))}
        <span className="dv-spacer" />
        <button className="dv-btn" disabled={!url} onClick={() => url && void api.devBrowser.openExternal(url).catch(p.showError)}>
          {t('devBrowser.external')}
        </button>
        <button className="dv-btn primary" disabled={!url} onClick={(e) => void sendMenu(e)}>
          📸 {t('devBrowser.toAgent')}
        </button>
      </div>
      {shot && (
        <div className="dv-browser-note">
          {t('devBrowser.saved')} <code>{shot}</code>
        </div>
      )}
      <div className="dv-browser-frame" ref={frame}>
        {url ? (
          <iframe key={`${url}#${p.state.reload}`} src={url} title={url} sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals" />
        ) : (
          <div className="dv-empty">
            <h2>{t('devBrowser.title')}</h2>
            <p>{t(ports.length ? 'devBrowser.pick' : 'devBrowser.intro')}</p>
          </div>
        )}
      </div>
    </div>
  )
}
