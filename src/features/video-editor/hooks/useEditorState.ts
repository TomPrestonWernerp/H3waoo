'use client'
import { useState, useCallback } from 'react'
import type { VideoEditorProject, VideoClip, BgmClip, TimelineState } from '../types/editor.types'
import { createDefaultProject, generateClipId, calculateTimelineDuration, transitionOverlap } from '../utils/time-utils'
import { editorHistory, changeEditor, undoEditor, redoEditor } from '../utils/editor-history'

function cleanTransitions(project: VideoEditorProject): VideoEditorProject {
  return { ...project, timeline: project.timeline.map((clip, index) => ({ ...clip, transition: clip.transition && index < project.timeline.length - 1 && clip.transition.type !== 'none' ? { ...clip.transition, durationInFrames: transitionOverlap(project.timeline, index) } : undefined })) }
}
export function useEditorState({ episodeId, initialProject }: { episodeId: string; initialProject?: VideoEditorProject }) {
  const [history, setHistory] = useState(() => editorHistory(initialProject || createDefaultProject(episodeId)))
  const [timelineState, setTimelineState] = useState<TimelineState>({ currentFrame: 0, playing: false, selectedClipId: null, zoom: 1 })
  const project = history.project
  const mutate = useCallback((update: (previous: VideoEditorProject) => VideoEditorProject) => {
    setHistory((previous) => changeEditor(previous, cleanTransitions(update(previous.project))))
  }, [])
  const addClip = useCallback((clip: Omit<VideoClip, 'id'>) => {
    const id = generateClipId()
    mutate((previous) => ({ ...previous, timeline: [...previous.timeline, { ...clip, id }] }))
    return id
  }, [mutate])
  const removeClip = useCallback((id: string) => mutate((previous) => ({ ...previous, timeline: previous.timeline.filter((clip) => clip.id !== id) })), [mutate])
  const updateClip = useCallback((id: string, changes: Partial<VideoClip>) => mutate((previous) => ({ ...previous, timeline: previous.timeline.map((clip) => clip.id === id ? { ...clip, ...changes } : clip) })), [mutate])
  const reorderClips = useCallback((from: number, to: number) => mutate((previous) => {
    if (from < 0 || to < 0 || from >= previous.timeline.length || to >= previous.timeline.length) return previous
    const timeline = [...previous.timeline], [clip] = timeline.splice(from, 1)
    timeline.splice(to, 0, clip)
    return { ...previous, timeline }
  }), [mutate])
  const addBgm = useCallback((bgm: Omit<BgmClip, 'id'>) => mutate((previous) => ({ ...previous, bgmTrack: [...previous.bgmTrack, { ...bgm, id: generateClipId() }] })), [mutate])
  const removeBgm = useCallback((id: string) => mutate((previous) => ({ ...previous, bgmTrack: previous.bgmTrack.filter((bgm) => bgm.id !== id) })), [mutate])
  const updateBgm = useCallback((id: string, changes: Partial<BgmClip>) => mutate((previous) => ({ ...previous, bgmTrack: previous.bgmTrack.map((bgm) => bgm.id === id ? { ...bgm, ...changes } : bgm) })), [mutate])
  const undo = useCallback(() => { setHistory(undoEditor); setTimelineState((previous) => ({ ...previous, currentFrame: 0, playing: false })) }, [])
  const redo = useCallback(() => { setHistory(redoEditor); setTimelineState((previous) => ({ ...previous, currentFrame: 0, playing: false })) }, [])
  const applyProject = useCallback((data: VideoEditorProject) => { mutate(() => data); setTimelineState((previous) => ({ ...previous, currentFrame: 0, playing: false, selectedClipId: null })) }, [mutate])
  const markSaved = useCallback(() => setHistory((previous) => ({ ...previous, saved: JSON.stringify(previous.project) })), [])
  return {
    project, timelineState, isDirty: JSON.stringify(project) !== history.saved, canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    addClip, removeClip, updateClip, reorderClips, addBgm, removeBgm, updateBgm, undo, redo, applyProject, markSaved,
    updateConfig: (config: VideoEditorProject['config']) => mutate((previous) => ({ ...previous, config })),
    play: () => setTimelineState((previous) => ({ ...previous, playing: true })),
    pause: () => setTimelineState((previous) => ({ ...previous, playing: false })),
    seek: (frame: number) => setTimelineState((previous) => ({ ...previous, currentFrame: Math.max(0, Math.min(Math.max(0, calculateTimelineDuration(project.timeline) - 1), frame)) })),
    selectClip: (id: string | null) => setTimelineState((previous) => ({ ...previous, selectedClipId: id })),
    setZoom: (zoom: number) => setTimelineState((previous) => ({ ...previous, zoom: Math.max(0.5, Math.min(3, zoom)) })),
  }
}
