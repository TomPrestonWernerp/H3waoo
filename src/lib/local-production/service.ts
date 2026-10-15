import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { prisma } from '@/lib/prisma'
import { ApiError } from '@/lib/api-errors'
import { getSignedUrl } from '@/lib/cos'
import { episodeDirectory } from './config'
import { validatePlan } from './plan'
import { readJson, writeJson } from './storage'
import { runtimeRequest } from './runtime'

export async function requireLocalEpisode(projectId: string, episodeId: string) {
  const episode = await prisma.novelPromotionEpisode.findFirst({ where: { id: episodeId, novelPromotionProject: { projectId } } })
  if (!episode) throw new ApiError('NOT_FOUND', { message: 'Episode does not belong to this project' })
  return episode
}
export async function assertEpisodeIdle(projectId: string, episodeId: string) {
  const active = await prisma.task.findFirst({ where: { projectId, episodeId, type: 'local_production', status: { in: ['queued', 'processing'] } }, select: { id: true } })
  if (active) throw new ApiError('INVALID_PARAMS', { message: 'This episode has an active local task; wait for it to finish before changing the plan' })
}
export async function saveLocalPlan(projectId: string, episodeId: string, input: unknown) {
  await requireLocalEpisode(projectId, episodeId)
  await assertEpisodeIdle(projectId, episodeId)
  let plan
  try { plan = validatePlan(input) } catch (error) { throw new ApiError('INVALID_PARAMS', { message: error instanceof Error ? error.message : 'Invalid plan' }) }
  await writeJson(path.join(episodeDirectory(projectId, episodeId), 'plan.json'), plan)
  return plan
}
export async function uploadLocalReference(projectId: string, episodeId: string, file: File) {
  await requireLocalEpisode(projectId, episodeId)
  await assertEpisodeIdle(projectId, episodeId)
  const extension = path.extname(file.name).toLowerCase()
  if (!['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.wav', '.mp3', '.m4a'].includes(extension) || file.size > 50 * 1024 * 1024 || file.size === 0) throw new ApiError('INVALID_PARAMS', { message: 'Upload a PNG/JPG/WebP image, MP4 video or WAV/MP3/M4A voice sample, up to 50MB' })
  const relative = `references/${randomUUID()}${extension}`
  const destination = path.join(episodeDirectory(projectId, episodeId), relative)
  await mkdir(path.dirname(destination), { recursive: true })
  await writeFile(destination, Buffer.from(await file.arrayBuffer()))
  return { reference: relative, name: file.name }
}
export async function getLocalOverview(projectId: string) {
  const [episodes, tasks, runtime] = await Promise.all([
    prisma.novelPromotionEpisode.findMany({ where: { novelPromotionProject: { projectId } }, orderBy: { episodeNumber: 'asc' }, select: { id: true, name: true, episodeNumber: true, novelText: true } }),
    prisma.task.findMany({ where: { projectId, type: 'local_production' }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, episodeId: true, status: true, progress: true, errorMessage: true, result: true, payload: true } }),
    runtimeRequest<{ status: string; activeStage: string }>('/health', undefined, AbortSignal.timeout(5000)).then((value) => ({ connected: true, stage: value.activeStage, error: '' }), (error: unknown) => ({ connected: false, stage: '', error: error instanceof Error ? error.message : String(error) })),
  ])
  const items = await Promise.all(episodes.map(async (episode) => {
    let plan: unknown = null
    try { plan = await readJson(path.join(episodeDirectory(projectId, episode.id), 'plan.json')) } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    }
    const task = tasks.find((entry) => entry.episodeId === episode.id)
    const completed = tasks.find((entry) => entry.episodeId === episode.id && entry.status === 'completed' && entry.result && typeof entry.result === 'object' && !Array.isArray(entry.result) && typeof entry.result.outputUrl === 'string')
    const outputKey = completed?.result && typeof completed.result === 'object' && !Array.isArray(completed.result) ? completed.result.outputUrl : undefined
    const taskPayload = task?.payload && typeof task.payload === 'object' && !Array.isArray(task.payload) ? task.payload : null
    const message = taskPayload && typeof taskPayload.message === 'string' && !taskPayload.message.startsWith('progress.') ? taskPayload.message : null
    return { ...episode, plan, task: task ? { ...task, message } : null, outputUrl: typeof outputKey === 'string' ? getSignedUrl(outputKey) : null }
  }))
  return { episodes: items, runtime }
}

export async function readLocalPlan(projectId: string, episodeId: string) {
  try { return validatePlan(await readJson(path.join(episodeDirectory(projectId, episodeId), 'plan.json'))) } catch (error) {
    throw new ApiError('INVALID_PARAMS', { message: error instanceof Error ? `Cannot load storyboard plan: ${error.message}` : 'Cannot load storyboard plan' })
  }
}
