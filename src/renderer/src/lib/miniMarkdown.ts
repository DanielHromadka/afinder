// The little Markdown an AI answer uses (paragraphs, headings, bullet and numbered lists, code blocks, **bold**,
// *italic*, `code`), parsed into blocks and inline spans that React renders as text: no HTML is ever injected.

export type Inline = { kind: 'text' | 'bold' | 'italic' | 'code'; text: string }

export type Block =
  | { kind: 'heading'; level: number; inline: Inline[] }
  | { kind: 'paragraph'; inline: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; text: string }

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ kind: 'text', text: text.slice(last, m.index) })
    const t = m[0]
    if (t.startsWith('`')) out.push({ kind: 'code', text: t.slice(1, -1) })
    else if (t.startsWith('**') || t.startsWith('__')) out.push({ kind: 'bold', text: t.slice(2, -2) })
    else out.push({ kind: 'italic', text: t.slice(1, -1) })
    last = m.index! + t.length
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = []
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  let paragraph: string[] = []
  const flush = (): void => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join(' ')) })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      flush()
      const code: string[] = []
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i])
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      blocks.push({ kind: 'heading', level: heading[1].length, inline: parseInline(heading[2]) })
      continue
    }
    // A line that is only bold text ("**What it is**") is how answers write a small heading.
    const bold = /^\s*\*\*([^*]+)\*\*:?\s*$/.exec(line)
    if (bold) {
      flush()
      blocks.push({ kind: 'heading', level: 4, inline: [{ kind: 'text', text: bold[1] }] })
      continue
    }
    const item = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(line)
    if (item) {
      flush()
      const ordered = /\d/.test(item[1])
      const prev = blocks.at(-1)
      if (prev?.kind === 'list' && prev.ordered === ordered) prev.items.push(parseInline(item[2]))
      else blocks.push({ kind: 'list', ordered, items: [parseInline(item[2])] })
      continue
    }
    if (!line.trim()) flush()
    else paragraph.push(line.trim())
  }
  flush()
  return blocks
}
