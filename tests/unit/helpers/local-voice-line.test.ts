import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const boundary = vi.hoisted(() => ({ http: vi.fn(), select: vi.fn(), apiKey: vi.fn(), upload: vi.fn(), update: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  novelPromotionVoiceLine: { findUnique: async () => ({ id: 'line-1', episodeId: 'episode-1', speaker: '林浩', content: '门外有人吗？', emotionPrompt: null }), update: boundary.update },
  novelPromotionEpisode: { findUnique: async () => ({ speakerVoices: null }) },
  novelPromotionProject: { findUnique: async () => ({ characters: [{ name: '林浩', voiceId: 'local-voice-123', customVoiceUrl: 'voice/preview.wav' }] }) },
} }))
vi.mock('@/lib/api-config', () => ({ resolveModelSelectionOrSingle: boundary.select, getAudioApiKey: boundary.apiKey, getProviderKey: (value: string) => value }))
vi.mock('@/lib/local-production/transport', () => ({ fetchLocal: boundary.http }))
vi.mock('@/lib/cos', () => ({ uploadToCOS: boundary.upload, getSignedUrl: (key: string) => '/api/files/' + key,
  toFetchableUrl: (value: string) => value, extractCOSKey: (value: string) => value, imageUrlToBase64: vi.fn() }))
import { generateVoiceLine } from '@/lib/voice/generate-voice-line'

describe('local character dialogue synthesis', () => {
  const audio = Buffer.alloc(104)
  audio.write('RIFF'); audio.write('WAVE', 8)
  beforeEach(() => {
    vi.clearAllMocks(); vi.stubEnv('LOCAL_RUNTIME_TOKEN', 'test-token')
    vi.stubEnv('LOCAL_PRODUCTION_ROOT', 'D:/MinMaxH3/temp/local-voice-line-tests')
    boundary.select.mockResolvedValue({ provider: 'local', modelId: 'qwen3-tts-1.7b-base', modelKey: 'local::qwen3-tts-1.7b-base' })
    boundary.upload.mockImplementation(async (_bytes: Buffer, key: string) => key)
    boundary.http.mockImplementation(async (url: string) => Response.json(url.endsWith('/queue') ? { queue_running: [], queue_pending: [] }
      : url.endsWith('/activate') ? { stage: 'idle' } : { audioBase64: audio.toString('base64'), duration: 1.25, sampleRate: 24000, responseFormat: 'wav' }))
  })
  afterEach(() => vi.unstubAllEnvs())
  it('local deployment with a designed character voice -> clones that voice and persists actual audio without FAL keys', async () => {
    const result = await generateVoiceLine({ projectId: 'project-1', episodeId: 'episode-1', lineId: 'line-1', userId: 'user-1' })
    expect(boundary.select).toHaveBeenCalledWith('user-1', 'local::qwen3-tts-1.7b-base', 'audio')
    expect(boundary.apiKey.mock.calls).toEqual([])
    const call = boundary.http.mock.calls.find(([url]) => url.endsWith('/voice-clone'))!
    expect(JSON.parse(call[1].body)).toEqual({ user_id: 'user-1', voice_id: 'local-voice-123', text: '门外有人吗？', language: 'zh' })
    expect(boundary.upload).toHaveBeenCalledWith(audio, 'voice/project-1/episode-1/line-1.wav')
    expect(boundary.update).toHaveBeenCalledWith({ where: { id: 'line-1' }, data: { audioUrl: 'voice/project-1/episode-1/line-1.wav', audioDuration: 1250 } })
    expect(result.audioDuration).toBe(1250)
  })
  it('cancelled voice task -> does not synthesize, upload or write a dialogue result', async () => {
    await expect(generateVoiceLine({ projectId: 'project-1', lineId: 'line-1', userId: 'user-1',
      checkCancelled: async () => { throw new Error('Cancelled by user') },
    })).rejects.toThrow('Cancelled by user')
    expect(boundary.http.mock.calls).toEqual([])
    expect(boundary.upload.mock.calls).toEqual([])
    expect(boundary.update.mock.calls).toEqual([])
  })
})
