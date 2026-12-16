# 南京一镜到底 · 工作台改造前后和 Codex 对照

[打开同帧播放器](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/results/index.html)　[三栏同步视频](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/results/three.mp4)　[原始简报](evidence/request.json)

三版均为 40 秒、1280 × 720、原生 24 fps。每版使用连续虚拟相机、程序化三维模型和后期聚字，属于南京意象重建，地标的造型与位置有取舍。栏位从左到右固定，视频保持原速并统一静音。播放器可只看前后两版、切换为新版和 Codex、点击关键时间或暂停逐帧移动。

![三版同一时刻](frames.jpg)

## 这一轮验证了什么

工作台前后两次均使用 gpt-6.3-astra、medium 和相同的中文简报，画幅和时长选项均为自动。新版从独立空工作区通过项目 createPiAgent 启动，未向模型提供旧片、旧代码或 Codex 工程。新片选择了相同的规格。新版任务用时约 12 分 50 秒，见[工具事件](evidence/events.jsonl)。第三版由 Codex 根据同一简报直接编写 Blender 和后期脚本，单独制作。之前那支 30 秒四镜头影片不参与这次同步比较。

| 观察点 | 项目改造前 | 项目改造后 | 本次 Codex 直制 |
|---|---|---|---|
| 纸面入城 | 图题和印章辨识度高 | 横向卷轴和墨线清楚，留白略长 | 加入古地图题签、地名和纹理，纸面到地表的切换仍能看出边界 |
| 筑城与古建 | 多座建筑很快铺满画面 | 相机斜向推进，能跟着垛口看到城楼升起 | 从江面看城门，靠明暗和远山分层，局部屋顶接近画框 |
| 现代城市 | 同时强调古塔、桥、楼群，约 30 秒高楼被截 | 先拉升展示天际线，再转到桥。约 26 秒塔尖完整，古塔和高楼在部分角度重叠 | 高楼和古塔左右分开，岸线和楼间距较大，近处街区细节仍简化 |
| 大桥与夜景 | 暖色窗灯密集，桥作为前景 | 大桥、车灯和船只更容易追踪。大面积水纹有纹理平移感 | 约 30 秒低机位强调桥洞和倒影。水岸过于规整，船体偏简化 |
| 片尾 | 金色点阵 | 暗背景托起较粗的发光字 | 从亮窗采样粒子汇成宋体，另加英文地名 |

**本次判断**　改造最明显的收益是主动挑选观察角度，改善了筑城、天际线、过桥三段的阅读顺序。材质、阴影、远山轮廓和反射仍会拉开差距。前版的图题和城市生长密度值得保留。一次生成不能说明每个题材都会提升。两次工作台任务的音频配置、并发渲染负载和模型工具调用次数也不同，不能据此比较绝对耗时或隔离单个改动的贡献。

## 真实制作记录

1. 第一次构建只制作城墙段。第 263、299、335 帧同时预览 Sweep 与 High。模型选择斜视 Sweep，理由是能看清砖面和檐口。第 265–336 帧以 384 像素宽连续渲染 72 帧。[候选拼图](evidence/views.png) · [城墙试拍](evidence/wall.mp4) · [初评](evidence/pilot.json)
2. 扩展成整段后再次构建，检查全片，修改后第三次构建。沿用 Sweep，在第 697–768 帧试拍转向大桥和入夜，共 72 帧。[桥段试拍](evidence/bridge.mp4) · [三维评审](evidence/city.json)
3. 选定机位以 EEVEE 完整渲染 960 帧。HyperFrames 首次检查提示覆盖层初始状态问题，修正入口后再次 review，返回 15 个时间点，再做 [合成评审](evidence/composite.json) 和导出。两次三维评审和一次合成评审都给出 pass。本片没有触发模型主动退回，revise 分支由集成测试验证。评审内容由模型看拼图填写，程序验证版本、字段与顺序，不会自动认定画面好看。
4. 使用项目默认 Pi 工具启动后，隔离目录没有加载主目录的音频密钥，环境声任务失败。前版因音频超时无声。保留[工作台原始无声输出](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/results/after.mp4)。另用 Codex 的原创配乐混入[新版配乐版](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/results/scored.mp4)，视频流直接复制。该配乐不计入工作台自主产出。另见[改造前](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/results/before.mp4)、[Codex 原片](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/results/codex.mp4)和[媒体检查](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/results/checks.json)。

## 工程与复现

- 工作台的 [三维脚本](evidence/city.py) 和 [合成入口](evidence/agent.html) 是生成时的源码快照。完整工程依赖同目录的素材和字体，见[本机工程](file:///Users/maoshuhua/Documents/Codex/2026-12-16/nanjing-p012/workspace/hf-jinling-b02349f7/)。评审 JSON 中的工程路径相对该次运行的 workspace。
- Codex 使用 [map.py](map.py)、[flight.py](flight.py)、[finish.py](finish.py)。在独立目录安装 Pillow、NumPy 和 imageio-ffmpeg，使用本机 macOS 字体和 Blender 5.3.1。先运行 map.py，再运行 Blender 后台脚本。省略 --movie 可快速预览。finish.py 根据夜景亮点生成片尾并合成原创音乐。
- 输出文件位于本机独立归档目录，未加入运行时依赖。比较时在存放 codex.mp4 的目录运行 compare.py，传入改造前、后两支成片的路径。把 view.html 复制为播放器 index.html，保持视频文件名与本文一致。

```sh
mkdir -p frames
python3 map.py
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 -P flight.py -- --movie
python3 finish.py
python3 compare.py before.mp4 after.mp4
```
