const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");

// 只驗規格本身（URL、必要性分層），不實際下載。
// 下載行為靠 downloadFile/extractTarBz2，那兩支已被串流模型流程長期驗證。
const SherpaManager = require("../src/helpers/sherpaManager.js");

function makeManager() {
  const logger = { info() {}, warn() {}, error() {} };
  return new SherpaManager(logger);
}

test("核心模型規格：URL 指向 sherpa-onnx 官方 release", async () => {
  const specs = makeManager().getCoreModelSpecs();
  assert.ok(specs.length >= 4, "至少要有 ASR / VAD / 標點 / 快速模式");
  for (const s of specs) {
    assert.match(s.url, /^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\//, s.id);
    assert.ok(s.plainFile || (s.folder && s.keyFile), `${s.id} 要嘛是單檔、要嘛有資料夾+關鍵檔`);
  }
});

test("必要模型只有辨識與 VAD——首次啟動不該為了標點多等 266MB", async () => {
  const specs = makeManager().getCoreModelSpecs();
  const required = specs.filter((s) => s.required).map((s) => s.id).sort();
  assert.deepEqual(required, ["asr", "vad"]);
});

test("標點、快速與 SenseVoice 列為非必要（缺了仍能聽寫）", async () => {
  const specs = makeManager().getCoreModelSpecs();
  const optional = specs.filter((s) => !s.required).map((s) => s.id).sort();
  assert.deepEqual(optional, ["asr-small", "punct", "sensevoice"]);
});

test("規格 id 不重複，避免下載流程互相覆蓋", async () => {
  const ids = makeManager().getCoreModelSpecs().map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("checkSenseVoiceModelFiles：能正確偵測模型是否存在", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sv-check-"));
  try {
    const logger = { info() {}, warn() {}, error() {} };
    const mgr = new SherpaManager(logger, { projectRoot: tmp });
    const before = await mgr.checkSenseVoiceModelFiles();
    assert.equal(before.success, true);
    assert.equal(before.models_downloaded, false);

    const svDir = path.join(tmp, "poc-sherpa", "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09");
    fs.mkdirSync(svDir, { recursive: true });
    fs.writeFileSync(path.join(svDir, "model.int8.onnx"), "x");
    fs.writeFileSync(path.join(svDir, "tokens.txt"), "x");

    const after = await mgr.checkSenseVoiceModelFiles();
    assert.equal(after.success, true);
    assert.equal(after.models_downloaded, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
