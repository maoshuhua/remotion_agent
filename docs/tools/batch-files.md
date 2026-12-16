# 工作区与批量文件工具（`read` / `write` / `edit` / `bash` / `read_many` / `write_many` / `prepare_assets`）

[工具注册表](../../src/tools/tool-registry.js)组合了 [工作区基础工具](../../src/workspace/workspace-tools.js) 与 [批量文件及素材工具](../../src/tools/batch-files.js)。所有文件读写工具均受 [工作区路径校验](../../src/workspace/workspace-files.js) 保护，限制在 `workspace/` 目录树内；`bash` 则以服务当前系统账号在 `workspace/` 下直接运行本机命令。

## 工具清单与并发模式

| 工具 | 调度模式 | 参数结构 | 约束与宿主行为 |
|---|---|---|---|
| `read` | `parallel` | `{"path":"...","offset":1,"limit":200}` | 行号从 1 开始，支持读取文本与图片；全进程最多 8 路并发读取（`readSlot`），缺失文件直接报错不走模糊查找 |
| `write` | `sequential` | `{"path":"...","content":"..."}` | 覆盖或新建工作区文件，按 NFC 归一化小写路径加互斥锁排队（`mutate`），防止多会话并发写坏同一文件 |
| `edit` | `sequential` | `{"path":"...","edits":[{"oldText":"...","newText":"..."}]}` | 同一路径互斥加锁；执行前校验每个 `oldText` 非空且在原文件中**精确命中唯一一次**，否则整批拒绝 |
| `bash` | `sequential` | `{"command":"...","timeout":30}` | 使用 `/bin/bash` 在 `workspace/` 执行，`timeout` 单位为秒；单块标准输出超过 16,000 字符时自动保留前 10,000 与后 4,000 字符并在中部标注节选 |
| `read_many` | `parallel` | `{"files":[{"path":"...","offset":1,"limit":100}]}` | 一次读取 `1–8` 个独立文件或图片（内部 4 路并发），每项前附 `{"index":N,"path":"..."}` JSON 头，单项失败不影响其余项 |
| `write_many` | `sequential` | `{"files":[{"path":"...","content":"..."}]}` | 一次写入 `1–8` 个互不重复的路径（内部 4 路并发，复用单文件写锁），存在重复路径时整批前置拒绝；部分失败不回滚已成功项 |
| `prepare_assets` | `sequential` | `{"files":[{"path":"...","target":"..."}]}` | 一次探测 `1–30` 个图片或音视频素材（内部 4 路并发），可选复制到新相对路径 `target`（采用 `COPYFILE_EXCL`，目标已存在时绝不覆盖） |

## `prepare_assets` 素材探测与图片视觉元数据

`prepare_assets` 在隔离渲染运行时中调用 `ffprobe` 与 `ffmpeg` 检查工作区内的上传原图、音频或视频，按输入顺序返回每项的 `size`、`streams`、`format`，并对常见光栅图片（PNG、JPG/JPEG、WebP、GIF、BMP、TIF/TIFF）额外提取 `imageMeta`，供模型在[泛化复刻与 A/B 裂变](inspect-video.md)中安全适配画幅与配色：

```json
[
  {
    "path": "assets/uploads/0f8fad5b-d9cb-469f-a165-70867728950e.png",
    "target": "hf-shoe-12345678/assets/hero.png",
    "size": 245120,
    "streams": [{ "codec_name": "png", "width": 1200, "height": 1500, "pix_fmt": "rgba" }],
    "format": {},
    "imageMeta": {
      "width": 1200,
      "height": 1500,
      "aspectRatio": 0.8,
      "orientation": "portrait",
      "hasAlpha": true,
      "palette": ["#f4efe6", "#1d242b", "#e05a47", "#8c9ba5", "#d9b48f"]
    }
  }
]
```

- `orientation`：宽高比超过 `1.08` 记为 `landscape`，高宽比超过 `1.08` 记为 `portrait`，其余记为 `square`。
- `hasAlpha`：根据解码像素格式（`rgba`、`yuva`、`pal8`、`ya`、`argb`、`abgr`、`bgra`）判断是否含透明通道；透明抠图可直接叠放投影，实底图建议装入圆角卡片或遮罩容器。
- `palette`：缩小至 `48×48` RGB24 后聚类提取最多 5 个高区分度主色（十六进制），便于在用户未指定品牌色时与原片 `colorRoles` 协调配色。

## 路径安全与子进程环境隔离

- **工作区边界（`workspacePath`）**：对目标路径逐级执行 `lstat`，拒绝跳出 `workspace/` 根目录、拒绝根目录自身作为文件目标，并拒绝任何符号链接（Symlink）、硬链接（`nlink > 1`）以及非普通文件/目录（FIFO、Socket、设备文件）。
- **子进程纯净环境（`localEnvironment` & `mediaPaths`）**：`bash`、HyperFrames 和 Blender 子进程均不继承宿主 Node 进程的完整 `process.env`，仅注入真实的 `HOME`、`TMPDIR`、`LANG`、`USER`、`LOGNAME`、`SHELL` 以及包含当前 Node 目录、Homebrew 常用路径和依赖内私有 `ffmpeg` / `ffprobe` 副本的 `PATH`。服务配置的 `AI_API_KEY` 与 `AUDIO_API_KEY` 不会通过环境变量暴露给子进程（注意：本机非沙箱 `bash` 仍拥有当前系统账号的文件与网络读写权限，请勿在不可信多租户环境暴露服务）。

运行 `node --test test/agent-session.test.js` 可验证路径越界拦截、符号链接拒绝、批量读写、精确编辑与环境变量隔离。
