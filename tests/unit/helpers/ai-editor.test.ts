import { describe, expect, it } from 'vitest'
import { applyEditDecision } from '@/lib/local-production/ai-editor'
import { validateEditorProject } from '@/features/video-editor/utils/project-validation'
import { editorHistory, changeEditor, undoEditor, redoEditor } from '@/features/video-editor/utils/editor-history'
import { calculateTimelineDuration, computeClipPositions } from '@/features/video-editor/utils/time-utils'
import { editorProject } from '../../helpers/fakes/editor'

const decision = () => ({ summary: '把第三镜头放到开头', clips: ['three', 'one', 'two'].map((clipId) => ({ clipId, startFrame: 0, endFrame: 120, transition: 'none', transitionFrames: 0 })) })
describe('local AI edit decisions', () => {
  it('AI changes order -> preserves actual sources, narration and metadata rather than inventing media', () => {
    const base = editorProject(); base.timeline[2].attachment = { audio: { src: '/api/files/voice/three.wav', volume: 0.8 }, subtitle: { text: '最后的台词', style: 'default' } }
    const result = applyEditDecision(base, decision(), false)
    expect(result.project.timeline.map((clip) => clip.id)).toEqual(['three', 'one', 'two'])
    expect(result.project.timeline[0].src).toBe('/api/files/video/three.mp4')
    expect(result.project.timeline[0].attachment?.subtitle?.text).toBe('最后的台词')
    expect(base.timeline[0].id).toBe('one')
  })
  it('AI invents a clip -> rejects the proposal', () => {
    const value = decision(); value.clips[0].clipId = 'invented'
    expect(() => applyEditDecision(editorProject(), value, false)).toThrow('unknown clip')
  })
  it('AI repeats a clip -> rejects the proposal', () => {
    const value = decision(); value.clips[0].clipId = 'one'
    expect(() => applyEditDecision(editorProject(), value, false)).toThrow('duplicate')
  })
  it('trimming is not allowed -> rejects shortened dialogue instead of silently applying it', () => {
    const value = decision(); value.clips[0].endFrame = 100
    expect(() => applyEditDecision(editorProject(), value, false)).toThrow('without permission')
  })
  it('trimming is allowed -> applies the exact cut and retains source limits', () => {
    const value = decision(); value.clips[0].startFrame = 24; value.clips[0].endFrame = 96
    const result = applyEditDecision(editorProject(), value, true)
    expect(result.project.timeline[0].trim).toEqual({ from: 24, to: 96 })
    expect(result.project.timeline[0].durationInFrames).toBe(72)
    expect(result.project.timeline[0].metadata.sourceDurationInFrames).toBe(120)
  })
  it('cut extends beyond available source -> rejects the proposal', () => {
    const value = decision(); value.clips[0].endFrame = 121
    expect(() => applyEditDecision(editorProject(), value, true)).toThrow('source range')
  })
})
describe('editor frame and history regressions', () => {
  it('24 frame dissolve -> starts the next clip 24 frames earlier and reports the same total as rendering', () => {
    const project = editorProject(); project.timeline[0].transition = { type: 'dissolve', durationInFrames: 24 }
    expect(computeClipPositions(project.timeline).map((clip) => clip.startFrame)).toEqual([0, 96, 216])
    expect(calculateTimelineDuration(project.timeline)).toBe(336)
  })
  it('transition none with a saved duration -> does not shorten the timeline', () => {
    const project = editorProject(); project.timeline[0].transition = { type: 'none', durationInFrames: 24 }
    expect(calculateTimelineDuration(project.timeline)).toBe(360)
  })
  it('apply, undo, redo -> restores complete timeline, audio and output configuration', () => {
    const original = editorProject(), next = { ...original, timeline: [...original.timeline].reverse(), config: { ...original.config, width: 544, height: 960 } }
    const edited = changeEditor(editorHistory(original), next)
    expect(undoEditor(edited).project).toEqual(original)
    expect(redoEditor(undoEditor(edited)).project).toEqual(next)
    expect(changeEditor(undoEditor(edited), { ...original, bgmTrack: [{ id: 'bgm', src: '/api/files/voice/bg.wav', startFrame: 0, durationInFrames: 100, volume: 0.2 }] }).future).toEqual([])
  })
  it('nonlocal media URL -> rejects a timeline before save or render', () => {
    const project = editorProject(); project.timeline[0].src = 'http://169.254.169.254/private'
    expect(() => validateEditorProject(project, 'episode-1')).toThrow('local uploaded')
  })
  it('source limit exceeded or duplicate clip IDs -> rejects invalid project data', () => {
    const project = editorProject(); project.timeline[0].durationInFrames = 121
    expect(() => validateEditorProject(project, 'episode-1')).toThrow('source duration')
    project.timeline[0].durationInFrames = 120; project.timeline[1].id = 'one'
    expect(() => validateEditorProject(project, 'episode-1')).toThrow('Duplicate')
  })
})
