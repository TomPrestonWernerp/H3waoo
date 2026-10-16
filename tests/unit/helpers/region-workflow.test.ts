import { describe, expect, it } from 'vitest'
import { regionGraph, regionSchema } from '@/lib/local-production/region-workflow'

describe('local actor region isolation',()=>{
  it('one actor repair -> masks denoising and composites over original pixels, preserving the other actors and environment',()=>{
    const graph=regionGraph({base:'frame.png',identity:'actor.png',mask:'actor-mask.png',prompt:'Repair one actor',seed:42,width:544,height:960})
    expect(graph['11'].inputs.latent_image).toEqual(['region-latent',0])
    expect(graph['region-latent'].inputs).toEqual({samples:['15',0],mask:['region-mask-channel',0]})
    expect(graph['region-composite'].inputs).toEqual({destination:['14',0],source:['12',0],mask:['region-mask-channel',0],x:0,y:0,resize_source:false})
    expect(graph['13'].inputs.images).toEqual(['region-composite',0])
    expect(Object.values(graph).filter(node=>node.class_type==='LoadImage').map(node=>node.inputs.image)).toEqual(['frame.png','actor.png','actor-mask.png'])
    expect(graph['14'].inputs).toMatchObject({width:544,height:960})
    expect(Number(graph['9'].inputs.steps)-Number(graph['16'].inputs.step)).toBe(25)
  })
  it('invalid region -> refuses an edit extending outside the frame',()=>{
    expect(regionSchema.safeParse({name:'A',pose:'Standing',x:0.8,y:0,width:0.5,height:1}).success).toBe(false)
    expect(regionSchema.parse({name:'A',pose:'Standing',x:0,y:0,width:0.5,height:1}).width).toBe(0.5)
  })
})
