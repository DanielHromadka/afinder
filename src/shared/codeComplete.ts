// AI completion in Dev mode's editor: while the user types, the code around the cursor goes to Claude Code in
// print mode (no tools, so it sees only this excerpt) and the answer is shown as grey text that Tab accepts.
// This module checks the request, writes the prompt and cleans the answer; it is shared by main and renderer.

export interface CompleteRequest {
  /** The file's name, only to name it in the prompt. */
  file: string
  /** Monaco's language id of the file. */
  language: string
  /** Text before and after the cursor (already cut to the limits below). */
  prefix: string
  suffix: string
}

export const MAX_COMPLETE_PREFIX = 6000
export const MAX_COMPLETE_SUFFIX = 2000
/** A completion longer than this is cut at a line end: ghost text is for a line or a small block. */
const MAX_COMPLETION_LINES = 12
const LINE_SLACK = 400

export const CURSOR = '<|cursor|>'
/** The error of a request replaced by a newer one (the user typed on); the renderer ignores it. */
export const COMPLETE_CANCELLED = 'Completion cancelled.'

export function sanitizeComplete(input: unknown): CompleteRequest {
  const r = (input ?? {}) as Record<string, unknown>
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')
  const prefix = str(r.prefix).slice(-MAX_COMPLETE_PREFIX)
  const suffix = str(r.suffix).slice(0, MAX_COMPLETE_SUFFIX)
  if (!prefix.trim()) throw new Error('Nothing to complete.')
  return {
    file: str(r.file).slice(0, 500),
    language: str(r.language).slice(0, 40).replace(/[^\w.+#-]/g, '') || 'plaintext',
    prefix,
    suffix
  }
}

/** The text before and after `offset`, cut to the limits at line starts where that is possible. */
export function contextAround(text: string, offset: number): { prefix: string; suffix: string } {
  // A cut line is dropped only when its end is near: one very long line (minified code) is kept, cut.
  let prefix = text.slice(Math.max(0, offset - MAX_COMPLETE_PREFIX), offset)
  const first = prefix.indexOf('\n')
  if (offset > MAX_COMPLETE_PREFIX && first >= 0 && first < LINE_SLACK) prefix = prefix.slice(first + 1)
  let suffix = text.slice(offset, offset + MAX_COMPLETE_SUFFIX)
  const last = suffix.lastIndexOf('\n')
  if (offset + MAX_COMPLETE_SUFFIX < text.length && last >= 0 && suffix.length - last < LINE_SLACK) suffix = suffix.slice(0, last)
  return { prefix, suffix }
}

export function completePrompt(r: CompleteRequest): string {
  return [
    `You are a code completion engine in an editor. Complete the code at ${CURSOR} in ${r.file || 'a file'} (${r.language}).`,
    `Reply with only the exact text to insert at ${CURSOR}: no explanation, no Markdown, no code fence, and never repeat the code before or after the cursor.`,
    'Prefer finishing the current line; continue with a few more lines only when a block or statement is clearly starting. Match the indentation and style of the file.',
    'If no completion makes sense, reply with an empty answer.',
    '',
    `${r.prefix}${CURSOR}${r.suffix}`
  ].join('\n')
}

/** The answer as text to insert: no fence or marker, no repeat of what is already around the cursor. */
export function cleanCompletion(answer: string, r: Pick<CompleteRequest, 'prefix' | 'suffix'>): string {
  let text = answer.replace(/\r\n/g, '\n')
  const fence = /^\s*```[\w.+#-]*\n([\s\S]*?)\n?```\s*$/.exec(text)
  if (fence) text = fence[1]
  text = text.split(CURSOR).join('')
  // A model that restates the current line: keep only what follows the part already typed.
  const lineStart = r.prefix.slice(r.prefix.lastIndexOf('\n') + 1)
  if (lineStart.trim() && text.startsWith(lineStart)) text = text.slice(lineStart.length)
  // What the suffix already has (closing brackets after the cursor) is not inserted twice.
  const rest = r.suffix.split('\n')[0]
  if (rest.trim() && text.endsWith(rest)) text = text.slice(0, -rest.length)
  if (!text.includes('\n')) text = text.trimEnd()
  else text = text.replace(/\s+$/, '')
  const lines = text.split('\n')
  if (lines.length > MAX_COMPLETION_LINES) text = lines.slice(0, MAX_COMPLETION_LINES).join('\n')
  return text.trim() ? text : ''
}
