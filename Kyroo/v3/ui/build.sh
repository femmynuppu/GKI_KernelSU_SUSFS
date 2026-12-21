#!/bin/sh
set -eu
cd "$(dirname -- "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
[ "$(tsc -v)" = "Version 5.9.3" ] || { echo 'Use TypeScript 5.9.3.' >&2; exit 1; }
[ "$(esbuild --version)" = 0.28.2 ] || { echo 'Use esbuild 0.28.2.' >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
tsc -p ui --outDir "$tmp"
for entry in app sheets studio; do
    set --
    if [ "$entry" = app ]; then set -- --format=iife; fi
    esbuild "$tmp/$entry.js" "$@" --minify --target=chrome96 --legal-comments=none --charset=ascii --outfile="$tmp/$entry.min.js"
    node --check "$tmp/$entry.min.js"
    cp "$tmp/$entry.min.js" "module/webroot/$entry.js"
done
