import type { LocalPlan, LocalContext } from '@/lib/local-production/types'
export function samplePlan(): LocalPlan {
  return { title: '屋顶来信', style: 'clean comic line art', characters: [{ id: 'c1', name: '小林', description: 'A young man with short black hair and a blue coat', voice: 'Ryan' }], locations: [{ id: 'l1', name: '屋顶', description: 'A city rooftop at sunset' }], shots: [{ id: 's1', characterIds: ['c1'], locationId: 'l1', speakerId: 'c1', description: 'A young man opens a letter', imagePrompt: 'A blue-coated man holding a letter on a rooftop', videoPrompt: 'He opens the letter, camera slowly approaches', narration: '小林终于等到了这封信。', duration: 5 }] }
}
export function sampleContext(): LocalContext {
  return { taskId: 'task-1', projectId: 'project-1', episodeId: 'episode-1', quality: 'preview', signal: new AbortController().signal, checkpoint: async () => {}, progress: async () => {} }
}
