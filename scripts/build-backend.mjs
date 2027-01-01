// 用 PyInstaller 打包 Python 後端為 onedir exe。
// 優先用專案內的 .venv python（裡面才有 PyInstaller + sherpa_onnx），
// 找不到才退回系統 `python`。這樣 `npm run dist:win` 不會再因為
// 裸 `python` 指到沒裝 PyInstaller 的直譯器而「靜默失敗打包出舊版」。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildNativeLoopbackHelper } from "./build-native-helper.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const candidates = [
  path.join(root, ".venv", "Scripts", "python.exe"), // Windows venv
  path.join(root, ".venv", "bin", "python3"), // POSIX venv
  path.join(root, ".venv", "bin", "python"),
];
const py = candidates.find(existsSync) || "python";
console.log(`[build:backend] python: ${py}`);

// 先確認這支 python 真的有 PyInstaller，並檢核架構（避免在 ARM64 主機誤用 x64 Python）
const check = spawnSync(
  py,
  ["-c", "import platform, PyInstaller; print(platform.machine())"],
  { cwd: root, encoding: "utf8" }
);
if (check.status !== 0) {
  console.error(
    `[build:backend] 這支 python 沒有 PyInstaller：${py}\n` +
      `請先安裝後端依賴： npm run prepare:python`
  );
  process.exit(1);
}
const pyArch = (check.stdout || "").trim();
console.log(`[build:backend] python arch: ${pyArch || "unknown"}`);
if (process.env.SPEAKSLOW_REQUIRE_ARM64 === "1" && pyArch.toUpperCase() !== "ARM64") {
  console.error(
    `[build:backend] 錯誤：SPEAKSLOW_REQUIRE_ARM64=1，但目前的 Python 架構為 '${pyArch}'（非 ARM64）。` +
      `請確認已使用原生 Windows ARM64 Python 建立 .venv。`
  );
  process.exit(1);
}

const args = [
  "-m", "PyInstaller", "--onedir", "--noconfirm", "--clean",
  "--collect-all", "sherpa_onnx",
  "--collect-all", "opencc",
  "--collect-all", "pypinyin",
  "--collect-all", "edge_tts",
  "--collect-all", "aiohttp",
  "--collect-all", "certifi",
  "--hidden-import", "edge_tts",
  "--distpath", "build_pyi/dist",
  "--workpath", "build_pyi/work",
  "--specpath", "build_pyi",
  "sherpa_server.py",
];
const r = spawnSync(py, args, { stdio: "inherit", cwd: root });
if ((r.status ?? 1) !== 0) {
  process.exit(r.status ?? 1);
}

// PyInstaller 建置完成後，一併編譯原生 WASAPI Process Loopback 擷取工具至 build_pyi/dist/sherpa_server/
buildNativeLoopbackHelper({
  requireArm64: process.env.SPEAKSLOW_REQUIRE_ARM64 === "1",
});
process.exit(0);
