import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, writeFile, access } from 'node:fs/promises'
import path from 'node:path'
import { hostname } from 'node:os'
import { withLocalGpu } from '@/lib/local-production/gpu-lock'

afterEach(() => { delete process.env.LOCAL_PRODUCTION_ROOT })
describe('local GPU lock recovery', () => {
  it('container restarts with a reused PID -> removes the stale lock and runs the job', async () => {
    const root = await mkdtemp(path.join(process.cwd(), 'runtime', 'test-gpu-'))
    process.env.LOCAL_PRODUCTION_ROOT = root
    await writeFile(path.join(root, 'gpu.lock'), JSON.stringify({ pid: process.pid, token: 'old', processStartedAt: 0,host:hostname() }))
    const result = await withLocalGpu(new AbortController().signal, async () => {}, async () => 'actual work completed')
    expect(result).toBe('actual work completed')
    await expect(access(path.join(root, 'gpu.lock'))).rejects.toHaveProperty('code', 'ENOENT')
  })
  it('job fails -> releases its GPU lock and preserves the failure', async () => {
    const root = await mkdtemp(path.join(process.cwd(), 'runtime', 'test-gpu-'))
    process.env.LOCAL_PRODUCTION_ROOT = root
    await expect(withLocalGpu(new AbortController().signal, async () => {}, async () => { throw new Error('CUDA failure') })).rejects.toThrow('CUDA failure')
    await expect(access(path.join(root, 'gpu.lock'))).rejects.toHaveProperty('code', 'ENOENT')
  })
  it('live foreign Docker lease -> never deletes it by probing its PID on Windows', async () => {
    const root=await mkdtemp(path.join(process.cwd(),'runtime','test-gpu-'))
    process.env.LOCAL_PRODUCTION_ROOT=root
    const file=path.join(root,'gpu.lock')
    await writeFile(file,JSON.stringify({pid:2147483647,token:'docker-live',host:'other-container',expiresAt:Date.now()+120000}))
    await expect(withLocalGpu(AbortSignal.timeout(40),async()=>{},async()=> 'must not execute')).rejects.toThrow()
    expect(JSON.parse(await (await import('node:fs/promises')).readFile(file,'utf8')).token).toBe('docker-live')
  })
})
