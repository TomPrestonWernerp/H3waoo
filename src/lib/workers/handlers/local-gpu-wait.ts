import type { Job } from 'bullmq'
import type { TaskJobData } from '@/lib/task/types'
import { isTaskActive } from '@/lib/task/service'
import { TaskTerminatedError } from '@/lib/task/errors'
import { waitForComfyIdle } from '@/lib/local-production/gpu-availability'
import { reportTaskProgress } from '../shared'

export async function waitForLocalTextGpu(job: Job<TaskJobData>) {
  const payload = job.data.payload || {}
  const model = payload.model || payload.analysisModel
  if (typeof model !== 'string' || !model.startsWith('local::')) return
  const signal = AbortSignal.timeout(2 * 60 * 60 * 1000)
  const waited = await waitForComfyIdle(signal, async () => {
    if (!await isTaskActive(job.data.taskId)) throw new TaskTerminatedError(job.data.taskId, '已取消等待显卡空闲')
  }, async (running, pending) => {
    await reportTaskProgress(job, 5, { stage: 'local_gpu_wait', stageLabel: '等待显卡空闲', stepId: 'local_gpu_wait', stepTitle: '等待显卡空闲', stepIndex: 1, stepTotal: 1, displayMode: 'detail', message: `等待显卡空闲：ComfyUI 正在运行 ${running} 个任务、排队 ${pending} 个。已有任务会继续运行，结束后自动开始本地文字创作。` })
  })
  if (waited) await reportTaskProgress(job, 8, { stage: 'local_gpu_ready', stageLabel: '显卡已空闲', stepId: 'local_gpu_wait', stepTitle: '等待显卡空闲', done: true, displayMode: 'detail', message: '显卡已空闲，开始本地文字创作。' })
}
