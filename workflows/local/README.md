# 本地人物、动态分镜与原生音视频工作流

这些是图片工作流，使用本机 Flux2 Klein 4B。H3 负责后续视频生成。

| 文件 | 用途 |
|---|---|
| character-quality.json | ComfyUI 可视化人物设定图工作流 |
| character-reference-quality.json | ComfyUI 可视化人物参考图工作流 |
| 对应 .api.json | 相同工作流的服务调用格式 |
| h3-native-voice-quality.json | H3 原生音视频与角色音色参考，25 步 |
| storyboard-dynamic-quality.json | 场景与多人物参考分支示例，25 个实际采样步骤 |

已安装的 ComfyUI 工作流列表中对应名称为 `06_Flux2_人物形象_3比2_质量25步`、`07_Flux2_人物参考图_3比2_质量25步`。也可以将此目录的可视化 JSON 拖入 ComfyUI。

两个工作流使用 864×576（3:2）、25 步 Euler、CFG 5；输出尺寸在「输出尺寸」节点设置，修改后要同时调整「质量采样」节点的宽、高。正向描述在「人物描述」节点修改。参考工作流在「参考人物图」节点选择或上传你自己的角色图，参考图经 VAE 编码后连接至正、负两路 ReferenceLatent。

模型文件：`flux-2-klein-base-4b.safetensors`、`qwen_3_4b_fp4_flux2.safetensors`、`flux2-vae.safetensors`。均已安装在本机 D 盘，无需再次下载。参考工作流的默认示例输入为 `waoowaoo/examples/character-reference.png`；该示例由本机模型真实生成，仅保存在 D 盘，不随源码提交。另一台电脑使用时须先上传自己的参考图。

本机输入位于 `D:\MinMaxH3\reference`，输出位于 `D:\MinMaxH3\output\waoowaoo\characters`。waoowaoo 人物入口动态构建同类工作流，并将结果保存回资产库。

参考图能帮助保持脸型、发型和服装，具体效果仍需检查。不要在另一个长视频任务进行中同时手工运行这些工作流；应用的批量人物任务按单显卡顺序执行。

ComfyUI 列表新增 `08_H3_角色音色参考_原生对白_质量25步` 和 `09_Flux2_动态多人物与场景_质量25步`。08 的音频加载节点用于指定角色的音色参考；CreateVideo 保留 H3 音频输出，不需要再次配音或对口型。当前安装的 H3 节点单次最多接受三个独立音色参考，多人对白可拆成镜头；这个限制不等于画面只能出现三个人。

09 的五个参考输入只是示例。应用按实际场景、人物、构图和前序画面数量创建 ReferenceLatent 分支，全部保留；总参考像素预算 2MP，单张最多 0.5MP。人数增加会减少每个人的细节预算，复杂多人镜头仍可能失败。应用使用角色设定图中的单人特写，避免把三视图当成多个角色；用户上传的单视角图片保留完整画面。

可用 `scripts/export-local-storyboard-workflow.ts` 和 `storyboard-reference-manifest.example.json` 导出自定义数量的 API 图。参考角色支持 `scene`、`character`、`composition`、`continuity`；continuity 作为前序场景布局参考，角色身份始终以 character 为准。输出文件必须是新文件。示例素材仅保存在本机 D 盘，源码不包含用户照片、声音或模型权重。

**应用中的本地视觉自检不属于这些 ComfyUI 图的节点。** waoowaoo 在取回输出后调用本地 Qwen3-VL 检查，再决定是否上传和入库。直接在 ComfyUI 点运行只生成媒体，需要自行检查。应用提交的真实图保存为运行目录中的 `workflow.api.json` 或 `<产物名>.api.json`，可用于复现参数。

新增 `h3-local-quality`、`h3-local-selflift`、`h3-local-x2`、`h3-local-selflift-x2` 的可视化 JSON 和 `.api.json`，对应本机 10–13 号图。先上传已确认分镜，在「准确对白」填写原文；该字段同时驱动提示词与本地 Whisper 检查，检查失败不会执行 SaveVideo。依赖安装入口为 `scripts/Install-H3Enhancements.ps1`。X2 解码使用 D 盘缓冲，不改声音 VAE。详情及视觉质量限制见 [融合验收说明](../../H3融合优化与问题核对-2026-10-16.md)。
