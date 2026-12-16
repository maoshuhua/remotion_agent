// Read the actual samples, not the vendor's optional (pre-speed-change) usage.
function pcm16(wav) {
  const invalid = () => { throw new Error('Seed Audio 返回的 WAV 数据损坏或编码不支持'); };
  const tag = i => wav.toString('latin1', i, i + 4);
  if (wav.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') invalid();
  const end = wav.readUInt32LE(4) + 8;
  if (end > wav.length) invalid();
  let fmt, data;
  for (let i = 12; i + 8 <= end;) {
    const size = wav.readUInt32LE(i + 4);
    if (i + 8 + size > end) invalid();
    if (tag(i) === 'fmt ') fmt = wav.subarray(i + 8, i + 8 + size);
    if (tag(i) === 'data') data = wav.subarray(i + 8, i + 8 + size);
    i += 8 + size + (size & 1);
  }
  if (!fmt || fmt.length < 16 || !data?.length) invalid();
  let codec = fmt.readUInt16LE(0);
  if (codec === 0xfffe && fmt.length >= 40) codec = fmt.readUInt32LE(24);
  const channels = fmt.readUInt16LE(2);
  const rate = fmt.readUInt32LE(4);
  const bits = fmt.readUInt16LE(14);
  const bytes = bits / 8;
  if (![1, 2].includes(channels) || rate < 8000 || rate > 48000 ||
      !(codec === 1 && [16, 24, 32].includes(bits) || codec === 3 && bits === 32) ||
      fmt.readUInt16LE(12) !== channels * bytes || data.length % (channels * bytes)) invalid();
  const samples = bits === 16 ? data : Buffer.alloc(data.length / bytes * 2);
  if (bits !== 16) {
    for (let i = 0; i < data.length / bytes; i++) {
      const sample = codec === 3 ? Math.round(data.readFloatLE(i * bytes) * 32768)
        : data.readInt16LE(i * bytes + bytes - 2);
      if (!Number.isFinite(sample)) invalid();
      samples.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), i * 2);
    }
  }
  return {samples, rate, channels};
}

export function fitAudio(wav, {type, duration}) {
  const {samples, rate, channels} = pcm16(wav);
  const stride = channels * 2;
  const frames = samples.length / stride;
  const requested = duration === undefined ? frames : Math.round(duration * rate);
  const continuous = type === 'music' || type === 'ambience';
  let target = frames;
  if (continuous) {
    target = requested;
  } else if (type === 'mixed' || type === 'sfx') {
    // A single effect can have a long decay. Only discard digital silence.
    const silentTail = type === 'sfx' && requested < frames && !samples.subarray(requested * stride).some(Boolean);
    target = silentTail ? requested : Math.max(frames, requested);
  }
  const adjustment = frames === target ? 'none' : frames > target ? 'trim' : continuous ? 'loop' : 'pad';
  if (frames < Math.round(rate / 1000)) throw new Error('Seed Audio 返回的音频不足一毫秒');
  const output = Buffer.alloc(44 + target * stride);
  output.write('RIFF');
  output.writeUInt32LE(output.length - 8, 4);
  output.write('WAVEfmt ', 8);
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(channels, 22);
  output.writeUInt32LE(rate, 24);
  output.writeUInt32LE(rate * stride, 28);
  output.writeUInt16LE(stride, 32);
  output.writeUInt16LE(16, 34);
  output.write('data', 36);
  output.writeUInt32LE(target * stride, 40);
  const pcm = output.subarray(44);
  samples.copy(pcm);
  // Buffer.alloc already provides trailing silence for mixed audio and effects.
  const overlap = Math.floor(Math.min(rate * 0.12, frames / 4));
  for (let start = frames; adjustment === 'loop' && start < target; start += frames - overlap) {
    for (let i = 0; i < overlap * channels; i++) {
      const offset = (start - overlap) * stride + i * 2;
      const t = Math.floor(i / channels) / (overlap - 1);
      pcm.writeInt16LE(Math.round(pcm.readInt16LE(offset) * (1 - t) + samples.readInt16LE(i * 2) * t), offset);
    }
    samples.copy(pcm, start * stride, overlap * stride);
  }
  if (continuous && frames !== target) {
    const fade = Math.floor(Math.min(rate * 0.3, target / 5));
    for (let i = 0; i < fade * channels; i++) {
      const offset = pcm.length - 2 - i * 2;
      pcm.writeInt16LE(Math.round(pcm.readInt16LE(offset) * Math.floor(i / channels) / Math.max(1, fade - 1)), offset);
    }
  }
  return {
    output, sample_rate: rate, channels, duration_ms: Math.round(target * 1000 / rate),
    requested_duration_ms: duration === undefined ? null : Math.round(duration * 1000),
    source_duration_ms: Math.round(frames * 1000 / rate),
    adjustment,
  };
}
