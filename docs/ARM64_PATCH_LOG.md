# Patch Log: SpeakSlow (聲聲慢)

> 🌐 Language: **English / Bilingual** | [繁體中文](ARM64_PATCH_LOG.zh-TW.md)

| ID | File(s) | Blocker Fixed | Upstreamable? | Summary |
| :--- | :--- | :--- | :---: | :--- |
| P1 | `requirements.txt` | `opencc==1.4.2` 缺少 PyPI `win_arm64` wheel | Yes | 以 PEP 508 環境標記在 `win32` + `ARM64` 改裝純 Python `opencc-python-reimplemented==0.1.7`，其餘平台維持 `opencc==1.4.2`。 |
| P2 | `src/helpers/updateManager.js` | 上游 `latest.yml` 僅含 x64，會把 ARM64 原生版自動覆寫回 x64 | Yes | 在 `process.platform === "win32" && process.arch === "arm64"` 時略過上游 x64 自動更新並記錄日誌。 |
| P3 | `scripts/after-pack-prune-prebuilds.cjs` | `better-sqlite3` / `uiohook-napi` 同時攜帶多平台 `.node`，會殘留 `win32-x64` 二進位 | Yes | 新增 `electron-builder` `afterPack` hook，打包 Windows ARM64 時剔除非 `win32-arm64` 的 prebuilds 與非 `0xAA64` `.node`。 |
| P4 | `electron-builder.win-arm64.json`, `electron-builder.win-arm64-lite.json`, `package.json` | 原本 Windows 打包設定無 ARM64 目標與專屬產物檔名 | Yes | 新增 Windows ARM64 完整版與 Lite 版打包設定（產出 `SpeakSlow-Setup-arm64.exe` / `SpeakSlow-Setup-arm64-lite.exe`、`publish: null`、解包 `uiohook-napi` 與 `power_qos.py`），並在 `package.json` 加入 `dist:win:arm64` 與 `build:win:arm64:lite`。 |
| P5 | `scripts/build-backend.mjs` | 在 ARM64 主機若誤用 x64 Python 跑 PyInstaller 會靜默打包出 x64 後端 | Yes | 打包前印出 Python 架構；當設定 `SPEAKSLOW_REQUIRE_ARM64=1` 且 Python 非 `ARM64` 時立刻中止。 |
| P6 | `.github/workflows/build-windows-arm64.yml`, `scripts/verify_arm64_pe.py` | 缺少 GitHub Actions `windows-11-arm` 雲端原生編譯與 PE 驗證管線 | Yes | 新增 `windows-11-arm` 雲端打包 workflow（支援手動觸發產出 Full / Lite ARM64 安裝檔、內建 `verify_arm64_pe.py` 100% `0xAA64` 硬驗證、並自動上傳至 Release 與 Artifacts）。 |
| P7 | `build/installer.nsh`, `electron-builder.win-arm64*.json` | `.gitignore` 忽略 `build/` 且 NSIS 預設攜帶非必要 `elevate.exe` | Yes | 強制納入 `build/installer.nsh` 並設定 `"packElevateHelper": false`，確保 NSIS 打包順利且 `win-arm64-unpacked` 維持純淨原生 ARM64。 |
