<div align="center">

<br/>

<img src="assets/icon.png" width="110" alt="聲聲慢 Windows ARM64 原生版">

# 聲聲慢 (SpeakSlow) — Windows 11 ARM64 原生版

給 Windows 11 ARM64（Surface Pro 12 / Snapdragon X 系列等筆電）用的原生離線中文語音輸入工具。

![Arch](https://img.shields.io/badge/Windows-ARM64%20Native%20(0xAA64)-0078D6)
![Base](https://img.shields.io/badge/Upstream-SpeakSlow%20v1.0.41-green)
![Version](https://img.shields.io/badge/ARM64%20Release-v1.0.41--arm64.9-blue)
![ASR](https://img.shields.io/badge/ASR-Paraformer%20%2B%20SenseVoice-orange)
![License](https://img.shields.io/badge/License-Apache--2.0-lightgrey)

</div>

---

## 這是什麼？

這份專案改自 [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)（`v1.0.41`）。原版 Windows 安裝檔只有 x64，跑在 ARM 筆電上要靠 Prism 模擬；這裡把整個程式和底下的 `sherpa-onnx` 語音後端改成**純原生 ARM64（`0xAA64`）**，由 GitHub Actions 的 `windows-11-arm` 機器編譯打包。

用法跟原版一樣：按住或按一下熱鍵（預設**右 Alt / 右 Ctrl**）講話，辨識完直接貼到游標位置，全程本機離線。

---

## 下載安裝檔

直接到 **[Releases 頁面](https://github.com/Hienzak/arm64-speakslow-build/releases)** 下載最新版 **`v1.0.41-arm64.9`**：

| 版本 | 檔名 | 適用對象與說明 |
| :--- | :--- | :--- |
| **輕量版 (Lite)** | `SpeakSlow-Setup-arm64-lite.exe`（約 168 MB） | **已裝過舊版完整版想升級的人（推薦）**——安裝程式會自動把舊模型搬到 `%APPDATA%\SpeakSlow\models\poc-sherpa` 保留，啟動後只在背景補抓新增模型，不用重抓整包 |
| **完整離線版** | `SpeakSlow-Setup-arm64.exe`（約 1.33 GB） | **全新安裝**——已內建全部中文語音、中英雙語（`SenseVoiceSmall`）與標點模型，裝完即可離線使用 |

### 怎麼確認真的跑在原生 ARM64？
1. 雙擊安裝（如果 Windows SmartScreen 跳藍窗，點「其他資訊」→「仍要執行」）。
2. 打開「工作管理員」→「詳細資料」→ 在欄位標題按右鍵勾選「**架構**」。
3. 確認 `SpeakSlow.exe` 跟 `sherpa_server.exe` 兩個進程都是 **`ARM64`** 就對了。

---

## 跟原版 `v1.0.41` 差在哪？

### Windows ARM64 原生相容改動
1. **簡繁轉換改用純 Python 版**：`opencc==1.4.2` 在 PyPI 上沒有 `win_arm64` 預編譯檔，因此在 Windows ARM64 改裝寫法相容的 `opencc-python-reimplemented==0.1.7`（其他系統照舊）。
2. **關掉 ARM64 的自動更新**：上游的自動更新只會抓 x64 安裝檔，不關掉的話裝完沒多久就會被蓋回 x64 模擬版。
3. **清掉別平台的 `.node` 原生檔**：打包時透過 `afterPack` 刪掉 `better-sqlite3` 與 `uiohook-napi` 裡的 x64 / Mac / Linux `.node`，並關掉用不到的 NSIS `elevate.exe`。
4. **獨立 ARM64 打包與 PE 檔頭驗證**：全程在 `windows-11-arm` 編譯，每次打包完都跑 `verify_arm64_pe.py` 掃過全部 `.exe / .dll / .pyd / .node`，確認 100% 都是 `ARM64 (0xAA64)` 才發佈。

### 實機使用後補上的功能與修正
5. **整合「個人詞庫」與人名辨識流水線（`v1.0.41-arm64.4` → `arm64.9`）**：將原本拆成兩頁的「熱詞」與「字典」合併為單一**「個人詞庫」**（無損遷移舊資料、支援快速修改卡一鍵 `+ 記進詞庫`），移除前端 `zh-TW` 下會把一簡多繁人名（`郁→鬱`、`杰→傑`、`范→範`）改壞的二次 `opencc-js` 轉換，在 AI 潤飾後最後一關強制鎖定詞庫，並將麥克風 48kHz→16kHz 升級為 WebAudio / FIR 抗混疊重採樣。
6. **新增中英雙語模型 `SenseVoiceSmall`（`v1.0.41-arm64.4`）**：設定頁「效能模式」新增 **`中英雙語（SenseVoice）`**（預設仍維持原本 `標準（Paraformer 純中文）`，可隨時切換對比）；走 SenseVoice 時自動跳過 `ct-transformer` 標點，模型缺檔會自動退回 Paraformer 並在背景補抓。
7. **裝過完整版後，往後升級只裝輕量版（`v1.0.41-arm64.3`）**：NSIS 安裝腳本清空舊目錄前會自動把舊完整版的 `poc-sherpa` 模型備份到 `%APPDATA%\SpeakSlow\models\poc-sherpa`，以後更新下載 168 MB 輕量版即可。
8. **修正右下角迷你浮窗無法放大（`v1.0.41-arm64.2`）**：右側「放大（⤢）」與「隱藏（×）」鈕常駐可見（滑鼠與 Surface 觸控都點得到），展開時自動夾回螢幕範圍，點系統匣左鍵也可直接展開主視窗。
9. **徹底移除線上排行榜與登入功能（`v1.0.41-arm64.6`）**：拔除 `statsReporter`、`loginFlow`、相關 IPC 與設定頁排行榜區塊，保持純粹本機離線工具（本機歷史紀錄不受影響）。

---

## 版本更新紀錄

所有版本皆以獨立 tag 與獨立 Release 保留，不會覆蓋舊版，隨時可重裝舊版回退：

| 版本 | 重點更新 | 詳細說明 |
| :--- | :--- | :--- |
| **`v1.0.41-arm64.9`** | 修復前端二次 `opencc-js` 把一簡多繁人名（`郁→鬱`、`杰→傑`）洗壞的問題並鎖定 AI 潤飾後最後一關；麥克風 48kHz→16kHz 升級抗混疊重採樣；合併「熱詞」與「字典」為單一「個人詞庫」並支援快速修改卡一鍵學習 | [更新說明](docs/release-notes/v1.0.41-arm64.9.md) |
| **`v1.0.41-arm64.8`** | 強化中文人名與離線熱詞：內建台灣模糊音與姓氏／人名異音、讓強度拉桿（1.0～3.0）正式控制離線三檔容錯（強烈檔支援 `ü↔i` 等高近音修正）並持久化存檔、新增 `正字=錯字` 別名語法與疊字人名保護、補齊串流熱詞轉換 | [更新說明](docs/release-notes/v1.0.41-arm64.8.md) |
| **`v1.0.41-arm64.7`** | 根治 Windows 下載模型遇 GitHub 302 轉址導致 `tar: Failed to open` 的刪檔競態錯誤；修正 NSIS 因 `SetShellVarContext all` 把模型備份到 `C:\ProgramData` 的問題並加入自動救援與 `CopyFiles` 保底 | [更新說明](docs/release-notes/v1.0.41-arm64.7.md) |
| **`v1.0.41-arm64.6`** | 徹底移除線上使用統計與排行榜登入功能（刪除上傳器、OAuth 登入流程、IPC 與設定頁卡片，保持純本機工具） | [更新說明](docs/release-notes/v1.0.41-arm64.6.md) |
| **`v1.0.41-arm64.5`** | 補齊對應 UI：設定頁新增 SenseVoice 即時狀態／下載進度／一鍵下載與自動分行提示、更名「語音辨識模型」、修正熱詞頁說明與強度拉桿標示、歷史紀錄新增 SenseVoice 中英雙語重辨按鈕 | [更新說明](docs/release-notes/v1.0.41-arm64.5.md) |
| **`v1.0.41-arm64.4`** | 新增離線模式熱詞後處理（`pypinyin`）、接入 `SenseVoiceSmall` 中英雙語離線模型與背景自動補抓、逐模型尋檔不互搶、熱詞上限放寬到 32 字元 | [更新說明](docs/release-notes/v1.0.41-arm64.4.md) |
| **`v1.0.41-arm64.3`** | 輕量版覆蓋更新舊完整版時自動保留原本 1 GB 模型至 AppData、CI 自動帶入完整繁中 Release 說明 | [更新說明](docs/release-notes/v1.0.41-arm64.3.md) |
| **`v1.0.41-arm64.2`** | 修正右下角迷你浮窗按鈕被拖曳區藏住無法放大、展開掉出螢幕外與系統匣左鍵不展開問題 | [更新說明](docs/release-notes/v1.0.41-arm64.2.md) |
| **`v1.0.41-arm64.1`** | 首版 Windows 11 ARM64（`0xAA64`）原生建置與 PE 驗證發佈 | [更新說明](docs/release-notes/v1.0.41-arm64.1.md) |

詳細筆記跟每一筆改動可以看這裡：
- 移植筆記：[繁體中文](docs/ARM64_PORT_PLAN.zh-TW.md) ｜ [English](docs/ARM64_PORT_PLAN.md)
- 修改紀錄：[繁體中文](docs/ARM64_PATCH_LOG.zh-TW.md) ｜ [English](docs/ARM64_PATCH_LOG.md)

---

## 手動重跑打包

1. 到這個 repo 的 **Actions** 分頁。
2. 點左側 **Build Windows ARM64 (Native NSIS Installer)** → 右邊按 **Run workflow**。
3. 選要打 `both`（兩個都打）、`lite` 或 `full`，等跑完就可以到 **Releases** 下載。

---

## 授權

原程式與功能皆歸原作者 **[Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)** 所有，授權比照原專案的 [LICENSE](LICENSE)。這個 repo 只放 Windows ARM64 的相容修改與打包成品。
