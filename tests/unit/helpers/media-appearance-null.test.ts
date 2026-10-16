import {describe,it,expect,vi} from 'vitest'
vi.mock('@/lib/media/service',()=>({resolveMediaRef:vi.fn(async()=>null),resolveMediaRefFromLegacyValue:vi.fn(async()=>null)}))
import {attachMediaFieldsToProject} from '@/lib/media/attach'

describe('project appearance media loading',()=>{
  it('fresh appearance with SQL-null current and previous arrays -> project loads without inventing history or losing its character',async()=>{
    const result=await attachMediaFieldsToProject({characters:[{id:'character-1',name:'Actor',appearances:[{id:'appearance-1',imageUrl:null,imageUrls:null,previousImageUrl:null,previousImageUrls:null}]}]})
    expect(result.characters).toHaveLength(1)
    expect(result.characters[0].appearances[0]).toMatchObject({id:'appearance-1',imageUrl:null,imageUrls:[],previousImageUrl:null,previousImageUrls:[]})
  })
  it('corrupted previous image JSON -> project still reports the exact corrupt field instead of discarding the history',async()=>{
    await expect(attachMediaFieldsToProject({characters:[{appearances:[{imageUrls:'[]',previousImageUrls:'broken'}]}]})).rejects.toThrow('appearance.previousImageUrls must be valid JSON')
  })
})
