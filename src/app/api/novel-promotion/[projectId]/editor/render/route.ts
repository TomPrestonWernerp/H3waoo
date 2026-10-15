import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { requireProjectAuthLight, isErrorResponse } from '@/lib/api-auth'
import { submitTask } from '@/lib/task/submitter'
import { TASK_TYPE } from '@/lib/task/types'
import { resolveRequiredTaskLocale } from '@/lib/task/resolve-locale'
import { requireLocalEpisode } from '@/lib/local-production/service'
import { getSignedUrl } from '@/lib/cos'

export const POST = apiHandler(async (request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  const body = await request.json() as Record<string, unknown>
  if (typeof body.episodeId !== 'string') throw new ApiError('INVALID_PARAMS')
  await requireLocalEpisode(projectId, body.episodeId)
  const editor = await prisma.videoEditorProject.findUnique({ where: { episodeId: body.episodeId } })
  if (!editor) throw new ApiError('NOT_FOUND')
  const task = await submitTask({ userId: auth.session.user.id, projectId, episodeId: body.episodeId, locale: resolveRequiredTaskLocale(request, body), type: TASK_TYPE.LOCAL_PRODUCTION, targetType: 'NovelPromotionEpisode', targetId: body.episodeId, payload: { operation: 'render', quality: 'quality' }, dedupeKey: `local_production:${body.episodeId}`, maxAttempts: 1, billingInfo: { billable: false } })
  return NextResponse.json(task)
})

export const GET = apiHandler(async (request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  const id = request.nextUrl.searchParams.get('id')
  if (!id) throw new ApiError('INVALID_PARAMS')
  const editor = await prisma.videoEditorProject.findFirst({ where: { id, episode: { novelPromotionProject: { projectId } } } })
  if (!editor) throw new ApiError('NOT_FOUND')
  return NextResponse.json({ status: editor.renderStatus, outputUrl: editor.outputUrl ? getSignedUrl(editor.outputUrl) : null })
})
