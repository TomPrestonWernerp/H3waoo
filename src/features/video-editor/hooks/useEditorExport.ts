'use client'
import { useEffect, useState } from 'react'
import { useEditorActions } from './useEditorActions'
import { localApi } from '@/features/local-production/api'
import type { VideoEditorProject } from '../types/editor.types'

export function useEditorExport(projectId: string, episodeId: string, locale: string, initialOutput?: string | null) {
  const { saveProject, startRender, getRenderStatus } = useEditorActions({ projectId, episodeId })
  const [job, setJob] = useState<{ id: string; editorId: string } | null>(null)
  const [starting, setStarting] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [output, setOutput] = useState(initialOutput || null)
  useEffect(() => {
    if (!job) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const { task } = await localApi<{ task: { status: string; progress: number; errorMessage: string | null } }>(`/api/tasks/${job!.id}`)
        if (stopped) return
        if (task.status === 'failed' || task.status === 'dismissed') throw new Error(task.errorMessage || '导出任务已取消')
        if (task.status === 'completed') {
          const result = await getRenderStatus(job!.editorId) as { outputUrl: string | null }
          if (!result.outputUrl) throw new Error('导出完成但缺少下载文件')
          if (!stopped) { setOutput(result.outputUrl); setMessage('导出完成'); setJob(null) }
          return
        }
        setMessage(`正在本地导出 ${task.progress}%`)
        timer = setTimeout(() => void poll(), 2000)
      } catch (value) { if (!stopped) { setError(value instanceof Error ? value.message : String(value)); setJob(null) } }
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [job, getRenderStatus])
  async function save(project: VideoEditorProject, markSaved: () => void) {
    setError(''); setStarting(true)
    try { const result = await saveProject(project) as { id: string }; markSaved(); setMessage('已保存'); return result } catch (value) { setError(value instanceof Error ? value.message : String(value)); return null } finally { setStarting(false) }
  }
  async function render(project: VideoEditorProject, markSaved: () => void) {
    setError(''); setStarting(true); setOutput(null)
    try {
      const saved = await saveProject(project) as { id: string }
      markSaved()
      const result = await startRender(locale) as { taskId: string }
      setJob({ id: result.taskId, editorId: saved.id }); setMessage('正在排队导出')
    } catch (value) { setError(value instanceof Error ? value.message : String(value)) } finally { setStarting(false) }
  }
  return { save, render, busy: starting || !!job, message, error, output }
}
