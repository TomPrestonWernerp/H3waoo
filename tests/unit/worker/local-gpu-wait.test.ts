import type { Job } from 'bullmq'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskJobData } from '@/lib/task/types'
const boundary = vi.hoisted(() => ({ http: vi.fn(), active: vi.fn(), progress: vi.fn() }))
vi.mock('@/lib/local-production/transport', () => ({ fetchLocal: boundary.http }))
vi.mock('@/lib/task/service', () => ({ isTaskActive: boundary.active }))
vi.mock('@/lib/workers/shared', () => ({ reportTaskProgress: boundary.progress }))
import { waitForLocalTextGpu } from '@/lib/workers/handlers/local-gpu-wait'

function job(model = 'local::qwen3-8b-q4') { return { data: { taskId: 'task-1', payload: { model } } } as Job<TaskJobData> }
describe('local text queue waits for ComfyUI', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); boundary.active.mockResolvedValue(true); boundary.progress.mockResolvedValue(undefined) })
  afterEach(() => vi.useRealTimers())
  it('ComfyUI busy then idle -> reports actual waiting count and continues without interrupting existing video', async () => {
    boundary.http.mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[1, 'user-video']], queue_pending: [] }))).mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [], queue_pending: [] })))
    const waiting = waitForLocalTextGpu(job())
    await vi.advanceTimersByTimeAsync(5100); await waiting
    expect(boundary.progress.mock.calls[0][2]).toMatchObject({ stage: 'local_gpu_wait', stepTitle: '等待显卡空闲', message: '等待显卡空闲：ComfyUI 正在运行 1 个任务、排队 0 个。已有任务会继续运行，结束后自动开始本地文字创作。' })
    expect(boundary.progress.mock.calls[1][2]).toMatchObject({ stage: 'local_gpu_ready', done: true })
    expect(boundary.http.mock.calls.map((call) => new URL(call[0]).pathname)).toEqual(['/queue', '/queue'])
    expect(boundary.http.mock.calls.every((call) => !call[1].method)).toBe(true)
  })
  it('task cancelled while waiting -> stops polling without freeing VRAM or invoking the model', async () => {
    boundary.http.mockResolvedValue(new Response(JSON.stringify({ queue_running: [[1, 'user-video']], queue_pending: [] })))
    boundary.active.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const waiting = expect(waitForLocalTextGpu(job())).rejects.toThrow('已取消等待显卡空闲')
    await vi.advanceTimersByTimeAsync(5100); await waiting
    expect(boundary.http.mock.calls.map((call) => new URL(call[0]).pathname)).toEqual(['/queue'])
  })
  it('cloud text model -> does not wait for the local GPU', async () => {
    await waitForLocalTextGpu(job('google::gemini'))
    expect(boundary.http.mock.calls).toEqual([])
    expect(boundary.progress.mock.calls).toEqual([])
  })
})
