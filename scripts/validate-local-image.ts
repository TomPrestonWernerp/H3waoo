import 'dotenv/config'
import path from 'node:path'
import { imageGraph } from '../src/lib/local-production/workflows'
import { runComfy } from '../src/lib/local-production/comfy'
import { runtimeRequest } from '../src/lib/local-production/runtime'
import { localConfig } from '../src/lib/local-production/config'
import { writeJson } from '../src/lib/local-production/storage'
import { withLocalGpu } from '../src/lib/local-production/gpu-lock'
async function main() {
  const signal = AbortSignal.timeout(30 * 60 * 1000)
  const started = Date.now()
  const directory = path.join(localConfig().root, 'validation')
  await withLocalGpu(signal, async () => {}, async () => {
    await runtimeRequest('/activate', { stage: 'image' })
    await runComfy({ graph: imageGraph('Chinese comic illustration, clean confident line art, a young Chinese man with short black hair in a blue coat standing on a city rooftop at sunset, consistent face, no text, no watermark.', [], 20261015, 'quality'), outputNode: '13', kind: 'image', destination: path.join(directory, 'image-test.png'), context: { taskId: `validation-image-${Date.now()}`, projectId: 'validation-project', episodeId: 'validation-episode', quality: 'quality', signal, checkpoint: async () => {}, progress: async () => {} }, saveExecution: (execution) => writeJson(path.join(directory, 'image-execution.json'), execution) })
    await runtimeRequest('/activate', { stage: 'idle' })
  })
  const result = { elapsedSeconds: (Date.now() - started) / 1000, output: path.join(directory, 'image-test.png') }
  await writeJson(path.join(directory, 'image-test.json'), result)
  process.stdout.write(JSON.stringify(result))
}
main().catch((error: unknown) => { process.stderr.write(error instanceof Error ? error.stack : String(error)); process.exitCode = 1 })
