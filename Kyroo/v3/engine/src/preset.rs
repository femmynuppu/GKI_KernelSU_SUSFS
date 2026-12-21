//! Import a portable subset of profile sections. Unknown, privileged and
//! device-specific settings stay in the source file and never become commands.
use crate::{
    Device, Result,
    catalog::{self, Control},
    import,
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

pub const FIELDS: &[(&str, &str, &str)] = &[
    ("CPU", "SCHED_ENERGY_AWARE", "eas"),
    ("CPU", "EAS_SCHED_ENERGY_AWARE", "eas"),
    ("CPU", "LATENCY_SENSITIVE", "topLatency"),
    ("UCLAMP", "LATENCY_SENSITIVE", "topLatency"),
    ("UCLAMP", "UCLAMP_MIN_TOP_APP", "topMin"),
    ("UCLAMP", "UCLAMP_MAX_TOP_APP", "topMax"),
    ("UCLAMP", "UCLAMP_MIN_FG", "fgMin"),
    ("UCLAMP", "UCLAMP_MAX_FG", "fgMax"),
    ("GPU", "GPU_GOVERNOR", "gpuGov"),
    ("GPU", "GPU_MIN_FREQ", "gpuMin"),
    ("GPU", "GED_DVFS_MARGIN", "gpuMargin"),
    ("GPU", "GED_LOADING_STEP", "gpuStep"),
    ("GPU", "GED_BOOST_LEVEL", "gpuBoostLevel"),
    ("GPU", "GED_BOOST_ENABLE", "gpuBoost"),
    ("GPU", "GED_SMART_BOOST", "smartBoost"),
    ("DEVFREQ", "DVF_GOVERNOR", "ddrGov"),
    ("DEVFREQ", "DVF_MIN_FREQ", "ddrMin"),
    ("DEVFREQ", "DVF_MAX_FREQ", "ddrMax"),
    ("DEVFREQ", "TURBO_QOS", "turboQos"),
    ("DVFSRC", "TURBO_QOS", "turboQos"),
    ("UFS", "UFS_GOVERNOR", "ufsGov"),
    ("UFS", "UFS_CLK_ENABLE", "ufsScale"),
    ("FPSGO", "FORCE_ONOFF", "forceFpsgo"),
    ("FPSGO", "BOOST_TA", "boostTa"),
    ("FPSGO", "FBT_BHR_OPP", "headroomOpp"),
    ("FPSGO", "RESCUE_ENABLE", "rescue"),
    ("FPSGO", "ULTRA_RESCUE", "ultraRescue"),
    ("FPSGO", "CPUMASK_HEAVY", "heavyMask"),
    ("FPSGO", "FILTER_F_KMIN", "filterFrames"),
    ("FPSGO", "FLOOR_BOUND", "floorBound"),
    ("FPSGO", "DOWN_THROTTLE", "downThrottle"),
    ("FPSGO", "RESCUE_PERCENT", "rescuePercent"),
    ("FPSGO", "RESCUE_ENHANCE_F", "rescueEnhance"),
    ("FPSGO", "FSTB_TUNE_QUANTILE", "quantile"),
    ("GBE", "GBE_ENABLE", "gbe"),
    ("GBE", "ENABLE", "gbe"),
    ("GBE", "MAGT_FPSDROP_THRS", "dropThreshold"),
    ("TOUCH", "GAME_MODE", "touchGame"),
    ("TOUCH", "THP_SMOOTH", "touchSmooth"),
    ("VM", "SWAPPINESS", "swap"),
    ("VM", "STAT_INTERVAL", "stat"),
    ("VM", "WATERMARK_SCALE_FACTOR", "watermark"),
    ("VM", "WMARK_SCALE", "watermark"),
    ("VM", "MGLRU_MIN_TTL_MS", "ttl"),
    ("VM", "COMPACTION_PROACTIVENESS", "compaction"),
    ("VM", "SCHED_SCHEDSTATS", "schedStats"),
    ("VM", "MGLRU", "mglru"),
    ("VM", "MGLRU_ENABLED", "mglru"),
];

fn mapped(section: &str, key: &str) -> Option<&'static str> {
    FIELDS
        .iter()
        .find(|(s, k, _)| *s == section && *k == key)
        .map(|entry| entry.2)
}

fn resolve<'a>(control: &'a Control, value: &str) -> Option<&'a str> {
    let requested = match (control.unit, value) {
        ("bool", "true" | "1" | "Y") => {
            if control.choices.iter().any(|v| v == "Y") {
                "Y"
            } else {
                "1"
            }
        }
        ("bool", "false" | "0" | "N") => {
            if control.choices.iter().any(|v| v == "N") {
                "N"
            } else {
                "0"
            }
        }
        _ => value,
    };
    control
        .choices
        .iter()
        .find(|v| {
            if control.unit == "mask-lru" {
                let mask = |s: &str| {
                    s.strip_prefix("0x")
                        .map_or_else(|| s.parse::<u8>().ok(), |n| u8::from_str_radix(n, 16).ok())
                };
                return mask(v).is_some_and(|n| Some(n) == mask(requested));
            }
            if control.unit == "%" {
                if *v == "max" && matches!(requested, "100" | "100.0" | "100.00") {
                    return true;
                }
                if let (Ok(a), Ok(b)) = (v.parse::<u8>(), requested.parse::<u8>()) {
                    return a == b;
                }
                if let Some((a, tail)) = v.split_once('.')
                    && tail.bytes().all(|c| c == b'0')
                {
                    return a == requested;
                }
            }
            v.as_str() == requested
        })
        .map(String::as_str)
}
pub fn preview(dev: &Device, scope: &str, hex: &str) -> Result<Value> {
    let text = import::decode(hex)?;
    let mut zone = "";
    let mut skipped = 0;
    let mut chosen = BTreeMap::new();
    let rows = catalog::discover(dev);
    let mut found_app = false;
    for s in text.lines().map(str::trim) {
        if s.is_empty() || s.starts_with('#') || s.starts_with(';') {
            continue;
        }
        if s.starts_with('[') {
            zone = s
                .strip_prefix('[')
                .and_then(|x| x.strip_suffix(']'))
                .unwrap_or("");
            continue;
        }
        let Some((key, raw)) = s.split_once('=') else {
            skipped += 1;
            continue;
        };
        let value = raw.trim().trim_matches('"');
        let key = key.trim();
        let mut pairs = Vec::new();
        if zone.is_empty() && key == scope && crate::package(scope) {
            if found_app {
                return Err("duplicate");
            }
            found_app = true;
            let mut parts = value.split(';').map(str::trim);
            if !matches!(
                parts.next(),
                Some("performance" | "balanced" | "powersave" | "powersave+")
            ) {
                skipped += 1;
                continue;
            }
            for item in parts {
                let Some((directive, setting)) = item.split_once('=') else {
                    skipped += 1;
                    continue;
                };
                let id = match directive.trim() {
                    "gbe" => "gbe",
                    "dram_min" => "ddrMin",
                    "uclamp_max" => "topMax",
                    _ => {
                        skipped += 1;
                        continue;
                    }
                };
                pairs.push((id.to_owned(), setting.trim()));
            }
        } else if zone == "CPU"
            && matches!(
                key,
                "GOVERNOR" | "UP_RATE_LIMIT_US" | "DOWN_RATE_LIMIT_US" | "MIN_FREQS"
            )
        {
            let list: Vec<_> = value.split_ascii_whitespace().collect();
            if !matches!(list.len(), 1 | 3) {
                skipped += 1;
                continue;
            }
            let suffix = match key {
                "GOVERNOR" => "Gov",
                "UP_RATE_LIMIT_US" => "Up",
                "MIN_FREQS" => "Min",
                _ => "Down",
            };
            for (i, id) in [0, 4, 7].iter().enumerate() {
                pairs.push((
                    format!("cpu{id}{suffix}"),
                    list[if list.len() == 1 { 0 } else { i }],
                ));
            }
        } else if let Some(id) = mapped(zone, key) {
            pairs.push((id.to_owned(), value));
        } else {
            skipped += 1;
            continue;
        }
        for (id, raw) in pairs {
            let Some(row) = rows
                .iter()
                .find(|r| r.id == id && (!r.global || scope == "global"))
            else {
                skipped += 1;
                continue;
            };
            if let Some(v) = resolve(row, raw) {
                if let Some(prev) = chosen.insert(id, v)
                    && prev != v
                {
                    return Err("duplicate");
                }
            } else {
                skipped += 1;
            }
        }
    }
    Ok(json!({"values":chosen,"skipped":skipped}))
}
