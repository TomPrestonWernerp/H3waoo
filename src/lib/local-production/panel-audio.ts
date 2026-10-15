import { prisma } from '@/lib/prisma'
import { getSignedUrl } from '@/lib/cos'
import { findCharacterByName } from '@/lib/workers/handlers/image-task-handler-shared'
import type { NativeAudio } from './native-audio'

export async function panelNativeAudio(projectId: string, panelId: string): Promise<NativeAudio> {
  const [lines, project] = await Promise.all([
    prisma.novelPromotionVoiceLine.findMany({ where: { matchedPanelId: panelId }, orderBy: { lineIndex: 'asc' } }),
    prisma.novelPromotionProject.findUnique({ where: { projectId }, include: { characters: true } }),
  ])
  if (!project) throw new Error('Project not found for H3 voice references')
  const speakers = [...new Set(lines.map((line) => line.speaker))].map((name) => {
    const character = findCharacterByName(project.characters, name)
    return { name, ...(character?.customVoiceUrl ? { referenceAudioUrl: getSignedUrl(character.customVoiceUrl) } : {}) }
  })
  return { speakers, lines: lines.map((line) => ({ speaker: line.speaker, text: line.content, offscreen: !findCharacterByName(project.characters, line.speaker) })) }
}
