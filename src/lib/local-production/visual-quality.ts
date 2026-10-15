import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { localConfig, safePart } from './config'
import { localReference } from './voice'
import { withLocalGpu } from './gpu-lock'
import { waitForComfyIdle } from './gpu-availability'
import { runtimeRequest, withRuntimeRelease } from './runtime'
import { writeJson } from './storage'
import type { PanelReference } from './panel-continuity'

const status = z.enum(['pass','fail','uncertain'])
const reportSchema = z.object({ version:z.literal(1), accepted:z.boolean(), reports:z.array(z.object({
  visible_count:z.number().int().nonnegative(), accepted:z.boolean(),
  identity_checks:z.array(z.object({name:z.string(),status,reason:z.string()})),
  scene:status, style:status, physics:status, continuity:z.enum(['pass','fail','uncertain','not_applicable']),
  issues:z.array(z.string()), correction:z.string(),
})).min(1) })
export type VisualQualityReport = z.infer<typeof reportSchema>

export async function inspectLocalMedia(input: {
  source:string; kind:'image'|'video'; references:PanelReference[]; expectation:string; taskId?:string;
  checkpoint:()=>Promise<void>; progress?:(message:string)=>Promise<void>;
  gpuAlreadyLocked?:boolean;
}):Promise<VisualQualityReport> {
  const signal=AbortSignal.timeout(55*60*1000)
  const root=path.join(localConfig().root,'visual-inspections',safePart(input.taskId || randomUUID()),randomUUID())
  await mkdir(root,{recursive:true})
  const source=path.join(root,`candidate.${input.kind==='image'?'png':'mp4'}`)
  await writeFile(source,Buffer.from(await localReference(input.source,signal),'base64'))
  const references:Array<{file:string;role:PanelReference['role'];name:string}>=[]
  for(const [index,reference]of input.references.entries()){
    const file=path.join(root,`reference-${index}.png`)
    await writeFile(file,Buffer.from(await localReference(reference.url,signal),'base64'))
    references.push({file,role:reference.role,name:reference.name})
  }
  const expectedNames=input.references.filter(item=>item.role==='character').map(item=>item.name)
  const inspect=async()=>{
    await waitForComfyIdle(signal,input.checkpoint,async()=>{await input.progress?.('等待显卡空闲后检查画面')})
    return withRuntimeRelease(async()=>{
      await input.progress?.('本地视觉模型检查人物、场景、物理逻辑及前后连续性')
      const raw=await runtimeRequest('/visual-check',{source,kind:input.kind,references,expected_names:expectedNames,expectation:input.expectation},signal)
      const report=reportSchema.parse(raw)
      const checkedNames=[...new Set(report.reports.flatMap(item=>item.identity_checks.map(check=>check.name)))].sort()
      if(JSON.stringify(checkedNames)!==JSON.stringify([...expectedNames].sort()))throw new Error('视觉检查遗漏角色，未放行该画面')
      const continuity=input.kind==='video'||input.references.some(item=>item.role==='continuity')
      const accepted=report.reports.every(item=>item.visible_count===expectedNames.length&&item.scene==='pass'&&item.style==='pass'&&item.physics==='pass'
        &&(!continuity||item.continuity==='pass')&&item.identity_checks.every(check=>check.status==='pass')&&item.issues.length===0)
      if(accepted!==report.accepted)throw new Error('视觉检查结果矛盾，未放行该画面')
      await writeJson(path.join(root,'inspection.json'),{...report,sourceKind:input.kind,expectedNames,expectation:input.expectation})
      await input.checkpoint()
      return report
    })
  }
  return input.gpuAlreadyLocked ? inspect() : withLocalGpu(signal,input.checkpoint,inspect)
}

export function qualityFeedback(report:VisualQualityReport):string {
  return report.reports.map(item=>[...item.issues,...item.identity_checks.filter(check=>check.status!=='pass').map(check=>`${check.name}: ${check.reason}`),item.correction].filter(Boolean).join('; ')).filter(Boolean).join('\n')
}
