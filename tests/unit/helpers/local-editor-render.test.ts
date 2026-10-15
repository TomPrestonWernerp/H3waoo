import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sampleContext } from '../../helpers/fakes/local-production'
import { editorProject } from '../../helpers/fakes/editor'

const mocks = vi.hoisted(() => ({ editor: vi.fn(), update: vi.fn(), upload: vi.fn(), failure: false }))
vi.mock('@/lib/prisma', () => ({ prisma: { videoEditorProject: { findUnique: mocks.editor, update: mocks.update } } }))
vi.mock('@/lib/cos', () => ({ getSignedUrl: (key: string) => `/api/files/${key}`, uploadToCOS: mocks.upload }))
vi.mock('undici', async (importOriginal) => ({ ...await importOriginal<typeof import('undici')>(), fetch: (input: string, init?: RequestInit) => globalThis.fetch(input, init) }))
import { renderLocalEditor } from '@/lib/local-production/render-editor'

beforeEach(async () => {
  vi.clearAllMocks(); mocks.failure = false
  vi.stubEnv('LOCAL_PRODUCTION_ROOT', await mkdtemp(path.join(process.cwd(), 'runtime/test-editor-')))
  vi.stubEnv('LOCAL_RENDER_ORIGIN', 'http://127.0.0.1:13000')
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/render-editor')) {
      if (mocks.failure) return Response.json({ error: 'browser failed' }, { status: 422 })
      const body = JSON.parse(String(init?.body)) as { destination: string }
      await writeFile(body.destination, 'rendered mp4')
    }
    return Response.json({ stage: 'idle' })
  }))
  const project = editorProject()
  project.timeline[0].src = '/api/files/video/source.mp4'
  project.timeline[0].attachment = { audio: { src: '/api/files/voice/narration.wav', volume: 1 } }
  mocks.editor.mockResolvedValue({ id: 'editor-1', projectData: JSON.stringify(project) })
  mocks.upload.mockResolvedValue('video/export.mp4')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('local editor export', () => {
  it('Docker application -> sends host-reachable media URLs to the authenticated Windows renderer and publishes its result', async () => {
    const result = await renderLocalEditor(sampleContext())
    const request = vi.mocked(globalThis.fetch).mock.calls.find(([url]) => String(url).endsWith('/render-editor'))!
    const body = JSON.parse(String(request[1]?.body)) as { destination: string; props: { clips: Array<{ src: string; attachment: { audio: { src: string } } }> } }
    expect(body.props.clips[0].src).toBe('http://127.0.0.1:13000/api/files/video/source.mp4')
    expect(body.props.clips[0].attachment.audio.src).toBe('http://127.0.0.1:13000/api/files/voice/narration.wav')
    expect(JSON.parse(await readFile(path.join(path.dirname(body.destination), 'props.json'), 'utf8'))).toEqual(body.props)
    expect(result.outputUrl).toBe('video/export.mp4')
    expect(mocks.upload.mock.calls[0][0]).toEqual(Buffer.from('rendered mp4'))
    expect(mocks.update).toHaveBeenLastCalledWith({ where: { id: 'editor-1' }, data: { renderStatus: 'completed', outputUrl: 'video/export.mp4' } })
  })
  it('renderer rejects the export -> marks it failed without publishing an output', async () => {
    mocks.failure = true
    await expect(renderLocalEditor(sampleContext())).rejects.toThrow('browser failed')
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.update).toHaveBeenLastCalledWith({ where: { id: 'editor-1' }, data: { renderStatus: 'failed' } })
  })
})
