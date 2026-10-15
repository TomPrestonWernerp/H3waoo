import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { designLocalVoice, generateLocalSpeech } from '@/lib/local-production/voice'

const boundary = vi.hoisted(() => ({ http: vi.fn() }))
vi.mock('@/lib/local-production/transport', () => ({ fetchLocal: boundary.http }))
vi.mock('@/lib/cos', () => ({ toFetchableUrl: (value: string) => value }))

function wav() {
  const data = Buffer.alloc(104)
  data.write('RIFF', 0); data.writeUInt32LE(96, 4); data.write('WAVE', 8)
  return data.toString('base64')
}
describe('offline local voice adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('LOCAL_PRODUCTION_ROOT', 'D:/MinMaxH3/temp/local-voice-tests')
    boundary.http.mockImplementation(async (url: string) => {
      const route = new URL(url).pathname
      if (route === '/queue') return Response.json({ queue_running: [], queue_pending: [] })
      if (route === '/activate') return Response.json({ stage: 'idle' })
      return Response.json({ success: true, voiceId: 'local-voice-123', audioBase64: wav(), duration: 1.25, sampleRate: 24000, responseFormat: 'wav' })
    })
  })
  afterEach(() => vi.unstubAllEnvs())

  it('described voice -> sends actual prompt and preview to local runtime without any cloud requests', async () => {
    const checkpoint = vi.fn(async () => {})
    const result = await designLocalVoice({ voicePrompt: '年轻学生男声', previewText: '这是声音设计的试听文本。', language: 'zh' }, 'user-1', { checkpoint })
    const call = boundary.http.mock.calls.find(([url]) => url.endsWith('/voice-design'))!
    expect(JSON.parse(call[1].body)).toEqual({ user_id: 'user-1', voice_prompt: '年轻学生男声', preview_text: '这是声音设计的试听文本。', language: 'zh' })
    expect(result.audioBase64).toBe(wav())
    expect(boundary.http.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/queue', '/voice-design', '/activate'])
  })
  it('saved designed voice -> uses its owner and voice ID for new dialogue instead of downloading or redesigning it', async () => {
    const result = await generateLocalSpeech({ userId: 'user-1', voiceId: 'local-voice-123', referenceAudioUrl: 'https://never-fetch.invalid/preview.wav', text: '门外有人吗？' }, {})
    const call = boundary.http.mock.calls.find(([url]) => url.endsWith('/voice-clone'))!
    expect(JSON.parse(call[1].body)).toEqual({ user_id: 'user-1', voice_id: 'local-voice-123', text: '门外有人吗？', language: 'zh' })
    expect(result).toEqual({ audioData: Buffer.from(wav(), 'base64'), audioDuration: 1250 })
  })
  it('invalid native audio -> rejects it and releases the model instead of publishing a fake success', async () => {
    const original = boundary.http.getMockImplementation()!
    boundary.http.mockImplementation((url: string, options: unknown) => url.endsWith('/voice-design') ? Response.json({ success: true, voiceId: 'local-voice-123', audioBase64: '', duration: 0, responseFormat: 'wav' }) : original(url, options))
    await expect(designLocalVoice({ voicePrompt: '男声', previewText: '这是一段试听文本。' }, 'user-1', {})).rejects.toThrow('有效 WAV')
    expect(JSON.parse(boundary.http.mock.calls.at(-1)![1].body)).toEqual({ stage: 'idle' })
  })
  it('cancelled while checking GPU availability -> never starts synthesis or frees a user task', async () => {
    await expect(designLocalVoice({ voicePrompt: '男声', previewText: '这是一段试听文本。' }, 'user-1', {
      checkpoint: async () => { throw new Error('Task cancelled') },
    })).rejects.toThrow('Task cancelled')
    expect(boundary.http.mock.calls).toEqual([])
  })
})
