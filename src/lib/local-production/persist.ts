import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { prisma } from '@/lib/prisma'
import { uploadToCOS } from '@/lib/cos'
import type { ProductionResult } from './pipeline'
import type { VideoClip } from '@/features/video-editor/types/editor.types'

export function stableId(value: string): string {
  const hash = createHash('sha256').update(value).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`
}

export async function persistLocalEpisode(projectId: string, episodeId: string, result: ProductionResult) {
  const episode = await prisma.novelPromotionEpisode.findFirst({ where: { id: episodeId, novelPromotionProject: { projectId } } })
  if (!episode) throw new Error('Episode does not belong to this project')
  const prefix = `video/local/${projectId}/${episodeId}/${result.manifest.planHash}`
  const outputUrl = await uploadToCOS(await readFile(result.output), `${prefix}/episode.mp4`)
  const clipId = stableId(`local-clip:${episodeId}:${result.manifest.planHash}`)
  const storyboardId = stableId(`local-storyboard:${clipId}`)
  const timeline: VideoClip[] = []
  const rows: Array<{ panelId: string; voiceId: string; index: number; imageUrl: string; videoUrl: string; voiceUrl: string; duration: number; shot: ProductionResult['plan']['shots'][number] }> = []
  for (const [index, shot] of result.plan.shots.entries()) {
    const panelId = stableId(`local-panel:${storyboardId}:${shot.id}`)
    const voiceId = stableId(`local-voice:${panelId}`)
    const image = result.manifest.artifacts[`image-${shot.id}`]
    const video = result.manifest.artifacts[`video-${shot.id}`]
    const voice = result.manifest.artifacts[`voice-${shot.id}`]
    const segment = result.manifest.artifacts[`segment-${shot.id}`]
    const [imageUrl, videoUrl, voiceUrl, segmentUrl] = await Promise.all([
      uploadToCOS(await readFile(path.join(result.runDirectory, image.file)), `images/local/${projectId}/${episodeId}/${result.manifest.planHash}/${shot.id}.png`),
      uploadToCOS(await readFile(path.join(result.runDirectory, video.file)), `${prefix}/${shot.id}.mp4`),
      uploadToCOS(await readFile(path.join(result.runDirectory, voice.file)), `voice/local/${projectId}/${episodeId}/${result.manifest.planHash}/${shot.id}.wav`),
      uploadToCOS(await readFile(path.join(result.runDirectory, segment.file)), `${prefix}/${shot.id}-dubbed.mp4`),
    ])
    timeline.push({ id: panelId, src: `/api/files/${segmentUrl}`, durationInFrames: Math.round(segment.duration! * 24), metadata: { panelId, storyboardId, description: shot.description } })
    // Parent and children are persisted together below; uploads never hold a database transaction open.
    rows.push({ panelId, voiceId, index, imageUrl, videoUrl, voiceUrl, duration: segment.duration!, shot })
  }
  await prisma.$transaction(async (tx) => {
    const totalDuration = rows.reduce((sum, row) => sum + row.duration, 0)
    await tx.novelPromotionClip.upsert({ where: { id: clipId }, create: { id: clipId, episodeId, summary: result.plan.title, content: JSON.stringify(result.plan), duration: Math.ceil(totalDuration) }, update: {} })
    await tx.novelPromotionStoryboard.upsert({ where: { id: storyboardId }, create: { id: storyboardId, episodeId, clipId, panelCount: rows.length, storyboardTextJson: JSON.stringify(result.plan) }, update: { panelCount: rows.length } })
    const lastVoice = await tx.novelPromotionVoiceLine.aggregate({ where: { episodeId }, _max: { lineIndex: true } })
    let nextVoiceIndex = (lastVoice._max.lineIndex ?? -1) + 1
    for (const row of rows) {
      const data = { storyboardId, panelIndex: row.index, panelNumber: row.index + 1, description: row.shot.description, videoPrompt: row.shot.videoPrompt, imagePrompt: row.shot.imagePrompt, characters: JSON.stringify(row.shot.characterIds), location: row.shot.locationId, duration: row.duration, imageUrl: row.imageUrl, videoUrl: row.videoUrl, srtSegment: row.shot.narration }
      await tx.novelPromotionPanel.upsert({ where: { id: row.panelId }, create: { id: row.panelId, ...data }, update: data })
      const voiceData = { speaker: result.plan.characters.find((c) => c.id === row.shot.speakerId)!.name, content: row.shot.narration, audioUrl: row.voiceUrl, audioDuration: Math.round(result.manifest.artifacts[`voice-${row.shot.id}`].duration! * 1000), matchedPanelId: row.panelId, matchedStoryboardId: storyboardId, matchedPanelIndex: row.index }
      const existingVoice = await tx.novelPromotionVoiceLine.findUnique({ where: { id: row.voiceId }, select: { id: true } })
      await tx.novelPromotionVoiceLine.upsert({ where: { id: row.voiceId }, create: { id: row.voiceId, episodeId, lineIndex: existingVoice ? 0 : nextVoiceIndex++, ...voiceData }, update: voiceData })
    }
    const existingEditor = await tx.videoEditorProject.findUnique({ where: { episodeId }, select: { id: true } })
    if (!existingEditor) {
      await tx.videoEditorProject.create({ data: { episodeId, projectData: JSON.stringify({ id: stableId(`local-editor:${episodeId}`), episodeId, schemaVersion: '1.0', config: { fps: 24, width: 960, height: 544 }, timeline, bgmTrack: [] }), renderStatus: 'completed', outputUrl } })
    }
  }, { timeout: 30000 })
  return { outputUrl, clipId, storyboardId, timeline }
}
