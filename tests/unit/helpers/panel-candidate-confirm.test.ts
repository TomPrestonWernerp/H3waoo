import {beforeEach,describe,it,expect,vi} from 'vitest'
import {NextRequest} from 'next/server'
const boundary=vi.hoisted(()=>({panel:vi.fn(),update:vi.fn(),manual:vi.fn(),review:vi.fn()}))
vi.mock('@/lib/prisma',()=>({prisma:{novelPromotionPanel:{findFirst:boundary.panel,update:boundary.update}}}))
vi.mock('@/lib/api-auth',()=>({requireProjectAuthLight:async()=>({session:{user:{id:'owner'}}}),isErrorResponse:()=>false}))
vi.mock('@/lib/api-errors',()=>({apiHandler:(handler:unknown)=>handler,ApiError:class extends Error{constructor(code:string){super(code)}}}))
vi.mock('@/lib/cos',()=>({getSignedUrl:(key:string)=>'/api/files/'+key,generateUniqueKey:vi.fn(),downloadAndUploadToCOS:vi.fn(),toFetchableUrl:(s:string)=>s}))
vi.mock('@/lib/media/service',()=>({resolveStorageKeyFromMediaValue:async(s:string)=>s}))
vi.mock('@/lib/local-production/candidate-review',()=>({readCandidateReview:boundary.review}))
vi.mock('@/lib/local-production/accepted-media',()=>({recordManualAcceptance:boundary.manual,canonicalBindings:()=>({})}))
vi.mock('@/lib/local-production/panel-continuity',()=>({panelContinuityReferences:()=>[]}))
vi.mock('@/lib/workers/handlers/image-task-handler-shared',()=>({resolveNovelData:async()=>({})}))
import {POST} from '@/app/api/novel-promotion/[projectId]/panel/select-candidate/route'
function call(body:Record<string,unknown>){return POST(new NextRequest('http://localhost/api/panel/select-candidate',{method:'POST',body:JSON.stringify(body)}),{params:Promise.resolve({projectId:'project-1'})})}
beforeEach(()=>{
  vi.clearAllMocks()
  boundary.panel.mockResolvedValue({id:'p1',imageUrl:'images/old.png',candidateImages:'["images/review.png"]',imageHistory:null})
  boundary.review.mockResolvedValue({bindings:{'character:A':'hash'},summary:{accepted:false}})
})
describe('explicit candidate confirmation',()=>{
  it('user confirms a warned preview -> records manual approval, keeps the old frame in history, and sets the selected image',async()=>{
    const response=await call({panelId:'p1',selectedImageUrl:'/api/files/images/review.png',candidateIndex:0})
    expect((await response.json()).cosKey).toBe('images/review.png')
    expect(boundary.manual.mock.calls[0]).toEqual(['images/review.png',{'character:A':'hash'},'owner'])
    expect(boundary.update.mock.calls[0][0].data).toMatchObject({imageUrl:'images/review.png',candidateImages:null})
    expect(JSON.parse(boundary.update.mock.calls[0][0].data.imageHistory)[0].url).toBe('images/old.png')
  })
  it('user cancels preview -> clears candidates without changing the confirmed frame or approving a preview',async()=>{
    await call({panelId:'p1',action:'cancel'})
    expect(boundary.update.mock.calls[0][0]).toEqual({where:{id:'p1'},data:{candidateImages:null}})
    expect(boundary.manual.mock.calls).toEqual([])
  })
  it('panel belongs to a different project -> rejects both select and cancel before any update',async()=>{
    boundary.panel.mockResolvedValue(null)
    for(const action of ['select','cancel'])await expect(call({panelId:'foreign',action,selectedImageUrl:'image.png'})).rejects.toThrow('NOT_FOUND')
    expect(boundary.panel.mock.calls[0][0].where).toEqual({id:'foreign',storyboard:{episode:{novelPromotionProject:{projectId:'project-1'}}}})
    expect(boundary.update.mock.calls).toEqual([])
    expect(boundary.manual.mock.calls).toEqual([])
  })
})
