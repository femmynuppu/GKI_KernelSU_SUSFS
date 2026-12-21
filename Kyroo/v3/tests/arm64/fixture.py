"""Pack a diskless Linux guest. Only the module ZIP supplies code under /data/adb/modules."""
from hashlib import sha256
from pathlib import Path
from shutil import copyfile, rmtree
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent.parent), str(HERE.parent)]
from device import install
from package import RUNTIME, runtime


def build(busybox: Path, output: Path, archive: Path):
    reference = sha256(archive.read_bytes()).hexdigest() == "8ee0e57ba272fe27834a51e35a959fba9960efe154406299e9c10eecc55ded31"
    _, expected = runtime()
    with TemporaryDirectory(prefix="KYRO initramfs ") as temp:
        root = Path(temp).resolve()
        install(root, guest=True)
        mod = root / "data/adb/modules/kyroo_13t"
        rmtree(mod)
        with ZipFile(archive) as z:
            if not reference:
                assert sorted(RUNTIME) == sorted(z.namelist())
            for f in z.infolist():
                dst = mod / f.filename
                assert mod in dst.resolve().parents
                dst.parent.mkdir(parents=True, exist_ok=True)
                data = z.read(f)
                if not reference:
                    assert expected[f.filename] == data
                dst.write_bytes(data)
                dst.chmod((f.external_attr >> 16) & 0o777)
        for d in ("system/bin", "dev", "tmp", "real", "data/adb/ksu/bin"):
            (root / d).mkdir(parents=True, exist_ok=True)
        # Split the live /proc used for process measurements from driver fixtures.
        (root / "proc").rename(root / "synthetic-proc")
        (root / "proc").mkdir()
        for tool in ("dumpsys", "pm", "cmd", "settings"):
            script = (root / "bin" / tool).read_text().replace("$SYSROOT/", "/")
            (root / "system/bin" / tool).write_text(script)
        (root / "system/bin/getprop").write_text("""#!/bin/sh
case "$1" in
    ro.product.device) echo aristotle ;;
    ro.product.cpu.abi) echo arm64-v8a ;;
    *) exit 1 ;;
esac
""")
        for tool in (root / "system/bin").iterdir():
            tool.chmod(0o755)
        rmtree(root / "bin")
        (root / "bin").mkdir()
        copyfile(busybox, root / "bin/busybox")
        (root / "bin/busybox").chmod(0o755)
        (root / "bin/sh").symlink_to("busybox")
        (root / "system/bin/sh").symlink_to("/bin/busybox")
        (root / "data/adb/ksu/bin/busybox").symlink_to("/bin/busybox")
        copyfile(HERE / "init.sh", root / "init")
        (root / "init").chmod(0o755)
        with output.open("wb") as f:
            subprocess.run(["cpio", "-o", "-H", "newc"], cwd=root, check=True,
                           input="".join(f"{p.relative_to(root)}\n" for p in sorted(root.rglob("*"))).encode(),
                           stdout=f)
    print("Module ZIP", sha256(archive.read_bytes()).hexdigest())


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("fixture.py STATIC_ARM64_BUSYBOX OUTPUT_CPIO MODULE_ZIP")
    build(*(Path(a).resolve() for a in sys.argv[1:]))
