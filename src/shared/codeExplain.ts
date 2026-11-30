// "Explain" in Dev mode's editor: the user clicks a symbol and an AI explains what it is and what it is for. The
// renderer sends the symbol with a window of the file around it; main asks Claude Code in print mode without any
// tools, so the model sees only this excerpt. This module checks the request and writes the prompt.

export interface ExplainRequest {
  /** The file's path relative to the project (or its name), only to name it in the prompt. */
  file: string
  /** Monaco's language id of the file. */
  language: string
  symbol: string
  /** 1-based line of the clicked symbol. */
  line: number
  /** The excerpt and the line it starts at. */
  code: string
  firstLine: number
  /** UI language ("cs", "en", …): the answer comes in it. */
  answerLanguage: string
}

/** Lines of context on each side of the clicked line, and the cap on the excerpt. */
export const EXPLAIN_CONTEXT_LINES = 80
export const MAX_EXPLAIN_CODE = 16_000

const LANGUAGE_NAMES: Record<string, string> = { cs: 'Czech', en: 'English', de: 'German', es: 'Spanish' }

export function sanitizeExplain(input: unknown): ExplainRequest {
  const r = (input ?? {}) as Record<string, unknown>
  const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
  const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 1)
  const symbol = str(r.symbol, 200).trim()
  const code = str(r.code, MAX_EXPLAIN_CODE)
  if (!symbol || !code.trim()) throw new Error('Nothing to explain.')
  return {
    file: str(r.file, 500),
    language: str(r.language, 40).replace(/[^\w.+#-]/g, '') || 'plaintext',
    symbol,
    line: int(r.line),
    code,
    firstLine: int(r.firstLine),
    answerLanguage: typeof r.answerLanguage === 'string' && /^[a-z]{2}$/.test(r.answerLanguage) ? r.answerLanguage : 'en'
  }
}

/** The excerpt `EXPLAIN_CONTEXT_LINES` around `line` (1-based), capped to MAX_EXPLAIN_CODE around the line. */
export function excerpt(text: string, line: number): { code: string; firstLine: number } {
  const lines = text.split('\n')
  let from = Math.max(0, line - 1 - EXPLAIN_CONTEXT_LINES)
  let to = Math.min(lines.length, line + EXPLAIN_CONTEXT_LINES)
  // Long lines (minified, data): shrink the window evenly until it fits.
  while (to - from > 1 && lines.slice(from, to).join('\n').length > MAX_EXPLAIN_CODE) {
    if (line - 1 - from > to - line) from++
    else to--
  }
  return { code: lines.slice(from, to).join('\n').slice(0, MAX_EXPLAIN_CODE), firstLine: from + 1 }
}

export function explainPrompt(r: ExplainRequest): string {
  const numbered = r.code
    .split('\n')
    .map((l, i) => `${String(r.firstLine + i).padStart(5)}${r.firstLine + i === r.line ? ' >' : '  '} ${l}`)
    .join('\n')
  return [
    `You explain code to a developer who clicked the symbol \`${r.symbol}\` on line ${r.line} of ${r.file || 'a file'} (${r.language}).`,
    'You see only the excerpt below (line numbers on the left, ">" marks the clicked line). Do not invent what is not there; when something depends on code outside the excerpt, say so briefly.',
    `Answer in ${LANGUAGE_NAMES[r.answerLanguage] ?? r.answerLanguage}, concisely (at most about 200 words), in Markdown with these bold headings, each followed by a short paragraph or a few bullets:`,
    '**What it is** – the kind of symbol (method, function, class, variable, type, …) and its signature in plain words.',
    '**What it is for** – its purpose and where it fits in this code.',
    '**How it works** – the main steps, inputs and output.',
    '**Watch out** – edge cases, side effects or pitfalls worth knowing; omit this part when there are none.',
    'No introduction, no closing remarks, no code fence around the whole answer.',
    '',
    'Excerpt:',
    '```',
    numbered,
    '```'
  ].join('\n')
}
