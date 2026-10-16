import { type Job } from 'bullmq'
import { prisma } from '@/lib/prisma'
import { getArtStylePrompt } from '@/lib/constants'
import { createScopedLogger } from '@/lib/logging/core'
import { type TaskJobData } from '@/lib/task/types'
import { reportTaskProgress } from '../shared'
import {
  assertTaskActive,
  getProjectModels,
  resolveImageSourceFromGeneration,
  uploadImageSourceToCos,
} from '../utils'
import { normalizeReferenceImagesForGeneration, normalizeToBase64ForGeneration } from '@/lib/media/outbound-image'
import {
  AnyObj,
  clampCount,
  collectPanelReferenceImages,
  findCharacterByName,
  parsePanelCharacterReferences,
  pickFirstString,
  resolveNovelData,
} from './image-task-handler-shared'
import { buildPrompt, PROMPT_IDS } from '@/lib/prompt-i18n'
import { localPanelPrompt, panelContinuityReferences, preparePanelReference } from '@/lib/local-production/panel-continuity'
import { previousSceneReference, sceneContinuitySeed } from '@/lib/local-production/panel-sequence'
import { inspectLocalMedia, qualityFeedback } from '@/lib/local-production/visual-quality'
import { recordAcceptedMedia } from '@/lib/local-production/accepted-media'
import {recordCandidateReview} from '@/lib/local-production/candidate-review'
import {backViewVariant} from '@/lib/local-production/storyboard-preview'

function parseJsonUnknown(raw: string | null | undefined): unknown | null {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseDescriptionList(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  } catch {
    return []
  }
}

function pickAppearanceDescription(appearance: {
  descriptions?: string | null
  description?: string | null
  selectedIndex?: number | null
}): string {
  const descriptions = parseDescriptionList(appearance.descriptions || null)
  if (descriptions.length > 0) {
    const selectedIndex = typeof appearance.selectedIndex === 'number' ? appearance.selectedIndex : 0
    const selected = descriptions[selectedIndex] || descriptions[0]
    if (selected && selected.trim()) return selected.trim()
  }
  if (typeof appearance.description === 'string' && appearance.description.trim()) {
    return appearance.description.trim()
  }
  return '无描述'
}

function buildPanelPromptContext(params: {
  panel: {
    id: string
    shotType: string | null
    cameraMove: string | null
    description: string | null
    videoPrompt: string | null
    location: string | null
    characters: string | null
    srtSegment: string | null
    photographyRules: string | null
    actingNotes: string | null
  }
  projectData: Awaited<ReturnType<typeof resolveNovelData>>
}) {
  const panelCharacters = parsePanelCharacterReferences(params.panel.characters)
  const characterContexts = panelCharacters.map((reference) => {
    const character = findCharacterByName(params.projectData.characters || [], reference.name)
    if (!character) {
      return {
        name: reference.name,
        appearance: reference.appearance || null,
        description: '无角色外貌数据',
      }
    }

    const appearances = character.appearances || []
    const matchedAppearance =
      (reference.appearance
        ? appearances.find((appearance) => (appearance.changeReason || '').toLowerCase() === reference.appearance!.toLowerCase())
        : null) || appearances[0] || null

    return {
      name: character.name,
      appearance: matchedAppearance?.changeReason || null,
      description: matchedAppearance ? pickAppearanceDescription(matchedAppearance) : '无角色外貌数据',
    }
  })

  const locationContext = (() => {
    if (!params.panel.location) return null
    const matchedLocation = (params.projectData.locations || []).find(
      (item) => item.name.toLowerCase() === params.panel.location!.toLowerCase(),
    )
    if (!matchedLocation) return null
    const selectedImage = (matchedLocation.images || []).find((item) => item.isSelected) || matchedLocation.images?.[0]
    return {
      name: matchedLocation.name,
      description: selectedImage?.description || null,
    }
  })()

  return {
    panel: {
      panel_id: params.panel.id,
      shot_type: params.panel.shotType || '',
      camera_move: params.panel.cameraMove || '',
      description: params.panel.description || '',
      video_prompt: params.panel.videoPrompt || '',
      location: params.panel.location || '',
      characters: panelCharacters,
      source_text: params.panel.srtSegment || '',
      photography_rules: parseJsonUnknown(params.panel.photographyRules),
      acting_notes: parseJsonUnknown(params.panel.actingNotes),
    },
    context: {
      character_appearances: characterContexts,
      location_reference: locationContext,
    },
  }
}

function buildPanelPrompt(params: {
  locale: TaskJobData['locale']
  aspectRatio: string
  styleText: string
  sourceText: string
  contextJson: string
}) {
  return buildPrompt({
    promptId: PROMPT_IDS.NP_SINGLE_PANEL_IMAGE,
    locale: params.locale,
    variables: {
      aspect_ratio: params.aspectRatio,
      storyboard_text_json_input: params.contextJson,
      source_text: params.sourceText || '无',
      style: params.styleText,
    },
  })
}

export async function handlePanelImageTask(job: Job<TaskJobData>) {
  const payload = (job.data.payload || {}) as AnyObj
  const panelId = pickFirstString(payload.panelId, job.data.targetId)
  if (!panelId) throw new Error('panelId missing')

  const panel = await prisma.novelPromotionPanel.findUnique({
    where: { id: panelId },
  })

  if (!panel) throw new Error('Panel not found')

  const projectData = await resolveNovelData(job.data.projectId)
  const modelConfig = await getProjectModels(job.data.projectId, job.data.userId)
  const modelKey = modelConfig.storyboardModel
  if (!modelKey) throw new Error('Storyboard model not configured')

  const candidateCount = clampCount(payload.candidateCount ?? payload.count, 1, 4, 1)
  const localBindings = modelKey.startsWith('local::') ? panelContinuityReferences(projectData, panel) : undefined
  if(localBindings){const previous=await previousSceneReference(panel,localBindings);if(previous)localBindings.push(previous)}
  const refs = localBindings ? localBindings.map((item) => item.url) : await collectPanelReferenceImages(projectData, panel)
  const cleanedRefs = localBindings ? await Promise.all(localBindings.map(preparePanelReference)) : refs
  // Local references have positional identity bindings. Never deduplicate or
  // silently omit one: that would attach the next person's portrait to this name.
  const normalizedRefs = localBindings
    ? await Promise.all(cleanedRefs.map(source => normalizeToBase64ForGeneration(source)))
    : await normalizeReferenceImagesForGeneration(cleanedRefs)

  const logger = createScopedLogger({
    module: 'worker.panel-image',
    action: 'panel_image_generate',
    requestId: job.data.trace?.requestId || undefined,
    taskId: job.data.taskId,
    projectId: job.data.projectId,
    userId: job.data.userId,
  })
  logger.info({
    message: 'panel image generation started',
    details: {
      panelId,
      modelKey,
      candidateCount,
      referenceImagesRawCount: refs.length,
      referenceImagesNormalizedCount: normalizedRefs.length,
      rawUrls: refs.map((u) => u.substring(0, 100)),
      normalizedUrls: normalizedRefs.map((u) => u.substring(0, 100)),
      panelCharacters: panel.characters,
      panelLocation: panel.location,
      artStyle: modelConfig.artStyle,
    },
  })

  const artStyle = getArtStylePrompt(modelConfig.artStyle, job.data.locale)
  if (!projectData.videoRatio) throw new Error('Project videoRatio not configured')
  const aspectRatio = projectData.videoRatio
  const promptContext = buildPanelPromptContext({
    panel: {
      id: panel.id,
      shotType: panel.shotType,
      cameraMove: panel.cameraMove,
      description: panel.description,
      videoPrompt: panel.videoPrompt,
      location: panel.location,
      characters: panel.characters,
      srtSegment: panel.srtSegment,
      photographyRules: panel.photographyRules,
      actingNotes: panel.actingNotes,
    },
    projectData,
  })
  const contextJson = JSON.stringify(promptContext, null, 2)
  const prompt = localBindings ? await localPanelPrompt(panel, localBindings, modelConfig.artStyle, projectData.artStylePrompt) : buildPanelPrompt({
    locale: job.data.locale,
    aspectRatio,
    styleText: artStyle || '与参考图风格一致',
    sourceText: panel.srtSegment || panel.description || '',
    contextJson,
  })
  logger.info({
    message: 'panel image prompt resolved',
    details: {
      promptLength: prompt.length,
    },
  })

  const candidates: string[] = []
  const qualityWarnings:string[]=[]
  const allowBackView=Boolean(localBindings?.some(item=>item.role==='character'))

  for (let i = 0; i < candidateCount; i++) {
    await reportTaskProgress(job, 18 + Math.floor((i / Math.max(candidateCount, 1)) * 58), {
      stage: 'generate_panel_candidate',
      candidateIndex: i,
    })

    let feedback=''
    let produced=false
    for(let attempt=0;attempt<(allowBackView?2:1);attempt++){
    let source:string
    try{source = await resolveImageSourceFromGeneration(job, {
      userId: job.data.userId,
      modelId: modelKey,
      prompt:localBindings&&attempt>0 ? backViewVariant(prompt,feedback) : prompt,
      options: {
        referenceImages: normalizedRefs,
        aspectRatio,
        // Every local candidate needs its own resumable invocation and noise seed.
        // Otherwise identical prompt/options reuse the first candidate's execution.json.
        ...(localBindings ? { candidateIndex: i*3+attempt } : {}),
        ...(localBindings ? { seed:sceneContinuitySeed(job.data.projectId,panel.location,i*3+attempt) } : {}),
        ...(localBindings?.some((item) => item.role === 'scene') ? { layoutReferenceIndex: localBindings.some(item=>item.role==='continuity') ? localBindings.findIndex(item=>item.role==='continuity') : localBindings.findIndex((item) => item.role === 'scene') } : {}),
      },
      pollProgress: { start: 30, end: 90 },
    })}catch(error){
      if(!localBindings||!candidates.length)throw error
      await assertTaskActive(job,'keep_existing_candidate_preview')
      const warning='备选图片生成未完成，已保留现有预览，可以查看或稍后重试'
      qualityWarnings.push(warning)
      logger.warn({message:warning,details:{error:error instanceof Error?error.message:String(error)}})
      await reportTaskProgress(job,82,{stage:'candidate_preview_ready',message:warning,displayMode:'detail'})
      produced=true
      break
    }

    let inspection:Awaited<ReturnType<typeof inspectLocalMedia>>|undefined
    let inspectionError:string|undefined
    if(localBindings){
      await assertTaskActive(job,'persist_candidate_preview')
      const cosKey=await uploadImageSourceToCos(source,'panel-candidate',`${panel.id}-${i}-${attempt}`)
      await recordCandidateReview(cosKey,undefined,localBindings,attempt>0?'back-view':'original','Visual inspection pending')
      candidates.push(cosKey)
      // Publish the real frame before model switching and inspection. A slow
      // inspector must not prevent the user from seeing an existing image.
      await prisma.novelPromotionPanel.update({where:{id:panel.id},data:{candidateImages:JSON.stringify(candidates)}})
      await reportTaskProgress(job,78,{stage:'candidate_preview_ready',message:'图片已生成，可以先预览；正在进行自检',displayMode:'detail'})
      try{inspection=await inspectLocalMedia({source,kind:'image',references:localBindings.map((item,index)=>({...item,url:normalizedRefs[index]})),expectation:attempt>0?backViewVariant(prompt,feedback):prompt,taskId:job.data.taskId,checkpoint:()=>assertTaskActive(job,'visual_quality_gate'),progress:async(message)=>{await reportTaskProgress(job,80,{stage:'visual_quality_gate',message,displayMode:'detail'})}})}
      catch(error){await assertTaskActive(job,'preview_after_inspection_error');inspectionError=error instanceof Error?error.message:String(error);qualityWarnings.push('自动自检未完成，候选图已保留供人工检查')}
      await assertTaskActive(job,'persist_candidate_review')
      await recordCandidateReview(cosKey,inspection,localBindings,attempt>0?'back-view':'original',inspectionError)
      if(inspection?.accepted)await recordAcceptedMedia(cosKey,inspection,localBindings)
      if(inspection?.accepted||!inspection){produced=true;break}
      feedback=qualityFeedback(inspection)
      qualityWarnings.push(feedback)
      await reportTaskProgress(job,82,{stage:'candidate_preview_ready',message:attempt===0&&allowBackView?'候选图已返回预览；正在生成侧背面备选方案':'候选图和自检提示已返回，请查看后确认采用',displayMode:'detail'})
      produced=true
      continue
    }
    const cosKey = await uploadImageSourceToCos(source, 'panel-candidate', `${panel.id}-${i}`)
    candidates.push(cosKey)
    produced=true
    break
    }
    if(!produced)throw new Error('本次没有生成可预览的分镜图片')
  }

  const isFirstGeneration = !panel.imageUrl

  if(localBindings)return {panelId:panel.id,candidateCount:candidates.length,imageUrl:null,reviewRequired:true,qualityWarnings}

  await assertTaskActive(job, 'persist_panel_image')
  if (isFirstGeneration) {
    await prisma.novelPromotionPanel.update({
      where: { id: panel.id },
      data: {
        imageUrl: candidates[0] || null,
        candidateImages: candidateCount > 1 ? JSON.stringify(candidates) : null,
      },
    })
  } else {
    await prisma.novelPromotionPanel.update({
      where: { id: panel.id },
      data: {
        previousImageUrl: panel.imageUrl,
        candidateImages: JSON.stringify(candidates),
      },
    })
  }

  return {
    panelId: panel.id,
    candidateCount: candidates.length,
    imageUrl: isFirstGeneration ? candidates[0] || null : null,
  }
}
