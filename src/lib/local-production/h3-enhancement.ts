import type { ComfyGraph } from './types'

export const H3_PROFILES = ['local-quality', 'local-selflift', 'local-x2', 'local-selflift-x2'] as const
export type H3Profile = typeof H3_PROFILES[number]
export const H3_X2_VAE = 'MiniMax-H3-X2-Detail-v1.safetensors'
export const H3_LMS = 'h3_upscaler_lms_v0.1.safetensors'

export function h3Profile(value: unknown): H3Profile {
  if (value === undefined) return 'local-quality'
  if (!H3_PROFILES.includes(value as H3Profile)) throw new Error(`不支持的本地 H3 画质档：${String(value)}`)
  return value as H3Profile
}

/** Keep reference encoding and audio on their original VAEs. Only video decode uses X2. */
export function enhanceH3Graph(source: ComfyGraph, profile: H3Profile): ComfyGraph {
  const graph = structuredClone(source)
  if (profile === 'local-quality') return graph
  for (const id of ['127', '136', '123', '124', '125', '119', '122', '121']) {
    if (!graph[id]) throw new Error(`H3 enhancement requires template node ${id}`)
  }
  if (profile.includes('selflift')) {
    graph['123'].inputs.sampler_name = 'euler'
    graph['h3-negative'] = { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['136', 0] } }
    graph['125'] = { class_type: 'SelfLiftH3Sampler', inputs: {
      model: ['127', 0], positive: ['136', 0], negative: ['h3-negative', 0],
      vae: ['119', 0], latent_image: ['136', 1], sampler: ['123', 0], sigmas: ['124', 0],
      seed: graph['129'].inputs.noise_seed, cfg: 1,
      transition_step: 18, lowres_scale: 0.5, rho: 0, w_min: 1, w_max: 1,
      upscaler_model: H3_LMS, highres_tiling: false, upscaler_unload: true,
    } }
    // This profile has no Turbo LoRA, attention cache or spatial sampling tiles.
  }
  if (profile.includes('x2')) {
    graph['h3-x2-vae'] = { class_type: 'VAELoader', inputs: { vae_name: H3_X2_VAE } }
    graph['122'] = { class_type: 'WaooH3VAEDecode', inputs: {
      samples: ['125', 0], vae: ['h3-x2-vae', 0], tile_size: 256, tile_overlap: 64,
    } }
  }
  return graph
}
