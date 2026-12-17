# `present_files` 文件交付与同屏对比

[交付工具](../../src/tools/present-files.js)校验工作区内已有文件并逐项返回交付回执。Web 工作台根据回执渲染内联媒体卡片、A/B 双视频同步对比器及泛化快捷操作栏；CLI 提示模型在回复中附上本地下载链接。文件保留在 `workspace/` 内，预览和下载依赖本地服务运行。

```json
{
  "filepaths": [
    "hf-demo-12345678/out/variant-A-0123456789ab-a1b2c3d4-30.mp4",
    "hf-demo-12345678/out/variant-B-0123456789ab-e5f6a7b8-30.mp4"
  ],
  "labels": ["A版 · 核心卖点直出", "B版 · 前3秒高反差钩子"]
}
```

## 参数与回执

- `filepaths`：必填，至少含 1 项的工作区相对路径字符串数组，按输入顺序逐项校验。
- `labels`：可选，与 `filepaths` 按位置对应的显示标题数组（每项最长 80 字符），用于多方案或 A/B 变体交付时的卡片徽标覆盖。若交付文件为 `hyperframes variants` 导出的 `out/variant-*.mp4` 且同目录下存在同名 `.json` 清单，工具会自动读取其中的 `{ id, label, summary }` 元数据。
- [路径校验](../../src/workspace/workspace-files.js)拒绝绝对路径、`..` 越界、符号链接、硬链接（`nlink !== 1`）、特殊文件、目录和不可读文件。单批内部分文件缺失或未验收时，保留其余成功项并按原位置报告错误。

```json
{
  "success": false,
  "files": [
    {
      "status": "success",
      "path": "hf-demo-12345678/out/variant-A-0123456789ab-a1b2c3d4-30.mp4",
      "file_name": "variant-A-0123456789ab-a1b2c3d4-30.mp4",
      "size": 412800,
      "mime_type": "video/mp4",
      "url": "http://127.0.0.1:3100/api/files?path=hf-demo-12345678%2Fout%2Fvariant-A-0123456789ab-a1b2c3d4-30.mp4",
      "variant": { "id": "A", "label": "A版 · 核心卖点直出", "summary": "首帧直接展示产品主视觉" }
    },
    { "status": "error", "error": "文件不存在" }
  ]
}
```

仅当全部文件成功时 `success` 为 `true`，否则工具标记 `isError: true`。[计划追踪器](../../src/agent/plan-tracker.js)在存在未消除的交付失败时禁止在收尾核对中将计划全部标为完成。

## MP4 交付准入条件

[渲染工具](../../src/render/hyperframes-tools.js)在当前 Pi 会话内存中维护已通过验收文件的 SHA-256（`approved`）与源码评审状态（`reviewed`）：

1. **禁止交付试拍文件**：`blender/.../range-*/trial.mp4` 仅用于连续动作复核，任何情况下不允许作为成片交付。
2. **强制解码验收**：所有 MP4（含工程外文件和智能规格的视频）交付前必须在当前会话通过 `hyperframes export`、`hyperframes variants` 或独立 `media_probe` 验收，且交付时的实时文件 SHA-256 必须与验收记录一致。
3. **源码版本一致性**：对于标准输出 `out/<摘要前12位>-<fps>.mp4` 及变体输出 `out/variant-<id>-<摘要前12位>-<参数摘要>-<fps>.mp4`，宿主会实时重算工程源码树摘要，要求与文件名中的 12 位母版摘要一致且未被标记为退回修改（`revise`），防止改动源码后误交付旧版视频。
4. **跨会话与恢复**：开启新一轮对话或从[人工选择](generate-form-for-info-collection.md)恢复会重建 Pi 会话；若落盘视频未变，可直接调用 `media_probe` 重新登记验收，无需重复渲染。

## 媒体卡片、A/B 同屏对比与泛化快捷栏

- **交付卡片与同屏对比**：[交付组件](../../app/chat/delivery.jsx)按原顺序在回复正文下方渲染结果。
  - 当单次 `present_files` 成功交付 **2 个及以上视频**时，默认启用 [ABVideoCompare](../../app/chat/ab-video-compare.jsx) 同屏对比视图：支持左右任选变体（或本对话历史中的参考原片）、同步播放/暂停、循环开关、进度条联动拖拽、`±1/30s` 逐帧步进、静音/左声道/右声道切换、单版下载，以及一键切回「独立列表」或发起「基于偏爱版本继续迭代」。
  - 当单次 `present_files` 成功交付 **1 个视频**时，卡片下方展示 `FissionQuickBar` 快捷操作栏：若对话含参考视频可一键展开「对比原片」双屏同步播放，同时提供「换图泛化」（自动拉起图片选择并填充提示词）、「改需求泛化」和「生成 A/B 测试版」快捷入口。
- 同一轮中，另存为新文件名并重新验收的成片按 SHA-256 匹配已导出的内容，避免要求重复交付。[聊天记录](../../app/chat/turn-view.js)只展示一次同路径或验收摘要相同的成片，保留原始工具回执。显式导出的多版本按各自的文件独立展示和核对。
- **制作过程自动媒体卡片**：[生成媒体提取](../../src/http/generated-media.js)还会从工具回执自动提取过程预览卡片（收纳在折叠的「已完成」制作过程及轨迹检查器中）：
  - `generate_audio` / `await_audio`（及历史 `motion_generate_bgm`）生成的本地音频；
  - `hyperframes` 的 `review`、`snapshot`、`compose`、`variants` 生成的拼图与最多 16 张带时间戳的单帧原图（单帧默认折叠，展开后按需加载）；
  - `blender` 的 `preview` 多机位拼图与单帧，以及 `preview_range` 的 `trial.mp4` 试拍短片、`sheet.png` 拼图和 `detail.png` 正式采样细节图。
  - 同一轮内若 `present_files` 成功交付了相同路径，制作过程内自动去重，仅保留正式交付处的卡片。旧对话缺少卡片元数据时，服务端读取对话会自动根据历史工具输出与仍在工作区的文件恢复预览。

## 本地文件服务（`/api/files`）

[事件转换](../../src/http/turn-events.js)与[文件接口](../../src/http/file-api.js)始终根据工作区相对路径重新计算文件名、MIME 与可预览类型，绝不转发外部 URL。每次请求都会校验 `workspace` 真实路径、`O_NOFOLLOW` 文件句柄与 `inode / nlink === 1`。

| 请求形式 | 响应行为 |
|---|---|
| `GET /api/files?path=<相对路径>` | 普通文件默认以 `application/octet-stream` + `Content-Disposition: attachment` 下载；若目标为目录（省略 `path` 表示 `workspace/` 根目录），返回非隐藏文件与子目录 JSON 列表（供「工作区文件」弹窗浏览） |
| `GET /api/files?path=<相对路径>&preview=1` | 仅允许 `audio/*`、`video/*` 及 `image/(png\|jpeg\|gif\|webp\|avif)` 以 `inline` 方式预览；HTML、SVG、脚本与字幕等拒绝内联（返回 `415`），防止同源活动文档执行 |
| `HEAD /api/files?path=<相对路径>` | 校验文件存在性与大小并返回响应头（前端下载前先用 `HEAD` 探测文件是否已被移除） |
| 带单个 `Range: bytes=...` 的 `GET` | 支持闭区间、开放末端与后缀字节范围请求；有效区间返回 `206 Partial Content`，越界返回 `416`，保障音视频流畅拖动播放 |

运行 `node --test test/chat-api.test.js test/hyperframes-tools.test.js` 可验证混合成败回执、变体标签、字节下载、内联白名单、Range 拖动与失效验收拦截。
