'use client'
import { useState } from 'react'
import type { useAiEdit } from '../hooks/useAiEdit'
import type { VideoEditorProject } from '../types/editor.types'

export function AiEditPanel({ ai, project, applyProject, disabled }: { ai: ReturnType<typeof useAiEdit>; project: VideoEditorProject; applyProject: (project: VideoEditorProject) => void; disabled: boolean }) {
  const [instruction, setInstruction] = useState('保留全部镜头和完整台词，按故事发生顺序排列，使用自然的硬切，保持叙事连贯。')
  const [allowTrim, setAllowTrim] = useState(false)
  return <section className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
    <h2 className="font-semibold">本地 AI 智能剪辑</h2>
    <p className="text-xs leading-5 text-slate-600">根据镜头说明、字幕与时长编排，不会自动识别视频画面。先生成建议，预览后再应用。</p>
    <label className="block text-sm">剪辑要求<textarea aria-label="剪辑要求" value={instruction} maxLength={2000} onChange={(event) => setInstruction(event.target.value)} rows={4} className="mt-1 w-full rounded-lg border bg-white p-2" /></label>
    <label className="flex gap-2 text-xs"><input type="checkbox" checked={allowTrim} onChange={(event) => setAllowTrim(event.target.checked)} />允许裁剪镜头（可能截断台词）</label>
    <button disabled={disabled || ai.busy || !project.timeline.length || instruction.trim().length < 2} onClick={() => void ai.generate(project, instruction, allowTrim)} className="editor-primary w-full">{ai.busy ? '本地模型正在生成建议…' : '生成智能剪辑建议'}</button>
    {ai.error ? <p role="alert" className="break-words text-xs text-red-700">{ai.error}</p> : null}
    {ai.proposal ? <div className="space-y-3 rounded-lg bg-white p-3"><p className="whitespace-pre-wrap text-sm">{ai.proposal.summary}</p><p className="text-xs text-slate-500">建议保留 {ai.proposal.project.timeline.length} 个镜头</p><div className="flex flex-wrap gap-2"><button onClick={() => ai.setPreview(!ai.preview)} className="editor-button">{ai.preview ? '返回当前时间轴' : '预览剪辑建议'}</button><button disabled={disabled} onClick={() => ai.apply(project, applyProject)} className="editor-primary">应用剪辑建议</button><button onClick={ai.discard} className="editor-button">丢弃建议</button></div></div> : null}
  </section>
}
