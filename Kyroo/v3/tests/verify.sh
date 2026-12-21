#!/bin/sh
# All Android files, bridge calls and driver writes in this suite are simulated.
set -eu
cd "$(dirname -- "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
export PYTHONDONTWRITEBYTECODE=1
unset SYSROOT FIXTURE_STATE KYRO_BIN
mkdir -p release
(
    cd engine
    cargo fmt --all -- --check
    cargo clippy --locked --all-targets -- -D warnings
    cargo clippy --locked --all-targets --features testbed -- -D warnings
    cargo test --locked
    cargo build --locked --features testbed
)
sh engine/build.sh
sh ui/build.sh
python3 -B package.py --module-only
shellcheck -s sh module/*.sh module/lib/*.sh engine/build.sh ui/build.sh tests/verify.sh tests/arm64/*.sh
for script in module/*.sh module/lib/*.sh; do sh -n "$script"; done
for name in installer integration heat10 options8 backup8 render8 generate8 thermal9 studio runtime device; do
    echo "Running $name"
    python3 -B "tests/$name.py"
done
python3 -B tests/packaging.py
sh tests/perf-engine.sh
sh tests/memory_test.sh
node tests/lab.cjs
node tests/web.cjs
node tests/advanced.cjs
node tests/end-to-end.cjs
node tests/timing.cjs
if [ -x ../../.codex/android/bin/kam ]; then
    ../../.codex/android/bin/kam check --json --fail-on-error module
elif command -v kam >/dev/null 2>&1; then
    kam check --json --fail-on-error module
else
    printf '%s\n' 'Optional KAM check skipped (tool unavailable).'
fi
echo 'KYRO Modules offline verification passed.'
