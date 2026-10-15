'use client'

import { useState } from 'react'
import type { LocalPlan } from '@/lib/local-production/types'
import { localApi, jsonRequest } from './api'

export function PlanEditor({ endpoint, episodeId, plan, onSaved, disabled }: { endpoint: string; episodeId: string; plan: LocalPlan; onSaved: () => void; disabled: boolean }) {
  const [draft, setDraft] = useState(JSON.stringify(plan, null, 2))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function upload(file: File | undefined, group: 'characters' | 'locations' | 'shots', index: number, field: 'reference' | 'voiceReference' | 'motionReference' | 'imageReference') {
    if (!file) return
    setBusy(true); setError('')
    try {
      const data = new FormData(); data.set('episodeId', episodeId); data.set('file', file)
      const result = await localApi<{ reference: string }>(endpoint, { method: 'PUT', body: data })
      const next = JSON.parse(draft) as LocalPlan
      const item = next[group][index]
      Object.assign(item, { [field]: result.reference })
      setDraft(JSON.stringify(next, null, 2))
    } catch (value) { setError(value instanceof Error ? value.message : String(value)) } finally { setBusy(false) }
  }
  async function save() {
    setBusy(true); setError('')
    try { await localApi(endpoint, jsonRequest({ episodeId, plan: JSON.parse(draft) as unknown }, 'PUT')); onSaved() } catch (value) { setError(value instanceof Error ? value.message : String(value)) } finally { setBusy(false) }
  }
  return <section className="rounded-2xl border border-slate-200 bg-white p-6 text-slate-900">
    <h2 className="text-xl font-semibold">检查分镜与参考素材</h2>
    <p className="mt-2 text-sm text-slate-600">确认人物外观、音色、台词和镜头动作。上传参考素材后请保存方案；人物参考图可在不同剧集中重复使用。</p>
    <div className="mt-5 grid gap-4 md:grid-cols-2">
      {plan.characters.map((character, index) => <label key={character.id} className="rounded-lg bg-slate-50 p-3 text-sm">{character.name} · 角色参考图<input aria-label={`${character.name}角色参考图`} className="mt-2 block w-full" type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || busy} onChange={(event) => void upload(event.target.files?.[0], 'characters', index, 'reference')} /></label>)}
      {plan.characters.map((character, index) => <label key={`voice-${character.id}`} className="rounded-lg bg-slate-50 p-3 text-sm">{character.name} · 音色参考（只参考音色，H3 生成新台词）<input aria-label={`${character.name}音色参考`} className="mt-2 block w-full" type="file" accept="audio/wav,audio/mpeg,audio/mp4" disabled={disabled || busy} onChange={(event) => void upload(event.target.files?.[0], 'characters', index, 'voiceReference')} /></label>)}
      {plan.locations.map((location, index) => <label key={location.id} className="rounded-lg bg-slate-50 p-3 text-sm">{location.name} · 场景参考图<input aria-label={`${location.name}场景参考图`} className="mt-2 block w-full" type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || busy} onChange={(event) => void upload(event.target.files?.[0], 'locations', index, 'reference')} /></label>)}
    </div>
    <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">逐镜头上传分镜图或动作视频</summary><div className="mt-3 grid gap-3 md:grid-cols-2">{plan.shots.map((shot, index) => <div key={shot.id} className="rounded-lg border border-slate-200 p-3 text-sm"><p>{index + 1}. {shot.narration}</p><label className="mt-2 block">分镜参考图<input aria-label={`镜头${index + 1}参考图`} type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || busy} onChange={(event) => void upload(event.target.files?.[0], 'shots', index, 'imageReference')} /></label><label className="mt-2 block">动作参考视频（MP4）<input aria-label={`镜头${index + 1}动作视频`} type="file" accept="video/mp4" disabled={disabled || busy} onChange={(event) => void upload(event.target.files?.[0], 'shots', index, 'motionReference')} /></label></div>)}</div></details>
    <label className="mt-5 block text-sm font-medium" htmlFor="local-plan-json">完整方案（可编辑）</label>
    <textarea id="local-plan-json" value={draft} disabled={disabled || busy} onChange={(event) => setDraft(event.target.value)} className="mt-2 min-h-80 w-full rounded-lg border border-slate-300 p-3 font-mono text-xs" spellCheck={false} />
    {error ? <p role="alert" className="mt-3 text-red-700">{error}</p> : null}
    <button type="button" disabled={disabled || busy} onClick={() => void save()} className="mt-4 rounded-lg bg-slate-900 px-5 py-2.5 text-white disabled:opacity-40">{busy ? '处理中…' : '保存方案与参考素材'}</button>
  </section>
}
