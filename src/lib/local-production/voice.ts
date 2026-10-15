import { runtimeRequest, withRuntimeRelease } from './runtime'
import { withLocalGpu } from './gpu-lock'
import { waitForComfyIdle } from './gpu-availability'
import { toFetchableUrl } from '@/lib/cos'
import type { VoiceDesignInput, VoiceDesignResult } from '@/lib/qwen-voice-design'

export const LOCAL_CLONE_MODEL = 'local::qwen3-tts-1.7b-base'
type VoiceContext = {
  checkpoint?: () => Promise<void>
  waiting?: (running: number, pending: number) => Promise<void>
}
type NativeAudio = { audioBase64: string; duration: number; sampleRate: number; responseFormat: string }

function decodeAudio(result: NativeAudio) {
  const bytes = Buffer.from(result.audioBase64, 'base64')
  if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE'
    || !Number.isFinite(result.duration) || result.duration <= 0 || result.responseFormat !== 'wav') {
    throw new Error('本地语音模型未返回有效 WAV 音频')
  }
  return { audioData: bytes, audioDuration: Math.round(result.duration * 1000) }
}

async function withVoiceGpu<T>(context: VoiceContext, action: (signal: AbortSignal) => Promise<T>) {
  const signal = AbortSignal.timeout(55 * 60 * 1000)
  const checkpoint = async () => { signal.throwIfAborted(); await context.checkpoint?.() }
  return withLocalGpu(signal, checkpoint, async () => {
    await waitForComfyIdle(signal, checkpoint, context.waiting || (async () => {}))
    return withRuntimeRelease(async () => {
      const result = await action(signal)
      await checkpoint()
      return result
    })
  })
}

export async function designLocalVoice(input: VoiceDesignInput, userId: string, context: VoiceContext): Promise<VoiceDesignResult> {
  return withVoiceGpu(context, async (signal) => {
    const result = await runtimeRequest<NativeAudio & VoiceDesignResult>('/voice-design', {
      user_id: userId, voice_prompt: input.voicePrompt, preview_text: input.previewText, language: input.language || 'zh',
    }, signal)
    decodeAudio(result)
    if (!result.success || !result.voiceId?.startsWith('local-voice-')) throw new Error('本地声音设计未返回有效音色 ID')
    return result
  })
}

export async function localReference(source: string, signal: AbortSignal) {
  const target = toFetchableUrl(source)
  const url = new URL(target)
  if (url.protocol !== 'data:' && (!['http:', 'https:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', 'host.docker.internal'].includes(url.hostname))) {
    throw new Error('本地配音参考音频请先上传到本机资产库')
  }
  const response = await fetch(target, { signal })
  if (!response.ok) throw new Error(`Cannot read local voice reference: HTTP ${response.status}`)
  if (Number(response.headers.get('content-length')) > 50 * 1024 * 1024) throw new Error('参考音频超过 50 MB')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!bytes.length || bytes.length > 50 * 1024 * 1024) throw new Error('参考音频为空或超过 50 MB')
  return bytes.toString('base64')
}

export async function generateLocalSpeech(input: {
  userId: string; voiceId?: string | null; referenceAudioUrl: string; text: string
}, context: VoiceContext) {
  return withVoiceGpu(context, async (signal) => {
    const designedVoice = input.voiceId?.startsWith('local-voice-')
    const result = await runtimeRequest<NativeAudio>('/voice-clone', {
      user_id: input.userId, text: input.text, language: 'zh',
      ...(designedVoice ? { voice_id: input.voiceId } : { reference_audio_base64: await localReference(input.referenceAudioUrl, signal) }),
    }, signal)
    return decodeAudio(result)
  })
}
