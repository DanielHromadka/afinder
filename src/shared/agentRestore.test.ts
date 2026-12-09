import { describe, expect, it } from 'vitest'
import { MAX_OPEN_AGENTS, openAgentKey, sanitizeOpenAgents } from './agentRestore'

const ID = '89cffb51-2f09-4a87-a3b4-1f0393db4f6a'

describe('agentRestore', () => {
  it('keeps valid entries and drops anything that could not be resumed safely', () => {
    const list = sanitizeOpenAgents([
      { agent: 'claude', id: ID, cwd: '/w', title: '  Fix login  ', seen: 5 },
      { agent: 'claude', id: 'x; rm -rf ~', cwd: '/w', seen: 6 },
      { agent: 'vim', id: ID, cwd: '/w', seen: 7 },
      { agent: 'codex', id: ID, cwd: 'relative/dir', seen: 8 },
      { agent: 'opencode', id: 'ses_0123456789abcdefABCD', cwd: 'C:\\Work', title: '', seen: 'x' },
      null,
      'junk'
    ])
    expect(list).toEqual([
      { agent: 'claude', id: ID, cwd: '/w', title: 'Fix login', seen: 5 },
      { agent: 'opencode', id: 'ses_0123456789abcdefABCD', cwd: 'C:\\Work', title: null, seen: 0 }
    ])
    expect(sanitizeOpenAgents({})).toEqual([])
  })

  it('keeps the newest copy of a conversation, newest first, and caps the list', () => {
    const list = sanitizeOpenAgents([
      { agent: 'claude', id: ID, cwd: '/old', seen: 1 },
      { agent: 'codex', id: ID, cwd: '/c', seen: 2 },
      { agent: 'claude', id: ID, cwd: '/new', seen: 3 }
    ])
    expect(list.map((e) => `${openAgentKey(e)} ${e.cwd}`)).toEqual([`claude:${ID} /new`, `codex:${ID} /c`])
    const many = Array.from({ length: 60 }, (_, i) => ({ agent: 'claude', id: `${String(i).padStart(8, '0')}-2f09-4a87-a3b4-1f0393db4f6a`, cwd: '/w', seen: i }))
    expect(sanitizeOpenAgents(many)).toHaveLength(MAX_OPEN_AGENTS)
    expect(sanitizeOpenAgents(many)[0].seen).toBe(59)
  })
})
