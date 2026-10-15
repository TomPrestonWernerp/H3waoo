'use client'
import { useLocale } from 'next-intl'
import { LocalEditor } from '@/features/local-production/LocalEditor'
import { useWorkspaceProvider } from '../WorkspaceProvider'
import { useWorkspaceStageRuntime } from '../WorkspaceStageRuntimeContext'

export default function EditorStageRoute() {
  const { projectId, episodeId } = useWorkspaceProvider()
  const runtime = useWorkspaceStageRuntime()
  const locale = useLocale()
  return <LocalEditor projectId={projectId} episodeId={episodeId || ''} locale={locale} onBack={() => runtime.onStageChange('videos')} />
}
