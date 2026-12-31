# SpeakSlow Windows ARM64 Port Notes

> Language: **English** | [繁體中文](ARM64_PORT_PLAN.zh-TW.md)
> Last updated: 2026-12-31 (aligned with `v1.0.41-arm64.9`)

These notes track what it took to port [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow) (`v1.0.41`) to native Windows 11 ARM64 (Surface Pro 12 / Snapdragon X series), plus the real-world fixes made after device testing.

## Dependency Check

Almost everything SpeakSlow needs already ships native Windows ARM64 binaries:

- **Electron & build tools**: Electron 45, Vite, and Tailwind v4 native helpers all support `win32-arm64`.
- **Node native addons**: `better-sqlite3` and `uiohook-napi` both bundle `win32-arm64.node` prebuilds inside their npm tarballs.
- **Python ASR backend**: `sherpa-onnx==2.0.1`, `numpy==2.3.5`, `edge-tts==7.3.1` (including `aiohttp` C extensions), and `pyinstaller==6.22.3` all have official `win_arm64` wheels on PyPI. `pypinyin==0.56.0` is pure Python.
- **Win32 calls**: `clipboard.js` and `power_qos.py` use standard Win32 APIs and need no arch-specific changes.

**The only package missing a `win_arm64` wheel is `opencc==1.4.2`.**

---

## 1. Base ARM64 Port (`v1.0.41-arm64.1`)

1. **No `win_arm64` wheel for `opencc==1.4.2`**
   Added a PEP 508 platform marker in `requirements.txt` to install pure-Python `opencc-python-reimplemented==0.1.7` on Windows ARM64 only—no C++ toolchain required, drop-in compatible with `s2tw` / `tw2s`.
2. **Auto-updater overwrites ARM64 with upstream x64**
   Skip `electron-updater` on `win32` + `arm64` in `updateManager.js` so upstream `latest.yml` does not replace native builds with x64.
3. **Cross-platform `.node` prebuild leakage**
   An `afterPack` hook (`scripts/after-pack-prune-prebuilds.cjs`) deletes non-`win32-arm64` prebuilds from `better-sqlite3` and `uiohook-napi`, and `packElevateHelper: false` skips the unused NSIS `elevate.exe`.
4. **Native CI & release split**
   Build natively on GitHub Actions `windows-11-arm`, verify every `.exe`, `.dll`, `.pyd`, and `.node` is `0xAA64` using `scripts/verify_arm64_pe.py` across 3 stages, and publish releases from a separate `ubuntu-latest` job (avoiding earlier `gh release create` failures on `windows-11-arm` PowerShell).

---

## 2. Post-Port Fixes & Improvements (`v1.0.41-arm64.2` – `.9`)

5. **Mini-mode window could not be expanded (`arm64.2`)**
   Scoped `WebkitAppRegion: 'drag'` to the left text area only, kept expand/hide buttons always visible, clamped expanded bounds back onto the display work area, and made tray left-click restore the main window.
6. **Lite upgrades wiped or misplaced Full models (`arm64.3`, `arm64.7`)**
   `electron-builder`'s `initMultiUser` can set `SetShellVarContext all`, turning NSIS `$APPDATA` into `C:\ProgramData` so backed-up models were invisible to Electron. Updated `build/installer.nsh` to read real `APPDATA` / `LOCALAPPDATA` / `ProgramData` via `ReadEnvStr`, check `${INSTALL_REGISTRY_KEY}\InstallLocation`, rescue prior `C:\ProgramData\SpeakSlow\models\poc-sherpa` backups, kill `sherpa_server.exe` before copying, and fall back to NSIS `CopyFiles`.
7. **Windows downloads failed with `tar: Failed to open '...tar.bz2'` (`arm64.7`)**
   `sherpaManager.js` called `createWriteStream(destPath)` before the HTTP request. On GitHub Releases `302` redirects, async `close + unlink` raced with the recursive write to the same filename, marking it delete-pending on NTFS so Windows deleted the archive the moment the stream closed. Fixed by creating the write stream only on HTTP `200`, awaiting `close`, and checking `response.complete` / `content-length` (`test/download-redirect.test.js`).
8. **Bilingual model support: `SenseVoiceSmall` (`arm64.4`, `arm64.5`)**
   Added `SenseVoiceSmall` (`language="auto"`, `use_itn=True`), skipping `ct-transformer` punctuation and `_apply_pause_breaks`, keeping `standard` (Paraformer) as default. Added per-model path lookup across AppData and bundled dirs, background auto-download, inline Settings status/progress/download UI, and History re-transcribe button.
9. **Removed online leaderboard and login (`arm64.6`)**
   Deleted `statsReporter.js`, `loginFlow.js`, related IPC handlers, and Settings card to keep the build strictly local/offline.
10. **Offline hotwords, OpenCC corruption, anti-aliased audio, and unified vocabulary (`arm64.4`, `arm64.8`, `arm64.9`)**
    - **Fuzzy phonetic hotwords (`arm64.4`, `arm64.8`)**: Because Paraformer and SenseVoice do not natively support `hotwords_file`, added pure-Python `pypinyin==0.56.0` post-processing with Mandarin fuzzy initials/nasals, curated Taiwan surname/name polyphone overrides, reduplicated name protection, `Target=Wrong1,Wrong2` aliases, and persisted 3-tier slider tolerance (`hotwords_config.json`).
    - **Redundant frontend OpenCC corruption (`arm64.9`)**: Removed the duplicate frontend `opencc-js` (`cn -> tw`) pass on `zh-TW` that turned one-to-many name characters (`郁→鬱`, `余→餘`, `范→範`, `杰→傑`, `云→雲`, `采→採`) into wrong variants, and enforced final-stage vocabulary protection (with auto variant reversion) after AI polish.
    - **Anti-aliased 48kHz → 16kHz resampling (`arm64.9`)**: Replaced unfiltered linear interpolation with WebAudio `OfflineAudioContext` Sinc resampling (plus a 19-tap Hann-Sinc low-pass FIR fallback for `precog` chunks in `src/utils/audioResample.mjs`).
    - **Unified Personal Vocabulary (`arm64.9`)**: Merged the separate Hotwords and Dictionary tabs into one SQLite `vocabulary` table (`src/helpers/vocabularyEngine.js`, `VocabularyManager.jsx`) with lossless startup migration, real-time sync to `sherpa_server`, and one-click `+ Learn` diff detection in the Quick-Edit card (`src/utils/correctionDiff.mjs`).

---

## 3. Known Limitations & Next Ideas

- **Surface Pro 12 live verification**: `v1.0.41-arm64.9` passed CI unit tests and 3-stage `0xAA64` PE verification; awaiting user feedback on real-world name accuracy.
- **Decoding-time contextual biasing**: Post-decoding phonetic matching cannot recover lost acoustic probabilities. Adding an offline Transducer model with `modified_beam_search + hotwords_file` would enable true acoustic-level biasing without AI.
- **AI prompt injection**: When AI polish is enabled, the LLM does not yet receive the Personal Vocabulary list in its prompt; feeding it in (or pairing with local ARM64 Ollama) would enable context-aware name correction.
- **Legacy cleanup**: Both Python `OpenCC` and JS `opencc-js` remain for clipboard/zh-CN conversion, and model status still polls every 3s instead of using push IPC events.

## Build Requirements

- Native Windows ARM64 Python 3.12 (3.11–3.14 supported)
- Native Windows ARM64 Node.js 22 LTS
- **No Visual Studio C++ Build Tools or CMake needed** (`npm ci --ignore-scripts` uses bundled `win32-arm64` prebuilds).
