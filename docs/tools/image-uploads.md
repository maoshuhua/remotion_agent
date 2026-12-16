# 工作台图片上传与模型输入

工作台先上传原图，发送消息时再引用上传 ID。模型收到缩放预览与原图位置，工程制作使用工作区中的原文件。上传属于 Web 接口，工具列表里没有单独的图片上传工具。

## 选择与上传

[上传组件](../../app/chat/image-uploads.jsx)和[上传队列](../../app/chat/use-image-uploads.js)处理本地选择、粘贴和拖放。每条消息最多 30 张，单张最多 30 MiB。支持 JPG、JPEG、PNG、WebP、GIF、BMP、HEIC、HEIF、TIF 和 TIFF，见[共享格式表](../../src/shared/image-uploads.js)。浏览器最多并发上传三张，按用户选择顺序回填。上传中或有失败项时不能发送，可以移除或重试。

1. `GET /api/chats` 返回当前模型的 `vision` 开关。模型需配置 `AI_SUPPORTS_VISION=true` 并能接收图片。
2. 每张图片单独请求 `POST /api/images?name=<编码后的原文件名>`。正文为原始二进制，Content-Type 使用 `application/octet-stream`。成功返回 201，包含 id、name、width、height、size、path 和 thumbnail。
3. [图片服务](../../src/http/image-uploads.js)在临时目录校验完整性、扩展名、解码格式与像素数。使用 macOS 的 `/usr/bin/sips`，最多两项并发解码，超过 67,108,864 像素的图片拒绝处理。
4. 缩略图按长边上限 1280、640、320 依次尝试，单张预览最多 512 KiB。保留透明通道时使用 PNG；普通图片优先 JPEG，合适的小 PNG 可保留 PNG。动图预览不能代表全部帧。

## 保存和引用

| 位置 | 内容 |
|---|---|
| `workspace/assets/uploads/<id>.<格式>` | 原始字节，不覆盖同名上传 |
| `workspace/assets/uploads/.previews/<id>.<格式>` | 聊天和模型预览 |
| `.pi-state/uploads/<id>.json` | 元数据、原图与预览的 SHA-256 摘要 |

[聊天请求](../../src/http/chat-request.js)支持文字和图片，也允许只发图片。新消息只需要图片 ID。下面的占位符需换成实际上传结果。

```json
{"text":"用图片1作为片头主视觉","images":[{"id":"上传返回的 UUID"}]}
```

[聊天服务](../../src/http/chat-api.js)以本地记录为准，按序解析附件，复核路径、大小和两个文件的摘要。原图缺失或内容变化会在建立任务前拒绝请求。旧会话仍兼容内联图片。服务将编号、尺寸和原图相对路径放到用户文字之前，再将预览作为图片内容发送。只发图片时使用「请分析这些图片。」作为提示。

人工确认后沿用已保存的 Pi 消息，不需要重传图片。在运行中发送[排队或插话消息](../queue-steer.md)时同样支持携带已上传的图片 ID。将原图放进动画工程时，模型优先通过 [prepare_assets](batch-files.md) 批量复制到工程目录（目标已存在时绝不覆盖），并同时获取 `imageMeta`（真实尺寸、横竖屏方向 `orientation`、透明通道 `hasAlpha` 与 5 色主色板 `palette`）用于无拉伸自适应排版。小字与精细图形以原图为准。删除对话或移除已上传的附件不会清理工作区文件。

运行 `node --test test/chat-api.test.js` 验证上传顺序、原图字节、历史恢复、格式错误、文件篡改和路径检查。手工检查可选择两张同名图片，交换描述中的图片编号并核对实际用图。
