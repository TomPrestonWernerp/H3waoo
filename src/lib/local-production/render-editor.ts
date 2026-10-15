import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { prisma } from '@/lib/prisma'
import { getSignedUrl, uploadToCOS } from '@/lib/cos'
import { episodeDirectory } from './config'
import { withLocalGpu } from './gpu-lock'
import { runtimeRequest } from './runtime'
import type { LocalContext } from './types'
import { validateEditorProject } from '@/features/video-editor/utils/project-validation'

export async function renderLocalEditor(context: LocalContext) {
  return withLocalGpu(context.signal, context.checkpoint, async () => {
    await runtimeRequest('/activate', { stage: 'idle' }, context.signal)
    const editor = await prisma.videoEditorProject.findUnique({ where: { episodeId: context.episodeId } })
    if (!editor) throw new Error('Save the editor project before exporting')
    const project = validateEditorProject(JSON.parse(editor.projectData) as unknown, context.episodeId)
    if (project.episodeId !== context.episodeId || !Array.isArray(project.timeline) || project.timeline.length === 0) throw new Error('Editor timeline is empty or belongs to another episode')
    if (![project.config.fps, project.config.width, project.config.height].every((value) => Number.isFinite(value) && value > 0)) throw new Error('Invalid editor output dimensions')
    for (const clip of project.timeline) if (!Number.isInteger(clip.durationInFrames) || clip.durationInFrames <= 0 || typeof clip.src !== 'string') throw new Error('Each editor clip needs a valid source and duration')
    const fetchable = (source: string) => {
      const url = source.startsWith('images/') || source.startsWith('video/') || source.startsWith('voice/') ? getSignedUrl(source, 7200) : source
      return url.startsWith('/') ? new URL(url, process.env.LOCAL_RENDER_ORIGIN || process.env.NEXTAUTH_URL || 'http://127.0.0.1:3000').href : url
    }
    const props = { clips: project.timeline.map((clip) => ({ ...clip, src: fetchable(clip.src), attachment: clip.attachment ? { ...clip.attachment, audio: clip.attachment.audio ? { ...clip.attachment.audio, src: fetchable(clip.attachment.audio.src) } : undefined } : undefined })), bgmTrack: project.bgmTrack.map((track) => ({ ...track, src: fetchable(track.src) })), config: project.config }
    const directory = path.join(episodeDirectory(context.projectId, context.episodeId), 'editor', context.quality, String(Date.now()))
    await mkdir(directory, { recursive: true })
    const propsFile = path.join(directory, 'props.json')
    const output = path.join(directory, 'episode.mp4')
    await writeFile(propsFile, JSON.stringify(props), 'utf8')
    await prisma.videoEditorProject.update({ where: { id: editor.id }, data: { renderStatus: 'rendering' } })
    try {
      await context.progress(15, '正在本地渲染时间轴、字幕和音轨')
      // Windows owns the installed browser, models and D-drive media. Rendering
      // through the same authenticated runtime avoids WSL browser incompatibilities.
      await runtimeRequest('/render-editor', { props, destination: output }, context.signal)
      await context.checkpoint()
      const key = await uploadToCOS(await readFile(output), `video/local/${context.projectId}/${context.episodeId}/editor-${Date.now()}.mp4`)
      await prisma.videoEditorProject.update({ where: { id: editor.id }, data: { renderStatus: 'completed', outputUrl: key } })
      return { episodeId: context.episodeId, outputUrl: key }
    } catch (error) {
      await prisma.videoEditorProject.update({ where: { id: editor.id }, data: { renderStatus: 'failed' } })
      throw error
    }
  })
}
