import type { Job } from 'bullmq'
import type { TaskJobData } from '@/lib/task/types'
import { prisma } from '@/lib/prisma'
import { generateLocalPlan, produceLocalEpisode } from '@/lib/local-production/pipeline'
import { persistLocalEpisode } from '@/lib/local-production/persist'
import { renderLocalEditor } from '@/lib/local-production/render-editor'
import { proposeLocalEdit } from '@/lib/local-production/ai-editor'
import { reportTaskProgress } from '../shared'
import { assertTaskActive } from '../utils'

export async function handleLocalProductionTask(job: Job<TaskJobData>) {
  const payload = job.data.payload || {}
  const episodeId = job.data.episodeId
  if (!episodeId) throw new Error('Local production requires episodeId')
  const episode = await prisma.novelPromotionEpisode.findFirst({ where: { id: episodeId, novelPromotionProject: { projectId: job.data.projectId } } })
  if (!episode) throw new Error('Local production episode does not belong to project')
  if (payload.quality !== 'preview' && payload.quality !== 'quality') throw new Error('Local quality must be preview or quality')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('Local production exceeded the 6-hour limit')), 6 * 60 * 60 * 1000)
  const checkpoint = async () => {
    try { controller.signal.throwIfAborted(); await assertTaskActive(job, 'local_production_checkpoint') } catch (error) { controller.abort(error); throw error }
  }
  const context = { taskId: job.data.taskId, projectId: job.data.projectId, episodeId, quality: payload.quality, signal: controller.signal, checkpoint, progress: async (percent: number, message: string) => { await checkpoint(); await reportTaskProgress(job, percent, { stage: 'local_production', message }) } } as const
  try {
    switch (payload.operation) {
      case 'plan': {
        if (typeof payload.shotCount !== 'number' || typeof payload.style !== 'string') throw new Error('Planning requires shotCount and style')
        const plan = await generateLocalPlan(context, episode.novelText || '', payload.shotCount, payload.style)
        return { episodeId, shotCount: plan.shots.length, operation: 'plan' }
      }
      case 'episode': {
        const result = await produceLocalEpisode(context)
        await checkpoint()
        const saved = await persistLocalEpisode(job.data.projectId, episodeId, result)
        return { episodeId, outputUrl: saved.outputUrl, storyboardId: saved.storyboardId, runHash: result.manifest.planHash }
      }
      case 'render': return await renderLocalEditor(context)
      case 'edit': {
        if (typeof payload.instruction !== 'string' || typeof payload.allowTrim !== 'boolean') throw new Error('AI editing requires instruction and allowTrim')
        return await proposeLocalEdit(context, payload.project, payload.instruction, payload.allowTrim)
      }
      default: throw new Error('Unknown local production operation')
    }
  } finally { clearTimeout(timer) }
}
