import { z } from 'zod'
import type { VideoEditorProject } from '../types/editor.types'

const frame = z.number().int().nonnegative().max(216000)
const source = z.string().min(1).max(1500).refine((value) => {
  if (!value.startsWith('/api/files/')) return false
  try { return !decodeURIComponent(value).split('/').some((part) => part === '..' || part.includes('\\')) } catch { return false }
}, 'Media must use local uploaded files')
const clip = z.object({
  id: z.string().min(1).max(150), src: source, durationInFrames: frame.refine((n) => n > 0), sourceVolume: z.number().min(0).max(2).optional(),
  trim: z.object({ from: frame, to: frame }).optional(),
  attachment: z.object({ audio: z.object({ src: source, volume: z.number().min(0).max(2), voiceLineId: z.string().optional() }).optional(), subtitle: z.object({ text: z.string().max(2000), style: z.enum(['default', 'cinematic']) }).optional() }).optional(),
  transition: z.object({ type: z.enum(['none', 'dissolve', 'fade', 'slide']), durationInFrames: frame }).optional(),
  metadata: z.object({ panelId: z.string(), storyboardId: z.string(), description: z.string().max(4000).optional(), sourceDurationInFrames: frame.optional(), embeddedSubtitles: z.boolean().optional() }),
})
const schema = z.object({
  id: z.string().min(1).max(150), episodeId: z.string().min(1), schemaVersion: z.literal('1.0'),
  config: z.object({ fps: z.union([z.literal(24), z.literal(25), z.literal(30)]), width: z.number().int().min(256).max(3840).refine((n) => n % 2 === 0), height: z.number().int().min(256).max(2160).refine((n) => n % 2 === 0) }),
  timeline: z.array(clip).max(120),
  bgmTrack: z.array(z.object({ id: z.string().min(1), src: source, startFrame: frame, durationInFrames: frame.refine((n) => n > 0), volume: z.number().min(0).max(2), fadeIn: frame.optional(), fadeOut: frame.optional() })).max(12),
})

export function validateEditorProject(value: unknown, episodeId: string): VideoEditorProject {
  const project = schema.parse(value)
  if (project.episodeId !== episodeId) throw new Error('Editor project belongs to another episode')
  if (new Set(project.timeline.map((item) => item.id)).size !== project.timeline.length) throw new Error('Duplicate clip IDs')
  if (new Set(project.bgmTrack.map((item) => item.id)).size !== project.bgmTrack.length) throw new Error('Duplicate audio track IDs')
  for (const [index, item] of project.timeline.entries()) {
    const start = item.trim?.from ?? 0
    if (item.trim?.to !== undefined && item.trim.to !== start + item.durationInFrames) throw new Error('Trim end must match clip duration')
    if (item.metadata.sourceDurationInFrames !== undefined && start + item.durationInFrames > item.metadata.sourceDurationInFrames) throw new Error('Trim exceeds source duration')
    const next = project.timeline[index + 1]
    if (item.transition && item.transition.type !== 'none' && (!next || item.transition.durationInFrames > Math.floor(Math.min(item.durationInFrames, next.durationInFrames) / 2))) throw new Error('Transition is longer than the adjoining clips or is on the last clip')
  }
  return project
}
