import { localConfig } from './config'
import type { ComfyGraph, LocalQuality, LocalShot } from './types'

export function imageGraph(prompt: string, references: string[], seed: number, quality: LocalQuality): ComfyGraph {
  if (references.length > 4) throw new Error('At most four image references are supported on this machine')
  const config = localConfig()
  const width = quality === 'quality' ? 960 : 640
  const height = quality === 'quality' ? 544 : 368
  const graph: ComfyGraph = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: config.imageModel, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: config.imageEncoder, type: 'flux2', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: config.imageVae } },
    '4': { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: prompt } },
    '5': { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: '' } },
    '6': { class_type: 'EmptyFlux2LatentImage', inputs: { width, height, batch_size: 1 } },
    '7': { class_type: 'RandomNoise', inputs: { noise_seed: seed } },
    '8': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '9': { class_type: 'Flux2Scheduler', inputs: { steps: quality === 'quality' ? 25 : 12, width, height } },
    '10': { class_type: 'CFGGuider', inputs: { model: ['1', 0], positive: ['4', 0], negative: ['5', 0], cfg: 5 } },
    '11': { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['7', 0], guider: ['10', 0], sampler: ['8', 0], sigmas: ['9', 0], latent_image: ['6', 0] } },
    '12': { class_type: 'VAEDecode', inputs: { samples: ['11', 0], vae: ['3', 0] } },
    '13': { class_type: 'SaveImage', inputs: { images: ['12', 0], filename_prefix: `waoowaoo/images/${seed}` } },
  }
  let positive = '4'
  let negative = '5'
  references.forEach((reference, index) => {
    const base = 20 + index * 5
    graph[String(base)] = { class_type: 'LoadImage', inputs: { image: reference } }
    graph[String(base + 1)] = { class_type: 'ImageScaleToTotalPixels', inputs: { image: [String(base), 0], upscale_method: 'area', megapixels: 0.5, resolution_steps: 16 } }
    graph[String(base + 2)] = { class_type: 'VAEEncode', inputs: { pixels: [String(base + 1), 0], vae: ['3', 0] } }
    graph[String(base + 3)] = { class_type: 'ReferenceLatent', inputs: { conditioning: [positive, 0], latent: [String(base + 2), 0] } }
    graph[String(base + 4)] = { class_type: 'ReferenceLatent', inputs: { conditioning: [negative, 0], latent: [String(base + 2), 0] } }
    positive = String(base + 3)
    negative = String(base + 4)
  })
  graph['10'].inputs.positive = [positive, 0]
  graph['10'].inputs.negative = [negative, 0]
  return graph
}

export function h3Graph(template: ComfyGraph, shot: LocalShot, images: string[], motion: string | undefined, duration: number, quality: LocalQuality, seed: number): ComfyGraph {
  const graph = structuredClone(template)
  const referenceNode = graph['136']
  if (referenceNode.class_type !== 'MiniMaxH3ReferenceToVideo') throw new Error('Unexpected H3 workflow template')
  for (const key of Object.keys(referenceNode.inputs)) if (key.startsWith('ref_')) delete referenceNode.inputs[key]
  const subjectDefinitions = images.map((_, index) => `<Picture ${index + 1}> is a visual reference. Preserve the supplied character identity, clothing and comic style.`).join('\n')
  referenceNode.inputs.prompt = `subject_definitions:\n${subjectDefinitions}\n${motion ? '<Video 1> supplies camera movement only; do not copy its characters, scenery, text or audio.' : ''}\n\nsummary:\nA single continuous comic-film shot: ${shot.description}\n\nretention_analysis:\nPreserve the character faces, hairstyles, proportions, costumes and scene from the supplied pictures.\n\ndetailed_description:\n${shot.videoPrompt}\nNo cuts, text, subtitles or logos.\n\noverall_soundscape:\nQuiet environmental sound only. No speech, singing, narration or dialogue.\n\nnon_diegetic_music:\nNone.`
  referenceNode.inputs.width = quality === 'quality' ? 960 : 608
  referenceNode.inputs.height = quality === 'quality' ? 544 : 352
  referenceNode.inputs.length = Math.ceil((duration * 24 - 4) / 4) * 4 + 4
  referenceNode.inputs.ref_image_size = 'match'
  images.forEach((image, index) => {
    const nodeId = String(200 + index)
    graph[nodeId] = { class_type: 'LoadImage', inputs: { image } }
    referenceNode.inputs[`ref_images.ref_image_${index}`] = [nodeId, 0]
  })
  if (motion) {
    graph['147'].inputs.file = motion
    referenceNode.inputs['ref_videos.ref_video_0'] = ['149', 0]
  }
  graph['129'].inputs.noise_seed = seed
  graph['124'].inputs.steps = quality === 'quality' ? 25 : 20
  graph['92'].inputs.filename_prefix = `waoowaoo/videos/${seed}`
  // The official sample's disconnected LoadImage and LoadVideo nodes may reference absent demo files.
  delete graph['137']
  if (!motion) { delete graph['147']; delete graph['149'] }
  return graph
}
