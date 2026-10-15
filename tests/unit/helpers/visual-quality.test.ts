import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
const boundary=vi.hoisted(()=>({http:vi.fn()}))
vi.mock('@/lib/local-production/transport',()=>({fetchLocal:boundary.http}))
vi.mock('@/lib/cos',()=>({toFetchableUrl:(url:string)=>url}))
import { inspectLocalMedia } from '@/lib/local-production/visual-quality'
let root:string
let response:Record<string,unknown>
const image='data:image/png;base64,'+Buffer.from('actual boundary image bytes').toString('base64')
beforeEach(async()=>{
  vi.clearAllMocks()
  root=await mkdtemp(path.join(process.cwd(),'runtime/test-visual-quality-'))
  vi.stubEnv('LOCAL_PRODUCTION_ROOT',root)
  response={version:1,accepted:true,reports:[{visible_count:1,accepted:true,identity_checks:[{name:'林浩',status:'pass',reason:'外观一致'}],scene:'pass',style:'pass',physics:'pass',continuity:'not_applicable',issues:[],correction:''}]}
  boundary.http.mockImplementation(async(url:string)=>{
    if(url.endsWith('/queue'))return Response.json({queue_running:[],queue_pending:[]})
    if(url.endsWith('/visual-check'))return Response.json(response)
    if(url.endsWith('/activate'))return Response.json({stage:'idle'})
    throw new Error(url)
  })
})
afterEach(()=>vi.unstubAllEnvs())
const input=()=>({source:image,kind:'image' as const,references:[{url:image,role:'character' as const,name:'林浩',description:'固定的年轻学生'}],expectation:'One student standing at a closed door',taskId:'task-1',checkpoint:async()=>{}})
describe('visual quality gate transport and decisions',()=>{
  it('accepted inspection -> materializes real bytes, submits canonical identities and persists its report',async()=>{
    const result=await inspectLocalMedia(input())
    const call=boundary.http.mock.calls.find(([url])=>url.endsWith('/visual-check'))!
    const body=JSON.parse(call[1].body)
    expect(body.expected_names).toEqual(['林浩'])
    expect(await readFile(body.source)).toEqual(Buffer.from('actual boundary image bytes'))
    expect(body.references[0]).toMatchObject({name:'林浩',role:'character'})
    expect(result.accepted).toBe(true)
    const dirs=await readdir(path.join(root,'visual-inspections','task-1'))
    const saved=JSON.parse(await readFile(path.join(root,'visual-inspections','task-1',dirs[0],'inspection.json'),'utf8'))
    expect(saved.expectedNames).toEqual(['林浩'])
    expect(saved.reports[0].physics).toBe('pass')
  })
  it('uncertain physical logic -> returns rejection and retains the diagnostic instead of approving the picture',async()=>{
    response={...response,accepted:false,reports:[{visible_count:1,accepted:false,identity_checks:[{name:'林浩',status:'pass',reason:'外观一致'}],scene:'pass',style:'pass',physics:'uncertain',continuity:'not_applicable',issues:['疑似悬空'],correction:'Stand firmly on the floor'}]}
    const result=await inspectLocalMedia(input())
    expect(result.accepted).toBe(false)
    expect(result.reports[0].issues).toEqual(['疑似悬空'])
  })
  it('native response asserts pass but reports a missing character -> rejects the contradictory result',async()=>{
    response={version:1,accepted:true,reports:[{visible_count:0,accepted:true,identity_checks:[{name:'林浩',status:'pass',reason:'match'}],scene:'pass',style:'pass',physics:'pass',continuity:'not_applicable',issues:[],correction:''}]}
    await expect(inspectLocalMedia(input())).rejects.toThrow('结果矛盾')
  })
  it('native response omitted the identity -> does not silently pass an unchecked character',async()=>{
    response={version:1,accepted:true,reports:[{visible_count:1,accepted:true,identity_checks:[],scene:'pass',style:'pass',physics:'pass',continuity:'not_applicable',issues:[],correction:''}]}
    await expect(inspectLocalMedia(input())).rejects.toThrow('遗漏角色')
  })
})
