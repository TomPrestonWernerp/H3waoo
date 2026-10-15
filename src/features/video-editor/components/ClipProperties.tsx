'use client'
import { useState } from 'react'
import type { VideoClip } from '../types/editor.types'
import { TransitionPicker } from './TransitionPicker'

export function ClipProperties({ clip, index, count, fps, disabled, update, move, remove }: { clip: VideoClip; index: number; count: number; fps: number; disabled: boolean; update: (changes: Partial<VideoClip>) => void; move: (from: number, to: number) => void; remove: () => void }) {
  const start = clip.trim?.from ?? 0
  const [from, setFrom] = useState(String(start / fps)), [to, setTo] = useState(String((start + clip.durationInFrames) / fps)), [error, setError] = useState('')
  const maximum = clip.metadata.sourceDurationInFrames ?? start + clip.durationInFrames
  function trim() {
    const first = Math.round(Number(from) * fps), last = Math.round(Number(to) * fps)
    if (!from.trim() || !to.trim() || !Number.isFinite(first) || !Number.isFinite(last) || first < 0 || last > maximum || last - first < 1) { setError(`裁剪范围须在 0–${(maximum / fps).toFixed(3)} 秒内，结束须晚于开始`); return }
    setError(''); update({ trim: { from: first, to: last }, durationInFrames: last - first, metadata: { ...clip.metadata, sourceDurationInFrames: maximum } })
  }
  return <fieldset disabled={disabled} className="space-y-4"><legend className="mb-3 font-semibold">镜头 {index + 1} 属性</legend>
    <label className="block text-sm">镜头说明<textarea aria-label="镜头说明" value={clip.metadata.description || ''} maxLength={4000} onChange={(event) => update({ metadata: { ...clip.metadata, description: event.target.value } })} rows={3} className="editor-input" /></label>
    <div className="grid grid-cols-2 gap-2"><label className="text-xs">开始（秒）<input aria-label="裁剪开始秒" type="number" min={0} step={1 / fps} value={from} onChange={(event) => setFrom(event.target.value)} className="editor-input" /></label><label className="text-xs">结束（秒）<input aria-label="裁剪结束秒" type="number" min={0} step={1 / fps} value={to} onChange={(event) => setTo(event.target.value)} className="editor-input" /></label></div><button className="editor-button w-full" onClick={trim}>应用裁剪</button>{error ? <p role="alert" className="text-xs text-red-700">{error}</p> : null}<p className="text-xs text-slate-500">视频与附属配音一起裁剪，请检查台词是否完整。</p>
    <div className="flex gap-2"><button className="editor-button" disabled={disabled || index === 0} onClick={() => move(index, index - 1)}>前移镜头</button><button className="editor-button" disabled={disabled || index === count - 1} onClick={() => move(index, index + 1)}>后移镜头</button></div>
    <label className="block text-xs">原视频音量 {Math.round((clip.sourceVolume ?? 1) * 100)}%<input aria-label="原视频音量" type="range" min={0} max={2} step={0.05} value={clip.sourceVolume ?? 1} disabled={!!clip.attachment?.audio || disabled} onChange={(event) => update({ sourceVolume: Number(event.target.value) })} className="mt-2 w-full" /></label>
    {clip.attachment?.audio ? <div className="space-y-2"><label className="block text-xs">配音音量<input aria-label="配音音量" type="range" min={0} max={2} step={0.05} value={clip.attachment.audio.volume} onChange={(event) => update({ attachment: { ...clip.attachment, audio: { ...clip.attachment!.audio!, volume: Number(event.target.value) } } })} className="w-full" /></label><button className="editor-button" onClick={() => update({ attachment: { ...clip.attachment, audio: undefined } })}>移除附属配音</button><p className="text-xs text-slate-500">附属配音启用时，原视频音轨静音。</p></div> : null}
    {clip.metadata.embeddedSubtitles ? <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">此素材已烧录字幕。修改台词请从素材库加入原始分镜，避免字幕重叠。</p> : <label className="block text-sm">字幕<textarea aria-label="镜头字幕" value={clip.attachment?.subtitle?.text || ''} maxLength={2000} onChange={(event) => update({ attachment: { ...clip.attachment, subtitle: event.target.value ? { text: event.target.value, style: clip.attachment?.subtitle?.style || 'default' } : undefined } })} rows={3} className="editor-input" /></label>}
    {index < count - 1 ? <TransitionPicker value={clip.transition?.type || 'none'} duration={clip.transition?.durationInFrames || 12} onChange={(type, duration) => update({ transition: type === 'none' ? undefined : { type, durationInFrames: Math.min(duration, Math.floor(clip.durationInFrames / 2)) } })} /> : null}
    <button className="editor-button w-full text-red-700" onClick={remove}>移除镜头</button>
  </fieldset>
}
