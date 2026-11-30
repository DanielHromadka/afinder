// Dev mode highlights code with VS Code's TextMate grammars (through Shiki) instead of Monaco's simpler Monarch
// ones: JSX, template literals, decorators, embedded CSS and the like come out as in VS Code or Cursor. This
// module is the pure part: which grammar a file gets and which scope names a token's colour.

import { extensionOf } from './preview'

/** File extension → Shiki grammar. Only grammars the renderer bundles a loader for (lib/textmate.ts). */
const BY_EXTENSION: Record<string, TextMateGrammar> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  jsonc: 'jsonc',
  json5: 'jsonc',
  html: 'html',
  htm: 'html',
  vue: 'vue',
  svelte: 'svelte',
  css: 'css',
  scss: 'scss',
  less: 'less',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'mdx',
  py: 'python',
  pyw: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  lua: 'lua',
  dart: 'dart',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  sql: 'sql',
  graphql: 'graphql',
  gql: 'graphql',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  xml: 'xml',
  svg: 'xml',
  prisma: 'prisma'
}

const BY_NAME: Record<string, TextMateGrammar> = { dockerfile: 'docker', makefile: 'make', '.zshrc': 'shellscript', '.bashrc': 'shellscript' }

export const TEXTMATE_GRAMMARS = [
  'typescript', 'tsx', 'javascript', 'jsx', 'json', 'jsonc', 'html', 'vue', 'svelte', 'css', 'scss', 'less', 'markdown', 'mdx',
  'python', 'ruby', 'go', 'rust', 'java', 'kotlin', 'swift', 'c', 'cpp', 'csharp', 'php', 'lua', 'dart', 'shellscript', 'sql',
  'graphql', 'yaml', 'toml', 'xml', 'prisma', 'docker', 'make'
] as const
export type TextMateGrammar = (typeof TEXTMATE_GRAMMARS)[number]

export function grammarFor(fileName: string): TextMateGrammar | null {
  const lower = fileName.toLowerCase()
  return BY_NAME[lower] ?? (lower.startsWith('dockerfile.') ? 'docker' : (BY_EXTENSION[extensionOf(fileName)] ?? null))
}

/**
 * The one scope a token is coloured by: the innermost that names what the text is. `meta.*` scopes only
 * group (a function call, a class body) and `source.*` / `text.*` is the whole file, so they are skipped;
 * Monaco then matches theme rules by prefix ("entity.name.function" colours "entity.name.function.ts").
 */
export function tokenScope(scopes: readonly string[]): string {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const s = scopes[i]
    if (!s.startsWith('meta.') && !s.startsWith('source.') && !s.startsWith('text.')) return s
  }
  return ''
}
