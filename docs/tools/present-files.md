# `present_files` 文件交付

[工具](../../src/tools/present-files.js)检查已有文件并逐项返回交付结果。工作台根据结果生成文件卡片，CLI 提示模型提供本地下载链接。文件仍位于 `workspace/`，下载需要本地服务运行。

```json
{"filepaths":["demo/brief.md","demo/sound.wav"]}
```

`filepaths` 是至少含一项的非空路径字符串数组。按输入顺序检查，使用工作区相对路径。[路径校验](../../src/workspace/workspace-files.js)及文件检查拒绝绝对交付路径、父目录段、链接、特殊文件、目录和不可读文件。缺少文件时保留同批其他成功项。工具不会自动为缺失文件补做生成。

## 读取回执

工具正文第一行给出交付数，后续逐项列出名称、字节数和本地 URL 或错误。结构化 `details` 示例如下，端口由运行环境决定。

```json
{
  "success": false,
  "files": [
    {"status":"success","path":"demo/brief.md","file_name":"brief.md","size":268,"mime_type":"text/markdown","url":"http://127.0.0.1:3100/api/files?path=demo%2Fbrief.md"},
    {"status":"error","error":"文件不存在"}
  ]
}
```

仅全部成功时 `success` 为 true，否则工具标记 `isError`。模型应说明失败项并保留成功结果。[计划追踪器](../../src/agent/plan-tracker.js)在有未解决的交付失败时限制收尾确认。

## MP4 的检查条件

[渲染工具](../../src/render/hyperframes-tools.js)维护当前 Pi 会话已验收文件的 SHA-256。对于 hf 工程目录中的 MP4，或 Web 固定画幅或时长时的任意 MP4，需要先通过 export 内置验收或 media_probe。交付时再核对文件摘要。标准输出名 `out/<源码摘要前12位>-<fps>.mp4` 还要求当前源码摘要匹配。

修改文件、开始新一轮或从人工选择恢复后，旧验收记录不能授权交付。对已有视频可先重新调用 [media_probe](hyperframes.md)，不必无条件重新渲染。

## 卡片与文件服务

交付结果按原顺序排在回复正文下方，保留同批失败项的位置。音视频和图片可在右上角下载、查看文件详情。检查画面的拼图留在制作过程内，展开「已完成」查看。

工作台也会从[生成工具回执](../../src/http/generated-media.js)自动展示成功的 `generate_audio`、`await_audio` 音轨和 HyperFrames `review`、`snapshot` 拼图。展开拼图下方的列表后才加载单帧原图。同一轮里，`present_files` 成功交付同一路径时只保留交付处的卡片。后台提交、上传、读取或复制素材不会生成卡片。通过脚本制作的独立图片或音频仍需调用 `present_files`。

旧对话缺少卡片时，工作台根据成功的工具回执和仍存在的工作区文件恢复预览。不会重新生成素材。

[事件转换](../../src/http/turn-events.js)保留逐项结果，[文件服务](../../src/http/file-api.js)根据相对路径重新生成名称、MIME 与预览类型，不信任工具提供的外部 URL。[交付组件](../../app/chat/delivery.jsx)提供预览和下载。即使模型没有附加文字，文件卡片也能构成一次响应。

| 请求 | 行为 |
|---|---|
| `GET /api/files?path=<相对路径>` | 默认作为附件下载。目录返回非隐藏条目，可省略路径值查看根目录 |
| `GET /api/files?path=<相对路径>&preview=1` | 允许已识别的音视频、PNG、JPEG、GIF、WebP 和 AVIF 内联。HTML、SVG 等仅下载 |
| `HEAD /api/files?path=<相对路径>` | 返回文件响应头 |
| 带单个 Range 的 GET | 支持区间、开放末端与尾部字节请求。有效区间返回 206，无效返回 416 |

每次访问都重新检查路径和文件。历史卡片按路径访问当前文件，删除后可能返回 404，替换后内容可能变化。运行 `node --test test/chat-api.test.js test/hyperframes-tools.test.js` 验证混合回执、下载字节、预览、拖动播放和失效验收。
