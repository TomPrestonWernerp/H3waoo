'use client'
import { useEffect, useState } from 'react'
import { localApi, jsonRequest } from '@/features/local-production/api'
import type { VideoEditorProject } from '../types/editor.types'
import type { EditorProposal } from '@/lib/local-production/ai-editor'

export function useAiEdit(projectId: string, episodeId: string, locale: string) {
  const [job, setJob] = useState<{ id: string; base: string } | null>(null)
  const [proposal, setProposal] = useState<(EditorProposal & { base: string }) | null>(null)
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  const [preview, setPreview] = useState(false)
  useEffect(() => {
    if (!job) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const { task } = await localApi<{ task: { status: string; errorMessage: string | null; result: EditorProposal } }>(`/api/tasks/${job!.id}`)
        if (stopped) return
        if (task.status === 'completed') { setProposal({ ...task.result, base: job!.base }); setJob(null); return }
        if (task.status === 'failed' || task.status === 'dismissed') throw new Error(task.errorMessage || '智能剪辑任务已取消')
        timer = setTimeout(() => void poll(), 2000)
      } catch (value) { if (!stopped) { setError(value instanceof Error ? value.message : String(value)); setJob(null) } }
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [job])
  async function generate(project: VideoEditorProject, instruction: string, allowTrim: boolean) {
    setError(''); setStarting(true); setProposal(null); setPreview(false)
    try {
      const result = await localApi<{ taskId: string }>(`/api/novel-promotion/${projectId}/editor/ai`, jsonRequest({ episodeId, project, instruction, allowTrim, locale }))
      setJob({ id: result.taskId, base: JSON.stringify(project) })
    } catch (value) { setError(value instanceof Error ? value.message : String(value)) } finally { setStarting(false) }
  }
  function apply(current: VideoEditorProject, applyProject: (value: VideoEditorProject) => void) {
    if (!proposal) return
    if (JSON.stringify(current) !== proposal.base) { setError('生成建议后时间轴已修改，请重新生成建议，避免覆盖你的修改'); setPreview(false); return }
    applyProject(proposal.project); setProposal(null); setPreview(false)
  }
  return { generate, apply, proposal, busy: starting || !!job, error, preview, setPreview, discard: () => { setProposal(null); setPreview(false); setError('') } }
}
