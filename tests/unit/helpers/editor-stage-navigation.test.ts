import { describe, expect, it, vi } from 'vitest'
vi.mock('react', () => ({ useMemo: (factory: () => unknown) => factory() }))
import { workspaceStage } from '@/lib/novel-promotion/workspace-stage'
import { useWorkspaceProjectSnapshot } from '@/app/[locale]/workspace/[projectId]/modes/novel-promotion/hooks/useWorkspaceProjectSnapshot'
import { useWorkspaceStageNavigation } from '@/app/[locale]/workspace/[projectId]/modes/novel-promotion/hooks/useWorkspaceStageNavigation'

describe('AI editor workspace entry regressions', () => {
  it('URL selects editor -> snapshot keeps editor rather than redirecting to videos', () => {
    const props = { project: { novelPromotionData: { characters: [], locations: [] } }, urlStage: workspaceStage('editor') } as Parameters<typeof useWorkspaceProjectSnapshot>[0]
    expect(useWorkspaceProjectSnapshot(props).currentStage).toBe('editor')
  })
  it('empty episode -> AI editor navigation remains available for importing media', () => {
    const items = useWorkspaceStageNavigation({ isAnyOperationRunning: false, episode: null, projectCharacterCount: 0, episodeStoryboards: [], t: (key) => key })
    const editor = items.find((item) => item.id === 'editor')!
    expect(editor.id).toBe('editor')
    expect(editor.disabled).not.toBe(true)
    expect(editor.status).toBe('empty')
  })
})
