// Dev mode's debugger: runs a project's JS/TS file with `node --inspect-brk=127.0.0.1:0` and drives it over the
// Chrome DevTools Protocol on Node's inspector WebSocket. No debug adapter or library: breakpoints, stepping, the
// call stack, scopes and evaluation are a handful of CDP methods. Events go to the window that started the session.

import { spawn, type ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { WebContents } from 'electron'
import { breakpointUrlRegex, DEBUGGABLE, fileFromUrl, formatValue, inspectorUrl, isInspectorNoise, type Breakpoint, type DebugCommand, type DebugEvent, type DebugFrame, type DebugScope, type DebugVariable } from '@shared/devDebug'
import { t } from '@shared/i18n'
import { IPC } from '@shared/types'
import { loginPath } from './devChecks'
import * as files from './fileSystem'
import { sessionEnv } from './terminals'
import * as vfs from './vfs'

const CONNECT_MS = 15_000
const MAX_VARIABLES = 300

interface CallFrame {
  callFrameId: string
  functionName: string
  url: string
  location: { scriptId: string; lineNumber: number; columnNumber: number }
  scopeChain: { type: string; name?: string; object: { objectId?: string } }[]
}

interface Session {
  id: string
  root: string
  child: ChildProcess
  ws: WebSocket | null
  sender: WebContents
  pending: Map<number, { resolve(v: unknown): void; reject(e: Error): void }>
  nextId: number
  frames: CallFrame[]
  /** "file:line" → CDP breakpoint id */
  breakpoints: Map<string, string>
  started: boolean
  /** scriptId → URL: call frames of CommonJS and TypeScript files come with an empty url. */
  scripts: Map<string, string>
  /** The project's real path (Node reports real paths: /private/var for /var, a symlinked folder resolved). */
  realRoot: string
}

const sessions = new Map<string, Session>()
let counter = 0

/** Omit over the union, so each kind keeps its own fields. */
type EventBody = DebugEvent extends infer E ? (E extends DebugEvent ? Omit<E, 'id'> : never) : never

function emit(s: Session, event: EventBody): void {
  if (!s.sender.isDestroyed()) s.sender.send(IPC.debugEvent, { ...event, id: s.id })
}

function send<T>(s: Session, method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!s.ws || s.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error(t('devDebug.notRunning')))
  const id = s.nextId++
  s.ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) => s.pending.set(id, { resolve: resolve as (v: unknown) => void, reject }))
}

function session(id: unknown): Session {
  const s = typeof id === 'string' ? sessions.get(id) : undefined
  if (!s) throw new Error(t('devDebug.notRunning'))
  return s
}

function frameOf(s: Session, index: unknown): CallFrame {
  const f = typeof index === 'number' ? s.frames[index] : undefined
  if (!f) throw new Error(t('devDebug.notPaused'))
  return f
}

const own = (root: string, file: string): boolean => file.startsWith(root) && !file.includes(`${path.sep}node_modules${path.sep}`) && !file.includes('/node_modules/')

function toFrames(s: Session, frames: CallFrame[]): DebugFrame[] {
  return frames.map((f, index) => {
    const real = fileFromUrl(f.url || s.scripts.get(f.location.scriptId) || '')
    // Back under the project's path as the user opened it, so the editor and breakpoints match.
    const file = s.realRoot !== s.root && path.normalize(real).startsWith(s.realRoot + path.sep) ? s.root + path.normalize(real).slice(s.realRoot.length) : real
    return { index, name: f.functionName || '(anonymous)', file, line: f.location.lineNumber + 1, column: f.location.columnNumber + 1, own: own(s.root, path.normalize(file)) }
  })
}

async function setBreakpoint(s: Session, bp: Breakpoint): Promise<void> {
  const key = `${bp.file}:${bp.line}`
  if (s.breakpoints.has(key)) return
  const real = s.realRoot !== s.root && bp.file.startsWith(s.root + path.sep) ? s.realRoot + bp.file.slice(s.root.length) : bp.file
  const urlRegex = real === bp.file ? breakpointUrlRegex(bp.file) : `${breakpointUrlRegex(bp.file)}|${breakpointUrlRegex(real)}`
  const r = await send<{ breakpointId: string }>(s, 'Debugger.setBreakpointByUrl', { urlRegex, lineNumber: bp.line - 1 })
  s.breakpoints.set(key, r.breakpointId)
}

function validBreakpoints(root: string, list: unknown): Breakpoint[] {
  if (!Array.isArray(list)) return []
  return list
    .filter((b): b is Breakpoint => typeof b?.file === 'string' && Number.isInteger(b.line) && b.line > 0 && path.isAbsolute(b.file) && b.file.startsWith(root))
    .slice(0, 500)
}

/** Starts the program under the debugger; resolves with the session id once the inspector is attached. */
export async function start(sender: WebContents, rootInput: unknown, programInput: unknown, breakpointsInput: unknown): Promise<string> {
  const root = files.validatePath(rootInput)
  if (await vfs.isVirtual(root)) throw new Error(t('dev.graph.localOnly'))
  const program = files.validatePath(programInput)
  if (!program.startsWith(root + path.sep) || !DEBUGGABLE.test(program)) throw new Error(t('devDebug.badProgram'))
  if (!(await fs.stat(program).then((st) => st.isFile(), () => false))) throw new Error(t('devDebug.badProgram'))
  // One session per window: a new start replaces the old one.
  for (const s of sessions.values()) if (s.sender === sender) stop(s.id)

  const env = { ...sessionEnv(), PATH: await loginPath(), FORCE_COLOR: '0' }
  const child = spawn('node', ['--inspect-brk=127.0.0.1:0', program], { cwd: root, env, windowsHide: true })
  const s: Session = { id: `d${++counter}`, root, child, ws: null, sender, pending: new Map(), nextId: 1, frames: [], breakpoints: new Map(), started: false, scripts: new Map(), realRoot: await fs.realpath(root).catch(() => root) }
  sessions.set(s.id, s)
  // A window that goes takes its program with it.
  sender.once('destroyed', () => stop(s.id))

  child.stdout?.on('data', (d: Buffer) => emit(s, { kind: 'output', stream: 'stdout', text: d.toString() }))
  let banner = ''
  const url = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(t('devDebug.noInspector'))), CONNECT_MS)
    child.stderr?.on('data', (d: Buffer) => {
      const text = d.toString()
      if (!s.ws) {
        banner += text
        const found = inspectorUrl(banner)
        if (found) {
          clearTimeout(timer)
          resolve(found)
        }
      }
      const rest = text
        .split('\n')
        .filter((l) => !isInspectorNoise(l))
        .join('\n')
      if (rest.trim()) emit(s, { kind: 'output', stream: 'stderr', text: rest })
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      reject((err as NodeJS.ErrnoException).code === 'ENOENT' ? new Error(t('devChecks.noNode')) : err)
    })
  })
  child.on('exit', (code) => {
    sessions.delete(s.id)
    s.ws?.close()
    for (const p of s.pending.values()) p.reject(new Error(t('devDebug.notRunning')))
    emit(s, { kind: 'exited', code })
  })

  try {
    const ws = new WebSocket(await url)
    s.ws = ws
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve()
      ws.onerror = () => reject(new Error(t('devDebug.noInspector')))
    })
    ws.onmessage = (m) => onMessage(s, JSON.parse(String(m.data)))
    ws.onclose = () => {
      // Without the inspector Node exits by itself with the program's code; kill only one that hangs on.
      const timer = setTimeout(() => {
        if (s.child.exitCode === null && s.child.signalCode === null) s.child.kill()
      }, 3000)
      s.child.once('exit', () => clearTimeout(timer))
    }
    await send(s, 'Runtime.enable')
    await send(s, 'Debugger.enable')
    for (const bp of validBreakpoints(root, breakpointsInput)) await setBreakpoint(s, bp)
    await send(s, 'Runtime.runIfWaitingForDebugger')
    return s.id
  } catch (err) {
    stop(s.id)
    throw err
  }
}

function onMessage(s: Session, msg: { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown> }): void {
  if (msg.id !== undefined) {
    const p = s.pending.get(msg.id)
    s.pending.delete(msg.id)
    if (msg.error) p?.reject(new Error(msg.error.message))
    else p?.resolve(msg.result)
    return
  }
  if (msg.method === 'Debugger.scriptParsed') {
    const p = msg.params as { scriptId: string; url: string }
    if (p.url) s.scripts.set(p.scriptId, p.url)
  } else if (msg.method === 'Debugger.paused') {
    const params = msg.params as { reason: string; callFrames: CallFrame[] }
    // --inspect-brk stops before the first line; the user's breakpoints are what should stop it.
    if (!s.started) {
      s.started = true
      void send(s, 'Debugger.resume').catch(() => undefined)
      return
    }
    s.frames = params.callFrames
    emit(s, { kind: 'paused', reason: params.reason, frames: toFrames(s, params.callFrames) })
  } else if (msg.method === 'Debugger.resumed') {
    s.frames = []
    emit(s, { kind: 'resumed' })
  } else if (msg.method === 'Runtime.executionContextDestroyed') {
    // The program finished; Node waits for the debugger to go before it exits.
    s.ws?.close()
  }
}

const COMMANDS: Record<DebugCommand, string> = { continue: 'Debugger.resume', stepOver: 'Debugger.stepOver', stepInto: 'Debugger.stepInto', stepOut: 'Debugger.stepOut', pause: 'Debugger.pause' }

export async function command(id: unknown, cmd: unknown): Promise<void> {
  const method = typeof cmd === 'string' ? COMMANDS[cmd as DebugCommand] : undefined
  if (!method) throw new Error('Unknown command.')
  await send(session(id), method)
}

/** Replaces the breakpoints of one file. */
export async function setBreakpoints(id: unknown, fileInput: unknown, linesInput: unknown): Promise<void> {
  const s = session(id)
  const file = files.validatePath(fileInput)
  const lines = Array.isArray(linesInput) ? linesInput.filter((l): l is number => Number.isInteger(l) && l > 0) : []
  for (const [key, bpId] of [...s.breakpoints]) {
    const [f, line] = [key.slice(0, key.lastIndexOf(':')), Number(key.slice(key.lastIndexOf(':') + 1))]
    if (f === file && !lines.includes(line)) {
      s.breakpoints.delete(key)
      await send(s, 'Debugger.removeBreakpoint', { breakpointId: bpId })
    }
  }
  for (const bp of validBreakpoints(s.root, lines.map((line) => ({ file, line })))) await setBreakpoint(s, bp)
}

async function variables(s: Session, objectId: string): Promise<DebugVariable[]> {
  const r = await send<{ result: { name: string; value?: { type?: string; objectId?: string; subtype?: string } & Record<string, unknown>; enumerable?: boolean }[] }>(s, 'Runtime.getProperties', { objectId, ownProperties: true, generatePreview: false })
  return r.result
    .filter((p) => p.value && p.name !== '__proto__')
    .slice(0, MAX_VARIABLES)
    .map((p) => ({
      name: p.name,
      value: formatValue(p.value),
      objectId: p.value?.objectId && p.value.type === 'object' && p.value.subtype !== 'null' ? p.value.objectId : null,
      type: p.value?.subtype ?? p.value?.type ?? 'undefined'
    }))
}

/** Local, closure and module scopes of a paused frame; the global scope is left out (it is huge). */
export async function scopes(id: unknown, frameIndex: unknown): Promise<DebugScope[]> {
  const s = session(id)
  const frame = frameOf(s, frameIndex)
  const out: DebugScope[] = []
  for (const scope of frame.scopeChain) {
    if (scope.type === 'global' || !scope.object.objectId) continue
    out.push({ name: scope.type === 'local' ? 'Local' : scope.type === 'closure' ? `Closure${scope.name ? ` (${scope.name})` : ''}` : scope.type[0].toUpperCase() + scope.type.slice(1), variables: await variables(s, scope.object.objectId) })
  }
  return out
}

export async function properties(id: unknown, objectId: unknown): Promise<DebugVariable[]> {
  if (typeof objectId !== 'string') throw new Error('Bad object.')
  return variables(session(id), objectId)
}

/** Evaluates in the paused frame, or globally while the program runs. */
export async function evaluate(id: unknown, frameIndex: unknown, expression: unknown): Promise<DebugVariable> {
  const s = session(id)
  if (typeof expression !== 'string' || !expression.trim()) throw new Error('Nothing to evaluate.')
  const params = { expression: expression.slice(0, 10_000), generatePreview: false, silent: true }
  const r =
    typeof frameIndex === 'number'
      ? await send<{ result: Record<string, unknown> & { objectId?: string; type?: string; subtype?: string }; exceptionDetails?: { exception?: { description?: string }; text?: string } }>(s, 'Debugger.evaluateOnCallFrame', { ...params, callFrameId: frameOf(s, frameIndex).callFrameId })
      : await send<{ result: Record<string, unknown> & { objectId?: string; type?: string; subtype?: string }; exceptionDetails?: { exception?: { description?: string }; text?: string } }>(s, 'Runtime.evaluate', params)
  if (r.exceptionDetails) return { name: expression, value: r.exceptionDetails.exception?.description?.split('\n')[0] ?? r.exceptionDetails.text ?? 'Error', objectId: null, type: 'error' }
  return { name: expression, value: formatValue(r.result), objectId: r.result.type === 'object' && r.result.subtype !== 'null' ? (r.result.objectId ?? null) : null, type: r.result.subtype ?? r.result.type ?? 'undefined' }
}

export function stop(id: unknown): void {
  const s = typeof id === 'string' ? sessions.get(id) : undefined
  if (!s) return
  s.ws?.close()
  s.child.kill()
}
