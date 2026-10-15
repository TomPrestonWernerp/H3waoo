import { setTimeout as delay } from 'node:timers/promises'
import { comfyRequest } from './comfy'

export async function waitForComfyIdle(signal: AbortSignal, checkpoint: () => Promise<void>, waiting: (running: number, pending: number) => Promise<void>): Promise<boolean> {
  let waited = false
  while (true) {
    signal.throwIfAborted()
    await checkpoint()
    const queue = await comfyRequest('/queue', undefined, signal) as { queue_running?: unknown; queue_pending?: unknown }
    if (!Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending)) throw new Error('ComfyUI 队列返回格式无效，无法安全切换显卡模型')
    if (!queue.queue_running.length && !queue.queue_pending.length) return waited
    waited = true
    await waiting(queue.queue_running.length, queue.queue_pending.length)
    await delay(5000, undefined, { signal })
  }
}
