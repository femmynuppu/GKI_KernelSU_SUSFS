#!/bin/sh
# Optional macOS test. Use local Alpine inputs only, with a fresh guest for each run.
set -eu
cd "$(dirname -- "$0")/../.."
if [ "$#" -ne 2 ] || [ "$(uname -sm)" != "Darwin arm64" ]; then
    echo 'Usage on Apple silicon: sh tests/arm64/launch.sh /path/to/linux-virt.apk /path/to/busybox-static.apk' >&2
    exit 2
fi
verify_file() {
    [ "$(shasum -a 256 "$1" | cut -d' ' -f1)" = "$2" ] || {
        echo "Unexpected Alpine input hash. See TESTING.md." >&2
        exit 1
    }
}
verify_file "$1" 8b1d06f5c41b684a11a3886cda851a3a8edbf487cf1cad4c72cc0150333ce2f3
verify_file "$2" 7da9066dac6d32fd2f308b6f43940efa04c2b96efb139a9900fa322cb65b9363
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
tar -xOf "$1" boot/vmlinuz-virt > "$work/efi"
tar -xOf "$2" bin/busybox.static > "$work/busybox"
python3 - "$work" <<'PY'
import struct
import sys
import zlib
from pathlib import Path
base = Path(sys.argv[1])
data = (base / "efi").read_bytes()
if data[4:8] != b"zimg" or data[24:28] != b"gzip":
    raise ValueError("Unexpected EFI compression")
image = zlib.decompress(data[struct.unpack_from("<I", data, 8)[0]:], 31)
if image[56:60] != b"ARMd":
    raise ValueError("Expected Linux ARM64 Image")
(base / "Image").write_bytes(image)
PY
swiftc tests/arm64/Guest.swift -o "$work/guest"
cat > "$work/allow.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>com.apple.security.virtualization</key><true/></dict></plist>
PLIST
codesign --sign - --force --entitlements "$work/allow.plist" "$work/guest"
zip="release/KYRO-Modules-13T-$(sed -n 's/^version=//p' module/module.prop).zip"
if [ -n "${BASELINE_ZIP:-}" ]; then
    verify_file "$BASELINE_ZIP" 8ee0e57ba272fe27834a51e35a959fba9960efe154406299e9c10eecc55ded31
    zip=$BASELINE_ZIP
fi
python3 -B tests/arm64/fixture.py "$work/busybox" "$work/guest.cpio" "$zip"
runs=1
while [ "$runs" -le "${REPEATS:-1}" ]; do
    echo "VM $runs"
    "$work/guest" "$work/Image" "$work/guest.cpio" > "$work/console"
    tr -d '\r' < "$work/console"
    grep -q 'KYRO ARM64 PASS' "$work/console"
    grep -q 'WATCH_PSS_KiB [1-9]' "$work/console"
    if grep -q 'KYRO ARM64 FAIL' "$work/console"; then exit 1; fi
    runs=$((runs+1))
done
