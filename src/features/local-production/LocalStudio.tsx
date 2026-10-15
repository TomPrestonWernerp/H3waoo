'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LocalPlan, LocalQuality } from '@/lib/local-production/types'
import { PlanEditor } from './PlanEditor'
import { jsonRequest, localApi } from './api'

interface Episode { id: string; name: string; episodeNumber: number; novelText: string | null; plan: LocalPlan | null; outputUrl: string | null; task: { id: string; status: string; progress: number; errorMessage: string | null; message?: string | null } | null }
const STATUS_LABEL: Record<string, string> = { queued: '排队中', processing: '生成中', completed: '已完成', failed: '失败', dismissed: '已取消' }
interface Overview { episodes: Episode[]; runtime: { connected: boolean; stage: string; error: string } }

export function LocalStudio({ projectId, locale }: { projectId: string; locale: string }) {
  const endpoint = `/api/novel-promotion/${projectId}/local-production`
  const client = useQueryClient()
  const queryKey = ['local-production', projectId]
  const overview = useQuery({ queryKey, queryFn: () => localApi<Overview>(endpoint), refetchInterval: (query) => query.state.data?.episodes.some((episode) => episode.task && ['queued', 'processing'].includes(episode.task.status)) ? 3000 : false })
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState('')
  const [shotCount, setShotCount] = useState(3)
  const [quality, setQuality] = useState<LocalQuality>('quality')
  const [style, setStyle] = useState('Chinese comic illustration, clean line art, cinematic lighting, consistent faces and costumes')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = () => { void client.invalidateQueries({ queryKey }) }
  async function submit(operation: 'plan' | 'episode') {
    setBusy(true); setError('')
    try { await localApi(endpoint, jsonRequest({ operation, episodeIds: selected, shotCount, quality, style, locale })); refresh() } catch (value) { setError(value instanceof Error ? value.message : String(value)) } finally { setBusy(false) }
  }
  const data = overview.data
  const current = data?.episodes.find((episode) => episode.id === editing)
  const active = (episode: Episode) => !!episode.task && ['queued', 'processing'].includes(episode.task.status)
  return <main className="min-h-screen bg-slate-50 px-5 py-8 text-slate-900"><div className="mx-auto max-w-6xl space-y-6">
    <Link href={`/${locale}/workspace/${projectId}`} className="text-sm text-slate-600 hover:underline">← 返回项目工作台</Link>
    <header><h1 className="mt-4 text-3xl font-semibold tracking-tight">本地漫剧生产</h1><p className="mt-3 max-w-3xl text-slate-600">选择剧集，生成并检查分镜方案，再批量生成带原生对白、环境音和字幕的成片。模型按阶段轮流运行，任务失败后可继续已完成的部分。</p></header>
    {overview.isPending ? <p>正在读取项目…</p> : null}
    {overview.error ? <p role="alert" className="text-red-700">{overview.error.message}</p> : null}
    {data ? <>
      <div className={`rounded-xl border p-4 text-sm ${data.runtime.connected ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>{data.runtime.connected ? '本地模型服务已连接' : `本地模型服务未连接：${data.runtime.error}`}</div>
      <section className="rounded-2xl border border-slate-200 bg-white p-6"><div className="grid gap-5 md:grid-cols-3">
        <label className="text-sm font-medium">每集镜头数<input aria-label="每集镜头数" type="number" min={1} max={60} value={shotCount} onChange={(event) => setShotCount(Number(event.target.value))} className="mt-2 block w-full rounded-lg border p-2" /></label>
        <label className="text-sm font-medium">生成档位<select aria-label="生成档位" value={quality} onChange={(event) => setQuality(event.target.value as LocalQuality)} className="mt-2 block w-full rounded-lg border p-2"><option value="quality">质量优先 · 960×544 / 25 步视频</option><option value="preview">预览 · 608×352 / 20 步视频</option></select></label>
        <label className="text-sm font-medium">视觉风格<input aria-label="视觉风格" value={style} onChange={(event) => setStyle(event.target.value)} className="mt-2 block w-full rounded-lg border p-2" /></label>
      </div><p className="mt-4 text-sm text-slate-500">首次先选一集、三个镜头验证风格。长章节请先在项目中拆集，每集最多 18000 字；采用 H3 音画联合生成，保留原生对白与环境音，无需另配口型模型。先在资产库设计并保存角色音色，或在方案中上传声音样本。</p>
      <div className="mt-5 flex flex-wrap gap-3"><button disabled={busy || !selected.length || !data.runtime.connected} onClick={() => void submit('plan')} className="rounded-lg border border-slate-300 px-5 py-2.5 disabled:opacity-40">1. 生成分镜方案</button><button disabled={busy || !selected.length || !data.runtime.connected} onClick={() => void submit('episode')} className="rounded-lg bg-indigo-700 px-5 py-2.5 text-white disabled:opacity-40">2. 按已保存方案批量生产 / 继续</button><button onClick={refresh} className="px-3 text-sm text-slate-600">刷新状态</button></div>
      {error ? <p role="alert" className="mt-3 text-red-700">{error}</p> : null}</section>
      <section className="overflow-x-auto rounded-2xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-100"><tr><th className="p-4">选择</th><th className="p-4">剧集</th><th className="p-4">方案</th><th className="p-4">进度</th><th className="p-4">操作</th></tr></thead><tbody>{data.episodes.map((episode) => <tr key={episode.id} className="border-t border-slate-100"><td className="p-4"><input aria-label={`选择${episode.name}`} type="checkbox" disabled={active(episode)} checked={selected.includes(episode.id)} onChange={(event) => setSelected((items) => event.target.checked ? [...items, episode.id] : items.filter((id) => id !== episode.id))} /></td><td className="p-4">第 {episode.episodeNumber} 集 · {episode.name}<div className="mt-1 text-xs text-slate-500">{episode.novelText?.length || 0} 字</div></td><td className="p-4">{episode.plan ? `${episode.plan.shots.length} 个镜头` : '待生成'}</td><td className="max-w-xs p-4">{episode.task ? `${STATUS_LABEL[episode.task.status] || episode.task.status} · ${episode.task.progress}%` : '未开始'}{episode.task?.message ? <p className="mt-1 text-xs text-slate-500">{episode.task.message}</p> : null}{episode.task?.errorMessage ? <p className="mt-1 break-words text-red-700">{episode.task.errorMessage}</p> : null}</td><td className="p-4"><div className="flex flex-wrap gap-3">{episode.plan ? <button onClick={() => setEditing(episode.id)} className="text-indigo-700 underline">编辑方案</button> : null}{episode.outputUrl ? <><a href={episode.outputUrl} target="_blank" rel="noreferrer" className="text-emerald-700 underline">查看成片</a><Link href={`/${locale}/workspace/${projectId}/local-production/editor?episodeId=${episode.id}`} className="text-indigo-700 underline">编辑成片</Link></> : null}</div></td></tr>)}</tbody></table>{!data.episodes.length ? <p className="p-6 text-slate-600">请先返回工作台导入小说并创建剧集。</p> : null}</section>
      {current?.plan ? <PlanEditor key={current.id + JSON.stringify(current.plan)} endpoint={endpoint} episodeId={current.id} plan={current.plan} onSaved={refresh} disabled={active(current)} /> : null}
    </> : null}
  </div></main>
}
