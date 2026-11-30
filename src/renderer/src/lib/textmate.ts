// VS Code's TextMate grammars in Monaco for Dev mode (see @shared/textmate). Shiki supplies the grammars and a
// JavaScript regex engine (no WebAssembly, which the page's CSP refuses); everything loads on first use.
// Each grammar gets a Monaco language of its own ("tm.tsx"), so the Monarch tokenizer of the plain language,
// registered lazily by Monaco itself, can never replace it, and editors outside Dev mode keep what they had.
// @shikijs/monaco is not used for the wiring: it swaps monaco.editor.setTheme for every editor in the app.

import type { HighlighterCore, LanguageRegistration } from 'shiki/core'
import { grammarFor, tokenScope, type TextMateGrammar } from '@shared/textmate'
import type { MonacoApi } from './monaco'

type Rules = { token: string; foreground?: string; background?: string; fontStyle?: string }[]

const LOADERS: Record<TextMateGrammar, () => Promise<{ default: LanguageRegistration[] }>> = {
  typescript: () => import('@shikijs/langs/typescript'),
  tsx: () => import('@shikijs/langs/tsx'),
  javascript: () => import('@shikijs/langs/javascript'),
  jsx: () => import('@shikijs/langs/jsx'),
  json: () => import('@shikijs/langs/json'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  html: () => import('@shikijs/langs/html'),
  vue: () => import('@shikijs/langs/vue'),
  svelte: () => import('@shikijs/langs/svelte'),
  css: () => import('@shikijs/langs/css'),
  scss: () => import('@shikijs/langs/scss'),
  less: () => import('@shikijs/langs/less'),
  markdown: () => import('@shikijs/langs/markdown'),
  mdx: () => import('@shikijs/langs/mdx'),
  python: () => import('@shikijs/langs/python'),
  ruby: () => import('@shikijs/langs/ruby'),
  go: () => import('@shikijs/langs/go'),
  rust: () => import('@shikijs/langs/rust'),
  java: () => import('@shikijs/langs/java'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  swift: () => import('@shikijs/langs/swift'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  csharp: () => import('@shikijs/langs/csharp'),
  php: () => import('@shikijs/langs/php'),
  lua: () => import('@shikijs/langs/lua'),
  dart: () => import('@shikijs/langs/dart'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  sql: () => import('@shikijs/langs/sql'),
  graphql: () => import('@shikijs/langs/graphql'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
  xml: () => import('@shikijs/langs/xml'),
  prisma: () => import('@shikijs/langs/prisma'),
  docker: () => import('@shikijs/langs/docker'),
  make: () => import('@shikijs/langs/make')
}

/** Lines this long are left plain: TextMate grammars can take seconds on minified code. */
const MAX_LINE = 20_000
/** Per line; a grammar that runs out of time leaves the rest of the line plain. */
const TIME_LIMIT_MS = 400

let core: Promise<HighlighterCore> | null = null
const languages = new Map<TextMateGrammar, Promise<string>>()
let rules: Rules | null = null
let rulesLoading: Promise<void> | null = null

function highlighter(): Promise<HighlighterCore> {
  core ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([import('shiki/core'), import('shiki/engine/javascript')])
    return createHighlighterCore({ engine: createJavaScriptRegexEngine(), langs: [], themes: [] })
  })()
  return core
}

type Stack = Parameters<ReturnType<HighlighterCore['getLanguage']>['tokenizeLine']>[1]

class State {
  constructor(readonly stack: Stack) {}
  clone(): State {
    return new State(this.stack)
  }
  equals(other: unknown): boolean {
    return other instanceof State && (other.stack === this.stack || (!!this.stack && !!other.stack && this.stack.equals(other.stack)))
  }
}

/**
 * The Monaco language for the file in Dev mode ("tm.<grammar>"), registered with its TextMate tokenizer on
 * first use; null when no grammar fits, and the caller keeps its Monarch language.
 */
export async function textMateLanguage(monaco: MonacoApi, fileName: string): Promise<string | null> {
  const grammar = grammarFor(fileName)
  if (!grammar) return null
  let ready = languages.get(grammar)
  if (!ready) {
    ready = (async () => {
      const [h, mod] = await Promise.all([highlighter(), LOADERS[grammar]()])
      await h.loadLanguage(...mod.default)
      const tm = h.getLanguage(grammar)
      const id = `tm.${grammar}`
      monaco.languages.register({ id })
      monaco.languages.setTokensProvider(id, {
        getInitialState: () => new State(null),
        tokenize(line, state) {
          const prev = (state as State).stack
          if (line.length > MAX_LINE) return { endState: state, tokens: [{ startIndex: 0, scopes: '' }] }
          const result = tm.tokenizeLine(line, prev, TIME_LIMIT_MS)
          return { endState: new State(result.ruleStack), tokens: result.tokens.map((t) => ({ startIndex: t.startIndex, scopes: tokenScope(t.scopes) })) }
        }
      })
      return id
    })()
    // A failed load is tried again next time rather than remembered.
    ready.catch(() => languages.delete(grammar))
    languages.set(grammar, ready)
  }
  try {
    return await ready
  } catch {
    return null
  }
}

/** VS Code's Dark+ colours for TextMate scopes, loaded once; Dev mode's editor theme adds them (devTokenRules). */
export function loadDevTokenRules(): Promise<void> {
  rulesLoading ??= (async () => {
    const theme = (await import('@shikijs/themes/dark-plus')).default
    rules = themeRules(theme.tokenColors ?? theme.settings ?? [])
  })().catch(() => {
    rulesLoading = null
  })
  return rulesLoading
}

export const devTokenRules = (): Rules => rules ?? []

type TokenColor = { scope?: string | string[]; settings?: { foreground?: string; background?: string; fontStyle?: string } }

/** A TextMate theme's scope colours as Monaco rules (Monaco wants colours without the '#'). */
export function themeRules(colors: readonly TokenColor[]): Rules {
  const hex = (c?: string): string | undefined => c?.replace(/^#/, '')
  const out: Rules = []
  for (const { scope, settings } of colors) {
    if (!settings || (!settings.foreground && !settings.background && !settings.fontStyle)) continue
    const scopes = Array.isArray(scope) ? scope : (scope?.split(',') ?? [])
    for (const token of scopes) {
      const s = token.trim()
      // A descendant selector ("meta.embedded source") never equals the single scope a token carries.
      if (!s || s.includes(' ')) continue
      out.push({ token: s, foreground: hex(settings.foreground), background: hex(settings.background), fontStyle: settings.fontStyle })
    }
  }
  return out
}
