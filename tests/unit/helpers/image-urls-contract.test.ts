import {describe,it,expect} from 'vitest'
import {decodeImageUrlsFromDb} from '@/lib/contracts/image-urls-contract'

describe('nullable database image arrays',()=>{
  it('new appearance has no image history -> decodes SQL null as an empty history',()=>{
    expect(decodeImageUrlsFromDb(null,'appearance.previousImageUrls')).toEqual([])
  })
  it('existing image history -> preserves every stored URL in order',()=>{
    expect(decodeImageUrlsFromDb('["images/a.png","images/b.png"]')).toEqual(['images/a.png','images/b.png'])
  })
  it.each([undefined,'','null','{}','["images/a.png",4]'])('missing or malformed value %s -> remains an explicit error',value=>{
    expect(()=>decodeImageUrlsFromDb(value)).toThrow()
  })
})
