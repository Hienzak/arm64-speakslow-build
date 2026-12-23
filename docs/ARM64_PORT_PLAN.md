# SpeakSlow Windows ARM64 Port Notes

> Language: **English** | [繁體中文](ARM64_PORT_PLAN.zh-TW.md)

This build is based on [Jeffrey0117/SpeakSlow](https://github.com/Jeffrey0117/SpeakSlow) `v1.0.41`. Upstream only publishes an x64 Windows installer, which runs under Prism emulation on ARM laptops. The goal here is a clean native Windows 11 ARM64 (`0xAA64`) build for devices like Surface Pro 12 / Snapdragon X.

## Dependency Check

Almost everything SpeakSlow needs already ships native Windows ARM64 binaries:

- **Electron & build tools**: Electron 45, Vite, and Tailwind v4 native helpers all support `win32-arm64`.
- **Node native addons**: `better-sqlite3` and `uiohook-napi` both bundle `win32-arm64.node` prebuilds inside their npm tarballs.
- **Python ASR backend**: `sherpa-onnx`, `numpy`, `edge-tts` (including `aiohttp` and its C extensions), and `pyinstaller` all have official `win_arm64` wheels on PyPI; `pypinyin==0.56.0` (added in `v1.0.41-arm64.4` for offline hotwords) is a pure-Python wheel, and `SenseVoiceSmall` is natively supported by `sherpa-onnx==2.0.1`.
- **Win32 calls**: `clipboard.js` and `power_qos.py` use standard Win32 APIs and `IntPtr`, so no arch-specific fixes are needed.

**The only package missing a `win_arm64` wheel is `opencc==1.4.2`.**

## The 4 Actual Issues and How We Fixed Them

1. **No `win_arm64` wheel for `opencc==1.4.2`**
   SpeakSlow only uses `OpenCC('s2tw')` and `OpenCC('tw2s')`. Adding a PEP 508 platform marker in `requirements.txt` swaps in pure-Python `opencc-python-reimplemented==0.1.7` on Windows ARM64 only—no C++ toolchain required and zero changes to `text_processing.py`.

2. **Auto-updater overwrites ARM64 with upstream x64**
   15 seconds after launch, `electron-updater` checks upstream `latest.yml`, which only points to x64 `SpeakSlow-Setup.exe`. On `win32` + `arm64`, we skip auto-update in `updateManager.js` so native installs don't get silently replaced with x64.

3. **Extra x64 / macOS / Linux `.node` files left in the package**
   `better-sqlite3` and `uiohook-napi` ship all platform prebuilds together. An `afterPack` hook strips every non-`win32-arm64` prebuild, and `packElevateHelper: false` skips bundling the unused `elevate.exe`.

4. **Preventing accidental x64 builds**
   PyInstaller cannot cross-compile architectures. We build natively on GitHub Actions `windows-11-arm` and run `scripts/verify_arm64_pe.py` on every `.exe`, `.dll`, `.pyd`, and `.node` in both the PyInstaller backend and `dist/win-arm64-unpacked` before publishing.

## Build Requirements

- Native Windows ARM64 Python 3.12 (3.11–3.14 supported)
- Native Windows ARM64 Node.js 22 LTS
- **No Visual Studio C++ Build Tools or CMake needed** (`npm ci --ignore-scripts` uses bundled `win32-arm64` prebuilds).
