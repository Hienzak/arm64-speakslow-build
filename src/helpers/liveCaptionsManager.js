const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const SENSITIVITY_PRESETS = {
  sensitive: { speechThreshold: 0.0045, silenceThreshold: 0.0030 },
  standard: { speechThreshold: 0.0080, silenceThreshold: 0.0052 },
  strict: { speechThreshold: 0.0140, silenceThreshold: 0.0095 },
};

const SUPPORTED_LANGUAGES = ["auto", "zh", "en", "ja", "ko", "yue"];

/**
 * 即時輔助字幕管理器（路線 B 主功能 + 路線 A 聽寫即時預覽共用）
 * - Windows 11 原生透過 wasapi_loopback_helper.exe 支援「指定單一軟體聲音」與「全系統電腦聲音」
 * - 支援雙軌會議模式（電腦/指定軟體 + 麥克風獨立會話並行，自動區分 [軟體名] 與 [我]）
 */
class LiveCaptionsManager {
  static resolveSensitivityThresholds(sensitivity = "standard") {
    const key = Object.prototype.hasOwnProperty.call(SENSITIVITY_PRESETS, sensitivity)
      ? sensitivity
      : "standard";
    return { key, ...SENSITIVITY_PRESETS[key] };
  }

  constructor({ sherpaManager, databaseManager, windowManager, logger }) {
    this.sherpaManager = sherpaManager;
    this.databaseManager = databaseManager;
    this.windowManager = windowManager;
    this.logger = logger || console;

    this.running = false;
    this.paused = false;
    this.sourceMode = "system"; // "system" | "app" | "mic" | "dual"
    this.targetPid = 0;
    this.targetAppName = "";
    this.refineProfile = "auto";
    this.language = "auto";
    this.sensitivity = "standard";
    this.filterFillers = true;
    this.sessionStartedAt = 0;

    this.helperProcess = null;
    this.loopbackSessionId = null;
    this.micSessionId = null;

    this._loopbackRemainder = Buffer.alloc(0);
    this._loopbackQueue = [];
    this._loopbackQueuedBytes = 0;
    this._loopbackFeeding = false;

    this._micFeeding = false;
    this._micPendingB64 = [];

    this.segments = []; // [{ id, text, start, end, source, engine }]
    this.drafts = { loopback: "", mic: "" };
    this.pass1Available = false;
    this.pass2Engine = "paraformer";
  }

  getHelperExePath() {
    const candidates = [];
    if (process.resourcesPath) {
      candidates.push(
        path.join(process.resourcesPath, "sherpa-backend", "wasapi_loopback_helper.exe")
      );
    }
    const projectRoot = path.join(__dirname, "..", "..");
    candidates.push(
      path.join(projectRoot, "build_pyi", "dist", "sherpa_server", "wasapi_loopback_helper.exe"),
      path.join(projectRoot, "native", "wasapi_loopback_helper.exe")
    );
    return candidates.find((p) => fs.existsSync(p)) || candidates[0];
  }

  hasNativeHelper() {
    if (process.platform !== "win32") return false;
    const p = this.getHelperExePath();
    return Boolean(p && fs.existsSync(p));
  }

  async listAudioApps() {
    if (!this.hasNativeHelper()) {
      return {
        success: true,
        helperAvailable: false,
        apps: [],
      };
    }

    const helperExe = this.getHelperExePath();
    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      let settled = false;

      const finish = (payload) => {
        if (settled) return;
        settled = true;
        resolve(payload);
      };

      let child;
      try {
        child = spawn(helperExe, ["--list-apps", "--exclude-pid", String(process.pid)], {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (err) {
        return finish({
          success: false,
          helperAvailable: false,
          apps: [],
          error: err.message,
        });
      }

      const timer = setTimeout(() => {
        try { child.kill(); } catch (_e) { /* ignore */ }
        finish({
          success: false,
          helperAvailable: true,
          apps: [],
          error: "掃描音訊軟體逾時",
        });
      }, 4500);

      child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
      child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
      child.on("error", (err) => {
        clearTimeout(timer);
        finish({ success: false, helperAvailable: true, apps: [], error: err.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        try {
          const parsed = JSON.parse(stdout.trim() || "{}");
          if (parsed && parsed.success && Array.isArray(parsed.apps)) {
            return finish({
              success: true,
              helperAvailable: true,
              apps: parsed.apps,
            });
          }
        } catch (_e) { /* fallthrough */ }
        finish({
          success: false,
          helperAvailable: true,
          apps: [],
          error: stderr.trim() || `wasapi_loopback_helper 退出碼 ${code}`,
        });
      });
    });
  }

  getState() {
    return {
      running: this.running,
      paused: this.paused,
      sourceMode: this.sourceMode,
      targetPid: this.targetPid,
      targetAppName: this.targetAppName,
      refineProfile: this.refineProfile,
      language: this.language,
      sensitivity: this.sensitivity,
      filterFillers: this.filterFillers,
      helperAvailable: this.hasNativeHelper(),
      pass1Available: this.pass1Available,
      pass2Engine: this.pass2Engine,
      segments: this.segments,
      drafts: this.drafts,
    };
  }

  _broadcast(type, extra = {}) {
    const win = this.windowManager?.liveCaptionsWindow;
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.send("live-captions-event", {
          type,
          state: this.getState(),
          ...extra,
        });
      } catch (_e) { /* ignore */ }
    }
  }

  _applyVocabulary(text) {
    if (!text) return "";
    try {
      if (this.databaseManager?.applyDictionary) {
        return this.databaseManager.applyDictionary(text);
      }
    } catch (_e) { /* ignore */ }
    return text;
  }

  _ingestFeedResult(channel, result, defaultSourceLabel) {
    if (!result || !result.success) return;

    const rawDraft = (result.draft_text || "").trim();
    this.drafts[channel] = rawDraft ? this._applyVocabulary(rawDraft) : "";

    const committed = Array.isArray(result.committed_segments) ? result.committed_segments : [];
    const added = [];
    const nowOffsetSec = this.sessionStartedAt > 0
      ? Math.max(0, (Date.now() - this.sessionStartedAt) / 1000)
      : 0;

    for (const seg of committed) {
      const cleanText = this._applyVocabulary((seg.text || "").trim());
      if (!cleanText) continue;
      const start = Number.isFinite(Number(seg.start)) ? Number(seg.start) : Math.max(0, nowOffsetSec - 2);
      const end = Number.isFinite(Number(seg.end)) ? Number(seg.end) : Math.max(start + 0.5, nowOffsetSec);
      const item = {
        id: `${Date.now()}-${this.segments.length}-${Math.random().toString(36).slice(2, 6)}`,
        text: cleanText,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        source: seg.source || defaultSourceLabel || "",
        engine: seg.engine || this.pass2Engine,
      };
      this.segments.push(item);
      added.push(item);
    }

    // 保留最多 2500 句（可涵蓋數小時長課程與會議回看）
    if (this.segments.length > 2500) {
      this.segments = this.segments.slice(this.segments.length - 2500);
    }

    this._broadcast("caption-update", {
      channel,
      rms: result.rms || 0,
      addedSegments: added,
    });
  }

  async start(options = {}) {
    await this.stop();

    const sourceMode = ["system", "app", "mic", "dual"].includes(options.sourceMode)
      ? options.sourceMode
      : "system";
    const targetPid = Number(options.targetPid) || 0;
    const targetAppName = (options.targetAppName || "").trim();
    const refineProfile = options.refineProfile || "auto";
    const language = SUPPORTED_LANGUAGES.includes(options.language) ? options.language : "auto";
    const resolvedSens = LiveCaptionsManager.resolveSensitivityThresholds(options.sensitivity);
    const speechThreshold = options.speechThreshold != null
      ? Number(options.speechThreshold)
      : resolvedSens.speechThreshold;
    const silenceThreshold = options.silenceThreshold != null
      ? Number(options.silenceThreshold)
      : resolvedSens.silenceThreshold;
    const filterFillers = options.filterFillers !== false;

    if (sourceMode === "app" && !targetPid) {
      return { success: false, error: "請先選擇要擷取聲音的目標軟體" };
    }

    const needsLoopback = sourceMode === "system" || sourceMode === "app" || sourceMode === "dual";
    const needsMic = sourceMode === "mic" || sourceMode === "dual";
    const useNativeLoopback = needsLoopback && this.hasNativeHelper();

    if (sourceMode === "app" && !useNativeLoopback) {
      return {
        success: false,
        error: "目前環境缺少原生 WASAPI 軟體音訊擷取元件（wasapi_loopback_helper.exe）",
      };
    }

    this.sourceMode = sourceMode;
    this.targetPid = targetPid;
    this.targetAppName = targetAppName;
    this.refineProfile = refineProfile;
    this.language = language;
    this.sensitivity = resolvedSens.key;
    this.filterFillers = filterFillers;
    this.paused = false;
    this.drafts = { loopback: "", mic: "" };
    if (options.clearExisting === true) {
      this.segments = [];
    }
    this.sessionStartedAt = Date.now();

    const remoteLabel =
      sourceMode === "dual"
        ? (targetAppName || "電腦聲音")
        : (sourceMode === "app" ? (targetAppName || "指定軟體") : "");
    const micLabel = sourceMode === "dual" ? "我" : "";

    try {
      if (needsLoopback) {
        const sid = `caption-loopback-${Date.now()}`;
        const res = await this.sherpaManager.streamingSessionStart({
          sessionId: sid,
          allowVadOnly: true,
          twoPass: true,
          refineProfile,
          language,
          speechThreshold,
          silenceThreshold,
          filterFillers,
          sourceLabel: remoteLabel,
        });
        if (!res.success) {
          return { success: false, error: res.error || "啟動字幕辨識會話失敗" };
        }
        this.loopbackSessionId = sid;
        this.pass1Available = Boolean(res.pass1_available);
        this.pass2Engine = res.pass2_engine || "paraformer";
      }

      if (needsMic) {
        const sid = `caption-mic-${Date.now()}`;
        const res = await this.sherpaManager.streamingSessionStart({
          sessionId: sid,
          allowVadOnly: true,
          twoPass: true,
          refineProfile,
          language,
          speechThreshold,
          silenceThreshold,
          filterFillers,
          sourceLabel: micLabel,
        });
        if (!res.success) {
          if (this.loopbackSessionId) {
            await this.sherpaManager.streamingSessionEnd(this.loopbackSessionId).catch(() => {});
            this.loopbackSessionId = null;
          }
          return { success: false, error: res.error || "啟動麥克風字幕會話失敗" };
        }
        this.micSessionId = sid;
        this.pass1Available = Boolean(res.pass1_available);
        this.pass2Engine = res.pass2_engine || "paraformer";
      }

      this.running = true;

      if (useNativeLoopback) {
        this._spawnNativeLoopbackProcess();
      }

      this._broadcast("started", {
        useRendererSystemLoopback: needsLoopback && !useNativeLoopback,
        needsMicInRenderer: needsMic,
      });

      return {
        success: true,
        useRendererSystemLoopback: needsLoopback && !useNativeLoopback,
        needsMicInRenderer: needsMic,
        state: this.getState(),
      };
    } catch (err) {
      await this.stop();
      return { success: false, error: err.message };
    }
  }

  _spawnNativeLoopbackProcess() {
    const helperExe = this.getHelperExePath();
    const isSpecificApp = (this.sourceMode === "app" || (this.sourceMode === "dual" && this.targetPid > 0));
    const args = isSpecificApp
      ? ["--capture", "--mode", "app", "--pid", String(this.targetPid)]
      : ["--capture", "--mode", "system", "--exclude-pid", String(process.pid)];

    this._loopbackRemainder = Buffer.alloc(0);
    this._loopbackQueue = [];
    this._loopbackQueuedBytes = 0;
    this._loopbackFeeding = false;

    const child = spawn(helperExe, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.helperProcess = child;

    // 每 ~180ms 切一包 16kHz 16-bit mono PCM (16000 * 0.18 * 2 = 5760 bytes)
    const CHUNK_BYTES = 5760;
    const MAX_QUEUED_BYTES = 16000 * 2 * 3; // 最多排隊 3 秒音訊，防止極端負載下延遲無限累積

    child.stdout.on("data", (buf) => {
      if (!this.running || this.paused || this.helperProcess !== child) return;

      const combined = this._loopbackRemainder.length > 0
        ? Buffer.concat([this._loopbackRemainder, buf])
        : buf;

      let offset = 0;
      while (combined.length - offset >= CHUNK_BYTES) {
        const slice = Buffer.from(combined.subarray(offset, offset + CHUNK_BYTES));
        offset += CHUNK_BYTES;
        if (this._loopbackQueuedBytes + slice.length <= MAX_QUEUED_BYTES) {
          this._loopbackQueue.push(slice);
          this._loopbackQueuedBytes += slice.length;
        }
      }
      this._loopbackRemainder = Buffer.from(combined.subarray(offset));
      this._drainLoopbackQueue(
        this.sourceMode === "dual"
          ? (this.targetAppName || "電腦聲音")
          : (this.sourceMode === "app" ? (this.targetAppName || "指定軟體") : "")
      );
    });

    child.stderr.on("data", (data) => {
      const msg = data.toString("utf8").trim();
      if (msg) {
        this.logger.warn && this.logger.warn("[wasapi_loopback_helper]", msg);
      }
    });

    child.on("close", (code) => {
      if (this.helperProcess === child) {
        this.helperProcess = null;
        if (this.running && code !== 0 && code !== null) {
          this._broadcast("error", {
            error: `音訊擷取程序已中斷（目標軟體可能已關閉，代碼 ${code}）`,
          });
          this.stop().catch(() => {});
        }
      }
    });
  }

  async _drainLoopbackQueue(sourceLabel) {
    if (this._loopbackFeeding || !this.running || !this.loopbackSessionId) return;
    if (this._loopbackQueue.length === 0) return;

    this._loopbackFeeding = true;
    try {
      while (this.running && !this.paused && this._loopbackQueue.length > 0 && this.loopbackSessionId) {
        // 若上一輪 Pass-2 精修耗時 ~120ms 期間累積了 2~3 包，直接合併成一包送出，零延遲堆積
        const batch = this._loopbackQueue.splice(0, this._loopbackQueue.length);
        const merged = batch.length === 1 ? batch[0] : Buffer.concat(batch);
        this._loopbackQueuedBytes = 0;

        const b64 = merged.toString("base64");
        const res = await this.sherpaManager.streamingSessionFeed(
          this.loopbackSessionId,
          b64,
          false
        );
        if (this.running) {
          this._ingestFeedResult("loopback", res, sourceLabel);
        }
      }
    } catch (err) {
      this.logger.warn && this.logger.warn("即時字幕 Loopback 送辨識失敗:", err.message);
    } finally {
      this._loopbackFeeding = false;
    }
  }

  async feedRendererAudio(channel, audioB64) {
    if (!this.running || this.paused || !audioB64) {
      return { success: true, skipped: true };
    }
    const isLoopback = channel === "loopback";
    const sessionId = isLoopback ? this.loopbackSessionId : this.micSessionId;
    if (!sessionId) {
      return { success: false, error: "對應字幕會話未啟動" };
    }

    const defaultLabel = isLoopback
      ? (this.sourceMode === "dual" ? (this.targetAppName || "電腦聲音") : "")
      : (this.sourceMode === "dual" ? "我" : "");

    if (!isLoopback) {
      this._micPendingB64.push(audioB64);
      if (this._micFeeding) return { success: true, queued: true };
      this._micFeeding = true;
      try {
        while (this.running && !this.paused && this._micPendingB64.length > 0 && this.micSessionId) {
          const items = this._micPendingB64.splice(0, this._micPendingB64.length);
          const mergedBuf = items.length === 1
            ? Buffer.from(items[0], "base64")
            : Buffer.concat(items.map((x) => Buffer.from(x, "base64")));
          const res = await this.sherpaManager.streamingSessionFeed(
            this.micSessionId,
            mergedBuf.toString("base64"),
            false
          );
          if (this.running) {
            this._ingestFeedResult("mic", res, defaultLabel);
          }
        }
        return { success: true };
      } finally {
        this._micFeeding = false;
      }
    }

    const res = await this.sherpaManager.streamingSessionFeed(sessionId, audioB64, false);
    if (this.running) {
      this._ingestFeedResult("loopback", res, defaultLabel);
    }
    return { success: true };
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      this._loopbackQueue = [];
      this._loopbackQueuedBytes = 0;
      this._micPendingB64 = [];
      this.drafts = { loopback: "", mic: "" };
    }
    this._broadcast("paused-changed");
    return { success: true, state: this.getState() };
  }

  clearSegments() {
    this.segments = [];
    this.drafts = { loopback: "", mic: "" };
    this._broadcast("cleared");
    return { success: true, state: this.getState() };
  }

  async stop() {
    this.running = false;
    this.paused = false;

    if (this.helperProcess) {
      const proc = this.helperProcess;
      this.helperProcess = null;
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write("stop\n");
          proc.stdin.end();
        }
      } catch (_e) { /* ignore */ }
      setTimeout(() => {
        try { proc.kill(); } catch (_e) { /* ignore */ }
      }, 250);
    }

    this._loopbackQueue = [];
    this._loopbackQueuedBytes = 0;
    this._loopbackRemainder = Buffer.alloc(0);
    this._micPendingB64 = [];

    const lbId = this.loopbackSessionId;
    const micId = this.micSessionId;
    this.loopbackSessionId = null;
    this.micSessionId = null;

    if (lbId) {
      try {
        const endRes = await this.sherpaManager.streamingSessionEnd(lbId);
        if (endRes?.success && Array.isArray(endRes.segments)) {
          this._mergeMissingTailSegments(endRes.segments);
        }
      } catch (_e) { /* ignore */ }
    }
    if (micId) {
      try {
        const endRes = await this.sherpaManager.streamingSessionEnd(micId);
        if (endRes?.success && Array.isArray(endRes.segments)) {
          this._mergeMissingTailSegments(endRes.segments);
        }
      } catch (_e) { /* ignore */ }
    }

    this.drafts = { loopback: "", mic: "" };
    this._broadcast("stopped");
    return { success: true, state: this.getState() };
  }

  _mergeMissingTailSegments(backendSegments) {
    if (!Array.isArray(backendSegments) || backendSegments.length === 0) return;
    const lastBackend = backendSegments[backendSegments.length - 1];
    const cleanText = this._applyVocabulary((lastBackend?.text || "").trim());
    if (!cleanText) return;
    const prev = this.segments[this.segments.length - 1];
    if (prev && prev.text === cleanText) return;
    this.segments.push({
      id: `${Date.now()}-${this.segments.length}-tail`,
      text: cleanText,
      start: Number(lastBackend.start || 0),
      end: Number(lastBackend.end || 0),
      source: lastBackend.source || "",
      engine: lastBackend.engine || this.pass2Engine,
    });
  }

  /**
   * 路線 A（實驗功能：語音輸入即時字幕條預覽）：
   * 當使用者按住右 Alt 語音輸入且勾選路線 A 時，把即時草稿與定稿同步投影到字幕條上。
   */
  async pushDictationPreview(payload = {}) {
    if (!payload) return { success: false };
    if (this._dictationAutoHideTimer) {
      clearTimeout(this._dictationAutoHideTimer);
      this._dictationAutoHideTimer = null;
    }
    if (payload.active) {
      await this.windowManager?.showLiveCaptionsWindow?.({ focus: false, dictationOnly: true });
    }
    const win = this.windowManager?.liveCaptionsWindow;
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.send("live-captions-dictation-preview", payload);
      } catch (_e) { /* ignore */ }
    }
    if (!payload.active) {
      const delayMs = payload.finalized ? 1800 : 250;
      this._dictationAutoHideTimer = setTimeout(() => {
        this._dictationAutoHideTimer = null;
        this.windowManager?.hideLiveCaptionsIfDictationOnly?.();
      }, delayMs);
    }
    return { success: true };
  }
}

module.exports = LiveCaptionsManager;
