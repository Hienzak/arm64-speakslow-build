<div align="center">

<br/>

<img src="assets/icon.png" width="110" alt="聲聲慢 Windows ARM64 版">

# 聲聲慢（SpeakSlow）Windows 11 ARM64 版

給 Surface Pro 12 / Snapdragon X 系列筆電用的中文離線語音輸入工具。

![Arch](https://img.shields.io/badge/Windows-ARM64%20原生版-0078D6)
![Base](https://img.shields.io/badge/原版-SpeakSlow%20v1.0.41-green)
![Version](https://img.shields.io/badge/目前版本-v1.0.41--arm64.9-blue)
![License](https://img.shields.io/badge/License-Apache--2.0-lightgrey)

</div>

---

## 這是什麼？

這份專案改自 [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)（`v1.0.41`）。原版 Windows 安裝檔只支援一般電腦，在 ARM 筆電上要靠模擬跑；這裡重新打包成 **ARM64 原生版**，開起來更順也比較省電。

用法跟原版一樣：按一下熱鍵（預設 **右 Alt / 右 Ctrl**）開始講話，講完再按一下，文字就會自動貼到游標位置，不用連網。

---

## 下載哪一個？

直接到 **[Releases 頁面](https://github.com/Hienzak/arm64-speakslow-build/releases)** 下載最新版 **`v1.0.41-arm64.9`**：

| 版本 | 檔名 | 要選哪個？ |
| :--- | :--- | :--- |
| **輕量版（推薦升級用）** | `SpeakSlow-Setup-arm64-lite.exe`（約 170 MB） | 已經裝過舊版的人直接蓋上去就好，原本的語音模型和詞庫會自動留著，不用重抓 |
| **完整離線版** | `SpeakSlow-Setup-arm64.exe`（約 1.33 GB） | 第一次裝、想一次裝好馬上離線用（不用等下載模型）就載這個 |

### 怎麼確認裝對原生 ARM64 版？
1. 雙擊安裝（若 Windows 跳藍色提醒視窗，點「其他資訊」→「仍要執行」）。
2. 打開「工作管理員」→「詳細資料」→ 在欄位標題按右鍵勾選「**架構**」。
3. 看到 `SpeakSlow.exe` 和 `sherpa_server.exe` 都顯示 **`ARM64`** 就對了。

---

## 跟原版 `v1.0.41` 差在哪？

- **真正給 ARM 筆電跑的版本**：原生打包、不用靠模擬；同時關掉了原本只會抓一般電腦版的自動更新，避免被蓋回去。
- **多了中英夾雜更好用的辨識模型**：在設定的「語音辨識模型」裡可以切換到 **`中英雙語（SenseVoice）`**（預設維持原本中文模型，隨時可切回）。
- **「熱詞」和「字典」合併成「個人詞庫」**：人名、專有名詞統一在同一頁管理，也支援直接填「常被聽錯的字」固定替換，或是改錯字時點一下「**+ 記進詞庫**」讓下次自動修。
- **拿掉線上排行榜和帳號登入**：不傳統計資料、不連外部帳號，單純留在本機使用（本機歷史紀錄照常保留）。
- **一些實機踩到的小問題修好**：例如縮成右下角小浮窗後按不到放大鈕、更新輕量版會不小心把舊模型清掉、在 Windows 上下載模型偶爾會失敗等問題都已修掉。

---

## 各版本更新重點

每個版本都各自獨立保留，不會互相覆蓋；如果新版不習慣，隨時可以載回舊版重裝：

| 版本 | 重點更新 | 詳細說明 |
| :--- | :--- | :--- |
| **`v1.0.41-arm64.9`** | 修好人名被重複轉繁體改成錯字的問題、改善收音清晰度、把「熱詞」與「字典」合併成「個人詞庫」並支援改字一鍵加入詞庫 | [更新說明](docs/release-notes/v1.0.41-arm64.9.md) |
| **`v1.0.41-arm64.8`** | 加強中文人名與近音字比對（平捲舌、前後鼻音、常見姓氏讀音），強度拉桿改成離線也會生效並自動記住 | [更新說明](docs/release-notes/v1.0.41-arm64.8.md) |
| **`v1.0.41-arm64.7`** | 修好 Windows 線上抓模型會解壓失敗的問題，以及裝輕量版更新時舊模型搬錯資料夾的狀況 | [更新說明](docs/release-notes/v1.0.41-arm64.7.md) |
| **`v1.0.41-arm64.6`** | 移除線上排行榜與帳號登入功能，改回純本機工具 | [更新說明](docs/release-notes/v1.0.41-arm64.6.md) |
| **`v1.0.41-arm64.5`** | 設定頁補上 SenseVoice 下載狀態與按鈕，歷史紀錄加上「中英雙語重辨」按鈕 | [更新說明](docs/release-notes/v1.0.41-arm64.5.md) |
| **`v1.0.41-arm64.4`** | 加入離線熱詞修正，並新增中英雙語 SenseVoice 模型 | [更新說明](docs/release-notes/v1.0.41-arm64.4.md) |
| **`v1.0.41-arm64.3`** | 裝過完整版後，以後更新只要載輕量版就好、自動保留原本模型 | [更新說明](docs/release-notes/v1.0.41-arm64.3.md) |
| **`v1.0.41-arm64.2`** | 修好縮成右下角小浮窗後沒辦法放大的問題 | [更新說明](docs/release-notes/v1.0.41-arm64.2.md) |
| **`v1.0.41-arm64.1`** | 第一版 Windows 11 ARM64 原生安裝檔 | [更新說明](docs/release-notes/v1.0.41-arm64.1.md) |

想看更偏工程／開發面的移植細節與改動檔案：
- 移植筆記：[繁體中文](docs/ARM64_PORT_PLAN.zh-TW.md) ｜ [English](docs/ARM64_PORT_PLAN.md)
- 修改清單：[繁體中文](docs/ARM64_PATCH_LOG.zh-TW.md) ｜ [English](docs/ARM64_PATCH_LOG.md)

---

## 手動重跑打包

1. 點這個頁面最上方的 **Actions**。
2. 點左側 **Build Windows ARM64 (Native NSIS Installer)** → 右邊按 **Run workflow**。
3. 選 `both`（輕量版＋完整版都打）、`lite` 或 `full`，等跑完再到 **Releases** 下載。

---

## 授權

原程式與功能皆歸原作者 **[Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)** 所有，授權比照原專案的 [LICENSE](LICENSE)。這個 repo 只放 Windows ARM64 版的調整與打包安裝檔。
