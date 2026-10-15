import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('undici', async (importOriginal) => ({ ...await importOriginal<typeof import('undici')>(), fetch: (input: string, init?: RequestInit) => globalThis.fetch(input, init) }))
import { proposeLocalEdit } from '@/lib/local-production/ai-editor'
import { editorProject } from '../../helpers/fakes/editor'
import { sampleContext } from '../../helpers/fakes/local-production'

beforeEach(async () => {
  vi.stubEnv('LOCAL_PRODUCTION_ROOT', await mkdtemp(path.join(process.cwd(), 'runtime/test-ai-edit-')))
  vi.stubGlobal('fetch', vi.fn(async (input: string) => input.endsWith('/chat') ? Response.json({ content: JSON.stringify({ summary: '倒序构造悬念', clips: ['three', 'two', 'one'].map((clipId) => ({ clipId, startFrame: 0, endFrame: 120, transition: 'none', transitionFrames: 0 })) }) }) : Response.json({ stage: 'idle' })))
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
describe('local AI editing chain', () => {
  it('local model JSON -> validated proposal without mutating the saved timeline', async () => {
    const base = editorProject()
    const result = await proposeLocalEdit(sampleContext(), base, '倒序构造悬念，保留完整台词', false)
    expect(result.project.timeline.map((clip) => clip.src)).toEqual(['/api/files/video/three.mp4', '/api/files/video/two.mp4', '/api/files/video/one.mp4'])
    const call = vi.mocked(globalThis.fetch).mock.calls.find(([url]) => String(url).endsWith('/chat'))!
    expect(String(call[1]?.body)).toContain('copy its exact startFrame and endFrame')
    expect(String(vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[0])).toContain('/activate')
    expect(base.timeline[0].id).toBe('one')
  })
  it('malformed model result -> fails explicitly and releases the model', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) => input.endsWith('/chat') ? Response.json({ content: '{wrong json' }) : Response.json({ stage: 'idle' })))
    await expect(proposeLocalEdit(sampleContext(), editorProject(), '保留所有镜头', false)).rejects.toThrow()
    expect(String(vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[0])).toContain('/activate')
  })
})
