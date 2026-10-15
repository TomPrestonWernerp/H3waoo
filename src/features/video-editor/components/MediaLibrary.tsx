'use client'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { localApi } from '@/features/local-production/api'
import type { EditorAsset } from '../types/asset.types'
import type { VideoClip } from '../types/editor.types'

export function assetClip(asset: EditorAsset, fps: number): Omit<VideoClip, 'id'> {
  const durationInFrames = Math.floor(asset.duration * fps)
  return { src: asset.src, durationInFrames, sourceVolume: 1, metadata: { panelId: asset.panelId || asset.id, storyboardId: asset.storyboardId || '', description: asset.description, sourceDurationInFrames: durationInFrames, embeddedSubtitles: asset.embeddedSubtitles }, attachment: asset.voice ? { audio: { src: asset.voice.src, volume: 1, voiceLineId: asset.voice.id }, subtitle: { text: asset.voice.text, style: 'default' } } : undefined }
}
export function MediaLibrary({ projectId, episodeId, disabled, onVideo, onAudio, onVoice }: { projectId: string; episodeId: string; disabled: boolean; onVideo: (asset: EditorAsset) => void; onAudio: (asset: EditorAsset) => void; onVoice?: (asset: EditorAsset) => void }) {
  const client = useQueryClient(), key = ['editor-media', projectId, episodeId]
  const endpoint = `/api/novel-promotion/${projectId}/editor/media`
  const assets = useQuery({ queryKey: key, queryFn: () => localApi<{ assets: EditorAsset[] }>(`${endpoint}?episodeId=${encodeURIComponent(episodeId)}`) })
  const [uploading, setUploading] = useState(false), [error, setError] = useState('')
  async function upload(file: File, kind: 'video' | 'audio') {
    setError(''); setUploading(true)
    try {
      const form = new FormData(); form.set('episodeId', episodeId); form.set('kind', kind); form.set('file', file)
      await localApi(endpoint, { method: 'POST', body: form })
      await client.invalidateQueries({ queryKey: key })
    } catch (value) { setError(value instanceof Error ? value.message : String(value)) } finally { setUploading(false) }
  }
  return <section className="space-y-3"><h2 className="font-semibold">本集素材库</h2><p className="text-xs text-slate-500">已有分镜视频可直接加入；本地文件上限 100MB。</p>
    <div className="grid gap-2"><label className="text-xs">导入视频<input aria-label="导入视频" disabled={disabled || uploading} type="file" accept="video/mp4,video/webm,video/quicktime" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, 'video'); event.target.value = '' }} className="mt-1 block w-full text-xs" /></label><label className="text-xs">导入配音或背景音乐<input aria-label="导入配音或背景音乐" disabled={disabled || uploading} type="file" accept="audio/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, 'audio'); event.target.value = '' }} className="mt-1 block w-full text-xs" /></label></div>
    {uploading ? <p role="status" className="text-xs">正在导入并检测媒体…</p> : null}{error || assets.error ? <p role="alert" className="text-xs text-red-700">{error || assets.error?.message}</p> : null}
    <div className="max-h-80 space-y-2 overflow-auto">{assets.data?.assets.map((asset) => <article key={asset.id} className="rounded-lg border bg-white p-3"><p className="break-words text-sm font-medium">{asset.name}</p><p className="my-1 line-clamp-2 text-xs text-slate-500">{asset.description}</p><p className="text-xs text-slate-500">{asset.kind === 'video' ? '视频' : '音频'} · {asset.duration.toFixed(2)} 秒</p><button disabled={disabled} onClick={() => asset.kind === 'video' ? onVideo(asset) : onAudio(asset)} className="editor-button mt-2 w-full">{asset.kind === 'video' ? '加入时间轴' : '添加背景音乐'}</button>{asset.kind === 'audio' ? <button disabled={disabled || !onVoice} onClick={() => onVoice?.(asset)} className="editor-button mt-2 w-full">用作选中镜头配音</button> : null}</article>)}</div>
    {!assets.isPending && !assets.data?.assets.length ? <p className="text-xs text-slate-500">暂无素材。可先在“成片”生成视频，或从本机导入。</p> : null}
  </section>
}
