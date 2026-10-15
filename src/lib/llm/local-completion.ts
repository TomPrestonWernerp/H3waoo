import type OpenAI from 'openai'
import { withLocalGpu } from '@/lib/local-production/gpu-lock'
import { runtimeRequest, withRuntimeRelease } from '@/lib/local-production/runtime'
import { recordCompletionUsage } from './runtime-shared'

export async function localChatCompletion(modelKey: string, messages: { role: 'user' | 'assistant' | 'system'; content: string }[], temperature: number): Promise<OpenAI.Chat.Completions.ChatCompletion> {
  const signal = AbortSignal.timeout(20 * 60 * 1000)
  const result = await withLocalGpu(signal, async () => { signal.throwIfAborted() }, () => withRuntimeRelease(() => runtimeRequest<{ completion: OpenAI.Chat.Completions.ChatCompletion }>('/chat', { messages, temperature, json_output: false }, signal)))
  const completion = result.completion
  if (!completion?.choices?.[0]?.message?.content || !completion.usage) throw new Error('本地文字模型未返回内容或真实用量')
  completion.model = modelKey
  recordCompletionUsage(modelKey, completion)
  return completion
}
