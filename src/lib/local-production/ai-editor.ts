import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { validateEditorProject } from '@/features/video-editor/utils/project-validation'
import type { VideoEditorProject } from '@/features/video-editor/types/editor.types'
import { withLocalGpu } from './gpu-lock'
import { runtimeRequest, withRuntimeRelease } from './runtime'
import type { LocalContext } from './types'

const decisionSchema = z.object({ summary: z.string().min(1).max(2000), clips: z.array(z.object({ clipId: z.string(), startFrame: z.number().int().nonnegative(), endFrame: z.number().int().positive(), transition: z.enum(['none', 'dissolve', 'fade', 'slide']), transitionFrames: z.number().int().nonnegative() })).min(1).max(120) })
export interface EditorProposal { summary: string; project: VideoEditorProject }
export function applyEditDecision(base: VideoEditorProject, input: unknown, allowTrim: boolean): EditorProposal {
  const decision = decisionSchema.parse(input)
  if (new Set(decision.clips.map((clip) => clip.clipId)).size !== decision.clips.length) throw new Error('AI returned duplicate clips')
  const timeline = decision.clips.map((item, index) => {
    const source = base.timeline.find((clip) => clip.id === item.clipId)
    if (!source) throw new Error(`AI referenced an unknown clip: ${item.clipId}`)
    const first = source.trim?.from ?? 0
    const last = first + source.durationInFrames
    if (item.startFrame < first || item.endFrame > last || item.endFrame - item.startFrame < 12) throw new Error('AI trim exceeds the selected source range')
    if (!allowTrim && (item.startFrame !== first || item.endFrame !== last)) throw new Error('AI attempted to trim a clip without permission')
    if (index === decision.clips.length - 1 && (item.transition !== 'none' || item.transitionFrames !== 0)) throw new Error('The last clip cannot have an outgoing transition')
    if (item.transition === 'none' && item.transitionFrames !== 0) throw new Error('Hard cuts must have zero transition frames')
    return { ...source, durationInFrames: item.endFrame - item.startFrame, trim: { from: item.startFrame, to: item.endFrame }, transition: item.transition === 'none' ? undefined : { type: item.transition, durationInFrames: item.transitionFrames } }
  })
  return { summary: decision.summary, project: validateEditorProject({ ...base, id: `edit_${randomUUID()}`, timeline }, base.episodeId) }
}
export async function proposeLocalEdit(context: LocalContext, value: unknown, instruction: string, allowTrim: boolean) {
  const base = validateEditorProject(value, context.episodeId)
  if (!base.timeline.length) throw new Error('先把视频加入时间轴，再生成剪辑方案')
  return withLocalGpu(context.signal, context.checkpoint, () => withRuntimeRelease(async () => {
    await context.progress(15, '本地模型正在分析镜头信息与剪辑要求')
    const inventory = base.timeline.map((clip) => ({ clipId: clip.id, description: clip.metadata.description || '', subtitle: clip.attachment?.subtitle?.text || '', startFrame: clip.trim?.from ?? 0, endFrame: (clip.trim?.from ?? 0) + clip.durationInFrames, narration: !!clip.attachment?.audio }))
    const result = await runtimeRequest<{ content: string }>('/chat', { messages: [
      { role: 'system', content: `You are a local film editor working from supplied shot descriptions, subtitles and durations; you cannot see the video. Return ONLY JSON: {"summary":"用中文解释剪辑决定", "clips":[{"clipId":"exact supplied id","startFrame":0,"endFrame":120,"transition":"none","transitionFrames":0}]}. Select and order existing clip IDs only, each once. Never invent assets, dialogue or frames. FPS=${base.config.fps}. ${allowTrim ? 'Trimming within each supplied frame range is allowed; keep at least 12 frames.' : 'Do not trim any clip: copy its exact startFrame and endFrame.'} Use hard cuts for spoken dialogue unless a transition is explicitly requested. Allowed transitions: none,dissolve,fade,slide. Transitions must be <= half of BOTH adjoining clip durations. Last clip must use none with 0 frames. Follow the user instruction and preserve story coherence.` },
      { role: 'user', content: JSON.stringify({ instruction, clips: inventory }) },
    ] }, context.signal)
    const proposal = applyEditDecision(base, JSON.parse(result.content) as unknown, allowTrim)
    await context.checkpoint()
    await context.progress(95, '剪辑建议已生成，等待预览确认')
    return { ...proposal, operation: 'edit', episodeId: context.episodeId }
  }))
}
