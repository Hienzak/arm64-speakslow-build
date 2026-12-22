# Windows ARM64 修改紀錄

> 語言：**繁體中文** ｜ [English](ARM64_PATCH_LOG.md)

基於 `Jeffrey0117/SpeakSlow v1.0.41`，為了讓 Windows ARM64 能乾淨打包並原生執行，總共改了下面 9 個地方：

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
