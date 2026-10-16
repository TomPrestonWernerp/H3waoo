import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { loadH3Graph, runComfy, stageReference, comfyRequest } from '../src/lib/local-production/comfy'
import { h3Graph } from '../src/lib/local-production/workflows'
import { enhanceH3Graph, h3Profile } from '../src/lib/local-production/h3-enhancement'
import { localConfig } from '../src/lib/local-production/config'
import { withLocalGpu } from '../src/lib/local-production/gpu-lock'
import { runtimeRequest, withRuntimeRelease } from '../src/lib/local-production/runtime'
import { inspectSpeech } from '../src/lib/local-production/speech-quality'
import type { LocalContext, LocalShot } from '../src/lib/local-production/types'

async function main() {
const [source, selected, seconds = '2', seedText = '20261016', dialogue = ''] = process.argv.slice(2)
if (!source) throw new Error('Usage: benchmark-h3.ts <reference image> <local-quality|local-selflift|local-x2|local-selflift-x2> [seconds] [seed]')
const profile = h3Profile(selected)
const duration = Number(seconds), seed = Number(seedText)
if (!Number.isInteger(duration) || duration < 2 || duration > 10 || !Number.isSafeInteger(seed) || seed < 0) throw new Error('Invalid duration or seed')
const directory = path.join(localConfig().root, 'validation', 'h3-enhancement', `${profile}-${randomUUID()}`)
const signal = AbortSignal.timeout(45 * 60 * 1000)
const context: LocalContext = { taskId: randomUUID(), projectId: 'benchmark', episodeId: 'benchmark', quality: 'quality', signal,
  checkpoint: async () => signal.throwIfAborted(), progress: async () => {} }
const queue = await comfyRequest('/queue') as { queue_running: unknown[]; queue_pending: unknown[] }
if (queue.queue_running.length || queue.queue_pending.length) throw new Error('ComfyUI is busy; benchmark did not interrupt any task')
await mkdir(directory, { recursive: true })
await withLocalGpu(signal, context.checkpoint, () => withRuntimeRelease(async () => {
  await runtimeRequest('/activate', { stage: 'video' }, signal)
  const image = await stageReference(path.resolve(source))
  const shot: LocalShot = { id: 'benchmark', description: 'The same student remains in the same aisle.',
    videoPrompt: 'The student breathes naturally, then turns his head slightly. Keep the camera fixed, identity, clothing, architecture and lighting unchanged.',
    imagePrompt: '', narration: '', characterIds: [], locationId: '', speakerId: '', duration }
  const audio=dialogue ? {speakers:[{name:'Student'}],lines:[{speaker:'Student',text:dialogue}]} : {speakers:[],lines:[]}
  const graph = enhanceH3Graph(h3Graph(await loadH3Graph(), shot, [image], undefined, duration, 'quality', seed,audio), profile)
  await writeFile(path.join(directory, 'workflow.api.json'), JSON.stringify(graph, null, 2))
  const started = Date.now()
  let peakVramMiB=0
  const monitor=setInterval(()=>execFile('nvidia-smi',['--query-gpu=memory.used','--format=csv,noheader,nounits'],{windowsHide:true},(error,stdout)=>{
    if(!error) for(const value of stdout.trim().split(/\s+/).map(Number)) if(Number.isFinite(value))peakVramMiB=Math.max(peakVramMiB,value)
  }),1000)
  const destination = path.join(directory, 'output.mp4')
  try {
    await runComfy({ graph, outputNode: '92', kind: 'video', destination, context,
      saveExecution: value => writeFile(path.join(directory, 'execution.json'), JSON.stringify(value)) })
  } finally {clearInterval(monitor)}
  const elapsedSeconds = (Date.now() - started) / 1000
  const probe = await runtimeRequest('/probe-media', { source: destination }, signal)
  const speech=await inspectSpeech(destination,dialogue?[dialogue]:[],signal)
  await writeFile(path.join(directory,'speech-inspection.json'),JSON.stringify(speech,null,2))
  const result = { profile, seed, dialogue, requestedDuration: duration, elapsedSeconds, peakVramMiB, speechAccepted:speech.accepted, bytes: (await readFile(destination)).length, probe, destination }
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
}))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
