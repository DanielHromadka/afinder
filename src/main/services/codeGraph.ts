// Dev mode's code graph: each analysis forks its own short-lived worker (workers/codeGraphWorker.ts), so the
// TypeScript parser never loads in main and its memory is gone with the process. One analysis per project
// at a time; a second request for the same root shares the first.

import { utilityProcess } from 'electron'
import workerPath from '../../workers/codeGraphWorker?modulePath'
import type { CodeGraph } from '@shared/codeGraph'
import { t } from '@shared/i18n'
import * as files from './fileSystem'
import * as vfs from './vfs'

const TIMEOUT_MS = 120_000
const running = new Map<string, Promise<CodeGraph>>()

export async function analyze(root: unknown): Promise<CodeGraph> {
  const dir = files.validatePath(root)
  // The worker reads the disk itself: archives and remote folders have no local files to read.
  if (await vfs.isVirtual(dir)) throw new Error(t('dev.graph.localOnly'))
  const pending = running.get(dir)
  if (pending) return pending
  const job = new Promise<CodeGraph>((resolve, reject) => {
    const w = utilityProcess.fork(workerPath, [], { serviceName: 'aFinder code graph' })
    const timer = setTimeout(() => {
      w.kill()
      reject(new Error(t('dev.graph.timeout')))
    }, TIMEOUT_MS)
    w.on('message', (m: { graph?: CodeGraph; error?: string }) => {
      clearTimeout(timer)
      w.kill()
      if (m.graph) resolve(m.graph)
      else reject(new Error(m.error ?? t('dev.graph.failed')))
    })
    w.on('exit', () => {
      clearTimeout(timer)
      reject(new Error(t('dev.graph.failed')))
    })
    w.postMessage({ root: dir })
  })
  running.set(dir, job)
  try {
    return await job
  } finally {
    running.delete(dir)
  }
}
