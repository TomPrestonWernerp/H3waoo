import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { runComfy } from '@/lib/local-production/comfy'
import { withRuntimeRelease } from '@/lib/local-production/runtime'
import { sampleContext } from '../../helpers/fakes/local-production'
vi.mock('undici', async (importOriginal) => ({ ...await importOriginal<typeof import('undici')>(), fetch: (input: string, init?: RequestInit) => globalThis.fetch(input, init) }))

afterEach(() => vi.unstubAllGlobals())
describe('local runtime recovery regressions', () => {
  it('job completes between history and queue reads -> fetches completed output without resubmitting', async () => {
    const root = await mkdtemp(path.join(process.cwd(), 'runtime', 'test-comfy-'))
    let promptId = ''
    let historyReads = 0
    let submissions = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input)
      if (url.pathname === '/prompt') { submissions++; promptId = (JSON.parse(String(init?.body)) as { prompt_id: string }).prompt_id; return Response.json({ prompt_id: promptId }) }
      if (url.pathname.startsWith('/history/')) {
        historyReads++
        return Response.json(historyReads === 1 ? {} : { [promptId]: { status: { completed: true, status_str: 'success' }, outputs: { '13': { images: [{ filename: 'image.png', subfolder: '', type: 'output' }] } } } })
      }
      if (url.pathname === '/queue') return Response.json({ queue_running: [], queue_pending: [] })
      if (url.pathname === '/view') return new Response('completed bytes')
      throw new Error(`Unexpected request: ${url}`)
    }))
    const destination = path.join(root, 'image.png')
    await runComfy({ graph: { '13': { class_type: 'SaveImage', inputs: {} } }, outputNode: '13', kind: 'image', destination, context: sampleContext(), saveExecution: async () => {} })
    expect(await readFile(destination, 'utf8')).toBe('completed bytes')
    expect(submissions).toBe(1)
    expect(historyReads).toBe(3)
  })
  it('generation and cleanup both fail -> retains the original error and its cause', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 422 })))
    const original = new Error('ComfyUI polling timed out')
    const result = withRuntimeRelease(async () => { throw original })
    await expect(result).rejects.toThrow('ComfyUI polling timed out; model cleanup also failed:')
    await expect(result).rejects.toHaveProperty('cause', original)
  })
})
