// Runs in an Electron utilityProcess, one per analysis: reads a project's JavaScript / TypeScript sources and
// sends back its code graph (codeGraphExtract.ts). The TypeScript parser is large, so it never loads in main.
//
// Parent → worker: { root }
// Worker → parent: { graph: CodeGraph } | { error: string }

import { promises as fs } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { CODE_GRAPH_LIMITS, type CodeGraph } from '@shared/codeGraph'
import { extractGraph, pathAliases, type PathAlias, type SourceText } from './codeGraphExtract'

const parentPort = process.parentPort

/** Folders that hold dependencies, build output or caches, never the project's own code. */
const SKIPPED = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.vercel', '.expo', 'vendor', 'target', '.venv'])
const SOURCE = /\.(tsx?|mts|cts|jsx?|mjs|cjs)$/
const GENERATED = /\.(min|bundle)\.js$|\.d\.ts$/

async function collect(root: string): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = []
  const queue = [root]
  while (queue.length) {
    const dir = queue.shift()!
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIPPED.has(e.name) && !e.name.startsWith('.')) queue.push(path.join(dir, e.name))
      } else if (e.isFile() && SOURCE.test(e.name) && !GENERATED.test(e.name)) {
        if (files.length >= CODE_GRAPH_LIMITS.files) return { files, truncated: true }
        files.push(path.join(dir, e.name))
      }
    }
  }
  return { files, truncated: false }
}

/** `paths` from the tsconfig files at the project root (tsconfig.json, tsconfig.web.json, …). */
async function aliases(root: string): Promise<PathAlias[]> {
  const out: PathAlias[] = []
  let names: string[] = []
  try {
    names = (await fs.readdir(root)).filter((n) => /^[jt]sconfig(\..+)?\.json$/.test(n))
  } catch {
    return out
  }
  for (const name of names) {
    try {
      const { config } = ts.parseConfigFileTextToJson(name, await fs.readFile(path.join(root, name), 'utf8'))
      for (const a of pathAliases(config)) if (!out.some((x) => x.prefix === a.prefix)) out.push(a)
    } catch {
      // An unreadable config only costs its aliases.
    }
  }
  return out
}

parentPort.on('message', (e: { data: { root: string } }) => {
  void (async () => {
    const start = Date.now()
    try {
      const root = e.data.root
      const { files, truncated } = await collect(root)
      const sources: SourceText[] = []
      for (const file of files) {
        try {
          const st = await fs.stat(file)
          if (st.size > CODE_GRAPH_LIMITS.fileBytes) continue
          sources.push({ path: path.relative(root, file).split(path.sep).join('/'), text: await fs.readFile(file, 'utf8') })
        } catch {
          // Vanished or unreadable: left out.
        }
      }
      const { nodes, edges } = extractGraph(ts, sources, await aliases(root))
      const graph: CodeGraph = { root, nodes, edges, files: sources.length, truncated, took: Date.now() - start }
      parentPort.postMessage({ graph })
    } catch (err) {
      parentPort.postMessage({ error: err instanceof Error ? err.message : String(err) })
    }
  })()
})
