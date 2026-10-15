import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { VideoClip } from '@/features/video-editor/types/editor.types'

vi.mock('remotion', () => ({
  AbsoluteFill: ({ children }: { children: React.ReactNode }) => children,
  Sequence: ({ children }: { children: React.ReactNode }) => children,
  OffthreadVideo: ({ src, volume }: { src: string; volume: number }) => React.createElement('video', { src, 'data-volume': volume }),
  Audio: ({ src, volume }: { src: string; volume: number }) => React.createElement('audio', { src, 'data-volume': volume }),
  useCurrentFrame: () => 0,
  interpolate: () => 0,
}))
import { VideoComposition } from '@/features/video-editor/remotion/VideoComposition'

describe('editor narration mix', () => {
  const render = (clip: VideoClip) => renderToStaticMarkup(React.createElement(VideoComposition, { clips: [clip], bgmTrack: [], config: { fps: 24, width: 960, height: 544 } }))
  it('attached narration -> mutes the original clip audio so dialogue is not doubled', () => {
    const output = render({ id: 'shot-1', src: '/raw-h3.mp4', durationInFrames: 120, metadata: { panelId: 'p1', storyboardId: 'b1' }, attachment: { audio: { src: '/narration.wav', volume: 0.8 } } })
    expect(output).toContain('<video src="/raw-h3.mp4" data-volume="0"')
    expect(output).toContain('<audio src="/narration.wav" data-volume="0.8"')
  })
  it('clip without attached narration -> retains its original audio', () => {
    const output = render({ id: 'shot-1', src: '/dubbed.mp4', durationInFrames: 120, metadata: { panelId: 'p1', storyboardId: 'b1' } })
    expect(output).toContain('<video src="/dubbed.mp4" data-volume="1"')
    expect(output).not.toContain('<audio')
  })
})
