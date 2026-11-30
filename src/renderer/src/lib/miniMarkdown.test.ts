import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown } from './miniMarkdown'

describe('miniMarkdown', () => {
  it('splits inline bold, italic and code, leaving HTML as text', () => {
    expect(parseInline('Use **withVat** for `net` *prices* <b>x</b>')).toEqual([
      { kind: 'text', text: 'Use ' },
      { kind: 'bold', text: 'withVat' },
      { kind: 'text', text: ' for ' },
      { kind: 'code', text: 'net' },
      { kind: 'text', text: ' ' },
      { kind: 'italic', text: 'prices' },
      { kind: 'text', text: ' <b>x</b>' }
    ])
  })

  it('parses headings, paragraphs, lists and code blocks', () => {
    const blocks = parseMarkdown('**What it is**\nA function\nthat adds VAT.\n\n- one\n- two\n1. first\n\n```ts\nconst a = 1\n```\n## Next')
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'list', 'list', 'code', 'heading'])
    expect(blocks[0]).toEqual({ kind: 'heading', level: 4, inline: [{ kind: 'text', text: 'What it is' }] })
    expect(blocks[1]).toEqual({ kind: 'paragraph', inline: [{ kind: 'text', text: 'A function that adds VAT.' }] })
    expect(blocks[2]).toMatchObject({ ordered: false, items: [[{ text: 'one' }], [{ text: 'two' }]] })
    expect(blocks[3]).toMatchObject({ ordered: true })
    expect(blocks[4]).toEqual({ kind: 'code', text: 'const a = 1' })
  })
})
