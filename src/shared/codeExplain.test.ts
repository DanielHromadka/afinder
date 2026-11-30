import { describe, expect, it } from 'vitest'
import { excerpt, explainPrompt, MAX_EXPLAIN_CODE, sanitizeExplain } from './codeExplain'

describe('excerpt', () => {
  const text = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join('\n')

  it('takes the lines around the clicked one', () => {
    const e = excerpt(text, 250)
    expect(e.firstLine).toBe(170)
    expect(e.code.split('\n')).toHaveLength(161)
    expect(e.code.split('\n')[80]).toBe('line 250')
  })

  it('stays inside the file and under the size cap', () => {
    expect(excerpt(text, 3).firstLine).toBe(1)
    const long = Array.from({ length: 50 }, () => 'x'.repeat(2000)).join('\n')
    const e = excerpt(long, 25)
    expect(e.code.length).toBeLessThanOrEqual(MAX_EXPLAIN_CODE)
    expect(e.firstLine).toBeLessThanOrEqual(25)
    expect(e.firstLine + e.code.split('\n').length - 1).toBeGreaterThanOrEqual(25)
  })
})

describe('explain request', () => {
  it('checks the request and numbers the excerpt, marking the line', () => {
    const r = sanitizeExplain({ file: 'src/a.ts', language: 'typescript', symbol: 'withVat', line: 11, code: 'a\nexport function withVat() {}\nb', firstLine: 10, answerLanguage: 'cs' })
    const prompt = explainPrompt(r)
    expect(prompt).toContain('`withVat` on line 11 of src/a.ts (typescript)')
    expect(prompt).toContain('Answer in Czech')
    expect(prompt).toContain('   11 > export function withVat() {}')
    expect(prompt).toContain('   10   a')
  })

  it('refuses an empty request and cleans the rest', () => {
    expect(() => sanitizeExplain({ symbol: '', code: 'x' })).toThrow()
    expect(() => sanitizeExplain({ symbol: 'a', code: '  ' })).toThrow()
    const r = sanitizeExplain({ symbol: 'a', code: 'x', line: -3, language: 'ty<pe>', answerLanguage: 'xx-evil' })
    expect([r.line, r.language, r.answerLanguage]).toEqual([1, 'type', 'en'])
  })
})
