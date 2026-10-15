import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { episodeDirectory, resolveInside } from './config'
import { comfyRequest, loadH3Graph, runComfy, stageReference } from './comfy'
import { h3Graph, imageGraph } from './workflows'
import { planHash, scriptMessages, validatePlan } from './plan'
import { artifact, readJson, verifiedArtifact, writeJson } from './storage'
import { runtimeRequest, withRuntimeRelease } from './runtime'
import { withLocalGpu } from './gpu-lock'
import { continuityLibrary, continuityReference, saveContinuity } from './continuity'
import type { ComfyGraph, LocalContext, LocalManifest, LocalPlan } from './types'

export async function generateLocalPlan(context: LocalContext, novel: string, shotCount: number, style: string): Promise<LocalPlan> {
  return withLocalGpu(context.signal, context.checkpoint, () => withRuntimeRelease(async () => {
      await context.progress(10, '本地语言模型正在拆解小说与分镜')
      const library = await continuityLibrary(context.projectId)
      const messages = scriptMessages(novel, shotCount, style)
      messages[0].content += `\nExisting project continuity assets (reuse their exact names, outfits, descriptions and voices for returning characters and places): ${JSON.stringify({ characters: library.characters, locations: library.locations })}`
      const result = await runtimeRequest<{ content: string }>('/chat', { messages }, context.signal)
      const plan = validatePlan(JSON.parse(result.content) as unknown)
      for (const character of plan.characters) {
        const retainedVoice = library.characters[character.name]?.voice
        if (retainedVoice) character.voice = retainedVoice
      }
      if (plan.shots.length !== shotCount) throw new Error(`Language model returned ${plan.shots.length} shots; expected ${shotCount}. Edit the plan or retry explicitly.`)
      const root = episodeDirectory(context.projectId, context.episodeId)
      await context.checkpoint()
      await writeJson(path.join(root, 'plan.json'), plan)
      await context.progress(95, '分镜方案已保存，请检查人物、台词和参考素材后生产')
      return plan
  }))
}

export interface ProductionResult {
  plan: LocalPlan
  root: string
  runDirectory: string
  output: string
  manifest: LocalManifest
}

export async function produceLocalEpisode(context: LocalContext): Promise<ProductionResult> {
  return withLocalGpu(context.signal, context.checkpoint, () => withRuntimeRelease(() => produceLocked(context)))
}

async function produceLocked(context: LocalContext): Promise<ProductionResult> {
  const root = episodeDirectory(context.projectId, context.episodeId)
  const plan = validatePlan(await readJson(path.join(root, 'plan.json')))
  const hash = planHash(plan, context.quality)
  const runDirectory = path.join(root, hash)
  await mkdir(runDirectory, { recursive: true })
  const manifestPath = path.join(runDirectory, 'manifest.json')
  let manifest: LocalManifest
  try { manifest = await readJson(manifestPath) as LocalManifest } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    manifest = { version: 1, planHash: hash, artifacts: {}, executions: {} }
  }
  if (manifest.planHash !== hash || manifest.version !== 1) throw new Error('Manifest does not match the selected plan')
  const save = () => writeJson(manifestPath, manifest)
  // A worker may stop while ComfyUI continues sampling. Recover those jobs before
  // activating another model, so resuming never unloads or duplicates in-flight work.
  for (const [key, execution] of Object.entries(manifest.executions)) {
    if (manifest.artifacts[key]) continue
    const histories = await comfyRequest(`/history/${execution.promptId}`, undefined, context.signal) as Record<string, { status?: { status_str?: string } }>
    if (histories[execution.promptId]?.status?.status_str === 'error') continue
    await context.progress(6, `恢复已有生成任务：${key}`)
    const destination = path.join(runDirectory, `${key}.${execution.kind === 'image' ? 'png' : 'mp4'}`)
    await runComfy({ graph: {}, execution, outputNode: execution.outputNode, kind: execution.kind, destination, context, saveExecution: async () => { throw new Error('Recovery must not submit a new ComfyUI job') } })
    manifest.artifacts[key] = await artifact(runDirectory, destination)
    await save()
  }
  const seed = (key: string) => Number.parseInt(hash.slice(0, 8), 16) + [...key].reduce((sum, char) => sum + char.charCodeAt(0), 0)
  async function stageReferenceFile(reference: string): Promise<string> {
    const file = resolveInside(root, reference)
    await readFile(file) // Fail before submitting a graph when a supplied reference is missing.
    const normalized = path.join(runDirectory, `motion-${seed(reference)}.mp4`)
    await runtimeRequest('/prepare-motion', { source: file, destination: normalized }, context.signal)
    return stageReference(normalized)
  }
  async function generate(key: string, graph: ComfyGraph, node: string, kind: 'image' | 'video'): Promise<string> {
    const existing = await verifiedArtifact(runDirectory, manifest, key)
    if (existing) return existing
    await context.checkpoint()
    const destination = path.join(runDirectory, `${key}.${kind === 'image' ? 'png' : 'mp4'}`)
    await runComfy({ graph, outputNode: node, kind, destination, context, execution: manifest.executions[key], saveExecution: async (execution) => { manifest.executions[key] = execution; await save() } })
    manifest.artifacts[key] = await artifact(runDirectory, destination)
    await save()
    await comfyRequest('/free', { unload_models: true, free_memory: true }, context.signal)
    return destination
  }

  await runtimeRequest('/activate', { stage: 'image' }, context.signal)
  const characters = new Map<string, string>()
  const locations = new Map<string, string>()
  for (const [index, character] of plan.characters.entries()) {
    await context.progress(10 + Math.floor(index / plan.characters.length * 10), `生成角色定妆：${character.name}`)
    const retained = character.reference ? null : await continuityReference(context.projectId, 'characters', character.name)
    const file = character.reference ? resolveInside(root, character.reference) : retained || await generate(`character-${character.id}`, imageGraph(`${plan.style}. Character design reference, one character, clear face and full outfit. ${character.description}. Simple neutral background. No text, logos or captions.`, [], seed(character.id), context.quality), '13', 'image')
    await saveContinuity(context.projectId, 'characters', character.name, file, character.description, character.voice)
    characters.set(character.id, await stageReference(file))
  }
  for (const [index, location] of plan.locations.entries()) {
    await context.progress(20 + Math.floor(index / plan.locations.length * 10), `生成场景：${location.name}`)
    const retained = location.reference ? null : await continuityReference(context.projectId, 'locations', location.name)
    const file = location.reference ? resolveInside(root, location.reference) : retained || await generate(`location-${location.id}`, imageGraph(`${plan.style}. Empty environment reference. ${location.description}. No characters, text or logos.`, [], seed(location.id), context.quality), '13', 'image')
    await saveContinuity(context.projectId, 'locations', location.name, file, location.description)
    locations.set(location.id, await stageReference(file))
  }
  for (const [index, shot] of plan.shots.entries()) {
    await context.progress(30 + Math.floor(index / plan.shots.length * 20), `生成分镜图 ${index + 1}/${plan.shots.length}`)
    const references = [...shot.characterIds.map((id) => characters.get(id)!), locations.get(shot.locationId)!]
    if (shot.imageReference) {
      const file = resolveInside(root, shot.imageReference)
      const destination = path.join(runDirectory, `image-${shot.id}.png`)
      // Re-encode uploaded references through the runtime to make file extensions and media types truthful.
      await runtimeRequest('/prepare-image', { source: file, destination }, context.signal)
      manifest.artifacts[`image-${shot.id}`] = await artifact(runDirectory, destination)
      await save()
    } else {
      await generate(`image-${shot.id}`, imageGraph(`${plan.style}. ${shot.imagePrompt}. Preserve the identities, faces, hair and fixed outfits from the character reference images. Use the last reference for the environment. No text, speech bubbles, captions or logos.`, references, seed(shot.id), context.quality), '13', 'image')
    }
  }

  await runtimeRequest('/activate', { stage: 'voice' }, context.signal)
  for (const [index, shot] of plan.shots.entries()) {
    await context.progress(50 + Math.floor(index / plan.shots.length * 10), `生成配音 ${index + 1}/${plan.shots.length}`)
    if (await verifiedArtifact(runDirectory, manifest, `voice-${shot.id}`)) continue
    const character = plan.characters.find((item) => item.id === shot.speakerId)!
    const destination = path.join(runDirectory, `voice-${shot.id}.wav`)
    const result = await runtimeRequest<{ duration: number }>('/voice', { text: shot.narration, voice: character.voice, destination }, context.signal)
    if (!Number.isFinite(result.duration) || result.duration <= 0) throw new Error('TTS returned an invalid audio duration')
    if (Math.max(shot.duration, result.duration + 0.3) > 10) throw new Error(`Shot ${shot.id} narration exceeds 10 seconds. Shorten its narration before generating video.`)
    manifest.artifacts[`voice-${shot.id}`] = await artifact(runDirectory, destination, result.duration)
    await save()
  }

  await runtimeRequest('/activate', { stage: 'video' }, context.signal)
  const template = await loadH3Graph()
  for (const [index, shot] of plan.shots.entries()) {
    await context.progress(60 + Math.floor(index / plan.shots.length * 30), `生成视频 ${index + 1}/${plan.shots.length}`)
    const duration = Math.max(shot.duration, manifest.artifacts[`voice-${shot.id}`].duration! + 0.3)
    if (duration > 10) throw new Error(`Shot ${shot.id} exceeds the local 10-second video limit`)
    const image = await verifiedArtifact(runDirectory, manifest, `image-${shot.id}`)
    if (!image) throw new Error(`Shot ${shot.id} has no image`)
    const references = [await stageReference(image), ...shot.characterIds.slice(0, 2).map((id) => characters.get(id)!)]
    const motion = shot.motionReference ? await stageReferenceFile(shot.motionReference) : undefined
    await generate(`video-${shot.id}`, h3Graph(template, shot, references, motion, duration, context.quality, seed(shot.id)), '92', 'video')
  }

  await runtimeRequest('/activate', { stage: 'idle' }, context.signal)
  const segments: string[] = []
  for (const shot of plan.shots) {
    await context.checkpoint()
    let segment = await verifiedArtifact(runDirectory, manifest, `segment-${shot.id}`)
    if (!segment) {
      const video = await verifiedArtifact(runDirectory, manifest, `video-${shot.id}`)
      const voice = await verifiedArtifact(runDirectory, manifest, `voice-${shot.id}`)
      if (!video || !voice) throw new Error(`Missing video or voice for ${shot.id}`)
      segment = path.join(runDirectory, `segment-${shot.id}.mp4`)
      const duration = Math.max(shot.duration, manifest.artifacts[`voice-${shot.id}`].duration! + 0.3)
      await runtimeRequest('/segment', { video, voice, destination: segment, subtitle: shot.narration, duration }, context.signal)
      manifest.artifacts[`segment-${shot.id}`] = await artifact(runDirectory, segment, duration)
      await save()
    }
    segments.push(segment)
  }
  await context.progress(95, '正在合成整集字幕配音视频')
  let output = await verifiedArtifact(runDirectory, manifest, 'episode')
  if (!output) {
    output = path.join(runDirectory, 'episode.mp4')
    await runtimeRequest('/concat', { segments, destination: output }, context.signal)
    manifest.artifacts.episode = await artifact(runDirectory, output, plan.shots.reduce((sum, shot) => sum + manifest.artifacts[`segment-${shot.id}`].duration!, 0))
    await save()
  }
  await writeFile(path.join(runDirectory, 'plan.json'), JSON.stringify(plan, null, 2), 'utf8')
  return { plan, root, runDirectory, output, manifest }
}
