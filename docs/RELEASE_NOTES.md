## SpeakSlow Windows 11 ARM64 原生版 — `v1.0.41-arm64.6`

基於上游 [Jeffrey0117/SpeakSlow `v1.0.41`](https://github.com/Jeffrey0117/SpeakSlow)，在 GitHub Actions 官方 `windows-11-arm` 機器原生編譯，所有執行檔皆通過 `verify_arm64_pe.py` 確認為 100% 原生 `ARM64 (0xAA64)`，不經由 Prism x64 模擬。

---

### 本版更新內容（`v1.0.41-arm64.6`）

- **徹底移除線上排行榜與帳號登入功能**：
  - 刪除 `src/helpers/statsReporter.js`、`src/helpers/loginFlow.js` 與相關測試檔。
  - 移除主程序啟動時的 `StatsReporter` 定時排程、所有 `stats-*` IPC 通道與 `preload.js` 介面。
  - 移除設定頁的「使用統計與排行榜」整個區塊及三語系相關文案（共 21 組 key）。
  - 程式內不再包含任何排行榜登入或統計上傳程式碼；本機歷史紀錄與 SQLite 資料庫照常運作不受影響。

---

### 先前版本已包含的改動（全部沿用）
- **`v1.0.41-arm64.5`**：設定頁「語音辨識模型」加入 SenseVoice 即時狀態／進度條／一鍵下載與自動分行提示、修正熱詞頁說明與強度拉桿（僅串流模式）標示、歷史紀錄頁新增「中英雙語重辨（SenseVoice）」按鈕。
- **`v1.0.41-arm64.4`**：離線模式熱詞後處理（`pypinyin==0.56.0`，平均 < 1 ms）、接入 `SenseVoiceSmall` 中英雙語離線模型（`language="auto"`、`use_itn=True`）、逐模型尋檔與背景自動補下載。
- **`v1.0.41-arm64.3`**：舊完整版覆蓋安裝輕量版更新時自動保留原本 `poc-sherpa` 模型至 `%APPDATA%\SpeakSlow\models\poc-sherpa`。
- **`v1.0.41-arm64.2`**：修正右下角迷你浮窗按鈕藏在拖曳區底下無法放大、展開夾回螢幕邊界、點系統匣左鍵展開。
- **`v1.0.41-arm64.1`**：Windows 11 ARM64 原生移植基礎（純 Python `opencc-python-reimplemented`、停用上游 x64 自動更新、剔除非 ARM64 `.node`）。

---

### 我該下載哪一個安裝檔？

| 安裝檔 | 大小 | 適用對象 |
| :--- | :---: | :--- |
| **`SpeakSlow-Setup-arm64-lite.exe`** | 約 170 MB | **已裝過舊版完整版想升級的人（推薦）**——自動保留原模型，若缺 SenseVoice 也會在背景補抓或於設定頁一鍵下載 |
| **`SpeakSlow-Setup-arm64.exe`** | 約 1.33 GB | **全新安裝**——內建 Paraformer + SenseVoiceSmall 全部模型，裝完立刻離線使用 |

---

### 備註
- 本版本與先前發佈的 `v1.0.41-arm64.1`～`.5` 各自獨立保留，隨時可重新安裝舊版回退。
