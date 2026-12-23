## SpeakSlow Windows 11 ARM64 原生版 — `v1.0.41-arm64.5`

基於上游 [Jeffrey0117/SpeakSlow `v1.0.41`](https://github.com/Jeffrey0117/SpeakSlow)，在 GitHub Actions 官方 `windows-11-arm` 機器原生編譯，所有執行檔皆通過 `verify_arm64_pe.py` 確認為 100% 原生 `ARM64 (0xAA64)`，不經由 Prism x64 模擬。

---

### 本版更新內容（`v1.0.41-arm64.5`）

配合上一版（`arm64.4`）加入離線熱詞與 `SenseVoiceSmall`，本版把對應的 UI 介面、狀態提示與操作按鈕一次補齊：

1. **設定頁「語音辨識模型」加入 SenseVoice 即時狀態與一鍵下載**
   - 原本的「效能模式」更名為更直覺的 **「語音辨識模型」**（標準 Paraformer 純中文 / 中英雙語 SenseVoice / 快速 Paraformer-small）。
   - 切到 `中英雙語（SenseVoice）` 時，下方直接顯示模型狀態（**已就緒** / **下載進度百分比** / **解壓與驗證中** / **尚未下載**）；若尚未下載，切換選項會自動觸發下載，也提供「立即下載」按鈕。
   - 若程式啟動時背景已經在補抓 SenseVoice，打開設定頁會自動掛接同一個下載進度條，不會重複下載兩次。
   - 切到 SenseVoice 模式時，「依停頓自動分行」開關下方會出現提示，說明 SenseVoice 由模型內建標點自動斷句（該開關僅對 Paraformer 生效），避免誤以為開關壞掉。

2. **設定頁「熱詞管理」說明與拉桿標示同步更新**
   - 明確標示啟用熱詞同時對「離線（Paraformer / SenseVoice）與串流模式」生效。
   - 「熱詞強度」拉桿改標為 **「熱詞強度（僅串流模式）」**，避免在離線模式下調整拉桿卻覺得沒反應。
   - 底部提示改為實際規則說明：支援 2～32 字元、可直接輸入繁體中文或英文不用加空格；離線模式 3 字以上修同音、2 字看聲調防誤改、英文自動修正大小寫與空白。

3. **歷史紀錄頁新增「中英雙語重辨（SenseVoice）」按鈕**
   - 每筆有保存錄音檔的歷史紀錄右側，除了原本的 Paraformer 與 Whisper 重辨鈕之外，新增一顆青綠色 **SenseVoice 中英雙語重辨** 按鈕。
   - 講完同一段中英夾雜的錄音後，可直接點歷史紀錄當場對照 Paraformer 與 SenseVoice 的辨識效果。

4. **全三語系介面同步**：繁體中文、簡體中文、英文（共 558 組文案 key）全數對齊。

---

### 先前版本已包含的改動（全部沿用）
- **`v1.0.41-arm64.4`**：離線模式熱詞後處理（`pypinyin==0.56.0`，平均 < 1 ms）、接入 `SenseVoiceSmall` 中英雙語模型（`language="auto"`、`use_itn=True`）、逐模型尋檔與背景自動補下載。
- **`v1.0.41-arm64.3`**：舊完整版覆蓋安裝輕量版更新時自動保留原本 `poc-sherpa` 模型至 `%APPDATA%\SpeakSlow\models\poc-sherpa`。
- **`v1.0.41-arm64.2`**：修正右下角迷你浮窗按鈕藏在拖曳區底下無法放大、展開夾回螢幕邊界、點系統匣左鍵展開。
- **`v1.0.41-arm64.1`**：Windows 11 ARM64 原生移植基礎（純 Python `opencc-python-reimplemented`、停用上游 x64 自動更新、剔除非 ARM64 `.node`）。

---

### 我該下載哪一個安裝檔？

| 安裝檔 | 大小 | 適用對象 |
| :--- | :---: | :--- |
| **`SpeakSlow-Setup-arm64-lite.exe`** | 約 170 MB | **已裝過舊版完整版想升級的人（推薦）**——自動保留原模型，若缺 SenseVoice 也會在背景補抓或於設定頁一鍵下載 |
| **`SpeakSlow-Setup-arm64.exe`** | 約 1.33 GB | **全新安裝**——內建 Paraformer + SenseVoiceSmall 全部模型，裝完立刻離線使用 |

---

### 備註
- 本版本與先前發佈的 `v1.0.41-arm64.1`～`.4` 各自獨立保留，隨時可重新安裝舊版回退。
