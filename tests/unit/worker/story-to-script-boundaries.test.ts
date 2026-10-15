import { describe, expect, it, vi } from 'vitest'
import { runStoryToScriptOrchestrator, type StoryToScriptStepMeta } from '@/lib/novel-promotion/story-to-script/orchestrator'

const source = '林浩走到门前。\n陈默让大家堵门。\n阿杰看向窗外。'
const repaired = [{ end_segment: 1, summary: '门前' }, { end_segment: 3, summary: '堵门与观察' }]

function scenario(responses: string[]) {
  const splitPrompts: string[] = []
  const screenplayPrompts: string[] = []
  const runStep = vi.fn(async (_meta: StoryToScriptStepMeta, prompt: string, action: string) => {
    if (action === 'analyze_characters') return { text: '{"characters":[]}', reasoning: '' }
    if (action === 'analyze_locations') return { text: '{"locations":[]}', reasoning: '' }
    if (action === 'split_clips') {
      splitPrompts.push(prompt)
      return { text: responses[Math.min(splitPrompts.length - 1, responses.length - 1)], reasoning: '' }
    }
    screenplayPrompts.push(prompt)
    return { text: '{"scenes":[{"id":1}]}', reasoning: '' }
  })
  return {
    splitPrompts, screenplayPrompts,
    run: () => runStoryToScriptOrchestrator({
      content: source, baseCharacters: [], baseLocations: [], baseCharacterIntroductions: [],
      promptTemplates: {
        characterPromptTemplate: '{input}', locationPromptTemplate: '{input}',
        clipPromptTemplate: '{input}', screenplayPromptTemplate: '{clip_content}',
      }, runStep,
    }),
  }
}

describe('story-to-script numbered boundary validation', () => {
  it('overlapping cut IDs -> corrective retry identifies conflict and passes complete original text to screenplays', async () => {
    const test = scenario([JSON.stringify([{ end_segment: 2 }, { end_segment: 2 }]), JSON.stringify(repaired)])
    const result = await test.run()
    expect(test.splitPrompts).toHaveLength(2)
    expect(test.splitPrompts[0]).toContain('[1] "林浩走到门前。"')
    expect(test.splitPrompts[0]).toContain('[3] "阿杰看向窗外。"')
    expect(test.splitPrompts[1]).toContain('"reason":"invalid_or_overlapping_end_segment"')
    expect(test.splitPrompts[1]).toContain('"clipId":"clip_2"')
    expect(test.splitPrompts[1]).toContain('"minimumEnd":3')
    expect(result.clipList.map(clip => clip.content)).toEqual(['林浩走到门前。\n', '陈默让大家堵门。\n阿杰看向窗外。'])
    expect(result.clipList.map(clip => clip.content).join('')).toBe(source)
    expect(test.screenplayPrompts).toEqual(result.clipList.map(clip => clip.content))
  })
  it('both attempts have invalid cut IDs -> fails without sending partial story to screenplay conversion', async () => {
    const test = scenario([JSON.stringify([{ end_segment: 99 }])])
    await expect(test.run()).rejects.toThrow('invalid_or_overlapping_end_segment')
    expect(test.splitPrompts).toHaveLength(2)
    expect(test.screenplayPrompts).toEqual([])
  })
  it('empty clip array -> feedback identifies empty output before retry accepts real source cuts', async () => {
    const test = scenario(['[]', JSON.stringify(repaired)])
    const result = await test.run()
    expect(test.splitPrompts[1]).toContain('"reason":"empty_clips"')
    expect(result.clipList.map(clip => clip.content).join('')).toBe(source)
  })
  it('last cut omits source ending -> rejects incomplete output and requests final source ID', async () => {
    const test = scenario([JSON.stringify([{ end_segment: 2 }]), JSON.stringify(repaired)])
    const result = await test.run()
    expect(test.splitPrompts[1]).toContain('"reason":"uncovered_source_tail"')
    expect(test.splitPrompts[1]).toContain('"requiredFinalEnd":3')
    expect(result.clipList.map(clip => clip.content).join('')).toBe(source)
  })
})
