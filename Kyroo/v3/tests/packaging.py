"""Release checks on the actual generated archives, independent of the Git checkout."""
from __future__ import annotations

from hashlib import sha256
from pathlib import Path
import stat
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import package as pkg


class Packages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.stem, cls.module = pkg.runtime()
        cls.name = cls.stem + ".zip"
        cls.src = cls.stem + "-source.zip"
        cls.root = cls.stem + "-source/"
        cls.folder = pkg.RELEASE

    def test_module(self):
        with ZipFile(self.folder / self.name) as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(z.namelist(), sorted(pkg.RUNTIME))
            self.assertEqual(len(z.namelist()), 21)
            self.assertTrue({"module.prop", "boot-completed.sh", "bin/kyro"} <= set(z.namelist()))
            for i in z.infolist():
                mode = i.external_attr >> 16
                self.assertTrue(stat.S_ISREG(mode))
                self.assertEqual(bool(mode & 0o111), i.filename.endswith((".sh", "bin/kyro")))
                self.assertEqual(z.read(i), self.module[i.filename])
                self.assertNotRegex(i.filename, r"(^/|\.\.|\.log|\.apk|\.ksu|\.so$|^system/|^data/|sepolicy)")
            self.assertEqual(z.read("module.prop").count(b"id=kyroo_13t\n"), 1)

    def test_elf(self):
        raw = self.module["bin/kyro"]
        pkg.elf(raw)
        for offset, fmt, new in [(18, "H", 62), (64, "I", 3), (64 + 56 + 4, "I", 7),
                                 (64 + 56 + 48, "Q", 4096), (24, "Q", 0)]:
            modified = bytearray(raw)
            struct.pack_into("<"+fmt, modified, offset, new)
            with self.assertRaises(ValueError):
                pkg.elf(bytes(modified))
        for bad in [raw[:69], raw + b"fixture-only", b"not an ELF"]:
            with self.assertRaises(ValueError):
                pkg.elf(bad)

    def test_public_checksums(self):
        expected = {self.name, self.src, pkg.PREVIEW}
        seen = set()
        for line in (self.folder / "SHA256SUMS").read_text().splitlines():
            digest, name = line.split("  ")
            self.assertIn(name, expected)
            self.assertNotIn(name, seen)
            seen.add(name)
            self.assertEqual(sha256((self.folder / name).read_bytes()).hexdigest(), digest)
        self.assertEqual(expected, seen)

    def test_repackage_clean_extraction(self):
        with TemporaryDirectory(prefix="KYRO source QA ") as temp, ZipFile(self.folder / self.src) as z:
            expected = set(pkg.SOURCES) | {"module/" + n for n in pkg.RUNTIME}
            self.assertEqual(z.namelist(), sorted(self.root + n for n in expected | {"SOURCE-MANIFEST.sha256"}))
            z.extractall(temp)
            root = Path(temp) / self.root
            manifest = (root / "SOURCE-MANIFEST.sha256").read_text()
            pairs = [line.split("  ") for line in manifest.splitlines()]
            self.assertEqual(len(pairs), len(expected))
            self.assertEqual({p for _, p in pairs}, expected)
            for digest, rel in pairs:
                self.assertEqual(sha256((root / rel).read_bytes()).hexdigest(), digest, rel)
                if rel.startswith("module/"):
                    self.assertEqual((root / rel).read_bytes(), self.module[rel[7:]])
            # Extra local files must never enter either archive.
            (root / "module/webroot/not-in-allowlist.txt").write_text("not part of a release")
            (root / "engine/target").mkdir()
            (root / "engine/target/output.dat").write_bytes(b"local")
            subprocess.run([sys.executable, "-B", "package.py"], cwd=root, check=True, timeout=30,
                           capture_output=True)
            for n in (self.name, self.src, "SHA256SUMS", pkg.PREVIEW):
                self.assertEqual(sha256((self.folder / n).read_bytes()).hexdigest(),
                                 sha256((root / "release" / n).read_bytes()).hexdigest(), n)
            # Missing runtime files must stop packaging.
            (root / "module/webroot/sheets.js").unlink()
            err = subprocess.run([sys.executable, "-B", "package.py", "--module-only"],
                                 cwd=root, timeout=10, capture_output=True)
            self.assertNotEqual(err.returncode, 0)
            self.assertIn(b"sheets.js", err.stderr)


if __name__ == "__main__":
    unittest.main()
