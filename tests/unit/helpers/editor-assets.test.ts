import { mkdtemp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ boards: vi.fn(), voices: vi.fn(), upload: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { novelPromotionStoryboard: { findMany: mocks.boards }, novelPromotionVoiceLine: { findMany: mocks.voices } } }))
vi.mock('@/lib/cos', () => ({ getSignedUrl: (key: string) => `/api/files/${key}`, uploadToCOS: mocks.upload }))
vi.mock('undici', async (importOriginal) => ({ ...await importOriginal<typeof import('undici')>(), fetch: (input: string, init?: RequestInit) => globalThis.fetch(input, init) }))
import { editorAssets, importEditorMedia } from '@/lib/local-production/editor-assets'
beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('LOCAL_PRODUCTION_ROOT', await mkdtemp(path.join(process.cwd(), 'runtime/test-editor-assets-')))
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ duration: 5.25, width: 960, height: 544, hasVideo: true, hasAudio: true })))
  mocks.boards.mockResolvedValue([]); mocks.voices.mockResolvedValue([])
  mocks.upload.mockImplementation(async (_bytes: Buffer, key: string) => key)
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
describe('editor media library', () => {
  it('native H3 panel with a previously generated voice line -> keeps original audio without attaching duplicate dubbing', async () => {
    mocks.boards.mockResolvedValue([{ id: 'b1', panels: [{ id: 'p1', panelIndex: 0, duration: 5, videoUrl: 'video/native.mp4', videoGenerationMode: 'native-audio' }] }])
    mocks.voices.mockResolvedValue([{ id: 'v1', matchedPanelId: 'p1', audioUrl: 'voice/old.wav', content: '旧配音', audioDuration: 3200 }])
    const [asset] = await editorAssets('project-1', 'episode-1')
    expect(asset.src).toBe('/api/files/video/native.mp4')
    expect(asset.voice).toBeUndefined()
  })
  it('uploaded MP4 -> measures the actual media, uploads bytes and persists the import in the episode library', async () => {
    const asset = await importEditorMedia('project-1', 'episode-1', new File(['video data'], 'source.mp4'), 'video')
    expect(asset.duration).toBe(5.25)
    expect(asset.src).toMatch(/^\/api\/files\/video\/local\/project-1\/episode-1\/imports\/.+\.mp4$/)
    expect(mocks.upload.mock.calls[0][0]).toEqual(Buffer.from('video data'))
    const request = vi.mocked(globalThis.fetch).mock.calls[0]
    const source = JSON.parse(String(request[1]?.body)).source as string
    expect(await readFile(source, 'utf8')).toBe('video data')
    expect((await editorAssets('project-1', 'episode-1'))[0].id).toBe(asset.id)
  })
  it('mislabeled media with no video track -> rejects it without publishing an asset', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ duration: 3, hasVideo: false, hasAudio: true })))
    await expect(importEditorMedia('project-1', 'episode-1', new File(['audio'], 'fake.mp4'), 'video')).rejects.toThrow('有效媒体轨')
    expect(mocks.upload.mock.calls).toEqual([])
  })
  it('voices are in a different order -> binds narration by panel ID', async () => {
    mocks.boards.mockResolvedValue([{ id: 'b1', panels: [{ id: 'p1', panelIndex: 0, duration: 5, videoUrl: 'video/one.mp4', description: '第一个镜头' }, { id: 'p2', panelIndex: 1, duration: 6, videoUrl: 'video/two.mp4' }] }])
    mocks.voices.mockResolvedValue([{ id: 'v2', matchedPanelId: 'p2', audioUrl: 'voice/two.wav', content: '第二句', audioDuration: 2500 }, { id: 'v1', matchedPanelId: 'p1', audioUrl: 'voice/one.wav', content: '第一句', audioDuration: 3200 }])
    const assets = await editorAssets('project-1', 'episode-1')
    expect(assets[0].voice).toEqual({ id: 'v1', src: '/api/files/voice/one.wav', text: '第一句', duration: 3.2 })
    expect(assets[1].duration).toBe(6)
  })
})
