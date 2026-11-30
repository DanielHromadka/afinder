// The code graph's extraction (see @shared/codeGraph): syntax only, through the TypeScript parser, so it is fast
// and needs no type check. Two passes: every file's declarations, imports and exports first, then the calls,
// each resolved through the imports (relative paths, tsconfig `paths`, index files, re-exports). A call on an
// object whose type is unknown (`store.save()`) links only when the project has exactly one method of that name.
// Pure apart from the `ts` module passed in, so the tests run it directly.

import type * as TS from 'typescript'
import { moduleId, type CodeEdge, type CodeNode, type CodeNodeKind } from '@shared/codeGraph'

export interface SourceText {
  /** Relative to the project, '/'-separated. */
  path: string
  text: string
}

/** tsconfig `paths`, reduced to prefixes: "@shared/*" → "src/shared/". */
export interface PathAlias {
  prefix: string
  target: string
}

type Target = { file: string; name: string }

interface FileInfo {
  /** Top-level functions, function-valued consts and classes by local name. */
  decls: Map<string, string>
  /** Class name → method name → node id. */
  classes: Map<string, Map<string, string>>
  /** Local name → what it imports ('*' = the whole module, 'default' = its default export). */
  imports: Map<string, Target>
  /** Exported name → local name, or a re-export from another file. */
  exports: Map<string, string | Target>
  /** `export * from` targets. */
  stars: string[]
}

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']

/** Built-in method names: `list.map()` must not link to a project's own `map` method. */
const COMMON_METHODS = new Set(
  'map filter reduce forEach find findIndex some every includes indexOf push pop shift unshift slice splice concat join sort reverse flat flatMap keys values entries get set has delete clear add then catch finally toString valueOf trim split replace replaceAll match test exec startsWith endsWith padStart padEnd toLowerCase toUpperCase log warn error info debug emit on off once send write read close open call apply bind assign resolve reject parse stringify next return throw dispose subscribe update create remove load save run start stop'.split(
    ' '
  )
)

export function extractGraph(ts: typeof TS, sources: readonly SourceText[], aliases: readonly PathAlias[] = []): { nodes: CodeNode[]; edges: CodeEdge[] } {
  const known = new Set(sources.map((s) => s.path))
  const nodes = new Map<string, CodeNode>()
  const infos = new Map<string, FileInfo>()
  const parsed = new Map<string, TS.SourceFile>()
  /** Method name → node ids, for calls on objects of unknown type. */
  const methodsByName = new Map<string, string[]>()

  const resolve = (from: string, spec: string): string | null => {
    let base: string | null = null
    if (spec.startsWith('./') || spec.startsWith('../')) base = normalize(`${dirname(from)}/${spec}`)
    else for (const a of aliases) if (spec.startsWith(a.prefix)) base = normalize(a.target + spec.slice(a.prefix.length))
    if (base === null) return null
    const stem = base.replace(/\.(m|c)?jsx?$/, '')
    for (const candidate of [base, ...EXTENSIONS.map((e) => stem + e), ...EXTENSIONS.map((e) => `${base}/index${e}`)]) if (known.has(candidate)) return candidate
    return null
  }

  const add = (node: CodeNode): string => {
    if (!nodes.has(node.id)) nodes.set(node.id, node)
    return node.id
  }

  // ---- pass 1: declarations, imports, exports -----------------------------------------------------

  for (const src of sources) {
    const kind = /\.(tsx|jsx)$/.test(src.path) ? ts.ScriptKind.TSX : /\.(m|c)?js$/.test(src.path) ? ts.ScriptKind.JS : ts.ScriptKind.TS
    const sf = ts.createSourceFile(src.path, src.text, ts.ScriptTarget.Latest, false, kind)
    parsed.set(src.path, sf)
    const info: FileInfo = { decls: new Map(), classes: new Map(), imports: new Map(), exports: new Map(), stars: [] }
    infos.set(src.path, info)
    const jsx = kind === ts.ScriptKind.TSX
    const lineOf = (n: TS.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
    const isExported = (n: TS.Node): boolean => (ts.getCombinedModifierFlags(n as TS.Declaration) & ts.ModifierFlags.Export) !== 0
    const isDefault = (n: TS.Node): boolean => (ts.getCombinedModifierFlags(n as TS.Declaration) & ts.ModifierFlags.Default) !== 0
    const fnKind = (name: string): CodeNodeKind => (jsx && /^[A-Z]/.test(name) ? 'component' : 'function')
    const base = src.path.split('/').at(-1) ?? src.path
    add({ id: moduleId(src.path), name: base, kind: 'module', file: src.path, line: 1, exported: false })

    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
        const file = resolve(src.path, st.moduleSpecifier.text)
        const clause = st.importClause
        if (!file || !clause) continue
        if (clause.name) info.imports.set(clause.name.text, { file, name: 'default' })
        const b = clause.namedBindings
        if (b && ts.isNamespaceImport(b)) info.imports.set(b.name.text, { file, name: '*' })
        if (b && ts.isNamedImports(b)) for (const el of b.elements) info.imports.set(el.name.text, { file, name: (el.propertyName ?? el.name).text })
      } else if (ts.isFunctionDeclaration(st) && st.body) {
        const name = st.name?.text ?? 'default'
        const id = add({ id: `${src.path}#${name}`, name, kind: fnKind(name), file: src.path, line: lineOf(st), exported: isExported(st) })
        info.decls.set(name, id)
        if (isExported(st)) info.exports.set(isDefault(st) ? 'default' : name, name)
      } else if (ts.isClassDeclaration(st)) {
        const name = st.name?.text ?? 'default'
        const id = add({ id: `${src.path}#${name}`, name, kind: 'class', file: src.path, line: lineOf(st), exported: isExported(st) })
        info.decls.set(name, id)
        if (isExported(st)) info.exports.set(isDefault(st) ? 'default' : name, name)
        const methods = new Map<string, string>()
        info.classes.set(name, methods)
        for (const m of st.members) {
          const isMethod = ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isGetAccessor(m) || ts.isSetAccessor(m)
          const isArrowField = ts.isPropertyDeclaration(m) && !!m.initializer && (ts.isArrowFunction(m.initializer) || ts.isFunctionExpression(m.initializer))
          if (!isMethod && !isArrowField) continue
          const member = ts.isConstructorDeclaration(m) ? 'constructor' : m.name && (ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name) || ts.isStringLiteral(m.name)) ? m.name.text : null
          if (!member || methods.has(member)) continue
          const mid = add({ id: `${src.path}#${name}.${member}`, name: `${name}.${member}`, kind: 'method', file: src.path, line: lineOf(m), exported: isExported(st) })
          methods.set(member, mid)
          if (member !== 'constructor') methodsByName.set(member, [...(methodsByName.get(member) ?? []), mid])
        }
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !d.initializer || !isFunctionLike(ts, d.initializer)) continue
          const name = d.name.text
          const id = add({ id: `${src.path}#${name}`, name, kind: fnKind(name), file: src.path, line: lineOf(d), exported: isExported(st) })
          info.decls.set(name, id)
          if (isExported(st)) info.exports.set(name, name)
        }
      } else if (ts.isExportDeclaration(st)) {
        const from = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? resolve(src.path, st.moduleSpecifier.text) : null
        if (st.moduleSpecifier && !from) continue
        if (!st.exportClause) {
          if (from) info.stars.push(from)
        } else if (ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) {
            const local = (el.propertyName ?? el.name).text
            info.exports.set(el.name.text, from ? { file: from, name: local } : local)
          }
        }
      } else if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
        info.exports.set('default', st.expression.text)
      }
    }
  }

  /** The node an export of `file` stands for, following re-exports and imports of imports. */
  const resolveExport = (file: string, name: string, depth = 0): string | null => {
    const info = infos.get(file)
    if (!info || depth > 8) return null
    if (name === '*') return moduleId(file)
    const exp = info.exports.get(name)
    if (typeof exp === 'string') return resolveLocal(file, exp, depth + 1)
    if (exp) return resolveExport(exp.file, exp.name, depth + 1)
    for (const star of info.stars) {
      const hit = resolveExport(star, name, depth + 1)
      if (hit) return hit
    }
    return info.decls.get(name) ?? null
  }
  const resolveLocal = (file: string, local: string, depth = 0): string | null => {
    const info = infos.get(file)!
    const own = info.decls.get(local)
    if (own) return own
    const imp = info.imports.get(local)
    return imp ? resolveExport(imp.file, imp.name, depth + 1) : null
  }
  /** Methods of a class known by its local name in `file` (declared there or imported). */
  const classMethods = (file: string, local: string): Map<string, string> | null => {
    const info = infos.get(file)!
    const own = info.classes.get(local)
    if (own) return own
    const id = resolveLocal(file, local)
    if (!id) return null
    const node = nodes.get(id)
    return node?.kind === 'class' ? (infos.get(node.file)?.classes.get(node.name) ?? null) : null
  }

  // ---- pass 2: calls ------------------------------------------------------------------------------

  const edges = new Map<string, CodeEdge>()
  const link = (from: string, to: string | null | undefined, certain = true): void => {
    if (!to || to === from) return
    const key = `${from}\n${to}`
    const e = edges.get(key)
    if (e) {
      e.count++
      e.certain ||= certain
    } else edges.set(key, { from, to, count: 1, certain })
  }

  for (const [path, sf] of parsed) {
    const info = infos.get(path)!
    const callee = (expr: TS.Expression, owner: string, cls: string | null): void => {
      if (ts.isIdentifier(expr)) return link(owner, resolveLocal(path, expr.text))
      if (!ts.isPropertyAccessExpression(expr) || !ts.isIdentifier(expr.name)) return
      const member = expr.name.text
      const obj = expr.expression
      if (obj.kind === ts.SyntaxKind.ThisKeyword && cls) return link(owner, info.classes.get(cls)?.get(member))
      if (ts.isIdentifier(obj)) {
        const imp = info.imports.get(obj.text)
        if (imp?.name === '*') return link(owner, resolveExport(imp.file, member))
        const statics = classMethods(path, obj.text)
        if (statics) return link(owner, statics.get(member))
      }
      const candidates = methodsByName.get(member)
      if (candidates?.length === 1 && !COMMON_METHODS.has(member)) link(owner, candidates[0], false)
    }
    const visit = (node: TS.Node, owner: string, cls: string | null): void => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) callee(node.expression, owner, cls)
      else if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName) && /^[A-Z]/.test(node.tagName.text)) callee(node.tagName, owner, cls)
      ts.forEachChild(node, (child) => visit(child, owner, cls))
    }
    const mod = moduleId(path)
    for (const st of sf.statements) {
      if (ts.isFunctionDeclaration(st) && st.body) visit(st.body, info.decls.get(st.name?.text ?? 'default') ?? mod, null)
      else if (ts.isClassDeclaration(st)) {
        const name = st.name?.text ?? 'default'
        const methods = info.classes.get(name)
        for (const m of st.members) {
          const member = ts.isConstructorDeclaration(m) ? 'constructor' : m.name && (ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name) || ts.isStringLiteral(m.name)) ? m.name.text : null
          visit(m, (member && methods?.get(member)) || info.decls.get(name) || mod, name)
        }
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          const own = ts.isIdentifier(d.name) && d.initializer && isFunctionLike(ts, d.initializer) ? info.decls.get(d.name.text) : undefined
          if (d.initializer) visit(d.initializer, own ?? mod, null)
        }
      } else if (!ts.isImportDeclaration(st) && !ts.isInterfaceDeclaration(st) && !ts.isTypeAliasDeclaration(st)) visit(st, mod, null)
    }
  }

  // Module nodes without any edge would only crowd the search.
  const used = new Set<string>()
  for (const e of edges.values()) {
    used.add(e.from)
    used.add(e.to)
  }
  const list = [...nodes.values()].filter((n) => n.kind !== 'module' || used.has(n.id))
  return { nodes: list, edges: [...edges.values()] }
}

/** An arrow or function expression, also wrapped once: memo(function X …), forwardRef((p, ref) => …), useCallback(…). */
function isFunctionLike(ts: typeof TS, e: TS.Expression): boolean {
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true
  if (ts.isCallExpression(e) && e.arguments.length > 0) return ts.isArrowFunction(e.arguments[0]) || ts.isFunctionExpression(e.arguments[0])
  if (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e)) return isFunctionLike(ts, e.expression)
  return false
}

function dirname(p: string): string {
  const i = p.lastIndexOf('/')
  return i < 0 ? '.' : p.slice(0, i)
}

/** Resolves "." and ".." in a '/'-separated relative path; a path climbing above the project stays outside it. */
function normalize(p: string): string {
  const out: string[] = []
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length && out.at(-1) !== '..') out.pop()
      else out.push('..')
    } else out.push(part)
  }
  return out.join('/')
}

/** tsconfig `compilerOptions.paths` (with `baseUrl`, relative to the project) as prefix aliases. */
export function pathAliases(config: { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } } | null, configDir = ''): PathAlias[] {
  const opts = config?.compilerOptions
  if (!opts?.paths) return []
  const baseUrl = normalize(`${configDir}/${opts.baseUrl ?? '.'}`)
  const aliases: PathAlias[] = []
  for (const [pattern, targets] of Object.entries(opts.paths)) {
    const target = targets?.[0]
    if (!pattern.endsWith('/*') || !target?.endsWith('/*')) continue
    aliases.push({ prefix: pattern.slice(0, -1), target: normalize(`${baseUrl}/${target.slice(0, -2)}`) + '/' })
  }
  return aliases
}
