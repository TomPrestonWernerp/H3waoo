import { createHash } from 'node:crypto'
import type { LocalPlan } from './types'

const VOICES = ['Vivian', 'Serena', 'Uncle_Fu', 'Dylan', 'Eric', 'Ryan', 'Aiden', 'Ono_Anna', 'Sohee']
export { VOICES }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Plan must contain JSON objects')
  return value as Record<string, unknown>
}
function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 12000) throw new Error(`Invalid plan field: ${field}`)
  return value.trim()
}
function id(value: unknown): string {
  const result = text(value, 'id')
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(result)) throw new Error('Plan identifiers must use letters, numbers, underscores or hyphens')
  return result
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) throw new Error(`Plan list must contain 1-${max} items`)
  return value
}
function reference(value: unknown): { reference?: string } {
  if (value === undefined) return {}
  return { reference: text(value, 'reference') }
}
export function validatePlan(input: unknown): LocalPlan {
  const value = record(input)
  const characters = list(value.characters, 8).map((item) => {
    const c = record(item)
    const voice = text(c.voice, 'voice')
    if (!VOICES.includes(voice)) throw new Error(`Unsupported local voice: ${voice}`)
    return { id: id(c.id), name: text(c.name, 'name'), description: text(c.description, 'description'), voice, ...reference(c.reference) }
  })
  const locations = list(value.locations, 8).map((item) => {
    const l = record(item)
    return { id: id(l.id), name: text(l.name, 'name'), description: text(l.description, 'description'), ...reference(l.reference) }
  })
  for (const entries of [characters, locations]) if (new Set(entries.map((item) => item.id)).size !== entries.length) throw new Error('Duplicate plan identifier')
  const shots = list(value.shots, 60).map((item) => {
    const s = record(item)
    if (!Array.isArray(s.characterIds) || s.characterIds.length > 3) throw new Error('Each shot supports at most three characters')
    const characterIds = s.characterIds.map(id)
    const locationId = id(s.locationId)
    const speakerId = id(s.speakerId)
    if (!locations.some((l) => l.id === locationId) || !characters.some((c) => c.id === speakerId)
      || characterIds.some((c) => !characters.some((item) => item.id === c))) throw new Error('Shot references an unknown character or location')
    if (typeof s.duration !== 'number' || !Number.isFinite(s.duration) || s.duration < 2 || s.duration > 10) throw new Error('Shot duration must be between 2 and 10 seconds')
    return {
      id: id(s.id), characterIds, locationId, speakerId, duration: s.duration,
      description: text(s.description, 'description'), imagePrompt: text(s.imagePrompt, 'imagePrompt'),
      videoPrompt: text(s.videoPrompt, 'videoPrompt'), narration: text(s.narration, 'narration'),
      ...(s.motionReference === undefined ? {} : { motionReference: text(s.motionReference, 'motionReference') }),
      ...(s.imageReference === undefined ? {} : { imageReference: text(s.imageReference, 'imageReference') }),
    }
  })
  if (new Set(shots.map((shot) => shot.id)).size !== shots.length) throw new Error('Duplicate shot identifier')
  return { title: text(value.title, 'title'), style: text(value.style, 'style'), characters, locations, shots }
}

export function planHash(plan: LocalPlan, quality: string): string {
  return createHash('sha256').update(JSON.stringify({ plan, quality, workflowVersion: 1 })).digest('hex').slice(0, 16)
}

export function scriptMessages(novel: string, shotCount: number, style: string) {
  if (!novel.trim() || novel.length > 18000) throw new Error('Process 1-18000 characters per episode; split longer chapters first')
  if (!Number.isInteger(shotCount) || shotCount < 1 || shotCount > 60) throw new Error('Shot count must be between 1 and 60')
  return [
    { role: 'system', content: `You adapt Chinese novels into short comic-film storyboards. Output ONLY one valid JSON object, no markdown or reasoning. Preserve the source facts and character identities. Produce exactly ${shotCount} shots. Reuse the same character/location IDs across shots. Use concise English visual descriptions for imagePrompt, videoPrompt, descriptions and style; use Chinese names, title and narration. Every narration must be under 25 Chinese characters so it fits a 2-10 second shot. Do not write dialogue inside videoPrompt; voiceover is generated separately. Style: ${style}. Schema: {"title":"...","style":"...","characters":[{"id":"c1","name":"...","description":"face, hair, fixed outfit, proportions","voice":"Vivian"}],"locations":[{"id":"l1","name":"...","description":"..."}],"shots":[{"id":"s1","characterIds":["c1"],"locationId":"l1","description":"...","imagePrompt":"...","videoPrompt":"single continuous action and camera move","narration":"...","speakerId":"c1","duration":5}]}. Allowed voices: ${VOICES.join(', ')}. At most three characters in one shot. /no_think` },
    { role: 'user', content: novel },
  ]
}
