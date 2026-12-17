# 本地 HyperFrames 渲染与 MP4 验收

[工具定义](../../src/render/hyperframes-tools.js)把工程初始化、单页快建、浏览器检查、抽帧诊断、视觉评审、多变体裂变和视频导出组织为 `hyperframes` 的 11 个 `action`，并配套独立的 `media_probe` 解码验收工具。项目使用 HyperFrames 0.10.40，模型负责创意设计与动画编程，流程见[动效制作流程](../skill/hyperframes.md)。

## Action 总览与推荐顺序

新建纯代码单页二维作品优先使用 `compose → export → present_files`；多文件、需预先准备素材或结合 [Blender](../tools/blender.md) 的工程使用 `prepare → edit/write → review → export → present_files`；参数化泛化与 A/B 测试在母版通过 `review` 后调用 `variants → present_files`。

| Action | 核心入参 | 宿主行为与回执 |
|---|---|---|
| `doctor` | 无 | 检查 macOS arm64 运行时、Chromium headless shell 与 FFmpeg/ffprobe，返回 `ok`、`version` 和 `issues` |
| `init` | `project`、`width`、`height`、`duration` | 校验[本轮固定规格](../../src/render/generation-spec.js)，创建 `hf-<短名>-<8位随机后缀>` 独立工程目录 |
| `prepare` | 同 `init` | 组合执行 `doctor` + `init`，并直接返回入口 `entry` 路径与初始 `html` 正文 |
| `compose` | `project`、`width`、`height`、`duration`、`timestamps`、`composition` | 一次完成 `doctor`、新建单页工程（注入 `markup`/`css`/`animation`）及首次 `review`（计 1 次 `check` 和 1 次 `snapshot`） |
| `check` | `project` | 在临时副本运行浏览器渲染诊断，要求 `ok === true` 且 `browserSkipped === false`，返回最多 16 条非 `info` 诊断 |
| `snapshot` | `project`、`timestamps`（1–16 个秒数） | 按指定秒数抽帧，生成单帧 PNG、`sheet.png` 拼图、内联预览图及按时间排序的明暗/变化率 `signals` |
| `review` | `project`、`timestamps` | 对同一份源码副本并行执行 `check` 和 `snapshot`（各消耗 1 次预算）；若上次评审退回修改，自动附带旧版拼图供对比 |
| `assess` | `project`、`assessment` | 记录模型对当前源码版本的 8 维视觉评审（`pass` 或 `revise`，退回必填 `fixes`），落盘 `assessment-*.json` |
| `render` | `project`、`fps`（默认 30） | 要求同版源码已通过 `check`、`snapshot` 和 `assess(pass)`，渲染输出 `out/<摘要前12位>-<fps>.mp4` |
| `export` | `project`、`width`、`height`、`duration`、`fps`、`silent`、可选 `assessment` | 可直接附带 `decision: "pass"` 的 `assessment` 一步完成同版评审、`render` 与 `media_probe` 验收；同会话同版本参数命中时复用缓存（`cached: true`） |
| `variants` | `project`、`width`、`height`、`duration`、`fps`、`silent`、`variants`（1–4 组）、可选 `assessment` / `timestamps` | 母版通过 `review` 与 `assess(pass)` 后，在隔离临时目录逐组注入 `variant.js`，依次执行 `check`、`render`、`media_probe`、生成参数清单 `.json`，2 组及以上自动生成对比拼图与 `abComparison` |

## 工程结构与 MotionKit

[工程初始化](../../src/render/create-project.js)接收最长 40 字符的小写英文、数字与连字符短名（首字符为字母或数字），宽高为不超过 8192 的正偶数，时长为 `0.001–3600` 秒（未指定会话规格时默认 `1920×1080`、10 秒；Web 手动时长为 `5–360` 整数秒）。

新建工程目录内包含：

- `index.html`：含 `#root` 容器（`data-composition-id="main"`、`data-width`、`data-height`、`data-duration`）及暂停的主时间轴 `window.__timelines.main = tl`。
- `gsap.min.js`：本地 GSAP 3.14.2，无外部 CDN 依赖。
- `variant.js`：定义 `window.__MOTION_VARIANT__`，供参数化母版与 `variants` 注入配置。
- `motion-kit.js`：注入冻结的全局辅助对象 [`window.MotionKit`](../../src/render/motion-kit.js)。
- `assets/noto-sc.woff2` 与 `assets/Noto-LICENSE.txt`：本地中文字体 `MotionSC`（`font-display: block`）。

### `MotionKit` 辅助接口

| 方法 | 说明 |
|---|---|
| `MotionKit.variant(defaults)` | 递归深合并 `defaults` 与 `window.__MOTION_VARIANT__`（过滤原型污染键），解耦文案、图片路径、配色角色与时间轴代码 |
| `MotionKit.fitContain(srcW, srcH, boxW, boxH, alignX?, alignY?)` | 按原始宽高比完整装入目标框，返回 `{ x, y, width, height, scale }` |
| `MotionKit.fitCover(srcW, srcH, boxW, boxH, alignX?, alignY?)` | 按原始宽高比铺满目标框，返回 `{ x, y, width, height, scale }` |
| `MotionKit.drawImageFit(ctx, image, box, 'contain' \| 'cover')` | 在 Canvas 2D 中按 `box`（支持 `x, y, width, height, radius, alignX, alignY`）安全绘制图片并处理圆角或边界裁切 |
| `MotionKit.paint(tl, duration, draw)` | 将按绝对秒数重绘的 `draw(t)` 绑定到 `tl`，自动绘制首帧，并在 `document.fonts.ready` 与未完成 `document.images` 加载后触发重绘 |
| `MotionKit.phase(t, start, end)` | 将时间区间 `[start, end]` 映射为 `0–1` 平滑插值（Smoothstep `3x² - 2x³`） |
| `MotionKit.random(index, seed?)` | 基于整数索引与种子的确定性伪随机数（返回 `[0, 1)`），保证任意抽帧稳定复现 |
| `MotionKit.route(svgPathD)` | 解析 SVG 路径字符串，返回采样函数 `at(u)`（`u ∈ [0, 1]`），输出弧长等分点的 `{ x, y, angle, length }`（`angle` 为弧度） |

## 单页快建（`compose`）与多变体裂变（`variants`）

### `compose` 示例

```json
{
  "action": "compose",
  "project": "study",
  "width": 1280,
  "height": 720,
  "duration": 4,
  "timestamps": [0, 1.5, 3.0, 3.96],
  "composition": {
    "markup": "<canvas width=\"1280\" height=\"720\"></canvas>",
    "css": "canvas { background: #132534; }",
    "animation": "const cfg = MotionKit.variant({ color: '#fed488' }); const c = document.querySelector('canvas').getContext('2d'); MotionKit.paint(tl, 4, t => { c.clearRect(0, 0, 1280, 720); c.fillStyle = cfg.color; c.fillRect(80 + 960 * MotionKit.phase(t, 0, 4), 300, 120, 120); });"
  }
}
```

`compose` 只创建新目录，`markup`、`css`、`animation` 均不写外层 `<script>` 或 `<style>` 标签。若首次检查未通过，回执仍返回已创建的 `project` 与 `entry`，模型应直接 `edit` 原入口后再调用 `review`，不要重复新建工程。

### `variants` 批量导出与 A/B 对照

当母版通过 `review`（且已 `assess(pass)`，或在 `variants` 调用中直接携带 `decision: "pass"` 的 `assessment`）后，可一次传入 1–4 组变体 `{ id, label, summary?, params }`：

- `id` 为 `1–24` 位字母、数字、下划线或连字符，同一批内唯一。
- 每组变体在独立临时副本中生成专属 `variant.js`（若旧入口未引入 `variant.js` 会自动补齐引用），依次通过 `check`、`render` 与 `media_probe`。
- 产物命名：`out/variant-<id>-<母版摘要前12位>-<参数摘要前8位>-<fps>.mp4` 及同名 `.json` 参数清单（供 [`present_files`](present-files.md) 自动识别变体徽标与摘要）。
- 当 2 组及以上全部成功时，自动抽取对齐采样帧生成 `out/variants-<母版摘要前12位>/compare-<批次摘要>.jpg` 拼图（并内联给模型），同时输出首对变体的 `abComparison`（`pair`、`sampleTimes`、`rhythmScore`、`openingDiff`、`overallDiff`、`peakAlignment`）。该过程不改动母版目录，也不额外消耗 3 次 `review` 预算。

## 画面诊断信号、源码版本与独立验收

- **开场抽帧**。抽帧自动补齐第 0 秒和第 0.5 秒，极短片取末帧。超过 16 张时保留开场，在其余时间点中均匀选取。以工具回执的实际时间为准。
- **画面信号（`signals`）**：`snapshot`、`review` 和 `compose` 按时间排序输出每帧的 `shadowPct`（160×90 灰度低于 8 的近黑占比）、`highlightPct`（高于 247 的近白占比），以及相邻抽帧像素差至少 12 灰度级的 `changedPct` 和变化外接框 `boundsPct`（左、上、右、下百分比），辅助模型定位黑屏、过曝、静止卡顿或局部裁切。
- **源码版本（`revision`）**：[sourceTree](../../src/render/source-revision.js) 按相对路径与文件内容计算 SHA-256，跳过隐藏文件、`node_modules` 和顶层 `out/`，拒绝符号链接、硬链接与特殊文件（上限 2000 项、512 MiB）。源码改动后旧评审自动失效；人工选择暂停恢复或新建会话需重建内存检查记录。
- **独立解码验收（`media_probe`）**：

```json
{"path":"hf-demo-12345678/out/0123456789ab-30.mp4","width":1280,"height":720,"fps":30,"duration":5,"silent":true}
```

[media_probe](../../src/render/media-probe.js) 校验非空且不超过 1 GiB 的普通 MP4 文件：核对容器品牌、单路 H.264 视频轨、`yuv420p` 等兼容像素格式、精确宽高、平均帧率、四舍五入总帧数及容器时长（允许 1 帧误差）；`silent: true` 要求无音轨，`silent: false` 要求含单条有效 AAC 音轨，完整解码时还会检查峰值高于 −90 dB，排除数字静音。音量与同步效果仍需另行评估；最后通过 FFmpeg 完整解码全片并记录文件 `sha256`。[交付校验](present-files.md)对所有 MP4 复核文件摘要，对标准工程成片及变体另核对当前母版 `revision`，并禁止将 Blender 试拍 `trial.mp4` 当作成片交付。

## 生成中断与交付核对

[会话检查](../../src/agent/turn-guard.js)在视频制作已开始、模型在发出工具调用前耗尽单次输出额度时，最多提醒一次分段继续。不会重放被截断的工具调用。用户停止和模型请求报错时不触发补交。

交付按成功回执逐件匹配。用户指定改名时，新路径需要先通过 `media_probe`，与原片摘要相同才可替代原始路径。同一份回执只匹配一支片，部分失败仅补未交付项。

## 运行环境与并发控制

[本地运行时](../../src/render/render-runtime.js)面向 macOS Apple Silicon（`darwin-arm64`），使用隔离临时目录中的私有 FFmpeg/ffprobe 副本，以及 Playwright 缓存的 Chromium headless shell（或 `HYPERFRAMES_BROWSER_PATH` 指定的浏览器）。子进程默认超时 300 秒，取消时向进程组发送 `SIGKILL` 并清理临时目录。

单服务进程内同时最多运行 **1 个渲染任务**（`render` / `export` / `variants`）和 **2 个检查任务**（`doctor` / `check` / `snapshot` / `review`）。单次渲染的并行 Worker 数可通过环境变量 `HF_RENDER_WORKERS` 设为 `1–6`（自动模式在 `≥ 6` 核且内存 `≥ 12 GiB` 时取 `2`，否则取 `1`）。

运行 `HF_SMOKE=1 node --test test/hyperframes-tools.test.js test/frame-review.test.js` 可在本地离线验证真实抽帧、拼图信号、参数化变体、版本失效拦截与音视频解码验收。
