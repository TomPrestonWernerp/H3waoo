const stages = ['config', 'script', 'assets', 'text-storyboard', 'storyboard', 'videos', 'voice', 'editor'] as const
export function workspaceStage(value: string | null | undefined): typeof stages[number] {
  return stages.find((stage) => stage === value) || 'config'
}
