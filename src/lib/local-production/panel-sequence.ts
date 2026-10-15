import { prisma } from '@/lib/prisma'
import { getSignedUrl } from '@/lib/cos'
import { parsePanelCharacterReferences } from '@/lib/workers/handlers/image-task-handler-shared'
import type { PanelReference } from './panel-continuity'
import { isAcceptedMedia } from './accepted-media'
import { createHash } from 'node:crypto'

export function sceneContinuitySeed(projectId:string,scene:string|null,variant:number):number{
  return (Number.parseInt(createHash('sha256').update(`${projectId}:${scene||''}`).digest('hex').slice(0,8),16)+variant)>>>0
}

export async function previousSceneReference(panel:{storyboardId:string;panelIndex:number;location:string|null;characters:string|null},canonical?:PanelReference[]):Promise<PanelReference|undefined> {
  if(!panel.location)return undefined
  const previous=await prisma.novelPromotionPanel.findFirst({where:{storyboardId:panel.storyboardId,panelIndex:{lt:panel.panelIndex},location:panel.location,imageUrl:{not:null}},orderBy:{panelIndex:'desc'},select:{id:true,imageUrl:true,characters:true}})
  if(!previous?.imageUrl)return undefined
  if(!await isAcceptedMedia(previous.imageUrl,canonical))return undefined
  const current=parsePanelCharacterReferences(panel.characters)
  const old=parsePanelCharacterReferences(previous.characters)
  const appearanceChanged=current.some(person=>old.some(prior=>prior.name===person.name&&prior.appearance&&person.appearance&&prior.appearance!==person.appearance))
  if(appearanceChanged)return undefined // An explicit costume change overrides the preceding shot's outfit.
  return {url:getSignedUrl(previous.imageUrl),role:'continuity',name:`preceding-${previous.id}`,description:'Previously established frame in this same scene'}
}
