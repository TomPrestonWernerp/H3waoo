import type { UnifiedModelType, ModelCapabilities } from '@/lib/model-config-contract'

export const LOCAL_PROVIDER = 'local'
export interface LocalModelDefinition {
  modelId: string
  modelKey: string
  provider: string
  providerName: string
  name: string
  type: UnifiedModelType
  source: 'comfy' | 'runtime'
}
export const LOCAL_MODELS: readonly LocalModelDefinition[] = [
  { modelId: 'qwen3-8b-q4', name: 'Qwen3 8B Q4 · 本地文字', type: 'llm', source: 'runtime' },
  { modelId: 'flux2-klein-4b', name: 'Flux2 Klein 4B · 本地生图/参考修图', type: 'image', source: 'comfy' },
  { modelId: 'h3-ref2va-int8', name: 'MiniMax H3 Ref2VA Pruned INT8 · 本地视频', type: 'video', source: 'comfy' },
  { modelId: 'qwen3-tts-0.6b', name: 'Qwen3 TTS 0.6B · 本地配音', type: 'audio', source: 'runtime' },
  { modelId: 'qwen3-tts-1.7b-design', name: 'Qwen3 TTS 1.7B · 本地声音设计', type: 'audio', source: 'runtime' },
  { modelId: 'qwen3-tts-1.7b-base', name: 'Qwen3 TTS 1.7B Base · 本地角色配音', type: 'audio', source: 'runtime' },
].map((model) => ({ ...model, type: model.type as UnifiedModelType, source: model.source as 'comfy' | 'runtime', modelKey: `local::${model.modelId}`, provider: LOCAL_PROVIDER, providerName: '本地 ComfyUI / 本地运行时' }))

export interface LocalModelStatus extends LocalModelDefinition { ready: boolean; issues: string[]; capabilities?: ModelCapabilities }
export interface LocalModelCatalog {
  enabled: boolean
  checkedAt: string
  services: { comfy: { connected: boolean; error?: string }; runtime: { connected: boolean; error?: string } }
  models: LocalModelStatus[]
  files: Record<string, string[]>
}

export const LOCAL_DEFAULTS = {
  analysisModel: 'local::qwen3-8b-q4',
  characterModel: 'local::flux2-klein-4b',
  locationModel: 'local::flux2-klein-4b',
  storyboardModel: 'local::flux2-klein-4b',
  editModel: 'local::flux2-klein-4b',
  videoModel: 'local::h3-ref2va-int8',
  lipSyncModel: '',
}

export function localDeploymentEnabled(): boolean { return !!process.env.LOCAL_RUNTIME_TOKEN }
