import { NextRequest, NextResponse } from 'next/server'
import { apiHandler, ApiError } from '@/lib/api-errors'
import { requireProjectAuthLight, isErrorResponse } from '@/lib/api-auth'
import { requireLocalEpisode } from '@/lib/local-production/service'
import { editorAssets, importEditorMedia } from '@/lib/local-production/editor-assets'

export const GET = apiHandler(async (request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  const episodeId = request.nextUrl.searchParams.get('episodeId')
  if (!episodeId) throw new ApiError('INVALID_PARAMS')
  await requireLocalEpisode(projectId, episodeId)
  return NextResponse.json({ assets: await editorAssets(projectId, episodeId) })
})
export const POST = apiHandler(async (request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) => {
  const { projectId } = await params
  const auth = await requireProjectAuthLight(projectId)
  if (isErrorResponse(auth)) return auth
  const form = await request.formData()
  const episodeId = form.get('episodeId'), kind = form.get('kind'), file = form.get('file')
  if (typeof episodeId !== 'string' || (kind !== 'video' && kind !== 'audio') || !(file instanceof File)) throw new ApiError('INVALID_PARAMS')
  await requireLocalEpisode(projectId, episodeId)
  try { return NextResponse.json({ asset: await importEditorMedia(projectId, episodeId, file, kind) }) } catch (error) { throw new ApiError('INVALID_PARAMS', { message: error instanceof Error ? error.message : 'Media import failed' }) }
})
