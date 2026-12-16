# 动效制作流程与代码入口

本项目的制作规则集中在 [prompts/system.md](../../prompts/system.md)。[会话入口](../../src/agent/agent-session.js)使用 Pi 的 `DefaultResourceLoader` 加载该文件，关闭默认技能发现、外部扩展发现、项目上下文文件与提示模板。Web 与 CLI 都由模型根据需求设计画面和动效。HyperFrames 通过[渲染工具](../tools/hyperframes.md)接入，运行时不读取 `docs/skill/` 下的文档。

## 从需求到交付

| 阶段 | 谁负责 | 输出 |
|---|---|---|
| 理解需求 | Web 的 [useChat](../../app/chat/use-chat.js) 提交文字、[参考图](../tools/image-uploads.md)、画幅和时长，CLI 提交文字 | [请求解析](../../src/http/chat-request.js)校验 Web 参数，[会话](../../src/agent/agent-session.js)注入本轮规格 |
| 创意选择 | Web 中需要选择创意方向时，模型自行构思候选，单独调用[人工选择工具](../tools/generate-form-for-info-collection.md) | 用户选择、自填或按需跳过后继续同一轮工作。已定方案或要求直接制作时跳过此阶段 |
| 制定计划 | 复杂任务按阶段使用 [update_plan](../tools/update-plan.md) | 完整的步骤快照与当前进度 |
| 筹备工程 | 新建使用 hyperframes.prepare，改稿先读取原工程。需要声音时使用 [generate_audio](../tools/generate-audio.md) | 带 GSAP、中文字体和时间轴的独立工程，音频在本地落盘 |
| 代表镜头 | 复杂新作先比较两版构图，三维镜头通过 [Blender](../tools/blender.md) 连续试拍 | 关键动作前中后与机位取舍 |
| 制作与复核 | 模型编写场景，hyperframes.review 返回诊断和拼图，模型通过 assess 记录观察和修改意见 | 与当前源码摘要对应的检查结果和画面 |
| 导出与交付 | hyperframes.export 渲染并验收，[present_files](../tools/present-files.md)交付 | MP4、检测结果以及按用户要求提供的源码或其他文件 |

## 谁决定画面

模型按需求决定分镜、构图、动效、转场、声音与时间点。用户明确的内容优先，本轮在设置中固定的规格由[生成约束](../../src/render/generation-spec.js)写入提示并在建工程和验收时检查。智能画幅和时长允许模型自行决定。工具不会单独生成创意简报或分镜。

[工程初始化](../../src/render/create-project.js)写入空白入口。通过工作区内的 read、write、edit 和批量文件工具组织 HTML、CSS、SVG、Canvas 或 JS。素材使用工程内相对路径。GSAP 时间轴初始暂停，按秒明确指定动画起点，保证任意时间抽帧可重建相同画面。图片数量、文字可读性、遮挡、尾帧停留等由模型结合预览核对。

## 运行边界与自测

Web 每条用户消息建立一轮任务，人工选择会在原轮内暂停并重新建立 Pi 会话。会话历史在 `.pi-state/chats/`，工程与交付文件在 `workspace/`。不同对话共享工作区。项目主要面向本机单用户，Bash 以本机账号执行。

查看[渲染工具](../tools/hyperframes.md)了解参数、源码校验、渲染和验收。运行 `node --test test/agent-session.test.js` 检查加载规则与工作区工具，`HF_SMOKE=1 node --test test/*.test.js` 额外执行本机媒体测试。
