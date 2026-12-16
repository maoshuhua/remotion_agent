# 视频复刻泛化与 A/B 裂变评测案例

本目录收录由 [run.mjs](../../scripts/recreate-ab/run.mjs) 生成的真实本地 HyperFrames 渲染案例与量化对比报告。直接在浏览器打开 [index.html](index.html) 即可同步播放对照所有成片。

## 案例清单

- **参考原片**：[ref-product.mp4](ref-product.mp4)（16:9，3 秒，1.5 秒处切镜）
- **上传素材**：[serum-cutout.png](serum-cutout.png)（1:2.2 透明抠图竖瓶）、[sneaker-card.png](sneaker-card.png)（1.75:1 横版球鞋卡片）
- **优化前 Baseline A**：[case1-baseline-A.mp4](case1-baseline-A.mp4)（竖瓶直接拉伸进原片方框，宽高比失真 120%，单工程覆写导致同轮多变体无法同时交付）
- **优化后 16:9 A/B 泛化双版**：
  - [case1-optimized-B1.mp4](case1-optimized-B1.mp4)（版本 A · 精华原色舞台 + `MotionKit.fitContain` 无损适配）
  - [case1-optimized-B2.mp4](case1-optimized-B2.mp4)（版本 B · 前 3 秒高反差首发钩子 + 球鞋素材泛化）
  - 对齐拼图：[case1-ab-sheet.jpg](case1-ab-sheet.jpg)
- **优化后跨画幅 16:9 → 9:16 竖屏 A/B 泛化双版**：
  - [case2-vertical-V1.mp4](case2-vertical-V1.mp4)（竖屏 A · 竖版抠图自适应）
  - [case2-vertical-V2.mp4](case2-vertical-V2.mp4)（竖屏 B · 横版球鞋无损适配）
  - 对齐拼图：[case2-vertical-sheet.jpg](case2-vertical-sheet.jpg)
- **量化数据**：[report.json](report.json)
