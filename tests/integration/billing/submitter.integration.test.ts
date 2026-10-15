import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiError } from '@/lib/api-errors'
import { buildDefaultTaskBillingInfo } from '@/lib/billing/task-policy'
import { submitTask } from '@/lib/task/submitter'
import { TASK_TYPE } from '@/lib/task/types'
import { prisma } from '../../helpers/prisma'
import { resetBillingState } from '../../helpers/db-reset'
import { createTestUser, seedBalance } from '../../helpers/billing-fixtures'
import { addTaskJob } from '@/lib/task/queues'
import { listRunEventsAfterSeq } from '@/lib/run-runtime/service'

vi.mock('@/lib/task/queues', () => ({
  addTaskJob: vi.fn(async () => ({ id: 'mock-job' })),
}))

vi.mock('@/lib/task/publisher', () => ({
  publishTaskEvent: vi.fn(async () => ({})),
}))

describe('billing/submitter integration', () => {
  beforeEach(async () => {
    await resetBillingState()
    process.env.BILLING_MODE = 'ENFORCE'
  })
  it('local job with one attempt -> disables implicit BullMQ resubmission', async () => {
    const user = await createTestUser()
    const result = await submitTask({ userId: user.id, locale: 'zh', projectId: 'local-project', type: TASK_TYPE.LOCAL_PRODUCTION, targetType: 'NovelPromotionEpisode', targetId: 'episode-1', payload: { operation: 'plan', quality: 'quality' }, maxAttempts: 1, billingInfo: { billable: false } })
    expect(result.success).toBe(true)
    expect(addTaskJob).toHaveBeenCalledWith(expect.objectContaining({ taskId: result.taskId, type: 'local_production' }), { priority: 0, attempts: 1 })
    expect((await prisma.task.findUnique({ where: { id: result.taskId } }))?.maxAttempts).toBe(1)
  })

  it('billing OFF and story model absent -> submits without billing metadata instead of hanging before enqueue', async () => {
    process.env.BILLING_MODE = 'OFF'
    const user = await createTestUser()
    const result = await submitTask({ userId: user.id, locale: 'zh', projectId: 'local-project', type: TASK_TYPE.STORY_TO_SCRIPT_RUN, targetType: 'NovelPromotionEpisode', targetId: 'episode-1', payload: { content: '本地小说' } })
    const task = await prisma.task.findUnique({ where: { id: result.taskId } })
    expect(task?.billingInfo).toEqual({ billable: false, source: 'task', status: 'skipped' })
    expect(addTaskJob).toHaveBeenCalledWith(expect.objectContaining({ taskId: result.taskId, billingInfo: { billable: false, source: 'task', status: 'skipped' } }), expect.objectContaining({ priority: 0 }))
  })

  it('billing ENFORCE and model absent -> rejects before creating an orphan queued run', async () => {
    const user = await createTestUser()
    await expect(submitTask({ userId: user.id, locale: 'zh', projectId: 'local-project', type: TASK_TYPE.STORY_TO_SCRIPT_RUN, targetType: 'NovelPromotionEpisode', targetId: 'episode-1', payload: { content: '小说' } })).rejects.toThrow('missing server-generated billingInfo')
    expect(await prisma.graphRun.count({ where: { userId: user.id } })).toBe(0)
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0)
  })

  it('old queued graph belongs to a failed task -> polling publishes its actual failure once and stops recovery', async () => {
    process.env.BILLING_MODE = 'OFF'
    const user = await createTestUser()
    const result = await submitTask({ userId: user.id, locale: 'zh', projectId: 'local-project', type: TASK_TYPE.STORY_TO_SCRIPT_RUN, targetType: 'NovelPromotionEpisode', targetId: 'episode-1', payload: { content: '小说' } })
    const run = await prisma.graphRun.findFirstOrThrow({ where: { taskId: result.taskId } })
    await prisma.task.update({ where: { id: result.taskId }, data: { status: 'failed', errorCode: 'INVALID_PARAMS', errorMessage: 'missing server-generated billingInfo' } })
    const events = await listRunEventsAfterSeq({ runId: run.id, userId: user.id })
    expect(events.map((event) => [event.eventType, event.payload])).toEqual([['run.error', { message: 'missing server-generated billingInfo', errorCode: 'INVALID_PARAMS', source: 'task-terminal-reconciliation' }]])
    await listRunEventsAfterSeq({ runId: run.id, userId: user.id })
    expect(await prisma.graphEvent.count({ where: { runId: run.id } })).toBe(1)
    expect((await prisma.graphRun.findUnique({ where: { id: run.id } }))?.status).toBe('failed')
  })

  it('builds billing info server-side for billable task submission', async () => {
    const user = await createTestUser()
    await seedBalance(user.id, 10)

    const result = await submitTask({
      userId: user.id,
      locale: 'en',
      projectId: 'project-a',
      type: TASK_TYPE.VOICE_LINE,
      targetType: 'VoiceLine',
      targetId: 'line-a',
      payload: { maxSeconds: 5 },
    })

    expect(result.success).toBe(true)
    const task = await prisma.task.findUnique({ where: { id: result.taskId } })
    expect(task).toBeTruthy()
    const billing = task?.billingInfo as { billable?: boolean; source?: string } | null
    expect(billing?.billable).toBe(true)
    expect(billing?.source).toBe('task')
  })

  it('marks task as failed when balance is insufficient', async () => {
    const user = await createTestUser()
    await seedBalance(user.id, 0)

    const billingInfo = buildDefaultTaskBillingInfo(TASK_TYPE.VOICE_LINE, { maxSeconds: 10 })
    expect(billingInfo?.billable).toBe(true)

    await expect(
      submitTask({
        userId: user.id,
        locale: 'en',
        projectId: 'project-b',
        type: TASK_TYPE.VOICE_LINE,
        targetType: 'VoiceLine',
        targetId: 'line-b',
        payload: { maxSeconds: 10 },
        billingInfo,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' } satisfies Pick<ApiError, 'code'>)

    const task = await prisma.task.findFirst({
      where: {
        userId: user.id,
        type: TASK_TYPE.VOICE_LINE,
      },
      orderBy: { createdAt: 'desc' },
    })

    expect(task).toBeTruthy()
    expect(task?.status).toBe('failed')
    expect(task?.errorCode).toBe('INSUFFICIENT_BALANCE')
  })
})
