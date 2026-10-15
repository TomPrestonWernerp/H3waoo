import 'dotenv/config'
import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { localConfig } from '../src/lib/local-production/config'
import { loadH3Graph, runComfy, stageReference } from '../src/lib/local-production/comfy'
import { h3Graph } from '../src/lib/local-production/workflows'
import { runtimeRequest, withRuntimeRelease } from '../src/lib/local-production/runtime'
import { readJson, writeJson } from '../src/lib/local-production/storage'
import { validatePlan } from '../src/lib/local-production/plan'
import { withLocalGpu } from '../src/lib/local-production/gpu-lock'

async function main() {
  const [planFile, imageFile, videoFile] = process.argv.slice(2)
  if (!planFile || !imageFile || !videoFile) throw new Error('Usage: tsx scripts/validate-local-motion.ts PLAN_JSON IMAGE VIDEO')
  const plan = validatePlan(await readJson(path.resolve(planFile)))
  const directory = path.join(localConfig().root, 'validation')
  await mkdir(directory, { recursive: true })
  const signal = AbortSignal.timeout(20 * 60 * 1000)
  const started = Date.now()
  await withLocalGpu(signal, async () => {}, () => withRuntimeRelease(async () => {
    await runtimeRequest('/prepare-motion', { source: path.resolve(videoFile), destination: path.join(directory, 'motion-reference.mp4') }, signal)
    await runtimeRequest('/activate', { stage: 'video' }, signal)
    const images = [await stageReference(path.resolve(imageFile))]
    const motion = await stageReference(path.join(directory, 'motion-reference.mp4'))
    await runComfy({ graph: h3Graph(await loadH3Graph(), plan.shots[0], images, motion, 2, 'preview', 2026101501), outputNode: '92', kind: 'video', destination: path.join(directory, 'motion-test.mp4'), context: { taskId: `validation-motion-${Date.now()}`, projectId: 'validation-project', episodeId: 'validation-episode', quality: 'preview', signal, checkpoint: async () => {}, progress: async () => {} }, saveExecution: (execution) => writeJson(path.join(directory, 'motion-execution.json'), execution) })
  }))
  const result = { elapsedSeconds: (Date.now() - started) / 1000, output: path.join(directory, 'motion-test.mp4'), inputs: ['text', 'image', 'video'], quality: 'preview' }
  await writeJson(path.join(directory, 'motion-test.json'), result)
  process.stdout.write(JSON.stringify(result))
}
main().catch((error: unknown) => { process.stderr.write(error instanceof Error ? error.stack : String(error)); process.exitCode = 1 })
