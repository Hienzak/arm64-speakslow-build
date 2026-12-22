## SpeakSlow Windows 11 ARM64 原生版 — `v1.0.41-arm64.3`

基於上游 [Jeffrey0117/SpeakSlow `v1.0.41`](https://github.com/Jeffrey0117/SpeakSlow)，在 GitHub Actions 官方 `windows-11-arm` 環境原生編譯，所有執行檔（Electron 主程式、`sherpa_server.exe`、ONNX Runtime、`better-sqlite3`、`uiohook-napi`）皆通過 `verify_arm64_pe.py` 確認為純原生 `ARM64 (0xAA64)`，不經由 Prism x64 模擬。

---

### 本版更新內容（`v1.0.41-arm64.3`）
- **支援「裝過完整版後，往後更新只需裝輕量版」**：
  - 在 NSIS 安裝腳本（`build/installer.nsh`）加入自動模型保留機制。
  - 若電腦先前已安裝過完整版，直接執行 168 MB 輕量版安裝檔更新時，安裝程式會先自動把舊安裝目錄內的 `poc-sherpa` 語音模型複製到 `%APPDATA%\SpeakSlow\models\poc-sherpa` 保留，再更新主程式，完全免手動搬檔、免重抓 ~1 GB 模型。
- **補齊自動發佈的 Release 說明**：CI 建置發佈時自動帶入本份繁體中文版本說明。

### 前版已包含的修復與改動（沿用至本版）
- **迷你浮窗縮小後無法放大修正（`v1.0.41-arm64.2`）**：
  - 迷你浮窗改為僅左側文字區可拖曳，右側「放大（⤢）」與「隱藏（×）」按鈕常駐可見，滑鼠與 Surface 觸控皆可直接點擊。
  - 展開回主視窗時自動還原並把視窗座標夾回螢幕工作區內，修正重開後從右下角展開會掉出螢幕外與高 DPI 跑版問題。
  - 左鍵點擊右下角系統匣圖示，若目前處於迷你浮窗或最小化狀態會直接展開回主視窗。
- **Windows ARM64 原生移植基礎（`v1.0.41-arm64.1`）**：
  - Python 簡繁轉換改用 API 相容的純 Python `opencc-python-reimplemented==0.1.7`（補齊 PyPI 缺 `win_arm64` wheel 的缺口）。
  - 停用上游 x64 自動更新，避免原生 ARM64 版被背景覆寫回 x64。
  - 打包時自動剔除 `better-sqlite3` / `uiohook-napi` 的非 ARM64 prebuild 與非必要 `elevate.exe`。

---

### 我該下載哪一個安裝檔？

| 安裝檔 | 大小 | 適用對象 |
| :--- | :---: | :--- |
| **`SpeakSlow-Setup-arm64-lite.exe`** | 約 168 MB | **已裝過舊版完整版想升級的人（自動沿用原模型）**，或想先快速下載、啟動時再抓模型的人 |
| **`SpeakSlow-Setup-arm64.exe`** | 約 1.17 GB | **全新安裝**，希望安裝完立刻離線使用全部語音模型的人 |

---

### 安裝與驗證提醒
1. 首次執行若跳出 Windows SmartScreen「Windows 已保護您的電腦」，點「**其他資訊**」→「**仍要執行**」。
2. 打開「工作管理員」→「詳細資料」頁籤（顯示「架構」欄位），確認 `SpeakSlow.exe` 與 `sherpa_server.exe` 均顯示為 **`ARM64`**。
3. 本版本與先前發佈的 `v1.0.41-arm64.1`、`v1.0.41-arm64.2` 各自獨立保留，隨時可重新安裝舊版回退。
