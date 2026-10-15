import type { VideoEditorProject } from '../types/editor.types'

export interface EditorHistory { past: VideoEditorProject[]; project: VideoEditorProject; future: VideoEditorProject[]; saved: string }
export function editorHistory(project: VideoEditorProject): EditorHistory { return { past: [], project, future: [], saved: JSON.stringify(project) } }
export function changeEditor(state: EditorHistory, project: VideoEditorProject): EditorHistory {
  if (JSON.stringify(project) === JSON.stringify(state.project)) return state
  return { ...state, past: [...state.past.slice(-49), state.project], project, future: [] }
}
export function undoEditor(state: EditorHistory): EditorHistory {
  const project = state.past.at(-1)
  return project ? { ...state, past: state.past.slice(0, -1), project, future: [state.project, ...state.future] } : state
}
export function redoEditor(state: EditorHistory): EditorHistory {
  const project = state.future[0]
  return project ? { ...state, past: [...state.past, state.project], project, future: state.future.slice(1) } : state
}
