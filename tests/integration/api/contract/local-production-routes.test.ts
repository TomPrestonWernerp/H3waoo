import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'
import { buildMockRequest } from '../../../helpers/request'
const mocks = vi.hoisted(() => ({ authenticated: true, submit: vi.fn(), episode: vi.fn(), idle: vi.fn(), readPlan: vi.fn(), savePlan: vi.fn(), overview: vi.fn(), editor: vi.fn() }))
vi.mock('@/lib/api-auth', () => ({ requireProjectAuthLight: async () => mocks.authenticated ? { session: { user: { id: 'user-1' } } } : NextResponse.json({ error: 'unauthorized' }, { status: 401 }), isErrorResponse: (value: unknown) => value instanceof Response }))
vi.mock('@/lib/task/submitter', () => ({ submitTask: mocks.submit }))
vi.mock('@/lib/local-production/service', () => ({ requireLocalEpisode: mocks.episode, assertEpisodeIdle: mocks.idle, readLocalPlan: mocks.readPlan, saveLocalPlan: mocks.savePlan, getLocalOverview: mocks.overview, uploadLocalReference: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { videoEditorProject: { findUnique: mocks.editor, findFirst: mocks.editor } } }))
vi.mock('@/lib/task/publisher', () => ({ publishTaskEvent: vi.fn(), publishTaskStreamEvent: vi.fn() }))
vi.mock('@/lib/cos', () => ({ getSignedUrl: (key: string) => `/api/files/${key}` }))
import { POST, PUT, GET } from '@/app/api/novel-promotion/[projectId]/local-production/route'
import { POST as renderPost } from '@/app/api/novel-promotion/[projectId]/editor/render/route'
import { GET as editorGet, DELETE as editorDelete } from '@/app/api/novel-promotion/[projectId]/editor/route'
import { ApiError } from '@/lib/api-errors'
const context = { params: Promise.resolve({ projectId: 'project-1' }) }
const request = (body: Record<string, unknown>, method: 'POST' | 'PUT' = 'POST') => buildMockRequest({ path: '/api/novel-promotion/project-1/local-production', method, body: { locale: 'zh', ...body } })
describe('local production route authorization and payloads', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.authenticated = true; mocks.episode.mockResolvedValue({ novelText: '正文' }); mocks.submit.mockResolvedValue({ taskId: 'task-1', async: true }) })
  it('unauthenticated request -> returns 401 without submitting tasks', async () => {
    mocks.authenticated = false
    expect((await POST(request({}), context)).status).toBe(401)
    expect(mocks.submit.mock.calls).toEqual([])
  })
  it('two episodes -> enqueues one free local task per distinct episode', async () => {
    const response = await POST(request({ operation: 'episode', quality: 'quality', episodeIds: ['e1', 'e2', 'e1'] }), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ tasks: [{ taskId: 'task-1', async: true }, { taskId: 'task-1', async: true }], total: 2 })
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({ type: 'local_production', episodeId: 'e1', payload: { operation: 'episode', quality: 'quality' }, billingInfo: { billable: false }, maxAttempts: 1 }))
    expect(mocks.episode).toHaveBeenCalledWith('project-1', 'e2')
  })
  it('invalid quality -> fails before enqueueing a batch', async () => {
    expect((await POST(request({ operation: 'episode', quality: 'turbo', episodeIds: ['e1'] }), context)).status).toBe(400)
    expect(mocks.submit.mock.calls).toEqual([])
  })
  it('second episode belongs to another project -> rejects the whole batch without partial submission', async () => {
    mocks.episode.mockImplementation(async (_projectId: string, episodeId: string) => { if (episodeId === 'foreign') throw new ApiError('NOT_FOUND'); return { novelText: '正文' } })
    const response = await POST(request({ operation: 'episode', quality: 'quality', episodeIds: ['e1', 'foreign'] }), context)
    expect(response.status).toBe(404)
    expect(mocks.submit.mock.calls).toEqual([])
  })
  it('PUT plan -> forwards the selected episode and edited plan', async () => {
    const plan = { title: 'edited' }
    mocks.savePlan.mockResolvedValue(plan)
    const response = await PUT(request({ episodeId: 'e1', plan }, 'PUT'), context)
    expect(response.status).toBe(200)
    expect(mocks.savePlan).toHaveBeenCalledWith('project-1', 'e1', plan)
  })
  it('GET overview -> returns authenticated project production state', async () => {
    mocks.overview.mockResolvedValue({ episodes: [{ id: 'e1' }] })
    const response = await GET(buildMockRequest({ path: '/api/novel-promotion/project-1/local-production', method: 'GET' }), context)
    expect(response.status).toBe(200)
    expect(mocks.overview).toHaveBeenCalledWith('project-1')
  })
  it('saved editor -> enqueues a local render using episode ownership', async () => {
    mocks.editor.mockResolvedValue({ id: 'editor-1' })
    const response = await renderPost(request({ episodeId: 'e1' }), context)
    expect(response.status).toBe(200)
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({ type: 'local_production', episodeId: 'e1', payload: { operation: 'render', quality: 'quality' } }))
  })
  it('read or delete an episode from another project -> rejects before touching its editor', async () => {
    mocks.episode.mockRejectedValue(new ApiError('NOT_FOUND'))
    const request = buildMockRequest({ path: '/api/novel-promotion/project-1/editor?episodeId=foreign', method: 'GET' })
    expect((await editorGet(request, context)).status).toBe(404)
    expect((await editorDelete(request, context)).status).toBe(404)
    expect(mocks.editor).not.toHaveBeenCalled()
  })
})
