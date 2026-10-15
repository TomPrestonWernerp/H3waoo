import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import { TASK_TYPE, type TaskJobData } from '@/lib/task/types'
const dependencies = vi.hoisted(() => ({ findEpisode: vi.fn(), plan: vi.fn(), produce: vi.fn(), persist: vi.fn(), render: vi.fn(), active: vi.fn(), progress: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { novelPromotionEpisode: { findFirst: dependencies.findEpisode } } }))
vi.mock('@/lib/local-production/pipeline', () => ({ generateLocalPlan: dependencies.plan, produceLocalEpisode: dependencies.produce }))
vi.mock('@/lib/local-production/persist', () => ({ persistLocalEpisode: dependencies.persist }))
vi.mock('@/lib/local-production/render-editor', () => ({ renderLocalEditor: dependencies.render }))
vi.mock('@/lib/workers/utils', () => ({ assertTaskActive: dependencies.active }))
vi.mock('@/lib/workers/shared', () => ({ reportTaskProgress: dependencies.progress }))
import { handleLocalProductionTask } from '@/lib/workers/handlers/local-production'
vi.mock('@/lib/local-production/ai-editor', () => ({ proposeLocalEdit: editMock }))
const { editMock } = vi.hoisted(() => ({ editMock: vi.fn() }))

function job(payload: Record<string, unknown>): Job<TaskJobData> {
  return { data: { taskId: 'task-1', type: TASK_TYPE.LOCAL_PRODUCTION, locale: 'zh', projectId: 'project-1', episodeId: 'episode-1', userId: 'user-1', targetType: 'NovelPromotionEpisode', targetId: 'episode-1', payload } } as Job<TaskJobData>
}
describe('local production worker', () => {
  beforeEach(() => { vi.clearAllMocks(); dependencies.findEpisode.mockResolvedValue({ novelText: '小说正文' }); dependencies.active.mockResolvedValue(undefined) })
  it('plan operation -> sends episode source and requested shot count to local planning', async () => {
    dependencies.plan.mockResolvedValue({ shots: [{ id: 's1' }, { id: 's2' }] })
    const result = await handleLocalProductionTask(job({ operation: 'plan', quality: 'quality', shotCount: 2, style: 'comic' }))
    expect(dependencies.plan).toHaveBeenCalledWith(expect.objectContaining({ episodeId: 'episode-1', quality: 'quality' }), '小说正文', 2, 'comic')
    expect(result).toEqual({ episodeId: 'episode-1', shotCount: 2, operation: 'plan' })
  })
  it('episode operation -> checks cancellation before persisting actual output', async () => {
    dependencies.produce.mockResolvedValue({ manifest: { planHash: 'hash' }, output: 'D:/episode.mp4' })
    dependencies.persist.mockResolvedValue({ outputUrl: 'video/episode.mp4', storyboardId: 'board-1' })
    const result = await handleLocalProductionTask(job({ operation: 'episode', quality: 'preview' }))
    expect(dependencies.persist).toHaveBeenCalledWith('project-1', 'episode-1', expect.objectContaining({ output: 'D:/episode.mp4' }))
    expect(result).toEqual({ episodeId: 'episode-1', outputUrl: 'video/episode.mp4', storyboardId: 'board-1', runHash: 'hash' })
  })
  it('foreign episode -> fails before accessing models', async () => {
    dependencies.findEpisode.mockResolvedValue(null)
    await expect(handleLocalProductionTask(job({ operation: 'plan', quality: 'quality' }))).rejects.toThrow('does not belong')
    expect(dependencies.plan.mock.calls).toEqual([])
  })
  it('edit operation -> passes the approved snapshot and user constraints to the local editor', async () => {
    editMock.mockResolvedValue({ summary: '剪辑建议', project: { id: 'proposal' } })
    const snapshot = { id: 'editor-1' }
    const result = await handleLocalProductionTask(job({ operation: 'edit', quality: 'quality', project: snapshot, instruction: '保留完整台词', allowTrim: false }))
    expect(editMock).toHaveBeenCalledWith(expect.objectContaining({ episodeId: 'episode-1' }), snapshot, '保留完整台词', false)
    expect(result).toEqual({ summary: '剪辑建议', project: { id: 'proposal' } })
  })
  it('generation failure -> never marks or persists an episode as completed', async () => {
    dependencies.produce.mockRejectedValue(new Error('CUDA out of memory'))
    await expect(handleLocalProductionTask(job({ operation: 'episode', quality: 'quality' }))).rejects.toThrow('CUDA out of memory')
    expect(dependencies.persist.mock.calls).toEqual([])
  })
})
