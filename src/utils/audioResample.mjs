/**
 * 音訊抗混疊降採樣工具（48kHz / 44.1kHz → 16kHz）
 *
 * 為什麼需要：
 * 先前手寫的無濾波線性插值（直接每 3 點跳取 1 點）沒有低通抗混疊濾波，
 * 8kHz 以上的高頻齒音／環境雜訊會摺疊（Aliasing）進語音頻帶，容易把
 * ü/i（郁/疫）、in/ing（琴/晴）、s/sh/q/x 糊在一起。
 *
 * 策略：
 * 1. 完整錄音轉 WAV 優先走 Chromium WebAudio 原生 C++ OfflineAudioContext（內建高品質 Sinc 抗混疊）。
 * 2. 串流邊錄邊算（precog）與無 WebAudio 環境走 Hann 視窗化 Sinc 低通 FIR 抗混疊降採樣。
 */

const TARGET_RATE = 16000;
const CUTOFF_HZ = 7400; // 略低於 16kHz Nyquist (8000Hz) 留過渡帶

const _kernelCache = new Map();

function getLowPassKernel(sourceRate) {
  const key = Math.round(sourceRate);
  if (_kernelCache.has(key)) return _kernelCache.get(key);

  const ratio = sourceRate / TARGET_RATE;
  // 半長依降採樣倍率調整（48k->16k ratio=3 時 half=9, 共 19 taps，運算僅 ~0.3ms/秒音訊）
  const half = Math.max(6, Math.min(24, Math.ceil(ratio * 3)));
  const normCutoff = CUTOFF_HZ / sourceRate; // 佔採樣率比例 (0 < fc < 0.5)
  const taps = new Float32Array(half * 2 + 1);
  let sum = 0;

  for (let k = -half; k <= half; k++) {
    const x = 2 * normCutoff * k;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    // Hann window
    const win = 0.5 * (1 + Math.cos((Math.PI * k) / half));
    const val = 2 * normCutoff * sinc * win;
    taps[k + half] = val;
    sum += val;
  }
  if (sum > 0) {
    for (let i = 0; i < taps.length; i++) taps[i] /= sum;
  }

  const entry = { taps, half };
  _kernelCache.set(key, entry);
  return entry;
}

/**
 * 同步抗混疊降採樣（FIR 低通 + 線性插值），供 precog 區塊與無 OfflineAudioContext 環境使用。
 * @param {Float32Array} pcmData
 * @param {number} sourceRate
 * @param {number} targetRate
 * @returns {Float32Array}
 */
export function resampleWithAntiAliasSync(pcmData, sourceRate, targetRate = TARGET_RATE) {
  if (!pcmData || pcmData.length === 0) return new Float32Array(0);
  if (!sourceRate || Math.abs(sourceRate - targetRate) < 1) {
    return pcmData instanceof Float32Array ? pcmData : Float32Array.from(pcmData);
  }

  const srcLen = pcmData.length;
  const ratio = sourceRate / targetRate;
  const outLen = Math.max(1, Math.round(srcLen / ratio));
  const out = new Float32Array(outLen);

  // 若為升採樣（罕見，如 8kHz 藍牙耳麥 -> 16kHz），直接線性插值即可，無混疊問題
  if (ratio <= 1) {
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const i1 = Math.min(i0 + 1, srcLen - 1);
      const frac = pos - i0;
      out[i] = pcmData[i0] * (1 - frac) + pcmData[i1] * frac;
    }
    return out;
  }

  const { taps, half } = getLowPassKernel(sourceRate);
  const tapLen = taps.length;

  for (let i = 0; i < outLen; i++) {
    const center = i * ratio;
    const base = Math.floor(center);
    const frac = center - base;

    // 在 base 與 base+1 兩點做低通卷積再線性插值，兼顧抗混疊與非整數倍率（如 44.1kHz）相位精準度
    let s0 = 0;
    let s1 = 0;
    for (let t = 0; t < tapLen; t++) {
      const w = taps[t];
      const k = t - half;
      let idx0 = base + k;
      if (idx0 < 0) idx0 = 0;
      else if (idx0 >= srcLen) idx0 = srcLen - 1;
      s0 += pcmData[idx0] * w;

      if (frac > 1e-4) {
        let idx1 = idx0 + 1;
        if (idx1 >= srcLen) idx1 = srcLen - 1;
        s1 += pcmData[idx1] * w;
      }
    }
    out[i] = frac > 1e-4 ? s0 * (1 - frac) + s1 * frac : s0;
  }

  return out;
}

/**
 * 非同步高品質降採樣：優先使用 Chromium WebAudio OfflineAudioContext C++ Sinc 重採樣，
 * 失敗或不支援時自動退回 resampleWithAntiAliasSync。
 * @param {Float32Array} pcmData
 * @param {number} sourceRate
 * @param {number} targetRate
 * @returns {Promise<Float32Array>}
 */
export async function resampleTo16kHz(pcmData, sourceRate, targetRate = TARGET_RATE) {
  if (!pcmData || pcmData.length === 0) return new Float32Array(0);
  if (!sourceRate || Math.abs(sourceRate - targetRate) < 1) {
    return pcmData instanceof Float32Array ? pcmData : Float32Array.from(pcmData);
  }

  const OfflineCtx =
    typeof globalThis !== "undefined" &&
    (globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext);

  if (typeof OfflineCtx === "function") {
    try {
      const outLen = Math.max(1, Math.round((pcmData.length * targetRate) / sourceRate));
      const offlineCtx = new OfflineCtx(1, outLen, targetRate);
      const audioBuffer = offlineCtx.createBuffer(1, pcmData.length, sourceRate);
      if (typeof audioBuffer.copyToChannel === "function") {
        audioBuffer.copyToChannel(pcmData, 0);
      } else {
        audioBuffer.getChannelData(0).set(pcmData);
      }
      const source = offlineCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(offlineCtx.destination);
      source.start(0);
      const rendered = await offlineCtx.startRendering();
      return new Float32Array(rendered.getChannelData(0));
    } catch (_err) {
      // 某些驅動或極短音訊若讓 OfflineAudioContext 拋錯，安全退回同步 FIR 抗混疊
    }
  }

  return resampleWithAntiAliasSync(pcmData, sourceRate, targetRate);
}

/**
 * 將已重採樣的單聲道 Float32 PCM 封裝為 16-bit PCM WAV ArrayBuffer。
 * @param {Float32Array} pcm16kData
 * @param {number} sampleRate
 * @returns {ArrayBuffer}
 */
export function encodeWav16Bit(pcm16kData, sampleRate = TARGET_RATE) {
  const targetLength = pcm16kData.length;
  const bytesPerSample = 2;
  const numberOfChannels = 1;
  const blockAlign = numberOfChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = targetLength * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numberOfChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bytesPerSample * 8, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < targetLength; i++) {
    const sample = Math.max(-1, Math.min(1, pcm16kData[i]));
    view.setInt16(offset, Math.round(sample * 0x7fff), true);
    offset += 2;
  }

  return buffer;
}

/**
 * 將 Float32 音訊轉為 16-bit Signed PCM Int16Array。
 * @param {Float32Array} pcmFloat32
 * @returns {Int16Array}
 */
export function float32ToInt16Pcm(pcmFloat32) {
  if (!pcmFloat32 || pcmFloat32.length === 0) return new Int16Array(0);
  const out = new Int16Array(pcmFloat32.length);
  for (let i = 0; i < pcmFloat32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, pcmFloat32[i]));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return out;
}

/**
 * 安全將 Int16Array 編碼為 Base64（分塊處理，避免大緩衝區展開參數時觸發 Call Stack Overflow）。
 * @param {Int16Array} int16Array
 * @returns {string}
 */
export function int16PcmToBase64(int16Array) {
  if (!int16Array || int16Array.length === 0) return "";
  const bytes = new Uint8Array(
    int16Array.buffer,
    int16Array.byteOffset,
    int16Array.byteLength
  );
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, sub);
  }
  return btoa(binary);
}
