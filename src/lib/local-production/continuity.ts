import { copyFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { localConfig, resolveInside, safePart } from './config'
import { readJson, sha256, writeJson } from './storage'

interface ContinuityAsset { file: string; sha256: string; description: string; voice?: string }
interface ContinuityLibrary { characters: Record<string, ContinuityAsset>; locations: Record<string, ContinuityAsset> }
export async function continuityLibrary(projectId: string): Promise<ContinuityLibrary> {
  try { return await readJson(path.join(localConfig().root, safePart(projectId), 'continuity.json')) as ContinuityLibrary } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    return { characters: {}, locations: {} }
  }
}
export async function continuityReference(projectId: string, kind: 'characters' | 'locations', name: string): Promise<string | null> {
  const asset = (await continuityLibrary(projectId))[kind][name.trim()]
  if (!asset) return null
  const file = resolveInside(path.join(localConfig().root, safePart(projectId)), asset.file)
  if (await sha256(file) !== asset.sha256) throw new Error(`Project continuity reference is corrupt: ${name}`)
  return file
}
export async function saveContinuity(projectId: string, kind: 'characters' | 'locations', name: string, file: string, description: string, voice?: string) {
  const root = path.join(localConfig().root, safePart(projectId))
  const library = await continuityLibrary(projectId)
  const hash = await sha256(file)
  const relative = `continuity/${createHash('sha256').update(`${kind}:${name}:${hash}`).digest('hex').slice(0, 24)}${path.extname(file)}`
  const destination = resolveInside(root, relative)
  await mkdir(path.dirname(destination), { recursive: true })
  if (path.resolve(file) !== destination) await copyFile(file, destination)
  library[kind][name.trim()] = { file: relative, sha256: hash, description, ...(voice ? { voice } : {}) }
  await writeJson(path.join(root, 'continuity.json'), library)
}
