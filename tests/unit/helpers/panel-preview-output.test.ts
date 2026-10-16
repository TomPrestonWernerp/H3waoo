import {describe,it,expect,vi} from 'vitest'
const boundary=vi.hoisted(()=>({panel:vi.fn()}))
vi.mock('@/lib/prisma',()=>({prisma:{novelPromotionPanel:{findUnique:boundary.panel}}}))
import {hasPanelImageOutput} from '@/lib/task/has-output'
describe('panel preview output detection',()=>{
  it('real candidate exists without a confirmed image -> task has a visible output',async()=>{
    boundary.panel.mockResolvedValue({imageUrl:null,imageMediaId:null,candidateImages:'["PENDING:next","images/preview.png"]'})
    expect(await hasPanelImageOutput('p1')).toBe(true)
    expect(boundary.panel.mock.calls.at(-1)?.[0]).toEqual({where:{id:'p1'},select:{imageUrl:true,imageMediaId:true,candidateImages:true}})
  })
  it('only placeholders exist -> does not claim an image was generated',async()=>{
    boundary.panel.mockResolvedValue({imageUrl:null,imageMediaId:null,candidateImages:'["PENDING:first"]'})
    expect(await hasPanelImageOutput('p1')).toBe(false)
  })
})
