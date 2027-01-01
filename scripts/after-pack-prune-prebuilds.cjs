// electron-builder afterPack hook:
// Prune foreign-platform / foreign-architecture native prebuilds
// (e.g. better-sqlite3 / uiohook-napi ship win32-x64, win32-arm64, darwin, linux binaries together)
// so Windows ARM64 stays 100% pure native ARM64 (0xAA64) and Windows x64 stays pure x64 (0x8664).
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

function pruneMismatchedNodesInBuildDir(buildDir, expectedMachine, removed) {
  if (!fs.existsSync(buildDir)) return;
  for (const entry of fs.readdirSync(buildDir, { withFileTypes: true })) {
    const full = path.join(buildDir, entry.name);
    if (entry.isDirectory()) {
      pruneMismatchedNodesInBuildDir(full, expectedMachine, removed);
    } else if (entry.name.toLowerCase().endsWith(".node")) {
      const machine = readPeMachine(full);
      if (machine !== null && machine !== expectedMachine) {
        fs.rmSync(full, { force: true });
        removed.push(full);
      }
    }
  }
}

module.exports = async function afterPack(context) {
  const isWin = context.electronPlatformName === "win32";
  if (!isWin) return;

  const outDirBase = path.basename(context.appOutDir || "").toLowerCase();
  const isArm64 = context.arch === 3 || outDirBase.includes("arm64");
  const isX64 = !isArm64 && (context.arch === 1 || outDirBase.includes("win-unpacked") || outDirBase.includes("x64"));
  if (!isArm64 && !isX64) return;

  const archTag = isArm64 ? "win32-arm64" : "win32-x64";
  const expectedMachine = isArm64 ? 0xaa64 : 0x8664;

  const unpackedModules = path.join(
    context.appOutDir,
    "resources",
    "app.asar.unpacked",
    "node_modules"
  );
  if (!fs.existsSync(unpackedModules)) return;

  const removed = [];

  pruneDirKeeping(
    path.join(unpackedModules, "better-sqlite3", "prebuilds"),
    (name) => name.toLowerCase().startsWith(archTag),
    removed
  );
  pruneMismatchedNodesInBuildDir(
    path.join(unpackedModules, "better-sqlite3", "build"),
    expectedMachine,
    removed
  );

  pruneDirKeeping(
    path.join(unpackedModules, "uiohook-napi", "prebuilds"),
    (name) => name.toLowerCase() === archTag,
    removed
  );
  pruneMismatchedNodesInBuildDir(
    path.join(unpackedModules, "uiohook-napi", "build"),
    expectedMachine,
    removed
  );

  console.log(
    `[afterPack:${archTag}] Pruned ${removed.length} non-${archTag} prebuild entries from ${unpackedModules}`
  );
};
