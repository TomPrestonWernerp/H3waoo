import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'
import { buildMockRequest } from '../../../helpers/request'
import { editorProject } from '../../../helpers/fakes/editor'
const mocks = vi.hoisted(() => ({ authenticated: true, episode: vi.fn(), submit: vi.fn(), assets: vi.fn(), importMedia: vi.fn(), idle: vi.fn(), episodeFind: vi.fn(), save: vi.fn() }))
vi.mock('@/lib/api-auth', () => ({ requireProjectAuthLight: async () => mocks.authenticated ? { session: { user: { id: 'user-1' } } } : NextResponse.json({}, { status: 401 }), isErrorResponse: (value: unknown) => value instanceof Response }))
vi.mock('@/lib/local-production/service', () => ({ requireLocalEpisode: mocks.episode, assertEpisodeIdle: mocks.idle }))
vi.mock('@/lib/prisma', () => ({ prisma: { novelPromotionEpisode: { findFirst: mocks.episodeFind }, videoEditorProject: { upsert: mocks.save } } }))
vi.mock('@/lib/local-production/editor-assets', () => ({ editorAssets: mocks.assets, importEditorMedia: mocks.importMedia }))
vi.mock('@/lib/task/submitter', () => ({ submitTask: mocks.submit }))
import { POST } from '@/app/api/novel-promotion/[projectId]/editor/ai/route'
import { GET as mediaGet, POST as mediaPost } from '@/app/api/novel-promotion/[projectId]/editor/media/route'
import { ApiError } from '@/lib/api-errors'
import { PUT as saveEditor } from '@/app/api/novel-promotion/[projectId]/editor/route'
const context = { params: Promise.resolve({ projectId: 'project-1' }) }
const request = (changes: Record<string, unknown> = {}) => buildMockRequest({ path: '/api/novel-promotion/project-1/editor/ai', method: 'POST', body: { episodeId: 'episode-1', project: editorProject(), locale: 'zh', instruction: '保留完整台词', allowTrim: false, ...changes } })
describe('AI editor routes', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.authenticated = true; mocks.episode.mockResolvedValue({ id: 'episode-1' }); mocks.submit.mockResolvedValue({ taskId: 'ai-1' }) })
  it('unauthenticated AI request -> returns 401 without queueing', async () => {
    mocks.authenticated = false
    expect((await POST(request(), context)).status).toBe(401)
    expect(mocks.submit.mock.calls).toEqual([])
  })
  it('valid timeline -> queues a free local edit snapshot without saving over the original', async () => {
    expect((await POST(request(), context)).status).toBe(200)
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({ type: 'local_production', maxAttempts: 1, billingInfo: { billable: false }, payload: { operation: 'edit', quality: 'quality', instruction: '保留完整台词', allowTrim: false, project: editorProject() } }))
  })
  it('foreign episode -> rejects the task before enqueueing', async () => {
    mocks.episode.mockRejectedValue(new ApiError('NOT_FOUND'))
    expect((await POST(request(), context)).status).toBe(404)
    expect(mocks.submit.mock.calls).toEqual([])
  })
  it('empty timeline or missing trim permission -> rejects invalid input', async () => {
    expect((await POST(request({ project: { ...editorProject(), timeline: [] } }), context)).status).toBe(400)
    expect((await POST(request({ allowTrim: undefined }), context)).status).toBe(400)
    expect(mocks.submit.mock.calls).toEqual([])
  })
  it('media list -> uses the authenticated episode scope', async () => {
    mocks.assets.mockResolvedValue([{ id: 'panel-1', kind: 'video' }])
    const response = await mediaGet(buildMockRequest({ path: '/api/novel-promotion/project-1/editor/media?episodeId=episode-1', method: 'GET' }), context)
    expect(response.status).toBe(200)
    expect(mocks.assets.mock.calls[0]).toEqual(['project-1', 'episode-1'])
    expect(mocks.episode.mock.calls[0]).toEqual(['project-1', 'episode-1'])
  })
  it('media upload without authentication -> rejects before reading the body', async () => {
    mocks.authenticated = false
    expect((await mediaPost(request(), context)).status).toBe(401)
    expect(mocks.importMedia.mock.calls).toEqual([])
  })
  it('valid edited timeline -> persists validated data and invalidates the previous export link', async () => {
    mocks.episodeFind.mockResolvedValue({ id: 'episode-1' }); mocks.save.mockResolvedValue({ id: 'editor-1' })
    const response = await saveEditor(buildMockRequest({ path: '/api/novel-promotion/project-1/editor', method: 'PUT', body: { episodeId: 'episode-1', projectData: editorProject() } }), context)
    expect(response.status).toBe(200)
    expect(mocks.save.mock.calls[0][0].update).toMatchObject({ projectData: JSON.stringify(editorProject()), renderStatus: 'pending', outputUrl: null })
    expect(mocks.idle.mock.calls[0]).toEqual(['project-1', 'episode-1'])
  })
  it('edited duration exceeds source -> rejects the save without changing the database', async () => {
    mocks.episodeFind.mockResolvedValue({ id: 'episode-1' })
    const project = editorProject(); project.timeline[0].durationInFrames = 121
    const response = await saveEditor(buildMockRequest({ path: '/api/novel-promotion/project-1/editor', method: 'PUT', body: { episodeId: 'episode-1', projectData: project } }), context)
    expect(response.status).toBe(400)
    expect(mocks.save.mock.calls).toEqual([])
  })
})
