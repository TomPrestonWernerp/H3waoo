import {createHash} from 'node:crypto'
import path from 'node:path'
import {z} from 'zod'
import {localConfig} from './config'
import {localDeploymentEnabled} from './model-definitions'
import {readJson,writeJson} from './storage'
import {canonicalBindings} from './accepted-media'
import type {PanelReference} from './panel-continuity'
import type {VisualQualityReport} from './visual-quality'

const summarySchema=z.object({accepted:z.boolean(),issues:z.array(z.string()),composition:z.enum(['original','back-view'])})
export type CandidateReviewSummary=z.infer<typeof summarySchema>
const reviewSchema=z.object({version:z.literal(1),key:z.string(),summary:summarySchema,bindings:z.record(z.string(),z.string()).optional()})
function file(key:string){return path.join(localConfig().root,'candidate-reviews',createHash('sha256').update(key).digest('hex')+'.json')}

export async function recordCandidateReview(key:string,inspection:VisualQualityReport|undefined,references:PanelReference[],composition:CandidateReviewSummary['composition'],inspectionError?:string){
  const issues=inspection ? [...new Set(inspection.reports.flatMap(report=>[...report.issues,...report.identity_checks.filter(check=>check.status!=='pass').map(check=>`${check.name}: ${check.reason}`)]))] : ['自动自检未完成，请人工检查此候选图']
  if(inspection&&!inspection.accepted&&!issues.length)issues.push('人物数量或画面一致性需要人工确认')
  const summary:CandidateReviewSummary={accepted:inspection?.accepted===true,issues,composition}
  await writeJson(file(key),{version:1,key,summary,bindings:canonicalBindings(references),inspection,inspectionError,createdAt:new Date().toISOString()})
}

export async function readCandidateReview(key:string){
  if(!localDeploymentEnabled())return undefined
  try{
    const review=reviewSchema.parse(await readJson(file(key)))
    if(review.key!==key)throw new Error('Candidate review does not match its storage key')
    return review
  }catch(error){if(error instanceof Error&&'code'in error&&error.code==='ENOENT')return undefined;throw error}
}
