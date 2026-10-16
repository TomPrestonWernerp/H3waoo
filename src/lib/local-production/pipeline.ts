import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { episodeDirectory, localConfig, resolveInside } from './config'
import { comfyRequest, loadH3Graph, runComfy, stageReference } from './comfy'
import { h3Graph, imageGraph } from './workflows'
import { planHash, scriptMessages, validatePlan } from './plan'
import { artifact, readJson, verifiedArtifact, writeJson } from './storage'
import { runtimeRequest, withRuntimeRelease } from './runtime'
import { withLocalGpu } from './gpu-lock'
import { continuityLibrary, continuityReference, saveContinuity } from './continuity'
import type { ComfyGraph, LocalContext, LocalManifest, LocalPlan } from './types'
import { composePanelPrompt, type PanelReference } from './panel-continuity'
import { inspectLocalMedia, qualityFeedback } from './visual-quality'
import { inspectSpeech } from './speech-quality'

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
    if(!manifest.executions[key])await runtimeRequest('/activate',{stage:kind},context.signal)
    const destination = path.join(runDirectory, `${key}.${kind === 'image' ? 'png' : 'mp4'}`)
    if (!manifest.executions[key]) await writeJson(path.join(runDirectory, `${key}.api.json`), graph)
    await runComfy({ graph, outputNode: node, kind, destination, context, execution: manifest.executions[key], saveExecution: async (execution) => { manifest.executions[key] = execution; await save() } })
    manifest.artifacts[key] = await artifact(runDirectory, destination)
    await save()
    await comfyRequest('/free', { unload_models: true, free_memory: true }, context.signal)
    return destination
  }
  async function checkedGenerate(key:string,build:(feedback:string,attempt:number)=>ComfyGraph,node:string,kind:'image'|'video',references:PanelReference[],expectation:string,expectedSpeech?:string[]):Promise<string>{
    const existing=await verifiedArtifact(runDirectory,manifest,key)
    if(existing&&manifest.inspections?.[key]?.accepted && (kind==='image'||manifest.speechInspections?.[key]?.accepted))return existing
    const prepared=await Promise.all(references.map(async reference=>({...reference,url:`data:image/png;base64,${(await readFile(resolveInside(localConfig().comfyInput,reference.url))).toString('base64')}`})))
    let feedback=''
    for(let attempt=0;attempt<(kind==='image'?3:2);attempt++){
      const candidateKey=`${key}-attempt-${attempt}`
      const candidate=await generate(candidateKey,build(feedback,attempt),node,kind)
      const speech=kind==='video'?await inspectSpeech(candidate,expectedSpeech || [],context.signal):undefined
      if(speech){
        await writeJson(path.join(runDirectory,`${candidateKey}.speech.json`),speech)
        if(!speech.accepted){feedback=`Incorrect speech. Say ONLY the exact script inside the dialogue tags, without extra words, omissions, repeats or paraphrases. Heard: ${speech.transcript}`;await context.progress(80,'语音与剧本不符，未采用该视频，正在重试');continue}
        manifest.speechInspections||={};manifest.speechInspections[key]=speech
      }
      const inspection=await inspectLocalMedia({source:`data:${kind==='image'?'image/png':'video/mp4'};base64,${(await readFile(candidate)).toString('base64')}`,kind,references:prepared,expectation,taskId:context.taskId,checkpoint:context.checkpoint,gpuAlreadyLocked:true,progress:message=>context.progress(80,message)})
      if(inspection.accepted){
        manifest.artifacts[key]=manifest.artifacts[candidateKey]
        manifest.inspections||={}
        manifest.inspections[key]=inspection
        await save()
        return candidate
      }
      feedback=qualityFeedback(inspection)
      await context.progress(80,`画面自检不通过，未采用：${feedback.slice(0,400)}`)
    }
    throw new Error(`自检未通过，未生成正式成片：${feedback.slice(0,800)}`)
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
  const precedingFrames=new Map<string,string>()
  for (const [index, shot] of plan.shots.entries()) {
    await context.progress(30 + Math.floor(index / plan.shots.length * 20), `生成分镜图 ${index + 1}/${plan.shots.length}`)
    const location = plan.locations.find((item) => item.id === shot.locationId)!
    const bindings = [{ url: locations.get(shot.locationId)!, role: 'scene' as const, name: location.name, description: location.description }, ...shot.characterIds.map((id) => {
      const character = plan.characters.find((item) => item.id === id)!
      return { url: characters.get(id)!, role: 'character' as const, name: character.name, description: character.description }
    })]
    const references = bindings.map((item) => item.url)
    const previous=precedingFrames.get(shot.locationId)
    const auditBindings:PanelReference[]=[...bindings]
    if(previous){const file=await stageReference(previous);references.push(file);auditBindings.push({url:file,role:'continuity',name:'preceding-frame',description:'previous approved frame in the same scene'})}
    if (shot.imageReference) {
      const file = resolveInside(root, shot.imageReference)
      const destination = path.join(runDirectory, `image-${shot.id}.png`)
      // Re-encode uploaded references through the runtime to make file extensions and media types truthful.
      await runtimeRequest('/prepare-image', { source: file, destination }, context.signal)
      const inspection=await inspectLocalMedia({source:`data:image/png;base64,${(await readFile(destination)).toString('base64')}`,kind:'image',references:await Promise.all(auditBindings.map(async item=>({...item,url:`data:image/png;base64,${(await readFile(resolveInside(localConfig().comfyInput,item.url))).toString('base64')}`}))),expectation:shot.imagePrompt,taskId:context.taskId,checkpoint:context.checkpoint,gpuAlreadyLocked:true})
      if(!inspection.accepted)throw new Error(`上传分镜自检不通过：${qualityFeedback(inspection)}`)
      manifest.artifacts[`image-${shot.id}`] = await artifact(runDirectory, destination)
      manifest.inspections||={};manifest.inspections[`image-${shot.id}`]=inspection
      await save()
    } else {
      const prompt=composePanelPrompt(shot.imagePrompt,auditBindings,plan.style)
      await checkedGenerate(`image-${shot.id}`,(feedback,attempt)=>imageGraph(`${prompt}\n${feedback}`,references,seed(shot.id)+attempt,context.quality,previous?references.length-1:0),'13','image',auditBindings,prompt)
    }
    precedingFrames.set(shot.locationId,(await verifiedArtifact(runDirectory,manifest,`image-${shot.id}`))!)
  }

  await runtimeRequest('/activate', { stage: 'voice' }, context.signal)
  const timbres = new Map<string, string>()
  for (const [index, character] of plan.characters.entries()) {
    await context.progress(50 + Math.floor(index / plan.characters.length * 10), `准备角色音色：${character.name}`)
    let sample = character.voiceReference ? resolveInside(root, character.voiceReference) : await verifiedArtifact(runDirectory, manifest, `timbre-${character.id}`)
    if (!sample) {
      sample = path.join(runDirectory, `timbre-${character.id}.wav`)
      const result = await runtimeRequest<{ duration: number }>('/voice', { text: '你好，这是我的声音。接下来我们一起把这个故事讲完。', voice: character.voice, destination: sample }, context.signal)
      if (!Number.isFinite(result.duration) || result.duration <= 0) throw new Error('TTS returned an invalid timbre sample')
      manifest.artifacts[`timbre-${character.id}`] = await artifact(runDirectory, sample, result.duration)
      await save()
    }
    const normalized = path.join(runDirectory, `h3-timbre-${character.id}.wav`)
    await runtimeRequest('/prepare-audio', { source: sample, destination: normalized }, context.signal)
    timbres.set(character.id, await stageReference(normalized))
  }

  await runtimeRequest('/activate', { stage: 'video' }, context.signal)
  const template = await loadH3Graph()
  for (const [index, shot] of plan.shots.entries()) {
    await context.progress(60 + Math.floor(index / plan.shots.length * 30), `生成视频 ${index + 1}/${plan.shots.length}`)
    const duration = shot.duration
    if (duration > 10) throw new Error(`Shot ${shot.id} exceeds the local 10-second video limit`)
    const image = await verifiedArtifact(runDirectory, manifest, `image-${shot.id}`)
    if (!image) throw new Error(`Shot ${shot.id} has no image`)
    // The approved frame already contains the complete cast and scene. Using it as
    // the opening frame avoids truncating large casts or reintroducing character-sheet layouts.
    const references = [await stageReference(image)]
    const motion = shot.motionReference ? await stageReferenceFile(shot.motionReference) : undefined
    const speaker = plan.characters.find((character) => character.id === shot.speakerId)!
    const visualReferences:PanelReference[]=[{url:locations.get(shot.locationId)!,role:'scene',name:shot.locationId,description:''},...shot.characterIds.map(id=>({url:characters.get(id)!,role:'character' as const,name:plan.characters.find(c=>c.id===id)!.name,description:''})),{url:references[0],role:'continuity',name:'approved-opening-frame',description:''}]
    await checkedGenerate(`video-${shot.id}`,(feedback,attempt)=>h3Graph(template, {...shot,videoPrompt:`${shot.videoPrompt}\n${feedback}`}, references, motion, duration, context.quality, seed(shot.id)+attempt, {
      speakers: [{ name: speaker.name }], lines: [{ speaker: speaker.name, text: shot.narration, offscreen: !shot.characterIds.includes(speaker.id) }],
    }, [{ name: speaker.name, file: timbres.get(speaker.id)! }]), '92', 'video',visualReferences,shot.videoPrompt,[shot.narration])
  }

  await runtimeRequest('/activate', { stage: 'idle' }, context.signal)
  const segments: string[] = []
  for (const shot of plan.shots) {
    await context.checkpoint()
    let segment = await verifiedArtifact(runDirectory, manifest, `segment-${shot.id}`)
    if (!segment) {
      const video = await verifiedArtifact(runDirectory, manifest, `video-${shot.id}`)
      if (!video) throw new Error(`Missing video for ${shot.id}`)
      segment = path.join(runDirectory, `segment-${shot.id}.mp4`)
      const duration = shot.duration
      await runtimeRequest('/segment', { video, destination: segment, subtitle: shot.narration, duration }, context.signal)
      manifest.artifacts[`segment-${shot.id}`] = await artifact(runDirectory, segment, duration)
      await save()
    }
    segments.push(segment)
  }
  await context.progress(95, '正在合成整集字幕视频，保留 H3 原生音轨')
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
