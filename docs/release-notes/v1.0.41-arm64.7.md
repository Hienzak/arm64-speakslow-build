## SpeakSlow Windows 11 ARM64 原生版 — `v1.0.41-arm64.7`

基於上游 [Jeffrey0117/SpeakSlow `v1.0.41`](https://github.com/Jeffrey0117/SpeakSlow)，在 GitHub Actions 官方 `windows-11-arm` 機器原生編譯，所有執行檔皆通過 `verify_arm64_pe.py` 確認為 100% 原生 `ARM64 (0xAA64)`，不經由 Prism x64 模擬。

---

### 本版重要修復（`v1.0.41-arm64.7`）

1. **根治 Windows 模型下載爆 `tar: Error opening archive: Failed to open '...tar.bz2'` 的問題**
   - **原因**：原本 `sherpaManager.js` 的 `downloadFile()` 在送出請求前就先開寫檔串流；GitHub Releases 一定會先回傳 `302` 轉址，舊程式碼在收到 `302` 時非同步 `close + unlink` 同一個檔名又立刻遞迴開啟寫檔，在 Windows NTFS 會把該檔標記為待刪除——載完關檔的瞬間壓縮檔就被系統刪掉，下一行 `tar` 打開就直接報 `Failed to open`。
   - **修法**：改成收到 **HTTP 200** 才建立檔案串流、等待 `close` 確保 Windows 完全釋放檔案控制碼，並比對 `content-length` 防止截斷殘檔（同時修復 Paraformer、SenseVoice、標點與串流所有模型下載）。
2. **修正 NSIS 保留舊完整版模型被 `SetShellVarContext all` 送到 `C:\ProgramData` 的問題（`build/installer.nsh`）**
   - **原因**：`electron-builder` 在管理員或全系統模式下，`initMultiUser` 會切到 `SetShellVarContext all`，導致 NSIS 內建的 `$APPDATA` 變成 `C:\ProgramData`；舊版 `arm64.3`～`.6` 把舊完整版模型備份進了 `C:\ProgramData\SpeakSlow\models\poc-sherpa`，但 SpeakSlow 啟動時只看使用者的 `%APPDATA%\speakslow\models\poc-sherpa`，結果還是要重抓。
   - **修法**：改用 `ReadEnvStr` 直接讀取環境變數 `APPDATA` / `LOCALAPPDATA` / `ProgramData`，依序檢查 HKCU/HKLM `${INSTALL_REGISTRY_KEY}\InstallLocation`、`$INSTDIR`、單人與全系統安裝目錄，**並加入 `C:\ProgramData\SpeakSlow\models\poc-sherpa` 自動救援路徑**（若之前誤備份在該處會自動救回 `%APPDATA%\speakslow\models\poc-sherpa`），同時補上 `sherpa_server.exe` 清進程與 NSIS 原生 `CopyFiles` 保底。

---

### 先前版本已包含的改動（全部沿用）
- **`v1.0.41-arm64.6`**：徹底移除線上排行榜與帳號登入功能（刪除 `statsReporter`、`loginFlow`、相關 IPC 與設定頁區塊，維持純本機離線工具）。
- **`v1.0.41-arm64.5`**：設定頁「語音辨識模型」加入 SenseVoice 即時狀態／進度條／一鍵下載與自動分行提示、修正熱詞頁說明與強度拉桿（僅串流模式）標示、歷史紀錄頁新增「中英雙語重辨（SenseVoice）」按鈕。
- **`v1.0.41-arm64.4`**：離線模式熱詞後處理（`pypinyin==0.56.0`，平均 < 1 ms）、接入 `SenseVoiceSmall` 中英雙語離線模型（`language="auto"`、`use_itn=True`）、逐模型尋檔與背景自動補下載。
- **`v1.0.41-arm64.3`**：舊完整版覆蓋安裝輕量版更新時自動保留模型至 AppData。
- **`v1.0.41-arm64.2`**：修正右下角迷你浮窗無法放大、展開夾回螢幕邊界與系統匣左鍵展開。
- **`v1.0.41-arm64.1`**：Windows 11 ARM64 原生移植基礎（純 Python `opencc-python-reimplemented`、停用上游 x64 自動更新、剔除非 ARM64 `.node`）。

---

### 我該下載哪一個安裝檔？

| 安裝檔 | 大小 | 適用對象 |
| :--- | :---: | :--- |
| **`SpeakSlow-Setup-arm64-lite.exe`** | 約 170 MB | **升級或線上自動補抓模型**（本版已徹底修好 Windows 下載解壓錯誤；若舊完整版模型還在也會自動備份沿用） |
| **`SpeakSlow-Setup-arm64.exe`** | 約 1.33 GB | **一次離線裝好全部模型**（內建 Paraformer + SenseVoiceSmall + 標點 + VAD，裝完直接用免等下載） |

---

### 備註
- 本版本與先前發佈的 `v1.0.41-arm64.1`～`.6` 各自獨立保留，隨時可重新安裝舊版回退。
