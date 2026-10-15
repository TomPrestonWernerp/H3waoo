import 'dotenv/config'
import path from 'node:path'
import { generateLocalPlan } from '../src/lib/local-production/pipeline'
import { writeJson } from '../src/lib/local-production/storage'
import { localConfig } from '../src/lib/local-production/config'

async function main() {
  const started = Date.now()
  const plan = await generateLocalPlan({ taskId: 'validation-plan', projectId: 'validation-project', episodeId: 'validation-episode', quality: 'quality', signal: AbortSignal.timeout(20 * 60 * 1000), checkpoint: async () => {}, progress: async (percent, message) => { process.stdout.write(`${percent}% ${message}\n`) } }, '傍晚，小林穿着蓝色外套站在城市屋顶。风吹动他的头发，他低头看着手中的信封。小林缓缓打开信，读到朋友的问候，脸上露出微笑。他把信收进口袋，抬头望向远处的晚霞。', 3, 'Chinese comic illustration, clean line art, cinematic sunset lighting, consistent faces and blue coat')
  const result = { elapsedSeconds: (Date.now() - started) / 1000, shots: plan.shots.length, characters: plan.characters.length, locations: plan.locations.length }
  await writeJson(path.join(localConfig().root, 'validation', 'plan-test.json'), result)
  process.stdout.write(JSON.stringify(result))
}
main().catch((error: unknown) => { process.stderr.write(error instanceof Error ? error.stack : String(error)); process.exitCode = 1 })
