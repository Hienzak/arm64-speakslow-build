const { ipcMain, dialog } = require("electron");
const fs = require("fs");

module.exports = function register(ctx) {
  ipcMain.handle("open-live-captions", async (_event, options = {}) => {
    try {
      await ctx.windowManager.showLiveCaptionsWindow({
        focus: false,
        autoStart: options.autoStart !== false,
        ...options,
      });
      return { success: true, state: ctx.liveCaptionsManager?.getState?.() || null };
    } catch (error) {
      ctx.logger?.error?.("開啟即時輔助字幕視窗失敗:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("close-live-captions", async () => {
    try {
      if (ctx.liveCaptionsManager?.running) {
        await ctx.liveCaptionsManager.stop();
      }
      ctx.windowManager.hideLiveCaptionsWindow();
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("toggle-live-captions", async () => {
    try {
      const visible = ctx.windowManager.isLiveCaptionsVisible();
      if (visible) {
        if (ctx.liveCaptionsManager?.running) {
          await ctx.liveCaptionsManager.stop();
        }
        ctx.windowManager.hideLiveCaptionsWindow();
        return { success: true, visible: false };
      }
      await ctx.windowManager.showLiveCaptionsWindow({ focus: false, autoStart: true });
      return { success: true, visible: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("set-live-captions-dock", async (_event, dockMode) => {
    try {
      return ctx.windowManager.setLiveCaptionsDock(dockMode);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("set-live-captions-expanded", async (_event, expanded) => {
    try {
      return ctx.windowManager.setLiveCaptionsExpanded(Boolean(expanded));
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("set-live-captions-ignore-mouse", async (_event, ignore, forward = true) => {
    try {
      return ctx.windowManager.setLiveCaptionsIgnoreMouse(Boolean(ignore), Boolean(forward));
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-list-apps", async () => {
    try {
      if (!ctx.liveCaptionsManager) {
        return { success: false, apps: [], error: "即時字幕管理器未初始化" };
      }
      return await ctx.liveCaptionsManager.listAudioApps();
    } catch (error) {
      return { success: false, apps: [], error: error.message };
    }
  });

  ipcMain.handle("live-captions-get-state", async () => {
    try {
      return {
        success: true,
        state: ctx.liveCaptionsManager?.getState?.() || null,
        dock: ctx.windowManager?.getLiveCaptionsLayout?.() || { dock: "bottom", expanded: false },
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-start", async (_event, options = {}) => {
    try {
      return await ctx.liveCaptionsManager.start(options);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-stop", async () => {
    try {
      return await ctx.liveCaptionsManager.stop();
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-pause", async (_event, paused) => {
    try {
      return ctx.liveCaptionsManager.setPaused(paused);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-clear", async () => {
    try {
      return ctx.liveCaptionsManager.clearSegments();
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-feed-audio", async (_event, channel, audioB64) => {
    try {
      return await ctx.liveCaptionsManager.feedRendererAudio(channel, audioB64);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-dictation-preview", async (_event, payload) => {
    try {
      return await ctx.liveCaptionsManager.pushDictationPreview(payload);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("live-captions-save-file", async (event, { content, format = "txt", defaultName }) => {
    try {
      const ext = format === "srt" ? "srt" : "txt";
      const win = require("electron").BrowserWindow.fromWebContents(event.sender);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const res = await dialog.showSaveDialog(win || undefined, {
        title: ext === "srt" ? "匯出 SRT 字幕檔" : "匯出逐字稿 (.txt)",
        defaultPath: defaultName || `speakslow-captions-${stamp}.${ext}`,
        filters: [
          ext === "srt"
            ? { name: "SRT 字幕檔", extensions: ["srt"] }
            : { name: "文字檔", extensions: ["txt"] },
        ],
      });
      if (res.canceled || !res.filePath) {
        return { success: false, canceled: true };
      }
      await fs.promises.writeFile(res.filePath, content || "", "utf8");
      return { success: true, filePath: res.filePath };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
};
