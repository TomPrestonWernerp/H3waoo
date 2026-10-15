# 本地人物工作流

这些是图片工作流，使用本机 Flux2 Klein 4B。H3 负责后续视频生成。

| 文件 | 用途 |
|---|---|
| character-quality.json | ComfyUI 可视化人物设定图工作流 |
| character-reference-quality.json | ComfyUI 可视化人物参考图工作流 |
| 对应 .api.json | 相同工作流的服务调用格式 |

已安装的 ComfyUI 工作流列表中对应名称为 `06_Flux2_人物形象_3比2_质量25步`、`07_Flux2_人物参考图_3比2_质量25步`。也可以将此目录的可视化 JSON 拖入 ComfyUI。

两个工作流使用 864×576（3:2）、25 步 Euler、CFG 5；输出尺寸在「输出尺寸」节点设置，修改后要同时调整「质量采样」节点的宽、高。正向描述在「人物描述」节点修改。参考工作流在「参考人物图」节点选择或上传你自己的角色图，参考图经 VAE 编码后连接至正、负两路 ReferenceLatent。

模型文件：`flux-2-klein-base-4b.safetensors`、`qwen_3_4b_fp4_flux2.safetensors`、`flux2-vae.safetensors`。均已安装在本机 D 盘，无需再次下载。参考工作流的默认示例输入为 `waoowaoo/examples/character-reference.png`；该示例由本机模型真实生成，仅保存在 D 盘，不随源码提交。另一台电脑使用时须先上传自己的参考图。

本机输入位于 `D:\MinMaxH3\reference`，输出位于 `D:\MinMaxH3\output\waoowaoo\characters`。waoowaoo 人物入口动态构建同类工作流，并将结果保存回资产库。

参考图能帮助保持脸型、发型和服装，具体效果仍需检查。不要在另一个长视频任务进行中同时手工运行这些工作流；应用的批量人物任务按单显卡顺序执行。
