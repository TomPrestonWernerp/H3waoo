export type ClipSourceSegment = { id: number; text: string; startIndex: number; endIndex: number }

export class ClipSegmentationError extends Error {
  constructor(readonly feedback: Record<string, unknown>) {
    super(`split_clips validation failed: ${JSON.stringify(feedback)}`)
    this.name = 'ClipSegmentationError'
  }
}

export function segmentClipSource(content: string): ClipSourceSegment[] {
  const segments: ClipSourceSegment[] = []
  // Number source lines, splitting unusually long lines into bounded units.
  // Offsets always refer to the untouched source, including its formatting.
  for (const line of content.matchAll(/[^\r\n]+/gu)) {
    if (!line[0].trim()) continue
    let offset = line.index
    for (const text of line[0].match(/[\s\S]{1,240}/gu) || []) {
      segments.push({ id: segments.length + 1, text, startIndex: offset, endIndex: offset + text.length })
      offset += text.length
    }
  }
  if (!segments.length) throw new ClipSegmentationError({ reason: 'empty_source' })
  segments[0].startIndex = 0
  segments.forEach((segment, index) => { segment.endIndex = segments[index + 1]?.startIndex ?? content.length })
  return segments
}

export function renderClipSource(segments: ClipSourceSegment[]): string {
  return segments.map(segment => `[${segment.id}] ${JSON.stringify(segment.text)}`).join('\n')
}

export function resolveClipSegments(content: string, segments: ClipSourceSegment[], candidates: Record<string, unknown>[]) {
  if (!candidates.length) throw new ClipSegmentationError({ reason: 'empty_clips', requiredFinalEnd: segments.length })
  let nextSegment = 0
  const clips = candidates.map((candidate, index) => {
    const end = candidate.end_segment
    if (typeof end !== 'number' || !Number.isInteger(end) || end <= nextSegment || end > segments.length) {
      throw new ClipSegmentationError({ reason: 'invalid_or_overlapping_end_segment', clipId: `clip_${index + 1}`, receivedEnd: end ?? null, minimumEnd: nextSegment + 1, maximumEnd: segments.length })
    }
    const first = segments[nextSegment]
    const last = segments[end - 1]
    nextSegment = end
    return { candidate, startText: first.text.trim(), endText: last.text.trim(), content: content.slice(first.startIndex, last.endIndex) }
  })
  if (nextSegment !== segments.length) {
    throw new ClipSegmentationError({ reason: 'uncovered_source_tail', receivedFinalEnd: nextSegment, requiredFinalEnd: segments.length })
  }
  return clips
}

export function buildClipSegmentationRetryPrompt(originalPrompt: string, error: ClipSegmentationError): string {
  return `${originalPrompt}

[Segmentation validation failed / 切分校验失败]
${JSON.stringify(error.feedback)}
重新输出完整 JSON 数组。end_segment 必须是严格递增的整数，最后一个必须等于原文最后编号。
Each end_segment must be an increasing integer from the numbered source. The final one must equal the last source ID.
只选择切点编号，不要输出 start/end 文字，不要遗漏结尾，不要重复切点；无需重复已输出的原文。`
}
