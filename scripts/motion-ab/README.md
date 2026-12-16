# 动效 A/B 实验 · 2026-12-16

项目根目录下的 workspace/motion-ab/index.html 可以直接在 Chrome 打开。默认对照模型原始输出，切换「交付版」查看修复。AB.mp4 是完整交付版并排合集。以原始画面评价提示词，交付版包含人为干预，不能用来估计提示词的独立效果。

## 设计

A.md 是修改前的提示词，B.md 是本轮修改后的快照。每组的 brief.txt 字节相同。使用项目网关 deepseek-flash，每组一次请求，温度 0.2，关闭思考，输出上限 16384 tokens。对话中八个创意缩写成固定简报，时长依次为 30、45、20、40、15、30、20、24 秒。为固定后端，1、2、4、7 用 Three.js r160，其余用 Canvas 2D。音频用 Python 合成，解说使用 macOS Tingting。只测模型生成视觉代码，跳过 Pi 工具和复查。没有测试 Astra、原帖作者的工作流或即梦。

每个子目录有模型响应 response.txt、去除代码围栏的 raw.js、交付版 scene.js、请求统计 meta.json 和两组拼图。画面一致时共用 video.mp4，其他原始版另存 raw.mp4。第八组原始文件中模型虚构的球员轨迹与数据来源标识不符，请勿当作真实比赛数据使用。交付版使用 [Metrica Sports Sample Game 1](https://github.com/metrica-sports/sample-data/tree/master/data/Sample_Game_1) 的匿名坐标与事件，第 2143–2309 帧从短角球到头球入网，非实拍。画面箭头和解说属于战术解读。

## 在本项目根目录重渲染

本次环境是 macOS arm64、Chrome、Node 24 和 Python 3（NumPy、Pillow）。解压源码包到独立项目副本的根目录，沿用项目依赖。源码包保留音轨和抽样数据，未包含凭证和成片。渲染脚本会覆盖相应导出文件。

```sh
cp node_modules/@ffprobe-installer/darwin-arm64/ffprobe workspace/motion-ab/probe
chmod +x workspace/motion-ab/probe
ids="1A 1B 2A 2B 3A 3B 4A 4B 5A 5B 6A 6B 7A 7B 8A 8B"
# 在 bash 中执行
node scripts/motion-ab/render.mjs $ids
MOVIE=1 node scripts/motion-ab/render.mjs $ids
RAW=1 node scripts/motion-ab/render.mjs $ids
RAW=1 MOVIE=1 node scripts/motion-ab/render.mjs $ids
python3 scripts/motion-ab/verify.py raw
python3 scripts/motion-ab/verify.py video
python3 scripts/motion-ab/reel.py
python3 scripts/motion-ab/verify.py reel
python3 scripts/motion-ab/report.py
node scripts/motion-ab/check-page.mjs
```

generate.mjs 需项目模型配置并调用网关，会产生请求费用。它接收 1A 1B 等编号，仅在独立副本中进行新实验时使用。finish.py 是本次输出专用的手工修复记录，依赖此次 response.txt 的具体代码，不能套用到新响应。audio.py 可选，用于重建音频和 match.js。原始及修复版均在浏览器里运行生成的代码，渲染器禁止页面联网。检查用的 16 帧拼图只能反映部分时间点。运动差和近黑帧指标见 verify.py，不能替代视觉判断。
