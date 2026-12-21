#!/bin/sh
# Functions below are called by traps and by the sourced installer.
# shellcheck disable=SC2329,SC1091
# Runs only as PID 1 inside the disposable test guest. No host or phone mounts.
[ "$$" = 1 ] && [ -f /fixture-only ] && [ -f /synthetic-proc/stat ] || exit 77
/bin/busybox mount -t devtmpfs devtmpfs /dev || exit 1
exec </dev/console >/dev/console 2>&1
/bin/busybox --install -s /system/bin
export PATH=/system/bin:/bin
set -eu
step=start
finish() {
    result=$?
    if [ "$result" != 0 ]; then echo "KYRO ARM64 FAIL $step ($result)"; fi
    /bin/busybox poweroff -f
}
trap finish EXIT
mount -t proc proc /proc
echo "KYRO guest $(uname -m) $(uname -r)"
MODPATH=/data/adb/modules/kyroo_13t
KSU=true API=35
export KSU API MODPATH
state=/data/adb/kyroo_13t
engine=$MODPATH/bin/kyro
bridge() { /bin/busybox sh "$MODPATH/kyroo.sh" "$@"; }
abort() { echo "$*"; exit 41; }
set_perm() { chown "$2:$3" "$1" && chmod "$4" "$1"; }
ui_print() { echo "$*"; }
step=installer
. "$MODPATH/customize.sh"
if [ ! -f "$engine" ]; then
    grep -q '^version=v2.0.0-alpha.11$' "$MODPATH/module.prop"
    engine=$MODPATH/bin/kyroo-metrics
    echo 'KYRO Alpha 11 baseline'
else
    "$engine" version
fi
sha256sum "$engine"
step=real-proc
"$engine" brief - > /tmp/real
grep -Eq '"ramTotal":[1-9][0-9]+' /tmp/real
mount --move /proc /real
mount -o bind /synthetic-proc /proc
step=boot
/bin/busybox sh "$MODPATH/boot-completed.sh"
step=baseline
bridge toggle guard 1 | grep -q '"guard":1'
# Compare only the persistent watcher, with identical configuration and a
# settled sample after each implementation's first six-second tick.
sleep 7.5
count=0
for p in /real/[0-9]*; do
    [ -f "$p/cmdline" ] || continue
    line=$(tr '\0' ' ' <"$p/cmdline" 2>/dev/null) || continue
    case "$line" in
        *"/kyro watch "*|*"/kyroo.sh watch "*)
            count=$((count+1))
            awk '$1=="Rss:"{rss=$2}$1=="Pss:"{pss=$2}
                END{print "WATCH_PSS_KiB",pss,"WATCH_RSS_KiB",rss}' "$p/smaps_rollup"
            ;;
    esac
done
[ "$count" = 1 ]
if [ "$engine" = "$MODPATH/bin/kyroo-metrics" ]; then
    echo 'KYRO ARM64 PASS (watcher reference only)'
    exit 0
fi
step=readback
bridge status | grep -q '"blocked":false'
bridge pulse full - | grep -q '"ramTotal":11728120'
bridge panel brief | grep -q '"surfaceHz":120'
bridge generate | grep -q '"compatible":true'
bridge import 612e623d62616c616e636564 | grep -q '"package":"a.b"'
step=tuning
bridge studio set global swap 60 0 | grep -q '"swap":"60"'
[ "$(cat /proc/sys/vm/swappiness)" = 60 ]
step=profile
bridge apply balanced 144 0 0 0 0 1 - com.example.arcade:performance:120 0 | grep -q '"profile":"balanced"'
[ "$(cat "$state/effective")" = performance:120 ]
[ "$(cat /proc/sys/net/ipv4/tcp_congestion_control)" = bbr ]
step=thermal
echo 'Thermal Status: 3' >/fixtures/thermal
bridge heat now 1 | grep -q '"heat":2'
grep -q '^thermal$' "$state/reason"
echo 'Thermal Status: 0' >/fixtures/thermal
bridge heat now 0 | grep -q '"heat":0'
[ "$(cat "$state/effective")" = performance:120 ]
step=stream
sample_memory() {
    echo "KYRO RSS $1"
    for f in /real/[0-9]*/status; do
        if grep -q '^Name:.*kyro$' "$f" 2>/dev/null; then
            dir=${f%/*}
            role=$(tr '\0' ' ' <"$dir/cmdline" | awk '{print $2}') || continue
            case "$role" in watch|stream|session) ;; *) continue ;; esac
            awk -v role="$role" '$1=="VmRSS:"{r=$2}$1=="RssAnon:"{a=$2}$1=="Threads:"{t=$2}
                END{print "ROLE",role,"RSS_KiB",r,"Anon_KiB",a,"Threads",t}' "$f" || :
        fi
    done
}
sample_memory idle
bridge stream 11223344 brief >/tmp/stream &
stream_pid=$!
sleep 0.22
bridge lease 11223344 full >/dev/null
sleep 1
sample_memory live
step=foreground
echo 'topResumedActivity=ActivityRecord{ba u0 com.example.launcher/.Main}' >/fixtures/top
"$engine" notify
sleep 0.3
"$engine" notify
sleep 0.55
"$engine" notify
sleep 0.3
[ "$(cat "$state/effective")" = balanced:144 ]
echo 'topResumedActivity=ActivityRecord{ba u0 com.example.arcade/.Main}' >/fixtures/top
"$engine" notify
sleep 0.8
"$engine" notify
sleep 0.35
[ "$(cat "$state/effective")" = performance:120 ]
bridge lease 11223344 end >/dev/null
wait "$stream_pid"
[ "$(wc -l </tmp/stream)" -ge 2 ]
step=session
bridge record com.example.arcade | grep -q '"phase":"active"'
sample_memory record
bridge session finish | grep -q '"phase":"ready"'
bridge session clear | grep -q null
step=watch
[ -S "$state/wake.sock" ]
sample_memory after
step=reset
hold_lock() {
    /bin/busybox flock 8
    touch /tmp/lock-ready
    sleep 0.3
}
hold_lock 8>"$state/write.lock" &
holder=$!
while [ ! -e /tmp/lock-ready ]; do sleep 0.025; done
bridge reset | grep -q '"profile":"stock"'
wait "$holder"
[ "$(cat /proc/sys/vm/swappiness)" = 80 ]
[ "$(cat /proc/sys/net/ipv4/tcp_congestion_control)" = cubic ]
step=uninstall
/bin/busybox sh "$MODPATH/uninstall.sh"
sleep 1
[ ! -e "$state/config" ] && [ ! -S "$state/wake.sock" ] || exit 1
sample_memory end
[ ! -e "$state/game.sock" ]
[ ! -e "$state/view-11223344.sock" ]
[ -z "$(find /data/adb -name '*.log')" ]
echo 'KYRO ARM64 PASS'
exit 0
