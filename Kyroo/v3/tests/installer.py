"""Run customize.sh against a disposable KernelSU staging directory only."""
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
VERSION = dict(line.split("=", 1) for line in
               (ROOT / "module/module.prop").read_text().splitlines())["version"].removeprefix("v")

HARNESS = r'''
abort() { echo "$*" >&2; exit 44; }
getprop() {
    case "$1" in
        ro.product.device) echo "$DEVICE" ;;
        ro.product.cpu.abi) echo "$ABI" ;;
        *) exit 1 ;;
    esac
}
set_perm() {
    [ "$2:$3:$4" = "0:0:0750" ] || abort "unexpected permissions"
    chmod "$4" "$1" || abort "chmod"
}
ui_print() { echo "$*"; }
. "$MODPATH/customize.sh"
'''


class Install(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="KYRO installer ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.mod = self.root / "staging area/kyroo_13t"
        shutil.copytree(ROOT / "module", self.mod)
        # Only redirect the two absolute installation dependencies, never the checks.
        script = self.mod / "customize.sh"
        source = script.read_text()
        for path, stub in [("/data/adb/ksu/bin/busybox", '"$BOX"'),
                           ("/data/adb/kyroo_13t", '"$STATE"')]:
            self.assertIn(path, source)
            source = source.replace(path, stub)
        self.assertNotIn("/data/adb", source)
        script.write_text(source)
        self.box = self.root / "mock busybox"
        self.box.write_text('#!/bin/sh\n[ "$1:$2" = sh:-n ] || exit 2\nexec "$@"\n')
        self.box.chmod(0o700)
        self.binary = self.mod / "bin/kyro"
        self.binary.parent.mkdir(exist_ok=True)
        # The host binary has the real Rust dispatch and embedded Cargo version.
        shutil.copyfile(ROOT / "engine/target/debug/kyro", self.binary)
        self.binary.chmod(0o600)
        self.state = self.root / "private state"

    def install(self, error="", **values):
        env = dict(PATH="/usr/bin:/bin", MODPATH=str(self.mod), BOX=str(self.box),
                   STATE=str(self.state), KSU="true", DEVICE="aristotle", API="33", ABI="arm64-v8a")
        result = subprocess.run(["/bin/sh", "-c", HARNESS], cwd=self.root, env=env | values,
                                timeout=6, text=True, capture_output=True)
        self.assertEqual(result.returncode, 44 if error else 0, result.stderr)
        if error:
            self.assertIn(error, result.stderr)
        else:
            self.assertIn("KYRO Modules", result.stdout)
            self.assertFalse(self.state.exists())
            for f in [self.binary, *self.mod.rglob("*.sh")]:
                self.assertEqual(f.stat().st_mode & 0o777, 0o750, str(f))

    def test_accepted_hosts(self):
        self.assertEqual(subprocess.check_output(
            [ROOT / "engine/target/debug/kyro", "version"], text=True).strip(),
            f"KYRO Modules {VERSION}")
        for api in ("33", "34", "35", "36"):
            self.install(API=api)

    def test_wrong_target(self):
        for item, reason in [({"KSU": ""}, "KernelSU Manager"), ({"DEVICE": "corot"}, "aristotle"),
                             ({"API": "32"}, "Android 13"), ({"ABI": "x86_64"}, "arm64")]:
            with self.subTest(item=item):
                self.install(reason, **item)
        self.box.unlink()
        self.install("BusyBox")

    def test_unsafe_state(self):
        self.state.symlink_to(self.root / "absent")
        self.install("Lokasi data")

    def test_broken_shell(self):
        (self.mod / "lib/control.sh").write_text("test() {\n")
        self.install("Skrip tidak valid")

    def test_missing_assets(self):
        target = self.mod / "webroot/studio.js"
        target.write_bytes(b"")
        self.install("Berkas tidak lengkap")
        target.unlink()
        self.install("Berkas tidak lengkap")
        target.symlink_to(self.mod / "webroot/app.js")
        self.install("Berkas tidak lengkap")

    def test_engine_mismatch(self):
        self.binary.write_text("#!/bin/sh\necho stale\n")
        self.install("Versi mesin")
        self.binary.write_text("#!/bin/sh\nexit 126\n")
        self.install("tidak bisa dijalankan")


if __name__ == "__main__":
    unittest.main()
