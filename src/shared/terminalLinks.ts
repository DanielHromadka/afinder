// Links in terminal output (Dev mode's agents print file references like src/app.ts:42 or Update(src/app.ts)):
// web addresses, file:// URLs and things that look like paths. This module only finds candidates in a line of
// text; main checks which paths exist (relative to the session's folder) before the terminal underlines them.

export interface LinkCandidate {
  /** Index of the first character in the line. */
  start: number
  /** Index after the last character (the :line suffix included). */
  end: number
  kind: 'url' | 'path'
  /** The address, or the path as written (without the :line suffix). */
  target: string
  line: number | null
  column: number | null
}

/** Characters that end a token: spaces, quotes, brackets (Update(src/a.ts), [name](path), <path>). */
const DELIMITER = /[\s"'`<>()[\]{}|│]/
const TRAILING = /[.,;:!?…]+$/
const URL = /^(?:https?|file):\/\/\S+$/i
/** :12, :12:5, #L12, #L12-L20 (the end is ignored). */
const LINE_SUFFIX = /(?::(\d{1,7})(?::(\d{1,5}))?|#L(\d{1,7})(?:-L?\d+)?)$/
/** A bare file name needs an extension with a letter (index.ts, Dockerfile.dev), so 1.2.3 is not one. */
const FILE_NAME = /^[\w@+-][\w@.+-]+\.[A-Za-z][A-Za-z0-9_-]{0,11}$/
const MAX_TOKEN = 1024

/** The link candidates of one (logical) line, left to right. */
export function findLinks(text: string): LinkCandidate[] {
  const out: LinkCandidate[] = []
  let i = 0
  while (i < text.length) {
    if (DELIMITER.test(text[i])) {
      i++
      continue
    }
    let j = i
    while (j < text.length && !DELIMITER.test(text[j])) j++
    const found = candidate(text.slice(i, j), i)
    if (found) out.push(found)
    i = j
  }
  return out
}

function candidate(raw: string, offset: number): LinkCandidate | null {
  if (raw.length > MAX_TOKEN) return null
  // Trailing punctuation of the sentence is not part of the link.
  const token = raw.replace(TRAILING, '')
  if (!token) return null
  if (URL.test(token)) return { start: offset, end: offset + token.length, kind: 'url', target: token, line: null, column: null }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(token)) return null
  const suffix = LINE_SUFFIX.exec(token)
  const target = suffix ? token.slice(0, suffix.index) : token
  if (!target || target.length < 2) return null
  const pathLike = /[/\\]/.test(target) ? /[\w.-]/.test(target.replace(/^[~.]*[/\\]*/, '')) || target === '~' : FILE_NAME.test(target)
  if (!pathLike || /^\/\//.test(target)) return null
  const line = suffix ? Number(suffix[1] ?? suffix[3]) : null
  const column = suffix?.[2] ? Number(suffix[2]) : null
  return { start: offset, end: offset + token.length, kind: 'path', target, line, column }
}
