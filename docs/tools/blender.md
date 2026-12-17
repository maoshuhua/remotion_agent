# Blender 三维镜头

Web 和 CLI 共用 [blender 工具](../../src/render/blender-tools.js)。[系统提示词](../../prompts/system.md) 让模型按镜头自主判断。文字、图表、UI 和简单视差走原有流程。需要真实体积、遮挡、光照或相机视角变化时可以写 Python 脚本建模。最终仍由 [HyperFrames](hyperframes.md) 合成。

## 本地运行

使用与 HyperFrames 相同的 macOS arm64 和 FFmpeg 环境，实测 Blender 5.3.1。依次查找 macOS 应用及 PATH 中的 blender。可以在启动服务前用进程环境变量 BLENDER_PATH 指定可执行文件的绝对路径，该配置优先且不回退。无需单独安装 Python 或 bpy。未安装 Blender 不影响普通工程。

macOS 下每次启动 Blender 执行 Cycles 时自动探测并启用 Metal GPU。建模、预览、试拍和正式渲染回执的 `cyclesDevice` 显示 METAL 或 CPU，`gpuNames` 列出已选择的 GPU。未检测到 Metal 或设备初始化失败时使用 CPU，并通过 `deviceFallback` 返回原因。运行中发生 GPU 渲染错误时保留报错。若要强制使用 CPU，在启动服务前设置 `BLENDER_CYCLES_DEVICE=CPU`。已启动的渲染进程不会中途切换设备。

同一服务进程按工作区、工程和镜头名排队。同一镜头的步骤依次执行，不同镜头可以并行。至少 10 个可用逻辑处理器和 24 GiB 内存时，最多同时执行 2 项正式渲染和 2 项其他操作（构建、试拍等）。8–9 核且至少 24 GiB 时两组各 1 项，其余设备共用 1 个位置。并行调用时将不同 shot 的 Blender 操作放在同一批，混入写文件等串行工具会让 Pi 按顺序执行整批。

每次调用在排队前生成独立的 `renderJobId`。工作台用它和工具调用 ID 对应排队状态、帧进度及产物，展开记录可查看完整 ID。每个镜头还通过 `buildJobId` 关联构建记录，通过 `revision` 核对 .blend 内容。重新构建、预览和试拍均写入新位置。之前的回执仍指向之前的产物。

默认正式渲染连续 1800 秒未写出新帧时超时，总上限 24 小时。重复帧号和普通日志不延时。其他 Blender 调用仍限制为 1800 秒。设置进程环境变量 BLENDER_TIMEOUT_SECONDS 后按指定的 1–86400 秒执行绝对超时，不因进度延长。停止请求会中断正在运行的子进程组，移除临时帧。完成后工作台保留预览图。渲染中的帧数通过工具进度事件推送。

**仅在可信本地使用。** 宿主限制文件路径、关闭自动运行嵌入脚本、使用出厂配置并过滤子进程环境。显式执行的 Python 脚本拥有当前系统账号的文件与网络权限，临时目录没有沙箱隔离能力。不要执行外部提供的未知脚本。

## 按镜头选择引擎

正式渲染优先 **EEVEE 16 采样**。普通产品广告、金属高光、棚拍光影和建筑外景通常只需默认参数。预览自动使用最多 8 采样，不改变正式渲染的设置。构图、曝光或材质问题先在 EEVEE 下修正。

仅对确有需要的镜头在 build 传 `engine: "CYCLES"`，同时填写 `cyclesReason`。已有调用若显式指定 CYCLES，也需要补上该字段。工具会校验原因并在构建回执中保留它，场景判断由 Agent 完成。

| cyclesReason | 适用条件 |
|---|---|
| `indirect_light` | 画面依赖多次间接光反弹，例如间接照明主导的室内镜头 |
| `multiple_reflections` | 画面必须表现多层镜面互映 |
| `complex_refraction` | 重点是玻璃、液体等多层介质产生的复杂折射 |
| `user_request` | 用户明确要求使用 Cycles |

## 工具调用

使用同一 Pi 会话，先调用 hyperframes prepare。示例为 5 秒、24 fps 的工程，其中 2 秒由 Blender 提供。将 project 替换为实际回执。

1. 调用 blender `{"action":"doctor"}`。执行一次 64×64 EEVEE 试渲，返回版本。
2. 用 write 创建 `hf-demo-12345678/shots/lift.py`。宿主提供空场景 scene、World 和渲染规格。脚本设置有效相机、灯光、网格、材质和关键帧，不需要执行保存或渲染。使用可保存进 .blend 的动画。预览和正式渲染从保存的工程重开，不会重新执行脚本。脚本所在的临时目录没有项目其他文件。
3. 主动作创建两台相机，示例中主相机为 Sweep，另一个为 High。按顺序调用以下 action，每步检查回执。

```json
{"action":"build","project":"hf-demo-12345678","shot":"lift","script":"hf-demo-12345678/shots/lift.py","fps":24,"frames":48}
```

```json
{"action":"preview","project":"hf-demo-12345678","shot":"lift","framesToCheck":[1,16,32,48]}
```

```json
{"action":"preview_range","project":"hf-demo-12345678","shot":"lift","camera":"Sweep","choice":"选择斜视，能看见按钮和盖板的间隙。俯视时按钮被遮住。","startFrame":1,"endFrame":48,"longEdge":768}
```

```json
{"action":"assess","project":"hf-demo-12345678","shot":"lift","assessment":{"decision":"pass","detailFrame":24,"risk":"盖板边缘接近高光，仍保留内外两条边界","composition":"24 帧盖板仍在画内","depth":"前按钮和后板分开","materials":"侧边金属粗糙度可见","lighting":"铰链有接触阴影","motion":"按钮下沉后盖板弹起","camera":"斜视推进未越轴","narrative":"打开动作无需文字","sound":"无声试拍，合成时补卡扣音"}}
```

```json
{"action":"render","project":"hf-demo-12345678","shot":"lift"}
```

- build 从入口 main 的 data-width 和 data-height 读取尺寸。fps 默认 30，局部帧号为 1 到 frames。引擎可选 EEVEE、CYCLES，采样数为 1–256，默认 16。每次成功构建在工作区 blender/工程名/镜头名/独立版本目录中保存 .blend，返回 blend、revision、对象名和相机。模型和预览图均放在 HyperFrames 源码树外。
- preview 按帧号逐行对比两台相机，左为主相机，右为 alternate（默认另一台），每台 3–8 帧。输出 candidates、单帧和拼图。固定构图或延用已经选定的主视角时用 fixedView 写明原因。使用时间轴相机标记时按原切换顺序。单机位可取 1–8 帧。
- preview_range 只用已预览的 camera，choice 填取舍。startFrame 和 endFrame 是从 1 开始的闭区间，取 2–4 秒，最多 360 帧，不足两秒用全段。longEdge 默认 768，可改传 width，两者不能同时指定，限制为 2–1280 偶数，保持比例且不放大。fps 沿用 build。step 默认 1，粗看时允许 2–4，须同时整除 fps 和区间帧数。按步长降低采样帧率并保持原速。正式渲染仍为全帧率。
- 返回经过解码验收的无声 trial.mp4、耗时 elapsedMs、最多 12 格带源时间码的拼图和 samples 对照表。模型读取拼图，工作台可播放短片。试拍独立落盘，不替换正式素材。按每帧耗时估算成本时要考虑正式采样和分辨率的差异。
- assess 将候选、试拍、版本和八项观察写入构建目录。先试拍，再看回执评审。decision=revise 时填写 fixes，修正后重新 build、preview、preview_range、assess。新试拍会附上旧拼图供对照。脚本、工程尺寸或模型变更需重新构建。重新预览使旧评审失效。新会话需重建内存记录。
- render 要求同版试拍评审 pass，沿用试拍选定的相机，复核脚本和模型摘要。输出临时 PNG 序列，经 FFmpeg 编为不透明、无声的 H.264 MP4。按镜头规格检查帧数、时长、尺寸、音轨和完整解码。成功后原子发布到工程内的 `assets/3d/<shot>-<renderJobId>.mp4`。整片固定时长只在最终导出时验收。
- 入口中将返回的 src 用于以下片段，按需要调整切入时间和轨道。可读文案和声音留在总时间轴。全部镜头整合完成后再 review、assess、export、present_files。用户需要三维源码时另行附上 build 返回的 blend 和 .py。若选用备选机位，打开原始 blend 时按 render 回执切换到相应相机。

```html
<video id="lift" class="clip" muted src="assets/3d/lift-a3f8c15c-5124-46cb-a57e-03bae959ca10.mp4"
       data-start="1" data-duration="2" data-track-index="1"></video>
```

## 验证

`BLENDER_SMOKE=1 node --test test/blender-tools.test.js` 使用临时工程运行真实建模、保存、预览、渲染和独立验收，也覆盖过期版本、缺失程序、失败保护和进度。完整流程可运行 `BLENDER_SMOKE=1 HF_SMOKE=1 pnpm test`。两者都不请求线上模型。


## 通用材质、布光与评审依据

build 给脚本注入 [studio](../../src/render/blender/studio.py)，没有默认场景和主题资产。只在调用时创建节点或灯光。原有 bpy 脚本可以继续自行定义材质。输出 blend 包含全部节点和动画，不依赖 Python 回调。以下参数以线性 RGB 和场景单位表示。

```python
key, bg = studio.lighting(direction=(4, -3, 5), energy=3, fill=.45, reflections=True)
panel = studio.softbox((3, 4, 5), (0, 0, 1), 4, 300)
alloy = studio.surface("brushed", (.35, .18, .08), .3, .9,
                       scale=12, grain=(1, 1, 8), relief=.003, variation=.18, coat=.1)
mist_color = studio.haze(alloy, 12, 45, (.46, .53, .65))
```

- surface 在 scale 大于零时以物体坐标驱动颜色、粗糙度及可选凹凸。grain 是轴向频率倍率，relief 为凹凸距离，flow 控制四维噪声随时间变化。物体有非均匀缩放时注意调整纹理尺度。
- lighting 设置 AgX、方向主光和环境补光，reflections=True 打开 EEVEE 光线追踪。softbox 创建朝向目标的面光。haze 用距离平滑混合雾色，属于空气透视近似，返回可动画化的颜色插口。昼夜变化时同步调整雾和环境。
- preview_range 可传 detailFrame（从 1 起，可在试拍区间外，默认取中点）。额外按正式分辨率和正式采样渲染一张 PNG。内联图可能缩小，细节用 detail.path 读原图。exposure 以 160×90 灰度图统计亮度分位数与接近黑白的像素比例（低于 8、高于 247）。tiles 为从左上开始逐行排列的 4×3 分区。指标供定位，全局分位数相同也可能是纯色背景中的小主体。
- blender assess 填写 assessment.detailFrame 和 risk。帧号须与本次回执一致。说明最弱区域、对观看的影响和保留或修正的理由。修正时沿用同帧检查。机器验证引用帧和字段，视觉判断仍由模型承担。HyperFrames 的评审无需这两项。

Blender 退回重建后，若旧细节帧仍在镜头内，下一次 preview_range 默认复用该帧号，并附上上次评审看到的细节图。显式指定其他帧时会提示时间差。比较时仍需核对机位和动作是否一致。

preview.frames 中每张小图的 exposure 用于跨机位、跨时段排查近黑和近白区域。试拍的 lighting 记录细节帧的引擎、色彩变换、曝光、EEVEE 光追状态和前八个未单独隐藏的灯对象设置。灯对象统计不含发光表面和环境光，且不判断集合可见性或光线遮挡，需和画面一起检查。

在同一会话中再次渲染已通过评审的同版镜头，若机位与已验收输出的 SHA-256 一致，复制到本次任务独立的路径，返回 `cached: true` 和原任务 ID `cachedFrom`。每次合成都应使用选定回执中的 `src`。修改建模脚本或 .blend 后仍需重新构建、试拍和评审。
