import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { prisma } from '@/lib/prisma'
import { getSignedUrl, uploadToCOS } from '@/lib/cos'
import { episodeDirectory } from './config'
import { readJson, writeJson } from './storage'
import { runtimeRequest } from './runtime'
import type { EditorAsset } from '@/features/video-editor/types/asset.types'

interface Probe { duration: number; width: number; height: number; hasVideo: boolean; hasAudio: boolean }
function url(key: string) { return key.startsWith('/api/files/') ? key : getSignedUrl(key) }
async function importedAssets(projectId: string, episodeId: string): Promise<EditorAsset[]> {
  try { return await readJson(path.join(episodeDirectory(projectId, episodeId), 'editor-assets.json')) as EditorAsset[] } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
}
export async function editorAssets(projectId: string, episodeId: string): Promise<EditorAsset[]> {
  const [boards, voices, imported] = await Promise.all([
    prisma.novelPromotionStoryboard.findMany({ where: { episodeId }, orderBy: { createdAt: 'asc' }, include: { panels: { orderBy: { panelIndex: 'asc' } } } }),
    prisma.novelPromotionVoiceLine.findMany({ where: { episodeId, audioUrl: { not: null } } }),
    importedAssets(projectId, episodeId),
  ])
  const assets: EditorAsset[] = []
  for (const board of boards) for (const panel of board.panels) {
    if (!panel.videoUrl) continue
    if (!panel.duration || panel.duration <= 0) throw new Error(`分镜 ${panel.panelIndex + 1} 缺少真实视频时长，请先完成生成或导入视频`)
    // Native H3 dialogue is already in the video. Attaching a second voice would mute/replace it.
    const voice = panel.videoGenerationMode === 'native-audio' ? undefined : voices.find((item) => item.matchedPanelId === panel.id)
    assets.push({ id: panel.id, kind: 'video', name: `分镜 ${panel.panelNumber ?? panel.panelIndex + 1}`, src: url(panel.videoUrl), duration: panel.duration, description: panel.description || panel.videoPrompt || '', panelId: panel.id, storyboardId: board.id, voice: voice?.audioUrl ? { src: url(voice.audioUrl), text: voice.content, duration: (voice.audioDuration || 0) / 1000, id: voice.id } : undefined })
  }
  return [...assets, ...imported]
}
export async function importEditorMedia(projectId: string, episodeId: string, file: File, kind: 'video' | 'audio'): Promise<EditorAsset> {
  const extension = path.extname(file.name).toLowerCase()
  if (file.size <= 0 || file.size > 100 * 1024 * 1024 || !(kind === 'video' ? ['.mp4', '.webm', '.mov'] : ['.wav', '.mp3', '.m4a', '.aac', '.ogg']).includes(extension)) throw new Error('请上传不超过 100MB 的视频或音频文件')
  const id = randomUUID()
  const directory = path.join(episodeDirectory(projectId, episodeId), 'imports')
  await mkdir(directory, { recursive: true })
  const source = path.join(directory, `${id}${extension}`)
  await writeFile(source, Buffer.from(await file.arrayBuffer()))
  const probe = await runtimeRequest<Probe>('/probe-media', { source })
  if (!Number.isFinite(probe.duration) || probe.duration <= 0 || probe.duration > 1800 || (kind === 'video' ? !probe.hasVideo : !probe.hasAudio)) throw new Error('文件不包含有效媒体轨，或时长超过 30 分钟')
  const key = await uploadToCOS(await readFile(source), `${kind === 'video' ? 'video' : 'voice'}/local/${projectId}/${episodeId}/imports/${id}${extension}`)
  const asset: EditorAsset = { id, kind, name: file.name, src: url(key), duration: probe.duration, width: probe.width, height: probe.height, description: file.name }
  const assets = await importedAssets(projectId, episodeId)
  await writeJson(path.join(episodeDirectory(projectId, episodeId), 'editor-assets.json'), [...assets, asset])
  return asset
}
