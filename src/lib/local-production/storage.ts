import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rename, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { resolveInside } from './config'
import type { LocalArtifact, LocalManifest } from './types'

export async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(data, null, 2), 'utf8')
  await rename(temporary, file)
}
export async function readJson(file: string): Promise<unknown> {
  return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) as unknown
}
export async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
export async function artifact(root: string, file: string, duration?: number): Promise<LocalArtifact> {
  if ((await stat(file)).size === 0) throw new Error('Generated media is empty')
  const relative = path.relative(root, file)
  resolveInside(root, relative)
  return { file: relative, sha256: await sha256(file), ...(duration === undefined ? {} : { duration }) }
}
export async function verifiedArtifact(root: string, manifest: LocalManifest, key: string): Promise<string | null> {
  const entry = manifest.artifacts[key]
  if (!entry) return null
  const file = resolveInside(root, entry.file)
  if (await sha256(file) !== entry.sha256) throw new Error(`Saved artifact is corrupt: ${key}. Restore the original or start a new plan version.`)
  return file
}
