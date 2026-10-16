import { describe, expect, it } from 'vitest'
import { validatePlan, planHash, scriptMessages } from '@/lib/local-production/plan'
import { imageGraph, h3Graph } from '@/lib/local-production/workflows'
import { resolveInside } from '@/lib/local-production/config'
import type { ComfyGraph } from '@/lib/local-production/types'
import { samplePlan } from '../../helpers/fakes/local-production'

describe('local storyboard contracts', () => {
  it('valid plan -> preserves character references and exact narration', () => {
    const plan = samplePlan(); plan.characters[0].reference = 'references/face.png'
    expect(validatePlan(plan).characters[0].reference).toBe('references/face.png')
    expect(validatePlan(plan).shots[0].narration).toBe('小林终于等到了这封信。')
  })
  it('unknown character reference -> rejects the plan before generation', () => {
    const plan = samplePlan(); plan.shots[0].characterIds = ['missing']
    expect(() => validatePlan(plan)).toThrow('unknown character')
  })
  it('NaN duration or unsupported voice -> rejects invalid generation inputs', () => {
    const plan = samplePlan(); plan.shots[0].duration = Number.NaN
    expect(() => validatePlan(plan)).toThrow('duration')
    plan.shots[0].duration = 5; plan.characters[0].voice = 'unknown'
    expect(() => validatePlan(plan)).toThrow('voice')
  })
  it('different narration or quality -> creates separate resumable output versions', () => {
    const plan = samplePlan(); const hash = planHash(plan, 'quality')
    expect(planHash(plan, 'preview')).not.toBe(hash)
    plan.shots[0].narration = '另一个版本'
    expect(planHash(plan, 'quality')).not.toBe(hash)
  })
  it('oversized source novel -> requires explicit chapter splitting', () => {
    expect(() => scriptMessages('字'.repeat(18001), 3, 'comic')).toThrow('18000')
  })
  it('path traversal -> refuses to read outside episode storage', () => {
    expect(() => resolveInside('D:/data/episode', '../../secret')).toThrow('inside')
  })
})

describe('ComfyUI workflow binding', () => {
  it('scene layout anchor -> encodes the real room as starting latent and retains 25 sampling steps', () => {
    const graph=imageGraph('one student in the same room',['room.png','student.png'],42,'quality',0)
    expect(graph['14'].inputs).toEqual({image:['20',0],upscale_method:'lanczos',width:960,height:544,crop:'center'})
    expect(graph['15'].inputs.pixels).toEqual(['14',0])
    expect(graph['11'].inputs.latent_image).toEqual(['15',0])
    expect(graph['11'].inputs.sigmas).toEqual(['16',1])
    expect(Number(graph['9'].inputs.steps)-Number(graph['16'].inputs.step)).toBe(25)
  })
  it.each([1, 4, 7, 12])('dynamic %i image references -> connects every branch without dropping a character or exceeding the pixel budget', (count) => {
    const names=Array.from({length:count},(_,index)=>`ref-${index}.png`)
    const graph=imageGraph('complete visible cast',names,42,'quality')
    expect(Object.values(graph).filter((node)=>node.class_type==='LoadImage').map((node)=>node.inputs.image)).toEqual(names)
    const pixels=Object.values(graph).filter((node)=>node.class_type==='ImageScaleToTotalPixels').reduce((sum,node)=>sum+Number(node.inputs.megapixels),0)
    expect(pixels).toBeLessThanOrEqual(2.000001)
    const last=20+(count-1)*5
    expect(graph['10'].inputs.positive).toEqual([String(last+3),0])
    expect(graph['10'].inputs.negative).toEqual([String(last+4),0])
  })
  it('four character references and a scene -> retains every reference and bounds total conditioning pixels', () => {
    const graph = imageGraph('four distinct students in the same room', ['scene.png', 'lin.png', 'chen.png', 'pang.png', 'jie.png'], 42, 'quality')
    expect(graph['40'].inputs.image).toBe('jie.png')
    expect(graph['41'].inputs.megapixels).toBe(0.4)
    expect(graph['10'].inputs.positive).toEqual(['43', 0])
    expect(graph['10'].inputs.negative).toEqual(['44', 0])
    expect(graph['9'].inputs.steps).toBe(25)
  })
  it('two speakers in chronological order -> binds separate timbres to stable speaker IDs and keeps sample words out of target dialogue', () => {
    const template: ComfyGraph = Object.fromEntries(['136','137','129','124','92','130'].map((key) => [key, { class_type: key === '136' ? 'MiniMaxH3ReferenceToVideo' : 'test', inputs: {} }]))
    template['130'].inputs.audio = ['121', 0]
    const graph = h3Graph(template, samplePlan().shots[0], ['shot.png'], undefined, 5, 'quality', 42,
      { speakers: [{name:'林浩'}, {name:'陈默'}], lines: [{speaker:'陈默',text:'别出声。'}, {speaker:'林浩',text:'我去看看。'}] },
      [{name:'林浩',file:'lin.wav'}, {name:'陈默',file:'chen.wav'}])
    expect(graph['136'].inputs.prompt).toContain('<Audio 1> is the voice-timbre reference for <Subject 2> (S2)')
    expect(graph['136'].inputs.prompt).toContain('<Subject 1> (S1) says using the voice timbre of <Audio 2>, <d>[Chinese] 别出声。</d>')
    expect(graph['136'].inputs['ref_audios.ref_audio_1']).toEqual(['221', 0])
    expect(graph['221'].inputs).toEqual({audio:'chen.wav'})
    expect(graph['130'].inputs.audio).toEqual(['121', 0])
    expect(graph['136'].inputs.prompt).not.toContain('No speech')
  })
  it('two image references -> connects both positive and negative conditioning chains', () => {
    const graph = imageGraph('comic', ['face.png', 'room.png'], 42, 'quality')
    expect(graph['20'].inputs.image).toBe('face.png')
    expect(graph['25'].inputs.image).toBe('room.png')
    expect(graph['10'].inputs.positive).toEqual(['28', 0])
    expect(graph['10'].inputs.negative).toEqual(['29', 0])
    expect(graph['9'].inputs).toEqual({ steps: 25, width: 960, height: 544 })
  })
  it('H3 without motion reference -> removes demo assets and retains native audio graph', () => {
    const template: ComfyGraph = Object.fromEntries(['136','137','147','149','129','124','92','130'].map((key) => [key, { class_type: key === '136' ? 'MiniMaxH3ReferenceToVideo' : 'test', inputs: {} }]))
    template['130'].inputs.audio = ['121', 0]
    const graph = h3Graph(template, samplePlan().shots[0], ['shot.png'], undefined, 5, 'quality', 42)
    expect(graph['136'].inputs.length).toBe(120)
    expect(graph['136'].inputs['ref_images.ref_image_0']).toEqual(['200', 0])
    expect(graph['147']).toBeUndefined()
    expect(graph['130'].inputs.audio).toEqual(['121', 0])
    expect(graph['124'].inputs.steps).toBe(25)
    expect(template['147']).toBeDefined()
    expect(graph['136'].inputs.prompt).toContain('No dialogue, narration, singing or intelligible speech')
    expect(graph['136'].inputs.prompt).not.toContain('comic-film')
    expect(graph['136'].inputs.prompt).not.toContain('specified dialogue')
  })
  it('explicit video framing, camera move, photography and acting -> all appear in the actual H3 conditioning input',()=>{
    const template:ComfyGraph=Object.fromEntries(['136','137','129','124','92'].map(id=>[id,{class_type:id==='136'?'MiniMaxH3ReferenceToVideo':'test',inputs:{}}]))
    const shot={...samplePlan().shots[0],shotType:'平视近景',cameraMove:'微微摇晃',photographyRules:'{"color_tone":"cool green"}',actingNotes:'[{"name":"A","acting":"worried"}]'}
    const graph=h3Graph(template,shot,['confirmed.png'],undefined,5,'quality',42)
    const prompt=String(graph['136'].inputs.prompt)
    expect(prompt).toContain('frame the subject from the chest upward')
    expect(prompt).toContain('Subtle handheld camera sway')
    expect(prompt).toContain('"color_tone":"cool green"')
    expect(prompt).toContain('"acting":"worried"')
  })
})
