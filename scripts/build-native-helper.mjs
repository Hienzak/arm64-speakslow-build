// 編譯原生 Windows 11 WASAPI Process Loopback 擷取工具（wasapi_loopback_helper.exe）。
// 在 windows-11-arm CI 上透過 vswhere + VsDevCmd.bat -arch=arm64 產出 100% 原生 ARM64 (0xAA64) 執行檔，
// 放入 build_pyi/dist/sherpa_server/ 隨主程式打包並接受 verify_arm64_pe.py 硬驗證。
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function buildNativeLoopbackHelper({ requireArm64 = false } = {}) {
  if (process.platform !== "win32") {
    console.log("[build:native-helper] 非 Windows 平台，略過 wasapi_loopback_helper.exe 編譯");
    return { built: false, skipped: true };
  }

  const srcPath = path.join(root, "native", "wasapi_loopback_helper.cpp");
  const outDir = path.join(root, "build_pyi", "dist", "sherpa_server");
  const outExe = path.join(outDir, "wasapi_loopback_helper.exe");
  const devExe = path.join(root, "native", "wasapi_loopback_helper.exe");

  if (!existsSync(srcPath)) {
    throw new Error(`[build:native-helper] 找不到原始碼: ${srcPath}`);
  }
  mkdirSync(outDir, { recursive: true });

  const vswhereCandidates = [
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe"),
    path.join(process.env["ProgramFiles"] || "C:\\Program Files", "Microsoft Visual Studio", "Installer", "vswhere.exe"),
  ];
  const vswhere = vswhereCandidates.find(existsSync);

  let vsPath = "";
  if (vswhere) {
    const res = spawnSync(
      vswhere,
      ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.ARM64", "-property", "installationPath"],
      { encoding: "utf8" }
    );
    vsPath = (res.stdout || "").trim();
    if (!vsPath) {
      const fallback = spawnSync(
        vswhere,
        ["-latest", "-products", "*", "-property", "installationPath"],
        { encoding: "utf8" }
      );
      vsPath = (fallback.stdout || "").trim();
    }
  }

  const targetArch = requireArm64 || process.arch === "arm64" ? "arm64" : "amd64";
  const objPath = path.join(root, "build_pyi", "wasapi_loopback_helper.obj");

  let compileResult;
  if (vsPath) {
    const vsDevCmd = path.join(vsPath, "Common7", "Tools", "VsDevCmd.bat");
    if (!existsSync(vsDevCmd)) {
      throw new Error(`[build:native-helper] 找不到 VsDevCmd.bat: ${vsDevCmd}`);
    }
    const batPath = path.join(root, "build_pyi", "_compile_wasapi_helper.bat");
    const batContent = [
      "@echo off",
      `call "${vsDevCmd}" -arch=${targetArch} -host_arch=${process.arch === "arm64" ? "arm64" : "amd64"}`,
      "if errorlevel 1 exit /b %errorlevel%",
      `cl.exe /nologo /O2 /EHsc /std:c++17 /utf-8 /DUNICODE /D_UNICODE "${srcPath}" /Fo"${objPath}" /Fe"${outExe}" /link /INCREMENTAL:NO`,
      "exit /b %errorlevel%",
    ].join("\r\n");
    mkdirSync(path.join(root, "build_pyi"), { recursive: true });
    writeFileSync(batPath, batContent, "utf8");
    try {
      compileResult = spawnSync("cmd.exe", ["/d", "/c", batPath], {
        cwd: root,
        stdio: "inherit",
      });
    } finally {
      try { unlinkSync(batPath); } catch (_e) { /* ignore */ }
    }
  } else {
    // 若未透過 vswhere 找到 VS，嘗試直接呼叫環境中的 cl.exe
    compileResult = spawnSync(
      "cl.exe",
      ["/nologo", "/O2", "/EHsc", "/std:c++17", "/utf-8", "/DUNICODE", "/D_UNICODE", srcPath, `/Fo${objPath}`, `/Fe${outExe}`],
      { cwd: root, stdio: "inherit" }
    );
  }

  if (!compileResult || compileResult.status !== 0 || !existsSync(outExe)) {
    const msg = "[build:native-helper] 無法以 MSVC cl.exe 編譯 wasapi_loopback_helper.exe";
    if (requireArm64) {
      throw new Error(msg);
    }
    console.warn(`${msg}（本機未安裝 Visual Studio C++ 工具鏈，將退回 Electron 系統音訊 Loopback）`);
    return { built: false, skipped: true };
  }

  try {
    copyFileSync(outExe, devExe);
  } catch (_e) { /* ignore */ }

  console.log(`[build:native-helper] 編譯成功 (${targetArch}): ${outExe}`);
  return { built: true, path: outExe, arch: targetArch };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildNativeLoopbackHelper({
    requireArm64: process.env.SPEAKSLOW_REQUIRE_ARM64 === "1",
  });
}
