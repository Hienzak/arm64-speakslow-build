const { ipcMain, app, dialog } = require("electron");
const fs = require("fs");
const path = require("path");

/**
 * 將 SQLite 個人詞庫（vocabulary）即時同步寫入 userData/hotwords.txt + hotwords_config.json，
 * 並若 sherpa_server.exe 已就緒則即時推送熱更新（免重開應用）。
 */
async function syncVocabularyToSherpa(ctx) {
  try {
    const cfg = ctx.databaseManager.getVocabularyConfig();
    const lines = ctx.databaseManager.buildSherpaHotwordLines();

    // 1) 直接寫入磁碟（即使 sherpa_server 還在啟動中，一開起來就能讀到最新詞庫）
    try {
      const userDataDir = app.getPath("userData");
      fs.mkdirSync(userDataDir, { recursive: true });
      const hwPath = path.join(userDataDir, "hotwords.txt");
      const body = ["# 個人詞庫熱詞列表（由 SpeakSlow 自動同步）", ...lines, ""].join("\n");
      fs.writeFileSync(hwPath, body, "utf-8");

      const cfgPath = path.join(userDataDir, "hotwords_config.json");
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({ enabled: cfg.enabled, score: cfg.score }, null, 2),
        "utf-8"
      );
    } catch (diskErr) {
      ctx.logger?.warn?.("寫入個人詞庫熱詞檔失敗:", diskErr?.message || diskErr);
    }

    // 2) 若後端已就緒，同步通知記憶體狀態（含重載串流辨識器）
    if (ctx.sherpaManager?.serverReady) {
      await ctx.sherpaManager.setHotwords({
        enabled: cfg.enabled,
        score: cfg.score,
        words: lines,
      });
    }
    return { success: true, enabled: cfg.enabled, score: cfg.score, words: lines };
  } catch (err) {
    ctx.logger?.warn?.("同步個人詞庫至語音後端失敗:", err?.message || err);
    return { success: false, error: err?.message || String(err) };
  }
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function register(ctx) {
  // 啟動時先做一次舊版 dictionary + hotwords.txt 無損整合與磁碟同步
  try {
    ctx.databaseManager.migrateLegacyVocabulary(app.getPath("userData"));
    syncVocabularyToSherpa(ctx).catch(() => {});
  } catch (e) {
    ctx.logger?.warn?.("個人詞庫啟動初始化失敗:", e?.message || e);
  }

  // ===== 整合後的「個人詞庫（Vocabulary）」API =====
  ipcMain.handle("get-vocabulary-state", (_event, query = "") => {
    const cfg = ctx.databaseManager.getVocabularyConfig();
    const entries = query
      ? ctx.databaseManager.searchVocabulary(query)
      : ctx.databaseManager.getVocabularyEntries(500, 0);
    const categories = ctx.databaseManager.getVocabularyCategories();
    return {
      success: true,
      enabled: cfg.enabled,
      score: cfg.score,
      entries,
      categories,
    };
  });

  ipcMain.handle("set-vocabulary-config", async (_event, config = {}) => {
    try {
      const next = ctx.databaseManager.setVocabularyConfig(config);
      await syncVocabularyToSherpa(ctx);
      return { success: true, ...next };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("upsert-vocabulary-entry", async (_event, payload = {}) => {
    try {
      const res = ctx.databaseManager.upsertVocabularyEntry(payload);
      await syncVocabularyToSherpa(ctx);
      return { success: true, ...res };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("update-vocabulary-entry", async (_event, id, data = {}) => {
    try {
      const res = ctx.databaseManager.updateVocabularyEntry(id, data);
      await syncVocabularyToSherpa(ctx);
      return { success: true, result: res };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("toggle-vocabulary-entry", async (_event, id) => {
    try {
      const res = ctx.databaseManager.toggleVocabularyEntry(id);
      await syncVocabularyToSherpa(ctx);
      return { success: true, result: res };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("delete-vocabulary-entry", async (_event, id) => {
    try {
      const res = ctx.databaseManager.deleteVocabularyEntry(id);
      await syncVocabularyToSherpa(ctx);
      return { success: true, result: res };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  const doExportVocabulary = async () => {
    try {
      const entries = ctx.databaseManager.exportVocabulary();
      const { filePath, canceled } = await dialog.showSaveDialog({
        title: "匯出個人詞庫",
        defaultPath: `vocabulary_${new Date().toISOString().slice(0, 10)}.json`,
        filters: [
          { name: "JSON 檔案", extensions: ["json"] },
          { name: "CSV 檔案", extensions: ["csv"] },
        ],
      });
      if (canceled || !filePath) return { success: false, canceled: true };

      if (filePath.toLowerCase().endsWith(".csv")) {
        const escCsv = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
        const csvHeader = "正確詞彙,常被聽錯的詞,分類,啟用\n";
        const csvRows = entries
          .map((e) =>
            [escCsv(e.word), escCsv(e.aliases || ""), escCsv(e.category || ""), e.enabled ? "是" : "否"].join(",")
          )
          .join("\n");
        fs.writeFileSync(filePath, "\uFEFF" + csvHeader + csvRows, "utf-8");
      } else {
        fs.writeFileSync(filePath, JSON.stringify(entries, null, 2), "utf-8");
      }
      return { success: true, count: entries.length, path: filePath };
    } catch (error) {
      ctx.logger.error("匯出個人詞庫失敗:", error);
      return { success: false, error: error.message };
    }
  };

  const doImportVocabulary = async (mode = "merge") => {
    try {
      const { filePaths, canceled } = await dialog.showOpenDialog({
        title: "匯入個人詞庫",
        filters: [
          { name: "詞庫檔案 (JSON / CSV / TXT)", extensions: ["json", "csv", "txt"] },
          { name: "所有檔案", extensions: ["*"] },
        ],
        properties: ["openFile"],
      });
      if (canceled || filePaths.length === 0) return { success: false, canceled: true };

      const filePath = filePaths[0];
      const content = fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
      const lower = filePath.toLowerCase();
      let entries = [];

      if (lower.endsWith(".txt")) {
        entries = content
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("#"))
          .map((word) => ({ word }));
      } else if (lower.endsWith(".csv")) {
        const lines = content.split(/\r?\n/).filter((l) => l.trim());
        if (lines.length > 0) {
          const headerCols = parseCsvLine(lines[0]);
          const isLegacyDictCsv =
            headerCols[0]?.includes("原始") && headerCols[1]?.includes("替換");
          for (let i = 1; i < lines.length; i++) {
            const cols = parseCsvLine(lines[i]);
            if (cols.length < 1) continue;
            const enFlag = cols[3];
            const enabled =
              !enFlag || ["是", "1", "true", "yes"].includes(enFlag.toLowerCase());
            if (isLegacyDictCsv) {
              entries.push({
                word: cols[1] || "",
                aliases: cols[0] || "",
                category: cols[2] || "",
                enabled,
              });
            } else {
              entries.push({
                word: cols[0] || "",
                aliases: cols[1] || "",
                category: cols[2] || "",
                enabled,
              });
            }
          }
        }
      } else {
        const parsed = JSON.parse(content);
        entries = Array.isArray(parsed) ? parsed : [parsed];
      }

      const result = ctx.databaseManager.importVocabulary(entries, mode || "merge");
      await syncVocabularyToSherpa(ctx);
      return { success: true, ...result, path: filePath };
    } catch (error) {
      ctx.logger.error("匯入個人詞庫失敗:", error);
      return { success: false, error: error.message };
    }
  };

  ipcMain.handle("export-vocabulary", doExportVocabulary);
  ipcMain.handle("import-vocabulary", (_event, mode = "merge") => doImportVocabulary(mode));

  // ===== 舊版字典 IPC 相容轉發（點字改錯、剪貼簿繁簡轉換皆無縫共用個人詞庫）=====
  ipcMain.handle("get-dictionary-entries", (_event, limit, offset) => {
    return ctx.databaseManager.getVocabularyEntries(limit || 200, offset || 0);
  });

  ipcMain.handle("add-dictionary-entry", async (_event, original, replacement, category) => {
    const res = ctx.databaseManager.addDictionaryEntry(original, replacement, category);
    await syncVocabularyToSherpa(ctx);
    return res;
  });

  ipcMain.handle("update-dictionary-entry", async (_event, id, data) => {
    const res = ctx.databaseManager.updateVocabularyEntry(id, {
      word: data?.word ?? data?.replacement,
      aliases: data?.aliases ?? data?.original,
      category: data?.category,
      enabled: data?.enabled,
    });
    await syncVocabularyToSherpa(ctx);
    return res;
  });

  ipcMain.handle("delete-dictionary-entry", async (_event, id) => {
    const res = ctx.databaseManager.deleteVocabularyEntry(id);
    await syncVocabularyToSherpa(ctx);
    return res;
  });

  ipcMain.handle("search-dictionary", (_event, query) => {
    return ctx.databaseManager.searchVocabulary(query);
  });

  ipcMain.handle("get-dictionary-categories", () => {
    return ctx.databaseManager.getVocabularyCategories();
  });

  ipcMain.handle("apply-dictionary", (_event, text) => {
    return ctx.databaseManager.applyDictionary(text);
  });

  ipcMain.handle("toggle-dictionary-entry", async (_event, id) => {
    const res = ctx.databaseManager.toggleVocabularyEntry(id);
    await syncVocabularyToSherpa(ctx);
    return res;
  });

  ipcMain.handle("export-dictionary", doExportVocabulary);

  ipcMain.handle("import-dictionary", (_event, mode) => doImportVocabulary(mode));

  ipcMain.handle("clear-dictionary", async () => {
    const res = ctx.databaseManager.clearVocabulary();
    await syncVocabularyToSherpa(ctx);
    return res;
  });
}

register.syncVocabularyToSherpa = syncVocabularyToSherpa;
module.exports = register;
