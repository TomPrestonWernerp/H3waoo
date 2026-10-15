import 'dotenv/config'
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { runtimeRequest } from '../src/lib/local-production/runtime'
import { localConfig } from '../src/lib/local-production/config'

async function main() {
  const directory = path.join(localConfig().root, 'validation')
  await mkdir(directory, { recursive: true })
  const started = Date.now()
  const voice = await runtimeRequest<{ duration: number }>('/voice', { text: '小林终于等到了这封信。', voice: 'Ryan', destination: path.join(directory, 'voice-test.wav') })
  await runtimeRequest('/activate', { stage: 'idle' })
  const result = { voice, elapsedSeconds: (Date.now() - started) / 1000 }
  await writeFile(path.join(directory, 'voice-test.json'), JSON.stringify(result, null, 2))
  process.stdout.write(JSON.stringify(result))
}
main().catch((error: unknown) => { process.stderr.write(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })
