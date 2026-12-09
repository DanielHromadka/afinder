import { describe, expect, it } from 'vitest'
import { CURSOR, MAX_COMPLETE_PREFIX, cleanCompletion, completePrompt, contextAround, sanitizeComplete } from './codeComplete'

describe('sanitizeComplete', () => {
  it('cuts the context and cleans the language id', () => {
    const r = sanitizeComplete({ file: 'a.ts', language: 'tm.ts<script>', prefix: 'x'.repeat(MAX_COMPLETE_PREFIX + 10), suffix: 'y' })
    expect(r.prefix).toHaveLength(MAX_COMPLETE_PREFIX)
    expect(r.language).toBe('tm.tsscript')
  })
  it('refuses an empty prefix', () => {
    expect(() => sanitizeComplete({ prefix: '  \n', suffix: 'x' })).toThrow()
    expect(() => sanitizeComplete(null)).toThrow()
  })
})

describe('contextAround', () => {
  it('splits at the cursor', () => {
    expect(contextAround('abc\ndef', 5)).toEqual({ prefix: 'abc\nd', suffix: 'ef' })
  })
  it('starts a long prefix at a whole line', () => {
    const text = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n')
    const { prefix } = contextAround(text, text.length)
    expect(prefix.length).toBeLessThanOrEqual(MAX_COMPLETE_PREFIX)
    expect(prefix).toMatch(/^line \d+\n/)
    expect(prefix.endsWith('line 999')).toBe(true)
  })
  it('keeps most of one very long line', () => {
    const text = 'x\n' + 'a'.repeat(MAX_COMPLETE_PREFIX * 2)
    expect(contextAround(text, text.length).prefix).toHaveLength(MAX_COMPLETE_PREFIX)
  })
})

describe('completePrompt', () => {
  it('marks the cursor in the code', () => {
    expect(completePrompt({ file: 'a.ts', language: 'typescript', prefix: 'const a = ', suffix: '\n' })).toContain(`const a = ${CURSOR}\n`)
  })
})

describe('cleanCompletion', () => {
  const at = { prefix: 'function f() {\n  return ', suffix: ')\n}' }
  it('drops a fence and the marker', () => {
    expect(cleanCompletion('```ts\nsum(a, b\n```', at)).toBe('sum(a, b')
    expect(cleanCompletion(`sum(a${CURSOR}, b`, at)).toBe('sum(a, b')
  })
  it('does not repeat the typed part of the line or the rest after the cursor', () => {
    expect(cleanCompletion('  return sum(a, b', at)).toBe('sum(a, b')
    expect(cleanCompletion('sum(a, b)', at)).toBe('sum(a, b')
  })
  it('keeps leading spaces and caps long answers', () => {
    expect(cleanCompletion(' + 1', { prefix: 'x', suffix: '' })).toBe(' + 1')
    expect(cleanCompletion(Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n'), { prefix: 'x', suffix: '' }).split('\n')).toHaveLength(12)
  })
  it('turns whitespace into nothing', () => {
    expect(cleanCompletion('  \n ', at)).toBe('')
  })
})
