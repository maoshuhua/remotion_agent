# Remotion Agent

基于 React、Next.js 和 Pi Coding Agent 的本地聊天工作台。支持流式对话、参考图与参考视频、运行中排队与插话、全链路轨迹调试、停止生成和历史会话。支持 [HyperFrames 本地渲染和成片验收](docs/tools/hyperframes.md)（macOS Apple Silicon，需要 Chromium headless shell）。完整架构说明见 [总体设计文档](docs/design.md)。

## 目录与系统提示词

| 位置 | 用途 |
|---|---|
| [docs/design.md](docs/design.md) | 项目总体架构、双引擎渲染质检流水线、缓存与并发设计 |
| [prompts/system.md](prompts/system.md) | Motion Agent 的角色、制作流程、验收标准和交付规则 |
| [src/agent/agent-session.js](src/agent/agent-session.js) | Web 与 CLI 共用的 Pi 会话入口，负责加载系统提示词和工具 |
| [src/tools/tool-registry.js](src/tools/tool-registry.js) 和 [docs/tools/](docs/tools/) | 原子工具实现和调用说明 |
| [app/chat/](app/chat/) 和 [app/styles/](app/styles/) | 聊天界面、状态管理与分区样式 |
| [server.js](server.js) 和 [src/http/](src/http/) | Web 启动、会话请求、流式事件与文件接口 |
| [src/cli.js](src/cli.js) | 命令行入口 |
| [src/workspace/](src/workspace/) | 文件路径校验、读写编辑及本机 Bash |
| [src/render/](src/render/) | HyperFrames 渲染、媒体校验与本机进程管理 |
| [src/audio/](src/audio/) | Seed Audio 客户端及 WAV 时长处理 |
| [src/shared/](src/shared/) | 浏览器与服务端共用的计划校验和进度计算 |
| `workspace/` 和 `.pi-state/` | 用户工程与产物、宿主会话记录 |
| [test/](test/) | 自动化测试 |

[系统提示词](prompts/system.md) 定义本地创作规则。Agent 自行设计和编写动画，使用本地空白工程、素材和时间轴。按镜头选用 [Blender 脚本建模和渲染](docs/tools/blender.md)，二维工程无需安装 Blender。HyperFrames 负责环境诊断、画面检查、指定时间抽帧和渲染。Web 与 CLI 都关闭技能发现，模型按[制作流程](docs/skill/hyperframes.md)自行构思创意、分镜和动效。

### 模块边界与命名

- 自有源码、样式、模块文档使用小写连字符命名。React 组件名用 PascalCase，Hook 以 `use` 开头，测试使用 `<模块名>.test.js`。保留 Next.js 路由约定、既有协议字段与工具名。
- [页面入口](app/page.jsx) 载入 [聊天工作台](app/chat/chat-workspace.jsx)。[useChat](app/chat/use-chat.js) 管理会话、流式更新和界面状态，为各组件提供所需属性。样式在 [layout.jsx](app/layout.jsx) 中按层叠顺序加载。
- Web 与 CLI 共用 [Agent 会话](src/agent/agent-session.js)。新增工具时在所属模块实现，通过 [工具注册表](src/tools/tool-registry.js) 组装。浏览器可引用 `src/shared/`，服务端文件访问统一经过 [工作区路径校验](src/workspace/workspace-files.js)。
- 媒体验收测试在临时目录生成 MP4 和 WebM 样本，无需保留历史 NOVA 工程。

## 网页对话

安装依赖并配置模型后，在工程目录运行以下命令。服务默认只监听 [127.0.0.1:3100](http://127.0.0.1:3100)，可使用环境变量 `PORT` 修改端口。

```bash
pnpm build
pnpm web
```

开发时单独运行 `pnpm dev`。两个入口都经过 [server.js](server.js) 启动 Next.js 以及同源的 Pi 接口。每次只运行一个服务实例。原来的 `pnpm start` 保留给 CLI。

- Enter 发送，Shift + Enter 换行。偏好设置可改为 ⌘ / Ctrl + Enter 发送。
- 点击「上传素材 → 上传图片或视频」，也可以拖放或粘贴。每条消息支持 30 张图片和 1 条[参考视频](docs/tools/inspect-video.md)。在视频卡片上可选「复刻视频」保留时间轴、「泛化复刻」结合上传图片与新需求自适应改编、「A/B 裂变」一次批量导出双版同屏对比，或「参考风格」按新主题创作。成片交付下方也支持一键换图泛化、生成 A/B 测试版及与原片同屏同步对比。
- 对话数据和 Pi 会话上下文保存在 `.pi-state/chats/`，包含消息、附件、待发队列及工具记录。生成执行中可继续输入并选择[排队发送或插话发送](docs/queue-steer.md)。关闭页面后服务会继续执行，重新打开对话即可接收最新进度。重启服务后，执行中的任务标为已停止，待确认的问题仍可继续回答。
- 制作过程完成后默认折叠。展开「已完成」可查看进度说明、命令组、工具参数与返回结果；顶部栏切换至「[轨迹](docs/trajectory.md)」可查看三泳道时间轴、请求首字延迟（TTFT）、推理思考与结构化回执。问卷回执独立显示，完成后的计划栏默认收起。
- [人工选择](docs/tools/generate-form-for-info-collection.md)支持单选、多选、文字和其他回答。问卷占用输入区，单选后自动进入下一题，点击分页圆点可回看。最后确认后继续原任务。允许跳过时可交给模型决定，也可以停止任务。
- [文件交付](docs/tools/present-files.md)在回复正文下方展示视频、音频、图片及其他文件。媒体右上角可查看详情和下载。展开制作过程可放大拼图、展开单帧并下载原图。历史卡片按工作区路径读取当前文件。
- 网页通过 [聊天接口](src/http/chat-api.js) 操作同一个本地工作区。对话历史相互独立，工作区文件共享。删除对话会删除对应的历史文件，保留工作区内创建的文件。请勿将此单用户服务暴露到公网。

### 图片素材

[本地图片上传](docs/tools/image-uploads.md)通过单独的 HTTP 接口保存原图和缩略图。支持 JPEG、PNG、WebP、GIF、BMP、HEIC、HEIF、TIFF。单图 30 MB 和 67,108,864 像素是本项目的限制。需启用 `AI_SUPPORTS_VISION=true`，服务端使用 macOS 自带的 `sips` 解码。

- 多选时最多并发上传 3 张，按选择顺序编号，用「图片1」「图片2」在消息里指定用途。点击缩略图放大。上传中或失败时暂停发送，可移除或重试。可只发图片。
- 选择后浏览器把每张原图单独发给本地 `POST /api/images?name=文件名`，请求体为二进制，类型为 `application/octet-stream`。上传成功立即保存到 `workspace/assets/uploads/`。缩略图在其下的 `.previews/`，上传记录在 `.pi-state/uploads/`。移除引用和删除对话都会保留原图。
- 发送时 `images` 按顺序传 `[{"id":"上传返回的 UUID"}]`。服务端校验文件，给模型传每张最多 512 KB 的静态预览及工作区原图路径。Agent 可从原图制作动效。历史消息保留原文和素材信息，旧版内嵌图仍能查看和重发。

### 视频比例与时长

新对话默认使用「智能比例」和「智能时长」，两项可单独调整。画幅可固定为 21:9、16:9、4:3、1:1、3:4 或 9:16。时长滑块按 5 秒调整，数字框支持 5–360 的整数秒。打开智能时长时，15 秒仅用于展示估算。修改工程时，智能项默认沿用原规格。编辑和重发使用原消息的设置，打开历史对话恢复最后一轮的设置。

- Web 请求可携带 `generationArgs`。默认值为 `{"aspectRatio":"auto","durationMs":-1}`。例如 `{"aspectRatio":"9:16","durationMs":17000}` 固定为竖屏 17 秒。旧消息和省略的字段按智能处理。
- [本轮视频设置](src/render/generation-spec.js) 随 Pi 系统提示词传入，不改用户原文。智能项由当前模型先看明确要求，再根据发布平台、参考构图、文案、分镜和声音决定。手动秒数范围对智能项仅作建议。固定项与文字冲突时优先使用固定项。
- [渲染工具](src/render/hyperframes-tools.js) 在新建工程和验收时检查固定项，允许同比例的不同分辨率。智能和固定规格下的所有 MP4 都需先通过本轮验收。有声视频会在完整解码时检查音轨是否为数字静音。展开工具记录可核对参数和实际解码结果。

## 启动和测试

需要 Node.js 22.19 或更高版本和 pnpm 11。命令由本机 `/bin/bash` 执行。当前渲染和媒体工具使用 macOS Apple Silicon 的二进制程序。

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
pnpm test
```

无参数启动只列出模型和工具。测试使用本地模拟网关，覆盖工具回执、Bearer 鉴权和免鉴权两条路径。

## 模型配置

[配置适配器](src/agent/model-config.js)默认读取本工程根目录的 `.env`。首次配置时参考 [.env.example](.env.example)，只在本地填写实际密钥。也可以用 `AI_ENV_FILE` 指定已有文件，兼容旧版 `CANVAS_AI_*` 字段。进程环境中存在模型名或网关地址时，整套配置取自进程环境，避免跨来源混用网关和凭证。

| 环境变量 | 说明 |
|---|---|
| `AI_BASE_URL` | OpenAI 兼容 API 根地址，SDK 追加 `/chat/completions` |
| `AI_MODEL` | 网关的模型名称 |
| `AI_API_KEY` | Bearer 凭证，仅供宿主模型请求使用 |
| `AI_SUPPORTS_VISION` | 设为 `true` 时向 Pi 声明模型可接收图像 |
| `AI_REASONING_EFFORT` | 设为 `none` 时全程禁用推理，单轮和收尾设置不能覆盖。可配置 `none`、`minimal`、`low`、`medium`、`high`、`xhigh` |

`AI_AUTH_MODE` 默认为 `bearer`，设为 `none` 时不发送 Authorization 头。可选参数包括 `AI_PROMPT_CACHE`（`auto`、`anthropic`、`openai`、`none`）、`AI_DYNAMIC_EFFORT`（`auto`、`true`、`false`）、`AI_FINISH_EFFORT`、`AI_PARALLEL_TOOL_CALLS`、`AI_TEMPERATURE`、`AI_MAX_OUTPUT_TOKENS`、`AI_TIMEOUT_MS` 和 `AI_SERVICE_TIER`。Pi 的本地上下文预算按至少 128000 个 token 估算，实际容量由上游决定。

```bash
pnpm start "制作一段 5 秒的文字动效"
```

CLI 每次启动使用独立的内存会话，文件保存在 `workspace/`。宿主应用可导入 [createPiAgent](src/agent/agent-session.js)，多次调用同一个会话的 `session.prompt(text)`，用完后调用 `session.dispose()`。

## 工具

[工具实现](src/tools/tool-registry.js)复用 Pi 的四个内置工具定义与参数，以原名注册并保留路径检查、精确编辑和命令超时处理。另用工具定义注册文件交付、计划更新、音频生成、HyperFrames 与媒体验收。

| 工具 | Pi 定义 | 入参示例 |
|---|---|---|
| `bash` | `createBashToolDefinition` | `{"command":"pwd && ls -la","timeout":10}` |
| `read` | `createReadToolDefinition` | `{"path":"note.txt","offset":1,"limit":10}` |
| `write` | `createWriteToolDefinition` | `{"path":"note.txt","content":"你好"}` |
| `edit` | `createEditToolDefinition` | `{"path":"note.txt","edits":[{"oldText":"你好","newText":"你好，世界"}]}` |
| [`read_many` / `write_many` / `prepare_assets`](docs/tools/batch-files.md) | 批量与素材工具 | `{"files":[{"path":"assets/uploads/demo.png","target":"hf-demo/assets/hero.png"}]}` |
| [`present_files`](docs/tools/present-files.md) | `defineTool` | `{"filepaths":["out/logo-brand-reel.mp4"]}` |
| [`generate_form_for_info_collection`](docs/tools/generate-form-for-info-collection.md) | Web · `defineTool` | `{"title":"选择方向","fields":[{"type":"radio","label":"风格","options":["水墨","几何"]}]}` |
| [`update_plan`](docs/tools/update-plan.md) | `defineTool` | `{"plan":[{"step":"检查画面","status":"in_progress"},{"step":"交付成片","status":"pending"}]}` |
| [`web_search`](docs/tools/search.md) | 腾讯 WSA 网页检索 | `{"query":"Blender EEVEE reflections site:docs.blender.org"}` |
| [`image_search`](docs/tools/search.md) | Serper 视觉参考 | `{"query":"南京紫峰大厦","alias":"Zifeng Tower Nanjing"}` |
| [`generate_audio` / `await_audio`](docs/tools/generate-audio.md) | `defineTool` | `{"type":"music","prompt":"明亮轻快的电子乐","duration":12,"background":true}` |
| [`inspect_video`](docs/tools/inspect-video.md) | 视频参考分析 | `{"action":"blueprint","path":"assets/uploads/ref.mp4"}` |
| [`hyperframes`](docs/tools/hyperframes.md) | `defineTool` | `{"action":"doctor"}` |
| [`blender`](docs/tools/blender.md) | `defineTool` | `{"action":"doctor"}` |
| [`media_probe`](docs/tools/hyperframes.md) | `defineTool` | `{"path":"output.mp4","width":1920,"height":1080,"fps":30,"duration":8,"silent":true}` |

`timeout` 单位为秒，读取行号从 1 开始。编辑要求每个旧字符串精确命中一次。命令返回 Pi 的 `content` 和 `structuredContent`，后者含 `output` 和 `exit_code`，执行失败也应检查 `isError`。

## 搜索与视觉参考

在项目根目录的 `.env` 中分别配置 `WEB_SEARCH_API_KEY` 和 `IMAGE_SEARCH_API_KEY`，其他选项见 [.env.example](.env.example)。搜图还需要 `AI_SUPPORTS_VISION=true`。缺少密钥时对应工具不注册。运行 `pnpm start` 查看启用的工具。每次搜索可能产生费用。

[搜索工具](docs/tools/search.md)用于核对资料、理解外观和指导代码绘制。展开制作过程可查看来源、耗时和编号拼图。参考图不会自动进入视频工程或最终交付。

## 音频生成

[Seed Audio 1.5](docs/tools/generate-audio.md) 由 Node.js 宿主直接调用 BytePlus ModelArk。使用前在项目根目录的 `.env` 中设置独立的 `AUDIO_API_KEY`，也可使用 `BYTEPLUS_MODELARK_API_KEY`。可选的模型与地址见 [.env.example](.env.example)。更改配置后重启服务。没有音频密钥时，普通聊天和文件操作仍然可用。

`generate_audio` 支持纯配乐、旁白或多人对白、独立音效、环境音和混合音轨。可以在聊天里输入“生成 12 秒的电子品牌快闪配乐，126 BPM，无人声，交付 WAV”，或“温柔女声朗读『早安，新的一天。』，交付音频和字幕”。工具将 WAV 和可选的 SRT、JSONL 写到 `workspace/assets/audio/`。工作台自动显示音频卡片，字幕通过 `present_files` 交付。生成请求可能产生费用，失败、中断或缺少字幕时请勿自动重新提交。

## 工作区与兼容性

- `read`、`write`、`edit`、文件浏览和交付限制在 `workspace/`，禁止越界和链接。原有工程可按目录名继续检查和渲染。旧会话保留原始记录，向模型发送上下文时会过滤旧版技能读取结果和自动展开的正文。
- `/skill:名称` 作为普通文本传入。原有的组件检索、组件安装和内置音效选择已移除。通过 Bash 使用 cp 复制素材、ffprobe 查看媒体信息、ffmpeg 从已有视频抽帧、zip 打包源码。
- [Bash](src/workspace/workspace-tools.js) 直接以服务账号运行，默认目录是 `workspace/`。命令可访问网络和账号有权限读写的本机路径，包括工作区外的文件。文件工具的路径检查不限制 Bash。
- [子进程环境](src/workspace/local-environment.js) 使用真实主目录、服务 PATH、当前 Node 所在目录和常见本地工具目录。命令以非交互方式执行，不加载交互终端的别名。服务不会把模型、搜索和音频密钥作为环境变量传给命令，这无法阻止本机命令读取有权限访问的配置文件。


## 批处理与性能验证

新建视频优先使用 `hyperframes` 的组合操作。原有分步操作继续可用。

| 操作 | 参数 | 回执 |
|---|---|---|
| `compose` | project、width、height、duration、timestamps、composition | 纯代码单页一次完成环境检查、建工程与首次 review |
| `prepare` | project、width、height、duration | 环境就绪后创建工程，返回完整项目名、入口路径和 HTML |
| `review` | project、timestamps | 同版并行检查和抽帧，返回检查结果、单帧路径、信号和拼图图像。分别消耗一次检查和一次抽帧额度 |
| `export` | project、width、height、duration、fps、silent、可选 assessment | 可附带 pass 评审一步完成渲染和验收。重复导出仅在本会话、相同参数、工程与视频摘要均一致且已有成功验收时复用 |
| `variants` | project、width、height、duration、fps、silent、variants、可选 assessment | 母版评审通过后在隔离副本批量渲染验收 1–4 组参数化变体，自动生成对比拼图与 `abComparison` |

- `read_many` 和 `write_many` 接收 files 数组，每项沿用单文件工具参数，最多 8 项。批量写入按项执行，部分失败不会回滚已成功项。不同会话的文件工具按路径排队，Bash 不受文件锁约束。
- `prepare_assets` 接收最多 30 项 files，每项含 path，可选 target。并行读取媒体元数据，复制时拒绝覆盖。单项失败不影响其他项。
- `generate_audio` 默认同步。视频中可传 `background=true`，随后制作画面。在需要音频时调用 `await_audio` 并传 job_id。进程最多并发 2 个音频请求，同轮相同参数的后台请求去重。停止或销毁会话会取消本地等待，服务商可能已经计费。后台任务不跨进程恢复。
- 网关默认发送 `parallel_tool_calls=true`，可在 .env 中设置 `AI_PARALLEL_TOOL_CALLS=false`。独立读取可以并行，混合批次中有顺序工具时由 Pi 依次执行。默认配置用 medium 理解需求、设计、编程和看图。update_plan 的 phase=files 仅对下一次纯文件调度关闭推理。导出、技术验收与交付使用 AI_FINISH_EFFORT（默认 low）。出现错误或收到图片后恢复主推理等级。
- 服务器进程环境变量 `HF_RENDER_WORKERS` 可设 1–6。自动模式在至少 6 个可用核且内存至少 12 GiB 时使用 2，其余使用 1。全进程一次运行一个最终渲染。启动示例为 `HF_RENDER_WORKERS=2 pnpm web`。
- 每轮回复下方显示耗时、累计 token 和缓存命中率，点击可看普通输入、缓存读取、缓存写入、输出的明细。总量包含上下文压缩，推理 token 已含在输出里。缓存命中率为缓存读取量除以全部输入量（普通输入、缓存读取、缓存写入之和）。只统计模型返回的用量，缺失的调用会标注。历史对话按用户消息与回合一一对应的记录恢复用量。
- 生成时根据 `turn.startedAt` 实时计时，等待问卷回答期间暂停。每次模型调用结束后更新 `turn.usage`。完成回合后记录 `turn.timing`，包括 totalMs、modelCalls、modelMs、tools 各项调用次数和累计毫秒。并行区间可能重叠，后台音频的提交和等待时间不等于供应商处理用时。事件接口附加 `?delta=1` 后，首包或重连发送完整 parts，随后只发变更项。
- 运行 `HF_SMOKE=1 node --test test/*.test.js` 验证实际 HyperFrames 渲染与模拟服务，附加 `BLENDER_SMOKE=1` 可同时运行本机 Blender 镜头冒烟验证。两者均不需要外部付费请求。
