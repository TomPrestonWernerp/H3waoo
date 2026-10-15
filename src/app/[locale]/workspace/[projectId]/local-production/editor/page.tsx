import { LocalEditor } from '@/features/local-production/LocalEditor'

export default async function LocalEditorPage({ params, searchParams }: { params: Promise<{ locale: string; projectId: string }>; searchParams: Promise<{ episodeId?: string }> }) {
  const { locale, projectId } = await params
  const { episodeId } = await searchParams
  return <LocalEditor projectId={projectId} episodeId={episodeId || ''} locale={locale} />
}
