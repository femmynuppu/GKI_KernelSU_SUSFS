#!/system/bin/sh
# shellcheck shell=sh disable=SC1091,SC2034
umask 077
export LC_ALL=C ASH_STANDALONE=1
export PATH=/system/bin:/system/xbin:/vendor/bin
unset LITTLE_CPUS KYRO_FOREGROUND SYSROOT

BB=/data/adb/ksu/bin/busybox
MODULES=/data/adb/modules
MODDIR=$MODULES/kyroo_13t
STATE=/data/adb/kyroo_13t
KYRO_BIN="$MODDIR/bin/kyro"
SYSROOT=''
[ "$(id -u)" = 0 ] && [ "$(getprop ro.product.device)" = aristotle ] || exit 1
[ -d "$MODDIR" ] && [ ! -L "$STATE" ] || exit 1
case "${1:-}" in
    packages)
        [ "$#" = 1 ] || exit 2
        items=$("$BB" timeout 6 pm list packages -3 --user 0) || exit 1
        # shellcheck disable=SC2016
        printf '%s\n' "$items" | "$BB" awk '
            BEGIN {printf "["}
            /^package:[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/ && n<600 {
                sub(/^package:/,"")
                printf "%s\"%s\"", n++ ? "," : "", $0
            }
            END {print "]"}'
        exit $? ;;
    pulse)
        [ "$#" = 3 ] || exit 2
        case "$2" in brief|full) ;; *) exit 2 ;; esac
        case "$3" in *[!0-9,:-]*|"") exit 2 ;; esac
        [ "${#3}" -le 768 ] || exit 2
        exec "$KYRO_BIN" "$2" "$3" ;;
    frames)
        [ "$#" = 1 ] || exit 2
        exec "$KYRO_BIN" frames ;;
    stream|lease)
        [ "$#" = 3 ] || exit 2
        case "$2" in ''|*[!0-9]*) exit 2 ;; esac
        case "$1:$3" in stream:full|stream:brief|lease:full|lease:brief|lease:end) ;; *) exit 2 ;; esac
        exec "$KYRO_BIN" "$@" ;;
    import)
        [ "$#" = 2 ] && [ "${#2}" -le 8192 ] || exit 2
        case "$2" in ""|*[!0-9a-f]*) exit 2 ;; esac
        exec "$KYRO_BIN" import "$2" ;;
    session)
        [ "$#" = 2 ] || exit 2
        case "$2" in
            get|clear|finish) exec "$KYRO_BIN" session "$2" ;;
            *) exit 2 ;;
        esac ;;
    sample|panel)
        [ "$#" = 1 ] || { [ "$#" = 2 ] && [ "$2" = brief ]; } ||
            { [ "$1" = panel ] && [ "$#" = 4 ] && [ "$2" = brief ]; } || exit 2
        if [ "$#" = 4 ]; then
            case "$3" in ''|*[!0-9]*) exit 2 ;; esac
            case "$4" in full|brief) ;; *) exit 2 ;; esac
            "$KYRO_BIN" lease "$3" "$4" >/dev/null 2>&1 || :
            set -- panel brief
        fi
        . "$MODDIR/lib/sample.sh"
        sample "$@"
        exit $? ;;
esac
mkdir -p "$STATE" && chmod 700 "$STATE" || exit 1
. "$MODDIR/lib/config.sh"
. "$MODDIR/lib/perf.sh"
. "$MODDIR/lib/monitor.sh"
. "$MODDIR/lib/memory.sh"
. "$MODDIR/lib/control.sh"
. "$MODDIR/lib/options.sh"
. "$MODDIR/lib/render.sh"

start_monitor() {
    if needs_monitor; then
        [ ! -L "$STATE/watch.request" ] || return 1
        [ -f "$STATE/watch.request" ] || : > "$STATE/watch.request" || return 1
    else
        rm -f "$STATE/watch.request"
    fi
    if "$KYRO_BIN" notify >/dev/null 2>&1; then return 0; fi
    needs_monitor || return 0
    "$KYRO_BIN" watch 9>&- </dev/null >/dev/null 2>&1 &
}

locked() {
    if ! "$BB" flock -n 9; then
        case "${1:-}" in
            # Unlike a periodic tick, lifecycle operations must not get dropped
            # during the watcher's final lock hand-off or a pending change.
            boot|reset|uninstall|memory)
                "$BB" timeout 12 "$BB" flock 9 || { fail "Pemulihan tertunda. KYRO masih menerapkan setelan."; return 4; } ;;
            toggle|apply|status|clocks|profiles|save|restore|delete|generate|-g|options|heat|modes|game|studio|record)
                "$BB" timeout 2 "$BB" flock 9 || { fail "KYRO sedang bekerja. Coba lagi."; return 4; } ;;
            *) fail "KYRO sedang bekerja. Coba lagi."; return 4 ;;
        esac
    fi
    case "${1:-}" in
        reset|uninstall) ;;
        *) read_options || { fail "Setelan perangkat tidak valid. Pulihkan setelan awal."; return 1; } ;;
    esac
    case "${1:-}" in
        generate|-g) [ "$#" = 1 ] && "$KYRO_BIN" generate; return ;;
        modes) shift; game_modes "$@"; return ;;
        game|options|heat)
            blocked && { fail "Modul tidak aktif atau konflik."; return 1; }
            read_config || return 1
            if [ "$1" = heat ]; then shift; set_heat "$@"; return; fi
            if [ "$1" = game ]; then shift; game_set "$@"; return; fi
            shift
            set_options "$@" >&2 && status
            return ;;
        record)
            [ "$#" = 2 ] && ! blocked && valid_apps "$2" || return 2
            case "$2" in -|*,*) return 2 ;; esac
            saved=$("$KYRO_BIN" session get) || return 1
            [ "$saved" = null ] || { fail "KYRO_busy"; return 1; }
            "$KYRO_BIN" session record "$2" 9>&- </dev/null >/dev/null 2>&1 &
            tries=0
            while [ "$tries" -lt 15 ]; do
                sleep 0.08
                saved=$("$KYRO_BIN" session get) || return 1
                if [ "$saved" != null ]; then printf '%s\n' "$saved"; return 0; fi
                tries=$((tries+1))
            done
            fail "KYRO_session"
            return 1 ;;
        studio)
            shift
            read_config || return 1
            if [ "${1:-}" != status ] && blocked; then fail "KYRO_blocked"; return 1; fi
            case "${1:-}" in
                status|set|timing|save|restore|delete|clear|preview|merge) ;;
                *) return 2 ;;
            esac
            "$KYRO_BIN" studio "$@" || return 1
            if [ "$1" != status ] && [ "$1" != preview ]; then start_monitor; fi
            return 0 ;;
        tick)
            if [ "$#" = 2 ]; then
                case "$2" in ''|*[!A-Za-z0-9_.-]*) return 2 ;; esac
                KYRO_FOREGROUND=$2
                set -- tick
            fi
            [ "$#" = 1 ] || return 2
            if blocked; then
                if [ -f "$STATE/render" ]; then render_sync "" || return 1; fi
                if [ -f "$STATE/page-owner" ]; then page_mode 0 || return 1; fi
                rm -f "$STATE/watch.request"
                return 3
            fi
            if [ "$CARE" != 0 ]; then care_tick || : > "$STATE/problem"; fi ;;
        boot)
            [ "$#" = 1 ] || return 2
            dispatch boot || return 1
            blocked && return 0
            rm -f "$STATE/care-alert"
            if [ "$SINGLE_PAGE" = 1 ]; then page_mode 1 || { : > "$STATE/problem"; return 1; }; fi
            return 0 ;;
        reset|uninstall)
            dispatch "$@" || return $?
            rm -f "$STATE/watch.request"
            "$KYRO_BIN" notify >/dev/null 2>&1 || :
            "$KYRO_BIN" session clear >/dev/null 2>&1 || :
            return 0 ;;
    esac
    dispatch "$@"
}
[ ! -L "$STATE/write.lock" ] || exit 1
locked "$@" 9>>"$STATE/write.lock"
