import type { Job } from 'bullmq'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TASK_TYPE, type TaskJobData } from '@/lib/task/types'

const prismaMock = vi.hoisted(() => ({
  novelPromotionPanel: {
    findUnique: vi.fn(),
    findFirst: vi.fn(async()=>null),
    update: vi.fn(async () => ({})),
  },
}))

const utilsMock = vi.hoisted(() => ({
  assertTaskActive: vi.fn(async () => undefined),
  stripLabelBar: vi.fn(async (url:string) => `clean:${url}`),
  getProjectModels: vi.fn(async () => ({ storyboardModel: 'storyboard-model-1', artStyle: 'cinematic' })),
  resolveImageSourceFromGeneration: vi.fn(),
  uploadImageSourceToCos: vi.fn(),
}))

const sharedMock = vi.hoisted(() => ({
  collectPanelReferenceImages: vi.fn(async () => ['https://signed.example/ref-1.png']),
  resolveNovelData: vi.fn(async () => ({
    videoRatio: '16:9',
    characters: [],
    locations: [],
  })),
}))

const localChat = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm/local-completion', () => ({ localChatCompletion: localChat }))
vi.mock('@/lib/cos', () => ({getSignedUrl:(key:string)=>`/api/files/${key}`}))

const inspectionBoundary=vi.hoisted(()=>({inspect:vi.fn(),record:vi.fn(),review:vi.fn()}))
vi.mock('@/lib/local-production/candidate-review',()=>({recordCandidateReview:inspectionBoundary.review}))
vi.mock('@/lib/local-production/visual-quality',async original=>({...await original<typeof import('@/lib/local-production/visual-quality')>(),inspectLocalMedia:inspectionBoundary.inspect}))
vi.mock('@/lib/local-production/accepted-media',()=>({recordAcceptedMedia:inspectionBoundary.record}))

const outboundMock = vi.hoisted(() => ({
  normalizeReferenceImagesForGeneration: vi.fn(async () => ['normalized-ref-1']),
  normalizeToBase64ForGeneration: vi.fn(async (source:string) => `base64:${source}`),
}))

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/workers/utils', () => utilsMock)
vi.mock('@/lib/media/outbound-image', () => outboundMock)
vi.mock('@/lib/workers/shared', () => ({ reportTaskProgress: vi.fn(async () => undefined) }))
vi.mock('@/lib/logging/core', () => ({
  logInfo: vi.fn(),
  createScopedLogger: vi.fn(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    event: vi.fn(),
    child: vi.fn(),
  })),
}))
vi.mock('@/lib/workers/handlers/image-task-handler-shared', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workers/handlers/image-task-handler-shared')>(
    '@/lib/workers/handlers/image-task-handler-shared',
  )
  return {
    ...actual,
    collectPanelReferenceImages: sharedMock.collectPanelReferenceImages,
    resolveNovelData: sharedMock.resolveNovelData,
  }
})
vi.mock('@/lib/prompt-i18n', () => ({
  PROMPT_IDS: { NP_SINGLE_PANEL_IMAGE: 'np_single_panel_image' },
  buildPrompt: vi.fn(() => 'panel-image-prompt'),
}))

import { handlePanelImageTask } from '@/lib/workers/handlers/panel-image-task-handler'

function buildJob(payload: Record<string, unknown>, targetId = 'panel-1'): Job<TaskJobData> {
  return {
    data: {
      taskId: 'task-panel-image-1',
      type: TASK_TYPE.IMAGE_PANEL,
      locale: 'zh',
      projectId: 'project-1',
      episodeId: 'episode-1',
      targetType: 'NovelPromotionPanel',
      targetId,
      payload,
      userId: 'user-1',
    },
  } as unknown as Job<TaskJobData>
}

describe('worker panel-image-task-handler behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    inspectionBoundary.inspect.mockReset().mockResolvedValue({version:1,accepted:true,reports:[]})
    utilsMock.resolveImageSourceFromGeneration.mockReset()
    utilsMock.uploadImageSourceToCos.mockReset()

    prismaMock.novelPromotionPanel.findUnique.mockResolvedValue({
      id: 'panel-1',
      storyboardId: 'storyboard-1',
      panelIndex: 0,
      shotType: 'close-up',
      cameraMove: 'static',
      description: 'hero close-up',
      videoPrompt: 'dramatic',
      location: 'Old Town',
      characters: JSON.stringify([{ name: 'Hero', appearance: 'default' }]),
      srtSegment: '台词片段',
      photographyRules: null,
      actingNotes: null,
      sketchImageUrl: null,
      imageUrl: null,
    })

    utilsMock.resolveImageSourceFromGeneration
      .mockResolvedValueOnce('generated-source-1')
      .mockResolvedValueOnce('generated-source-2')

    utilsMock.uploadImageSourceToCos
      .mockResolvedValueOnce('cos/panel-candidate-1.png')
      .mockResolvedValueOnce('cos/panel-candidate-2.png')
  })

  it('local storyboard with six people -> dynamically forwards all character and scene references, strips asset labels and locks exact cast', async () => {
    utilsMock.getProjectModels.mockResolvedValueOnce({storyboardModel:'local::flux2-klein-4b',artStyle:'realistic'})
    const names=['甲','乙','丙','丁','戊','己']
    prismaMock.novelPromotionPanel.findUnique.mockResolvedValueOnce({id:'panel-1',characters:JSON.stringify(names),location:'寝室',description:'六人站在各自床边',srtSegment:'六人站在各自床边',shotType:'全景',sketchImageUrl:null,imageUrl:null})
    const project={videoRatio:'16:9',characters:names.map((name,index)=>({name,appearances:[{appearanceIndex:0,changeReason:'初始形象',imageUrl:`images/${index}.png`,imageUrls:JSON.stringify([`images/${index}.png`]),selectedIndex:0}]})),locations:[{name:'寝室',images:[{imageUrl:'images/room.png',isSelected:false}]}]}
    sharedMock.resolveNovelData.mockResolvedValueOnce(project as unknown as Awaited<ReturnType<typeof sharedMock.resolveNovelData>>)
    localChat.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'Wide shot of the six distinct students',lighting:'Natural cinematic light',subjects:names.map((_,i)=>({id:`CHARACTER_${i+1}`,pose:'standing beside the desk'}))})}}]})
    await handlePanelImageTask(buildJob({candidateCount:2}))
    expect(outboundMock.normalizeToBase64ForGeneration.mock.calls.map(call=>call[0])).toEqual(['clean:/api/files/images/room.png',...names.map((_,i)=>`clean:/api/files/images/${i}.png`)])
    const generation=utilsMock.resolveImageSourceFromGeneration.mock.calls[0][1]
    expect(generation.prompt).toContain('Visible cast: exactly 6 people')
    expect(generation.prompt).toContain('Image 7 defines ONE person, 己')
    expect(generation.options.aspectRatio).toBe('16:9')
    expect(generation.options.referenceImages).toEqual(['base64:clean:/api/files/images/room.png',...names.map((_,i)=>`base64:clean:/api/files/images/${i}.png`)])
    expect(inspectionBoundary.inspect.mock.calls[0][0].references.map((item:{name:string})=>item.name)).toEqual(['寝室',...names])
    expect(inspectionBoundary.record.mock.calls.map(call=>call[0])).toEqual(['cos/panel-candidate-1.png','cos/panel-candidate-2.png'])
    expect(utilsMock.resolveImageSourceFromGeneration.mock.calls.map(call=>call[1].options.candidateIndex)).toEqual([0,3])
  })

  it('local image fails physical inspection -> returns real previews and a side/back option, preserves confirmed image and never labels the previews AI-approved', async () => {
    utilsMock.getProjectModels.mockResolvedValueOnce({storyboardModel:'local::flux2-klein-4b',artStyle:'realistic'})
    prismaMock.novelPromotionPanel.findUnique.mockResolvedValueOnce({id:'panel-1',storyboardId:'b1',panelIndex:0,characters:'["A"]',location:null,description:'A person standing on a terrace',srtSegment:'',shotType:'wide',sketchImageUrl:null,imageUrl:'images/confirmed.png'})
    sharedMock.resolveNovelData.mockResolvedValueOnce({videoRatio:'16:9',characters:[{name:'A',appearances:[{appearanceIndex:0,imageUrl:'images/a.png',imageUrls:'["images/a.png"]',selectedIndex:0}]}],locations:[]} as unknown as Awaited<ReturnType<typeof sharedMock.resolveNovelData>>)
    localChat.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'A wide shot of the terrace from a fixed camera',lighting:'natural light',subjects:[{id:'CHARACTER_1',pose:'standing on the terrace'}]})}}]})
    inspectionBoundary.inspect.mockResolvedValue({version:1,accepted:false,reports:[{issues:['悬空的人体'],identity_checks:[],correction:'Remove the floating human body'}]})
    utilsMock.resolveImageSourceFromGeneration.mockReset().mockResolvedValue('data:image/png;base64,cG5n')
    const result=await handlePanelImageTask(buildJob({}))
    expect(result).toMatchObject({panelId:'panel-1',candidateCount:2,imageUrl:null,reviewRequired:true})
    expect(utilsMock.resolveImageSourceFromGeneration.mock.calls[1][1].prompt).toContain('Remove the floating human body')
    expect(utilsMock.resolveImageSourceFromGeneration.mock.calls[1][1].prompt).toContain('Alternate side/back-view composition')
    expect(prismaMock.novelPromotionPanel.update.mock.calls.map(call=>call[0].data)).toEqual([{candidateImages:'["cos/panel-candidate-1.png"]'},{candidateImages:'["cos/panel-candidate-1.png","cos/panel-candidate-2.png"]'}])
    expect(inspectionBoundary.review.mock.calls.filter(call=>call[1]).map(call=>[call[0],call[1].accepted,call[3]])).toEqual([['cos/panel-candidate-1.png',false,'original'],['cos/panel-candidate-2.png',false,'back-view']])
    expect(inspectionBoundary.record.mock.calls).toEqual([])
  })

  it('two local actors sharing one source URL -> retains both positional identities instead of deduplicating the portrait', async () => {
    utilsMock.getProjectModels.mockResolvedValueOnce({storyboardModel:'local::flux2-klein-4b',artStyle:'realistic'})
    prismaMock.novelPromotionPanel.findUnique.mockResolvedValueOnce({id:'panel-1',characters:'["A","B"]',location:null,description:'Two people outdoors in daylight',srtSegment:'Two people',imageUrl:null})
    sharedMock.resolveNovelData.mockResolvedValueOnce({videoRatio:'16:9',locations:[],characters:['A','B'].map(name=>({name,appearances:[{appearanceIndex:0,changeReason:'initial',imageUrl:'images/shared.png',imageUrls:'["images/shared.png"]',selectedIndex:0}]}))} as unknown as Awaited<ReturnType<typeof sharedMock.resolveNovelData>>)
    localChat.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'Two people outdoors',lighting:'Bright daylight',subjects:[{id:'CHARACTER_1',pose:'Standing on the left'},{id:'CHARACTER_2',pose:'Standing on the right'}]})}}]})
    await handlePanelImageTask(buildJob({}))
    expect(utilsMock.resolveImageSourceFromGeneration.mock.calls[0][1].options.referenceImages).toEqual(['base64:clean:/api/files/images/shared.png','base64:clean:/api/files/images/shared.png'])
    expect(inspectionBoundary.inspect.mock.calls[0][0].references.map((item:{name:string})=>item.name)).toEqual(['A','B'])
    expect(outboundMock.normalizeReferenceImagesForGeneration.mock.calls).toEqual([])
  })

  it('local inspector is slow then unavailable -> publishes the real candidate before inspection and retains it with a warning',async()=>{
    utilsMock.getProjectModels.mockResolvedValueOnce({storyboardModel:'local::flux2-klein-4b',artStyle:'realistic'})
    prismaMock.novelPromotionPanel.findUnique.mockResolvedValueOnce({id:'panel-1',characters:'[]',location:null,description:'An empty terrace',shotType:'wide',sketchImageUrl:null,imageUrl:null})
    sharedMock.resolveNovelData.mockResolvedValueOnce({videoRatio:'16:9',characters:[],locations:[]})
    localChat.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'Wide shot',lighting:'Daylight',subjects:[]})}}]})
    inspectionBoundary.inspect.mockImplementationOnce(async()=>{
      expect(prismaMock.novelPromotionPanel.update.mock.calls[0][0].data).toEqual({candidateImages:'["cos/panel-candidate-1.png"]'})
      expect(inspectionBoundary.review.mock.calls[0].slice(0,2)).toEqual(['cos/panel-candidate-1.png',undefined])
      throw new Error('Visual inspection unavailable')
    })
    const result=await handlePanelImageTask(buildJob({}))
    expect(result).toMatchObject({candidateCount:1,imageUrl:null,reviewRequired:true,qualityWarnings:['自动自检未完成，候选图已保留供人工检查']})
    expect(prismaMock.novelPromotionPanel.update.mock.calls[0][0].data).toEqual({candidateImages:'["cos/panel-candidate-1.png"]'})
    expect(inspectionBoundary.review.mock.calls[0].slice(0,2)).toEqual(['cos/panel-candidate-1.png',undefined])
    expect(inspectionBoundary.record.mock.calls).toEqual([])
  })

  it('local bound portrait cannot normalize -> stops before generation so the next actor cannot receive its identity slot', async () => {
    utilsMock.getProjectModels.mockResolvedValueOnce({storyboardModel:'local::flux2-klein-4b',artStyle:'realistic'})
    prismaMock.novelPromotionPanel.findUnique.mockResolvedValueOnce({id:'panel-1',characters:'["A"]',location:null,description:'One person',imageUrl:null})
    sharedMock.resolveNovelData.mockResolvedValueOnce({videoRatio:'16:9',locations:[],characters:[{name:'A',appearances:[{appearanceIndex:0,changeReason:'initial',imageUrl:'images/broken.png',imageUrls:'["images/broken.png"]',selectedIndex:0}]}]} as unknown as Awaited<ReturnType<typeof sharedMock.resolveNovelData>>)
    outboundMock.normalizeToBase64ForGeneration.mockRejectedValueOnce(new Error('Portrait decoding failed'))
    await expect(handlePanelImageTask(buildJob({}))).rejects.toThrow('Portrait decoding failed')
    expect(utilsMock.resolveImageSourceFromGeneration.mock.calls).toEqual([])
    expect(prismaMock.novelPromotionPanel.update.mock.calls).toEqual([])
  })

  it('missing panelId -> explicit error', async () => {
    const job = buildJob({}, '')
    await expect(handlePanelImageTask(job)).rejects.toThrow('panelId missing')
  })

  it('first generation -> persists main image and candidate list', async () => {
    const job = buildJob({ candidateCount: 2 })
    const result = await handlePanelImageTask(job)

    expect(result).toEqual({
      panelId: 'panel-1',
      candidateCount: 2,
      imageUrl: 'cos/panel-candidate-1.png',
    })

    expect(utilsMock.resolveImageSourceFromGeneration).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        modelId: 'storyboard-model-1',
        prompt: 'panel-image-prompt',
        options: expect.objectContaining({
          referenceImages: ['normalized-ref-1'],
          aspectRatio: '16:9',
        }),
      }),
    )

    expect(prismaMock.novelPromotionPanel.update).toHaveBeenCalledWith({
      where: { id: 'panel-1' },
      data: {
        imageUrl: 'cos/panel-candidate-1.png',
        candidateImages: JSON.stringify(['cos/panel-candidate-1.png', 'cos/panel-candidate-2.png']),
      },
    })
  })

  it('regeneration branch -> keeps old image in previousImageUrl and stores candidates only', async () => {
    utilsMock.resolveImageSourceFromGeneration.mockReset()
    utilsMock.uploadImageSourceToCos.mockReset()

    prismaMock.novelPromotionPanel.findUnique.mockResolvedValueOnce({
      id: 'panel-1',
      storyboardId: 'storyboard-1',
      panelIndex: 0,
      shotType: 'close-up',
      cameraMove: 'static',
      description: 'hero close-up',
      videoPrompt: 'dramatic',
      location: 'Old Town',
      characters: '[]',
      srtSegment: null,
      photographyRules: null,
      actingNotes: null,
      sketchImageUrl: null,
      imageUrl: 'cos/panel-old.png',
    })

    utilsMock.resolveImageSourceFromGeneration.mockResolvedValueOnce('generated-source-regen')
    utilsMock.uploadImageSourceToCos.mockResolvedValueOnce('cos/panel-regenerated.png')

    const job = buildJob({ candidateCount: 1 })
    const result = await handlePanelImageTask(job)

    expect(result).toEqual({
      panelId: 'panel-1',
      candidateCount: 1,
      imageUrl: null,
    })

    expect(prismaMock.novelPromotionPanel.update).toHaveBeenCalledWith({
      where: { id: 'panel-1' },
      data: {
        previousImageUrl: 'cos/panel-old.png',
        candidateImages: JSON.stringify(['cos/panel-regenerated.png']),
      },
    })
  })
})
