'use client'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import type { VideoEditorProject } from '@/features/video-editor/types/editor.types'
import { localApi } from './api'
const VideoEditorStage = dynamic(() => import('@/features/video-editor/components/VideoEditorStage'), { ssr: false, loading: () => <p className="p-8">正在加载剪辑器…</p> })

export function LocalEditor({ projectId, episodeId, locale, onBack }: { projectId: string; episodeId: string; locale: string; onBack?: () => void }) {
  const router = useRouter()
  const back = `/${locale}/workspace/${projectId}/local-production`
  const editor = useQuery({ queryKey: ['local-editor', projectId, episodeId], enabled: !!episodeId, queryFn: () => localApi<{ projectData: VideoEditorProject | null; outputUrl?: string | null }>(`/api/novel-promotion/${projectId}/editor?episodeId=${encodeURIComponent(episodeId)}`) })
  if (editor.data && episodeId) {
    const project = editor.data.projectData
    const initial = project ? { ...project, timeline: project.timeline.map((clip) => ({ ...clip, metadata: { ...clip.metadata, sourceDurationInFrames: clip.metadata.sourceDurationInFrames ?? (clip.trim?.from ?? 0) + clip.durationInFrames, embeddedSubtitles: clip.metadata.embeddedSubtitles ?? clip.src.includes('-dubbed.mp4') } })) } : undefined
    const output = editor.data.outputUrl
    return <VideoEditorStage key={episodeId} projectId={projectId} episodeId={episodeId} initialProject={initial} initialOutput={output ? output.startsWith('/api/files/') ? output : `/api/files/${output}` : null} onBack={onBack || (() => router.push(back))} />
  }
  return <main className="p-8"><Link href={back} className="underline">← 返回本地漫剧生产</Link><p role={editor.error ? 'alert' : 'status'} className="mt-4">{editor.error ? editor.error.message : episodeId ? '正在读取剪辑时间轴…' : '请先创建或选择一个剧集。'}</p></main>
}
