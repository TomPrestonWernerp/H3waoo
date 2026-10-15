import type OpenAI from 'openai'
import { withLocalGpu } from '@/lib/local-production/gpu-lock'
import { runtimeRequest, withRuntimeRelease } from '@/lib/local-production/runtime'
import { recordCompletionUsage } from './runtime-shared'
import { waitForComfyIdle } from '@/lib/local-production/gpu-availability'

export async function localChatCompletion(modelKey: string, messages: { role: 'user' | 'assistant' | 'system'; content: string }[], temperature: number, options: { jsonSchema?: Record<string, unknown>; maxTokens?: number } = {}): Promise<OpenAI.Chat.Completions.ChatCompletion> {
  const signal = AbortSignal.timeout(20 * 60 * 1000)
  const checkpoint = async () => { signal.throwIfAborted() }
  const result = await withLocalGpu(signal, checkpoint, async () => {
    await waitForComfyIdle(signal, checkpoint, async () => {})
    return withRuntimeRelease(() => runtimeRequest<{ completion: OpenAI.Chat.Completions.ChatCompletion }>('/chat', {
      messages, temperature, json_output: Boolean(options.jsonSchema),
      ...(options.jsonSchema ? { json_schema: options.jsonSchema } : {}),
      ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
    }, signal))
  })
  const completion = result.completion
  if (!completion?.choices?.[0]?.message?.content || !completion.usage) throw new Error('本地文字模型未返回内容或真实用量')
  completion.model = modelKey
  recordCompletionUsage(modelKey, completion)
  return completion
}
