# Motion Agent（Remotion Agent）总体设计文档

本文档基于当前工程源码实现，系统阐述 **Motion Agent（`remotion-agent`）** 的产品定位、总体架构、核心子系统设计、数据流转契约、并发与缓存策略以及本地安全边界，作为理解与演进本项目的架构总纲。

---

## 1. 项目定位与设计原则

### 1.1 项目定位

Motion Agent 是面向 macOS Apple Silicon 本地环境的**端到端动效设计与视频制作智能体工作台**。它基于 **React 19 + Next.js 16** 构建 Web 交互界面，底层以 **Pi Coding Agent（`@earendil-works/pi-coding-agent`）** 作为智能体运行时，统一驱动 **HyperFrames（Web 2D 确定性渲染）**、**Blender（Python 3D 脚本建模与光影渲染）**、**FFmpeg/ffprobe（音视频分析与解码验收）** 与 **Seed Audio 1.5（多轨语音/配乐/音效生成）**，完成从需求澄清、参考视频逆向解构、代码创作、多维视觉自检到成片导出与 A/B 裂变对比的完整闭环。

### 1.2 核心设计原则

1. **代码即时间轴（Deterministic Code-as-Timeline）**：所有二维画面与合成逻辑均构建在暂停的 GSAP 主时间轴（`window.__timelines.main`）与确定性辅助库 [`MotionKit`](../src/render/motion-kit.js) 之上，严禁依赖墙钟、非固定随机数或自发循环，保证任意时刻抽帧与多线程分片渲染逐像素可复现。
2. **2D / 3D 按镜头混合编排**：标题、UI、数据图表与平面动效直接采用轻量 HTML/CSS/SVG/Canvas；需要真实几何体积、遮挡、反射折射或空间运镜的镜头按需调用 Blender Python 构建 `.blend` 并渲染无声片段，回填至 HyperFrames 主时间轴统一合成文字与音轨。
3. **证据门禁驱动的质检闭环（Evidence-Gated QA）**：宿主在工具层实行硬性状态机约束——源码变更按目录树 SHA-256（`revision`）追踪；未通过浏览器诊断（`check`）、未抽帧看图（`snapshot`）且未提交 8 维视觉评审（`assess: pass`）禁止渲染；成片未通过 FFmpeg 全量解码与规格核验（`media_probe`）禁止通过 `present_files` 交付。
4. **KV Cache 友好的长程上下文工程**：针对动效创作多达十余步的「编写 → 抽帧看图 → 返工 → 导出」循环，从缓存格式自适应、历史拼图阶梯淘汰、临时提醒断点隔离、收尾工具列表恒定到会话亲和头全链路保护上游 Prompt Cache 命中率。
5. **本地优先与清晰边界**：Web 与 CLI 共享同一套 Agent 会话与工具注册表；对话状态（`.pi-state/`）与用户资产工程（`workspace/`）物理分离；所有文件工具与预览服务执行严格的无符号链接路径校验与活动文档隔离。

---

## 2. 总体架构

### 2.1 分层系统架构图

```mermaid
flowchart TB
  subgraph Client["表现层 · Web 工作台 (app/chat/) & CLI (src/cli.js)"]
    UI_Chat["对话视图 Transcript\n流式正文 · 折叠过程 · 用量明细"]
    UI_Composer["输入与控制 Composer\n素材上传 · 画幅时长 · InfoForm 问卷 · PlanPanel"]
    UI_Queue["队列与插话栏 QueueDock\n排队编辑/删除 · 一键 Steer 插话"]
    UI_Delivery["交付与裂变对比 Delivery\n媒体卡片 · ABVideoCompare 双屏同步 · FissionQuickBar"]
    UI_Traj["轨迹观测视图 TrajectoryView\n三泳道时间轴 · 请求 TTFT · 多标签 Inspector"]
    CLI_Entry["命令行入口 src/cli.js"]
  end

  subgraph Gateway["服务网关与会话编排层 (server.js + src/http/)"]
    HTTP_Server["同源 HTTP 服务 server.js\n127.0.0.1 绑定 · Host/Origin/Sec-Fetch 校验"]
    Chat_API["会话控制器 chat-api.js\n任务生命周期 · SSE 增量流 (?delta=1) · Queue/Steer 调度"]
    Media_API["媒体与文件服务\nimage-uploads.js · video-uploads.js · file-api.js (Range/206)"]
    Traj_Builder["轨迹构建器 trajectory.js\n持久化 Entries + 内存 Live 状态融合 & 脱敏"]
  end

  subgraph Runtime["Agent 运行时与上下文治理层 (src/agent/ + prompts/)"]
    Pi_Session["会话工厂 agent-session.js\nDefaultResourceLoader · system.md · 历史技能清洗"]
    Cache_Opt["Prompt Cache 与视觉裁剪\nmodel-config.js · retainVisualContext · 断点锚定"]
    Plan_Stage["计划对账与动态推理\nplan-tracker.js · reasoning-stage.js"]
  end

  subgraph Tools["原子与组合工具层 (src/tools/ + src/workspace/)"]
    WS_Tools["工作区与批处理\nread/write/edit/bash · read_many/write_many/prepare_assets"]
    Flow_Tools["流程与交互工具\nupdate_plan · generate_form_for_info_collection · present_files"]
    Video_Inspect["参考视频分析 inspect_video\nblueprint · motion · cuts · palette · audio · compare"]
    Audio_Tools["异步音频任务\ngenerate_audio · await_audio · audio-jobs.js"]
  end

  subgraph Engines["本地渲染与外部模型引擎 (src/render/ + src/audio/)"]
    HF_Engine["HyperFrames 2D 引擎\nhyperframes-tools.js · create-project.js · motion-kit.js"]
    BL_Engine["Blender 3D 引擎\nblender-tools.js · runner.py · studio.py · Metal/EEVEE/Cycles"]
    FF_Probe["媒体运行时与解码验收\nrender-runtime.js · media-probe.js · Chromium Headless · FFmpeg"]
    Model_GW["OpenAI 兼容大模型网关\n/chat/completions"]
    Seed_Audio["BytePlus ModelArk\nSeed Audio 1.5 + PCM16 WAV 对齐"]
  end

  subgraph Storage["本地持久化存储"]
    State_Dir[".pi-state/\nchats/*.json · uploads/*.json · videos/*.json"]
    Work_Dir["workspace/\nhf-* 工程 · blender/* · assets/uploads/ · assets/audio/"]
  end

  UI_Chat & UI_Composer & UI_Queue & UI_Delivery & UI_Traj <-->|"REST + SSE"| HTTP_Server
  HTTP_Server --> Chat_API & Media_API
  Chat_API --> Traj_Builder
  Chat_API --> Pi_Session
  CLI_Entry --> Pi_Session
  Pi_Session --> Cache_Opt & Plan_Stage
  Pi_Session -->|"LLM Streaming"| Model_GW
  Pi_Session --> WS_Tools & Flow_Tools & Video_Inspect & Audio_Tools & HF_Engine & BL_Engine
  HF_Engine & BL_Engine & Video_Inspect --> FF_Probe
  Audio_Tools --> Seed_Audio
  Chat_API & Media_API <--> State_Dir
  WS_Tools & Media_API & HF_Engine & BL_Engine & Audio_Tools <--> Work_Dir
```

### 2.2 目录与模块职责边界

| 目录 / 入口 | 核心模块 | 职责与架构边界 |
|---|---|---|
| [prompts/system.md](../prompts/system.md) | 系统提示词 | 定义角色、创意方向问卷准则、阶段调度、主动作视觉表达、2D/3D 制作与评审标准、参考视频复刻/泛化/A/B 裂变规范与预算上限 |
| [server.js](../server.js) / [src/cli.js](../src/cli.js) | 进程启动入口 | `server.js` 在同一端口托管 Next.js 页面与 `/api/*` 接口并执行跨站请求拦截；`cli.js` 提供单轮无状态命令行执行 |
| [src/agent/](../src/agent/) | `agent-session.js`、`model-config.js`、`plan-tracker.js`、`reasoning-stage.js` | Web 与 CLI 共用的 Pi 会话装配、OpenAI 兼容网关适配、Prompt Cache 优化、视觉上下文裁剪、计划追踪及按阶段动态调整推理强度 |
| [src/http/](../src/http/) | `chat-api.js`、`chat-store.js`、`turn-events.js`、`trajectory.js`、`image-uploads.js`、`video-uploads.js`、`file-api.js` | Web 会话持久化、SSE 增量事件流、Queue/Steer 队列状态机、人工问卷暂停恢复、图片/视频预处理与 Range 文件服务、运行轨迹构建 |
| [src/render/](../src/render/) | `hyperframes-tools.js`、`create-project.js`、`motion-kit.js`、`blender-tools.js`、`blender/`、`reference-video.js`、`video-motion.js`、`media-probe.js` | HyperFrames 11 项工程/评审/裂变/导出操作、Blender 脚本构建与双机位试拍、参考视频像素级运动蓝图提取、曝光/帧差信号计算与 MP4 全解码验收 |
| [src/audio/](../src/audio/) | `seed-audio.js`、`audio-wav.js` | Seed Audio 1.5 API 调用、HTTPS 安全下载、PCM16 采样级时长测量与裁剪/交叉淡化循环/补静音处理 |
| [src/tools/](../src/tools/) | `tool-registry.js`、`batch-files.js`、`audio-jobs.js`、`inspect-video.js`、`present-files.js`、`update-plan.js`、`generate-form-for-info-collection.js` | 统一组装 15 个工具（Web 模式 15 个，CLI 模式省略问卷共 14 个），封装后台音频并发去重与批量素材元数据探测 |
| [src/workspace/](../src/workspace/) | `workspace-files.js`、`workspace-tools.js`、`local-environment.js` | `workspace/` 路径越界与链接拦截、跨会话同路径写互斥锁、Bash 输出截断及不泄露密钥的子进程纯净环境构造 |
| [src/shared/](../src/shared/) | `plan.js`、`info-form.js`、`generation-args.js`、`image-uploads.js`、`video-uploads.js`、`concurrency.js` | 浏览器前端与 Node 服务端同构共用的参数常量、表单与计划校验纯函数、异步并发限流器 `limiter` / `mapLimit` |
| [app/chat/](../app/chat/) & [app/styles/](../app/styles/) | `chat-workspace.jsx`、`use-chat.js`、`transcript.jsx`、`delivery.jsx`、`ab-video-compare.jsx`、`queue-dock.jsx`、`trajectory-*.jsx` | 客户端状态管理、SSE 增量消费、制作过程折叠日志、问卷分页卡片、双视频同步对比器、排队停靠栏与三泳道轨迹调试界面 |

---

## 3. Agent 运行时与上下文工程设计

### 3.1 会话装配与工具全景

[createPiAgent](../src/agent/agent-session.js) 使用内存态 `SettingsManager` 与 `SessionManager.inMemory`，通过 `DefaultResourceLoader` 显式关闭外部技能、扩展、项目上下文文件与主题发现（`noSkills: true, noExtensions: true, noContextFiles: true`），确保行为完全受控于本仓库的 `prompts/system.md` 与 [createTools](../src/tools/tool-registry.js) 注册的确定性工具集：

| 类别 | 注册工具名 | 执行模式 | 说明文档 |
|---|---|---|---|
| 工作区基础 | `read`、`write`、`edit`、`bash` | `read` 并行，其余串行 | [工作区与批量文件工具](tools/batch-files.md) |
| 批量与素材 | `read_many`、`write_many`、`prepare_assets` | `read_many` 并行，其余串行 | [工作区与批量文件工具](tools/batch-files.md) |
| 流程与交互 | `update_plan`、`generate_form_for_info_collection`（仅 Web）、`present_files` | 串行（问卷独占批次） | [计划](tools/update-plan.md) · [人工选择](tools/generate-form-for-info-collection.md) · [文件交付](tools/present-files.md) |
| 2D / 3D 渲染与验收 | `hyperframes`、`blender`、`media_probe` | Blender 按镜头并行，其余串行 | [HyperFrames](tools/hyperframes.md) · [Blender](tools/blender.md) |
| 视频分析 | `inspect_video` | 默认调度（内部 2 路限流） | [参考视频分析](tools/inspect-video.md) |
| 音频生成 | `generate_audio`、`await_audio` | `await_audio` 串行，后台最多 2 路并发 | [音频生成](tools/generate-audio.md) |

每轮启动前（`before_agent_start`），运行时通过 `systemPromptOptions.sections` 动态注入两段独立系统节：`video_settings`（由 [`generationInstructions`](../src/render/generation-spec.js) 生成本轮固定或智能画幅/时长约束）与 `model`（当前模型标识），不污染用户原始消息文本。续聊加载旧会话时，`resumeContext` 仅在发往模型的消息副本中剥离已停用的历史技能文件读取记录并将旧版 `motion_generate_bgm` 映射为 `generate_audio(type="music")`，落盘历史原件保持不变。

### 3.2 Prompt Cache 深度优化策略

动效制作一轮常包含 8–20 次模型调用，且上下文携带大段代码与多张抽帧拼图。为最大化 KV 前缀缓存命中并控制多模态 Token 膨胀，系统设计了五层协同机制：

1. **缓存协议自动识别（`resolvePromptCacheFormat`）**：`AI_PROMPT_CACHE` 默认 `auto`。根据模型名与 `AI_BASE_URL` 自动区分 `anthropic`（Claude / Bedrock / AGRouter 等，启用 `cacheControlFormat: 'anthropic'`）与 `openai`（启用 `promptCacheKeyMode: 'enabled'`），并在 HTTP 请求头自动注入 `x-session-id` 与 `x-session-affinity` 保障网关路由亲和。
2. **断点跳过尾部临时提醒（`anchorConversationCacheBreakpoint`）**：计划提醒与后台音频未收取提醒是仅单步存在的临时 `user` 消息。在 `anthropic` 模式下，`onPayload` 自动将末尾临时提醒上的 `cache_control` 前移锚定到最后一条**持久化历史消息**（`user` / `assistant` / `tool`），防止每步临时提醒变化击穿整段历史缓存。
3. **视觉拼图阶梯式裁剪（`retainVisualContext`）**：当历史 `hyperframes`、`blender`、`inspect_video` 工具结果中的内联图片累积超过 `MAX_CACHED_VISUAL_RESULTS = 4` 张时，并非每步逐张删除（每步改动前缀会导致每步重算缓存），而是按 `VISUAL_PRUNE_STEP = 3` 的量化步长成批剥离早期工具结果中的 `image` 块（保留其 JSON 文本回执，保留最新预览、参考视频和搜索拼图，当前并行批次的视觉结果在首次送给模型时全部保留）。
4. **收尾核对保持 Tools 前缀恒定**：[plan-tracker.js](../src/agent/plan-tracker.js) 触发收尾计划对账时，不删减 `payload.tools` 数组，从而完整保留 Token-0 处的工具 Schema 缓存前缀；改由 `tool_call` 运行时钩子拦截除 `update_plan` 以外的一切工具调用。
5. **Anthropic 缓存下锁定推理等级**：当 `AI_DYNAMIC_EFFORT=auto` 且命中 `anthropic` 缓存格式时，自动禁用中途 `reasoning_effort` 切换，避免思维预算变更导致上游前缀失效；OpenAI 格式下则正常启用按阶段降档（`creative → base`、`files → none`、`delivery → AI_FINISH_EFFORT`）。

### 3.3 人工选择暂停与无损恢复生命周期

```mermaid
sequenceDiagram
  participant U as 用户工作台 (InfoForm)
  participant API as chat-api.js / form-response.js
  participant Pi as Pi Agent Session
  participant Store as .pi-state/chats/<id>.json

  Pi->>Pi: isolateForm 校验独占批次且无未收后台音频
  Pi->>API: generate_form_for_info_collection 返回 {requestId, form} 并 terminate: true
  API->>Store: 标记 turn/part 为 waiting_user_response，持久化 entries + resumePlan，释放 Pi 会话
  API-->>U: SSE 推送问卷结构并关闭连接（等待期暂停计时）
  U->>API: POST /api/chats/:id/respond {requestId, toolCallId, action: confirm/skip, data}
  API->>Store: 同步原子校验令牌，将清洗后答案写回原 toolResult entry
  API->>Pi: 基于保存的 entries + resumePlan 重建会话，发送隐藏 motion-form-resume 触发续跑
  Pi->>Pi: context 钩子滤除隐藏标记，模型直接读取真实问卷回执继续后续制作
```

---

## 4. 双引擎动效制作、参考泛化与质检流水线

### 4.1 2D HyperFrames 渲染与版本门禁状态机

```mermaid
stateDiagram-v2
  [*] --> Prepared: prepare / init (多文件或带素材)
  [*] --> Reviewed: compose (单页纯代码：一步建工程 + 首次 review)
  Prepared --> Edited: write / edit / prepare_assets
  Edited --> Reviewed: review (同副本并行 check + snapshot + signals)
  Reviewed --> AssessedRevise: assess (decision = revise + fixes)
  AssessedRevise --> Edited: 集中修复问题（下次 review 自动附旧拼图比对）
  Reviewed --> AssessedPass: assess (decision = pass, 8 维观察)
  Reviewed --> Exported: export (附带 pass assessment 一步评审+渲染+media_probe)
  AssessedPass --> Exported: export 或 render + media_probe
  AssessedPass --> VariantsExported: variants (1–4 组参数化隔离渲染 + media_probe + A/B 拼图)
  Reviewed --> VariantsExported: variants (附带 pass assessment)
  Exported --> Delivered: present_files (校验 approved SHA-256 与当前母版 revision)
  VariantsExported --> Delivered: present_files (自动挂载 .json 变体标签与双屏对比)
```

- **预算刚性约束**：系统提示词规定每轮每个视频最多调用 `3` 次 `check` 和 `3` 次 `snapshot`（`compose` 与 `review` 各计 1 次 `check` + 1 次 `snapshot`；`variants` 在已通过评审的母版上派生，不额外消耗 `review` 预算）。
- **源码树摘要绑定（`sourceTree`）**：计算工程目录（排除隐藏项、`node_modules` 与顶层 `out/`）全部相对路径与文件字节的 SHA-256。任何一行代码或素材改动都会生成新 `revision`，自动作废旧评审记录，杜绝“改坏代码却交付旧缓存视频”。

### 4.2 3D Blender 镜头构建与曝光/细节复核流水线

针对三维镜头，[blender-tools.js](../src/render/blender-tools.js) 将创作拆解为可验证的五步契约，构建和试拍产物存放在 HyperFrames 工程目录外的 `workspace/blender/<project>/<shot>/<buildJobId>/`：

1. **引擎策略**：默认采用 **EEVEE 16 采样**（预览自动上限 8 采样）；仅当存在多次间接反弹（`indirect_light`）、多层镜面互映（`multiple_reflections`）、复杂介质折射（`complex_refraction`）或用户点名（`user_request`）时才允许启用 `CYCLES`，macOS 下由 [`runner.py`](../src/render/blender/runner.py) 自动探测启用 **Metal GPU**（失败自动回退 CPU 并在回执注明 `deviceFallback`）。
2. **脚本构建（`build`）**：在隔离临时目录以 `--background --factory-startup --disable-autoexec` 运行模型编写的 `.py` 脚本，自动注入 [`studio.py`](../src/render/blender/studio.py)（提供 `surface` 程序化材质、`lighting` AgX 主辅光与可选光追、`softbox` 棚拍柔光箱、`haze` 距离空气透视雾），保存自包含 `.blend`。
3. **双机位对比（`preview`）**：2 秒及以上主镜头默认要求建立两台不同构图的相机，抽取 3–8 个关键帧生成左右并排对比拼图及各帧灰度曝光分位数（`p05`/`p95`/`shadowPct`/`highlightPct`）。
4. **连续试拍与正式采样细节帧（`preview_range`）**：选定机位并填写取舍理由 `choice`，渲染 2–4 秒（最多 360 帧，长边默认 768）的连续无声 `trial.mp4` 与带源时间码拼图；同时在 `detailFrame` 额外按**正式分辨率与正式采样数**渲染一张 `detail.png`，输出 `4×3` 分区曝光统计与前 8 盏活动光源快照。
5. **风险评审与正式导出（`assess` → `render`）**：`assess` 除 8 维观察外强制核对 `detailFrame` 与最弱区域说明 `risk`（退回重拍默认锁定同一 `detailFrame` 并附旧细节图对比）。通过后 `render` 通过管道流式解析 `MOTION_FRAME=<n>` 向前端实时推送帧进度，输出经 `inspectMovie` 全解码核验的无声 H.264 MP4，原子写入 `<project>/assets/3d/<shot>-<renderJobId>.mp4`。

### 4.3 参考视频解构、自适应泛化与 A/B 裂变架构

```mermaid
flowchart LR
  Ref["上传参考视频 MP4/MOV\n+ 替换图片素材"] --> Blueprint["inspect_video blueprint\n镜头分段 · 前3秒钩子 · colorRoles · 0–1 归一化槽位"]
  Ref --> Assets["prepare_assets\n复制素材 + 提取 imageMeta\n(宽高比/orientation/hasAlpha/palette)"]
  Blueprint & Assets --> Master["参数化母版工程\nMotionKit.variant(defaults)\n+ fitContain/fitCover/drawImageFit"]
  Master --> Review["hyperframes review & assess"]
  Review -->|"单版复刻 / 泛化"| Export["hyperframes export\n+ inspect_video compare (核查 rhythmScore)"]
  Review -->|"A/B 裂变测试"| Variants["hyperframes variants (1–4 组)\n临时副本注入 variant.js -> check -> render -> probe\n输出对比拼图 & abComparison"]
  Export --> SingleUI["单卡交付 + FissionQuickBar\n对比原片 · 换图泛化 · 改需求泛化 · 生成 A/B 版"]
  Variants --> MultiUI["ABVideoCompare 同屏同步对比器\n双画面帧级联动 · 声道切换 · 选版继续迭代"]
```

- **有界像素采样分析**：[`reference-video.js`](../src/render/reference-video.js) 将任意分辨率与时长的原片投射到最多 `480` 帧、最高 `60 fps` 的 `160×90` RGB24 内存缓冲区，使颜色聚类、连通域追踪（`backdrop` / `hero` / `banner` / `badge` / `card` 五类归一化槽位）、前 3 秒钩子能量评级和双视频平滑帧差余弦相似度（`rhythmScore`）在常数级内存与秒级耗时内完成。
- **零拷贝母版裂变**：`hyperframes variants` 不复制工作区工程，而是在每次渲染作业的临时目录中为每组变体生成独立的 `window.__MOTION_VARIANT__` 脚本，一次评审即可批量产出多套可交付成片与 `.json` 参数档案。

### 4.4 音频生成与声画异步协同

- **采样级时长对齐（[`audio-wav.js`](../src/audio/audio-wav.js)）**：[Seed Audio 客户端](../src/audio/seed-audio.js)向 ModelArk 请求 48 kHz WAV 后，本地按音频类型执行确定性 PCM16 调整：`music` 与 `ambience` 短于目标时交叉淡化循环（`loop`）、长于目标时裁剪并淡出（`trim`）；`speech` 始终保留完整台词不截断；`sfx` 短于目标补静音（`pad`）、长于目标仅裁去尾部纯数字静音；`mixed` 仅短于目标时补静音。
- **后台并发与汇合（[`audio-jobs.js`](../src/tools/audio-jobs.js)）**：视频任务以 `background: true` 异步提交音频，立即并行编写画面代码；同一会话相同参数自动去重复用同一 Promise；全进程限制最多 `2` 路并发请求；整合音轨或发起人工问卷前通过 `await_audio` 阻塞收取实测 `duration_ms` 与可选 `srt`/`jsonl` 字幕。为避免重复计费，任何超时或失败均禁止自动重提。

---

## 5. Web 服务、实时通信与可观测性设计

### 5.1 HTTP 接口全景

| 方法与路径 | 用途 | 关键机制 |
|---|---|---|
| `GET /api/chats` | 获取模型配置摘要与会话列表 | 返回 `{ model, vision, effort, chats }`，每项含 `busy` 与待答 `requestId` |
| `POST /api/chats` | 新建对话并启动首轮生成 | 校验文本、图片/视频 SHA-256 与 `generationArgs`，落盘后异步执行 `run()` |
| `GET /api/chats/:id` | 读取单条完整会话 | 过滤内部 `entries` 与 `resumePlan`，自动调用 `restoreGeneratedMedia` 补齐历史媒体卡片 |
| `POST /api/chats/:id` | 追加新一轮，或运行中排队/插话 | 空闲时启动新轮（若存在遗留队列按 FIFO 唤醒）；运行中支持 `mode: "queue" \| "steer"` |
| `PATCH / DELETE /api/chats/:id` | 重命名或删除对话 | 删除仅移除 `.pi-state/chats/<id>.json`，保留 `workspace/` 内所有工程与上传素材 |
| `GET /api/chats/:id/events` | 订阅当前轮次 SSE 实时流 | 45ms 批次合并推送、15s 心跳保活；`?delta=1` 首包发全量 `parts`，后续仅发变更索引 `[i, part]` |
| `POST /api/chats/:id/respond` | 提交或跳过人工选择问卷 | 零异步间隙校验 `requestId` + `toolCallId`（防并发双提，冲突返 `409`），写回回执并恢复会话 |
| `POST /api/chats/:id/stop` | 停止运行中任务或取消待答问卷 | 中止 Pi 会话、终止子进程组、清理后台音频等待，并将未送达的 `pending` 插话回退至队列头 |
| `POST /api/chats/:id/queue` | 管理排队消息 | 支持 `edit`、`remove`、`steer`（单条立即插话/发送）、`steerAll`（全部插话），详见[排队与插话说明](queue-steer.md) |
| `GET /api/chats/:id/trajectory` | 获取会话全链路运行轨迹 | 合并历史 `entries` 与实时 `liveTrajectory`（TTFT、流式思考、压缩、重试、帧进度），递归脱敏密钥，详见[轨迹文档](trajectory.md) |
| `POST /api/images` | 上传参考原图（`octet-stream`） | 单张 ≤ 30 MiB、≤ 67,108,864 像素，macOS `sips` 解码生成 ≤ 512 KiB 预览并记录双文件 SHA-256 |
| `POST /api/videos` | 上传参考视频（`octet-stream`） | 单片 ≤ 200 MB、1–360 秒，生成 720p H.264 代理预览、封面与 16 帧总览拼图并记录四文件 SHA-256 |
| `GET / HEAD /api/files` | 工作区目录浏览、预览与下载 | 支持单区间 `Range`（`206`/`416`）；`preview=1` 仅放行音视频与光栅图，禁止 HTML/SVG 内联 |

### 5.2 状态同步、排队插话与轨迹观测

- **页面刷新与多标签页韧性**：后台执行作业驻留在服务端 `jobs` Map 中，浏览器关闭或刷新不会中断生成，重连 `/events?delta=1` 即可无损接续最新状态，绝不重复提交模型请求。服务重启时，`createChatStore` 启动扫描自动将上次中断的 `running` 轮次收敛为 `stopped`，而处于 `waiting_user_response` 的待答问卷在重启后仍可继续作答恢复。
- **Queue & Steer 无损协同**：运行中追加的消息既可存入 `chat.queue` 待本轮 `done` 后按 FIFO 自动续跑，也可通过 `session.steer()` 实时插入当前轮次；未赶上消费的 `pending` 插话在停止或收尾时自动退回 `chat.queue` 头部，保证零丢消息。
- **双视图可观测性**：对话视图面向创作消费（默认折叠工具细节，突出回答正文、成片对比与耗时/Token/缓存命中率徽标）；轨迹视图面向工程调试，以三泳道时间轴和结构化检查器完整还原每一次模型调用与工具执行的上下文变化。

---

## 6. 并发控制、存储拓扑与安全边界

### 6.1 进程级并发配额汇总

为避免本地高分辨率浏览器抽帧、Blender 光追渲染与 FFmpeg 解码耗尽系统内存或阻塞事件循环，各子系统通过 [`limiter`](../src/shared/concurrency.js) 实行分级并发控制：

| 资源域 | 并发上限 | 实现位置与策略说明 |
|---|---|---|
| HyperFrames 正式渲染 | 全进程 **1** 路（内部 `1–6` Workers） | [`hyperframes-tools.js`](../src/render/hyperframes-tools.js) `renderSlot = limiter(1)`；单作业 Worker 数由 `HF_RENDER_WORKERS` 控制（≥6 核且 ≥12 GiB 内存默认 `2`） |
| HyperFrames 诊断与抽帧 | 全进程 **2** 路 | `reviewSlots = limiter(2)`；单次 `review` 内部并行运行同副本的 `check` 与 `snapshot` |
| Blender 建模、试拍与渲染 | 同一工程的不同镜头可并行，同镜头串行 | [`blender-scheduler.js`](../src/render/blender-scheduler.js) 在 ≥24 GiB 内存时按可用逻辑处理器数量分配正式渲染与其他任务的并发数，≥10 核各 2 路，8–9 核各 1 路。其余设备共用 1 路。正式渲染无新帧空闲 1800s 超时（总上限 24h） |
| 参考视频上传与分析 | 全进程 **2** 路（FFmpeg 双线程） | [`reference-video.js`](../src/render/reference-video.js) `limiter(2)`，解码固定 `-threads 2` 且像素采样上限 480 帧 × `160×90` |
| 图片 `sips` 解码与预览 | 服务端 **2** 路 / 浏览器上传 **3** 路 | [`image-uploads.js`](../src/http/image-uploads.js) 服务端 `limiter(2)`；[`use-image-uploads.js`](../app/chat/use-image-uploads.js) 前端队列 3 路并发 |
| Seed Audio 音频生成 | 全进程 **2** 路 | [`audio-jobs.js`](../src/tools/audio-jobs.js) `admit = limiter(2)`，同会话同参数共享请求 |
| 工作区文件读写 | 读取 **8** 路；写入按路径互斥 | [`workspace-tools.js`](../src/workspace/workspace-tools.js) `readSlot = limiter(8)`；`write` / `edit` 按 NFC 小写路径串行排队 |

### 6.2 本地存储拓扑

```text
remotion_agent/
├── .pi-state/                         # 宿主私有状态目录（0700 权限，不暴露给文件浏览接口）
│   ├── auth.json                      # Pi ModelRuntime 运行时占位凭证
│   ├── chats/<chat-uuid>.json         # 会话轮次、parts、queue、usage、timing、Pi entries（tmp+rename 原子写入）
│   ├── uploads/<img-uuid>.json        # 上传图片尺寸、路径与原图/预览双 SHA-256 记录
│   └── videos/<vid-uuid>.json         # 上传视频规格、抽帧时间点与四文件 SHA-256 记录
└── workspace/                         # 用户共享创作工作区（所有文件工具与 /api/files 的唯一根目录）
    ├── assets/
    │   ├── uploads/                   # 用户上传的原始图片与参考视频（.<ext>）
    │   │   └── .previews/             # 模型与前端使用的缩放预览图、视频封面、720p 代理片与 16 帧总览
    │   └── audio/                     # Seed Audio 生成的 PCM16 WAV 与可选 .srt / .jsonl 字幕
    ├── blender/<project>/<shot>/      # Blender 独立版本构建目录（.blend、多机位拼图、range 试拍与评审记录）
    └── hf-<name>-<8hex>/              # HyperFrames 动效工程目录
        ├── index.html                 # 场景入口（#root + window.__timelines.main）
        ├── gsap.min.js                # 本地 GSAP 动画引擎
        ├── variant.js                 # 参数化槽位配置（window.__MOTION_VARIANT__）
        ├── motion-kit.js              # 本地确定性绘图与自适应布局辅助库（window.MotionKit）
        ├── assets/                    # MotionSC 中文字体、复制到工程内的图片/音频及 3d/<shot>-<renderJobId>.mp4
        └── out/                       # 抽帧快照、视觉评审 JSON、导出的成片 MP4、变体 MP4/JSON 与对比拼图
```

### 6.3 安全模型与运行边界

1. **单机监听与跨站防护**：`server.js` 固定绑定 `127.0.0.1`（不监听公网网卡），强制校验 `Host` 白名单（`127.0.0.1:<port>` / `localhost:<port>`）、同源 `Origin` 以及 `Sec-Fetch-Site: cross-site`（仅放行顶层主页导航跳转），阻断恶意网页发起的本地 CSRF / DNS Rebinding 调用。
2. **文件边界与符号链接防御**：`workspacePath` 对每一级目录调用 `lstat`，拒绝任何跳出 `workspace/` 的路径、符号链接、硬链接（`nlink > 1`）与特殊文件；`serveFiles` 打开文件时额外指定 `O_NOFOLLOW` 并二次核对设备号与 `inode` 防竞态替换。
3. **同源活动内容隔离**：`/api/files?preview=1` 仅对安全的音视频与位图返回 `Content-Disposition: inline`（附带 `X-Content-Type-Options: nosniff` 与 `Cross-Origin-Resource-Policy: same-origin`），HTML、SVG、JS 等一律强制作为附件下载或拒绝内联预览，防止模型生成的网页脚本在工作台同源上下文中执行。
4. **凭证隔离与外部网络约束**：子进程使用清洗后的 `localEnvironment()`，不传入 `AI_API_KEY` 与 `AUDIO_API_KEY`；聊天报错与轨迹接口均对模型密钥做全文替换脱敏；模型请求与音频文件下载均设置 `redirect: 'error'`（音频下载强制 HTTPS 且不携带 Authorization 头）；FFmpeg 探测外部素材统一限制 `-protocol_whitelist file`。
5. **本机可信定位**：`bash` 工具与 Blender Python 脚本以启动服务的系统用户身份直接执行，具备该账号在主机上的文件与网络访问能力，无容器级强沙箱隔离。因此本服务仅面向**可信本机单用户**使用，严禁直接暴露到公网或多租户共享环境。

---

## 7. 验证体系与文档导航

### 7.1 自动化测试矩阵

项目采用 Node.js 原生测试运行器（`node --test test/*.test.js`），在不依赖付费外部网关的前提下通过本地模拟服务覆盖核心链路：

| 测试分类 | 代表测试文件 | 覆盖重点 |
|---|---|---|
| 运行时与缓存 | `agent-session.test.js`、`model-config.test.js`、`prompt-cache.test.js` | 系统提示词装配、旧会话上下文清洗、路径越界拦截、缓存格式识别、断点跳过临时提醒、视觉拼图阶梯裁剪 |
| 计划与问卷交互 | `plan-tracker.test.js`、`plan-view.test.js`、`info-form.test.js` | 计划阶段动态推理分级、Tools 前缀保持的收尾对账、失败门禁、问卷独占批次拦截与跨重启恢复 |
| Web 接口、队列与轨迹 | `chat-api.test.js`、`queue-steer.test.js`、`trajectory.test.js`、`turn-view.test.js` | 图片/视频上传哈希核验、SSE 增量同步、Range 文件流、排队自动续跑、中途 Steer 插话与回退、实时轨迹构建与脱敏 |
| 渲染、视频与音频引擎 | `hyperframes-tools.test.js`、`frame-review.test.js`、`blender-tools.test.js`、`blender-scheduler.test.js`、`inspect-video.test.js`、`generate-audio.test.js` | 工程创建、画面信号提取、A/B 变体批量渲染、参考视频 `blueprint` / `compare` 节奏评分、Blender 调度器与 Metal/EEVEE/Cycles 流程、WAV 采样对齐（配合 `HF_SMOKE=1` / `BLENDER_SMOKE=1` 执行本机真实编解码冒烟验证） |

### 7.2 模块文档索引

- **创作流程**
  - [动效制作流程与代码入口](skill/hyperframes.md)
- **工具与引擎参考**
  - [本地 HyperFrames 渲染、MotionKit 与 MP4 验收](tools/hyperframes.md)
  - [Blender 三维镜头建模、试拍与渲染](tools/blender.md)
  - [上传参考视频、结构蓝图与 `inspect_video`](tools/inspect-video.md)
  - [工作台图片上传与模型输入](tools/image-uploads.md)
  - [工作区与批量文件及素材探测工具](tools/batch-files.md)
  - [`generate_audio` 与 `await_audio` 音频生成和收取](tools/generate-audio.md)
  - [`generate_form_for_info_collection` 人工选择与确认](tools/generate-form-for-info-collection.md)
  - [`update_plan` 计划追踪与动态推理分级](tools/update-plan.md)
  - [`present_files` 文件交付与 A/B 同屏对比](tools/present-files.md)
- **工作台交互与可观测性**
  - [运行中消息排队与插话引导（Queue & Steer）](queue-steer.md)
  - [运行轨迹观测与调试（Trajectory Inspector）](trajectory.md)
