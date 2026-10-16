import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('react', () => ({ useCallback: (callback: unknown) => callback }))
import { createProjectFromPanels, useEditorActions } from '@/features/video-editor/hooks/useEditorActions'

afterEach(() => vi.unstubAllGlobals())
describe('local editor regressions', () => {
  it('saving an editor project -> includes episodeId required by the route', async () => {
    const fetchMock = vi.fn(async () => Response.json({ id: 'editor-db-1' }))
    vi.stubGlobal('fetch', fetchMock)
    const project = createProjectFromPanels('episode-1', [{ id: 'p1', storyboardId: 'b1', videoUrl: '/clip.mp4', duration: 124 / 24 }])
    await useEditorActions({ projectId: 'project-1', episodeId: 'episode-1' }).saveProject(project)
    const request = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(request[1].body))).toEqual({ episodeId: 'episode-1', projectData: project })
    expect(project.timeline[0].durationInFrames).toBe(124)
    expect(project.config.fps).toBe(24)
  })
  it('voice array in reverse order -> binds audio by matchedPanelId instead of index', () => {
    const project = createProjectFromPanels('episode-1', [{ id: 'p1', storyboardId: 'b1', videoUrl: '/one.mp4', duration: 5 }, { id: 'p2', storyboardId: 'b1', videoUrl: '/two.mp4', duration: 5 }], [{ id: 'v2', speaker: 'B', content: 'second', audioUrl: '/two.wav', matchedPanelId: 'p2' }, { id: 'v1', speaker: 'A', content: 'first', audioUrl: '/one.wav', matchedPanelId: 'p1' }])
    expect(project.timeline[0].attachment?.audio?.src).toBe('/one.wav')
    expect(project.timeline[1].attachment?.subtitle?.text).toBe('second')
  })
  it('H3 native audio with an older separate voice file -> keeps the original movie audio and uses only script subtitles',()=>{
    const project=createProjectFromPanels('episode-1',[{id:'p1',storyboardId:'b1',videoUrl:'/native.mp4',duration:5.17,videoGenerationMode:'native-audio'}],[{id:'v1',speaker:'A',content:'别出声。',audioUrl:'/old-dub.wav',matchedPanelId:'p1'}])
    expect(project.timeline[0].attachment?.audio).toBeUndefined()
    expect(project.timeline[0].attachment?.subtitle?.text).toBe('别出声。')
    expect(project.timeline[0].durationInFrames).toBe(124)
  })
  it('export request -> includes the current locale and episode', async () => {
    const fetchMock = vi.fn(async () => Response.json({ taskId: 'render-1' }))
    vi.stubGlobal('fetch', fetchMock)
    await useEditorActions({ projectId: 'project-1', episodeId: 'episode-1' }).startRender('zh')
    const request = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(request[1].body))).toMatchObject({ episodeId: 'episode-1', locale: 'zh' })
  })
  it('unknown video duration -> rejects the clip rather than inventing three seconds', () => {
    expect(() => createProjectFromPanels('episode-1', [{ id: 'p1', storyboardId: 'b1', videoUrl: '/clip.mp4' }])).toThrow('duration')
  })
})
