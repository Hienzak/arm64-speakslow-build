# Windows 11 ARM64 補丁紀錄：SpeakSlow（聲聲慢）

> 🌐 語言：**繁體中文** ｜ [English](ARM64_PATCH_LOG.md)

本表列出相較上游 `Jeffrey0117/SpeakSlow v1.0.41` 所做的所有最小侵入修補：

| 編號 | 修改 / 新增檔案 | 解決的 ARM64 阻斷點 | 可否回饋上游 | 修補內容摘要 |
| :--- | :--- | :--- | :---: | :--- |
| **P1** | `requirements.txt` | `opencc==1.4.2` 缺少 PyPI `win_arm64` wheel | 是 | 以 PEP 508 環境標記在 `win32` + `ARM64` 自動改裝純 Python `opencc-python-reimplemented==0.1.7`，其餘平台維持 `opencc==1.4.2`。 |
| **P2** | `src/helpers/updateManager.js` | 上游 `latest.yml` 僅提供 x64，會把 ARM64 原生版背景覆寫回 x64 | 是 | 當 `process.platform === "win32" && process.arch === "arm64"` 時停用上游自動更新並寫入說明日誌。 |
| **P3** | `scripts/after-pack-prune-prebuilds.cjs` | `better-sqlite3` 與 `uiohook-napi` 同時包含多平台 `.node`，會殘留 `win32-x64` 二進位 | 是 | 新增 `electron-builder` `afterPack` hook，打包 Windows ARM64 時自動刪除所有非 `win32-arm64` prebuilds 與非 `0xAA64` PE `.node` 檔。 |
| **P4** | `electron-builder.win-arm64.json`<br>`electron-builder.win-arm64-lite.json`<br>`package.json` | 原本 Windows 打包設定缺少 ARM64 目標與專屬產物命名 | 是 | 新增 Windows ARM64 完整版（`SpeakSlow-Setup-arm64.exe`）與輕量版（`SpeakSlow-Setup-arm64-lite.exe`）設定（`publish: null`、解包 `uiohook-napi` 與 `power_qos.py`），並在 `package.json` 加入 `dist:win:arm64` 與 `build:win:arm64:lite` 指令。 |
| **P5** | `scripts/build-backend.mjs` | 在 ARM64 主機若誤開 x64 Python 跑 PyInstaller，會靜默打包出 x64 模擬後端 | 是 | 打包前印出 Python 實際架構；當設定 `SPEAKSLOW_REQUIRE_ARM64=1` 且 Python 非 `ARM64` 時立刻中止。 |
| **P6** | `.github/workflows/build-windows-arm64.yml`<br>`scripts/verify_arm64_pe.py` | 缺少自動化 `windows-11-arm` 雲端建置與 PE 檔頭硬驗證 | 是 | 新增 GitHub Actions `windows-11-arm` 原生建置管線，自動跑單元測試、後端與整包應用程式 100% `0xAA64` PE 驗證，並發佈 Full / Lite 兩個安裝檔至 Releases。 |
| **P7** | `build/installer.nsh`<br>`electron-builder.win-arm64*.json` | `.gitignore` 忽略 `build/` 導致 NSIS 找不到 `installer.nsh`，以及 NSIS 預設攜帶非必要 `elevate.exe` | 是 | 將 `build/installer.nsh` 納入版本控制，並在兩個 ARM64 NSIS 設定檔加入 `"packElevateHelper": false`，避免在 `perMachine: false` 模式下打包額外輔助執行檔。 |
