import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { indexGraph, mostCalled, neighbourhood, searchNodes } from '@shared/codeGraph'
import { extractGraph, pathAliases } from './codeGraphExtract'

const files = [
  {
    path: 'src/util/math.ts',
    text: `export function add(a: number, b: number) { return a + b }
export const double = (x: number) => add(x, x)
function internal() { return 1 }
export default function main() { return internal() }`
  },
  { path: 'src/util/index.ts', text: `export * from './math'\nexport { default as mainFn } from './math'` },
  {
    path: 'src/store.ts',
    text: `import { add } from '@shared/util'
export class Store {
  total = 0
  persist() { this.total = add(this.total, 1); this.flush() }
  private flush() {}
  static create() { return new Store() }
}`
  },
  {
    path: 'src/App.tsx',
    text: `import * as m from './util/math'
import { Store } from './store'
import main from './util/math.js'
const store = Store.create()
export function Button() { return <span>{m.double(2)}</span> }
export function App() { store.persist(); main(); return <div><Button /></div> }`
  }
]
const aliases = pathAliases({ compilerOptions: { baseUrl: '.', paths: { '@shared/*': ['src/*'] } } })

describe('extractGraph', () => {
  const graph = extractGraph(ts, files, aliases)
  const has = (from: string, to: string): boolean => graph.edges.some((e) => e.from === from && e.to === to)

  it('finds functions, consts, classes, methods and components', () => {
    const ids = graph.nodes.map((n) => n.id)
    expect(ids).toEqual(expect.arrayContaining(['src/util/math.ts#add', 'src/util/math.ts#double', 'src/util/math.ts#main', 'src/store.ts#Store.persist', 'src/store.ts#Store.create']))
    expect(graph.nodes.find((n) => n.id === 'src/App.tsx#Button')?.kind).toBe('component')
    expect(graph.nodes.find((n) => n.id === 'src/util/math.ts#internal')?.exported).toBe(false)
    expect(graph.nodes.find((n) => n.id === 'src/util/math.ts#double')?.line).toBe(2)
  })

  it('resolves local calls, aliases through barrels, this, statics, namespaces, defaults and JSX', () => {
    expect(has('src/util/math.ts#double', 'src/util/math.ts#add')).toBe(true)
    expect(has('src/util/math.ts#main', 'src/util/math.ts#internal')).toBe(true)
    expect(has('src/store.ts#Store.persist', 'src/util/math.ts#add')).toBe(true)
    expect(has('src/store.ts#Store.persist', 'src/store.ts#Store.flush')).toBe(true)
    expect(has('src/store.ts#Store.create', 'src/store.ts#Store')).toBe(true)
    expect(has('src/App.tsx#Button', 'src/util/math.ts#double')).toBe(true)
    expect(has('src/App.tsx#App', 'src/util/math.ts#main')).toBe(true)
    expect(has('src/App.tsx#App', 'src/App.tsx#Button')).toBe(true)
    expect(has('src/App.tsx#', 'src/store.ts#Store.create')).toBe(true)
  })

  it('links a call on an unknown object by a unique method name, marked uncertain', () => {
    expect(graph.edges.find((e) => e.from === 'src/App.tsx#App' && e.to === 'src/store.ts#Store.persist')?.certain).toBe(false)
  })
})

describe('graph views', () => {
  const index = indexGraph(extractGraph(ts, files, aliases))

  it('lays out callers left and callees right of the focus', () => {
    const n = neighbourhood(index, 'src/util/math.ts#double')
    const col = (id: string): number | undefined => n.placed.find((p) => p.node.id === id)?.column
    expect(col('src/util/math.ts#double')).toBe(0)
    expect(col('src/util/math.ts#add')).toBe(1)
    expect(col('src/App.tsx#Button')).toBe(-1)
    expect(col('src/App.tsx#App')).toBe(-2)
    expect(n.edges.every((e) => col(e.to)! - col(e.from)! === 1)).toBe(true)
  })

  it('searches by name and file and ranks the most called', () => {
    expect(searchNodes([...index.nodes.values()], 'add')[0].id).toBe('src/util/math.ts#add')
    expect(searchNodes([...index.nodes.values()], 'store persist').map((n) => n.id)).toEqual(['src/store.ts#Store.persist'])
    expect(mostCalled(index)[0].node.id).toBe('src/util/math.ts#add')
  })
})
