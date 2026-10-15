import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { hostname } from 'node:os'
import { writeJson } from './storage'
import { localConfig } from './config'

const processStartedAt = Math.round((Date.now() - process.uptime() * 1000) / 1000)
const host = hostname()
const leaseMs = 120_000
type Owner = { pid:number; token:string; processStartedAt?:number; host?:string; expiresAt?:number }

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
      try { await handle.writeFile(JSON.stringify({ pid: process.pid, token, processStartedAt, host, expiresAt:Date.now()+leaseMs })) } finally { await handle.close() }
      break
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error
      try {
        const owner = JSON.parse(await readFile(file, 'utf8')) as Owner
        if (!Number.isInteger(owner.pid) || typeof owner.token !== 'string') throw new Error('Invalid GPU lock; inspect data/local-production/gpu.lock')
        // Docker and Windows have different PID namespaces. A foreign live PID
        // must never be mistaken for a dead local process.
        if(owner.host!==host){
          if(owner.host&&typeof owner.expiresAt==='number'&&owner.expiresAt<Date.now()){
            const current=JSON.parse(await readFile(file,'utf8')) as Owner
            if(current.token===owner.token&&current.expiresAt===owner.expiresAt)await unlink(file)
            continue
          }
          await new Promise<void>(resolve=>setTimeout(resolve,2000))
          continue
        }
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
  let renewal=Promise.resolve()
  let renewalError:unknown
  const timer=setInterval(()=>{
    renewal=renewal.then(async()=>{
      const owner=JSON.parse(await readFile(file,'utf8')) as Owner
      if(owner.token!==token)throw new Error('GPU lock ownership changed unexpectedly')
      await writeJson(file,{...owner,expiresAt:Date.now()+leaseMs})
    }).catch(error=>{renewalError=error})
  },10_000)
  timer.unref()
  try { return await action() } finally {
    clearInterval(timer)
    await renewal
    const owner = JSON.parse(await readFile(file, 'utf8')) as { token: string }
    if (owner.token !== token) throw new Error('GPU lock ownership changed unexpectedly')
    await unlink(file)
    if(renewalError)throw renewalError
  }
}
