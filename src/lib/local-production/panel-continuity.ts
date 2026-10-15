import { getSignedUrl } from '@/lib/cos'
import { getArtStylePrompt, PRIMARY_APPEARANCE_INDEX } from '@/lib/constants'
import { localChatCompletion } from '@/lib/llm/local-completion'
import sharp from 'sharp'
import { stripLabelBar } from '@/lib/workers/utils'
import { findCharacterByName, parseImageUrls, parsePanelCharacterReferences, resolveNovelData } from '@/lib/workers/handlers/image-task-handler-shared'

type Project = Awaited<ReturnType<typeof resolveNovelData>>
type Panel = { characters: string | null; location: string | null; description: string | null; srtSegment: string | null; shotType: string | null; sketchImageUrl: string | null }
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
  return `Create one cinematic frame using the reference images.\n${bindings.join('\n')}\nVisible cast: exactly ${people.length} people, ${people.map((person) => person.name).join(', ') || 'none'}. Never duplicate, merge, swap or add people.\nFrame: ${frame}\nVisual style throughout this project: ${style}.\nOne camera view, one moment. No collage, inset, mirror duplicates, character sheet, captions, labels, watermark or text. Invisible events outside a closed door must stay invisible.`
}

export async function localPanelPrompt(panel: Panel, references: PanelReference[], artStyle: string | null, customStyle?: string | null): Promise<string> {
  if (!artStyle && !customStyle?.trim()) throw new Error('请先设置项目画面风格')
  const people = references.filter((item) => item.role === 'character')
  const ids = people.map((_, index) => `CHARACTER_${index + 1}`)
  const replaceNames = (text: string | null) => people.reduce((value, person, index) => value.split(person.name).join(ids[index]), text || '')
  const completion = await localChatCompletion('local::qwen3-8b-q4', [
    {role:'system',content:`Translate this storyboard into one frozen image. Return ONLY JSON {"camera":"English shot size and angle","lighting":"English lighting","subjects":[{"id":"CHARACTER_1","pose":"one English frozen pose and exact position"}]}. Include EXACTLY the supplied IDs, once each. NEVER describe any other person, zombie, creature, background event or architecture. The reference image defines all architecture. For each subject describe the final pose only, not a sequence: "standing at the closed door with one eye at the peephole", NOT "gets off bed, walks and looks outside". Everything outside a closed door is invisible. A door peephole is at adult eye height: looking through it requires standing upright, never lying on the floor. No walking/camera motion/action sequence. Use concise ENGLISH for every field. No Chinese except supplied IDs. Do not repeat ages or invent clothes: reference portraits define appearance. /no_think`},
    {role:'user',content:JSON.stringify({description:replaceNames(panel.description),shotType:panel.shotType,location:panel.location,visibleSubjects:ids})},
  ],0.1)
  const parsed=JSON.parse(completion.choices[0].message.content!) as {camera?:unknown;lighting?:unknown;subjects?:unknown}
  if(typeof parsed.camera!=='string'||typeof parsed.lighting!=='string'||!Array.isArray(parsed.subjects)) throw new Error('本地模型未返回有效单帧构图')
  const subjects=parsed.subjects as {id?:unknown;pose?:unknown}[]
  if(subjects.length!==ids.length||JSON.stringify(subjects.map(item=>item.id).sort())!==JSON.stringify([...ids].sort())
    ||subjects.some(item=>typeof item.pose!=='string'||item.pose.length>600)) throw new Error('本地分镜描述未保留准确角色名单，请检查分镜后重试')
  const poses=subjects.map(item=>{
    const index=ids.indexOf(String(item.id))
    return `${people[index].name}: ${item.pose}`
  })
  const lighting = /夜|night/i.test(panel.location || '') ? 'Nighttime, dim warm indoor light, no daylight' : parsed.lighting
  const frame=`${parsed.camera}. ${lighting}. ${poses.join('. ')}.`
  if((frame.match(/[a-zA-Z]+/g)||[]).length<8) throw new Error('本地模型未输出有效英文分镜描述，请重试，未提交不准确的生图任务')
  return composePanelPrompt(frame,references,customStyle?.trim() || getArtStylePrompt(artStyle!,'en'))
}
