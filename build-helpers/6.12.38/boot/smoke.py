#!/usr/bin/env python3
"""Boot the compiled ARM64 Image in TCG with no host disk, network or shared mounts."""

import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory


def initramfs(binary):
    """Write a newc initramfs without privileged host device nodes."""
    archive = bytearray()

    def add(name, mode, data=b"", device=(0, 0)):
        encoded = name.encode() + b"\0"
        fields = (len(archive) + 1, mode, 0, 0, 2 if stat.S_ISDIR(mode) else 1,
                  0, len(data), 0, 0, *device, len(encoded), 0)
        archive.extend(b"070701" + "".join(f"{n:08x}" for n in fields).encode() + encoded)
        archive.extend(b"\0" * (-len(archive) % 4))
        archive.extend(data)
        archive.extend(b"\0" * (-len(archive) % 4))

    for name in ("dev", "proc", "sys", "run", "tmp", "etc"):
        add(name, stat.S_IFDIR | 0o755)
    for name, major, minor in (("console", 5, 1), ("null", 1, 3), ("ttyAMA0", 204, 64),
                               ("urandom", 1, 9)):
        add("dev/" + name, stat.S_IFCHR | 0o600, device=(major, minor))
    add("init", stat.S_IFREG | 0o755, binary)
    add("TRAILER!!!", 0)
    archive.extend(b"\0" * (-len(archive) % 512))
    return archive


def boot(image, log):
    image = image.resolve()
    with TemporaryDirectory() as tmp:
        init = Path(tmp) / "init"
        archive = Path(tmp) / "ram.cpio"
        env = dict(os.environ, GOOS="linux", GOARCH="arm64", CGO_ENABLED="0", GOTOOLCHAIN="local")
        subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w",
                        "-o", init, Path(__file__).resolve().with_name("init.go")],
                       cwd=tmp, env=env, check=True)
        archive.write_bytes(initramfs(init.read_bytes()))
        cmd = ["qemu-system-aarch64", "-no-user-config", "-nodefaults",
               "-machine", "virt,gic-version=3", "-cpu", "max", "-accel", "tcg,thread=multi",
               "-m", "1536", "-smp", "2", "-display", "none", "-monitor", "none",
               "-serial", "stdio", "-nic", "none", "-no-reboot",
               "-kernel", image, "-initrd", archive, "-append",
               "console=ttyAMA0,115200 earlycon=pl011,0x09000000 keep_bootcon "
               "rdinit=/init panic=-1 gki_smoketest=1 loglevel=6"]
        with log.open("wb") as out:
            out.write(f"Image SHA-256 {hashlib.sha256(image.read_bytes()).hexdigest()}\n".encode())
            out.flush()
            try:
                result = subprocess.run(cmd, cwd=tmp, stdout=out, stderr=subprocess.STDOUT,
                                        stdin=subprocess.DEVNULL, timeout=180).returncode
            except subprocess.TimeoutExpired:
                result = 124
    text = log.read_text(errors="replace")
    print(text)
    bad = re.search(r"call trace:|kernel panic|\bBUG: |WARNING: CPU:|GKI-CHECK FAIL|Oops:|"
                    r"Unhandled fault|Unable to handle kernel|out of LSM static calls", text, re.I)
    if result or bad or "GKI-CHECK FINISH success=true" not in text:
        raise SystemExit(f"boot verification failed, QEMU exit {result}, diagnostic {bad}")
    if "Key type nomount registered" not in text:
        raise SystemExit("missing NoMount key registration")
    print("Verified boot, LSM registration, TCP traffic and ten ZRAM codecs")


if __name__ == "__main__":
    boot(*map(Path, sys.argv[1:]))
