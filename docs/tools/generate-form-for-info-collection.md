# `generate_form_for_info_collection` 人工选择与确认

在工作台发送「只给我两个南京宣传片方向，用卡片让我单选，确认后只复述我的选择」。模型发起问卷后，输入区显示问题。选择后点「确认」，答案进入原工具回执，模型在同一条对话记录中继续。该示例只要求确认方案，不启动制作。

## 触发和工具参数

[聊天服务](../../src/http/chat-api.js) 创建会话时打开 `forms`，由[工具注册表](../../src/tools/tool-registry.js)注册[问卷工具](../../src/tools/generate-form-for-info-collection.js)。CLI 没有表单界面，保留文字提问。[系统提示词](../../prompts/system.md)要求用户明确要先确认时发起不可跳过的问卷。只有主题而不同方向会显著改变结果时，建议提供 2–4 个方向。明确要求直接制作、已有明确方案或只做局部修改时默认不问。模型决定是否发起及具体问题，服务端负责校验、暂停与恢复。

```json
{
  "title": "南京宣传片创意方向",
  "allow_skip": false,
  "fields": [
    {
      "type": "radio",
      "label": "方向",
      "required": true,
      "allow_custom": true,
      "options": [
        {"label": "古今交叠", "description": "城砖翻折成现代天际线"},
        {"label": "秦淮夜游", "description": "沿水巷跟随花灯，节奏舒缓"}
      ]
    },
    {"type": "checkbox", "label": "元素", "options": ["梧桐", "城墙", "长江"]},
    {"type": "input", "label": "片尾标题", "placeholder": "填写一句话"},
    {"type": "textarea", "label": "补充要求"}
  ]
}
```

| 参数 | 本地约束 |
|---|---|
| `title`、`fields[].label` | 必填，最多 160 字符。去掉首尾空白后题目名唯一 |
| `fields` | 1–8 题，按数组顺序展示。类型为 radio、checkbox、input 或 textarea |
| `options` | 选择题必须提供 1–12 个不重复选项。可用字符串或含 label 和可选 description 的对象，说明最多 320 字符 |
| `allow_custom`、`placeholder` | 选择题可开放其他回答。单选时填写会清空已有选项，多选可同时提交。占位文字最长 160 字符 |
| `required`、`allow_skip` | 默认题目选填，允许整份跳过。任一题必填或显式关闭跳过时隐藏跳过按钮，服务端同步校验。确认至少要有一个有效答案 |

## 暂停和恢复

1. Pi 在执行前检查整批工具。问卷必须独占批次，混在同一批的写入和问卷都会被拦截。若存在未收取的[后台音频](generate-audio.md)，先运行 `await_audio`。表单无效时工具返回错误供模型修正。
2. 工具生成随机 `requestId`，以 `terminate: true` 结束本次循环。[事件转换](../../src/http/turn-events.js)将规范化问卷写到工具卡片的 `args`。宿主将本轮和卡片状态设为 `waiting_user_response`，保存 Pi entries、计划快照与计时，释放会话。SSE 发出末次更新后关闭。等待时间不计入执行耗时。
3. [问卷组件](../../app/chat/info-form.jsx)逐题展示，单选后自动进入下一题。分页圆点支持回看和跳题，前后翻页保留输入。提交时会定位到第一道遗漏的必填题。输入其他回答后可按 Enter 继续，Shift + Enter 在多行框中换行。[useChat](../../app/chat/use-chat.js)暂停普通发送，使用[共享校验](../../src/shared/info-form.js)组织答案。刷新或重启服务会恢复待答问题；未提交的输入只在当前组件中保存。
4. [回执处理](../../src/http/form-response.js)核对最新待答卡片、原工具 ID、随机 ID 及 Pi 回执。校验通过后写回同一个工具结果，保存状态并启动任务。单进程内两次提交之间没有异步间隙。重复或过期请求返回 409，无效答案返回 400，原问题仍然可答。
5. [会话入口](../../src/agent/agent-session.js)从 entries 恢复，用不可见的 `motion-form-resume` 标记触发 Pi 的正常执行流程。发给模型的上下文移除标记，仅保留真实工具回执和先前的对话。原文本和图片不会作为新消息重发。前端重新订阅 SSE，历史记录展示可折叠的已选摘要，问卷前后的工具调用分开显示。
6. 恢复会重新创建 Pi 会话。计划及失败状态可恢复，渲染检查和验收缓存只在单次会话内有效。涉及已渲染的 MP4 时按[渲染说明](hyperframes.md)重新检查或验收，优先复用落盘文件。

## HTTP 回执

向 `POST /api/chats/:id/respond` 发送 JSON。以下 ID 取自当前卡片的 `requestId` 与 `id`。

```json
{
  "requestId": "当前问卷的随机标识",
  "toolCallId": "原工具调用标识",
  "action": "confirm",
  "data": {
    "方向": {"selected": "秦淮夜游"},
    "元素": {"selected": ["梧桐", "城墙"]},
    "片尾标题": {"selected": "这里是南京"}
  }
}
```

题目名对应答案。单选和文字的 `selected` 是字符串，多选是字符串数组。其他回答写入 `customValue`。文字和自定义输入各限 500 个 UTF-16 代码单元。空白选填项省略。模型只收到 `action` 和清洗后的 `data`。

- 跳过全部时，同一接口携带两个 ID、`action: "skip"` 和空的 `data`。模型继续自主决策。
- 停止任务时，向 `POST /api/chats/:id/stop` 提交两个 ID。记录取消并将本轮标记为 `stopped`，不再请求模型。
- 问卷处于 `waiting_user_response` 待答期间，允许通过 `POST /api/chats/:id` 携带 `mode: "queue"` 追加[排队消息](../queue-steer.md)（待本轮回答并执行完毕后按 FIFO 自动运行）；但直接普通发送或 `mode: "steer"` 插话会返回 `409 请先处理待确认的问题`。在「轨迹」视图下若触发待答问卷，页面底部仍会浮现紧凑输入栏供直接确认。
- 提交遇到网络错误时先重新读取对话，避免自动重发。其他标签页通过对话列表同步问题状态。

## 验证

运行 `node --test test/info-form.test.js`。测试使用真实 Pi、临时会话目录与本地模拟网关，覆盖表单校验、并发提交、服务重建、计划收尾、跳过、连续提问、停止及同批工具拦截。界面回归时检查待答刷新、选项与自定义输入互斥、上一步保留回答、确认后回到普通输入区，以及重新打开对话时只读摘要的内容。
