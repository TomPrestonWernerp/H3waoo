import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { localConfig } from './config'

const processStartedAt = Math.round((Date.now() - process.uptime() * 1000) / 1000)

function isMissing(error: unknown): boolean { return error instanceof Error && 'code' in error && error.code === 'ENOENT' }
export async function withLocalGpu<T>(signal: AbortSignal, checkpoint: () => Promise<void>, action: () => Promise<T>): Promise<T> {
  const root = localConfig().root
  await mkdir(root, { recursive: true })
  const file = path.join(root, 'gpu.lock')
  const token = randomUUID()
  while (true) {
    signal.throwIfAborted()
    await checkpoint()
    try {
      const handle = await open(file, 'wx')
      try { await handle.writeFile(JSON.stringify({ pid: process.pid, token, processStartedAt })) } finally { await handle.close() }
      break
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error
      try {
        const owner = JSON.parse(await readFile(file, 'utf8')) as { pid: number; token: string; processStartedAt?: number }
        if (!Number.isInteger(owner.pid) || typeof owner.token !== 'string') throw new Error('Invalid GPU lock; inspect data/local-production/gpu.lock')
        if (owner.pid === process.pid && owner.processStartedAt !== processStartedAt) {
          await unlink(file)
          continue
        }
        try { process.kill(owner.pid, 0) } catch (processError) {
          if (processError instanceof Error && 'code' in processError && processError.code === 'ESRCH') {
            await unlink(file)
            continue
          }
          throw processError
        }
      } catch (readError) { if (!isMissing(readError)) throw readError }
      await new Promise<void>((resolve) => setTimeout(resolve, 2000))
    }
  }
  try { return await action() } finally {
    const owner = JSON.parse(await readFile(file, 'utf8')) as { token: string }
    if (owner.token !== token) throw new Error('GPU lock ownership changed unexpectedly')
    await unlink(file)
  }
}
