import { localChatCompletion } from '@/lib/llm/local-completion'
import { z } from 'zod'
import { framingConstraint } from './shot-controls'

const english = (field: string, maximum: number) => z.string().trim().min(1).max(maximum)
  .regex(/^[\x20-\x7e]+$/, `${field} must contain English ASCII text`)
  .regex(/[A-Za-z]/, `${field} must contain English words`)

const frameSchema = z.object({
  camera: english('camera', 200),
  lighting: english('lighting', 200),
  subjects: z.array(z.object({ id: z.string(), pose: english('pose', 600) })),
})

export async function translatePanelFrame(panel: { description: string | null; shotType: string | null; location: string | null;photographyRules?:string|null;actingNotes?:string|null }, names: string[]): Promise<string> {
  const ids = names.map((_, index) => `CHARACTER_${index + 1}`)
  const field = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength, pattern: '^[ -~]+$' })
  const jsonSchema = {
    type: 'object', additionalProperties: false, required: ['camera', 'lighting', 'subjects'],
    properties: {
      camera: field(200), lighting: field(200),
      subjects: { type: 'array', minItems: ids.length, maxItems: ids.length, items: {
        type: 'object', additionalProperties: false, required: ['id', 'pose'],
        properties: { id: ids.length ? { type: 'string', enum: ids } : { type: 'string' }, pose: field(600) },
      } },
    },
  }
  const replacements = names.map((name, index) => ({ name, id: ids[index] })).sort((a, b) => b.name.length - a.name.length)
  const description = replacements.reduce((value, person) => value.split(person.name).join(person.id), panel.description || '')
  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
    { role: 'system', content: 'Translate this storyboard into ONE frozen cinematic frame. Return JSON with camera, lighting and subjects [{id,pose}]. Every descriptive value must be concise ENGLISH. Include EXACTLY the supplied IDs once each. Describe each final frozen pose and position, never an action sequence. Do not invent people, ages, clothes, architecture or events outside the visible frame: canonical references define appearance and environment. Respect gravity, support, scale, visibility and occlusion. Derive lighting and physical interaction from this specific shot and environment; never assume an indoor location, particular furniture or time of day. No camera motion. A heard sound alone is not visible; describe the specified people reacting. /no_think' },
    { role: 'user', content: JSON.stringify({ description, shotType: panel.shotType, location: panel.location, visibleSubjects: ids,
      photographyRules:panel.photographyRules?JSON.parse(panel.photographyRules) as unknown:undefined,
      actingNotes:panel.actingNotes?JSON.parse(panel.actingNotes) as unknown:undefined }) },
  ]
  let failure = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    // The same local model repairs its response; no unvalidated text is sent to Flux.
    const completion = await localChatCompletion('local::qwen3-8b-q4', messages, 0.1, { jsonSchema, maxTokens: 4096 })
    const raw = completion.choices[0]?.message.content || ''
    try {
      const parsed = frameSchema.parse(JSON.parse(raw))
      const actual = parsed.subjects.map(item => item.id).sort()
      if (JSON.stringify(actual) !== JSON.stringify([...ids].sort())) throw new Error('未保留准确角色名单；subjects must include exactly: ' + ids.join(', '))
      const poses = parsed.subjects.map(item => `${names[ids.indexOf(item.id)]}: ${item.pose}`)
      const framing=framingConstraint(panel.shotType)
      return `${framing?`Required shot framing: ${framing}. `:''}${parsed.camera}. ${parsed.lighting}. ${poses.join('. ')}.`
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
      messages.push({ role: 'assistant', content: raw }, { role: 'user', content: `Correct the invalid response and return the full JSON again. Validation: ${failure.slice(0, 1200)}. Translate camera, lighting and every pose into English, without Chinese characters. Required IDs, once each: ${ids.join(', ')}. Preserve the original shot intent; do not add people or change the room.` })
    }
  }
  throw new Error(`本地分镜英文转换两次未通过，未提交生图任务：${failure.slice(0, 500)}`)
}
