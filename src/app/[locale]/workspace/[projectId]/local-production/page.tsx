import { LocalStudio } from '@/features/local-production/LocalStudio'

export default async function LocalProductionPage({ params }: { params: Promise<{ locale: string; projectId: string }> }) {
  const { locale, projectId } = await params
  return <LocalStudio projectId={projectId} locale={locale} />
}
