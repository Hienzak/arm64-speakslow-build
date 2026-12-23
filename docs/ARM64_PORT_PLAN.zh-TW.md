# SpeakSlow Windows ARM64 移植筆記

> 語言：**繁體中文** ｜ [English](ARM64_PORT_PLAN.md)

這份版本是拿 [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow) 的 `v1.0.41` 來改的。原版在 Windows 上只出 x64，這裡的目標是讓它在 Windows 11 ARM64（像 Surface Pro 12 / Snapdragon X 系列）直接跑原生 ARM64，不透過 Prism 模擬。

## 為什麼其實不難搬？

實際把依賴套件一個一個查過之後，發現核心元件幾乎都已經有官方 Windows ARM64 版了：

- **前端與桌面殼**：Electron 45、Vite、Tailwind v4 的原生建置工具都有 `win32-arm64` 版。
- **Node 原生模組**：`better-sqlite3`（存歷史紀錄）和 `uiohook-napi`（全域熱鍵）的套件裡都已經內附 `win32-arm64.node`。
- **Python 語音後端**：`sherpa-onnx`、`numpy`、`edge-tts`（含 `aiohttp` 相關套件）和 `pyinstaller` 在 PyPI 上都有現成的 `win_arm64` wheel；另外 `v1.0.41-arm64.4` 加入的離線熱詞拼音套件 `pypinyin==0.56.0` 為純 Python wheel（無編譯風險），`SenseVoiceSmall` 也直接由 `sherpa-onnx==2.0.1` 原生支援。
- **系統呼叫**：`clipboard.js` 和 `power_qos.py` 呼叫的都是標準 Win32 API，架構無關，不用改。

**唯一缺 Windows ARM64 預編譯檔的套件只有 `opencc==1.4.2`**。

## 實際碰到的 4 個問題跟解法

1. **`opencc` 在 PyPI 上沒有 `win_arm64` wheel**
   原程式只用它做簡轉繁（`s2tw`）跟繁轉簡（`tw2s`）。直接在 `requirements.txt` 加上平台條件：只有在 Windows ARM64 時改裝純 Python 版的 `opencc-python-reimplemented==0.1.7`。好處是完全不用裝 C++ 編譯器，而且寫法相容，`text_processing.py` 一行都不用動。

2. **原版自動更新會把 ARM64 覆寫回 x64**
   SpeakSlow 啟動 15 秒後會去讀上游的 `latest.yml`，但上游目前只放 x64 安裝檔。如果不擋掉，ARM64 版裝好沒多久就會被背景「更新」回 x64 模擬版。所以直接在 `updateManager.js` 判斷是 Windows ARM64 就跳過自動更新。

3. **打包時會混進別平台的 `.node` 檔**
   `better-sqlite3` 和 `uiohook-napi` 把 Mac、Linux、Windows x64 的原生檔全部包在同一個資料夾裡。加了一個打包後腳本（`afterPack`），把不是 `win32-arm64` 的檔案都清掉，順便把用不到的 NSIS `elevate.exe` 關掉。

4. **避免不小心打出假的 ARM64（混到 x64 檔案）**
   PyInstaller 不能跨架構打包，如果誤開到 x64 的 Python 就會默默打出 x64 版本。這裡直接用 GitHub Actions 的 `windows-11-arm` 雲端機器編譯，打包完還會自動跑 `verify_arm64_pe.py` 掃過每一個 `.exe / .dll / .pyd / .node`，確認全部都是原生 ARM64（`0xAA64`）才發佈。

## 建置環境需求

- 原生 Windows ARM64 的 Python 3.12（3.11～3.14 皆可）
- 原生 Windows ARM64 的 Node.js 22 LTS
- **不需要**安裝 Visual Studio C++ Build Tools 或 CMake（`npm ci --ignore-scripts` 直接用現成的 `win32-arm64` prebuild）。
