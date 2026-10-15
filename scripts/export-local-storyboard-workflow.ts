import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { imageGraph } from '../src/lib/local-production/workflows'
import { composePanelPrompt } from '../src/lib/local-production/panel-continuity'

const manifestSchema = z.object({
  frame: z.string().min(1), style: z.string().min(1), seed: z.number().int().nonnegative(),
  references: z.array(z.object({ file: z.string().min(1), role: z.enum(['scene','character','composition','continuity']), name: z.string().min(1), description: z.string() })).min(1),
})
async function main() {
  const [manifestFile, outputFile] = process.argv.slice(2)
  if (!manifestFile || !outputFile) throw new Error('Usage: npx tsx scripts/export-local-storyboard-workflow.ts <manifest.json> <new-output.api.json>')
  if (process.platform === 'win32' && path.parse(path.resolve(outputFile)).root.toLowerCase() !== 'd:\\') throw new Error('工作流请保存在 D 盘')
  const manifest = manifestSchema.parse(JSON.parse(await readFile(manifestFile, 'utf8')))
  const bindings = manifest.references.map((item) => ({ ...item, url: item.file }))
  const previous = bindings.findIndex((item) => item.role === 'continuity')
  const scene = previous >= 0 ? previous : bindings.findIndex((item) => item.role === 'scene')
  const graph = imageGraph(composePanelPrompt(manifest.frame, bindings, manifest.style), bindings.map((item) => item.file), manifest.seed, 'quality', scene >= 0 ? scene : undefined)
  await writeFile(outputFile, JSON.stringify(graph, null, 2), { flag: 'wx' })
  console.log(`已创建 ${bindings.length} 个动态参考分支：${outputFile}`)
}
main().then(() => process.exit(0), (error: unknown) => { console.error(error); process.exit(1) })
