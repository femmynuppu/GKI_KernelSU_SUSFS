#!/usr/bin/env python3
"""Make deterministic module, standalone source and preview assets from explicit file lists."""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import stat
import struct
import tempfile
import tomllib
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

BASE = Path(__file__).resolve().parent
RELEASE = BASE / "release"
PREVIEW = "KYRO-Modules-Preview.html"
RUNTIME = (
    "module.prop", "LICENSE", "NOTICE", "customize.sh", "kyroo.sh",
    "boot-completed.sh", "uninstall.sh", "bin/kyro",
    *("lib/" + name + ".sh" for name in
      "config control memory monitor options perf render sample".split()),
    *("webroot/" + name for name in ["index.html", "style.css", "app.js", "studio.js", "sheets.js"]),
)
SOURCES = (
    ".gitignore", "ARCHITECTURE.md", "FEATURES.md", "README.md", "RELEASE.md",
    "TESTING.md", "package.py", "package.json", "package-lock.json",
    "engine/Cargo.toml", "engine/Cargo.lock", "engine/build.sh",
    *("engine/src/" + n + ".rs" for n in
      "catalog frames generate import main policy preset session stream telemetry tune watch".split()),
    "ui/app.ts", "ui/sheets.ts", "ui/studio.ts", "ui/build.sh", "ui/tsconfig.json",
    *("tests/" + name for name in (
        "advanced.cjs backup8.py device.py end-to-end.cjs generate8.py heat10.py installer.py "
        "integration.py lab.cjs memory_test.sh options8.py perf-engine.sh registry.py render8.py "
        "runtime.py studio.py thermal9.py timing.cjs verify.sh web.cjs packaging.py gallery.cjs"
    ).split()),
    "tests/arm64/Guest.swift", "tests/arm64/fixture.py", "tests/arm64/init.sh", "tests/arm64/launch.sh",
    "qa/timing.json", "qa/arm64.txt", "qa/home.png", "qa/monitor.png", "qa/tuning.png",
    "release/" + PREVIEW,
)


def check(ok: bool, detail: str):
    if not ok:
        raise ValueError(detail)


def load(base: Path, name: str) -> bytes:
    p = base / name
    check(p.is_file() and p.resolve() == p, f"Missing file or symlink: {name}")
    check(0 < p.stat().st_size <= 2_000_000, f"Unexpected size: {name}")
    return p.read_bytes()


def elf(binary: bytes):
    check(binary[:7] == b"\x7fELF\x02\x01\x01" and len(binary) >= 64, "Expected ELF64 LE")
    kind, machine = struct.unpack_from("<HH", binary, 16)
    check(kind in (2, 3) and machine == 183, "Expected ARM64 executable")
    entry, start = struct.unpack_from("<QQ", binary, 24)
    size, count = struct.unpack_from("<HH", binary, 54)
    check(size == 56 and 1 <= count <= 64 and start + size * count <= len(binary), "Program headers")
    has_text = stack = False
    for idx in range(count):
        typ, flags, off, va, _, length, memsize, alignment = struct.unpack_from(
            "<IIQQQQQQ", binary, start + size * idx)
        check(typ not in (2, 3), "Unexpected dynamic section or loader")
        if typ == 1:
            check(off + length <= len(binary) and length <= memsize, "Invalid load range")
            check(alignment >= 16384 and (va - off) % 16384 == 0, "Need 16 KiB load alignment")
            check(flags & 3 != 3, "Writable executable segment")
            has_text |= bool(flags & 1) and va <= entry < va + length
        if typ == 0x6474E551:
            check(not flags & 1, "Executable stack")
            stack = True
    check(has_text and stack, "Missing entry point or stack protection")
    headers = struct.unpack_from("<Q", binary, 40)[0]
    stride, sections, table = struct.unpack_from("<HHH", binary, 58)
    check(stride == 64 and 0 < table < sections and headers + stride * sections <= len(binary),
          "Invalid section headers")
    off, length = struct.unpack_from("<QQ", binary, headers + table * stride + 24)
    check(0 < length <= len(binary) - off, "Invalid section names")
    names = binary[off:off + length].split(b"\0")
    check(b".text" in names and not any(n.startswith((b".debug", b".symtab")) for n in names),
          "Unstripped executable")
    for marker in (b"fixture-only", b"FIXTURE_STATE", b"preset-map", b"/Users/", b"/private/tmp/",
                   b"/home/", b"/.cargo/registry/"):
        check(marker not in binary, f"Test or build marker in binary: {marker!r}")


def runtime() -> tuple[str, dict[str, bytes]]:
    content = {n: load(BASE / "module", n) for n in RUNTIME}
    props = dict(line.split("=", 1) for line in content["module.prop"].decode().splitlines())
    ver = props["version"]
    check(bool(re.fullmatch(r"v3\.\d+\.\d+-alpha\.\d+", ver)), "Unexpected version")
    check(props["id"] == "kyroo_13t" and props["name"] == "KYRO Modules", "Incorrect ID or name")
    check(props["versionCode"].isdigit() and int(props["versionCode"]) >= 30001, "Bad version code")
    version = ver[1:]
    check(version == tomllib.loads(load(BASE, "engine/Cargo.toml").decode())["package"]["version"]
          == json.loads(load(BASE, "package.json"))["version"]
          == json.loads(load(BASE, "package-lock.json"))["version"], "Inconsistent versions")
    elf(content["bin/kyro"])
    check(version.encode() in content["bin/kyro"], "Incorrect native version")
    check(("KYRO Modules " + version).encode() in content["customize.sh"], "Installer version")
    page = content["webroot/index.html"]
    for expected in (b"default-src 'none'", b"connect-src 'none'", b"script-src 'self'",
                     b"style-src 'self'", b'<script defer src="app.js"></script>'):
        check(expected in page, "Missing WebUI policy or entry point")
    for name, data in content.items():
        if name in ("NOTICE", "LICENSE", "bin/kyro"):
            continue
        check(b"\r" not in data and b"\0" not in data, f"Binary content or CRLF in {name}")
        if name.endswith(".sh"):
            check(data.startswith(b"#!/system/bin/sh\n"), "Incorrect interpreter " + name)
            for token in (b"setenforce ", b"logcat ", b"magiskpolicy ", b"adb shell"):
                check(token not in data, f"Disallowed runtime action in {name}")
        if name.startswith("webroot/"):
            raw = data.replace(b"http://www.w3.org/2000/svg", b"")
            for token in (b"fixtureControls", b"mockStudio", b"Simulasi", b"unsafe-inline",
                          b"fetch(", b"XMLHttpRequest", b"WebSocket(", b"eval(", b"console.log(",
                          b"http://", b"https://"):
                check(token not in raw, f"Unexpected WebUI marker {token!r} in {name}")
    return "KYRO-Modules-13T-" + ver, content


def digest(items: dict[str, bytes]) -> bytes:
    return "".join(f"{sha256(value).hexdigest()}  {name}\n"
                   for name, value in sorted(items.items())).encode()


def write_zip(out: Path, files: dict[str, bytes], prefix: str = ""):
    with ZipFile(out, "w") as z:
        for key, data in sorted(files.items()):
            info = ZipInfo(prefix + key, date_time=(2026, 12, 21, 0, 0, 0))
            info.create_system = 3
            perm = 0o755 if key.endswith((".sh", "bin/kyro")) else 0o644
            info.external_attr = (stat.S_IFREG | perm) << 16
            z.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(out) as z:
        check(z.testzip() is None and z.namelist() == sorted(prefix + key for key in files),
              "Archive integrity")
        for key, data in files.items():
            check(z.read(prefix + key) == data, f"Unexpected content: {key}")


def build(module_only=False):
    stem, run = runtime()
    check(not RELEASE.is_symlink(), "Refusing release directory symlink")
    RELEASE.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=RELEASE) as tmp:
        staging = Path(tmp)
        name = stem + ".zip"
        write_zip(staging / name, run)
        outputs = [name]
        if not module_only:
            src = {key: load(BASE, key) for key in SOURCES}
            preview = src["release/" + PREVIEW]
            check(b'id="demo"' in preview and b"if(!window.ksu)" in preview and
                  b"Simulasi" in preview, "Expected a visibly labelled, isolated preview")
            for key in ("app.js", "sheets.js", "studio.js", "style.css"):
                check(run["webroot/" + key] in preview, "Stale preview " + key)
            stats = json.loads(src["qa/timing.json"])
            check(stats["runs"][-1]["sha256"] == sha256(run["webroot/app.js"]).hexdigest(),
                  "Timing report belongs to a different WebUI")
            src.update({"module/" + key: value for key, value in run.items()})
            src["SOURCE-MANIFEST.sha256"] = digest(src)
            archive = stem + "-source.zip"
            write_zip(staging / archive, src, stem + "-source/")
            outputs.append(archive)
            files = {out: (staging / out).read_bytes() for out in outputs}
            files[PREVIEW] = preview
            (staging / "SHA256SUMS").write_bytes(digest(files))
            outputs.append("SHA256SUMS")
        for out in outputs:
            (staging / out).replace(RELEASE / out)
            print(f"{out}  {(RELEASE / out).stat().st_size:,} bytes")
        if not module_only:
            print((RELEASE / "SHA256SUMS").read_text(), end="")


if __name__ == "__main__":
    options = argparse.ArgumentParser()
    options.add_argument("--module-only", action="store_true", help="Build only the installable ZIP")
    build(options.parse_args().module_only)
