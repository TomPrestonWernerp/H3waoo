import {mkdtemp} from 'node:fs/promises'
import path from 'node:path'
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest'
import {recordCandidateReview,readCandidateReview} from '@/lib/local-production/candidate-review'
import {isAcceptedMedia,recordManualAcceptance} from '@/lib/local-production/accepted-media'
import type {VisualQualityReport} from '@/lib/local-production/visual-quality'
import type {PanelReference} from '@/lib/local-production/panel-continuity'
const refs:PanelReference[]=[{role:'character',name:'A',url:'images/a.png',description:'blue coat'}]
const rejected:VisualQualityReport={version:1,accepted:false,reports:[{visible_count:1,accepted:false,identity_checks:[{name:'A',status:'uncertain',reason:'背影，面部不可见'}],scene:'pass',style:'pass',physics:'pass',continuity:'not_applicable',issues:[],correction:''}]}
beforeEach(async()=>{vi.stubEnv('LOCAL_RUNTIME_TOKEN','test');vi.stubEnv('LOCAL_PRODUCTION_ROOT',await mkdtemp(path.join(process.cwd(),'runtime/test-preview-')))})
afterEach(()=>vi.unstubAllEnvs())
describe('candidate review and human confirmation',()=>{
  it('rejected back-view frame -> preserves its warning and remains available for review without becoming AI-approved',async()=>{
    await recordCandidateReview('images/preview.png',rejected,refs,'back-view')
    expect((await readCandidateReview('images/preview.png'))?.summary).toEqual({accepted:false,issues:['A: 背影，面部不可见'],composition:'back-view'})
    expect(await isAcceptedMedia('images/preview.png',refs)).toBe(false)
  })
  it('user confirms a reviewed candidate -> can anchor later shots while preserving reference-change invalidation',async()=>{
    await recordCandidateReview('images/chosen.png',rejected,refs,'back-view')
    const review=await readCandidateReview('images/chosen.png')
    await recordManualAcceptance('images/chosen.png',review?.bindings,'user-1')
    expect(await isAcceptedMedia('images/chosen.png',refs)).toBe(true)
    expect(await isAcceptedMedia('images/chosen.png',[{...refs[0],description:'red coat'}])).toBe(false)
    expect((await readCandidateReview('images/chosen.png'))?.summary.accepted).toBe(false)
  })
  it('inspector is unavailable -> preserves an explicit manual-review warning without inventing a pass',async()=>{
    await recordCandidateReview('images/uninspected.png',undefined,refs,'original','HTTP 422')
    expect((await readCandidateReview('images/uninspected.png'))?.summary).toEqual({accepted:false,issues:['自动自检未完成，请人工检查此候选图'],composition:'original'})
  })
})
