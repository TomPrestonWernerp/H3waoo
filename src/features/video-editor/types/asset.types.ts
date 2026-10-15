export interface EditorAsset {
  id: string
  kind: 'video' | 'audio'
  name: string
  src: string
  duration: number
  width?: number
  height?: number
  description: string
  panelId?: string
  storyboardId?: string
  embeddedSubtitles?: boolean
  voice?: { src: string; text: string; duration: number; id: string }
}
