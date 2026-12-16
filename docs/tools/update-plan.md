# `update_plan` 计划与进度

[工具定义](../../src/tools/update-plan.js)接收同一任务的完整有序步骤列表。模型决定下一步工作，宿主记录进度。计划更新本身不启动文件写入、渲染或交付。

```json
{
  "phase": "creative",
  "explanation": "正在核对主标题与转场",
  "plan": [
    {"step": "确定创意方向", "status": "completed"},
    {"step": "制作动画并检查画面", "status": "in_progress"},
    {"step": "导出、验收和交付", "status": "pending"}
  ]
}
```

## 入参与回执

- 只有 `plan` 必填。每次提交至少一步。每项包含非空的 `step` 和 `status`。未开始用 pending，进行中用 in_progress（最多一个），已核实完成用 completed。请求超时用 timed_out，确认失败用 failed，缺少前置条件用 blocked。异常步骤在 `explanation` 说明原因，均不计入已完成数。
- 可选的 `explanation` 是面板说明。[共享校验](../../src/shared/plan.js)清理步骤与说明首尾的空白。工具正文为 `Plan updated`，`details` 包含 plan 和非空说明。失败更新不替换最近的成功记录。
- 可选的 `phase` 留在原始调用参数中。creative 用于创作与检查，files 用于单纯复制、归档等机械操作，delivery 用于导出与验收。[推理等级选择](../../src/agent/reasoning-stage.js)读取上批工具的调用与结果。启用推理时，单独的文件阶段且有当前步骤可让下一次请求用 none，收尾使用配置的结束等级。失败、图片和视觉检查优先保留基础等级。

## 模型如何持续同步

[追踪器](../../src/agent/plan-tracker.js)按轮维护已确认计划、工具次数和验收或交付失败状态。音频收取、验收、交付等关键回执、上下文压缩或累计每六次其他工具调用后，若计划未完成，可在模型上下文中补入计划提醒。提醒只用于模型，原始用户文本不变。

当模型正常给出最终答复而计划仍未完成时，宿主保留原答复，再请求一次计划核对。核对只允许原步骤和顺序，拒绝删除步骤、重复调用其他工具以及在验收或交付失败未消除时确认全部完成。用户停止、模型错误和问卷等待均不触发正常收尾。步骤状态只能说明任务进度，交付结果查看[文件回执](present-files.md)。

## 页面和恢复

[事件转换](../../src/http/turn-events.js)把有效计划附到对应的工具记录。[对话记录](../../app/chat/transcript.jsx)合并展示本轮历史更新。[计划面板](../../app/chat/plan-panel.jsx)从最后一轮反向查找最近成功快照，优先定位进行中、待处理、其他未完成项。执行时进度为已完成数加进行中的一步，示例显示 2/3，实际完成 1 步。正常结束后只计已完成数，计划默认收起，部分完成时在摘要中优先显示异常步骤和原因。

对于旧记录，[展示逻辑](../../app/chat/plan-view.js)只在本轮正常结束、最新音频回执报超时、唯一未完成的音频步骤为待处理，且步骤文字或计划说明明确提及音频超时时补显示超时，原始快照保持不变。

折叠或隐藏只改变展示，偏好按对话与轮次保存在 sessionStorage。进入[人工确认](generate-form-for-info-collection.md)时显示「待你确认」，原步骤仍保留；恢复时载入追踪快照。新消息开始新计划。页面刷新通过历史和 SSE 恢复。

运行 `node --test test/plan-tracker.test.js test/chat-api.test.js test/info-form.test.js test/model-config.test.js` 检查进度同步、收尾限制、恢复、流式展示数据和阶段策略。
