import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, BrowserWindow: { getAllWindows: () => [] } }))

const { OpenAgents } = await import('./openAgents')

const A = '89cffb51-2f09-4a87-a3b4-1f0393db4f6a'
const B = '11111111-2f09-4a87-a3b4-1f0393db4f6a'
const dirs: string[] = []
const store = (): (() => string) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'open-agents-'))
  dirs.push(dir)
  const file = path.join(dir, 'open-agents.json')
  return () => file
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('OpenAgents', () => {
  it('offers what was running when the app quit, once, and not what the user ended', () => {
    const file = store()
    const run = new OpenAgents(file)
    run.seen('c1', 'claude', A, '/p', 'Fix login')
    run.seen('c2', 'claude', B, '/q', null)
    run.ended('c2') // closed by the user
    expect(run.restorable()).toEqual([]) // c1 still runs
    run.freeze()
    run.ended('c1') // its shell dies with the app

    const next = new OpenAgents(file)
    expect(next.offer().map((e) => [e.id, e.cwd, e.title])).toEqual([[A, '/p', 'Fix login']])
    expect(next.offer()).toEqual([])
    expect(next.restorable()).toHaveLength(1)
  })

  it('keeps conversations of a closed window, hides resumed ones and forgets dismissed ones', () => {
    const file = store()
    const run = new OpenAgents(file)
    run.seen('c1', 'claude', A, '/p', null)
    run.seen('c2', 'codex', B, '/q', null)
    run.detach('c1') // its window closed
    expect(run.restorable().map((e) => e.id)).toEqual([A])
    run.seen('c3', 'claude', A, '/p', null) // resumed
    expect(run.restorable()).toEqual([])
    run.detach('c3')
    run.detach('c2')
    run.dismiss([`codex:${B}`])
    expect(new OpenAgents(file).restorable().map((e) => e.id)).toEqual([A])
    run.dismiss(null)
    expect(new OpenAgents(file).restorable()).toEqual([])
  })

  it('follows a session to its new conversation', () => {
    const file = store()
    const run = new OpenAgents(file)
    run.seen('c1', 'claude', A, '/p', null)
    run.seen('c1', 'claude', B, '/p', null) // /clear started a new one
    run.detach('c1')
    expect(new OpenAgents(file).restorable().map((e) => e.id)).toEqual([B])
  })
})
