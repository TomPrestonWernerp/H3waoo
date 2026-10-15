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
  })
})
