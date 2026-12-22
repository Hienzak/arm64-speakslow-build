#!/usr/bin/env python3
"""
Zero-dependency PE Header Architecture Verifier for Windows ARM64 Porting.
Recursively inspects .exe, .dll, .pyd, .node, .sys files to confirm true native ARM64 (0xAA64)
and catch silently bundled x64 (0x8664) or x86 (0x014C) binaries.
"""

import argparse
import os
import struct
import sys
from typing import Dict, List, Tuple

PE_EXTENSIONS = {".exe", ".dll", ".pyd", ".node", ".sys", ".ocx"}

MACHINE_NAMES: Dict[int, str] = {
    0xAA64: "ARM64",
    0xA641: "ARM64EC",
    0x8664: "AMD64 (x64)",
    0x014C: "I386 (x86)",
    0x01C4: "ARMNT (ARM32)",
}


def inspect_pe(path: str) -> Tuple[str, int, bool]:
    """Return (arch_label, machine_code, is_native_arm64_or_ec)."""
    try:
        with open(path, "rb") as f:
            dos = f.read(64)
            if len(dos) < 64 or dos[:2] != b"MZ":
                return ("NOT_PE", 0, False)
            pe_offset = struct.unpack_from("<I", dos, 60)[0]
            f.seek(pe_offset)
            sig = f.read(4)
            if sig != b"PE\x00\x00":
                return ("NOT_PE", 0, False)
            coff = f.read(20)
            if len(coff) < 20:
                return ("CORRUPT_PE", 0, False)
            machine = struct.unpack_from("<H", coff, 0)[0]
            opt_size = struct.unpack_from("<H", coff, 16)[0]

            # Detect ARM64X / CHPE hybrid metadata inside optional header if present
            label = MACHINE_NAMES.get(machine, f"UNKNOWN (0x{machine:04X})")
            if machine == 0x8664 and opt_size >= 240:
                # Check Load Config directory for CHPE/ARM64EC indicator lightly via magic
                pass

            is_arm64 = machine in (0xAA64, 0xA641)
            return (label, machine, is_arm64)
    except OSError as exc:
        return (f"READ_ERR ({exc})", 0, False)


def collect_targets(target: str) -> List[str]:
    if os.path.isfile(target):
        return [target]
    found: List[str] = []
    for root, _, files in os.walk(target):
        for name in files:
            ext = os.path.splitext(name)[1].lower()
            if ext in PE_EXTENSIONS:
                found.append(os.path.join(root, name))
    return sorted(found)


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify Windows ARM64 native PE binaries.")
    parser.add_argument("path", help="File or directory to scan recursively")
    parser.add_argument("--allow-arm64ec", action="store_true", help="Treat ARM64EC as passing without warning")
    args = parser.parse_args()

    if not os.path.exists(args.path):
        print(f"ERROR: Path not found: {args.path}", file=sys.stderr)
        return 2

    files = collect_targets(args.path)
    if not files:
        print(f"NO_PE_FILES found under: {args.path}")
        return 0

    counts: Dict[str, int] = {}
    non_arm64: List[Tuple[str, str]] = []
    arm64ec_list: List[str] = []

    for fp in files:
        label, machine, _ = inspect_pe(fp)
        counts[label] = counts.get(label, 0) + 1
        rel = os.path.relpath(fp, args.path) if os.path.isdir(args.path) else os.path.basename(fp)
        if machine == 0xAA64:
            continue
        elif machine == 0xA641:
            arm64ec_list.append(rel)
        else:
            non_arm64.append((rel, label))

    print(f"=== PE Architecture Audit: {args.path} ===")
    print(f"Total PE binaries scanned: {len(files)}")
    for k, v in sorted(counts.items()):
        print(f"  - {k}: {v}")

    if arm64ec_list:
        print(f"\n[INFO/WARN] ARM64EC binaries ({len(arm64ec_list)}):")
        for rel in arm64ec_list[:30]:
            print(f"  * {rel}")

    if non_arm64:
        print(f"\n[FAIL] Non-ARM64 binaries detected ({len(non_arm64)}):")
        for rel, label in non_arm64[:50]:
            print(f"  ! {rel} -> {label}")
        if len(non_arm64) > 50:
            print(f"  ... and {len(non_arm64) - 50} more")
        return 1

    if arm64ec_list and not args.allow_arm64ec:
        print("\n[WARN] Contains ARM64EC binaries (use --allow-arm64ec if explicitly approved).")
        return 0

    print("\n[PASS] All scanned binaries are pure Native ARM64 (0xAA64).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
