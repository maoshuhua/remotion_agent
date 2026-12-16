# 本地 HyperFrames 渲染与 MP4 验收

[工具定义](../../src/render/hyperframes-tools.js)把建工程、浏览器检查、抽帧和渲染组织为 `hyperframes` 的不同 action。项目使用 HyperFrames 0.10.40，本地代码创建空白工程。模型负责设计与编程，见[制作流程](../skill/hyperframes.md)。

## 推荐调用顺序

下列参数用于同一 Pi 会话。将示例工程名和文件路径换成真实回执。静音示例不需要生成音频。

| 步骤 | 工具和参数 | 宿主行为 |
|---|---|---|
| 建立工程 | hyperframes `{"action":"prepare","project":"demo","width":1280,"height":720,"duration":5}` | 先 doctor，成功后 init，返回 project、entry 和 html |
| 制作 | edit 或 write 修改返回的入口，按需使用 prepare_assets | 复制[图片](image-uploads.md)与[声音](generate-audio.md)，编写场景与时间轴 |
| 检查 | hyperframes `{"action":"review","project":"hf-demo-12345678","timestamps":[0,2.5,4.9667]}` | 同一份源码副本并行运行 check 和 snapshot，返回诊断、抽帧路径和内联拼图 |
| 导出 | hyperframes `{"action":"export","project":"hf-demo-12345678","width":1280,"height":720,"duration":5,"fps":30,"silent":true}` | render 后执行 media_probe，检查 ok、probe 和 next |
| 交付 | present_files `{"filepaths":["hf-demo-12345678/out/0123456789ab-30.mp4"]}` | 传入 export 返回的 path，读取[逐文件回执](present-files.md) |

## 分步调用和源码版本

- `doctor` 检查本地浏览器与编码环境。已有工程使用完整 project 目录名，无需再 init。
- [init](../../src/render/create-project.js) 接收最长 40 字符的小写英文、数字与连字符短名，首字符须是字母或数字。宽高为不超过 8192 的正偶数，时长为 0.001–3600 秒。没有传入会话规格时默认 1920×1080、10 秒。Web 会话需要明确传入尺寸和时长，并满足[本轮固定项](../../src/render/generation-spec.js)。工作台手动时长为 5–360 整秒。
- 工程目录为 `hf-<短名>-<随机后缀>`，内有 index.html、gsap.min.js、MotionSC 字体与许可。保持根节点 data-composition-id 为 main，注册暂停的 `window.__timelines.main`，用秒指定动画起点。
- `check` 要求检查成功且浏览器没有被跳过，返回最多 16 条非 info 诊断。单独 `snapshot` 接受 1–16 个时间点，返回单帧和 sheet 路径，可通过 read 查看。抽帧成功只代表生成了预览，模型仍须核对内容。
- `render` 要求当前会话同版源码已通过 check 并完成 snapshot，帧率 1–120，默认 30。输出到 `out/<摘要前12位>-<fps>.mp4`。单独 render 后需要验收。源码更改后重新 review。新会话和人工确认恢复后需要重建内存检查记录。
- [源码摘要](../../src/render/source-revision.js)按相对路径和文件内容计算。跳过隐藏项、node_modules 和顶层 out，拒绝链接与特殊文件，最多 2000 项、512 MiB。export 仅在本次会话内规格、版本、产物与验收摘要均一致时复用缓存。

## 独立验收

```json
{"path":"hf-demo-12345678/out/0123456789ab-30.mp4","width":1280,"height":720,"fps":30,"duration":5,"silent":true}
```

[media_probe](../../src/render/media-probe.js)接受非空、最大 1 GiB 的普通视频文件。ffprobe 核对 MP4 品牌、单路 H.264、像素格式、尺寸、平均帧率、总帧数与时长。总帧数必须等于时长乘帧率四舍五入的结果，容器时长允许一帧偏差。silent 为 true 时应无音轨，为 false 时应有一条 AAC 音轨。FFmpeg 完整解码，返回 actual、checks、decoded 和 sha256。技术验收不判断画面设计或声音是否悦耳。

## 环境与测试

[本地运行时](../../src/render/render-runtime.js)支持 macOS arm64，使用依赖内的 FFmpeg 与 ffprobe、Playwright 缓存的 Chromium headless shell 或 `HYPERFRAMES_BROWSER_PATH` 指定的浏览器。子进程使用临时目录，单次命令超时 300 秒。一个进程同时最多执行一个渲染、两个检查类任务。单次渲染的 worker 数可通过 `HF_RENDER_WORKERS` 指定为 1–6。

在已安装依赖的项目根目录运行 `HF_SMOKE=1 node --test test/hyperframes-tools.test.js test/generate-audio.test.js`，覆盖真实抽帧、渲染、版本变更、音轨和解码。
