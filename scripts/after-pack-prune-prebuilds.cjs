// electron-builder afterPack hook:
// When packaging Windows ARM64, prune non-win32-arm64 native prebuilds
// (e.g. better-sqlite3 / uiohook-napi ship win32-x64, darwin, linux binaries together)
// so the unpacked payload stays 100% pure native ARM64 (0xAA64).
const fs = require("node:fs");
const path = require("node:path");

function readPeMachine(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const dos = Buffer.alloc(64);
    if (fs.readSync(fd, dos, 0, 64, 0) < 64) return null;
    if (dos[0] !== 0x4d || dos[1] !== 0x5a) return null; // "MZ"
    const peOffset = dos.readUInt32LE(60);
    const hdr = Buffer.alloc(6);
    if (fs.readSync(fd, hdr, 0, 6, peOffset) < 6) return null;
    if (hdr.toString("ascii", 0, 4) !== "PE\0\0") return null;
    return hdr.readUInt16LE(4);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function pruneDirKeeping(dirPath, keepPredicate, removed) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath)) {
    if (!keepPredicate(entry)) {
      const full = path.join(dirPath, entry);
      fs.rmSync(full, { recursive: true, force: true });
      removed.push(full);
    }
  }
}

function pruneNonArm64NodesInBuildDir(buildDir, removed) {
  if (!fs.existsSync(buildDir)) return;
  for (const entry of fs.readdirSync(buildDir, { withFileTypes: true })) {
    const full = path.join(buildDir, entry.name);
    if (entry.isDirectory()) {
      pruneNonArm64NodesInBuildDir(full, removed);
    } else if (entry.name.toLowerCase().endsWith(".node")) {
      const machine = readPeMachine(full);
      if (machine !== null && machine !== 0xaa64) {
        fs.rmSync(full, { force: true });
        removed.push(full);
      }
    }
  }
}

module.exports = async function afterPack(context) {
  const isWin = context.electronPlatformName === "win32";
  // electron-builder Arch.arm64 === 3; also check appOutDir name for safety across versions
  const isArm64 =
    context.arch === 3 ||
    path.basename(context.appOutDir || "").toLowerCase().includes("arm64");

  if (!isWin || !isArm64) return;

  const unpackedModules = path.join(
    context.appOutDir,
    "resources",
    "app.asar.unpacked",
    "node_modules"
  );
  if (!fs.existsSync(unpackedModules)) return;

  const removed = [];

  // better-sqlite3 ships prebuilds/win32-arm64.node alongside win32-x64/darwin/linux
  pruneDirKeeping(
    path.join(unpackedModules, "better-sqlite3", "prebuilds"),
    (name) => name.toLowerCase().startsWith("win32-arm64"),
    removed
  );
  pruneNonArm64NodesInBuildDir(
    path.join(unpackedModules, "better-sqlite3", "build"),
    removed
  );

  // uiohook-napi ships prebuilds/win32-arm64/uiohook-napi.node alongside win32-x64/darwin/linux
  pruneDirKeeping(
    path.join(unpackedModules, "uiohook-napi", "prebuilds"),
    (name) => name.toLowerCase() === "win32-arm64",
    removed
  );
  pruneNonArm64NodesInBuildDir(
    path.join(unpackedModules, "uiohook-napi", "build"),
    removed
  );

  console.log(
    `[afterPack:win-arm64] Pruned ${removed.length} non-ARM64 prebuild entries from ${unpackedModules}`
  );
};
