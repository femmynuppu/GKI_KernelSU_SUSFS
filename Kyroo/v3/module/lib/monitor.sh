#!/system/bin/sh
# KernelSU runs this library in BusyBox ash, which supports local variables.
# shellcheck disable=SC3043
# Lightweight read-only condition monitor. It never changes thermal services.

if ! command -v perf_apply >/dev/null 2>&1; then
    [ -n "${MODDIR:-}" ] || return 1
    # shellcheck disable=SC1091
    . "$MODDIR/lib/perf.sh" || return 1
fi

_kyroo_monitor_write_state() {
    local name value target tmp
    name=$1
    value=$2
    case "$name" in routing|reason|pressure|effective|display_pending) ;; *) return 1 ;; esac
    [ ! -L "$STATE" ] || return 1
    mkdir -p "$STATE" 2>/dev/null || return 1
    chmod 0700 "$STATE" 2>/dev/null || true
    target="$STATE/$name"
    [ ! -L "$target" ] || return 1
    if [ -r "$target" ] && [ "$(cat "$target" 2>/dev/null)" = "$value" ]; then
        return 0
    fi
    tmp="$target.$$"
    (umask 077; printf '%s\n' "$value" > "$tmp") || return 1
    mv -f "$tmp" "$target" 2>/dev/null || { rm -f "$tmp"; return 1; }
    chmod 0600 "$target" 2>/dev/null || true
}

_kyroo_monitor_foreground_package() {
    local line component
    command -v dumpsys >/dev/null 2>&1 || return 1
    if command -v timeout >/dev/null 2>&1; then
        line=$(timeout 3 dumpsys activity activities 2>/dev/null |
            grep -m 1 -E 'mResumedActivity|topResumedActivity')
    elif command -v toybox >/dev/null 2>&1; then
        line=$(toybox timeout 3 dumpsys activity activities 2>/dev/null |
            grep -m 1 -E 'mResumedActivity|topResumedActivity')
    else
        return 1
    fi
    [ -n "$line" ] || return 1
    component=$(printf '%s\n' "$line" |
        grep -Eo '[A-Za-z0-9_][A-Za-z0-9._]*/[A-Za-z0-9_.$]+' 2>/dev/null |
        head -n 1)
    [ -n "$component" ] || return 1
    printf '%s\n' "${component%%/*}"
}

_kyroo_monitor_pressure() {
    local meminfo psi available total psi_avg read_values
    meminfo=$(_kyroo_perf_path /proc/meminfo)
    psi=$(_kyroo_perf_path /proc/pressure/memory)
    if [ -r "$meminfo" ]; then
        read_values=$(awk '
            /^MemAvailable:/ && $2 ~ /^[0-9]+$/ { a=$2; found=1 }
            /^MemTotal:/ && $2 ~ /^[0-9]+$/ { t=$2 }
            END { if (found && t > 0 && a >= 0 && a <= t) printf "%d %d\n", a, t }
        ' "$meminfo" 2>/dev/null)
        available=${read_values%% *}
        total=${read_values#* }
        case "$available:$total" in *[!0-9:]*) available='' total='' ;; esac
        if [ -n "$available" ] && [ -n "$total" ] && [ "$total" -gt 0 ]; then
            [ "$((available * 100))" -le "$((total * 10))" ] && { printf '%s\n' low; return 0; }
            printf '%s\n' normal
            return 0
        fi
    fi
    if [ -r "$psi" ]; then
        psi_avg=$(awk '
            /^some / { for (i=1; i<=NF; i++) if ($i ~ /^avg10=/) { sub(/^avg10=/, "", $i); print $i; exit } }
        ' "$psi" 2>/dev/null)
        case "$psi_avg" in *[!0-9.]*|"") ;;
            *) awk -v p="$psi_avg" 'BEGIN { print (p >= 5.0) ? "low" : "normal" }'; return 0 ;;
        esac
    fi
    printf '%s\n' unknown
}

_kyroo_screen_off() {
    timeout 2 dumpsys power 2>/dev/null | grep -Eq 'mWakefulness=(Asleep|Dozing)([[:space:]]|$)'
}

_kyroo_rule_display() {
    local HZ rates
    HZ=$1
    rates=''
    if [ "$HZ" != stock ]; then rates=$(_kyroo_available_hz) || return 1; fi
    _kyroo_apply_display "$rates"
}

# After a thermal limit, request the selected rate once when Android allows it.
# Never clear a thermal vote or force a SurfaceFlinger mode.
_kyroo_resume_display() {
    local rate cap report
    rate=$1
    if [ "$rate" = stock ]; then
        if [ -e "$STATE/display_pending" ]; then rm -f "$STATE/display_pending"; fi
        return 0
    fi
    cap=$(_kyroo_setting_get thermal_limit_refresh_rate) || return 0
    case "$cap" in null|0|60|90|120|144) ;; *) return 0 ;; esac
    if [ "$cap" != null ] && [ "$cap" -gt 0 ] && [ "$cap" -lt "$rate" ]; then
        _kyroo_monitor_write_state display_pending "$rate"
        return $?
    fi
    [ -f "$STATE/display_pending" ] || return 0
    report=$(timeout 2 dumpsys thermalservice 2>/dev/null) || return 0
    [ "$(printf '%s\n' "$report" | "$KYRO_BIN" thermal)" = 0 ] || return 0
    _kyroo_rule_display "$rate" || return 1
    rm -f "$STATE/display_pending"
}

_kyro_studio_sync() {
    if [ -e "$STATE/studio.json" ] || [ -e "$STATE/studio.pending" ]; then
        "$KYRO_BIN" studio sync "$1" "$2" "$3" || return 1
    fi
}

perf_tick() {
    local reason foreground pressure effective rate previous old_rate desired_touch
    local route level thermal_dump last_reason decision asleep context_app layout
    route=''
    foreground=''
    level=unknown
    asleep=0
    if [ "${HEAT:-0}" != 0 ]; then
        if thermal_dump=$(timeout 2 dumpsys thermalservice 2>/dev/null); then
            level=$(printf '%s\n' "$thermal_dump" | "$KYRO_BIN" thermal) || level=unknown
        fi
    fi
    if [ "${SLEEP_MODE:-0}" = 1 ] && _kyroo_screen_off; then asleep=1; fi
    if [ -n "${RULES:-}" ] && [ "$asleep" = 0 ]; then
        if [ -n "${KYRO_FOREGROUND:-}" ]; then foreground=$KYRO_FOREGROUND
        else foreground=$(_kyroo_monitor_foreground_package) || foreground=''; fi
    fi
    decision=$("$KYRO_BIN" choose "$PROFILE" "$HZ" "$TOUCH" "${SLEEP_PROFILE:-battery}" \
        "$asleep" "${HEAT:-0}" "$level" "${foreground:--}" "${RULES:--}") || return 1
    IFS=' ' read -r effective rate desired_touch reason route context_app layout <<EOF
$decision
EOF
    [ "$route" != - ] || route=''
    [ -n "$context_app" ] || return 1
    previous="$PROFILE:$HZ"
    if [ -r "$STATE/effective" ]; then read -r previous < "$STATE/effective" || return 1; fi
    old_rate=${previous#*:}
    # A live upgrade can inherit caps from the retired power rule. Avoid
    # raising a cap or fighting a driver while Android is limiting the phone.
    if [ "$reason" = none ] && [ "$effective" = stock ] && [ "$previous" = "battery:$rate" ] &&
        [ -r "$STATE/reason" ] && read -r last_reason < "$STATE/reason"; then
        case "$last_reason" in
            charging|app|cooldown)
                if ! thermal_dump=$(timeout 2 dumpsys thermalservice 2>/dev/null) ||
                    ! printf '%s\n' "$thermal_dump" | "$KYRO_BIN" thermal | grep -Eq '^[01]$'; then
                    _kyro_studio_sync battery - cooldown || return 1
                    _kyroo_monitor_write_state reason cooldown
                    return $?
                fi ;;
        esac
    fi
    if [ "$effective:$rate" != "$previous" ]; then
        if ! _kyroo_cpu_apply "$effective" || ! _kyroo_gpu_apply "$effective" ||
            { [ "$rate" != "$old_rate" ] && ! _kyroo_rule_display "$rate"; }; then
            _kyroo_cpu_apply "$PROFILE" || :
            _kyroo_gpu_apply "$PROFILE" || :
            _kyroo_rule_display "$HZ" || :
            _kyroo_monitor_write_state effective "$PROFILE:$HZ"
            _kyroo_monitor_write_state reason none
            return 1
        fi
    fi
    if [ "$desired_touch" = 1 ] || [ -e "$STATE/original/touch" ]; then
        if ! _kyroo_apply_touch "$desired_touch" && ! _kyroo_touch_suspended; then
            _kyroo_cpu_apply "$PROFILE" || :
            _kyroo_gpu_apply "$PROFILE" || :
            _kyroo_rule_display "$HZ" || :
            _kyroo_apply_touch "$TOUCH" || :
            _kyroo_monitor_write_state effective "$PROFILE:$HZ"
            _kyroo_monitor_write_state reason none
            return 1
        fi
    fi
    if [ -n "$route" ] || [ -e "$STATE/render" ]; then
        if ! render_sync "$route" "${layout:-shared}"; then
            # An affinity error should not stop display, charge or temperature monitoring.
            _kyroo_monitor_write_state routing unavailable || return 1
        fi
    elif [ -f "$STATE/routing" ]; then
        rm -f "$STATE/routing"
    fi
    _kyro_studio_sync "$effective" "$context_app" "$reason" || return 1
    if [ "${1:-}" = event ]; then
        _kyroo_monitor_write_state effective "$effective:$rate" &&
            _kyroo_monitor_write_state reason "$reason"
        return $?
    fi
    _kyroo_resume_display "$rate" || return 1
    pressure=unknown
    if [ "$GUARD" = 1 ]; then pressure=$(_kyroo_monitor_pressure); fi
    _kyroo_monitor_write_state effective "$effective:$rate" &&
        _kyroo_monitor_write_state pressure "$pressure" &&
        _kyroo_monitor_write_state reason "$reason"
}
