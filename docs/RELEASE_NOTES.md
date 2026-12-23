## SpeakSlow Windows 11 ARM64 原生版 — `v1.0.41-arm64.4`

基於上游 [Jeffrey0117/SpeakSlow `v1.0.41`](https://github.com/Jeffrey0117/SpeakSlow)，在 GitHub Actions 官方 `windows-11-arm` 機器原生編譯，所有執行檔（Electron 主程式、`sherpa_server.exe`、ONNX Runtime、`better-sqlite3`、`uiohook-napi`）皆通過 `verify_arm64_pe.py` 確認為 100% 原生 `ARM64 (0xAA64)`，不經由 Prism x64 模擬。

---

### 本版更新內容（`v1.0.41-arm64.4`）

1. **離線辨識現在吃得到熱詞了**
   - 原本只有串流模式（Zipformer）會讀 `hotwords.txt`，平常離線錄音（Paraformer / SenseVoice）在設定頁加了熱詞也不會生效。
   - 本版加入純 Python 的 `pypinyin==0.56.0`，在離線辨識完成簡轉繁後自動套用使用者自己在「熱詞管理」存的詞（不混入原本內建的 30 個簡體詞，避免亂改日常句子，平均耗時不到 1 ms）：
     - **中文 3 字以上**：無聲調拼音滑動比對，直接修掉同音錯字（如「台機電」→「台積電」、「生生慢」→「聲聲慢」）。
     - **中文 2 字**：帶聲調精準比對，降低誤傷日常詞的風險（如「台機」→「台積」，但不會誤改「太急」）。
     - **英文／符號／中英夾雜**：不分大小寫並自動把被拆開的空白黏回去（如 `fast api` → `FastAPI`、`next js` → `Next.js`、`c++` → `C++`），並做單詞邊界保護。
   - 熱詞輸入上限順手從 10 字元放寬到 32 字元，長一點的英文專有名詞也能加。

2. **新增中英雙語離線模型 `SenseVoiceSmall`**
   - 設定頁「效能模式」新增 **`中英雙語（SenseVoice）`** 選項（預設仍維持原本的 `標準（Paraformer 純中文）`，可隨時切換比較）。
   - 使用 `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09`（`language="auto"`、`use_itn=True`），模型本身已內建標點與數字正規化，走 SenseVoice 時自動跳過 `ct-transformer` 標點模型，避免重複標點也少一次推論延遲。
   - **完整版**直接內建這顆模型；**輕量版升級**（原本已裝過舊完整版的人）打開程式後會在背景自動把這顆 158 MB 模型抓到 `%APPDATA%\SpeakSlow\models\poc-sherpa\`，下載完就能直接切換使用，下載前切過去也會自動退回 Paraformer 不影響錄音。
   - 修正後端尋檔邏輯：改為逐個模型優先找 AppData 再找安裝目錄，新舊模型分放兩邊也不會互相蓋掉。

---

### 先前版本已包含的修復與改動（全部沿用）
- **`v1.0.41-arm64.3`**：安裝程式在清空舊目錄前自動把舊完整版內的 `poc-sherpa` 模型複製保留到 `%APPDATA%\SpeakSlow\models\poc-sherpa`，曾裝過完整版以後更新直接下載 168 MB 輕量版即可，免重抓模型。
- **`v1.0.41-arm64.2`**：修正右下角迷你浮窗按鈕藏在拖曳區底下點不到「放大」的問題、展開時夾回螢幕範圍防掉出畫面外、左鍵點系統匣直接展開主視窗。
- **`v1.0.41-arm64.1`**：Windows 11 ARM64 原生移植基礎（純 Python `opencc-python-reimplemented==0.1.7`、停用上游 x64 自動更新、剔除非 ARM64 `.node` prebuild 與 `elevate.exe`）。

---

### 我該下載哪一個安裝檔？

| 安裝檔 | 大小 | 適用對象 |
| :--- | :---: | :--- |
| **`SpeakSlow-Setup-arm64-lite.exe`** | 約 168 MB | **已經裝過舊版完整版想升級的人（推薦）**——自動保留原模型，啟動後在背景補抓 158 MB 的 SenseVoice 模型 |
| **`SpeakSlow-Setup-arm64.exe`** | 約 1.33 GB | **全新安裝**，希望裝完立刻離線使用 Paraformer + SenseVoice 全部模型的人 |

---

### 安裝與驗證提醒
1. 首次執行若跳出 Windows SmartScreen「Windows 已保護您的電腦」，點「**其他資訊**」→「**仍要執行**」。
2. 打開「工作管理員」→「詳細資料」頁籤（顯示「架構」欄位），確認 `SpeakSlow.exe` 與 `sherpa_server.exe` 均顯示為 **`ARM64`**。
3. 本版本與先前發佈的 `v1.0.41-arm64.1`～`.3` 各自獨立保留，隨時可重新安裝舊版回退。
