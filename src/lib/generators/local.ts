import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { getSignedUrl, uploadToCOS } from '@/lib/cos'
import { getLogContext } from '@/lib/logging/context'
import { normalizeToBase64ForGeneration } from '@/lib/media/outbound-image'
import { isTaskActive } from '@/lib/task/service'
import { TaskTerminatedError } from '@/lib/task/errors'
import { localConfig, safePart } from '@/lib/local-production/config'
import { runComfy, stageReference, loadH3Graph } from '@/lib/local-production/comfy'
import { withLocalGpu } from '@/lib/local-production/gpu-lock'
import { runtimeRequest, withRuntimeRelease } from '@/lib/local-production/runtime'
import { imageGraph, h3Graph } from '@/lib/local-production/workflows'
import { enhanceH3Graph, h3Profile } from '@/lib/local-production/h3-enhancement'
import { continuitySubjectsSchema, refineCharacters } from '@/lib/local-production/regional-refinement'
import { inspectSpeech } from '@/lib/local-production/speech-quality'
import type { ComfyExecution, ComfyGraph, LocalContext, LocalShot } from '@/lib/local-production/types'
import type { ImageGenerator, VideoGenerator, GenerateOptions, ImageGenerateParams, VideoGenerateParams } from './base'
import { nativeAudioSchema, type NativeVoiceReference } from '@/lib/local-production/native-audio'
import { localReference } from '@/lib/local-production/voice'

function dimensions(graph: ComfyGraph, width: number, height: number): ComfyGraph {
  for (const node of Object.values(graph)) {
    if (typeof node.inputs.width === 'number') node.inputs.width = width
    if (typeof node.inputs.height === 'number') node.inputs.height = height
  }
  return graph
}
function size(kind: 'image' | 'video', options: GenerateOptions = {}): [number, number] {
  if (kind === 'video') h3Profile(options.resolution)
  else if (options.resolution && options.resolution !== 'local-quality') throw new Error('本地图片工作流仅支持 local-quality 质量档')
  const ratios: Record<string, [number, number]> = { '16:9': [960, 544], '9:16': [544, 960], '1:1': [704, 704], '4:3': [832, 624], '3:4': [624, 832] }
  // Character sheets and reference edits request 3:2. Flux dimensions must
  // reach both the latent and its scheduler; keep this separate from H3 sizes.
  if (kind === 'image') {
    ratios['3:2'] = [864, 576]
    ratios['2:3'] = [576, 864]
  }
  const result = ratios[options.aspectRatio || '16:9']
  if (!result) throw new Error(`本地工作流不支持画面比例 ${options.aspectRatio}`)
  return result
}
function generationSeed(directory:string,options?:GenerateOptions):number{
  if(options?.seed!==undefined){
    if(typeof options.seed!=='number'||!Number.isSafeInteger(options.seed)||options.seed<0)throw new Error('随机种子必须是非负安全整数')
    return options.seed
  }
  return Number.parseInt(createHash('sha256').update(directory).digest('hex').slice(0,8),16)
}
async function stageImage(source: string, directory: string, index: number): Promise<string> {
  if (!source.startsWith('data:')) {
    const url = new URL(source, 'http://127.0.0.1')
    if (!['127.0.0.1', 'localhost', 'host.docker.internal'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol)) throw new Error('本地工作流参考图请先上传到本机资产库')
  }
  const data = await normalizeToBase64ForGeneration(source)
  const parsed = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(data)
  if (!parsed) throw new Error('参考图必须是 PNG、JPEG 或 WebP')
  const bytes = Buffer.from(parsed[2], 'base64')
  if (bytes.length > 50 * 1024 * 1024 || bytes.length === 0) throw new Error('参考图片超过 50 MB 或为空')
  const file = path.join(directory, `reference-${index}.${parsed[1] === 'jpeg' ? 'jpg' : parsed[1]}`)
  await writeFile(file, bytes)
  return stageReference(file)
}

async function localInvocation<T>(kind: 'image' | 'video' | 'audio', input: unknown, action: (directory: string, context: LocalContext) => Promise<T>): Promise<T> {
  if (process.env.STORAGE_TYPE !== 'local') throw new Error('本地模型必须使用本地存储 STORAGE_TYPE=local')
  const log = getLogContext()
  const id = log.taskId || randomUUID()
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 20)
  const directory = path.join(localConfig().root, 'model-invocations', safePart(id), `${kind}-${hash}`)
  const signal = AbortSignal.timeout(55 * 60 * 1000)
  const context: LocalContext = { taskId: id, projectId: log.projectId || 'direct', episodeId: 'direct', quality: 'quality', signal,
    checkpoint: async () => { signal.throwIfAborted(); if (log.taskId && !await isTaskActive(log.taskId)) throw new TaskTerminatedError(log.taskId) },
    progress: async () => {},
  }
  return withLocalGpu(signal, context.checkpoint, async () => {
    await mkdir(directory, { recursive: true })
    return withRuntimeRelease(() => action(directory, context))
  })
}

async function generatedFile(directory: string, context: LocalContext, kind: 'image' | 'video', graph: () => Promise<ComfyGraph>): Promise<string> {
  const destination = path.join(directory, `output.${kind === 'image' ? 'png' : 'mp4'}`)
  const stateFile = path.join(directory, 'execution.json')
  let execution: ComfyExecution | undefined
  try { execution = JSON.parse(await readFile(stateFile, 'utf8')) as ComfyExecution } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
  }
  // A restarted worker resumes the stored prompt before any stage switch can unload models.
  if (!execution) await runtimeRequest('/activate', { stage: kind }, context.signal)
  const submittedGraph = execution ? {} : await graph()
  if (!execution) await writeFile(path.join(directory, 'workflow.api.json'), JSON.stringify(submittedGraph, null, 2))
  await runComfy({ graph: submittedGraph, execution, outputNode: kind === 'image' ? '13' : '92', kind, destination, context,
    saveExecution: (value) => writeFile(stateFile, JSON.stringify(value), { flag: 'wx' }),
  })
  return destination
}

export class LocalImageGenerator implements ImageGenerator {
  async generate(params: ImageGenerateParams) {
    const [width, height] = size('image', params.options)
    return localInvocation('image', params, async (directory, context) => {
      let output = await generatedFile(directory, context, 'image', async () => {
        const refs = await Promise.all((params.referenceImages || []).map((source, index) => stageImage(source, directory, index)))
        const layout = params.options?.layoutReferenceIndex
        if (layout !== undefined && typeof layout !== 'number') throw new Error('场景布局参考索引必须是数字')
        return dimensions(imageGraph(params.prompt, refs, generationSeed(directory,params.options), 'quality', layout), width, height)
      })
      if(params.options?.continuitySubjects !== undefined){
        const people=continuitySubjectsSchema.parse(params.options.continuitySubjects)
        const references=params.referenceImages || []
        if(people.some(person=>person.referenceIndex>=references.length)) throw new Error('Character reference index is outside the supplied reference list')
        const staged=await Promise.all(people.map(async person=>({name:person.name,reference:await stageImage(references[person.referenceIndex],directory,person.referenceIndex)})))
        if(staged.length) output=await refineCharacters({base:output,directory,people:staged,prompt:params.prompt,seed:generationSeed(directory,params.options),context,
          generate:(stepDirectory,graph)=>generatedFile(stepDirectory,context,'image',graph)})
      }
      return { success: true, imageBase64: (await readFile(output)).toString('base64') }
    })
  }
}

export class LocalVideoGenerator implements VideoGenerator {
  async generate(params: VideoGenerateParams) {
    const [width, height] = size('video', params.options)
    const duration = params.options?.duration ?? 5
    if (!Number.isInteger(duration) || duration < 2 || duration > 10) throw new Error('本地 H3 单镜头时长须为 2–10 秒整数')
    if (params.options?.fps && params.options.fps !== 24) throw new Error('本地 H3 工作流使用 24 fps')
    if (params.options?.lastFrameImageUrl) throw new Error('本地 H3 工作流暂未适配首尾帧；请使用普通参考图模式')
    if (params.options?.generateAudio === false) throw new Error('本地 Ref2VA 工作流输出原生音频；可在 AI 剪辑中静音原声')
    const audio = nativeAudioSchema.parse(params.options?.nativeAudio ?? { speakers: [], lines: [] })
    return localInvocation('video', { ...params, speechGateVersion: 1 }, async (directory, context) => {
      let output=''
      let accepted=false
      let speechFeedback=''
      for(let attempt=0;attempt<2;attempt++){
      const take=path.join(directory,`take-${attempt}`)
      await mkdir(take,{recursive:true})
      output = await generatedFile(take, context, 'video', async () => {
        const image = await stageImage(params.imageUrl, directory, 0)
        const voices: NativeVoiceReference[] = []
        for (const speaker of audio.speakers) {
          if (!speaker.referenceAudioUrl) continue
          const source = path.join(directory, `voice-input-${voices.length}.audio`)
          const destination = path.join(directory, `voice-reference-${voices.length}.wav`)
          await writeFile(source, Buffer.from(await localReference(speaker.referenceAudioUrl, context.signal), 'base64'))
          await runtimeRequest('/prepare-audio', { source, destination }, context.signal)
          voices.push({ name: speaker.name, file: await stageReference(destination) })
        }
        for(const key of ['shotType','cameraMove','photographyRules','actingNotes'])if(params.options?.[key]!==undefined&&typeof params.options[key]!=='string')throw new Error(`Invalid local shot control: ${key}`)
        const shot: LocalShot = { id: 'shot', description: params.prompt || '', videoPrompt: `${params.prompt || ''}\n${speechFeedback}`, imagePrompt: '', narration: '', characterIds: [], locationId: '', speakerId: '', duration,
          shotType:params.options?.shotType as string|undefined,cameraMove:params.options?.cameraMove as string|undefined,
          photographyRules:params.options?.photographyRules as string|undefined,actingNotes:params.options?.actingNotes as string|undefined }
        const graph = dimensions(h3Graph(await loadH3Graph(), shot, [image], undefined, duration, 'quality', (generationSeed(directory,params.options)+attempt)%4294967296, audio, voices), width, height)
        return enhanceH3Graph(graph, h3Profile(params.options?.resolution))
      })
      const report=await inspectSpeech(output,audio.lines.map(line=>line.text),context.signal)
      await writeFile(path.join(take,'speech-inspection.json'),JSON.stringify(report,null,2))
      if(report.accepted){accepted=true;break}
      speechFeedback='The previous take contained incorrect or unrequested speech. Speak ONLY the exact dialogue inside the <d> tags, in order, without extra words, repeats or translation. Outside those lines keep lips closed and generate only environmental sounds.'
      }
      if(!accepted)throw new Error('语音自检两次未通过：人物增词、漏词或语音不清晰，未发布该视频。请查看 speech-inspection.json 并缩短或拆分对白。')
      const probe=await runtimeRequest<{duration:number;hasVideo:boolean;hasAudio:boolean}>('/probe-media',{source:output},context.signal)
      if(!probe.hasVideo||!probe.hasAudio||!Number.isFinite(probe.duration)||probe.duration<=0)throw new Error('H3 视频媒体轨或实际时长无效')
      const key = await uploadToCOS(await readFile(output), `video/local-model/${path.basename(path.dirname(directory))}/${path.basename(directory)}.mp4`)
      return { success: true, videoUrl: `http://127.0.0.1:${process.env.PORT || '3000'}${getSignedUrl(key)}`,duration:probe.duration }
    })
  }
}
