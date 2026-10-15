import { readFile } from 'node:fs/promises'
import { localConfig } from './config'
import { fetchLocal } from './transport'
import { LOCAL_MODELS, localDeploymentEnabled, type LocalModelCatalog } from './model-definitions'
import type { ComfyGraph } from './types'
import { findBuiltinCapabilities } from '@/lib/model-capabilities/catalog'

function strings(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) throw new Error('模型清单格式无效')
  return value
}
async function query(origin: string, route: string): Promise<unknown> {
  const response = await fetchLocal(`${origin}${route}`, { headers: { Authorization: `Bearer ${process.env.LOCAL_RUNTIME_TOKEN || ''}` }, signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`${route}: HTTP ${response.status}`)
  return response.json()
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

// Read-only discovery; never loads models, frees VRAM, or submits a ComfyUI job.
export async function discoverLocalModels(): Promise<LocalModelCatalog> {
  const catalog: LocalModelCatalog = { enabled: localDeploymentEnabled(), checkedAt: new Date().toISOString(), services: { comfy: { connected: false }, runtime: { connected: false } }, models: [], files: {} }
  if (!catalog.enabled) return catalog
  const config = localConfig()
  const [comfy, runtime] = await Promise.allSettled([
    (async () => {
      const categories = ['diffusion_models', 'text_encoders', 'vae', 'loras']
      const entries = await Promise.all(categories.map(async (category) => [category, strings(await query(config.comfyUrl, `/models/${category}`))] as const))
      const graph = JSON.parse((await readFile(config.h3Template, 'utf8')).replace(/^\uFEFF/, '')) as ComfyGraph
      const nodes = await query(config.comfyUrl, '/object_info')
      if (!nodes || typeof nodes !== 'object') throw new Error('ComfyUI 节点清单无效')
      return { files: Object.fromEntries(entries), graph, nodes: new Set(Object.keys(nodes)) }
    })(),
    query(config.runtimeUrl, '/models'),
  ])
  if (comfy.status === 'fulfilled') { catalog.services.comfy.connected = true; catalog.files = comfy.value.files }
  else catalog.services.comfy.error = message(comfy.reason)
  let runtimeModels: string[] = []
  if (runtime.status === 'fulfilled') {
    try {
      const data = runtime.value as { models?: unknown }
      runtimeModels = strings(data.models)
      catalog.services.runtime.connected = true
    } catch (error) { catalog.services.runtime.error = message(error) }
  } else catalog.services.runtime.error = message(runtime.reason)
  catalog.models = LOCAL_MODELS.map((model) => {
    const issues: string[] = []
    if (!catalog.services.runtime.connected) issues.push(`本地运行时未连接：${catalog.services.runtime.error}`)
    // Native text/TTS stage switching also checks and releases ComfyUI models.
    if (model.source === 'runtime' && comfy.status === 'rejected') issues.push(`显卡调度依赖 ComfyUI：${message(comfy.reason)}`)
    if (model.source === 'runtime' && catalog.services.runtime.connected && !runtimeModels.includes(model.modelId)) issues.push('本地权重或执行程序不完整')
    if (model.source === 'comfy') {
      if (comfy.status === 'rejected') issues.push(`ComfyUI 未就绪：${message(comfy.reason)}`)
      else {
        const { files, graph, nodes } = comfy.value
        if (model.type === 'video' && !files.diffusion_models?.includes('minimax_h3_ref2va_pruned_int8_convrot.safetensors')) issues.push('缺少 diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors')
        const required = model.type === 'image'
          ? [['diffusion_models', config.imageModel], ['text_encoders', config.imageEncoder], ['vae', config.imageVae]]
          : Object.values(graph).flatMap((node) => Object.entries(node.inputs).flatMap(([key, value]) => {
            const categories: Record<string, string> = { unet_name: 'diffusion_models', clip_name: 'text_encoders', vae_name: 'vae', lora_name: 'loras' }
            const category = categories[key]
            return category && typeof value === 'string' ? [[category, value]] : []
          }))
        for (const [category, file] of required) if (!files[category]?.includes(file)) issues.push(`缺少 ${category}/${file}`)
        const classes = model.type === 'image'
          ? ['UNETLoader', 'CLIPLoader', 'VAELoader', 'EmptyFlux2LatentImage', 'Flux2Scheduler', 'ReferenceLatent', 'SamplerCustomAdvanced', 'SaveImage']
          : Object.values(graph).map((node) => node.class_type)
        for (const name of new Set(classes)) if (!nodes.has(name)) issues.push(`缺少节点 ${name}`)
      }
    }
    return { ...model, ready: issues.length === 0, issues, capabilities: findBuiltinCapabilities(model.type, model.provider, model.modelId) }
  })
  return catalog
}

export async function requireLocalModel(modelKey: string, type: string) {
  const catalog = await discoverLocalModels()
  const model = catalog.models.find((item) => item.modelKey === modelKey && item.type === type)
  if (!model) throw new Error(`LOCAL_MODEL_NOT_SUPPORTED: ${modelKey} (${type})`)
  if (!model.ready) throw new Error(`LOCAL_MODEL_NOT_READY: ${model.name}: ${model.issues.join('；')}`)
  return model
}
