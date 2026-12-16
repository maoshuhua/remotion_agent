# 动效制作流程与代码入口

本项目的创作规则集中在 [prompts/system.md](../../prompts/system.md)。[会话入口](../../src/agent/agent-session.js)使用 Pi 的 `DefaultResourceLoader` 加载该文件，关闭默认技能发现、外部扩展发现、项目上下文文件与提示模板。Web 与 CLI 都由模型根据需求自主设计分镜、画面与动效，运行时不读取 `docs/skill/` 下的文档。

## 从需求到交付

| 阶段 | 负责模块 | 核心输入与输出 |
|---|---|---|
| 理解需求与素材 | Web 的 [useChat](../../app/chat/use-chat.js) 提交文本、[参考图](../tools/image-uploads.md)、[参考视频](../tools/inspect-video.md)、画幅与时长；CLI 提交文本 | [请求解析](../../src/http/chat-request.js)校验参数与附件摘要，[会话入口](../../src/agent/agent-session.js)将[本轮规格](../../src/render/generation-spec.js)注入系统提示词 |
| 视频参考分析（按需） | [inspect_video](../tools/inspect-video.md)（`blueprint` / `motion` / `frames` / `audio`） | 提取原片分段节奏、前 3 秒钩子、色彩角色和 `0–1` 归一化布局槽位，指导复刻、泛化、A/B 裂变或风格参考 |
| 创意方向确认（按需） | Web 中方向未定且存在明显差异方案时，模型单独调用[人工选择工具](../tools/generate-form-for-info-collection.md) | 暂停当前轮次等待用户确认、填写自定义回答或跳过；恢复后沿用同一对话上下文继续执行 |
| 制定与同步计划 | 复杂任务按阶段调用 [update_plan](../tools/update-plan.md)（`creative` / `files` / `delivery`） | 维护完整步骤快照，驱动工作台进度栏、[动态推理分级](../../src/agent/reasoning-stage.js)与收尾计划核对 |
| 筹备工程与素材 | 纯代码单页新作优先 `hyperframes.compose`；多文件、带素材或三维工程使用 `hyperframes.prepare`；素材使用 [prepare_assets](../tools/batch-files.md)，声音使用 [generate_audio](../tools/generate-audio.md) | 初始化带本地 `gsap.min.js`、`variant.js`、`motion-kit.js`（`MotionKit`）和中文字体 `MotionSC` 的独立工程；后台并行生成 WAV 与字幕 |
| 代表镜头试拍（按需） | 复杂二维并排试拍 `snapshot`；三维镜头通过 [blender](../tools/blender.md) 执行 `build → preview → preview_range → assess → render` | 双机位对比、2–4 秒连续无声试拍与正式采样细节帧曝光复核，输出 `assets/3d/<shot>.mp4` |
| 视觉检查与评审 | `hyperframes.review` 并行运行 `check` 与 `snapshot`，模型看图后通过 `assess`（或合并进 `export` / `variants`）提交 8 维观察 | 校验当前源码树 SHA-256 摘要、浏览器诊断、灰度明暗与帧间变化率 `signals`；退回修改时下一轮自动附旧版拼图对照 |
| 导出、裂变与交付 | 单版调用 `hyperframes.export`，多版 A/B 调用 `hyperframes.variants`，最后调用 [present_files](../tools/present-files.md) | 经 [media_probe](../tools/hyperframes.md) 完整解码验收的 H.264 MP4；工作台渲染媒体卡片、A/B 同屏同步对比器及泛化快捷栏 |

## 谁决定画面与变体

模型按需求决定分镜、构图、动效、转场、声音与时间点。用户明确提出的要求优先；工作台设置中固定的画幅和时长由[生成约束](../../src/render/generation-spec.js)写入系统提示词，并在建工程、导出和验收时强制校验；智能比例与智能时长由模型结合平台、构图、文案和音轨长度自主决定。

[工程初始化](../../src/render/create-project.js)生成确定性的本地入口：

- GSAP 主时间轴 `window.__timelines.main` 初始处于暂停状态，所有动画按绝对秒数排布，`MotionKit.paint` 在字体和图片加载完成后自动重绘当前时刻，确保任意时间点抽帧与多线程渲染完全一致。
- `MotionKit.variant(defaults)` 递归合并 `window.__MOTION_VARIANT__`，将可替换的文案、图片路径、配色角色和钩子参数与时间轴骨架解耦，支撑后续一键换图泛化和 `hyperframes.variants` 批量 A/B 导出。
- `MotionKit.fitContain`、`fitCover` 与 `drawImageFit` 配合 `prepare_assets` 提取的图片宽高比、透明通道和主色板，保证不同尺寸素材装入槽位时不拉伸变形。

## 运行期协同、缓存与可观测性

- **运行中排队与插话**：Web 每条用户消息启动一轮后台任务。生成期间新发消息可选择[排队发送或插话引导](../queue-steer.md)（`queue` 在本轮完成后按 FIFO 自动续跑，`steer` 通过 `session.steer` 在当前步骤结束后实时注入运行中会话）。
- **提示词缓存与上下文治理**：[会话入口](../../src/agent/agent-session.js)通过 `retainVisualContext` 按阶梯批次裁剪早期工具拼图（保留最新预览与参考视频拼图），[模型配置](../../src/agent/model-config.js)将 Anthropic 缓存断点锚定在持久化历史末尾并跳过尾部临时提醒，最大化多步工具循环的 KV Cache 命中率。
- **轨迹观测**：工作台顶部支持「对话 / 轨迹」双视图切换，通过[轨迹调试器](../trajectory.md)实时查看系统提示词变更、每步模型请求 TTFT、思考过程、工具入参回执与 Token 缓存明细。
- **存储与边界**：会话历史与上传索引保存在 `.pi-state/`，动画工程与交付产物保存在共享的 `workspace/`。服务面向本机单用户运行，详见[总体设计文档](../design.md)。

## 自测命令

- `pnpm test`（或 `node --test test/*.test.js`）：使用本地模拟网关运行全套单元与集成测试（覆盖会话上下文、提示词缓存、计划追踪、队列插话、轨迹构建、问卷恢复与工具校验）。
- `HF_SMOKE=1 pnpm test`：在具备 Chromium headless shell 的 macOS Apple Silicon 环境额外执行真实 HyperFrames 抽帧、渲染、A/B 变体与音视频解码测试。
- `BLENDER_SMOKE=1 HF_SMOKE=1 pnpm test`：额外执行本机 Blender 建模、双机位预览、连续试拍与正式渲染联动测试。
