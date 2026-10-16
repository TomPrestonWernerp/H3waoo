import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { localConfig } from './config'
import { stageReference } from './comfy'
import { runtimeRequest } from './runtime'
import { regionGraph, regionSchema } from './region-workflow'
import type { ComfyGraph, LocalContext } from './types'

export const continuitySubjectsSchema = z.array(z.object({ name: z.string().min(1), referenceIndex: z.number().int().nonnegative() }))
  .refine(people => new Set(people.map(person => person.name)).size === people.length, 'Duplicate character identity')

export async function refineCharacters(input: {
  base: string; directory: string; people: { name: string; reference: string }[];
  prompt: string; seed: number; context: LocalContext;
  generate: (directory: string, graph: () => Promise<ComfyGraph>) => Promise<string>;
}): Promise<string> {
  const planFile = path.join(input.directory, 'regions.json')
  let plan: unknown
  try { plan = JSON.parse(await readFile(planFile, 'utf8')) } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    plan = await runtimeRequest('/visual-layout', {
      source: input.base, people: input.people.map(person => ({ name: person.name, file: path.join(localConfig().comfyInput, person.reference) })), expectation: input.prompt,
    }, input.context.signal)
    await writeFile(planFile, JSON.stringify(plan, null, 2))
  }
  const { regions } = z.object({ regions: z.array(regionSchema) }).parse(plan)
  if (regions.length !== input.people.length || new Set(regions.map(region => region.name)).size !== regions.length
    || input.people.some(person => !regions.some(region => region.name === person.name))) throw new Error('Regional plan omitted or duplicated an actor')
  const { width, height } = await sharp(input.base).metadata()
  if (!width || !height) throw new Error('Cannot determine draft frame dimensions')
  let base = input.base
  for (const [index, person] of input.people.entries()) {
    await input.context.checkpoint()
    const box = regions.find(region => region.name === person.name)!
    const directory = path.join(input.directory, `actor-${index}`)
    await mkdir(directory, { recursive: true })
    const left=Math.floor(box.x*width), top=Math.floor(box.y*height)
    const maskWidth=Math.min(width-left,Math.max(1,Math.ceil(box.width*width)))
    const maskHeight=Math.min(height-top,Math.max(1,Math.ceil(box.height*height)))
    const rectangle=await sharp({create:{width:maskWidth,height:maskHeight,channels:3,background:'white'}}).png().toBuffer()
    const mask=path.join(directory,'mask.png')
    await sharp({create:{width,height,channels:3,background:'black'}}).composite([{input:rectangle,left,top}]).blur(2).png().toFile(mask)
    const currentBase=base
    base=await input.generate(directory,async()=>regionGraph({
      base:await stageReference(currentBase), identity:person.reference, mask:await stageReference(mask),
      prompt:`Edit only the masked actor in Image 1. Image 2 is the identity portrait for that ONE actor. Match that exact face, hair, age, body proportions and clothing. Pose: ${box.pose}. Keep a single physically plausible person in this region with correct scale, perspective, anatomy, support and occlusion. Preserve the camera, lighting, environment, all other people and original visual style of Image 1. Do not duplicate the person, create a reference sheet, add text or change the architecture.`,
      seed:(input.seed+index+1)%4294967296,width,height,
    }))
  }
  return base
}
