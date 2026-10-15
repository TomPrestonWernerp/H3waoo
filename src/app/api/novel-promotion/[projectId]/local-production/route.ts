import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError, getRequestId } from '@/lib/api-errors'
import { requireProjectAuthLight, isErrorResponse } from '@/lib/api-auth'
import { submitTask } from '@/lib/task/submitter'
import { TASK_TYPE } from '@/lib/task/types'
import { resolveRequiredTaskLocale } from '@/lib/task/resolve-locale'
import { assertEpisodeIdle, getLocalOverview, readLocalPlan, requireLocalEpisode, saveLocalPlan, uploadLocalReference } from '@/lib/local-production/service'

export const GET = apiHandler(async (_request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  return NextResponse.json(await getLocalOverview(projectId))
})

export const PUT = apiHandler(async (request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  if (request.headers.get('content-type')?.includes('multipart/form-data')) {
    const form = await request.formData()
    const episodeId = form.get('episodeId')
    const file = form.get('file')
    if (typeof episodeId !== 'string' || !(file instanceof File)) throw new ApiError('INVALID_PARAMS')
    return NextResponse.json(await uploadLocalReference(projectId, episodeId, file))
  }
  const body = await request.json() as Record<string, unknown>
  if (typeof body.episodeId !== 'string') throw new ApiError('INVALID_PARAMS')
  return NextResponse.json({ plan: await saveLocalPlan(projectId, body.episodeId, body.plan) })
})

export const POST = apiHandler(async (request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  const body = await request.json() as Record<string, unknown>
  if (body.operation !== 'plan' && body.operation !== 'episode') throw new ApiError('INVALID_PARAMS', { message: 'operation must be plan or episode' })
  if (body.quality !== 'preview' && body.quality !== 'quality') throw new ApiError('INVALID_PARAMS', { message: 'quality must be preview or quality' })
  if (!Array.isArray(body.episodeIds) || !body.episodeIds.length || body.episodeIds.length > 10 || body.episodeIds.some((id) => typeof id !== 'string')) throw new ApiError('INVALID_PARAMS', { message: 'Select 1-10 episodes' })
  const episodeIds = [...new Set(body.episodeIds as string[])]
  if (body.operation === 'plan' && (typeof body.shotCount !== 'number' || !Number.isInteger(body.shotCount) || body.shotCount < 1 || body.shotCount > 60 || typeof body.style !== 'string' || !body.style.trim() || body.style.length > 2000)) throw new ApiError('INVALID_PARAMS', { message: 'Provide 1-60 shots and a visual style' })
  // Validate the whole batch before enqueuing any work.
  for (const episodeId of episodeIds) {
    const episode = await requireLocalEpisode(projectId, episodeId)
    await assertEpisodeIdle(projectId, episodeId)
    if (body.operation === 'plan' && (!episode.novelText?.trim() || episode.novelText.length > 18000)) throw new ApiError('INVALID_PARAMS', { message: 'Each episode needs 1-18000 characters of source text' })
    if (body.operation === 'episode') await readLocalPlan(projectId, episodeId)
  }
  const tasks = []
  for (const episodeId of episodeIds) {
    tasks.push(await submitTask({ userId: auth.session.user.id, projectId, episodeId, locale: resolveRequiredTaskLocale(request, body), requestId: getRequestId(request), type: TASK_TYPE.LOCAL_PRODUCTION, targetType: 'NovelPromotionEpisode', targetId: episodeId, payload: { operation: body.operation, quality: body.quality, ...(body.operation === 'plan' ? { shotCount: body.shotCount, style: body.style } : {}) }, dedupeKey: `local_production:${episodeId}`, maxAttempts: 1, billingInfo: { billable: false } }))
  }
  return NextResponse.json({ tasks, total: tasks.length })
})
