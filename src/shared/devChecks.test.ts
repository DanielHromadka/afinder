import { describe, expect, it } from 'vitest'
import { debugPrompt, stripJsonComments, parseEslintJson, parseTestJson, parseTscOutput, relativeFile, sortProblems } from './devChecks'

describe('parseTestJson', () => {
  const report = parseTestJson(
    {
      testResults: [
        {
          name: '/p/src/a.test.ts',
          status: 'passed',
          assertionResults: [{ ancestorTitles: ['', 'math'], title: 'adds', status: 'passed', duration: 3.4, failureMessages: [], location: { line: 4, column: 3 } }]
        },
        {
          name: '/p/src/b.test.ts',
          status: 'failed',
          assertionResults: [
            { ancestorTitles: ['cart'], title: 'totals', status: 'failed', failureMessages: ['\u001b[31mexpected 5 to be 4\u001b[39m\n    at b.test.ts:9:5\n    at file:///p/node_modules/vitest/dist/run.js:1:2\n    at node:internal/process:3:4'], location: { line: 9 } },
            { ancestorTitles: ['cart'], title: 'later', status: 'pending', failureMessages: [] }
          ]
        },
        { name: '/p/src/broken.test.ts', status: 'failed', message: 'SyntaxError: Unexpected token', assertionResults: [] }
      ]
    },
    '/p',
    1234
  )

  it('counts and orders failed files first', () => {
    expect([report.passed, report.failed, report.skipped]).toEqual([1, 2, 1])
    expect(report.files.map((f) => f.file)).toEqual(['src/b.test.ts', 'src/broken.test.ts', 'src/a.test.ts'])
    expect(report.took).toBe(1234)
  })

  it('names tests by their describe path, with line, duration and the message without colours', () => {
    const b = report.files[0]
    expect(b.tests[0]).toEqual({ name: 'cart › totals', status: 'failed', duration: null, line: 9, message: 'expected 5 to be 4\n    at b.test.ts:9:5' })
    expect(b.tests[1].status).toBe('skipped')
    expect(report.files[2].tests[0]).toMatchObject({ name: 'math › adds', duration: 3, line: 4 })
    expect(report.files[1].message).toBe('SyntaxError: Unexpected token')
  })
})

describe('problems', () => {
  it('parses tsc output with continued lines', () => {
    const out = "src/a.ts(12,5): error TS2345: Argument of type 'string' is not assignable.\n  Type 'string' is not 'number'.\n/p/src/b.tsx(1,1): error TS1005: ',' expected.\nFound 2 errors."
    const list = parseTscOutput(out, '/p')
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ file: 'src/a.ts', line: 12, column: 5, code: 'TS2345', severity: 'error', source: 'tsc' })
    expect(list[0].message).toContain("\nType 'string' is not 'number'.")
    expect(list[1].file).toBe('src/b.tsx')
  })

  it('parses eslint json and sorts errors first', () => {
    const list = parseEslintJson(
      [
        { filePath: '/p/src/z.ts', messages: [{ line: 3, column: 1, severity: 1, message: 'Missing dep', ruleId: 'react-hooks/exhaustive-deps' }] },
        { filePath: 'C:\\p\\src\\a.ts', messages: [{ line: 9, column: 2, severity: 2, message: 'Hooks order', ruleId: 'react-hooks/rules-of-hooks' }] }
      ],
      'C:\\p'
    )
    expect(list.map((p) => p.file)).toEqual(['/p/src/z.ts', 'src/a.ts'])
    expect(sortProblems(list)[0]).toMatchObject({ severity: 'error', code: 'react-hooks/rules-of-hooks' })
  })

  it('makes paths relative case-insensitively, leaves outside paths alone', () => {
    expect(relativeFile('/P/src/x.ts', '/p/')).toBe('src/x.ts')
    expect(relativeFile('./src/x.ts', '/p')).toBe('src/x.ts')
  })
})

describe('debugPrompt', () => {
  const text = (k: string, p?: Record<string, string>): string => `[${k}${p ? ' ' + Object.values(p).join('|') : ''}]`

  it('hands a failing test over with its message and the command reproducing it', () => {
    const prompt = debugPrompt(
      { kind: 'test', file: 'src/b.test.ts', runner: 'vitest', fileMessage: null, test: { name: 'cart › says "hi"', status: 'failed', duration: 1, line: 9, message: 'boom' } },
      text
    )
    expect(prompt).toContain('[devChecks.debug.test cart › says "hi"|src/b.test.ts:9]')
    expect(prompt).toContain('```\nboom\n```')
    expect(prompt).toContain('`npx vitest run src/b.test.ts -t "says \\"hi\\""`')
    expect(prompt).toContain('[devChecks.debug.stepsText]')
  })

  it('hands a type error over with its place and code', () => {
    const prompt = debugPrompt({ kind: 'problem', problem: { file: 'src/a.ts', line: 2, column: 3, severity: 'error', message: 'bad', code: 'TS1', source: 'tsc' } }, text)
    expect(prompt).toContain('src/a.ts:2:3 TS1 (tsc)')
    expect(prompt).toContain('[devChecks.debug.reproduceTsc]')
  })
})

describe('stripJsonComments', () => {
  it('drops comments and trailing commas but keeps slashes in strings', () => {
    const text = '{\n  // comment\n  "url": "https://x//y", /* block */ "a": [1, 2,],\n}'
    expect(JSON.parse(stripJsonComments(text))).toEqual({ url: 'https://x//y', a: [1, 2] })
  })
})
