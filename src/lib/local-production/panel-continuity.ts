import { getSignedUrl } from '@/lib/cos'
import { getArtStylePrompt, PRIMARY_APPEARANCE_INDEX } from '@/lib/constants'
import { translatePanelFrame } from './panel-frame'
import sharp from 'sharp'
import { stripLabelBar } from '@/lib/workers/utils'
import { findCharacterByName, parseImageUrls, parsePanelCharacterReferences, resolveNovelData } from '@/lib/workers/handlers/image-task-handler-shared'

type Project = Awaited<ReturnType<typeof resolveNovelData>>
type Panel = { characters: string | null; location: string | null; description: string | null; srtSegment: string | null; shotType: string | null; sketchImageUrl: string | null;photographyRules?:string|null;actingNotes?:string|null }
export interface PanelReference { url: string; role: 'scene' | 'character' | 'composition' | 'continuity'; name: string; description: string; characterSheet?: boolean }

export async function preparePanelReference(reference: PanelReference): Promise<string> {
  if (reference.role === 'composition' || reference.role === 'continuity') return reference.url
  const clean = await stripLabelBar(reference.url)
  if (!reference.characterSheet) return clean
  // Generated character sheets have a defined left-third identity close-up.
  // Feed one face/outfit sample, not three repetitions of the same person.
  const bytes = Buffer.from(clean.split(',')[1], 'base64')
  const metadata = await sharp(bytes).metadata()
  if (!metadata.width || !metadata.height) throw new Error('角色参考图尺寸无效')
  const face = await sharp(bytes).extract({left:0,top:0,width:Math.floor(metadata.width/3),height:metadata.height}).png().toBuffer()
  return `data:image/png;base64,${face.toString('base64')}`
}

export function panelContinuityReferences(project: Project, panel: Panel): PanelReference[] {
  const references: PanelReference[] = []
  if (panel.location) {
    const scene = project.locations?.find((item) => item.name.trim().toLowerCase() === panel.location!.trim().toLowerCase())
    if (!scene) throw new Error(`分镜场景未绑定到资产库：${panel.location}`)
    const candidates = scene.images?.filter((item) => item.imageUrl) || []
    // An upload can be the only scene image without the UI setting isSelected.
    // A single usable image is unambiguous; several unselected images require a user choice.
    const selected = candidates.find((item) => item.isSelected) || (candidates.length === 1 ? candidates[0] : undefined)
    if (!selected?.imageUrl) throw new Error(`请先确认场景参考图：${scene.name}`)
    references.push({ url: getSignedUrl(selected.imageUrl), role: 'scene', name: scene.name, description: selected.description || '' })
  }
  const people = parsePanelCharacterReferences(panel.characters)
  if (new Set(people.map((item) => item.name)).size !== people.length) throw new Error('分镜中存在重复角色绑定，请先修正')
  for (const person of people) {
    const character = findCharacterByName(project.characters || [], person.name)
    if (!character) throw new Error(`分镜角色未绑定到资产库：${person.name}`)
    const appearance = person.appearance
      ? character.appearances?.find((item) => item.changeReason?.trim().toLowerCase() === person.appearance!.trim().toLowerCase())
      : character.appearances?.find((item) => item.appearanceIndex === PRIMARY_APPEARANCE_INDEX)
    if (!appearance) throw new Error(`找不到指定角色形象：${person.name} / ${person.appearance || '主形象'}`)
    const urls = parseImageUrls(appearance.imageUrls, 'characterAppearance.imageUrls')
    const selected = appearance.selectedIndex === null ? appearance.imageUrl : urls[appearance.selectedIndex]
    if (!selected) throw new Error(`请先确认角色参考图：${person.name}`)
    references.push({ url: getSignedUrl(selected), role: 'character', name: character.name, description: appearance.description || '', characterSheet: selected.startsWith('images/character-') && !selected.includes('-upload-') })
  }
  if (panel.sketchImageUrl) references.push({ url: getSignedUrl(panel.sketchImageUrl), role: 'composition', name: 'layout', description: '' })
  return references
}

export function composePanelPrompt(frame: string, references: PanelReference[], style: string): string {
  const people = references.filter((item) => item.role === 'character')
  const bindings = references.map((item, index) => item.role === 'scene'
    ? `Image ${index + 1} is the ONLY environment reference (${item.name}). Preserve its spatial layout, structural landmarks, terrain, materials, objects and any existing furniture, doors or windows; change only the requested viewing angle and story lighting. Do not add architectural features absent from the reference.`
    : item.role === 'character' ? `Image ${index + 1} defines ONE person, ${item.name}. Preserve face, age, hair, build and clothing. Multiple views on this sheet are the SAME person; show them ONCE, in the scene, not in a sheet.`
      : item.role === 'continuity' ? `Image ${index + 1} is the preceding frame in this same scene. Keep its established identities, clothing, lighting, room structure, materials and color style. Change only the specified pose and camera view; do not invent a new setting. Canonical character references take priority for identity.`
        : `Image ${index + 1} guides composition only; do not copy its people or style.`)
  return `Create one cinematic frame using the reference images.\n${bindings.join('\n')}\nVisible cast: exactly ${people.length} people, ${people.map((person) => person.name).join(', ') || 'none'}. Never duplicate, merge, swap or add people.\nFrame: ${frame}\nVisual style throughout this project: ${style}.\nOne camera view, one moment. No collage, inset, mirror duplicates, character sheet, captions, labels, watermark or text. Respect visibility, occlusion, physical support and spatial continuity.`
}

export async function localPanelPrompt(panel: Panel, references: PanelReference[], artStyle: string | null, customStyle?: string | null): Promise<string> {
  if (!artStyle && !customStyle?.trim()) throw new Error('请先设置项目画面风格')
  const people = references.filter((item) => item.role === 'character')
  const frame = await translatePanelFrame(panel, people.map(person => person.name))
  return composePanelPrompt(frame,references,customStyle?.trim() || getArtStylePrompt(artStyle!,'en'))
}
