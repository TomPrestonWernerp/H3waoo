'use client'

import { useState } from 'react'
import type { LocalModelCatalog } from '@/lib/local-production/model-definitions'

export function LocalModelsPanel({ catalog, refresh, apply }: { catalog: LocalModelCatalog; refresh: () => Promise<void>; apply: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setNotice('')
    try { await action(); setNotice(success) } catch (error) { setNotice(error instanceof Error ? error.message : String(error)) } finally { setBusy(false) }
  }
  const ready = catalog.models.filter((model) => model.type !== 'audio').every((model) => model.ready)
  return <section className="glass-surface rounded-2xl p-4" aria-label="本地模型配置">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">本地 ComfyUI / 本地模型</h2>
      <button type="button" disabled={busy} onClick={() => void run(refresh, '已重新读取本机模型清单')} className="glass-btn-base glass-btn-secondary px-3 py-1.5 text-xs">{busy ? '处理中…' : '刷新本地模型'}</button>
    </div>
    <p className="mt-2 text-xs text-[var(--glass-text-secondary)]">视频由本机 MiniMax H3 工作流生成，无需云端 API Key。文字、图片和配音分别使用下面的本地模型。</p>
    <div className="mt-3 flex flex-wrap gap-3 text-xs">
      <span>ComfyUI：{catalog.services.comfy.connected ? '已连接' : `未连接 · ${catalog.services.comfy.error || '服务未启动'}`}</span>
      <span>本地运行时：{catalog.services.runtime.connected ? '已连接' : `未连接 · ${catalog.services.runtime.error || '服务未启动'}`}</span>
    </div>
    <ul className="my-3 space-y-2 text-sm">{catalog.models.map((model) => <li key={model.modelKey} className="glass-surface-soft rounded-lg p-2">
      <div className="flex flex-wrap justify-between gap-2"><span>{model.name}</span><span className={model.ready ? 'text-emerald-600' : 'text-red-600'}>{model.ready ? '就绪' : '不可用'}</span></div>
      {model.issues.length > 0 && <p className="mt-1 break-words text-xs text-red-600">{model.issues.join('；')}</p>}
    </li>)}</ul>
    <p className="mb-3 text-xs text-[var(--glass-text-secondary)]">图像质量档为 960×544 / 544×960，视频为 960×544 / 544×960、24 fps、单镜头 2–10 秒。配音请在「本地漫剧生产」中选择预置音色；本机尚未部署独立口型同步工作流。</p>
    <button type="button" disabled={busy || !ready} onClick={() => void run(apply, '已应用本地默认模型。已有项目请在项目「配置」中选择本地模型。')} className="glass-btn-base glass-btn-primary px-3 py-2 text-sm">使用本地模型作为默认配置</button>
    {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
    <details className="mt-3 text-xs"><summary className="cursor-pointer">ComfyUI 已发现的权重文件（含编码器 / VAE / LoRA）</summary>
      {Object.entries(catalog.files).map(([category, files]) => <div key={category} className="mt-2"><strong>{category}</strong><ul className="mt-1 space-y-1 break-all">{files.map((file) => <li key={file}>{file}</li>)}</ul></div>)}
    </details>
  </section>
}
