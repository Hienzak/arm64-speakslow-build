# Windows 11 ARM64 原生移植設計計畫：SpeakSlow（聲聲慢）

> 🌐 語言：**繁體中文** ｜ [English](ARM64_PORT_PLAN.md)

---

## 1. 基本資訊
- **上游來源**：`https://github.com/Jeffrey0117/SpeakSlow`
- **基準版本**：`v1.0.41`（commit `b22f2c2`）
- **目標平台**：Windows 11 ARM64 原生執行（例如 Surface Pro 12 / Snapdragon X 系列，PE 架構 `0xAA64`，不經由 Prism x64 模擬）
- **建置方式**：GitHub Actions 官方 **`windows-11-arm`** 原生雲端機器自動建置與驗證（亦支援於 Surface Pro 12 本機直接建置）
- **可行性評級**：🟢 **GREEN（高度可行、最小侵入修補）**
- **上游 ARM64 狀態**：上游目前僅提供 macOS `arm64.dmg`，Windows 官方發佈僅在 `windows-latest`（x64）建置，尚無 Windows ARM64 相關 PR 或 Release。

---

## 2. 原生依賴相容性審計

核心語音辨識推論與 Electron 原生模組已逐一查證皆具備官方 Windows ARM64 支援：

| 層級 | 套件 / 模組 | Windows ARM64 支援狀態 | 實測查證結果 |
| :--- | :--- | :---: | :--- |
| **桌面框架** | `electron@^45.2.1` | 🟢 原生支援 | 官方提供 `win32-arm64` 執行檔 |
| **本地資料庫** | `better-sqlite3@13.0.3` | 🟢 內建 prebuild | npm 套件內建 `prebuilds/win32-arm64.node` |
| **全域熱鍵** | `uiohook-napi@1.5.5` | 🟢 內建 prebuild | npm 套件內建 `prebuilds/win32-arm64/uiohook-napi.node` |
| **前端建置鏈** | Vite 8 / Tailwind v4（`@rolldown/binding`、`@tailwindcss/oxide`、`lightningcss`） | 🟢 原生支援 | 皆有 `win32-arm64` 原生套件 |
| **Win32 互動** | `clipboard.js` / `power_qos.py` | 🟢 架構無關 | 透過標準 Win32 API（`SendInput`、`SetProcessInformation`）與 `IntPtr` 呼叫，ARM64 原生正常運作 |
| **語音辨識引擎** | `sherpa-onnx==2.0.1` | 🟢 官方 wheel | PyPI 已有 `cp311`～`cp315` 的 `win_arm64` wheel |
| **數值運算** | `numpy==2.3.5` | 🟢 官方 wheel | PyPI 已有 `cp311`～`cp314` 的 `win_arm64` wheel |
| **TTS 與網路** | `edge-tts==7.3.1` + `aiohttp` 家族 | 🟢 官方 wheel | `aiohttp`、`multidict`、`yarl`、`frozenlist`、`propcache` 皆有 `win_arm64` wheel |
| **後端打包** | `pyinstaller==6.22.3` | 🟢 官方 wheel | PyPI 已有 `py3-none-win_arm64.whl` |
| **簡繁轉換** | **`opencc==1.4.2`** | 🟡 缺 `win_arm64` wheel | **唯一原生套件缺口**，以純 Python 相容套件無痛替代（見第 3 節） |

---

## 3. 關鍵阻斷點與最小侵入解法

1. **`opencc==1.4.2` 缺少 PyPI `win_arm64` wheel（`requirements.txt`）**
   - **解法**：使用 PEP 508 環境標記，在 `sys_platform == "win32" and platform_machine == "ARM64"` 時改裝純 Python 的 `opencc-python-reimplemented==0.1.7`；其他平台（x64 Windows / macOS / Linux）維持原本的 `opencc==1.4.2`。
   - **驗證**：已實測確認 `from opencc import OpenCC`、`OpenCC('s2tw')`、`OpenCC('tw2s')`、台灣字形修正與 UTF-8 字典讀取完全相容 `text_processing.py`，且不需修改任何一行 `text_processing.py`。
2. **上游自動更新會將原生 ARM64 版靜默覆寫回 x64（`src/helpers/updateManager.js`）**
   - **問題**：上游 `latest.yml` 目前指向 x64 `SpeakSlow-Setup.exe`，若不攔截，安裝 ARM64 版啟動 15 秒後就會被 `electron-updater` 下載 x64 覆寫。
   - **解法**：當 `process.platform === "win32" && process.arch === "arm64"` 時略過上游自動更新並記錄日誌。
3. **多架構 `.node` prebuild 與非必要輔助執行檔殘留**
   - **問題**：`better-sqlite3` 與 `uiohook-napi` 同時攜帶 `win32-x64` / `darwin` / `linux` 的 `.node` 檔案；NSIS 預設也會額外複製不必要的 `elevate.exe`。
   - **解法**：新增 `scripts/after-pack-prune-prebuilds.cjs`（`afterPack` hook）於打包 Windows ARM64 時剔除所有非 `win32-arm64` / 非 `0xAA64` `.node` 檔案，並於 NSIS 設定加入 `"packElevateHelper": false`。
4. **防 Prism 污染與 PE 檔頭強制驗證**
   - **解法**：在 `scripts/build-backend.mjs` 加入 `SPEAKSLOW_REQUIRE_ARM64=1` 架構檢查，並於 CI 管線（`.github/workflows/build-windows-arm64.yml`）對 PyInstaller 後端（`sherpa_server`）與完整解包產物（`dist/win-arm64-unpacked`）強制執行 `scripts/verify_arm64_pe.py`，確認 100% 純原生 `ARM64 (0xAA64)` 才允許發佈。

---

## 4. 建置與工具鏈需求
- **原生 Windows ARM64 Python 3.12**（相容 3.11～3.14）
- **原生 Windows ARM64 Node.js 22 LTS**
- **不需安裝 Visual Studio C++ Build Tools 或 CMake**（Node 端以 `npm ci --ignore-scripts` 直接使用 `win32-arm64` prebuild，Python 端全數採用官方 `win_arm64` wheel 與純 Python 套件）。
