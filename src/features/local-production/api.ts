export async function localApi<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options)
  const result: unknown = await response.json()
  if (!response.ok) {
    const value = result && typeof result === 'object' ? result as Record<string, unknown> : {}
    const error = value.error && typeof value.error === 'object' ? value.error as Record<string, unknown> : {}
    throw new Error(typeof error.message === 'string' ? error.message : typeof value.message === 'string' ? value.message : `操作失败（${response.status}）`)
  }
  return result as T
}
export const jsonRequest = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
