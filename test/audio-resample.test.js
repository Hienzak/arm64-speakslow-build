const assert = require("node:assert/strict");
const test = require("node:test");

const resampleModPromise = import("../src/utils/audioResample.mjs");

function rmsOf(buf, skipEdge = 64) {
  let sum = 0;
  let count = 0;
  for (let i = skipEdge; i < buf.length - skipEdge; i++) {
    sum += buf[i] * buf[i];
    count++;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

test("抗混疊 48kHz -> 16kHz：保留 2kHz 人聲頻段、大幅壓制 14kHz 混疊假訊號", async () => {
  const { resampleWithAntiAliasSync } = await resampleModPromise;
  const srcRate = 48000;
  const N = 48000; // 1 秒
  const voice2k = new Float32Array(N);
  const ultra14k = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    voice2k[n] = 0.8 * Math.sin((2 * Math.PI * 2000 * n) / srcRate);
    // 無濾波跳點降採樣時，14kHz 會在 16kHz 下摺疊成 2kHz 假訊號（振幅 100% 混入人聲！）
    ultra14k[n] = 0.8 * Math.sin((2 * Math.PI * 14000 * n) / srcRate);
  }

  const outVoice = resampleWithAntiAliasSync(voice2k, srcRate, 16000);
  const outUltra = resampleWithAntiAliasSync(ultra14k, srcRate, 16000);

  assert.equal(outVoice.length, 16000);
  const inRms = 0.8 / Math.SQRT2;
  const voiceRatio = rmsOf(outVoice) / inRms;
  const ultraRatio = rmsOf(outUltra) / inRms;

  assert.ok(voiceRatio > 0.9, `2kHz 語音頻段應完整保留 (>90%)，實際 ${voiceRatio.toFixed(3)}`);
  assert.ok(ultraRatio < 0.05, `14kHz 超奈奎斯特頻率應被低通壓制 (<5%)，實際 ${ultraRatio.toFixed(3)}`);
});

test("非整數倍率 44.1kHz -> 16kHz 與 WAV 檔頭封裝正確", async () => {
  const { resampleTo16kHz, encodeWav16Bit } = await resampleModPromise;
  const src = new Float32Array(4410); // 0.1 秒
  for (let i = 0; i < src.length; i++) {
    src[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 44100);
  }
  const out = await resampleTo16kHz(src, 44100, 16000);
  assert.equal(out.length, 1600);

  const wav = encodeWav16Bit(out, 16000);
  assert.equal(wav.byteLength, 44 + 1600 * 2);
  const view = new DataView(wav);
  assert.equal(view.getUint32(24, true), 16000, "WAV sampleRate 應為 16000");
  assert.equal(view.getUint16(22, true), 1, "WAV 聲道數應為 1");
  assert.equal(view.getUint16(34, true), 16, "WAV 位元深度應為 16-bit");
});
