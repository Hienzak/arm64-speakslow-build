# SpeakSlow Windows ARM64 移植筆記

> 語言：**繁體中文** ｜ [English](ARM64_PORT_PLAN.md)
> 最後更新：2026-12-31（對應 `v1.0.41-arm64.9`）

這份筆記記錄把 [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)（`v1.0.41`）搬到 Windows 11 ARM64（Surface Pro 12 / Snapdragon X 系列）的實際過程、遇到的問題跟解法，方便日後維護或回頭查為什麼當初要這樣改。

## 為什麼其實不難搬？

把依賴套件一個一個查過後，核心元件幾乎都已經有官方 Windows ARM64 版了：

- **桌面殼與前端建置**：Electron 45、Vite、Tailwind v4 的原生工具都有 `win32-arm64` 版。
- **Node 原生模組**：`better-sqlite3`（歷史紀錄與設定資料庫）和 `uiohook-napi`（全域熱鍵）套件裡已內附 `win32-arm64.node`。
- **Python 語音後端**：`sherpa-onnx==2.0.1`、`numpy==2.3.5`、`edge-tts==7.3.1`（含 `aiohttp` 相關套件）和 `pyinstaller==6.22.3` 在 PyPI 上都有現成的 `win_arm64` wheel；後來加的 `pypinyin==0.56.0` 是純 Python wheel，不用編譯。
- **系統呼叫**：`clipboard.js` 和 `power_qos.py` 呼叫的都是標準 Win32 API，不挑架構。

**唯一缺 Windows ARM64 預編譯檔的套件只有 `opencc==1.4.2`。**

---

## 一、基礎移植遇到的 4 個問題（`v1.0.41-arm64.1`）

1. **`opencc==1.4.2` 沒有 `win_arm64` wheel**
   原程式只拿它做簡轉繁（`s2tw`）跟繁轉簡（`tw2s`）。直接在 `requirements.txt` 加平台條件：Windows ARM64 改裝純 Python 的 `opencc-python-reimplemented==0.1.7`，其他系統不動。不用裝 C++ 編譯器，寫法也直接相容。
2. **原版自動更新會蓋回 x64 版**
   SpeakSlow 啟動後會讀上游 `latest.yml`，但上游目前只有 x64 安裝檔。所以在 `updateManager.js` 判斷是 `win32` + `arm64` 就直接跳過自動更新。
3. **打包會混進別平台的 `.node` 檔**
   `better-sqlite3` 和 `uiohook-napi` 把 Mac、Linux、x64 的原生檔包在同一個套件裡。加了一個 `afterPack` 腳本（`scripts/after-pack-prune-prebuilds.cjs`），只留下 `win32-arm64`，同時關掉用不到的 NSIS `elevate.exe`（`packElevateHelper: false`）。
4. **避免誤打出假 ARM64 版，以及 CI 發佈流程**
   PyInstaller 不能跨架構打包，誤用到 x64 Python 會默默打出 x64 後端。改由 GitHub Actions `windows-11-arm` 原生建置，每次打包完都跑 `scripts/verify_arm64_pe.py` 掃過全部 `.exe / .dll / .pyd / .node` 確認都是 `ARM64 (0xAA64)`；另外把上傳 Release 拆成獨立的 `ubuntu-latest` job（避開 `windows-11-arm` 上 `gh release create` 曾經出錯的問題）。

---

## 二、實機使用後陸續解掉的問題（`v1.0.41-arm64.2` ～ `.9`）

5. **縮小成右下角小浮窗後按不到放大鈕（`arm64.2`）**
   原本整個小浮窗都掛了 `WebkitAppRegion: 'drag'`，把右側按鈕的點擊事件吃掉，而且按鈕平時被藏起來。改成只有左側文字區能拖曳、右側放大／隱藏鈕常駐顯示；展開時把視窗座標夾回螢幕範圍內，系統匣點左鍵也會直接展開。

6. **裝過完整版後，用輕量版更新卻把舊模型洗掉（`arm64.3` → `arm64.7`）**
   - 完整版的語音模型放在安裝目錄裡，NSIS 覆蓋安裝前會清空舊目錄，原本想在清空前用 `build/installer.nsh` 把模型備份到 `%APPDATA%\speakslow\models\poc-sherpa`。
   - 後來實測抓到坑：`electron-builder` 在管理員／全系統模式下會把 NSIS 的 `SetShellVarContext` 切到 `all`，導致 `$APPDATA` 變成 `C:\ProgramData`，模型備份到錯的地方，SpeakSlow 開起來根本找不到。
   - **解法**：`installer.nsh` 改用 `ReadEnvStr` 直接讀真實的 `APPDATA` / `LOCALAPPDATA` / `ProgramData` 環境變數，依序查 `${INSTALL_REGISTRY_KEY}\InstallLocation`、`$INSTDIR` 與預設安裝路徑；加上 `C:\ProgramData\SpeakSlow\models\poc-sherpa` 自動救援路徑、`taskkill` 先停 `sherpa_server.exe` 避免鎖檔，以及 `robocopy` 失敗時退回 NSIS `CopyFiles` 保底。

7. **Windows 線上抓模型一定爆 `tar: Failed to open '...tar.bz2'`（`arm64.7`）**
   - 原版 `sherpaManager.js` 的 `downloadFile()` 在送出請求前就先 `createWriteStream(destPath)`。但 GitHub Releases 一定會先回 `302` 轉址；舊程式收到 `302` 時非同步 `close + unlink` 同一個檔名又立刻遞迴寫同一個檔名。在 Windows NTFS 上檔案會被標記「待刪除」，下載完關檔瞬間就被系統刪掉，下一步 `tar` 就打不開。
   - **解法**：改成收到 HTTP `200` 才建檔、等 `close` 確認控制碼完全釋放，並核對 `response.complete` 和 `content-length` 防止殘檔。補了回歸測試 `test/download-redirect.test.js`。

8. **中英夾雜辨識較弱 → 接入 `SenseVoiceSmall`（`arm64.4`、`arm64.5`）**
   - 預設的 Paraformer 偏向純中文，中英夾雜容易掉字。接入 `sherpa-onnx==2.0.1` 原生支援的 `SenseVoiceSmall`（`language="auto"`、`use_itn=True`），因為已自帶標點與數字正規化，走這條路徑時跳過 `ct-transformer` 標點模型跟 `_apply_pause_breaks`。
   - 保留 `standard`（Paraformer）當預設，設定頁「語音辨識模型」可隨時切換並顯示下載進度／一鍵下載，歷史紀錄也多了「中英雙語重辨」按鈕；模型尋檔改成逐個模型獨立找路徑（AppData 優先、安裝目錄次之），避免兩個地方互相遮蔽。

9. **移除線上排行榜與帳號登入（`arm64.6`）**
   - 移除 `statsReporter.js`、`loginFlow.js`、相關 IPC 與設定頁區塊，讓這份個人版維持純本機離線工具（本機歷史紀錄不受影響）。

10. **離線模式吃不到熱詞 & 人名辨識一直翻車（`arm64.4`、`arm64.8`、`arm64.9`）**
    - **離線模型不支援 `hotwords_file`**：Paraformer 和 SenseVoice 走非自回歸解碼，不像 Zipformer 支援 `hotwords_file`。所以在 `text_processing.py` 補上純 Python `pypinyin==0.56.0` 後處理，並加入台灣國語模糊音（平捲舌、前後鼻音）、台灣常見姓氏／人名異音（排除古文冷僻音）、疊字人名保護、`正字=錯字1,錯字2` 別名語法，也把「強度拉桿（1.0～3.0）」正式接上離線三檔容錯並存檔至 `hotwords_config.json`。
    - **抓到前端二次簡轉繁把人名改壞（`arm64.9`）**：後端其實已經用 `s2tw` 轉成台灣繁體並套完詞庫，但前端 `useRecording.js` / `useStreamingRecording.js` 收到後又跑了一次 `opencc-js`（`cn -> tw`），把「一簡對多繁」的人名用字（如 `郁→鬱`、`余→餘`、`范→範`、`杰→傑`、`云→雲`、`采→採`）改錯。現在在 `zh-TW` 拿掉前端二次轉換，且把詞庫替換釘在 AI 潤飾後的**最後一關**（並自動衍生這類字的還原規則）。
    - **麥克風降頻混疊（`arm64.9`）**：原本 48kHz → 16kHz 用無濾波的線性插值，高頻雜訊會摺疊進語音頻帶。改用 Chromium WebAudio `OfflineAudioContext`（`precog` 邊錄邊算同步用 19-tap Hann-Sinc 低通 FIR 濾波，見 `src/utils/audioResample.mjs`）。
    - **合併「熱詞」與「字典」為「個人詞庫」（`arm64.9`）**：原本兩頁功能重疊且改錯不會同步給語音後端。統一收進 SQLite `vocabulary` 表（`src/helpers/vocabularyEngine.js`、`VocabularyManager.jsx`），啟動時自動無損合併舊資料並即時同步 `hotwords.txt` / `sherpa_server`；快速修改卡也加上改字自動偵測（`src/utils/correctionDiff.mjs`），提供一鍵「`+ 記進詞庫`」按鈕。

---

## 三、目前還沒做、未來可以往哪改？

- **Surface Pro 12 實機回測**：`v1.0.41-arm64.9` 已通過 CI 單元測試與三階段 `0xAA64` PE 驗證，待實際口述測試人名準確度與耗電。
- **真正解碼階段的熱詞加權**：事後拼音比對有先天上限（解碼完就丟掉聲學機率了）。若未來不開 AI 也想加強人名命中率，下一步是評估接入支援 `modified_beam_search + hotwords_file` 的離線 Zipformer / Conformer Transducer 模型。
- **把個人詞庫帶進 AI 潤飾 Prompt**：目前有開 `✨AI` 時，LLM 還不知道你的個人詞庫清單（只靠最後一關鎖定替換）。未來可把詞庫放進 Prompt，讓 AI 依語境判斷同音字是不是人名，也更容易接上本機 Ollama 離線小模型。
- **精簡舊架構**：目前後端 Python `OpenCC` 跟前端 `opencc-js`（供剪貼簿轉換與 `zh-CN` 用）並存，AI Prompt 也有兩份；模型狀態仍用前端每 3 秒輪詢，後續可改成主進程主動推播。

## 建置環境需求

- 原生 Windows ARM64 的 Python 3.12（3.11～3.14 皆可）
- 原生 Windows ARM64 的 Node.js 22 LTS
- **不需要**安裝 Visual Studio C++ Build Tools 或 CMake（`npm ci --ignore-scripts` 直接用現成的 `win32-arm64` prebuild）。
