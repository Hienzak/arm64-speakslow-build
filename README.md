<div align="center">

<br/>

<img src="assets/icon.png" width="110" alt="聲聲慢 Windows ARM64 原生版">

# 聲聲慢 (SpeakSlow) — Windows 11 ARM64 原生版

給 Windows 11 ARM64（Surface Pro 12 / Snapdragon X 系列等筆電）用的原生離線中文語音輸入工具。

![Arch](https://img.shields.io/badge/Windows-ARM64%20Native%20(0xAA64)-0078D6)
![Base](https://img.shields.io/badge/Upstream-SpeakSlow%20v1.0.41-green)
![ASR](https://img.shields.io/badge/ASR-sherpa--onnx%20win__arm64-orange)
![License](https://img.shields.io/badge/License-Apache--2.0-blue)

</div>

---

## 這是什麼？

這份專案改自 [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)（`v1.0.41`）。原版 Windows 安裝檔只有 x64，跑在 ARM 筆電上要靠 Prism 模擬；這裡把整個程式和底下的 `sherpa-onnx` 語音後端改成**純原生 ARM64（`0xAA64`）**，由 GitHub Actions 的 `windows-11-arm` 機器編譯打包。

用法跟原版一樣：按住或按一下熱鍵（預設**右 Alt / 右 Ctrl**）講話，辨識完直接貼到游標位置，全程本機離線。

---

## 下載安裝檔

直接到 **[Releases 頁面](https://github.com/Hienzak/arm64-speakslow-build/releases)** 下載：

| 版本 | 檔名 | 差別 |
| :--- | :--- | :--- |
| **完整離線版** | `SpeakSlow-Setup-arm64.exe` | 已經包好全部中文語音、中英雙語（SenseVoice）與標點模型，裝完就能離線用（約 1.33 GB） |
| **輕量版 (Lite)** | `SpeakSlow-Setup-arm64-lite.exe` | 安裝檔小很多（約 168 MB）；第一次裝會自動抓模型，**如果先前已裝過完整版，從 `v1.0.41-arm64.3` 起直接用輕量版覆蓋更新會自動保留原本的模型、並在背景補抓新增模型，不用重抓整包** |

### 怎麼確認真的跑在原生 ARM64？
1. 雙擊安裝（如果 Windows SmartScreen 跳藍窗，點「其他資訊」→「仍要執行」）。
2. 打開「工作管理員」→「詳細資料」→ 在欄位標題按右鍵勾選「**架構**」。
3. 確認 `SpeakSlow.exe` 跟 `sherpa_server.exe` 兩個進程都是 **`ARM64`** 就對了。

---

## 跟原版 `v1.0.41` 差在哪？

只動了讓 Windows ARM64 能乾淨打包跟正常執行的部分，原本的功能沒改：

1. **簡繁轉換改用純 Python 版**：`opencc==1.4.2` 在 PyPI 上沒有 `win_arm64` 預編譯檔，所以在 Windows ARM64 改裝寫法相容的 `opencc-python-reimplemented==0.1.7`（其他系統照舊）。
2. **關掉 ARM64 的自動更新**：上游的自動更新只會抓 x64 安裝檔，不關掉的話裝完 ARM64 沒多久就會被蓋回 x64 模擬版。
3. **清掉別平台的 `.node` 原生檔**：`better-sqlite3` 跟 `uiohook-napi` 套件裡同時塞了 x64、Mac、Linux 的 `.node`，打包時自動刪掉非 `win32-arm64` 的檔案，順便關掉用不到的 `elevate.exe`。
4. **獨立的 ARM64 打包設定與自動驗證**：新增 `SpeakSlow-Setup-arm64.exe` / `-lite.exe` 的打包腳本與 `windows-11-arm` CI，每次打包完都會用 `verify_arm64_pe.py` 掃過全部 `.exe / .dll / .pyd / .node`，確認 100% 都是 `ARM64 (0xAA64)` 才發佈。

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
