# Windows ARM64 修改紀錄

> 語言：**繁體中文** ｜ [English](ARM64_PATCH_LOG.md)

基於 `Jeffrey0117/SpeakSlow v1.0.41`，為了讓 Windows ARM64 能乾淨打包並原生執行，總共改了下面 14 個地方：

| 編號 | 改動檔案 | 為什麼要改 | 實際做了什麼 |
| :--- | :--- | :--- | :--- |
| P1 | `requirements.txt` | `opencc==1.4.2` 沒有 Windows ARM64 預編譯檔，裝不起來 | 加上平台條件，Windows ARM64 改裝純 Python 的 `opencc-python-reimplemented==0.1.7`，其他系統照舊 |
| P2 | `src/helpers/updateManager.js` | 上游只有 x64 安裝檔，開著自動更新會把原生 ARM64 蓋回 x64 | 偵測到 `win32` + `arm64` 時直接跳過自動更新並留一行 log |
| P3 | `scripts/after-pack-prune-prebuilds.cjs` | `better-sqlite3` 和 `uiohook-napi` 會順便把 x64 / Mac / Linux 的 `.node` 包進來 | 加一個 `afterPack` 腳本，打包完自動刪掉非 `win32-arm64` 的檔案 |
| P4 | `electron-builder.win-arm64.json`<br>`electron-builder.win-arm64-lite.json`<br>`package.json` | 原版沒有 Windows ARM64 的打包設定 | 新增完整版（`SpeakSlow-Setup-arm64.exe`）和輕量版（`SpeakSlow-Setup-arm64-lite.exe`）的設定與 npm 指令，不動原本的 x64 設定 |
| P5 | `scripts/build-backend.mjs` | 怕誤用到 x64 Python 跑 PyInstaller，默默打出 x64 後端 | 打包前先印出 Python 架構；有設定 `SPEAKSLOW_REQUIRE_ARM64=1` 但不是 ARM64 就直接報錯停掉 |
| P6 | `.github/workflows/build-windows-arm64.yml`<br>`scripts/verify_arm64_pe.py` | 需要自動在 ARM64 環境打包，並確保裡面沒混到 x64 檔案 | 新增 `windows-11-arm` 自動建置流程，打包完自動掃過所有執行檔的 PE 檔頭，全部確認是 `0xAA64` 才發佈到 Releases |
| P7 | `build/installer.nsh`<br>`electron-builder.win-arm64*.json` | `.gitignore` 原本把 `build/` 忽略掉導致 NSIS 找不到安裝腳本；另外 `elevate.exe` 用不到 | 強制把 `build/installer.nsh` 加進 git，並在 NSIS 設定加上 `packElevateHelper: false` |
| P8 | `src/App.jsx`<br>`src/helpers/windowManager.js`<br>`src/helpers/tray.js` | 縮成右下角迷你浮窗後，放大鈕藏在 `drag` 區域與 `group-hover` 底下點不到；重開後展開也容易跑出螢幕外；點系統匣左鍵不會展開 | 改成只讓左側文字區拖曳、右側放大與隱藏鈕常駐顯示；展開時自動還原並把座標夾回螢幕範圍；點系統匣左鍵若在迷你或最小化狀態就直接展開主視窗 |
| P9 | `build/installer.nsh`<br>`.github/workflows/build-windows-arm64.yml`<br>`docs/RELEASE_NOTES.md` | 曾裝過完整版的人直接用輕量版更新時，NSIS 清空舊安裝目錄會把裡面的 1 GB 模型刪掉；CI 發佈的 Release 說明太簡略 | 安裝程式清空舊目錄前，先用 `robocopy` 把原本的 `poc-sherpa` 模型保留到 `%APPDATA%\SpeakSlow\models\poc-sherpa`，以後更新直接裝輕量版免重抓；CI 發佈改讀 `docs/RELEASE_NOTES.md` 自動填寫完整中文更新說明 |
| P10 | `requirements.txt`<br>`scripts/build-backend.mjs`<br>`text_processing.py`<br>`sherpa_server.py`<br>`src/components/HotwordsManager.jsx`<br>`test/test_offline_hotwords.py` | 離線辨識（Paraformer / SenseVoice）原本不支援 `hotwords_file`，設定頁加的熱詞平常根本沒生效；熱詞上限 10 字元也擋掉較長的英文詞 | 加上純 Python `pypinyin==0.56.0`，在繁簡轉換後用使用者自己的 `hotwords.txt` 做後處理（3 字以上無聲調拼音、2 字帶聲調防誤改、英文自動修正大小寫與被拆開的空白，平均 <1 ms）；熱詞上限放寬到 32 字元並補上單元測試 |
| P11 | `sherpa_server.py`<br>`src/helpers/sherpaManager.js`<br>`src/settings.jsx`<br>`src/i18n/*.js`<br>`download_all_models.py`<br>`electron-builder.win-arm64.json`<br>`test/core-model-specs.test.js` | 預設 Paraformer 偏純中文、中英夾雜容易掉字；另外模型分放在安裝目錄與 AppData 時原本會互相遮蔽，舊版升級也不會自動補抓新模型 | 接入 `SenseVoiceSmall`（`language="auto"`、`use_itn=True`，自動跳過 `ct-transformer` 標點與 `_apply_pause_breaks`，缺檔退回 Paraformer）；改為逐個模型找路徑，啟動後在背景自動補抓 SenseVoice 模型；設定頁新增「中英雙語（SenseVoice）」選項（預設仍維持 `standard`） |
| P12 | `src/helpers/sherpaManager.js`<br>`src/helpers/ipc/transcription.js`<br>`preload.js`<br>`src/settings.jsx`<br>`src/components/HotwordsManager.jsx`<br>`src/components/HistoryView.jsx`<br>`src/i18n/*.js`<br>`test/core-model-specs.test.js` | 設定頁看不到 SenseVoice 模型下載狀態與進度、熱詞頁說明仍寫舊版 2-10 字且未註明強度拉桿只給串流用、歷史紀錄沒辦法直接用 SenseVoice 重辨比對 | 補上 SenseVoice 模型檢查與下載進度 IPC，在設定頁顯示就緒／百分比進度／「立即下載」鈕（切換時缺檔自動開抓）；「效能模式」改名「語音辨識模型」並補上自動分行模式提示；修正熱詞頁說明與拉桿標示；歷史紀錄加上「中英雙語重辨（SenseVoice）」按鈕 |
| P13 | `main.js`<br>`preload.js`<br>`src/helpers/ipcHandlers.js`<br>`src/helpers/ipc/window.js`<br>`src/settings.jsx`<br>`src/i18n/*.js`<br>刪除 `statsReporter.js`、`loginFlow.js`、`stats-payload.test.js` | 不需要線上排行榜與帳號登入功能，想維持純本機工具 | 徹底移除線上排行榜登入流程、定時統計上傳器、相關 IPC 與設定頁區塊（零外連統計程式碼殘留；本機歷史紀錄照常運作） |
| P14 | `src/helpers/sherpaManager.js`<br>`build/installer.nsh`<br>`test/download-redirect.test.js` | Windows 線上抓模型遇 GitHub 302 轉址會因非同步 `unlink` 把剛載完的 `.tar.bz2` 刪掉導致 `tar: Failed to open`；NSIS 在 `SetShellVarContext all` 下 `$APPDATA` 會變成 `C:\ProgramData`，導致備份的模型 SpeakSlow 讀不到 | `downloadFile` 改成收到 HTTP 200 才建檔、等檔案完全關閉並檢查完整度，徹底消滅 Windows 刪檔競態；`installer.nsh` 改用 `ReadEnvStr` + `${INSTALL_REGISTRY_KEY}\InstallLocation` 尋址，新增 `ProgramData` 救援路徑與 NSIS `CopyFiles` 保底；加上回歸測試 |
| P15 | `text_processing.py`<br>`sherpa_server.py`<br>`src/helpers/sherpaManager.js`<br>`src/components/HotwordsManager.jsx`<br>`src/i18n/{zh-TW,zh-CN,en}.js`<br>`test/test_offline_hotwords.py` | 離線熱詞在人名場景命中率差：不支援台灣模糊音（平捲舌／前後鼻音）與兩岸異音（如 `柏 bo/bai`）、2 字名鎖死精準聲調、強度拉桿在離線沒生效也不會存檔、疊字名會被去口吃砍成 2 字、串流熱詞缺繁轉簡加空格 | 重寫熱詞比對引擎支援台灣模糊音與常見姓氏／人名補音，將強度拉桿（1.0～3.0）正式接上離線三檔容錯（強烈檔支援 `ü↔i` 等高近音對與 3 字名 1 字容錯）並存檔至 `hotwords_config.json`（預設 2.0）；新增 `正字=錯字1,錯字2` 別名語法；保護熱詞疊字名；補齊串流格式轉換與後處理；更新 UI 即時分級說明與 3 語系文案 |
