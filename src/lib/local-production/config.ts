import path from 'node:path'

function loopbackUrl(value: string, name: string): string {
  const url = new URL(value)
  if (!['127.0.0.1', 'localhost', '[::1]', 'host.docker.internal'].includes(url.hostname) || url.protocol !== 'http:') {
    throw new Error(`${name} must use a local HTTP address`)
  }
  return url.origin
}

export function localConfig() {
  const root = path.resolve(process.env.LOCAL_PRODUCTION_ROOT || path.join(process.cwd(), 'data', 'local-production'))
  if (process.platform === 'win32' && !root.toLowerCase().startsWith('d:\\')) throw new Error('Local production data must be stored on D:')
  return {
    root,
    comfyUrl: loopbackUrl(process.env.LOCAL_COMFY_URL || 'http://127.0.0.1:8188', 'LOCAL_COMFY_URL'),
    runtimeUrl: loopbackUrl(process.env.LOCAL_RUNTIME_URL || 'http://127.0.0.1:8190', 'LOCAL_RUNTIME_URL'),
    comfyInput: path.resolve(process.env.LOCAL_COMFY_INPUT || 'D:/MinMaxH3/reference'),
    h3Template: path.resolve(process.env.LOCAL_H3_TEMPLATE || 'D:/MinMaxH3/validation/high_quality_api.json'),
    imageModel: process.env.LOCAL_IMAGE_MODEL || 'flux-2-klein-base-4b.safetensors',
    imageEncoder: process.env.LOCAL_IMAGE_ENCODER || 'qwen_3_4b_fp4_flux2.safetensors',
    imageVae: process.env.LOCAL_IMAGE_VAE || 'flux2-vae.safetensors',
  }
}

export function safePart(value: string): string {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new Error('Invalid local production identifier')
  return value
}

export function episodeDirectory(projectId: string, episodeId: string): string {
  return path.join(localConfig().root, safePart(projectId), safePart(episodeId))
}

export function resolveInside(root: string, relative: string): string {
  const target = path.resolve(root, relative)
  if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error('Local media path must remain inside its storage directory')
  return target
}
