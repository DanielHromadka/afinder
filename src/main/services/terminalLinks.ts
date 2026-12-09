// Links in terminal output: which of the paths an agent printed exist (relative to the session's folder), and
// opening a file in the system's web browser or a web address. Paths are resolved here, never by a shell.

import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app, shell } from 'electron'
import type { FileEntry } from '@shared/types'
import { toEntry } from './entries'
import { validatePath } from './fileSystem'

const MAX_CANDIDATES = 40

/** The path a link stands for: ~ expanded, file:// URLs read, relative ones from the folder. */
function toPath(cwd: string, text: string): string | null {
  if (text.length > 1024 || text.includes('\0')) return null
  if (/^file:\/\//i.test(text)) {
    try {
      return fileURLToPath(text)
    } catch {
      return null
    }
  }
  if (text === '~' || text.startsWith('~/') || text.startsWith('~\\')) return path.join(os.homedir(), text.slice(1))
  return path.resolve(cwd, text)
}

/** For each link text: the file or folder it names, or null when nothing is there. */
export async function resolve(cwdInput: unknown, texts: unknown): Promise<(FileEntry | null)[]> {
  const cwd = validatePath(cwdInput)
  if (!Array.isArray(texts)) throw new Error('Bad links.')
  return Promise.all(
    texts.slice(0, MAX_CANDIDATES).map(async (text) => {
      const p = typeof text === 'string' ? toPath(cwd, text) : null
      if (!p) return null
      const parent = path.dirname(p)
      return parent === p ? null : toEntry(parent, path.basename(p)).catch(() => null)
    })
  )
}

/**
 * Opens a file in the default web browser rather than the default app for its type (an HTML report, an SVG,
 * a PDF). macOS and Windows name the browser; elsewhere the default app opens it.
 */
export async function openInBrowser(input: unknown): Promise<void> {
  const file = validatePath(input)
  const url = pathToFileURL(file).href
  const browser = process.platform === 'linux' ? null : await app.getApplicationInfoForProtocol('https://').catch(() => null)
  if (!browser?.path) return shell.openExternal(url)
  const [cmd, args] = process.platform === 'darwin' ? ['open', ['-a', browser.path, file]] : [browser.path, [url]]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/** Opens an http(s) address from terminal output in the system browser. */
export async function openUrl(input: unknown): Promise<void> {
  if (typeof input !== 'string' || input.length > 4000) throw new Error('Not a web address.')
  const url = new URL(input)
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) throw new Error('Not a web address.')
  await shell.openExternal(url.href)
}
