import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sampleContext, samplePlan } from '../../helpers/fakes/local-production'
import { writeJson, readJson } from '@/lib/local-production/storage'
import { produceLocalEpisode } from '@/lib/local-production/pipeline'
import type { ComfyGraph } from '@/lib/local-production/types'
import type { LocalManifest } from '@/lib/local-production/types'
vi.mock('undici', async (importOriginal) => ({ ...await importOriginal<typeof import('undici')>(), fetch: (input: string, init?: RequestInit) => globalThis.fetch(input, init) }))

let root: string
const graphs = new Map<string, ComfyGraph>()
let voiceCalls = 0
beforeEach(async () => {
  root = await mkdtemp(path.join(process.cwd(), 'runtime', 'test-local-'))
  process.env.LOCAL_PRODUCTION_ROOT = root
  process.env.LOCAL_COMFY_INPUT = path.join(root, 'comfy-input')
  process.env.LOCAL_H3_TEMPLATE = path.join(root, 'template.json')
  const template: ComfyGraph = Object.fromEntries(['136','137','147','149','129','124','92'].map((key) => [key, { class_type: key === '136' ? 'MiniMaxH3ReferenceToVideo' : 'test', inputs: {} }]))
  await writeJson(process.env.LOCAL_H3_TEMPLATE, template)
  await writeJson(path.join(root, 'project-1', 'episode-1', 'plan.json'), samplePlan())
  graphs.clear(); voiceCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    if(url.protocol==='data:')return new Response(Buffer.from(String(input).split(',')[1],'base64'))
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    if (url.port === '8190') {
      if(url.pathname==='/audio-check')return Response.json({accepted:true,expectedText:(body.expected_lines as string[]).join(''),transcript:(body.expected_lines as string[]).join(''),editDistance:0,characterErrorRate:0,speechSeconds:2,uncertain:false,reason:'exact match'})
      if(url.pathname==='/visual-check'){
        const names=body.expected_names as string[]
        return Response.json({version:1,accepted:true,reports:[{visible_count:names.length,accepted:true,identity_checks:names.map(name=>({name,status:'pass',reason:'matching reference'})),scene:'pass',style:'pass',physics:'pass',continuity:'pass',issues:[],correction:''}]})
      }
      if (url.pathname === '/voice') {
        voiceCalls++
        const destination = String(body.destination)
        await mkdir(path.dirname(destination), { recursive: true }); await writeFile(destination, 'voice bytes')
        return Response.json({ duration: 3.2 })
      }
      if (url.pathname === '/segment' || url.pathname === '/concat') {
        await writeFile(String(body.destination), `rendered ${url.pathname}`)
      }
      if (url.pathname === '/prepare-audio') await copyFile(String(body.source), String(body.destination))
      return Response.json({ stage: body.stage })
    }
    if (url.pathname === '/prompt') { graphs.set(String(body.prompt_id), body.prompt as ComfyGraph); return Response.json({ prompt_id: body.prompt_id }) }
    if (url.pathname.startsWith('/history/')) {
      const id = url.pathname.split('/').at(-1)!
      const graph = graphs.get(id)!
      const node = graph['13'] ? '13' : '92'
      return Response.json({ [id]: { status: { completed: true, status_str: 'success' }, outputs: { [node]: { images: [{ filename: 'output.png', subfolder: '', type: 'output' }] } } } })
    }
    if (url.pathname === '/view') return new Response('generated media bytes')
    if (url.pathname === '/free') return Response.json({})
    if (url.pathname === '/queue') return Response.json({queue_running:[],queue_pending:[]})
    throw new Error(`Unexpected request: ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); delete process.env.LOCAL_PRODUCTION_ROOT; delete process.env.LOCAL_COMFY_INPUT; delete process.env.LOCAL_H3_TEMPLATE })

describe('local episode production chain', () => {
  it('approved plan -> feeds a character timbre to H3 and preserves its native soundtrack instead of post-dubbing', async () => {
    const result = await produceLocalEpisode(sampleContext())
    expect(graphs.size).toBe(4)
    expect(voiceCalls).toBe(1)
    expect(result.manifest.artifacts['timbre-c1'].duration).toBe(3.2)
    expect(result.manifest.artifacts['voice-s1']).toBeUndefined()
    expect(result.manifest.artifacts['segment-s1'].duration).toBe(5)
    expect(result.manifest.artifacts.episode.duration).toBe(5)
    const video = [...graphs.values()].find((graph) => graph['136'])!
    expect(video['136'].inputs['ref_images.ref_image_0']).toEqual(['200', 0])
    expect(video['136'].inputs['ref_images.ref_image_1']).toBeUndefined()
    expect(video['136'].inputs.prompt).toContain('<d>[Chinese] 小林终于等到了这封信。</d>')
    expect(video['136'].inputs['ref_audios.ref_audio_0']).toEqual(['220', 0])
    expect(video['220'].inputs.audio).toMatch(/^waoowaoo\/.+\.wav$/)
    const segment = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/segment'))!
    const body = JSON.parse(String(segment[1]?.body))
    expect(body.voice).toBeUndefined()
    expect(body.video).toContain('video-s1-attempt-0.mp4')
    expect((await readJson(path.join(root, 'project-1', 'continuity.json')) as { characters: Record<string, unknown> }).characters['小林']).toBeDefined()
  })
  it('same plan resumed -> reuses checked artifacts without resubmitting GPU jobs or speech', async () => {
    const first = await produceLocalEpisode(sampleContext())
    const count = graphs.size
    const second = await produceLocalEpisode(sampleContext())
    expect(second.output).toBe(first.output)
    expect(graphs.size).toBe(count)
    expect(voiceCalls).toBe(1)
  })
  it('worker stops while ComfyUI continues -> recovers that output before switching GPU models', async () => {
    const first = await produceLocalEpisode(sampleContext())
    const manifestFile = path.join(first.runDirectory, 'manifest.json')
    const manifest = await readJson(manifestFile) as LocalManifest
    delete manifest.artifacts['video-s1']
    delete manifest.artifacts['video-s1-attempt-0']
    await writeJson(manifestFile, manifest)
    vi.mocked(globalThis.fetch).mockClear()
    const count = graphs.size
    const second = await produceLocalEpisode({ ...sampleContext(), taskId: 'task-2' })
    expect(String(vi.mocked(globalThis.fetch).mock.calls[0][0])).toContain(`/history/${manifest.executions['video-s1-attempt-0'].promptId}`)
    expect(second.manifest.artifacts['video-s1'].sha256).toBe(first.manifest.artifacts['video-s1'].sha256)
    expect(graphs.size).toBe(count)
  })
  it('corrupted saved clip -> fails explicitly instead of silently replacing it', async () => {
    const first = await produceLocalEpisode(sampleContext())
    await writeFile(first.output, 'corrupted')
    await expect(produceLocalEpisode(sampleContext())).rejects.toThrow('corrupt')
  })
})
