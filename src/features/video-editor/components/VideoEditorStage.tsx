'use client'
import { useLocale } from 'next-intl'
import { useEditorState } from '../hooks/useEditorState'
import { useEditorExport } from '../hooks/useEditorExport'
import { useAiEdit } from '../hooks/useAiEdit'
import type { VideoEditorProject } from '../types/editor.types'
import { calculateTimelineDuration, framesToTime } from '../utils/time-utils'
import { RemotionPreview } from './Preview'
import { Timeline } from './Timeline'
import { MediaLibrary, assetClip } from './MediaLibrary'
import { ClipProperties } from './ClipProperties'
import { AudioTracks } from './AudioTracks'
import { AiEditPanel } from './AiEditPanel'

export function VideoEditorStage({ projectId, episodeId, initialProject, initialOutput, onBack }: { projectId: string; episodeId: string; initialProject?: VideoEditorProject; initialOutput?: string | null; onBack?: () => void }) {
  const locale = useLocale()
  const state = useEditorState({ episodeId, initialProject })
  const exporter = useEditorExport(projectId, episodeId, locale, initialOutput)
  const ai = useAiEdit(projectId, episodeId, locale)
  const project = state.project
  const display = ai.preview && ai.proposal ? ai.proposal.project : project
  const total = calculateTimelineDuration(display.timeline)
  const selectedIndex = project.timeline.findIndex((clip) => clip.id === state.timelineState.selectedClipId)
  const selected = project.timeline[selectedIndex]
  const editingDisabled = exporter.busy || ai.preview
  return <div className="editor-shell min-h-screen bg-slate-50 text-slate-900">
    <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b bg-white px-5 py-3">
      <button className="editor-button" onClick={onBack}>← 返回</button><h1 className="mr-auto font-semibold">AI 剪辑工作台</h1>
      <span className="text-xs tabular-nums text-slate-500">{framesToTime(state.timelineState.currentFrame, display.config.fps)} / {framesToTime(total, display.config.fps)}</span>
      <button className="editor-button" disabled={!state.canUndo || editingDisabled} onClick={state.undo}>撤销</button><button className="editor-button" disabled={!state.canRedo || editingDisabled} onClick={state.redo}>重做</button>
      <button className="editor-button" disabled={exporter.busy || ai.busy || ai.preview} onClick={() => void exporter.save(project, state.markSaved)}>{state.isDirty ? '保存 *' : '保存'}</button>
      <button className="editor-primary" disabled={exporter.busy || ai.busy || ai.preview || !project.timeline.length} onClick={() => void exporter.render(project, state.markSaved)}>导出视频</button>
      {exporter.output && !state.isDirty ? <a href={exporter.output} target="_blank" rel="noreferrer" download className="text-sm text-indigo-700 underline">下载导出视频</a> : null}
    </header>
    {exporter.message ? <p role="status" className="border-b bg-emerald-50 px-5 py-2 text-sm text-emerald-800">{exporter.message}</p> : null}
    {exporter.error ? <p role="alert" className="break-words bg-red-50 px-5 py-2 text-sm text-red-700">{exporter.error}</p> : null}
    {ai.preview ? <div className="flex flex-wrap items-center gap-4 bg-indigo-100 px-5 py-3 text-sm"><strong>正在预览 AI 建议，当前时间轴尚未更改</strong><button className="editor-primary" onClick={() => ai.apply(project, state.applyProject)}>应用剪辑建议</button><button className="editor-button" onClick={() => ai.setPreview(false)}>返回当前时间轴</button></div> : null}
    <div className="grid items-start gap-4 p-4 xl:grid-cols-[280px_minmax(0,1fr)_280px]">
      <aside className="order-2 space-y-5 rounded-xl border bg-white p-4 xl:order-1"><AiEditPanel ai={ai} project={project} applyProject={state.applyProject} disabled={exporter.busy} /><MediaLibrary projectId={projectId} episodeId={episodeId} disabled={editingDisabled} onVideo={(asset) => { const id = state.addClip(assetClip(asset, project.config.fps)); state.selectClip(id) }} onAudio={(asset) => state.addBgm({ src: asset.src, startFrame: 0, durationInFrames: Math.min(Math.floor(asset.duration * project.config.fps), calculateTimelineDuration(project.timeline) || Math.floor(asset.duration * project.config.fps)), volume: 0.2, fadeIn: project.config.fps, fadeOut: project.config.fps })} onVoice={selected ? (asset) => state.updateClip(selected.id, { attachment: { ...selected.attachment, audio: { src: asset.src, volume: 1 } } }) : undefined} /></aside>
      <section className="order-1 min-w-0 space-y-4 xl:order-2"><div className="overflow-hidden rounded-xl border bg-white" style={{ minHeight: 320 }}><RemotionPreview project={display} currentFrame={Math.min(state.timelineState.currentFrame, Math.max(0, total - 1))} playing={state.timelineState.playing} onFrameChange={state.seek} onPlayingChange={(playing) => playing ? state.play() : state.pause()} /></div><div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white p-3"><button className="editor-primary" disabled={!total} onClick={() => state.timelineState.playing ? state.pause() : state.play()}>{state.timelineState.playing ? '暂停预览' : '播放预览'}</button><button className="editor-button" onClick={() => { state.pause(); state.seek(0) }}>回到开头</button><label className="ml-auto text-xs">输出画幅<select aria-label="输出画幅" disabled={editingDisabled} value={`${project.config.width}x${project.config.height}`} onChange={(event) => { const [width, height] = event.target.value.split('x').map(Number); state.updateConfig({ ...project.config, width, height }) }} className="ml-2 rounded border p-2"><option value="960x544">横屏 960×544</option><option value="544x960">竖屏 544×960</option><option value="1920x1080">横屏 1920×1080（放大）</option></select></label></div><Timeline clips={display.timeline} bgmTrack={display.bgmTrack} timelineState={state.timelineState} config={display.config} disabled={editingDisabled} onReorder={state.reorderClips} onSelectClip={state.selectClip} onZoomChange={state.setZoom} onSeek={state.seek} /><p className="text-xs text-slate-500">点击镜头编辑，拖动或使用前移／后移排序。修改画幅会裁切或放大画面。AI 建议可撤销；导出前会自动保存。</p></section>
      <aside className="order-3 space-y-6 rounded-xl border bg-white p-4">{selected ? <ClipProperties key={selected.id + ':' + (selected.trim?.from ?? 0) + ':' + selected.durationInFrames} clip={selected} index={selectedIndex} count={project.timeline.length} fps={project.config.fps} disabled={editingDisabled} update={(changes) => state.updateClip(selected.id, changes)} move={state.reorderClips} remove={() => { state.removeClip(selected.id); state.selectClip(null) }} /> : <p className="text-sm text-slate-500">选择时间轴上的镜头，调整裁剪、字幕、音量与转场。</p>}<AudioTracks tracks={project.bgmTrack} fps={project.config.fps} disabled={editingDisabled} update={state.updateBgm} remove={state.removeBgm} /></aside>
    </div>
    <style jsx global>{`
      .editor-shell .editor-button{border:1px solid #cbd5e1;background:white;border-radius:8px;padding:7px 11px;font-size:12px;line-height:1.5}
      .editor-shell .editor-primary{background:#4338ca;color:white;border-radius:8px;padding:8px 12px;font-size:12px;line-height:1.5}
      .editor-shell button:disabled,.editor-shell fieldset:disabled{opacity:.45;cursor:not-allowed}
      .editor-shell .editor-input{display:block;width:100%;border:1px solid #cbd5e1;border-radius:8px;background:white;padding:7px;margin-top:5px;font-size:12px}
      .editor-shell button:focus-visible,.editor-shell input:focus-visible,.editor-shell textarea:focus-visible{outline:2px solid #6366f1;outline-offset:2px}
    `}</style>
  </div>
}
export default VideoEditorStage
