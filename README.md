<div align="center">

<br/>

<img src="assets/icon.png" width="110" alt="聲聲慢 Windows ARM64 原生版">

# 聲聲慢 (SpeakSlow) — Windows 11 ARM64 原生版

**專為 Windows 11 ARM64（如 Surface Pro 12 / Snapdragon X 系列）原生編譯的 100% 本機離線中文語音輸入工具。**

![Arch](https://img.shields.io/badge/Windows-ARM64%20Native%20(0xAA64)-0078D6)
![Base](https://img.shields.io/badge/Upstream-SpeakSlow%20v1.0.41-green)
![ASR](https://img.shields.io/badge/ASR-sherpa--onnx%20win__arm64-orange)
![License](https://img.shields.io/badge/License-Apache--2.0-blue)

</div>

---

## 這個專案是什麼？

本專案基於開源專案 **[Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow) (`v1.0.41`)** 進行 **Windows 11 ARM64 原生移植（Native `0xAA64`，不經由 Prism x64 模擬）**，並透過 GitHub Actions 官方 `windows-11-arm` 雲端環境自動建置與 PE 檔頭驗證。

> **核心體驗**：按下全域熱鍵（預設 **右 Alt / 右 Ctrl**）→ 講中文 → 本機 `sherpa-onnx` ARM64 原生推論 → 文字自動貼到目前游標位置，全程不上雲。

---

## ⬇️ 下載 Windows ARM64 原生安裝檔

請前往本專案的 **[Releases 頁面](https://github.com/Hienzak/arm64-speakslow-build/releases)** 下載：

| 版本 | 檔案名稱 | 說明 |
| :--- | :--- | :--- |
| **完整離線版** | `SpeakSlow-Setup-arm64.exe` | 內建全部離線中文語音與標點模型，安裝完即可離線使用（檔案較大，約 1 GB） |
| **輕量版 (Lite)** | `SpeakSlow-Setup-arm64-lite.exe` | 不內建模型（檔案較小），首次啟動時自動下載所需模型 |

### 安裝與真原生驗證
1. 下載後雙擊執行（若跳出 Windows SmartScreen 提示「Windows 已保護您的電腦」，點「其他資訊」→「仍要執行」）。
2. 開啟「工作管理員」→「詳細資料」頁籤 → 右鍵欄位標題勾選「**架構**」。
3. 確認 `SpeakSlow.exe`（Electron 主程式）與 `sherpa_server.exe`（Python `sherpa-onnx` 辨識後端）均顯示為 **`ARM64`**。

---

## 🔧 相較上游 `v1.0.41` 的 Windows ARM64 移植改動

本版本僅做最小侵入修補，確保所有執行期二進位檔案皆為純原生 `ARM64 (0xAA64)`：

1. **Python 簡繁轉換 (`requirements.txt`)**：
   - PyPI 上的 `opencc==1.4.2` 缺少 `win_arm64` wheel。
   - 以 PEP 508 條件標記在 `win32` + `ARM64` 改用 API 100% 相容的純 Python `opencc-python-reimplemented==0.1.7`（`s2tw` / `tw2s` 與台灣字形修正皆通過實測），其餘平台不受影響。
2. **防止被上游 x64 自動更新覆寫 (`src/helpers/updateManager.js`)**：
   - 上游 `latest.yml` 目前僅提供 x64 安裝檔；於 `process.platform === "win32" && process.arch === "arm64"` 時停用上游自動更新，避免原生 ARM64 版在背景被覆寫回 x64。
3. **純淨 ARM64 原生模組封裝 (`scripts/after-pack-prune-prebuilds.cjs`)**：
   - `better-sqlite3` 與 `uiohook-napi` 套件內同時附帶多平台 `.node` prebuild；透過 `electron-builder` 的 `afterPack` hook 剔除非 `win32-arm64` 檔案，確保安裝包內零 x64 二進位殘留。
4. **專屬 ARM64 打包設定 (`electron-builder.win-arm64.json` / `electron-builder.win-arm64-lite.json`)**：
   - 獨立產出 `SpeakSlow-Setup-arm64.exe` 與 `SpeakSlow-Setup-arm64-lite.exe`，並顯式解包 `uiohook-napi`、`better-sqlite3` 與 `power_qos.py`。
5. **防 Prism 污染檢查 (`scripts/build-backend.mjs`)**：
   - 建置 PyInstaller 後端前檢核 Python 實際架構，避免誤用 x64 模擬環境編出 x64 後端。
6. **自動化原生 CI 與 PE 檔頭硬驗證 (`.github/workflows/build-windows-arm64.yml` + `scripts/verify_arm64_pe.py`)**：
   - 全程於 GitHub Actions `windows-11-arm` 建置，並對 `sherpa_server` 與整個 `win-arm64-unpacked` 執行遞迴 PE 檔頭驗證，確認所有 `.exe / .dll / .pyd / .node` 皆為原生 `ARM64 (0xAA64)`。

詳細設計與補丁紀錄請見：
- 移植設計計畫：[繁體中文](docs/ARM64_PORT_PLAN.zh-TW.md) ｜ [English](docs/ARM64_PORT_PLAN.md)
- 補丁修改紀錄：[繁體中文](docs/ARM64_PATCH_LOG.zh-TW.md) ｜ [English](docs/ARM64_PATCH_LOG.md)

---

## 🛠️ 如何手動重新觸發雲端建置

1. 打開本專案的 **Actions** 分頁。
2. 點選左側 **Build Windows ARM64 (Native NSIS Installer)** → 右側 **Run workflow**。
3. 選擇要建置的版本（`both` / `lite` / `full`）並勾選 `create_release`，等待約 5～10 分鐘即可在 **Releases** 頁面下載成品。

---

## 授權與致謝

- 本專案所有核心功能與原始碼版權歸原作者 **[Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)** 所有，並依循原專案 [LICENSE](LICENSE) 授權條款。
- 本倉庫僅負責提供 Windows 11 ARM64 原生移植修補與自動化建置產物。
