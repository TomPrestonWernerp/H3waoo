import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { editorProject } from '../../helpers/fakes/editor'
const clock = vi.hoisted(() => ({ frame: 0, from: 0 }))
vi.mock('remotion', () => ({
  AbsoluteFill: ({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) => React.createElement('div', { style }, children),
  Sequence: ({ children, from }: { children: React.ReactNode; from: number }) => { clock.from = from; return children },
  OffthreadVideo: ({ src }: { src: string }) => React.createElement('video', { src }),
  Audio: () => null,
  useCurrentFrame: () => clock.frame - clock.from,
  interpolate: (value: number, input: number[], output: number[]) => Math.max(0, Math.min(1, (value - input[0]) / (input[1] - input[0]))) * (output[1] - output[0]) + output[0],
}))
import { VideoComposition } from '@/features/video-editor/remotion/VideoComposition'
describe('transition rendering regressions', () => {
  it('first clip has an outgoing dissolve -> does not start with a black fade-in', () => {
    clock.frame = 0; clock.from = 0
    const project = editorProject(); project.timeline[0].transition = { type: 'dissolve', durationInFrames: 24 }
    const html = renderToStaticMarkup(React.createElement(VideoComposition, { clips: project.timeline, config: project.config, bgmTrack: [] }))
    expect(html).toContain('opacity:1;transform:none"><video src="/api/files/video/one.mp4"')
  })
  it('previous clip owns a dissolve, next clip has no outgoing transition -> next clip still fades in at the shared boundary', () => {
    clock.frame = 108; clock.from = 0
    const project = editorProject(); project.timeline[0].transition = { type: 'dissolve', durationInFrames: 24 }
    const html = renderToStaticMarkup(React.createElement(VideoComposition, { clips: project.timeline, config: project.config, bgmTrack: [] }))
    expect(html).toContain('opacity:0.5;transform:none"><video src="/api/files/video/two.mp4"')
  })
})
