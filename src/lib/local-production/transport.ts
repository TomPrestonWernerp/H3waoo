import { Agent, fetch as undiciFetch } from 'undici'

// Desktop may briefly pause accepting host connections while a GPU model is loaded.
// Use an explicit connect timeout; AbortSignal alone does not change Undici's 10s default.
const dispatcher = new Agent({ connect: { timeout: 60000 }, connections: 16, pipelining: 0 })
export function fetchLocal(url: string, init?: Parameters<typeof undiciFetch>[1]) {
  return undiciFetch(url, { ...init, dispatcher })
}
