// Dev mode's debugger: a Node.js program run with `--inspect-brk` and driven over the Chrome DevTools Protocol
// (services/devDebugger.ts). This module is the pure part shared with the renderer: the types, which files can be
// debugged, the inspector's address in Node's output, and how a CDP value reads as one line.

export interface DebugFrame {
  /** Index in the stack (0 = where it stopped). */
  index: number
  name: string
  /** Absolute path, or the script's URL when it is not a file (node: internals). */
  file: string
  /** 1-based */
  line: number
  column: number
  /** Inside the project (not node_modules, not node internals): the frames worth showing first. */
  own: boolean
}

export interface DebugVariable {
  name: string
  value: string
  /** Has children to expand (objects, arrays, maps …). */
  objectId: string | null
  /** function, string, number, object … for colouring */
  type: string
}

export interface DebugScope {
  name: string
  variables: DebugVariable[]
}

export type DebugEvent =
  | { id: string; kind: 'paused'; reason: string; frames: DebugFrame[] }
  | { id: string; kind: 'resumed' }
  | { id: string; kind: 'output'; stream: 'stdout' | 'stderr'; text: string }
  | { id: string; kind: 'exited'; code: number | null }

export type DebugCommand = 'continue' | 'stepOver' | 'stepInto' | 'stepOut' | 'pause'

export interface Breakpoint {
  /** Absolute path. */
  file: string
  /** 1-based */
  line: number
}

/** What Node runs directly: JavaScript, and TypeScript with its built-in type stripping (Node 22.18+). */
export const DEBUGGABLE = /\.(m|c)?(j|t)s$/i

/** "Debugger listening on ws://127.0.0.1:9229/<uuid>" in Node's stderr. */
export function inspectorUrl(output: string): string | null {
  return /Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[\w-]+)/.exec(output)?.[1] ?? null
}

/** Node's own inspector chatter, left out of the program's output. */
export function isInspectorNoise(line: string): boolean {
  return /^(Debugger listening on |For help, see: https:\/\/nodejs\.org|Debugger attached\.|Waiting for the debugger to disconnect)/.test(line.trim())
}

interface RemoteObject {
  type?: string
  subtype?: string
  className?: string
  value?: unknown
  unserializableValue?: string
  description?: string
  objectId?: string
}

const MAX_VALUE = 200

/** A CDP RemoteObject as one short line, the way a debugger's Variables pane shows it. */
export function formatValue(o: RemoteObject | undefined): string {
  if (!o) return 'undefined'
  let text: string
  if (o.unserializableValue) text = o.unserializableValue
  else if (o.type === 'string') text = JSON.stringify(o.value)
  else if (o.type === 'undefined') text = 'undefined'
  else if (o.subtype === 'null') text = 'null'
  else if (o.type === 'number' || o.type === 'boolean') text = String(o.value)
  else if (o.type === 'bigint') text = `${o.description ?? o.unserializableValue}`
  else if (o.type === 'function') text = `ƒ ${(o.description ?? '').split('\n')[0].replace(/^(async\s+)?function\s*/, '$1').replace(/\{.*$/, '').trim()}`
  else text = o.description ?? o.className ?? o.type ?? '?'
  return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE - 1)}…` : text
}

/** A file URL from the inspector as a path ("file:///a/b%20c.js" → "/a/b c.js", "file:///C:/x.js" → "C:/x.js"). */
export function fileFromUrl(url: string): string {
  if (!url.startsWith('file://')) return url
  const path = decodeURIComponent(url.slice('file://'.length))
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path
}

/** A regex for setBreakpointByUrl that matches the file whether Node reports it as a file URL or a plain path. */
export function breakpointUrlRegex(file: string): string {
  const posix = file.replace(/\\/g, '/')
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const encoded = escape(posix.split('/').map(encodeURIComponent).join('/'))
  return `^(file://(/)?(${encoded}|${escape(posix)})|${escape(file)})$`
}
