import { VideoClip, ComputedClip, VideoEditorProject } from '../types/editor.types'

/**
 * 计算时间轴总时长 (帧数)
 * 考虑转场重叠
 */
export function transitionOverlap(clips: VideoClip[], index: number): number {
    const clip = clips[index], next = clips[index + 1]
    if (!next || !clip.transition || clip.transition.type === 'none') return 0
    return Math.min(clip.transition.durationInFrames, Math.floor(Math.min(clip.durationInFrames, next.durationInFrames) / 2))
}

export function calculateTimelineDuration(clips: VideoClip[]): number {
    const last = computeClipPositions(clips).at(-1)
    return last?.endFrame ?? 0
}

export function computeClipPositions(clips: VideoClip[]): ComputedClip[] {
    let currentFrame = 0
    return clips.map((clip, index) => {
        const startFrame = currentFrame
        const endFrame = startFrame + clip.durationInFrames
        currentFrame = endFrame - transitionOverlap(clips, index)
        return { ...clip, startFrame, endFrame }
    })
}

/**
 * 帧数转时间字符串
 */
export function framesToTime(frames: number, fps: number): string {
    const totalSeconds = frames / fps
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = Math.floor(totalSeconds % 60)
    const milliseconds = Math.floor((totalSeconds % 1) * 100)

    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${milliseconds.toString().padStart(2, '0')}`
}

/**
 * 时间字符串转帧数
 */
export function timeToFrames(time: string, fps: number): number {
    const [minSec, ms] = time.split('.')
    const [minutes, seconds] = minSec.split(':').map(Number)
    const totalSeconds = minutes * 60 + seconds + (parseInt(ms || '0') / 100)
    return Math.round(totalSeconds * fps)
}

/**
 * 生成唯一 ID
 */
export function generateClipId(): string {
    return `clip_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
}

/**
 * 创建默认编辑器项目
 */
export function createDefaultProject(episodeId: string): VideoEditorProject {
    return {
        id: `editor_${Date.now()}`,
        episodeId,
        schemaVersion: '1.0',
        config: {
            fps: 24,
            width: 960,
            height: 544
        },
        timeline: [],
        bgmTrack: []
    }
}
