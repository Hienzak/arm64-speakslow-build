<div align="center">

<br/>

<img src="assets/icon.png" width="110" alt="聲聲慢 Windows ARM64 & x64 版">

# 聲聲慢（SpeakSlow）Windows ARM64 & x64 加強版

給 Surface Pro 12 / Snapdragon X 系列 ARM 筆電與一般 Windows 電腦用的離線語音輸入 ＋ 即時輔助字幕工具。

![Arch](https://img.shields.io/badge/Windows-ARM64%20%26%20x64%20原生版-0078D6)
![Base](https://img.shields.io/badge/原版-SpeakSlow%20v1.0.41-green)
![Version](https://img.shields.io/badge/目前版本-v1.0.41--arm64.12-blue)
![License](https://img.shields.io/badge/License-Apache--2.0-lightgrey)

</div>

---

## 這是什麼？

這份專案改自 [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)（`v1.0.41`）：
- **語音輸入**：按一下熱鍵（預設 **右 Alt / 右 Ctrl**）開始講話，講完再按一下，文字自動貼到游標位置，完全離線不連網。
- **即時輔助字幕（`Ctrl + Alt + C`）**：像 Windows 11 內建字幕一樣的置頂半透明字幕條，滑鼠移開會自動收起設定列只留純字幕，除了抓全系統聲音，還支援**單獨指定抓某一個軟體的聲音**（例如只抓 Chrome 課程影片或 Zoom / Teams 會議，不混入其他背景音），也能開啟「雙軌會議模式」同時記錄對方跟自己的麥克風，並匯出 `.txt` 或 `.srt` 時間軸字幕檔。

---

## 下載哪一個？

直接到 **[Releases 頁面](https://github.com/Hienzak/arm64-speakslow-build/releases)** 下載最新版 **`v1.0.41-arm64.12`**：

### 1. Surface Pro 12 ／ Snapdragon X 系列 ARM 筆電（原生 `ARM64`）
| 版本 | 檔名 | 要選哪個？ |
| :--- | :--- | :--- |
| **ARM64 輕量版（推薦升級用）** | `SpeakSlow-Setup-arm64-lite.exe`（約 170 MB） | 已經裝過舊版的人直接蓋上去就好，原本的語音模型和個人詞庫會自動留著，不用重抓 |
| **ARM64 完整離線版** | `SpeakSlow-Setup-arm64.exe`（約 1.33 GB） | 第一次裝、想一次把所有模型裝好馬上離線用就載這個 |

### 2. 一般 Intel ／ AMD 桌機與筆電（原生 `x64`）
| 版本 | 檔名 | 要選哪個？ |
| :--- | :--- | :--- |
| **x64 輕量版（推薦升級用）** | `SpeakSlow-Setup-x64-lite.exe`（約 175 MB） | 已裝過舊版或想按需下載模型的人用這個 |
| **x64 完整離線版** | `SpeakSlow-Setup-x64.exe`（約 1.33 GB） | 第一次在一般電腦安裝、想一次帶齊所有離線模型就載這個 |

### 怎麼確認 ARM 筆電裝對原生 ARM64 版？
1. 雙擊安裝（若 Windows 跳藍色提醒視窗，點「其他資訊」→「仍要執行」）。
2. 打開「工作管理員」→「詳細資料」→ 在欄位標題按右鍵勾選「**架構**」。
3. 看到 `SpeakSlow.exe`、`sherpa_server.exe`（開字幕時還有 `wasapi_loopback_helper.exe`）都顯示 **`ARM64`** 就對了。

---

## 跟原版 `v1.0.41` 差在哪？

- **同時提供 ARM64 原生版與 x64 版**：ARM 筆電不用靠 Prism 模擬跑，更順也更省電；同時停用上游自動覆寫更新，確保自訂功能不被洗掉。
- **新增 Win11 風格「即時輔助字幕」＋「指定單一軟體抓音」**：按 `Ctrl + Alt + C` 或主面板 `CC` 鈕即可直接開啟並自動開跑，免裝虛擬音源驅動就能單獨抓指定軟體（Chrome / Zoom / Teams / PotPlayer 等）、全系統聲音或雙軌會議字幕，支援滑鼠移開自動隱藏設定列、鎖定穿透與匯出 `.srt` 字幕。
- **Two-Pass 雙階段串流精修**：邊播邊出草稿、遇到停頓自動以 `SenseVoiceSmall`（中英日韓粵多語＋內建標點）或 `Paraformer` 搭配個人詞庫精修整句；語音輸入的即時字幕預覽也做成設定頁可隨時取消勾選的實驗選項（預設關閉）。
- **多了中英夾雜更好用的辨識模型**：在設定的「語音辨識模型」裡可切換到 **`中英雙語（SenseVoice）`**。
- **「熱詞」和「字典」合併成「個人詞庫」**：人名、專有名詞統一在同一頁管理，支援台灣模糊音修正、防止人名一簡多繁被誤改，以及改錯字時一鍵「**+ 記進詞庫**」。
- **拿掉線上排行榜和帳號登入**：不傳統計資料、不連外部帳號，純本機運作。

---

## 各版本更新重點

每個版本都各自獨立保留，不會互相覆蓋；如果新版不習慣，隨時可以載回舊版重裝：

| 版本 | 重點更新 | 詳細說明 |
| :--- | :--- | :--- |
| **`v1.0.41-arm64.12`** | 改善 Discord 語音辨識與動態斷句（獨立 VAD 裁靜音＋有效幀響度正規化＋谷底切分不掉字＋通訊端點偵測）、新增離線與字幕通用「指定辨識語言」（自動／中／英／日／韓／粵）、字幕條新增「顯示歷史」勾選框、12–36px 細調字體、文字選取複製、常駐回最新字幕鈕，以及收音靈敏度三檔與語氣詞過濾手動開關 | [更新說明](docs/release-notes/v1.0.41-arm64.12.md) |
| **`v1.0.41-arm64.11`** | 即時字幕寬度自適應流式排版、滑鼠移開自動隱藏設定列（含鎖定時）、留存更久歷史可滾輪回看、熱鍵改 `Ctrl+Alt+C` 單鍵開關自動開跑、修英文全大寫與靜音「嗯」幻聽、修路線 A 按鍵分流與自訂觸發鍵顯示 | [更新說明](docs/release-notes/v1.0.41-arm64.11.md) |
| **`v1.0.41-arm64.10`** | 新增 Win11 風格「即時輔助字幕」（支援單獨抓指定軟體聲音、雙軌會議、SRT 匯出）、升級 Two-Pass 雙階段精修、設定頁路線 A 實驗核取方塊，並同步提供 ARM64 與 x64 雙架構安裝包 | [更新說明](docs/release-notes/v1.0.41-arm64.10.md) |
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
2. 點左側 **Build Windows ARM64 & x64 (Native NSIS Installers)** → 右邊按 **Run workflow**。
3. 選 `both`（輕量版＋完整版都打）、`lite` 或 `full`，等跑完再到 **Releases** 下載。

---

## 授權

原程式與功能皆歸原作者 **[Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow)** 所有，授權比照原專案的 [LICENSE](LICENSE)。
