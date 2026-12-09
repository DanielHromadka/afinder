import { describe, expect, it } from 'vitest'
import { findLinks } from './terminalLinks'

const targets = (text: string): string[] => findLinks(text).map((l) => `${l.kind}:${l.target}${l.line ? `@${l.line}` : ''}${l.column ? `:${l.column}` : ''}`)

describe('findLinks', () => {
  it('finds paths the way agents print them', () => {
    expect(targets('⏺ Update(src/main/services/devAzure.ts)')).toEqual(['path:src/main/services/devAzure.ts'])
    expect(targets('See src/app.ts:42 and ./lib/x.js:3:7, then ~/notes/todo.md.')).toEqual(['path:src/app.ts@42', 'path:./lib/x.js@3:7', 'path:~/notes/todo.md'])
    expect(targets('[README.md](docs/README.md#L12)')).toEqual(['path:README.md', 'path:docs/README.md@12'])
    expect(targets('Wrote /Users/me/shop/out/report.html')).toEqual(['path:/Users/me/shop/out/report.html'])
    expect(targets('C:\\work\\shop\\app.ts:9')).toEqual(['path:C:\\work\\shop\\app.ts@9'])
  })

  it('finds web and file addresses', () => {
    expect(targets('Running at http://localhost:5173/ (press q)')).toEqual(['url:http://localhost:5173/'])
    expect(targets('open file:///tmp/a.pdf.')).toEqual(['url:file:///tmp/a.pdf'])
  })

  it('ignores words, numbers and other schemes', () => {
    expect(targets('version 1.2.3 e.g. done, 50% / 2 ssh://host/x')).toEqual([])
  })

  it('reports where each link is', () => {
    const [l] = findLinks('  edit src/a.ts:3, ok')
    expect([l.start, l.end]).toEqual([7, 17])
  })
})
