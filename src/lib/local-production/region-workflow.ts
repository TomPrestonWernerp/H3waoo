import { z } from 'zod'
import { imageGraph } from './workflows'
import type { ComfyGraph } from './types'

export const regionSchema = z.object({
  name: z.string().min(1), pose: z.string().min(1).max(600),
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().positive().max(1), height: z.number().positive().max(1),
}).refine(box => box.x + box.width <= 1.001 && box.y + box.height <= 1.001, 'Character region extends outside the frame')
export type CharacterRegion = z.infer<typeof regionSchema>

export function regionGraph(input:{base:string;identity:string;mask:string;prompt:string;seed:number;width:number;height:number}):ComfyGraph {
  const graph=imageGraph(input.prompt,[input.base,input.identity],input.seed,'quality',0)
  for(const id of ['6','9','14']){
    graph[id].inputs.width=input.width
    graph[id].inputs.height=input.height
  }
  graph['region-mask']={class_type:'LoadImage',inputs:{image:input.mask}}
  graph['region-mask-channel']={class_type:'ImageToMask',inputs:{image:['region-mask',0],channel:'red'}}
  graph['region-latent']={class_type:'SetLatentNoiseMask',inputs:{samples:['15',0],mask:['region-mask-channel',0]}}
  graph['11'].inputs.latent_image=['region-latent',0]
  // The final composite preserves every pixel outside the edit mask exactly.
  graph['region-composite']={class_type:'ImageCompositeMasked',inputs:{destination:['14',0],source:['12',0],mask:['region-mask-channel',0],x:0,y:0,resize_source:false}}
  graph['13'].inputs.images=['region-composite',0]
  graph['13'].inputs.filename_prefix=`waoowaoo/validation-drafts/region-${input.seed}`
  return graph
}
