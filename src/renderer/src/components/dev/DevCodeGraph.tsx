import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { indexGraph, mostCalled, neighbourhood, searchNodes, type CodeGraph, type CodeNode, type Placed } from '@shared/codeGraph'

// Dev mode's code graph view: pick a symbol (search or the most called ones) and see who calls it on the
// left and what it calls on the right, two levels each way. Click a box to move the focus there, double-click
// to open its source at the line in the explorer. The graph is analysed by a worker on request (Analyse).

const NODE_H = 44
const COL_GAP = 34
const ROW_GAP = 12
const PAD = 24
const DEPTH = 2

interface Props {
  root: string
  graph: CodeGraph | null
  loading: boolean
  error: string | null
  onAnalyse(): void
  /** Opens the file (relative to the project) at the line. */
  onOpen(file: string, line: number): void
}

const KIND_LABEL = { function: 'fn', method: 'm', class: 'C', component: '</>', module: '{ }' } as const

export function DevCodeGraph(p: Props): React.JSX.Element {
  const index = useMemo(() => (p.graph ? indexGraph(p.graph) : null), [p.graph])
  const top = useMemo(() => (index ? mostCalled(index, 30) : []), [index])
  const [focus, setFocus] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [hover, setHover] = useState<string | null>(null)
  // The five columns share the canvas width, so the focus stays in view; narrow canvases scroll.
  const canvas = useRef<HTMLDivElement>(null)
  const [canvasWidth, setCanvasWidth] = useState(1000)
  /** The canvas exists only once there is a graph. */
  const hasGraph = p.graph !== null
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const observer = new ResizeObserver(() => setCanvasWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasGraph])
  const NODE_W = Math.round(Math.min(240, Math.max(112, (canvasWidth - PAD * 2 - COL_GAP * DEPTH * 2) / (DEPTH * 2 + 1))))
  /** Characters that fit a box (the kind badge takes the first few). */
  const chars = Math.floor((NODE_W - 16) / 6.6)
  const results = useMemo(() => (p.graph && query.trim() ? searchNodes(p.graph.nodes, query, 60) : []), [p.graph, query])
  const current = focus && index?.nodes.has(focus) ? focus : (top[0]?.node.id ?? null)
  const view = useMemo(() => (index && current ? neighbourhood(index, current, DEPTH) : null), [index, current])
  const width = PAD * 2 + (DEPTH * 2 + 1) * NODE_W + DEPTH * 2 * COL_GAP
  // A graph wider than the canvas scrolls so that the focus column sits in the middle.
  useEffect(() => {
    const el = canvas.current
    if (el && width > el.clientWidth) el.scrollLeft = (width - el.clientWidth) / 2
  }, [current, width])

  const pos = (pl: Placed, heights: Map<number, number>, maxRows: number): { x: number; y: number } => {
    const rows = heights.get(pl.column) ?? 1
    const offset = ((maxRows - rows) * (NODE_H + ROW_GAP)) / 2
    return { x: PAD + (pl.column + DEPTH) * (NODE_W + COL_GAP), y: PAD + 22 + offset + pl.row * (NODE_H + ROW_GAP) }
  }

  const list = (nodes: { node: CodeNode; extra?: string }[]): React.ReactNode =>
    nodes.map(({ node, extra }) => (
      <div key={node.id} className={`dv-graph-item${node.id === current ? ' current' : ''}`} title={`${node.file}:${node.line}`} onClick={() => setFocus(node.id)} onDoubleClick={() => p.onOpen(node.file, node.line)}>
        <span className={`dv-kind ${node.kind}`}>{KIND_LABEL[node.kind]}</span>
        <span className="dv-ellipsis">{node.name}</span>
        {extra && <span className="dv-graph-count">{extra}</span>}
      </div>
    ))

  if (!p.graph) {
    return (
      <div className="dv-graph">
        <div className="dv-empty">
          <h2>{t('dev.graph.title')}</h2>
          <p>{p.error ?? t('dev.graph.intro')}</p>
          <button className="dv-btn primary" disabled={p.loading} onClick={p.onAnalyse}>
            {p.loading ? t('dev.graph.analysing') : t('dev.graph.analyse')}
          </button>
        </div>
      </div>
    )
  }

  const heights = new Map<number, number>()
  for (const pl of view?.placed ?? []) heights.set(pl.column, Math.max(heights.get(pl.column) ?? 0, pl.row + 1))
  const maxRows = Math.max(1, ...heights.values())
  const coords = new Map((view?.placed ?? []).map((pl) => [pl.node.id, pos(pl, heights, maxRows)]))
  const height = PAD * 2 + 22 + maxRows * (NODE_H + ROW_GAP)
  const near = (id: string): boolean => !hover || id === hover || !!view?.edges.some((e) => (e.from === hover && e.to === id) || (e.to === hover && e.from === id))
  const headers = [t('dev.graph.callers2'), t('dev.graph.callers'), t('dev.graph.focus'), t('dev.graph.callees'), t('dev.graph.callees2')]

  return (
    <div className="dv-graph">
      <div className="dv-graph-bar">
        <input className="dv-search" placeholder={t('dev.graph.search')} value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
        <span className="dv-muted dv-ellipsis">
          {t('dev.graph.stats', { files: p.graph.files, symbols: p.graph.nodes.length, edges: p.graph.edges.length, ms: p.graph.took })}
          {p.graph.truncated ? ` · ${t('dev.graph.truncated')}` : ''}
        </span>
        <span className="dv-spacer" />
        <button className="dv-btn" disabled={p.loading} onClick={p.onAnalyse}>
          {p.loading ? t('dev.graph.analysing') : t('dev.graph.reanalyse')}
        </button>
      </div>
      <div className="dv-graph-body">
        <aside className="dv-graph-list">
          <div className="dv-graph-list-head">{query.trim() ? t('dev.graph.results', { count: results.length }) : t('dev.graph.mostCalled')}</div>
          {query.trim() ? list(results.map((node) => ({ node }))) : list(top.map(({ node, callers }) => ({ node, extra: String(callers) })))}
        </aside>
        <div className="dv-graph-canvas" ref={canvas}>
          {view && view.placed.length > 0 ? (
            <svg width={width} height={height} className="dv-graph-svg">
              <defs>
                <marker id="dv-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0,0 L8,4 L0,8 z" className="dv-arrow" />
                </marker>
              </defs>
              {headers.map((h, i) => (
                <text key={h} x={PAD + i * (NODE_W + COL_GAP) + NODE_W / 2} y={PAD} className="dv-col-head" textAnchor="middle">
                  {h}
                </text>
              ))}
              {view.edges.map((e) => {
                const a = coords.get(e.from)!
                const b = coords.get(e.to)!
                const x1 = a.x + NODE_W
                const y1 = a.y + NODE_H / 2
                const x2 = b.x
                const y2 = b.y + NODE_H / 2
                const mid = (x1 + x2) / 2
                const lit = hover === e.from || hover === e.to
                return (
                  <g key={`${e.from}>${e.to}`} className={`dv-edge${e.certain ? '' : ' uncertain'}${lit ? ' lit' : hover ? ' dim' : ''}`}>
                    <path d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2 - 2},${y2}`} markerEnd="url(#dv-arrow)" />
                    {e.count > 1 && (
                      <text x={mid} y={(y1 + y2) / 2 - 4} textAnchor="middle" className="dv-edge-count">
                        ×{e.count}
                      </text>
                    )}
                  </g>
                )
              })}
              {view.placed.map((pl) => {
                const { x, y } = coords.get(pl.node.id)!
                const n = pl.node
                return (
                  <g
                    key={n.id}
                    className={`dv-node ${n.kind}${pl.column === 0 ? ' focus' : ''}${near(n.id) ? '' : ' dim'}`}
                    transform={`translate(${x},${y})`}
                    onClick={() => setFocus(n.id)}
                    onDoubleClick={() => p.onOpen(n.file, n.line)}
                    onMouseEnter={() => setHover(n.id)}
                    onMouseLeave={() => setHover(null)}
                  >
                    <title>{`${n.name}\n${n.file}:${n.line}\n${t('dev.graph.openHint')}`}</title>
                    <rect width={NODE_W} height={NODE_H} rx={7} />
                    <text x={10} y={18} className="dv-node-name">
                      <tspan className="dv-node-kind">{KIND_LABEL[n.kind]} </tspan>
                      {clip(n.name, chars - 4)}
                    </text>
                    <text x={10} y={34} className="dv-node-file">
                      {clip(`${n.file}:${n.line}`, chars + 2, true)}
                    </text>
                  </g>
                )
              })}
            </svg>
          ) : (
            <div className="dv-empty">
              <p>{t('dev.graph.pick')}</p>
            </div>
          )}
          {view && view.hidden > 0 && <div className="dv-graph-hidden">{t('dev.graph.hidden', { count: view.hidden })}</div>}
        </div>
      </div>
    </div>
  )
}

/** SVG text does not ellipsize: long names are cut here (paths from the left, keeping the file name). */
function clip(text: string, max: number, fromStart = false): string {
  if (text.length <= max) return text
  return fromStart ? `…${text.slice(text.length - max + 1)}` : `${text.slice(0, max - 1)}…`
}
