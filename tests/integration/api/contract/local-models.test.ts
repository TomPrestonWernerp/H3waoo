import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { installAuthMocks, mockAuthenticated, mockUnauthenticated, resetAuthMockState } from '../../../helpers/auth'
import { buildMockRequest } from '../../../helpers/request'
const boundary = vi.hoisted(() => ({ http: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() }))
vi.mock('@/lib/local-production/transport', () => ({ fetchLocal: boundary.http }))
vi.mock('@/lib/prisma', () => ({ prisma: { userPreference: { findUnique: boundary.findUnique, upsert: boundary.upsert } } }))
vi.mock('@/lib/crypto-utils', () => ({ encryptApiKey: (value: string) => `enc:${value}`, decryptApiKey: (value: string) => value.replace(/^enc:/, '') }))
import { LOCAL_DEFAULTS } from '@/lib/local-production/model-definitions'

describe('local models in existing settings routes', () => {
  beforeEach(() => {
    vi.clearAllMocks(); resetAuthMockState(); installAuthMocks(); mockAuthenticated('user-1')
    vi.stubEnv('LOCAL_RUNTIME_TOKEN', 'test-auth'); vi.stubEnv('BILLING_MODE', 'OFF')
    const directory = path.resolve('D:/MinMaxH3/temp/waoo-model-route-tests'); mkdirSync(directory, { recursive: true })
    const template = path.join(directory, 'template.json'); writeFileSync(template, JSON.stringify({ '136': { class_type: 'MiniMaxH3ReferenceToVideo', inputs: {} } }))
    vi.stubEnv('LOCAL_H3_TEMPLATE', template)
    boundary.findUnique.mockResolvedValue({ customModels: null, customProviders: JSON.stringify([{ id: 'minimax', name: 'MiniMax Cloud', apiKey: 'enc:existing-cloud-key' }]) })
    boundary.upsert.mockResolvedValue({ id: 'pref' })
    boundary.http.mockImplementation(async (url: string) => {
      const route = new URL(url).pathname
      const nodes = ['UNETLoader','CLIPLoader','VAELoader','EmptyFlux2LatentImage','Flux2Scheduler','ReferenceLatent','SamplerCustomAdvanced','SaveImage','MiniMaxH3ReferenceToVideo']
      const payload = route === '/models' ? { models: ['qwen3-8b-q4','qwen3-tts-0.6b','whisper-large-v3-turbo'] } : route === '/object_info' ? Object.fromEntries(nodes.map((name) => [name, {}])) : route.endsWith('diffusion_models') ? ['flux-2-klein-base-4b.safetensors', 'minimax_h3_ref2va_pruned_int8_convrot.safetensors'] : route.endsWith('text_encoders') ? ['qwen_3_4b_fp4_flux2.safetensors'] : route.endsWith('vae') ? ['flux2-vae.safetensors'] : []
      return new Response(JSON.stringify(payload))
    })
  })
  afterEach(() => vi.unstubAllEnvs())
  it('unauthenticated discovery -> returns 401 without scanning private local services', async () => {
    mockUnauthenticated()
    const route = await import('@/app/api/user/models/route')
    const response = await route.GET(buildMockRequest({ path: '/api/user/models' }))
    expect(response.status).toBe(401)
    expect(boundary.http.mock.calls).toEqual([])
  })
  it('cloud customModels empty -> project model dropdown includes native H3 with genuine audio capabilities', async () => {
    const route = await import('@/app/api/user/models/route')
    const response = await route.GET(buildMockRequest({ path: '/api/user/models' }))
    const data = await response.json()
    expect(response.status).toBe(200)
    expect(data.video).toEqual([expect.objectContaining({ value: 'local::h3-ref2va-int8', provider: 'local', capabilities: { video: expect.objectContaining({ firstlastframe: false, generateAudioOptions: [true], fpsOptions: [24] }) } })])
    expect(data.llm[0].value).toBe('local::qwen3-8b-q4')
    expect(data.image[0].value).toBe('local::flux2-klein-4b')
    expect(data.lipsync).toEqual([])
  })
  it('apply local defaults -> persists selections and quality settings while leaving existing cloud keys untouched', async () => {
    const route = await import('@/app/api/user/api-config/route')
    const response = await route.PUT(buildMockRequest({ path: '/api/user/api-config', method: 'PUT', body: { defaultModels: LOCAL_DEFAULTS, capabilityDefaults: { 'local::flux2-klein-4b': { resolution: 'local-quality' }, 'local::h3-ref2va-int8': { duration: 5, fps: 24, resolution: 'local-quality', generationMode: 'normal', generateAudio: true } } } }))
    expect(response.status).toBe(200)
    const saved = boundary.upsert.mock.calls[0][0].update
    expect(saved.analysisModel).toBe('local::qwen3-8b-q4')
    expect(saved.videoModel).toBe('local::h3-ref2va-int8')
    expect(saved.lipSyncModel).toBeNull()
    expect(saved).not.toHaveProperty('customProviders')
    expect(saved).not.toHaveProperty('customModels')
    expect(JSON.parse(saved.capabilityDefaults)['local::h3-ref2va-int8']).toEqual({ duration: 5, fps: 24, resolution: 'local-quality', generationMode: 'normal', generateAudio: true })
  })
  it('H3 supplied as analysis model -> returns error and does not save a misleading selection', async () => {
    const route = await import('@/app/api/user/api-config/route')
    const response = await route.PUT(buildMockRequest({ path: '/api/user/api-config', method: 'PUT', body: { defaultModels: { analysisModel: 'local::h3-ref2va-int8' } } }))
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(boundary.upsert.mock.calls).toEqual([])
  })
  it('Base and VoiceDesign installed -> dialogue selector exposes only the local reference-cloning model without an API key', async () => {
    const original = boundary.http.getMockImplementation()!
    boundary.http.mockImplementation((url: string, options: unknown) => new URL(url).pathname === '/models'
      ? Promise.resolve(Response.json({ models: ['qwen3-8b-q4', 'qwen3-tts-0.6b', 'qwen3-tts-1.7b-design', 'qwen3-tts-1.7b-base'] })) : original(url, options))
    const route = await import('@/app/api/user/models/route')
    const response = await route.GET(buildMockRequest({ path: '/api/user/models' }))
    expect(response.status).toBe(200)
    expect((await response.json()).audio).toEqual([expect.objectContaining({ value: 'local::qwen3-tts-1.7b-base', provider: 'local' })])
  })
})
