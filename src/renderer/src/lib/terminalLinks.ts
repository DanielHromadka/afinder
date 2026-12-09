import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { findLinks } from '@shared/terminalLinks'
import type { FileEntry } from '@shared/types'

// Links in terminal output: the xterm link provider (web addresses, and paths that exist relative to the
// session's folder, checked by main) and the handler of a clicked link. Dev mode registers a handler with a
// menu (preview, Quick Look, browser, app); without one a ⌘/Ctrl-click opens the file or address.

const api = window.api

export type TerminalLink = { kind: 'file'; entry: FileEntry; line: number | null; column: number | null } | { kind: 'url'; url: string }
export type TerminalLinkHandler = (link: TerminalLink, event: MouseEvent, session: string) => void

let handler: TerminalLinkHandler | null = null

/** Sets the handler of clicked links; returns its removal. */
export function setTerminalLinkHandler(h: TerminalLinkHandler): () => void {
  handler = h
  return () => {
    if (handler === h) handler = null
  }
}

function activate(link: TerminalLink, event: MouseEvent, session: string): void {
  if (handler) return handler(link, event, session)
  if (!event.metaKey && !event.ctrlKey) return
  if (link.kind === 'url') void api.terminalLinks.openUrl(link.url).catch(() => undefined)
  else void api.open(link.entry.path).catch(() => undefined)
}

/** Recent answers of main, by folder and text; short-lived, since agents create files as they go. */
const cache = new Map<string, { at: number; entry: Promise<FileEntry | null> }>()
const CACHE_MS = 10_000

function resolve(cwd: string, texts: string[]): Promise<(FileEntry | null)[]> {
  const now = Date.now()
  const missing = texts.filter((x) => {
    const hit = cache.get(`${cwd}\n${x}`)
    return !hit || now - hit.at > CACHE_MS
  })
  if (missing.length) {
    const answer = api.terminalLinks.resolve(cwd, missing).catch(() => missing.map(() => null))
    missing.forEach((x, i) => cache.set(`${cwd}\n${x}`, { at: now, entry: answer.then((list) => list[i] ?? null) }))
    if (cache.size > 2000) for (const key of [...cache.keys()].slice(0, 1000)) cache.delete(key)
  }
  return Promise.all(texts.map((x) => cache.get(`${cwd}\n${x}`)!.entry))
}

/** A file:// address or http(s) one from an OSC 8 hyperlink. */
export function activateUri(uri: string, event: MouseEvent, session: string, cwd: string): void {
  if (/^https?:\/\//i.test(uri)) return activate({ kind: 'url', url: uri }, event, session)
  if (!/^file:\/\//i.test(uri)) return
  void resolve(cwd, [uri]).then(([entry]) => entry && activate({ kind: 'file', entry, line: null, column: null }, event, session))
}

/** Underlines links in the logical line (wrapped rows joined) under the pointer. */
export function linkProvider(term: Terminal, session: string, cwd: () => string): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const buffer = term.buffer.active
      let first = y - 1
      while (first > 0 && buffer.getLine(first)?.isWrapped) first--
      let last = y - 1
      while (buffer.getLine(last + 1)?.isWrapped) last++
      if (last - first > 30) return callback(undefined)
      let text = ''
      for (let row = first; row <= last; row++) text += buffer.getLine(row)?.translateToString(row === last) ?? ''
      const found = findLinks(text)
      if (!found.length) return callback(undefined)
      const cols = term.cols
      const at = (i: number): { x: number; y: number } => ({ x: (i % cols) + 1, y: first + Math.floor(i / cols) + 1 })
      const make = (c: (typeof found)[number], link: TerminalLink): ILink => ({
        range: { start: at(c.start), end: at(c.end - 1) },
        text: text.slice(c.start, c.end),
        decorations: { underline: true, pointerCursor: true },
        activate: (event) => activate(link, event, session)
      })
      // file:// addresses are files like any path.
      const paths = found.filter((c) => c.kind === 'path' || /^file:/i.test(c.target))
      const urls = found.filter((c) => c.kind === 'url' && !/^file:/i.test(c.target))
      void resolve(cwd(), paths.map((c) => c.target)).then((entries) => {
        const links: ILink[] = []
        for (const c of urls) links.push(make(c, { kind: 'url', url: c.target }))
        paths.forEach((c, i) => {
          const entry = entries[i]
          if (entry) links.push(make(c, { kind: 'file', entry, line: c.line, column: c.column }))
        })
        callback(links.length ? links : undefined)
      })
    }
  }
}
