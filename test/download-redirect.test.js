const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const test = require("node:test");

const SherpaManager = require("../src/helpers/sherpaManager");

function makeRedirectingHttpsGet(bodyBuffer, { truncateTo = null } = {}) {
  return (url, callback) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    setImmediate(() => {
      if (url.includes("/releases/download/")) {
        const res = new PassThrough();
        res.statusCode = 302;
        res.headers = { location: "https://release-assets.githubusercontent.com/final.tar.bz2" };
        callback(res);
        res.end();
        return;
      }
      const res = new PassThrough();
      res.statusCode = 200;
      res.headers = { "content-length": String(bodyBuffer.length) };
      callback(res);
      const toWrite = truncateTo != null ? bodyBuffer.subarray(0, truncateTo) : bodyBuffer;
      res.end(toWrite);
    });
    return req;
  };
}

test("downloadFile 在 302 轉址後不會觸發 Windows 刪檔競態，檔案完整保留可立即讀取", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "speakslow-dl-302-"));
  try {
    const payload = Buffer.from("BZh91AY&SY-mock-archive-content-".repeat(2048));
    const dest = path.join(tmp, "sherpa-onnx-paraformer-zh-2023-09-14-test.tar.bz2");
    const mgr = new SherpaManager(null, { httpsGet: makeRedirectingHttpsGet(payload) });

    // 連續跑多次確認完全不會出現非同步 unlink 競態
    for (let i = 0; i < 5; i++) {
      await mgr.downloadFile("https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/test.tar.bz2", dest);
      assert.equal(fs.existsSync(dest), true, `第 ${i + 1} 次下載後檔案不應被刪掉`);
      const actual = fs.readFileSync(dest);
      assert.equal(actual.length, payload.length);
      assert.ok(actual.equals(payload));
      fs.unlinkSync(dest);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("downloadFile 遇到中斷截斷（少於 content-length）會明確報錯並清理殘檔", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "speakslow-dl-trunc-"));
  try {
    const payload = Buffer.alloc(4096, 0x61);
    const dest = path.join(tmp, "truncated.tar.bz2");
    const mgr = new SherpaManager(null, {
      httpsGet: makeRedirectingHttpsGet(payload, { truncateTo: 1024 }),
    });

    await assert.rejects(
      () => mgr.downloadFile("https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/t.tar.bz2", dest),
      /不完整/
    );
    assert.equal(fs.existsSync(dest), false, "中斷殘檔應已被清除");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
