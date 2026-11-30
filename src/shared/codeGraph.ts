// Dev mode's code graph: who calls whom in a JavaScript / TypeScript project. The worker
// (workers/codeGraphWorker.ts) extracts it statically; this module holds the types and the pure parts the view
// uses: a symbol's neighbourhood (callers to the left, callees to the right) and its layout in columns.

export type CodeNodeKind = 'function' | 'method' | 'class' | 'component' | 'module'

export interface CodeNode {
  /** "<file>#<name>", e.g. "src/app.ts#App.render"; a file's top-level code is "<file>#". */
  id: string
  name: string
  kind: CodeNodeKind
  /** Relative to the project, '/'-separated. */
  file: string
  /** 1-based line where the declaration starts. */
  line: number
  exported: boolean
}

export interface CodeEdge {
  from: string
  to: string
  /** Call sites from `from` to `to`. */
  count: number
  /** false: matched only by the method name (`x.save()` with one `save` method in the project). */
  certain: boolean
}

export interface CodeGraph {
  root: string
  nodes: CodeNode[]
  edges: CodeEdge[]
  files: number
  /** More files than the limit: the graph covers the first ones only. */
  truncated: boolean
  /** How long the analysis took (ms). */
  took: number
}

/** The extraction's limits: files beyond them are skipped (generated or vendored code, minified bundles). */
export const CODE_GRAPH_LIMITS = { files: 4000, fileBytes: 1_000_000 }

export const moduleId = (file: string): string => `${file}#`

export interface GraphIndex {
  nodes: Map<string, CodeNode>
  out: Map<string, CodeEdge[]>
  in: Map<string, CodeEdge[]>
}

export function indexGraph(graph: Pick<CodeGraph, 'nodes' | 'edges'>): GraphIndex {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
  const out = new Map<string, CodeEdge[]>()
  const into = new Map<string, CodeEdge[]>()
  for (const e of graph.edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e])
    into.set(e.to, [...(into.get(e.to) ?? []), e])
  }
  return { nodes, out, in: into }
}

export interface Placed {
  node: CodeNode
  /** Column: negative = callers (−1 calls the focus directly), 0 = the focus, positive = callees. */
  column: number
  row: number
}

export interface Neighbourhood {
  placed: Placed[]
  /** Edges between placed nodes, pointing from caller to callee. */
  edges: CodeEdge[]
  /** Nodes left out because a column was full. */
  hidden: number
}

/**
 * The focus with its callers (up to `depth` levels to the left) and callees (to the right). Each node shows
 * once, in the column nearest the focus; columns keep the busiest nodes first and at most `perColumn`.
 */
export function neighbourhood(index: GraphIndex, focus: string, depth = 2, perColumn = 14): Neighbourhood {
  const center = index.nodes.get(focus)
  if (!center) return { placed: [], edges: [], hidden: 0 }
  const column = new Map<string, number>([[focus, 0]])
  let hidden = 0
  const walk = (dir: 1 | -1): void => {
    let frontier = [focus]
    for (let level = 1; level <= depth && frontier.length; level++) {
      const next = new Map<string, number>()
      for (const id of frontier) {
        for (const e of (dir === 1 ? index.out : index.in).get(id) ?? []) {
          const other = dir === 1 ? e.to : e.from
          if (column.has(other) || !index.nodes.has(other)) continue
          next.set(other, (next.get(other) ?? 0) + e.count)
        }
      }
      const ranked = [...next].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      hidden += Math.max(0, ranked.length - perColumn)
      frontier = ranked.slice(0, perColumn).map(([id]) => id)
      for (const id of frontier) column.set(id, dir * level)
    }
  }
  walk(-1)
  walk(1)

  const rows = new Map<number, number>()
  const placed: Placed[] = []
  for (const [id, col] of column) {
    const row = rows.get(col) ?? 0
    rows.set(col, row + 1)
    placed.push({ node: index.nodes.get(id)!, column: col, row })
  }
  // Only edges from one column to the next: the picture reads left to right, callers into the focus into callees.
  const edges: CodeEdge[] = []
  for (const [id, col] of column) for (const e of index.out.get(id) ?? []) if (column.get(e.to) === col + 1) edges.push(e)
  return { placed, edges, hidden }
}

/** Nodes whose name or file matches every word of the query, best matches first. */
export function searchNodes(nodes: readonly CodeNode[], query: string, limit = 50): CodeNode[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const scored: [CodeNode, number][] = []
  for (const n of nodes) {
    const name = n.name.toLowerCase()
    const hay = `${name} ${n.file.toLowerCase()}`
    if (!words.every((w) => hay.includes(w))) continue
    const score = name === words[0] ? 0 : name.startsWith(words[0]) ? 1 : name.includes(words[0]) ? 2 : 3
    scored.push([n, score])
  }
  return scored.sort((a, b) => a[1] - b[1] || a[0].name.length - b[0].name.length || a[0].name.localeCompare(b[0].name)).slice(0, limit).map(([n]) => n)
}

/** The most called symbols: where to start reading an unknown project. */
export function mostCalled(index: GraphIndex, limit = 12): { node: CodeNode; callers: number }[] {
  const list: { node: CodeNode; callers: number }[] = []
  for (const [id, edges] of index.in) {
    const node = index.nodes.get(id)
    if (node && node.kind !== 'module') list.push({ node, callers: new Set(edges.map((e) => e.from)).size })
  }
  return list.sort((a, b) => b.callers - a.callers || a.node.name.localeCompare(b.node.name)).slice(0, limit)
}
