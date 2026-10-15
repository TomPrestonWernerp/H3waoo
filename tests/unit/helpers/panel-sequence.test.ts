import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
const boundary=vi.hoisted(()=>({previous:vi.fn()}))
vi.mock('@/lib/prisma',()=>({prisma:{novelPromotionPanel:{findFirst:boundary.previous}}}))
vi.mock('@/lib/cos',()=>({getSignedUrl:(key:string)=>`/api/files/${key}`}))
import { previousSceneReference,sceneContinuitySeed } from '@/lib/local-production/panel-sequence'
import { recordAcceptedMedia } from '@/lib/local-production/accepted-media'
import type { VisualQualityReport } from '@/lib/local-production/visual-quality'
import type { PanelReference } from '@/lib/local-production/panel-continuity'
const passed:VisualQualityReport={version:1,accepted:true,reports:[{visible_count:1,accepted:true,identity_checks:[{name:'林浩',status:'pass',reason:'外观匹配'}],scene:'pass',style:'pass',physics:'pass',continuity:'not_applicable',issues:[],correction:''}]}
const panel={storyboardId:'b1',panelIndex:3,location:'318寝室_夜',characters:JSON.stringify([{name:'林浩',appearance:'校服'}])}
beforeEach(async()=>{vi.clearAllMocks();vi.stubEnv('LOCAL_PRODUCTION_ROOT',await mkdtemp(path.join(process.cwd(),'runtime/test-continuity-')))})
afterEach(()=>vi.unstubAllEnvs())
describe('continuity anchors',()=>{
  it('previous shot passed inspection -> reuses that selected same-scene frame',async()=>{
    await recordAcceptedMedia('images/approved.png',passed)
    boundary.previous.mockResolvedValue({id:'p2',imageUrl:'images/approved.png',characters:panel.characters})
    expect(await previousSceneReference(panel)).toEqual({url:'/api/files/images/approved.png',role:'continuity',name:'preceding-p2',description:'Previously established frame in this same scene'})
    expect(boundary.previous.mock.calls[0][0].where).toEqual({storyboardId:'b1',panelIndex:{lt:3},location:'318寝室_夜',imageUrl:{not:null}})
  })
  it('old uninspected frame -> does not propagate it as an approved continuity anchor',async()=>{
    boundary.previous.mockResolvedValue({id:'p2',imageUrl:'images/old-bad.png',characters:panel.characters})
    expect(await previousSceneReference(panel)).toBeUndefined()
  })
  it('explicit costume change -> current canonical design takes priority over previous outfit',async()=>{
    await recordAcceptedMedia('images/approved.png',passed)
    boundary.previous.mockResolvedValue({id:'p2',imageUrl:'images/approved.png',characters:JSON.stringify([{name:'林浩',appearance:'雨衣'}])})
    expect(await previousSceneReference(panel)).toBeUndefined()
  })
  it('scene seed -> stays stable across tasks and supports deliberate candidate variation',()=>{
    expect(sceneContinuitySeed('project-1','318寝室_夜',0)).toBe(4101715665)
    expect(sceneContinuitySeed('project-1','318寝室_夜',1)).toBe(4101715666)
  })
  it('rejected output -> cannot be registered as a future continuity anchor',async()=>{
    await expect(recordAcceptedMedia('images/bad.png',{...passed,accepted:false})).rejects.toThrow('rejected')
  })
  it('canonical scene image changes -> does not carry the old scene into new shots',async()=>{
    const references:PanelReference[]=[{url:'/scene/original.png',role:'scene',name:'318寝室_夜',description:'固定空间'}]
    await recordAcceptedMedia('images/approved.png',passed,references)
    boundary.previous.mockResolvedValue({id:'p2',imageUrl:'images/approved.png',characters:panel.characters})
    expect(await previousSceneReference(panel,references)).toMatchObject({name:'preceding-p2'})
    expect(await previousSceneReference(panel,[{...references[0],url:'/scene/new.png'}])).toBeUndefined()
  })
})
