import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { requireProjectAuthLight, isErrorResponse } from '@/lib/api-auth'
import { requireLocalEpisode } from '@/lib/local-production/service'
import { validateEditorProject } from '@/features/video-editor/utils/project-validation'
import { submitTask } from '@/lib/task/submitter'
import { TASK_TYPE } from '@/lib/task/types'
import { resolveRequiredTaskLocale } from '@/lib/task/resolve-locale'

export const POST = apiHandler(async (request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  const body = await request.json() as Record<string, unknown>
  if (typeof body.episodeId !== 'string' || typeof body.instruction !== 'string' || body.instruction.trim().length < 2 || body.instruction.length > 2000 || typeof body.allowTrim !== 'boolean') throw new ApiError('INVALID_PARAMS')
  await requireLocalEpisode(projectId, body.episodeId)
  let project
  try { project = validateEditorProject(body.project, body.episodeId) } catch (error) { throw new ApiError('INVALID_PARAMS', { message: error instanceof Error ? error.message : 'Invalid timeline' }) }
  if (!project.timeline.length) throw new ApiError('INVALID_PARAMS', { message: '先把视频加入时间轴' })
  return NextResponse.json(await submitTask({ userId: auth.session.user.id, projectId, episodeId: body.episodeId, locale: resolveRequiredTaskLocale(request, body), type: TASK_TYPE.LOCAL_PRODUCTION, targetType: 'NovelPromotionEpisode', targetId: body.episodeId, payload: { operation: 'edit', quality: 'quality', instruction: body.instruction.trim(), allowTrim: body.allowTrim, project }, dedupeKey: `local_production:${body.episodeId}`, maxAttempts: 1, billingInfo: { billable: false } }))
})
