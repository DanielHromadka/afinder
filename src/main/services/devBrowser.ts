// Dev mode's browser: the page itself is an iframe in the renderer, allowed by the CSP for localhost only. Main
// helps with what the page cannot do: finding dev servers that listen locally, and taking a screenshot of the
// frame's area for an agent (a cross-origin frame cannot be read from the page).

import { promises as fs } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { BrowserWindow, shell, type WebContents } from 'electron'
import { devUrl } from '@shared/devBrowser'
import { t } from '@shared/i18n'
import * as files from './fileSystem'
import * as vfs from './vfs'

/** Ports dev servers usually take: Next/CRA/Express, Angular, Astro, Flask, Vite, Django/http.server, misc. */
export const DEV_PORTS = [3000, 3001, 4173, 4200, 4321, 5000, 5173, 5174, 6006, 8000, 8080, 8081, 8888, 9000]
const PROBE_MS = 300

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    const done = (open: boolean): void => {
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(PROBE_MS, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** The usual dev server ports something listens on right now. */
export async function ports(): Promise<number[]> {
  const open = await Promise.all(DEV_PORTS.map(listening))
  return DEV_PORTS.filter((_, i) => open[i])
}

/**
 * Saves the window's area `rect` (CSS pixels of the page) as a PNG in <project>/.afinder/screens and returns
 * its path, for an agent to look at.
 */
export async function capture(sender: WebContents, project: unknown, rect: unknown): Promise<string> {
  const dir = files.validatePath(project)
  if (await vfs.isVirtual(dir)) throw new Error(t('dev.graph.localOnly'))
  const r = rect as Record<string, unknown> | null
  const nums = ['x', 'y', 'width', 'height'].map((k) => (typeof r?.[k] === 'number' && Number.isFinite(r[k] as number) ? (r[k] as number) : NaN))
  if (nums.some(Number.isNaN) || nums[2] < 1 || nums[3] < 1) throw new Error('Bad area.')
  const win = BrowserWindow.fromWebContents(sender)
  if (!win) throw new Error('No window.')
  // The page is zoomed by the UI scale; the capture takes window coordinates.
  const zoom = sender.getZoomFactor()
  const [x, y, width, height] = nums.map((n) => Math.round(n * zoom))
  const image = await sender.capturePage({ x, y, width, height })
  const folder = path.join(dir, '.afinder', 'screens')
  await fs.mkdir(folder, { recursive: true })
  // Screenshots are working material for agents, not part of the project's history.
  await fs.writeFile(path.join(folder, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => undefined)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const file = path.join(folder, `screen-${stamp}.png`)
  await fs.writeFile(file, image.toPNG())
  return file
}

/** Only what the browser itself may show (a local dev server) goes to the system browser. */
export async function openExternal(url: unknown): Promise<void> {
  const safe = typeof url === 'string' ? devUrl(url) : null
  if (!safe) throw new Error('Not a local address.')
  await shell.openExternal(safe)
}
