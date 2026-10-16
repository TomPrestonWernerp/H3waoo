import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { localConfig } from './config'
import type { ComfyExecution, ComfyGraph, LocalContext } from './types'
import { fetchLocal } from './transport'
import { stopOwnComfyExecution } from './comfy-cleanup'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid ComfyUI response')
  return value as Record<string, unknown>
}
export async function comfyRequest(route: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
  const response = await fetchLocal(`${localConfig().comfyUrl}${route}`, {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.LOCAL_RUNTIME_TOKEN || ''}` },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000),
  })
  if (!response.ok) throw new Error(`ComfyUI ${route}: HTTP ${response.status}: ${(await response.text()).slice(0, 1000)}`)
  const content = await response.text()
  return content ? JSON.parse(content) as unknown : {}
}
export async function stageReference(source: string): Promise<string> {
  const extension = path.extname(source).toLowerCase()
  if (!['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.wav'].includes(extension)) throw new Error('Unsupported reference media type')
  const name = `waoowaoo/${randomUUID()}${extension}`
  const destination = path.join(localConfig().comfyInput, name)
  await mkdir(path.dirname(destination), { recursive: true })
  await copyFile(source, destination)
  return name
}

export async function runComfy(input: {
  graph: ComfyGraph; execution?: ComfyExecution; outputNode: string; kind: 'image' | 'video'; destination: string
  context: LocalContext; saveExecution: (execution: ComfyExecution) => Promise<void>
}): Promise<void> {
  const { context } = input
  let retained = input.execution
  if (retained && retained.taskId !== context.taskId) {
    const previous = object(await comfyRequest(`/history/${retained.promptId}`, undefined, context.signal))
    const history = previous[retained.promptId]
    if (history && object(object(history).status).status_str === 'error') retained = undefined
  }
  const execution = retained || { promptId: randomUUID(), outputNode: input.outputNode, kind: input.kind, taskId: context.taskId }
  try {
  if (!retained) {
    // Persist the client-generated ID before submitting: a dropped HTTP response must not create a second job.
    await input.saveExecution(execution)
    const submitted = object(await comfyRequest('/prompt', { prompt_id: execution.promptId, prompt: input.graph, client_id: execution.promptId }, context.signal))
    if (submitted.prompt_id !== execution.promptId) throw new Error('ComfyUI did not preserve the requested prompt_id')
  }
  const deadline = Date.now() + 45 * 60 * 1000
  while (Date.now() < deadline) {
    await context.checkpoint()
    context.signal.throwIfAborted()
    const histories = object(await comfyRequest(`/history/${execution.promptId}`, undefined, context.signal))
    const historyValue = histories[execution.promptId]
    if (historyValue) {
      const history = object(historyValue)
      const status = object(history.status)
      if (status.status_str === 'error') throw new Error(`ComfyUI execution failed: ${JSON.stringify(status.messages).slice(0, 1800)}`)
      if (status.completed === true) {
        const outputs = object(history.outputs)
        const node = object(outputs[execution.outputNode])
        const files = node.images || node.videos || node.gifs
        if (!Array.isArray(files) || !files[0]) throw new Error('ComfyUI completed without the expected output file')
        const file = object(files[0])
        if (typeof file.filename !== 'string' || typeof file.subfolder !== 'string' || typeof file.type !== 'string') throw new Error('ComfyUI returned invalid output metadata')
        const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type })
        const response = await fetchLocal(`${localConfig().comfyUrl}/view?${query}`, { headers: { Authorization: `Bearer ${process.env.LOCAL_RUNTIME_TOKEN || ''}` }, signal: AbortSignal.any([context.signal, AbortSignal.timeout(120000)]) })
        if (!response.ok) throw new Error(`Cannot read ComfyUI output: HTTP ${response.status}`)
        await mkdir(path.dirname(input.destination), { recursive: true })
        await writeFile(input.destination, Buffer.from(await response.arrayBuffer()))
        return
      }
    } else {
      const queue = object(await comfyRequest('/queue', undefined, context.signal))
      const pending = [...(Array.isArray(queue.queue_running) ? queue.queue_running : []), ...(Array.isArray(queue.queue_pending) ? queue.queue_pending : [])]
      if (!pending.some((entry) => Array.isArray(entry) && entry[1] === execution.promptId)) {
        const latest = object(await comfyRequest(`/history/${execution.promptId}`, undefined, context.signal))
        if (latest[execution.promptId]) continue
        throw new Error(`ComfyUI job ${execution.promptId} is missing from queue and history. It was not resubmitted automatically; inspect the ComfyUI logs before starting a new plan version.`)
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 2500))
  }
  throw new Error(`ComfyUI job ${execution.promptId} exceeded the 45-minute limit`)
  } catch(error) {
    try { await stopOwnComfyExecution(execution.promptId,comfyRequest) } catch(cleanupError) {
      const primary=error instanceof Error?error.message:String(error)
      const cleanup=cleanupError instanceof Error?cleanupError.message:String(cleanupError)
      throw new Error(`${primary}; owned ComfyUI task cleanup failed: ${cleanup}`,{cause:error})
    }
    throw error
  }
}

export async function loadH3Graph(): Promise<ComfyGraph> {
  const graph = JSON.parse((await readFile(localConfig().h3Template, 'utf8')).replace(/^\uFEFF/, '')) as ComfyGraph
  for (const node of ['136', '137', '129', '124', '92']) if (!graph[node]?.inputs) throw new Error(`H3 template is missing node ${node}`)
  return graph
}
