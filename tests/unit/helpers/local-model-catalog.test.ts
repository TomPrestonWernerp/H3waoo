import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const http = vi.hoisted(() => ({ fetch: vi.fn() }))
const database = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock('@/lib/local-production/transport', () => ({ fetchLocal: http.fetch }))
vi.mock('@/lib/prisma', () => ({ prisma: { userPreference: { findUnique: database.findUnique } } }))
import { discoverLocalModels } from '@/lib/local-production/model-catalog'
import { resolveModelSelection } from '@/lib/api-config'

const directory = path.resolve('D:/MinMaxH3/temp/waoo-model-catalog-tests')
const files: Record<string, string[]> = {
  diffusion_models: ['flux-2-klein-base-4b.safetensors', 'minimax_h3_ref2va_pruned_int8_convrot.safetensors'],
  text_encoders: ['qwen_3_4b_fp4_flux2.safetensors'], vae: ['flux2-vae.safetensors'], loras: ['turbo.safetensors'],
}
describe('local model discovery and selection', () => {
  beforeEach(() => {
    vi.clearAllMocks(); vi.stubEnv('LOCAL_RUNTIME_TOKEN', 'test-runtime-auth')
    mkdirSync(directory, { recursive: true })
    const file = path.join(directory, 'template.json')
    writeFileSync(file, JSON.stringify({ '136': { class_type: 'MiniMaxH3ReferenceToVideo', inputs: { unet_name: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors' } }, '145': { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'turbo.safetensors' } } }))
    vi.stubEnv('LOCAL_H3_TEMPLATE', file)
    http.fetch.mockImplementation(async (url: string) => {
      const route = new URL(url).pathname
      const nodes = ['UNETLoader','CLIPLoader','VAELoader','EmptyFlux2LatentImage','Flux2Scheduler','ReferenceLatent','SamplerCustomAdvanced','SaveImage','MiniMaxH3ReferenceToVideo','LoraLoaderModelOnly']
      const payload = route === '/models' ? { models: ['qwen3-8b-q4', 'qwen3-tts-0.6b', 'qwen3-tts-1.7b-design', 'qwen3-tts-1.7b-base'] } : route === '/object_info' ? Object.fromEntries(nodes.map((node) => [node, {}])) : files[route.split('/').pop() || '']
      return new Response(JSON.stringify(payload), { status: 200 })
    })
  })
  afterEach(() => vi.unstubAllEnvs())
  it('empty cloud configuration -> discovers H3, Flux, Qwen and TTS without an API key', async () => {
    const result = await discoverLocalModels()
    expect(result.models.map((model) => [model.modelKey, model.ready])).toEqual([
      ['local::qwen3-8b-q4', true], ['local::flux2-klein-4b', true], ['local::h3-ref2va-int8', true], ['local::qwen3-tts-0.6b', true], ['local::qwen3-tts-1.7b-design', true], ['local::qwen3-tts-1.7b-base', true],
    ])
    expect(result.files.loras).toEqual(['turbo.safetensors'])
    expect(result.models.find((model) => model.type === 'video')?.capabilities?.video?.generateAudioOptions).toEqual([true])
    expect(http.fetch.mock.calls.every((call) => call[1].method === undefined)).toBe(true)
  })
  it('local H3 selected without saved cloud provider -> resolves local video and never reads API keys', async () => {
    expect(await resolveModelSelection('user-1', 'local::h3-ref2va-int8', 'video')).toEqual({ provider: 'local', modelId: 'h3-ref2va-int8', modelKey: 'local::h3-ref2va-int8', mediaType: 'video' })
    expect(database.findUnique.mock.calls).toEqual([])
  })
  it('ComfyUI connection failed -> marks text GPU scheduling and local video unavailable with the connection error', async () => {
    const implementation = http.fetch.getMockImplementation()!
    http.fetch.mockImplementation((url: string, options: unknown) => url.includes(':8188') ? Promise.reject(new Error('ComfyUI offline')) : implementation(url, options))
    const result = await discoverLocalModels()
    expect(result.models.find((model) => model.type === 'llm')).toMatchObject({ ready: false, issues: ['显卡调度依赖 ComfyUI：ComfyUI offline'] })
    await expect(resolveModelSelection('user-1', 'local::h3-ref2va-int8', 'video')).rejects.toThrow('ComfyUI offline')
  })
  it('image checkpoint removed -> rejects Flux and identifies the exact missing file', async () => {
    const implementation = http.fetch.getMockImplementation()!
    http.fetch.mockImplementation((url: string, options: unknown) => url.endsWith('/models/diffusion_models') ? Promise.resolve(new Response(JSON.stringify(['minimax_h3_ref2va_pruned_int8_convrot.safetensors']))) : implementation(url, options))
    const result = await discoverLocalModels()
    expect(result.models.find((model) => model.type === 'image')).toMatchObject({ ready: false, issues: ['缺少 diffusion_models/flux-2-klein-base-4b.safetensors'] })
  })
  it('video weights selected as text -> rejects type mismatch instead of calling cloud MiniMax', async () => {
    await expect(resolveModelSelection('user-1', 'local::h3-ref2va-int8', 'llm')).rejects.toThrow('LOCAL_MODEL_NOT_SUPPORTED')
  })
  it('local deployment disabled -> never probes host services', async () => {
    vi.stubEnv('LOCAL_RUNTIME_TOKEN', '')
    expect((await discoverLocalModels()).models).toEqual([])
    expect(http.fetch.mock.calls).toEqual([])
  })
})
