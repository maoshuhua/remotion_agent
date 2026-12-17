# `update_plan` 计划追踪与动态推理分级

[计划工具](../../src/tools/update-plan.js)接收当前任务的完整有序步骤列表。模型决定阶段划分与下一步行动，宿主负责校验快照、在长链路中按需提醒、联动动态推理等级，并在回合结束前执行计划对账。计划更新本身不触发文件修改、渲染或交付。

```json
{
  "phase": "creative",
  "explanation": "正在核对主标题与转场节奏",
  "plan": [
    {"step": "确定创意方向与分镜", "status": "completed"},
    {"step": "制作动画并检查画面", "status": "in_progress"},
    {"step": "导出、验收和交付", "status": "pending"}
  ]
}
```

## 入参与阶段标记

- `plan`：必填，至少 1 步。每项含非空的 `step` 与 `status`：
  - `pending`：未开始；
  - `in_progress`：当前执行中（每次快照最多允许 1 项）；
  - `completed`：已有回执核实完成；
  - `timed_out` / `failed` / `blocked`：已尝试但超时、确认失败、缺少前置条件或等待外部输入。异常状态均不计入已完成数，且应在 `explanation` 说明具体原因。
- `explanation`：可选，展示在计划面板的当前状态说明。[共享校验](../../src/shared/plan.js)会自动清理步骤与说明首尾空白。校验失败的调用不会覆盖最近一次有效快照。
- `phase`：可选，标记下一阶段工作性质（`creative` 用于理解、设计、编码、看图与返工；`files` 用于纯文件复制、移动、重命名或打包；`delivery` 用于渲染导出、技术验收与文件交付）。

## 动态推理分级与缓存协同

[推理分级器](../../src/agent/reasoning-stage.js)与[模型配置](../../src/agent/model-config.js)结合 `AI_REASONING_EFFORT`、`AI_FINISH_EFFORT`（默认 `low`）和 `AI_DYNAMIC_EFFORT`（`auto` | `true` | `false`，默认 `auto`）决定每次模型请求的 `reasoning_effort`：

1. **缓存优先保护**：当 `AI_DYNAMIC_EFFORT=auto` 且提示词缓存格式解析为 `anthropic` 时，宿主全程固定使用基础 `AI_REASONING_EFFORT`，避免中途切换推理参数导致上游 Anthropic KV 前缀缓存失效；在 OpenAI 兼容缓存格式或显式设为 `true` 时启用动态分级（DeepSeek 模型还会同步映射 `thinking: { type: "enabled" | "disabled" }`）。
2. **动态降档规则**（启用动态分级且基础等级不为 `none` 时）：
   - 上批工具出现错误、返回了内联图片（如拼图）、执行了 `hyperframes` 视觉检查类动作（非 `export`/`render`/`variants`），或计划处于 `creative` 阶段时，恢复基础推理等级；
   - 单独调用 `update_plan` 切换到 `phase: "files"`（或步骤名明确为纯复制/移动/重命名/打包）且存在 `in_progress` 步骤时，仅对**紧随其后的一次模型请求**设为 `none`；
   - 进入 `phase: "delivery"`、刚执行完 `hyperframes`（`export`/`render`/`variants`）/`media_probe`/`present_files`、全部步骤已完成，或处于收尾计划核对轮次时，切换为 `AI_FINISH_EFFORT`（默认 `low`）。

## 上下文提醒与零缓存损耗的收尾核对

[计划追踪器](../../src/agent/plan-tracker.js)在每个 Pi 会话内独立维护最新有效计划、距上次更新的工具调用计数，以及 `media_probe` / `present_files` 的未消除失败集合：

- **按需提醒**：在收到同步音频/`await_audio`/`media_probe`/`present_files` 里程碑回执、发生上下文压缩（`session_compact`），或累计每执行 **6 次**其他工具后，若计划尚未完成，宿主在发送给模型的消息末尾临时附加一条状态提醒。[缓存断点锚定](../../src/agent/model-config.js)会自动将 `cache_control` 保留在提醒之前的最后一条持久化历史消息上，避免临时提醒污染后续缓存前缀。
- **收尾对账（`agent_before_settle`）**：若模型正常输出最终文本回复（`stopReason === "stop"`）但计划仍存在未完成项，宿主先锁定该最终回复，再追加一次隐藏的 `motion-plan-review` 核对回合。
  - 为保护 Token-0 工具定义前缀缓存，核对请求**保持 `payload.tools` 列表完全不变**，由 `tool_call` 钩子严格拦截：仅允许调用一次 `update_plan`，且步骤数量、原文与顺序必须与原计划完全一致；
  - 若 `media_probe` 或 `present_files` 仍有未解决的失败回执，普通更新与收尾核对均拒绝将计划全部标为 `completed`；
  - 核对回合最多执行一轮，结束后立即返回此前锁定的助手回复。用户主动停止、模型报错或进入问卷等待不会触发收尾核对。

## 工作台展示与恢复

[事件转换](../../src/http/turn-events.js)将规范化后的计划写入对应工具记录，[计划面板](../../app/chat/plan-panel.jsx)从最后一轮反向定位最新有效快照。运行期间进度分子按「已完成数 + 进行中 1 步」展示（例如第 1 步已完成、第 2 步进行中时显示 `2/3`）；回合结束后仅统计真实 `completed` 步数，全部完成时默认收起，部分完成时在摘要优先高亮异常步骤及原因。面板折叠或隐藏偏好按会话与轮次保存在 `sessionStorage`。

进入[人工选择](generate-form-for-info-collection.md)暂停时，追踪器快照写入 `chat.resumePlan`（含 `plan`、`sinceUpdate` 与 `failures`），用户回答恢复会话时无损还原。

运行 `node --test test/plan-tracker.test.js test/plan-view.test.js test/prompt-cache.test.js test/model-config.test.js` 可验证进度提醒、工具前缀缓存保持、失败拦截、恢复与视图展示逻辑。
