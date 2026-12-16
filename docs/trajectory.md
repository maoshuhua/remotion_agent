# 运行轨迹观测与调试（Trajectory Inspector）

工作台内置完整的会话轨迹观测器，用于复盘和实时诊断 Agent 的系统提示词组装、每步模型请求耗时与首字延迟（TTFT）、推理思考内容、上下文压缩、工具参数与回执以及 Token 缓存命中情况。

## 入口与视图切换

- 打开任意对话后，点击顶部栏中央的 **「对话 / 轨迹」** 视图切换按钮，或点击任一轮回复底部的 **「在轨迹中查看」**（自动定位并滚动到对应轮次）。
- 底层数据接口为 `GET /api/chats/:id/trajectory`，由 [轨迹构建器](../src/http/trajectory.js) 融合持久化的 Pi `entries`、`turn.parts`、`turn.stepTimings` 与内存中正在运行的 `liveTrajectory` 实时生成，并对配置的 `AI_API_KEY` 执行全局递归脱敏（替换为 `[已隐藏]`）。
- 当会话处于 `running` 状态时，[TrajectoryView](../app/chat/trajectory-view.jsx) 既监听 SSE 状态变更，也以 `650ms` 间隔静默刷新（标签页隐藏时暂停），实时呈现流式 `thinking` / `text` 增量、自动重试（`auto_retry_start`）、上下文压缩进度以及 Blender 渲染帧进度（`frame / frames`）。

## 三泳道时间轴与事件表

- **顶部三泳道时间轴（[TrajectoryTimeline](../app/chat/trajectory-timeline.jsx)）**：
  - 按 `lane 0`（用户输入与插话）、`lane 1`（模型生成与上下文压缩）、`lane 2`（工具与子工具执行）分泳道可视化；
  - 支持在「均匀步进视图」与「真实时长比例视图」间切换，支持鼠标框选时间区间过滤下方事件表。
- **结构化事件表**：
  - 覆盖 7 类记录：`system`（初始系统提示词及后续工具/提示词变更差异描述）、`user`（用户提问、附图/参考视频与中途 `steer` 插话）、`context`、`compacted`（上下文压缩摘要）、`message`（助手思考、文本与工具调用）、`tool` 与 `subtool`；
  - 支持按轮次（双击「第 N 轮」徽标）、按单步工具调用组或子工具组折叠/展开，支持多关键词全文检索（同时匹配思考文本、工具入参 JSON、输出回执、系统提示词与请求编号），支持 `↑ / ↓ / Enter / Esc` 键盘导航。

## 右侧多标签详情检查器（[TrajectoryInspector](../app/chat/trajectory-inspector.jsx)）

点击任意事件行或 `#请求编号` 标记，右侧弹出可拖拽调整宽度（默认 `420px`）的检查器面板：

| 选中对象 | 可查看标签与核心信息 |
|---|---|
| **模型请求（`req-#`）** | 请求目的（`assistant` 或 `compaction`）、模型与网关选项、开始时间 / 首 Token 时间（TTFT） / 总耗时、自动重试状态、单次与累计 Token 用量分解（普通输入、缓存读取 `cacheRead`、缓存写入 `cacheWrite`、输出与推理 Token、缓存命中率） |
| **系统记录（`system`）** | 变更原因（如新增/移除工具、动态注入本轮 `video_settings`）、完整拼合后的系统提示词全文、当前激活工具集的 JSON Schema 树 |
| **用户记录（`user`）** | 原始文本、本轮视频规格徽标、参考图缩略图放大与参考视频播放、消息来源（普通提问 / 等待插话 / 已送达插话） |
| **助手消息（`message`）** | 预览视图（可折叠的推理 `thinking` 与 Markdown 正文）、原始块列表（`thinking` / `text` / `tool-call` 块及一键跳转到目标工具记录）、关联请求耗时与 Token 明细 |
| **工具调用（`tool` / `subtool`）** | 概览、代码化参数视图（`payload`，对 `write`/`edit`/`bash`/`hyperframes.compose` 等代码字段提供专属语法排版）、结果输出与结构化 `details` JSON 树、内联媒体预览（拼图、单帧、音频、试拍与交付视频）、工具参数 Schema 与精确计时 |
| **上下文压缩（`compacted`）** | 压缩前上下文 Token 数、压缩请求耗时与 Token 消耗、完整压缩摘要正文 |

运行 `node --test test/trajectory.test.js` 可验证多轮轨迹拼装、实时流式状态合并、工具父子关联、TTFT 记录与密钥脱敏。
