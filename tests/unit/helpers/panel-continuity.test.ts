import { beforeEach, describe, expect, it, vi } from 'vitest'
const boundary = vi.hoisted(() => ({ chat: vi.fn(), strip: vi.fn() }))
vi.mock('@/lib/workers/utils',()=>({stripLabelBar:boundary.strip}))
import sharp from 'sharp'
vi.mock('@/lib/llm/local-completion', () => ({ localChatCompletion: boundary.chat }))
vi.mock('@/lib/cos', () => ({ getSignedUrl: (key: string) => `/api/files/${key}` }))
import { panelContinuityReferences, localPanelPrompt, preparePanelReference } from '@/lib/local-production/panel-continuity'

function fixture() {
  return { characters: ['林浩', '陈默', '胖子', '阿杰'].map((name, index) => ({ name, appearances: [{ appearanceIndex: 0, changeReason: '初始形象', description: `${name}的固定外观`, imageUrls: JSON.stringify([`people/${index}.png`]), imageUrl: `people/${index}.png`, selectedIndex: 0 }] })), locations: [{ name: '318寝室_夜', images: [{ isSelected: true, imageUrl: 'scene/dorm.png', description: '四张上床下桌，阳台在东侧，门在西侧，夜间台灯' }] }] }
}
const panel = { characters: JSON.stringify(['林浩','陈默','胖子','阿杰']), location: '318寝室_夜', description: '四人同时停下动作望向门口', srtSegment: '门外传来抓挠声，四人同时僵住。', shotType: '全景', sketchImageUrl: null }
beforeEach(() => vi.clearAllMocks())
describe('local storyboard continuity', () => {
  it('four people plus one scene -> binds all five references by role and renders each sheet as one person', async () => {
    const refs = panelContinuityReferences(fixture(), panel)
    expect(refs.map((ref) => ref.url)).toEqual(['/api/files/scene/dorm.png', ...[0,1,2,3].map((index) => `/api/files/people/${index}.png`)])
    boundary.chat.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({camera:'Wide shot of the closed door',lighting:'Dim warm light at night',subjects:['on the upper bunk','at the desk','on his bed','beside the balcony'].map((pose,i)=>({id:`CHARACTER_${i+1}`,pose}))}) } }] })
    const prompt = await localPanelPrompt(panel, refs, 'realistic')
    expect(prompt).toContain('Image 1 is the ONLY environment reference (318寝室_夜)')
    expect(prompt).toContain('Image 5 defines ONE person, 阿杰')
    expect(prompt).toContain('Visible cast: exactly 4 people')
    expect(prompt).toContain('Multiple views on this sheet are the SAME person')
    expect(prompt).toContain('closed door')
    expect(JSON.parse(boundary.chat.mock.calls[0][1][1].content).visibleSubjects).toEqual(['CHARACTER_1','CHARACTER_2','CHARACTER_3','CHARACTER_4'])
  })
  it('generated multi-view character sheet -> sends only the single identity portrait, not duplicated views', async () => {
    const raw=await sharp({create:{width:90,height:60,channels:3,background:'#ff0000'}}).png().toBuffer()
    boundary.strip.mockResolvedValue('data:image/png;base64,'+raw.toString('base64'))
    const result=await preparePanelReference({url:'/api/files/images/character-demo.png',role:'character',name:'甲',description:'',characterSheet:true})
    const image=sharp(Buffer.from(result.split(',')[1],'base64'))
    expect(await image.metadata()).toMatchObject({width:30,height:60,format:'png'})
    expect(boundary.strip.mock.calls[0]).toEqual(['/api/files/images/character-demo.png'])
  })
  it('uploaded single-view reference -> keeps full identity image instead of assuming a character sheet', async () => {
    boundary.strip.mockResolvedValue('data:image/jpeg;base64,YWJj')
    expect(await preparePanelReference({url:'/uploaded.jpg',role:'character',name:'甲',description:''})).toBe('data:image/jpeg;base64,YWJj')
  })
  it('named appearance is missing -> fails instead of silently taking another character outfit', () => {
    expect(() => panelContinuityReferences(fixture(), {...panel,characters:JSON.stringify([{name:'林浩',appearance:'雨衣'}])})).toThrow('找不到指定角色形象')
  })
  it('scene has no confirmed reference -> refuses to substitute a different or unselected room', () => {
    const project=fixture();project.locations[0].images[0].isSelected=false
    project.locations[0].images.push({isSelected:false,imageUrl:'scene/other.png',description:'另一间寝室'})
    expect(() => panelContinuityReferences(project,panel)).toThrow('请先确认场景参考图')
  })
  it('translation drops a cast member -> reports the mismatch before running an image model', async () => {
    boundary.chat.mockResolvedValue({choices:[{message:{content:JSON.stringify({camera:'Wide shot',lighting:'Night',subjects:[{id:'CHARACTER_1',pose:'standing at the door'}]})}}]})
    await expect(localPanelPrompt(panel,panelContinuityReferences(fixture(),panel),'realistic')).rejects.toThrow('未保留准确角色名单')
  })
  it('custom project style is retained instead of replaced by a built-in style', async () => {
    boundary.chat.mockResolvedValue({choices:[{message:{content:JSON.stringify({camera:'Medium shot from the door',lighting:'Night',subjects:[{id:'CHARACTER_1',pose:'standing upright inside the closed door'}]})}}]})
    const single={...panel,characters:JSON.stringify(['林浩'])}
    const prompt=await localPanelPrompt(single,panelContinuityReferences(fixture(),single),'realistic','Muted green film stock, soft shadows, fixed blue wardrobe')
    expect(prompt).toContain('Visual style throughout this project: Muted green film stock, soft shadows, fixed blue wardrobe.')
    expect(prompt).toContain('Night.')
  })
  it('outdoor daylight shot -> preserves its actual lighting and custom style without adding room, door or night assumptions', async()=>{
    const outdoor={...panel,location:'山坡',characters:'["林浩"]',description:'站在晴天山坡上',srtSegment:'站在晴天山坡上'}
    const project={...fixture(),locations:[{name:'山坡',images:[{isSelected:true,imageUrl:'scene/hill.png',description:'白昼，晴天，开阔山坡'}]}]}
    boundary.chat.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'Wide shot of an open hillside',lighting:'Bright daylight under a clear sky',subjects:[{id:'CHARACTER_1',pose:'Standing with both feet on the slope'}]})}}]})
    const prompt=await localPanelPrompt(outdoor,panelContinuityReferences(project,outdoor),'realistic','Watercolor painting')
    expect(prompt).toContain('Bright daylight under a clear sky')
    expect(prompt).toContain('Watercolor painting')
    expect(prompt).not.toMatch(/closed door|warm indoor|at night/i)
  })
  it('editable photography and acting directives -> reach local translation instead of disappearing in the local model branch',async()=>{
    const single={...panel,characters:'["林浩"]',photographyRules:JSON.stringify({lighting:{direction:'left',quality:'soft'},depth_of_field:'shallow'}),actingNotes:JSON.stringify([{name:'林浩',acting:'紧张地咬住嘴唇'}])}
    boundary.chat.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'Close shot with shallow depth of field',lighting:'Soft light from the left',subjects:[{id:'CHARACTER_1',pose:'Biting his lower lip nervously'}]})}}]})
    await localPanelPrompt(single,panelContinuityReferences(fixture(),single),'realistic')
    const input=JSON.parse(boundary.chat.mock.calls[0][1][1].content)
    expect(input.photographyRules).toEqual({lighting:{direction:'left',quality:'soft'},depth_of_field:'shallow'})
    expect(input.actingNotes).toEqual([{name:'林浩',acting:'紧张地咬住嘴唇'}])
  })
  it('Chinese-only camera and poses -> requests a corrected translation instead of failing the image task immediately', async () => {
    const subjects=['林浩','陈默','胖子','阿杰'].map((_,i)=>({id:`CHARACTER_${i+1}`,pose:'原地站稳，望向房门'}))
    boundary.chat.mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'中景',lighting:'夜间',subjects})}}]})
      .mockResolvedValueOnce({choices:[{message:{content:JSON.stringify({camera:'Wide shot',lighting:'Night',subjects:subjects.map(item=>({...item,pose:'standing still and looking at the closed door'}))})}}]})
    const result=await localPanelPrompt(panel,panelContinuityReferences(fixture(),panel),'realistic')
    expect(boundary.chat.mock.calls).toHaveLength(2)
    expect(result).toContain('林浩: standing still and looking at the closed door')
    expect(result).toContain('Visible cast: exactly 4 people')
    expect(boundary.chat.mock.calls[1][1].at(-1).content).toContain('camera')
    expect(boundary.chat.mock.calls[0][3].jsonSchema.properties.subjects.minItems).toBe(4)
  })
  it('short valid English fields -> accepts real translation without the arbitrary eight-word threshold', async () => {
    const single={...panel,location:'室内',characters:JSON.stringify(['林浩'])}
    const refs=panelContinuityReferences(fixture(),{...single,location:panel.location})
    boundary.chat.mockResolvedValue({choices:[{message:{content:JSON.stringify({camera:'Close-up',lighting:'Dim',subjects:[{id:'CHARACTER_1',pose:'Listening'}]})}}]})
    expect(await localPanelPrompt(single,refs,'realistic')).toContain('林浩: Listening')
    expect(boundary.chat.mock.calls).toHaveLength(1)
  })
  it('English camera and lighting cannot hide untranslated Chinese subject poses', async () => {
    boundary.chat.mockResolvedValue({choices:[{message:{content:JSON.stringify({camera:'Wide cinematic shot from an eye level angle',lighting:'Dim warm light at night',subjects:[{id:'CHARACTER_1',pose:'站在房门前'}]})}}]})
    const single={...panel,characters:JSON.stringify(['林浩'])}
    await expect(localPanelPrompt(single,panelContinuityReferences(fixture(),single),'realistic')).rejects.toThrow('英文')
    expect(boundary.chat.mock.calls).toHaveLength(2)
  })
})
