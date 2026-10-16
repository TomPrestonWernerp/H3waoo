import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { loadH3Graph } from '../src/lib/local-production/comfy'
import { h3Graph } from '../src/lib/local-production/workflows'
import { enhanceH3Graph, H3_PROFILES } from '../src/lib/local-production/h3-enhancement'
import type { LocalShot } from '../src/lib/local-production/types'

async function main(){
  const directory=path.resolve('workflows/local')
  await mkdir(directory,{recursive:true})
  const shot:LocalShot={id:'example',description:'One person in the established scene from Picture 1.',videoPrompt:'The person remains in the same position and speaks quietly. Fixed camera. Preserve the exact face, costume, physical scale, lighting and scene layout.',imagePrompt:'',narration:'',characterIds:[],locationId:'',speakerId:'',duration:5}
  for(const profile of H3_PROFILES){
    const graph=enhanceH3Graph(h3Graph(await loadH3Graph(),shot,['replace-with-your-approved-frame.png'],undefined,5,'quality',20261018,
      {speakers:[{name:'the person'}],lines:[{speaker:'the person',text:'__WAOO_DIALOGUE__'}]}),profile)
    graph['dialogue-text']={class_type:'PrimitiveStringMultiline',inputs:{value:'别出声。'}}
    graph['dialogue-prompt']={class_type:'WaooH3DialoguePrompt',inputs:{template:graph['136'].inputs.prompt,dialogue:['dialogue-text',0]}}
    graph['136'].inputs.prompt=['dialogue-prompt',0]
    graph['speech-check']={class_type:'WaooH3SpeechCheck',inputs:{audio:['121',0],expected_text:['dialogue-text',0]}}
    graph['130'].inputs.audio=['speech-check',0]
    await writeFile(path.join(directory,`h3-${profile}.api.json`),JSON.stringify(graph,null,2))
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
