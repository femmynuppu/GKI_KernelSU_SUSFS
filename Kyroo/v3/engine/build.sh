#!/bin/sh
set -eu
dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
target=aarch64-unknown-linux-musl
sysroot=$(rustc --print sysroot)
host=$(rustc -vV | sed -n 's/^host: //p')
linker=$sysroot/lib/rustlib/$host/bin/rust-lld
[ -x "$linker" ] || { printf '%s\n' 'rust-lld was not found' >&2; exit 1; }
mkdir -p "$dir/../module/bin"
export CARGO_TARGET_DIR="$dir/target"
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER="$linker"
registry=$(cd "${CARGO_HOME:-$HOME/.cargo}" && pwd)
# Cargo separates encoded flags with a unit separator so source paths may contain spaces.
CARGO_ENCODED_RUSTFLAGS=$(printf '%s\037' '-Clink-self-contained=yes' '-Ctarget-feature=+crt-static' '-Clink-arg=-z' '-Clink-arg=max-page-size=16384' "--remap-path-prefix=$registry=/cargo" "--remap-path-prefix=$dir=/kyro")
export CARGO_ENCODED_RUSTFLAGS="${CARGO_ENCODED_RUSTFLAGS}--remap-path-prefix=$sysroot=/rust"
cargo build --manifest-path "$dir/Cargo.toml" --locked --target "$target" --release
cp "$dir/target/$target/release/kyro" "$dir/../module/bin/kyro"
chmod 0750 "$dir/../module/bin/kyro"
file "$dir/../module/bin/kyro"
