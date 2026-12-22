# ARM64 Port Plan: SpeakSlow (聲聲慢)

> 🌐 Language: **English** | [繁體中文](ARM64_PORT_PLAN.zh-TW.md)

- **Source**: `https://github.com/Jeffrey0117/SpeakSlow` | **Base Commit/Version**: `v1.0.41` (`b22f2c2`)
- **Host Mode**: Current dev machine is `AMD64` (`Intel i7-10700F`); native Python/PyInstaller & Electron ARM64 packaging will execute on **Surface Pro 12 (Snapdragon X2 Plus, Native Windows 11 ARM64)** via Route 2.
- **Feasibility**: 🟢 GREEN
- **Upstream ARM64 Status**: No Windows ARM64 release, PR, or issue upstream (macOS `arm64.dmg` exists; Windows CI only builds `windows-latest` x64).
- **Required Toolchains (on Surface Pro 12)**:
  - Native Windows **ARM64** Python `3.11` or `3.12` (recommended; PyPI `win_arm64` wheels exist for `sherpa-onnx==2.0.1`, `numpy==2.3.5`, `aiohttp` stack, `pyinstaller==6.22.3` up to `cp314`)
  - Native Windows **ARM64** Node.js `22 LTS` (or `20 LTS`) + npm
  - **No Visual Studio C++ Build Tools / CMake required** (Option B uses pure-Python `opencc-python-reimplemented`, and `npm ci --ignore-scripts` uses bundled `win32-arm64` prebuilds for `better-sqlite3` and `uiohook-napi`).
- **Detected Blockers & Minimal Fixes**:
  1. **`opencc==1.4.2` lacks `win_arm64` PyPI wheel** (`requirements.txt`):
     - Fix (User-approved Option B): Add PEP 508 environment markers in `requirements.txt` to keep `opencc==1.4.2` on non-Win-ARM64 platforms and install pure-Python `opencc-python-reimplemented==0.1.7` on `sys_platform == "win32" and platform_machine == "ARM64"`. Verified drop-in compatible with `text_processing.py` (`s2tw`, `tw2s`, UTF-8 dictionary loading).
  2. **Silent x64 auto-update overwrite risk** (`src/helpers/updateManager.js`):
     - Upstream `latest.yml` points to x64 `SpeakSlow-Setup.exe`. On Windows ARM64, `electron-updater` would silently download and overwrite the native ARM64 install with x64 on quit.
     - Fix: Skip upstream auto-updater when `process.platform === "win32" && process.arch === "arm64"`, with an explicit log message.
  3. **Multi-arch `.node` prebuild leakage** (`better-sqlite3@13.0.3`, `uiohook-napi@1.5.5`):
     - Both packages ship `win32-x64` and `win32-arm64` `.node` binaries together; leaving `win32-x64` inside `app.asar.unpacked` violates pure-ARM64 PE hygiene and fails `verify_arm64_pe.py`.
     - Fix: Add `scripts/after-pack-prune-prebuilds.cjs` `afterPack` hook + dedicated `electron-builder.win-arm64.json` / `electron-builder.win-arm64-lite.json` configs (outputting `SpeakSlow-Setup-arm64.exe` and `SpeakSlow-Setup-arm64-lite.exe` without mutating upstream x64 configs).
  4. **Prism-pollution guard during PyInstaller backend build** (`scripts/build-backend.mjs`):
     - PyInstaller cannot cross-compile architectures; running under an x64 Python on Surface Pro 12 would silently produce an x64 `sherpa_server.exe`.
     - Fix: Log target Python architecture and enforce `platform.machine() == "ARM64"` whenever `SPEAKSLOW_REQUIRE_ARM64=1` is set.
- **Swarm Recommendation**: Single-Agent (small, clean dependency & packaging port; no x86 SIMD/assembly translation required).
