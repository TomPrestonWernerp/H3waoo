import { describe, expect, it } from 'vitest'
import { segmentClipSource, renderClipSource, resolveClipSegments } from '@/lib/novel-promotion/story-to-script/clip-segmentation'

describe('numbered source clip segmentation', () => {
  it('source with headings, quotes, CRLF and repeated sentences -> extracts all original characters exactly once', () => {
    const content = '\r\n**第一集**\r\n\r\n甲说：“回来！”\r\n甲说：“回来！”\r\n'
    const segments = segmentClipSource(content)
    expect(segments.map(segment => segment.id)).toEqual([1, 2, 3])
    expect(renderClipSource(segments)).toContain('[2] "甲说：“回来！”"')
    const clips = resolveClipSegments(content, segments, [{ end_segment: 2 }, { end_segment: 3 }])
    expect(clips.map(clip => clip.content)).toEqual(['\r\n**第一集**\r\n\r\n甲说：“回来！”\r\n', '甲说：“回来！”\r\n'])
    expect(clips.map(clip => clip.content).join('')).toBe(content)
    expect(clips[1].startText).toBe('甲说：“回来！”')
    expect(clips[1].endText).toBe('甲说：“回来！”')
  })
  it('one source line -> supports one clip with identical start and end text', () => {
    const content = '陈默说："我们被困住了。"'
    expect(resolveClipSegments(content, segmentClipSource(content), [{ end_segment: 1 }])[0])
      .toMatchObject({ content, startText: content, endText: content })
  })
  it('long Unicode line -> bounded source units retain surrogate pairs and exact content', () => {
    const content = '林😀'.repeat(350)
    const segments = segmentClipSource(content)
    expect(segments).toHaveLength(3)
    expect(segments.every(segment => [...segment.text].length <= 240)).toBe(true)
    expect(resolveClipSegments(content, segments, [{ end_segment: segments.length }])[0].content).toBe(content)
  })
  it.each([0, -1, 4, 1.5, '2', undefined])('invalid end %s -> rejects invented cuts instead of guessing', (end) => {
    const content = '甲\n乙\n丙'
    expect(() => resolveClipSegments(content, segmentClipSource(content), [{ end_segment: end }]))
      .toThrow('invalid_or_overlapping_end_segment')
  })
  it('repeated or reversed cuts -> rejects overlap', () => {
    const content = '甲\n乙\n丙'
    expect(() => resolveClipSegments(content, segmentClipSource(content), [{ end_segment: 2 }, { end_segment: 2 }]))
      .toThrow('invalid_or_overlapping_end_segment')
  })
  it('final cut omits source ending -> rejects incomplete story', () => {
    const content = '甲\n乙\n丙'
    expect(() => resolveClipSegments(content, segmentClipSource(content), [{ end_segment: 2 }]))
      .toThrow('uncovered_source_tail')
  })
  it('empty source or empty model output -> explicitly rejects missing input', () => {
    expect(() => segmentClipSource(' \r\n ')).toThrow('empty_source')
    expect(() => resolveClipSegments('甲', segmentClipSource('甲'), [])).toThrow('empty_clips')
  })
})
