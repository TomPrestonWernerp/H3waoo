import type { Job } from 'bullmq'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TASK_TYPE, type TaskJobData } from '@/lib/task/types'

const prismaMock = vi.hoisted(() => ({
  project: { findUnique: vi.fn() },
  novelPromotionProject: { findUnique: vi.fn() },
  novelPromotionEpisode: { findUnique: vi.fn() },
  novelPromotionClip: {
    deleteMany: vi.fn(async () => ({})),
    create: vi.fn(async () => ({ id: 'clip-row-1' })),
  },
}))

const llmMock = vi.hoisted(() => ({
  chatCompletion: vi.fn(async (..._args: unknown[]) => ({ id: 'completion-1' })),
  getCompletionContent: vi.fn(),
}))

const workerMock = vi.hoisted(() => ({
  reportTaskProgress: vi.fn(async () => undefined),
  assertTaskActive: vi.fn(async () => undefined),
}))

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/llm-client', () => llmMock)
vi.mock('@/lib/llm-observe/internal-stream-context', () => ({
  withInternalLLMStreamCallbacks: vi.fn(async (_callbacks: unknown, fn: () => Promise<unknown>) => await fn()),
}))
vi.mock('@/lib/constants', () => ({
  buildCharactersIntroduction: vi.fn(() => 'characters-introduction'),
}))
vi.mock('@/lib/workers/shared', () => ({ reportTaskProgress: workerMock.reportTaskProgress }))
vi.mock('@/lib/workers/utils', () => ({ assertTaskActive: workerMock.assertTaskActive }))
vi.mock('@/lib/workers/handlers/llm-stream', () => ({
  createWorkerLLMStreamContext: vi.fn(() => ({ streamRunId: 'run-1', nextSeqByStepLane: {} })),
  createWorkerLLMStreamCallbacks: vi.fn(() => ({
    onStage: vi.fn(),
    onChunk: vi.fn(),
    onComplete: vi.fn(),
    onError: vi.fn(),
    flush: vi.fn(async () => undefined),
  })),
}))
vi.mock('@/lib/prompt-i18n', () => ({
  PROMPT_IDS: { NP_AGENT_CLIP: 'np_agent_clip' },
  buildPrompt: vi.fn(() => 'clip-split-prompt'),
}))

import { handleClipsBuildTask } from '@/lib/workers/handlers/clips-build'

function buildJob(payload: Record<string, unknown>, episodeId: string | null = 'episode-1'): Job<TaskJobData> {
  return {
    data: {
      taskId: 'task-clips-build-1',
      type: TASK_TYPE.CLIPS_BUILD,
      locale: 'zh',
      projectId: 'project-1',
      episodeId,
      targetType: 'NovelPromotionEpisode',
      targetId: 'episode-1',
      payload,
      userId: 'user-1',
    },
  } as unknown as Job<TaskJobData>
}

describe('worker clips-build behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    prismaMock.project.findUnique.mockResolvedValue({ id: 'project-1', mode: 'novel-promotion' })

    prismaMock.novelPromotionProject.findUnique.mockResolvedValue({
      id: 'np-project-1',
      analysisModel: 'llm::analysis-1',
      characters: [{ id: 'char-1', name: 'Hero' }],
      locations: [{ id: 'loc-1', name: 'Old Town' }],
    })

    prismaMock.novelPromotionEpisode.findUnique.mockResolvedValue({
      id: 'episode-1',
      name: '第一集',
      novelPromotionProjectId: 'np-project-1',
      novelText: 'START one END',
    })

    llmMock.getCompletionContent.mockReturnValue(
      JSON.stringify([
        {
          end_segment: 1,
          summary: 'first clip',
          location: 'Old Town',
          characters: ['Hero'],
        },
      ]),
    )
  })

  it('missing episodeId -> explicit error', async () => {
    const job = buildJob({}, null)
    await expect(handleClipsBuildTask(job)).rejects.toThrow('episodeId is required')
  })

  it('success path -> creates clip row with concrete boundaries and characters payload', async () => {
    const job = buildJob({ episodeId: 'episode-1' })
    const result = await handleClipsBuildTask(job)

    expect(result).toEqual({
      episodeId: 'episode-1',
      count: 1,
    })

    expect(prismaMock.novelPromotionClip.create).toHaveBeenCalledWith({
      data: {
        episodeId: 'episode-1',
        startText: 'START one END',
        endText: 'START one END',
        summary: 'first clip',
        location: 'Old Town',
        characters: JSON.stringify(['Hero']),
        content: 'START one END',
      },
      select: { id: true },
    })
  })

  it('AI cut number is outside source -> explicit validation error without deleting existing clips', async () => {
    llmMock.getCompletionContent.mockReturnValue(
      JSON.stringify([
        {
          end_segment: 99,
          summary: 'bad clip',
        },
      ]),
    )

    const job = buildJob({ episodeId: 'episode-1' })
    await expect(handleClipsBuildTask(job)).rejects.toThrow('invalid_or_overlapping_end_segment')
    expect(prismaMock.novelPromotionClip.deleteMany.mock.calls).toEqual([])
    expect(prismaMock.novelPromotionClip.create.mock.calls).toEqual([])
  })

  it('overlapping boundaries -> corrective retry names the overlap and only validated original text is persisted', async () => {
    const novelText = '林浩走到门前。\n陈默让大家堵门。\n阿杰看向窗外。'
    prismaMock.novelPromotionEpisode.findUnique.mockResolvedValue({ id: 'episode-1', novelPromotionProjectId: 'np-project-1', novelText })
    llmMock.getCompletionContent
      .mockReturnValueOnce(JSON.stringify([
        { end_segment: 2 },
        { end_segment: 2 },
      ]))
      .mockReturnValueOnce(JSON.stringify([{ end_segment: 3, summary: '大家堵门' }]))
    expect(await handleClipsBuildTask(buildJob({}))).toEqual({ episodeId: 'episode-1', count: 1 })
    const messages = llmMock.chatCompletion.mock.calls[1][2] as Array<{ role: string; content: string }>
    expect(messages[0].content).toContain('"reason":"invalid_or_overlapping_end_segment"')
    expect(messages[0].content).toContain('"clipId":"clip_2"')
    expect(prismaMock.novelPromotionClip.create).toHaveBeenCalledWith({
      data: { episodeId: 'episode-1', startText: '林浩走到门前。', endText: '阿杰看向窗外。', summary: '大家堵门', location: null, characters: null, content: novelText },
      select: { id: true },
    })
  })
})
