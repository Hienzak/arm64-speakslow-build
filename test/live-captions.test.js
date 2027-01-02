const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const LiveCaptionsManager = require("../src/helpers/liveCaptionsManager");

const srtModule = import("../src/utils/srtFormatter.mjs");
const audioModule = import("../src/utils/audioResample.mjs");

function loadEsmDefaultObject(relPath) {
  const full = path.join(__dirname, relPath);
  const raw = fs.readFileSync(full, "utf8");
  const cjsCode = raw.replace(/\bexport\s+default\s+/, "module.exports = ");
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(cjsCode, sandbox, { filename: full });
  return sandbox.module.exports;
}

function flattenKeys(obj, prefix = "") {
  const keys = [];
  for (const [k, v] of Object.entries(obj || {})) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

test("SRT and TXT transcript formatters export valid timestamps and speaker labels", async () => {
  const { formatSrtTimestamp, buildSrtContent, buildTxtTranscript } = await srtModule;

  assert.equal(formatSrtTimestamp(0), "00:00:00,000");
  assert.equal(formatSrtTimestamp(65.432), "00:01:05,432");
  assert.equal(formatSrtTimestamp(3661.05), "01:01:01,050");

  const sampleSegments = [
    { start: 1.2, end: 4.5, source: "Google Chrome", text: "歡迎來到今天的線上課程。" },
    { start: 5.0, end: 7.8, source: "我", text: "請問這段 FastAPI 範例可以匯出嗎？" },
  ];

  const srt = buildSrtContent(sampleSegments, { includeSource: true });
  assert.match(srt, /1\n00:00:01,200 --> 00:00:04,500\n\[Google Chrome\] 歡迎來到今天的線上課程。/);
  assert.match(srt, /2\n00:00:05,000 --> 00:00:07,800\n\[我\] 請問這段 FastAPI 範例可以匯出嗎？/);

  const txt = buildTxtTranscript(sampleSegments, { includeTimestamps: true, includeSource: true });
  assert.equal(
    txt,
    "[00:01] [Google Chrome] 歡迎來到今天的線上課程。\n[00:05] [我] 請問這段 FastAPI 範例可以匯出嗎？\n"
  );
});

test("int16PcmToBase64 safely encodes large buffers (>65536 samples) without stack overflow", async () => {
  const { float32ToInt16Pcm, int16PcmToBase64 } = await audioModule;

  const bigFloat = new Float32Array(100000);
  bigFloat[0] = 0.5;
  bigFloat[99999] = -0.5;

  const pcm = float32ToInt16Pcm(bigFloat);
  assert.equal(pcm.length, 100000);
  assert.equal(pcm[0], 16384);
  assert.equal(pcm[99999], -16384);

  const b64 = int16PcmToBase64(pcm);
  const decoded = Buffer.from(b64, "base64");
  assert.equal(decoded.length, 200000);
});

test("all three locale files maintain 100% identical translation keys including liveCaptions", () => {
  const zhTW = loadEsmDefaultObject("../src/i18n/zh-TW.js");
  const zhCN = loadEsmDefaultObject("../src/i18n/zh-CN.js");
  const en = loadEsmDefaultObject("../src/i18n/en.js");

  const twKeys = flattenKeys(zhTW);
  const cnKeys = flattenKeys(zhCN);
  const enKeys = flattenKeys(en);

  assert.deepEqual(cnKeys, twKeys);
  assert.deepEqual(enKeys, twKeys);
  assert.ok(twKeys.includes("liveCaptions.sourceApp"));
  assert.ok(twKeys.includes("liveCaptions.showHistory"));
  assert.ok(twKeys.includes("liveCaptions.sensitivitySensitive"));
  assert.ok(twKeys.includes("liveCaptions.filterFillersLabel"));
  assert.ok(twKeys.includes("liveCaptions.copySelection"));
  assert.ok(twKeys.includes("settings.asrLanguage"));
  assert.ok(twKeys.includes("settings.experimentalBadge"));
  assert.ok(twKeys.includes("settings.hotkeysTab.actions.toggleLiveCaptions.name"));
});

test("LiveCaptionsManager coordinates dual sessions and applies Personal Vocabulary", async () => {
  const events = [];
  const startedSessions = [];
  const endedSessions = [];

  const fakeSherpa = {
    streamingSessionStart: async (opts) => {
      startedSessions.push(opts);
      return {
        success: true,
        session_id: opts.sessionId,
        pass1_available: true,
        pass2_engine: "sensevoice",
      };
    },
    streamingSessionFeed: async (sessionId, _b64) => ({
      success: true,
      session_id: sessionId,
      draft_text: "",
      committed_segments: [
        {
          index: 0,
          text: "鬱文在會議上介紹台積電。",
          start: 0.4,
          end: 2.9,
          engine: "sensevoice",
          source: sessionId.includes("mic") ? "我" : "Teams",
        },
      ],
      rms: 0.04,
    }),
    streamingSessionEnd: async (sessionId) => {
      endedSessions.push(sessionId);
      return { success: true, segments: [] };
    },
  };

  const fakeDb = {
    applyDictionary: (txt) => txt.replace(/鬱文/g, "郁文"),
  };

  const fakeWinMgr = {
    liveCaptionsWindow: {
      isDestroyed: () => false,
      webContents: {
        send: (ch, payload) => events.push({ ch, payload }),
      },
    },
  };

  const mgr = new LiveCaptionsManager({
    sherpaManager: fakeSherpa,
    databaseManager: fakeDb,
    windowManager: fakeWinMgr,
    logger: console,
  });
  // 模擬無原生 helper 的後備模式以測試雙軌 IPC feed
  mgr.hasNativeHelper = () => false;

  const startRes = await mgr.start({
    sourceMode: "dual",
    targetPid: 0,
    targetAppName: "Teams",
    refineProfile: "sensevoice",
    language: "zh",
    sensitivity: "sensitive",
    filterFillers: false,
  });

  assert.equal(startRes.success, true);
  assert.equal(startedSessions.length, 2);
  assert.equal(startedSessions[0].language, "zh");
  assert.equal(startedSessions[0].speechThreshold, 0.0045);
  assert.equal(startedSessions[0].silenceThreshold, 0.0030);
  assert.equal(startedSessions[0].filterFillers, false);
  assert.equal(startedSessions[1].language, "zh");
  assert.equal(startedSessions[1].filterFillers, false);

  await mgr.feedRendererAudio("loopback", Buffer.alloc(320).toString("base64"));
  await mgr.feedRendererAudio("mic", Buffer.alloc(320).toString("base64"));

  const st = mgr.getState();
  assert.equal(st.language, "zh");
  assert.equal(st.sensitivity, "sensitive");
  assert.equal(st.filterFillers, false);
  assert.equal(st.segments.length, 2);
  assert.equal(st.segments[0].text, "郁文在會議上介紹台積電。");
  assert.equal(st.segments[0].source, "Teams");
  assert.equal(st.segments[1].source, "我");

  await mgr.stop();
  assert.equal(endedSessions.length, 2);
  assert.ok(events.some((e) => e.payload.type === "caption-update"));
});

test("LiveCaptionsManager sensitivity presets map cleanly to backend thresholds", () => {
  assert.deepEqual(LiveCaptionsManager.resolveSensitivityThresholds("sensitive"), {
    key: "sensitive",
    speechThreshold: 0.0045,
    silenceThreshold: 0.0030,
  });
  assert.deepEqual(LiveCaptionsManager.resolveSensitivityThresholds("standard"), {
    key: "standard",
    speechThreshold: 0.0080,
    silenceThreshold: 0.0052,
  });
  assert.deepEqual(LiveCaptionsManager.resolveSensitivityThresholds("strict"), {
    key: "strict",
    speechThreshold: 0.0140,
    silenceThreshold: 0.0095,
  });
  assert.equal(LiveCaptionsManager.resolveSensitivityThresholds("unknown").key, "standard");
});

test("formatTriggerLabel returns exact user-configured dictation trigger name", async () => {
  const { formatTriggerLabel } = await import("../src/utils/triggerLabel.mjs");
  const dict = {
    "panel.hotkeyName": "右 Alt / 右 Ctrl",
    "settings.typelessTriggerDefaultMac": "右 Option（預設）",
    "settings.typelessTriggerCtrlRight": "右 Ctrl",
    "settings.typelessTriggerAltRight": "右 Alt",
  };
  const t = (k) => dict[k] || k;

  assert.equal(formatTriggerLabel("default", t, "win32"), "右 Alt / 右 Ctrl");
  assert.equal(formatTriggerLabel("ctrlRight", t, "win32"), "右 Ctrl");
  assert.equal(formatTriggerLabel("altRight", t, "win32"), "右 Alt");
  assert.equal(formatTriggerLabel("f8", t, "win32"), "F8");
  assert.equal(formatTriggerLabel("f10", t, "win32"), "F10");
  assert.equal(formatTriggerLabel("default", t, "darwin"), "右 Option（預設）");
});
