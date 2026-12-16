# `generate_audio` 与 `await_audio` 音频生成和收取

[本地工具](../../src/tools/generate-audio.js) 每次根据文字生成一条 WAV。要独立调整旁白、配乐和音效时，按轨调用并在工程里混音。简单场景可以直接生成一条混合音轨。改稿、检查和重新渲染优先复用已有音频。无声视频不调用。

## 参数

| 字段 | 规则 |
|---|---|
| `type` | 必填，使用下表中的一种类型 |
| `prompt` | 必填，非空。含类型、语言与时长指令共不超过 10,000 字符，超限在提交前拒绝 |
| `duration` | 可选，目标秒数，0.001 至 360，支持小数。省略时保留自然长度 |
| `language` | 可选，用于 `speech` 和 `mixed` 的人声语言，例如 `zh`、`en`、`pt-BR`。多语对白可按角色在提示中写明 |
| `subtitles` | 可选，默认关闭。`speech` 和 `mixed` 可设为 `true` 请求 SRT 和 JSONL |

模型通过提示词接收时长与时间轴。逐角色写全台词，采用 `[开始秒数s:结束秒数s]` 标注事件，允许重叠。节拍、超短音效和声画同步需要试听检查。当前仅接收文字，不接受参考素材、音轨分离和视频翻译配音参数。

| 类型 | 用途 | 短于目标时 | 长于目标时 |
|---|---|---|---|
| `music` | 纯器乐 | 交叉淡化循环 | 裁剪并淡出 |
| `speech` | 旁白、多人对白干声 | 保留原长 | 保留全部台词 |
| `sfx` | 单次音效 | 末尾补静音 | 仅当目标之后全为数字静音时裁掉，保留有声尾部 |
| `ambience` | 连续环境音 | 交叉淡化循环 | 裁剪并淡出 |
| `mixed` | 合成一条完整音轨 | 末尾补静音 | 保留完整声音 |

## 后台执行

[工具注册表](../../src/tools/tool-registry.js)使用[任务管理器](../../src/tools/audio-jobs.js)包装生成工具，增加可选的 `background`。省略或设为 false 时等待成品。视频配乐可使用以下步骤。

1. 调用 `generate_audio`，传入 `{"type":"music","duration":12,"prompt":"明亮轻快，无人声","background":true}`，先取得 job_id 和 status。
2. 继续制作独立画面。[会话入口](../../src/agent/agent-session.js)在模型上下文提醒尚未收取的音频状态。宿主进程最多并发两个音频请求。
3. 整合音频、发起[人工选择](generate-form-for-info-collection.md)或结束任务前，调用 `await_audio`，传入 `{"job_id":"上一步返回的标识"}` 等待最终回执。无需轮询。失败回执包含 success 和 error。
4. 单次 Pi 会话内，相同参数的后台任务复用已有作业。停止或释放会话会清理内存作业。后续会话使用已保存的本地路径，不复用旧 job_id。

## 调用示例

以下每行是一次独立调用的入参。

```jsonl
{"type":"music","duration":12,"prompt":"轻快电子乐，120 BPM，前两秒铺垫，最后一拍干净收束。"}
{"type":"speech","language":"zh","subtitles":true,"prompt":"甲轻声问：「出发吗？」乙笑着答：「好啊！」"}
{"type":"sfx","duration":0.8,"prompt":"清脆的玻璃提示音，起音短促，余音自然消散。"}
{"type":"ambience","duration":20,"prompt":"清晨树林，近处落叶轻响，远处偶尔传来鸟鸣。"}
{"type":"mixed","duration":6,"language":"zh","subtitles":true,"prompt":"[0.0s:6.0s] 温柔的钢琴，旁白时降低音量。\n[0.0s:1.0s] 清晨鸟鸣。\n[1.0s:4.0s] 女声：「新的一天，早安。」"}
```

## 回执与交付

同步生成或收取成功后，工具文本与 `details` 返回相同的 JSON 数据。示例路径已简化。

```json
{
  "success": true,
  "data": {
    "type": "speech",
    "local_path": "assets/audio/speech-example.wav",
    "model": "dola-seed-audio-1-5-261128",
    "mime_type": "audio/wav",
    "size": 384044,
    "sample_rate": 48000,
    "channels": 2,
    "requested_duration_ms": null,
    "source_duration_ms": 2000,
    "duration_ms": 2000,
    "adjustment": "none",
    "subtitles": {
      "srt": "assets/audio/speech-example.srt",
      "jsonl": "assets/audio/speech-example.jsonl"
    }
  }
}
```

- [WAV 处理](../../src/audio/audio-wav.js) 按采样帧测量，输出 PCM16。`requested_duration_ms` 省略目标时为 `null`，`source_duration_ms` 为下载文件时长，`duration_ms` 为本地成品时长。`adjustment` 可为 `none`、`trim`、`loop` 或 `pad`。
- 实际时长偏离目标或请求的字幕不完整时，检查 `data.warnings`。字幕只返回已保存的路径。下载失败或格式无效的字幕会被跳过，保留可用音频。SRT 为句级字幕，使用 JSONL 前检查实际字段和时间粒度。
- 独立交付时向 [`present_files`](present-files.md) 传入用户需要的文件路径。WAV 可播放和下载，字幕仅下载。制作视频时复制到工程 assets 目录，依据实际长度与时间戳混音、排版，再验收最终音轨。

## 配置与验证

[Seed Audio 客户端](../../src/audio/seed-audio.js) 从进程环境或项目根目录 `.env` 整组读取配置，见 [配置样例](../../.env.example)。使用独立的 `AUDIO_API_KEY` 或 `BYTEPLUS_MODELARK_API_KEY`。可选 `AUDIO_BASE_URL` 默认 `https://ark.ap-southeast.bytepluses.com`，`AUDIO_MODEL` 默认 `dola-seed-audio-1-5-261128`。配置变更后重启服务。遇到 401 时按错误提示核对密钥与出口 IP 白名单。

宿主向 ModelArk 的 `/api/v3/contents/generations` 请求 48 kHz WAV，生成工具超时时间为 600 秒。音频与字幕仅经 HTTPS 下载，禁止重定向，下载时不发送模型凭证。聊天记录不保存供应商签名地址。超时或取消只停止本地等待，远端可能仍会计费，禁止自动重提。

运行 `node --test test/generate-audio.test.js` 离线验证。外部服务与模型决策使用测试替身，Pi 会话、文件交付和音频处理使用真实实现。在具备 [渲染环境](hyperframes.md) 的 macOS Apple Silicon 上执行 `HF_SMOKE=1 node --test test/*.test.js`，可额外验证音频进入视频并解码比对有声与静音区间。

旧会话保留原始调用和文件。续聊时，仅在发给模型的历史上下文中将旧配乐调用映射成 `generate_audio` 的 `music` 类型，沿用原提示和时长，丢弃旧的提示词语言标记。续聊不会重新执行历史调用。
