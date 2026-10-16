import { createHash } from 'node:crypto'
import path from 'node:path'
import { localConfig } from './config'
import { readJson, writeJson } from './storage'
import type { VisualQualityReport } from './visual-quality'
import type { PanelReference } from './panel-continuity'

export function canonicalBindings(references:PanelReference[]):Record<string,string>{
  return Object.fromEntries(references.filter(item=>item.role==='scene'||item.role==='character').map(item=>[`${item.role}:${item.name}`,createHash('sha256').update(JSON.stringify({url:item.url,description:item.description})).digest('hex')]))
}

function recordFile(key:string){return path.join(localConfig().root,'accepted-media',createHash('sha256').update(key).digest('hex')+'.json')}
export async function recordAcceptedMedia(key:string,inspection:VisualQualityReport,references?:PanelReference[]){
  if(!inspection.accepted)throw new Error('Cannot register rejected media as a continuity anchor')
  await writeJson(recordFile(key),{key,inspection,canonicalBindings:references?canonicalBindings(references):undefined,acceptedAt:new Date().toISOString()})
}
export async function recordManualAcceptance(key:string,bindings:Record<string,string>|undefined,userId:string){
  if(!userId)throw new Error('Manual media confirmation requires a user')
  await writeJson(recordFile(key),{key,approval:'manual',approvedBy:userId,canonicalBindings:bindings,acceptedAt:new Date().toISOString()})
}
export async function isAcceptedMedia(key:string,references?:PanelReference[]):Promise<boolean>{
  try{
    const record=await readJson(recordFile(key)) as {key:string;inspection?:VisualQualityReport;approval?:'manual';canonicalBindings?:Record<string,string>}
    const unchanged=!references||Boolean(record.canonicalBindings&&Object.entries(canonicalBindings(references)).every(([name,hash])=>!record.canonicalBindings![name]||record.canonicalBindings![name]===hash))
    return record.key===key&&(record.inspection?.accepted===true||record.approval==='manual')&&unchanged
  }catch(error){if(error instanceof Error&&'code'in error&&error.code==='ENOENT')return false;throw error}
}
