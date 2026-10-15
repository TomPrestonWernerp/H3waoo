import type { VideoEditorProject } from '@/features/video-editor/types/editor.types'
export function editorProject(): VideoEditorProject {
  return { id: 'edit-1', episodeId: 'episode-1', schemaVersion: '1.0', config: { fps: 24, width: 960, height: 544 }, timeline: ['one', 'two', 'three'].map((id, index) => ({ id, src: `/api/files/video/${id}.mp4`, durationInFrames: 120, metadata: { panelId: `p${index}`, storyboardId: 'board-1', description: `scene ${index + 1}`, sourceDurationInFrames: 120 } })), bgmTrack: [] }
}
