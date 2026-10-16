import { describe, expect, it } from 'vitest'
import { enhanceH3Graph, h3Profile, H3_LMS, H3_X2_VAE } from '@/lib/local-production/h3-enhancement'
import type { ComfyGraph } from '@/lib/local-production/types'

function template(): ComfyGraph {
  const graph: ComfyGraph = Object.fromEntries(['127','136','123','124','125','119','122','121','129','130'].map(id => [id,{class_type:'original',inputs:{}}]))
  graph['129'].inputs.noise_seed=42
  graph['124'].inputs.steps=25
  graph['136'].inputs.vae=['119',0]
  graph['136'].inputs['ref_audios.ref_audio_0']=['220',0]
  graph['121'].inputs.samples=['125',0]
  graph['130'].inputs.audio=['121',0]
  return graph
}

describe('H3 speed and decode profiles', () => {
  it('standard quality -> preserves the exact existing graph without mutating it', () => {
    const source=template()
    expect(enhanceH3Graph(source,h3Profile(undefined))).toEqual(source)
    expect(()=>h3Profile('unknown')).toThrow('不支持')
  })
  it('SelfLift -> uses 18 low and 7 full resolution evaluations with explicit learned weights and untouched native audio', () => {
    const source=template(), graph=enhanceH3Graph(source,'local-selflift')
    expect(graph['125'].class_type).toBe('SelfLiftH3Sampler')
    expect(graph['125'].inputs).toMatchObject({transition_step:18,lowres_scale:0.5,cfg:1,rho:0,upscaler_model:H3_LMS,highres_tiling:false,seed:42})
    expect(graph['124'].inputs.steps).toBe(25)
    expect(graph['123'].inputs.sampler_name).toBe('euler')
    expect(graph['121']).toEqual(source['121'])
    expect(graph['136']).toEqual(source['136'])
    expect(graph['130']).toEqual(source['130'])
    expect(source['125'].class_type).toBe('original')
  })
  it.each(['local-x2','local-selflift-x2'] as const)('%s -> doubles video decode only, keeps reference VAE and native audio branch', profile => {
    const source=template(),graph=enhanceH3Graph(source,profile)
    expect(graph['h3-x2-vae'].inputs.vae_name).toBe(H3_X2_VAE)
    expect(graph['122'].class_type).toBe('WaooH3VAEDecode')
    expect(graph['122'].inputs).toEqual({samples:['125',0],vae:['h3-x2-vae',0],tile_size:256,tile_overlap:64})
    expect(graph['136'].inputs.vae).toEqual(['119',0])
    expect(graph['121']).toEqual(source['121'])
    expect(graph['130'].inputs.audio).toEqual(['121',0])
  })
  it('incomplete template -> reports the exact missing node rather than reverting to standard generation', () => {
    const source=template();delete source['122']
    expect(()=>enhanceH3Graph(source,'local-x2')).toThrow('node 122')
  })
})
