import { localConfig } from './config'
import { fetchLocal } from './transport'

export async function runtimeRequest<T>(route: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetchLocal(`${localConfig().runtimeUrl}${route}`, {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.LOCAL_RUNTIME_TOKEN || ''}` },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20 * 60 * 1000)]) : AbortSignal.timeout(20 * 60 * 1000),
  })
  if (!response.ok) throw new Error(`Local runtime ${route}: HTTP ${response.status}: ${(await response.text()).slice(0, 1800)}`)
  return await response.json() as T
}

export async function withRuntimeRelease<T>(action: () => Promise<T>): Promise<T> {
  let result: T
  try { result = await action() } catch (primaryError) {
    try { await runtimeRequest('/activate', { stage: 'idle' }) } catch (cleanupError) {
      const primary = primaryError instanceof Error ? primaryError.message : String(primaryError)
      const cleanup = cleanupError instanceof Error ? cleanupError.message : String(cleanupError)
      throw new Error(`${primary}; model cleanup also failed: ${cleanup}`, { cause: primaryError })
    }
    throw primaryError
  }
  await runtimeRequest('/activate', { stage: 'idle' })
  return result
}
