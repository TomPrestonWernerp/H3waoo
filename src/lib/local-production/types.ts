export type LocalQuality = 'preview' | 'quality'
export type LocalOperation = 'plan' | 'episode' | 'render' | 'edit'
export interface LocalCharacter { id: string; name: string; description: string; voice: string; reference?: string; voiceReference?: string }
export interface LocalLocation { id: string; name: string; description: string; reference?: string }
export interface LocalShot {
  id: string
  characterIds: string[]
  locationId: string
  description: string
  imagePrompt: string
  videoPrompt: string
  shotType?: string
  cameraMove?: string
  photographyRules?: string
  actingNotes?: string
  narration: string
  speakerId: string
  duration: number
  motionReference?: string
  imageReference?: string
}
export interface LocalPlan { title: string; style: string; characters: LocalCharacter[]; locations: LocalLocation[]; shots: LocalShot[] }
export interface LocalArtifact { file: string; sha256: string; duration?: number }
export interface ComfyExecution { promptId: string; outputNode: string; kind: 'image' | 'video'; taskId: string }
export interface LocalManifest {
  version: 1
  planHash: string
  artifacts: Record<string, LocalArtifact>
  executions: Record<string, ComfyExecution>
  inspections?: Record<string, import('./visual-quality').VisualQualityReport>
  speechInspections?: Record<string, import('./speech-quality').SpeechQualityReport>
}
export interface LocalContext {
  taskId: string
  projectId: string
  episodeId: string
  quality: LocalQuality
  signal: AbortSignal
  checkpoint: () => Promise<void>
  progress: (percent: number, message: string) => Promise<void>
}
export type ComfyInput = string | number | boolean | [string, number]
export type ComfyGraph = Record<string, { class_type: string; inputs: Record<string, ComfyInput> }>
