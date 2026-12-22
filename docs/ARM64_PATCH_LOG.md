# Windows ARM64 Patch Log

> Language: **English** | [繁體中文](ARM64_PATCH_LOG.zh-TW.md)

Changes made on top of `Jeffrey0117/SpeakSlow v1.0.41` for native Windows 11 ARM64 packaging and execution:

| ID | Files | Why | What Changed |
| :--- | :--- | :--- | :--- |
| P1 | `requirements.txt` | `opencc==1.4.2` has no `win_arm64` wheel on PyPI | Added a PEP 508 marker to install pure-Python `opencc-python-reimplemented==0.1.7` on `win32` + `ARM64`, leaving other platforms unchanged |
| P2 | `src/helpers/updateManager.js` | Upstream `latest.yml` only serves x64 and would overwrite ARM64 installs | Skip auto-update on `win32` + `arm64` and log a notice |
| P3 | `scripts/after-pack-prune-prebuilds.cjs` | `better-sqlite3` and `uiohook-napi` bundle x64/macOS/Linux `.node` files | Added an `afterPack` hook that deletes non-`win32-arm64` prebuilds before packaging |
| P4 | `electron-builder.win-arm64.json`<br>`electron-builder.win-arm64-lite.json`<br>`package.json` | No Windows ARM64 packaging config upstream | Added separate full (`SpeakSlow-Setup-arm64.exe`) and lite (`SpeakSlow-Setup-arm64-lite.exe`) configs plus npm scripts without touching x64 configs |
| P5 | `scripts/build-backend.mjs` | Running PyInstaller under x64 Python silently produces an x64 backend | Log Python architecture and abort if `SPEAKSLOW_REQUIRE_ARM64=1` is set on a non-ARM64 Python |
| P6 | `.github/workflows/build-windows-arm64.yml`<br>`scripts/verify_arm64_pe.py` | Need automated native ARM64 builds with PE header checks | Added a `windows-11-arm` workflow that verifies every binary is `0xAA64` before publishing to Releases |
| P7 | `build/installer.nsh`<br>`electron-builder.win-arm64*.json` | `.gitignore` ignored `build/` so NSIS couldn't find `installer.nsh`; `elevate.exe` is unused | Tracked `build/installer.nsh` in git and set `packElevateHelper: false` in the ARM64 NSIS configs |
| P8 | `src/App.jsx`<br>`src/helpers/windowManager.js`<br>`src/helpers/tray.js` | Mini-mode expand button was hidden behind `drag` + `group-hover`, expanding after restart could place the window off-screen, and left-clicking the tray icon didn't expand mini mode | Scoped drag region to the left text area and kept expand/hide buttons always visible; clamped restored bounds to the display work area and ran `_healMainBounds()`; expanded mini/minimized windows on tray left-click |
| P9 | `build/installer.nsh`<br>`.github/workflows/build-windows-arm64.yml`<br>`docs/RELEASE_NOTES.md` | Upgrading a full install with the Lite installer wiped bundled models inside `$INSTDIR`; auto-created Release notes were minimal | Added non-destructive `robocopy` model preservation in NSIS `customInit` to `%APPDATA%\SpeakSlow\models\poc-sherpa` before overwrite so future updates only need the Lite installer; wired CI to publish full notes from `docs/RELEASE_NOTES.md` |
