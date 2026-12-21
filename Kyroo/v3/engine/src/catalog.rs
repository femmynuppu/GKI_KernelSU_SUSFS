use crate::{Device, Result, bounded};
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

#[derive(Clone, Debug, Serialize)]
pub struct Control {
    pub id: String,
    pub group: &'static str,
    pub value: Option<String>,
    pub choices: Vec<String>,
    pub unit: &'static str,
    pub global: bool,
    #[serde(skip)]
    pub path: PathBuf,
    #[serde(skip)]
    pub decrease_only: bool,
}

pub fn token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 48
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}
// cgroup v2 prints whole percentages with two decimal places. Some 13T
// kernels also return "max" for 100 percent. Use one form across re-scans.
fn canonical(id: &str, value: &str) -> Option<String> {
    if !matches!(id, "topMin" | "topMax" | "fgMin" | "fgMax") {
        return token(value).then(|| value.to_owned());
    }
    let upper = id.ends_with("Max");
    if value == "max" && upper {
        return Some("max".into());
    }
    let (whole, fraction) = value.split_once('.').unwrap_or((value, ""));
    if whole.is_empty()
        || whole.len() > 3
        || fraction.len() > 2
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|n| n.is_ascii_digit())
    {
        return None;
    }
    let number = whole.parse::<u8>().ok()?;
    if number == 100 && upper && fraction.bytes().all(|n| n == b'0') {
        Some("max".into())
    } else if number < 100 || number == 100 && fraction.bytes().all(|n| n == b'0') {
        Some(format!("{number}.{fraction:0<2}"))
    } else {
        None
    }
}
impl Control {
    pub fn current(&self) -> Option<String> {
        let raw = bounded(&self.path, 128).ok()?;
        let v = raw.trim();
        canonical(&self.id, v)
    }
    pub fn writable(&self) -> bool {
        self.value.is_some()
            && !self.choices.is_empty()
            && fs::symlink_metadata(&self.path)
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o222 != 0)
    }
    pub fn validate(&self, target: &str) -> Result<()> {
        if self.writable() && self.choices.iter().any(|v| v == target) {
            Ok(())
        } else {
            Err("unsupported")
        }
    }
    pub fn write(&self, old: &str, new: &str) -> Result<()> {
        if self.current().as_deref() != Some(old) || !token(new) {
            return Err("changed");
        }
        if old == new {
            return Ok(());
        }
        if self.path.is_symlink() {
            return Err("unsafe");
        }
        // Never create a missing control or change the driver's mode/owner.
        let mut file = fs::OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(&self.path)
            .map_err(|_| "readonly")?;
        // sysfs expects a single payload, including the line ending.
        let payload = format!("{new}\n");
        if file.write(payload.as_bytes()).map_err(|_| "write")? != payload.len() {
            return Err("write");
        }
        drop(file);
        if self.current().as_deref() != Some(new) {
            return Err("readback");
        }
        Ok(())
    }
}
fn words(value: &str) -> Vec<String> {
    value
        .split_ascii_whitespace()
        .filter(|v| token(v))
        .take(96)
        .map(str::to_owned)
        .collect()
}
fn nums(value: &[u64]) -> Vec<String> {
    value.iter().map(u64::to_string).collect()
}
fn toggles(v: &str) -> Vec<String> {
    match v {
        "Y" | "N" => words("N Y"),
        "1" | "0" => words("0 1"),
        _ => vec![],
    }
}

struct Catalog<'a> {
    dev: &'a Device,
    rows: Vec<Control>,
}
impl Catalog<'_> {
    fn add(
        &mut self,
        id: &str,
        group: &'static str,
        path: &str,
        unit: &'static str,
        mut choices: Vec<String>,
    ) {
        let global = matches!(group, "battery" | "memory" | "network" | "system");
        let value = self.dev.read(path).and_then(|v| canonical(id, &v));
        let path = self.dev.root.join(path);
        if value.is_none()
            || !fs::symlink_metadata(&path)
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o222 != 0)
        {
            choices.clear();
        }
        self.rows.push(Control {
            id: id.to_owned(),
            group,
            path,
            unit,
            choices,
            value,
            global,
            decrease_only: group == "battery",
        });
    }
    fn first_number(
        &mut self,
        id: &str,
        group: &'static str,
        paths: &[&str],
        unit: &'static str,
        choices: &[u64],
    ) {
        let path = paths
            .iter()
            .find(|p| self.dev.root.join(p).is_file())
            .copied()
            .unwrap_or(paths[0]);
        self.number(id, group, path, unit, choices);
    }
    fn number(
        &mut self,
        id: &str,
        group: &'static str,
        path: &str,
        unit: &'static str,
        choices: &[u64],
    ) {
        let options = if self
            .dev
            .read(path)
            .is_some_and(|v| v.parse::<u64>().is_ok())
        {
            nums(choices)
        } else {
            vec![]
        };
        self.add(id, group, path, unit, options);
    }
    fn flag(&mut self, id: &str, group: &'static str, paths: &[&str]) {
        let path = paths
            .iter()
            .find(|p| self.dev.root.join(p).is_file())
            .copied()
            .unwrap_or(paths[0]);
        let options = self.dev.read(path).map_or_else(Vec::new, |v| toggles(&v));
        self.add(id, group, path, "bool", options);
    }
    fn governor(&mut self, id: &str, group: &'static str, path: &str, companions: &str) {
        let available = self
            .dev
            .read(companions)
            .map_or_else(Vec::new, |v| words(&v));
        let mut options = available
            .iter()
            .filter(|v| {
                matches!(
                    v.as_str(),
                    "schedutil"
                        | "sugov_ext"
                        | "walt"
                        | "mtk_schedutil"
                        | "ondemand"
                        | "conservative"
                        | "powersave"
                        | "simple_ondemand"
                        | "mtk_dvfsrc"
                        | "mali_ondemand"
                        | "interactive"
                        | "performance"
                )
            })
            .cloned()
            .collect();
        if !self.dev.read(path).is_some_and(|v| available.contains(&v)) {
            options = vec![];
        }
        self.add(id, group, path, "gov", options);
    }
    fn freq(
        &mut self,
        id: &str,
        group: &'static str,
        base: &str,
        unit: &'static str,
        minimum: bool,
    ) {
        let prefix = if group == "cpu" { "scaling_" } else { "" };
        let min_path = format!("{base}/{prefix}min_freq");
        let max_path = format!("{base}/{prefix}max_freq");
        let lo = self.dev.read(&min_path).and_then(|v| v.parse::<u64>().ok());
        let hi = self.dev.read(&max_path).and_then(|v| v.parse::<u64>().ok());
        let mut points = Vec::<u64>::new();
        if let (Some(low), Some(high), Some(text)) = (
            lo,
            hi,
            self.dev
                .read(&format!("{base}/{prefix}available_frequencies")),
        ) {
            let all = text
                .split_ascii_whitespace()
                .map(str::parse::<u64>)
                .collect::<std::result::Result<Vec<_>, _>>();
            if let Ok(mut list) = all
                && list.len() <= 128
                && low > 0
                && high >= low
                && list.contains(&low)
                && list.contains(&high)
            {
                list.sort_unstable();
                list.dedup();
                // Keep frequency floors below 75% of the currently allowed ceiling.
                points = list
                    .into_iter()
                    .filter(|n| {
                        *n > 0
                            && if minimum {
                                *n <= high.saturating_mul(3) / 4
                            } else {
                                *n >= low && *n <= high
                            }
                    })
                    .collect();
            }
        }
        self.add(
            id,
            group,
            if minimum { &min_path } else { &max_path },
            unit,
            nums(&points),
        );
    }
}

pub fn discover(dev: &Device) -> Vec<Control> {
    let mut c = Catalog {
        dev,
        rows: Vec::with_capacity(80),
    };
    for index in [0, 4, 7] {
        let base = format!("sys/devices/system/cpu/cpufreq/policy{index}");
        c.governor(
            &format!("cpu{index}Gov"),
            "cpu",
            &format!("{base}/scaling_governor"),
            &format!("{base}/scaling_available_governors"),
        );
        c.freq(&format!("cpu{index}Min"), "cpu", &base, "kHz", true);
        for (key, rel) in [("Up", "up_rate_limit_us"), ("Down", "down_rate_limit_us")] {
            let paths = ["schedutil", "sugov_ext", "mtk_schedutil"]
                .map(|dir| format!("{base}/{dir}/{rel}"));
            let p = paths
                .iter()
                .find(|p| dev.root.join(p).is_file())
                .unwrap_or(&paths[0]);
            c.number(
                &format!("cpu{index}{key}"),
                "cpu",
                p,
                "us",
                &[250, 500, 1000, 2000, 4000, 8000, 12000, 16000, 20000, 32000],
            );
        }
    }
    c.flag("eas", "scheduler", &["proc/sys/kernel/sched_energy_aware"]);
    for (key, task) in [("top", "top-app"), ("fg", "foreground")] {
        let root = ["dev/cpuctl", "sys/fs/cgroup", "sys/fs/cgroup/cpu"]
            .into_iter()
            .map(|d| format!("{d}/{task}"))
            .find(|p| dev.root.join(p).is_dir())
            .unwrap_or_else(|| format!("dev/cpuctl/{task}"));
        for (suffix, key2, vals) in [
            ("min", "Min", &[0_u64, 5, 10, 15, 20, 25, 30, 40, 50][..]),
            ("max", "Max", &[50, 60, 70, 80, 85, 90, 95, 100][..]),
        ] {
            let p = format!("{root}/cpu.uclamp.{suffix}");
            let choices = vals
                .iter()
                .map(|n| {
                    if *n == 100 && suffix == "max" {
                        "max".into()
                    } else {
                        format!("{n}.00")
                    }
                })
                .collect();
            c.add(&format!("{key}{key2}"), "scheduler", &p, "%", choices);
        }
        c.flag(
            &format!("{key}Latency"),
            "scheduler",
            &[&format!("{root}/cpu.uclamp.latency_sensitive")],
        );
    }
    let mali = "sys/class/devfreq/13000000.mali";
    c.governor(
        "gpuGov",
        "gpu",
        &format!("{mali}/governor"),
        &format!("{mali}/available_governors"),
    );
    c.freq("gpuMin", "gpu", mali, "Hz", true);
    c.flag(
        "smartBoost",
        "gpu",
        &["sys/module/ged/parameters/ged_smart_boost"],
    );
    c.flag(
        "gpuBoost",
        "gpu",
        &[
            "sys/module/ged/parameters/ged_boost_enable",
            "sys/module/ged/parameters/boost_gpu_enable",
        ],
    );
    c.flag(
        "frameOptimize",
        "gpu",
        &["sys/kernel/ged/hal/frame_base_optimize"],
    );
    c.number(
        "gpuMargin",
        "gpu",
        "sys/module/ged/parameters/gpu_dvfs_margin",
        "",
        &[0, 5, 10, 15, 20, 25, 30],
    );
    c.number(
        "gpuStep",
        "gpu",
        "sys/module/ged/parameters/gpu_loading_base_dvfs_step",
        "",
        &[1, 2, 3, 4, 5, 6],
    );
    c.number(
        "gpuBoostLevel",
        "gpu",
        "sys/kernel/ged/hal/gpu_boost_level",
        "",
        &[0, 1, 2, 3, 4, 5],
    );
    let ddr = "sys/class/devfreq/mtk-dvfsrc-devfreq";
    c.governor(
        "ddrGov",
        "bus",
        &format!("{ddr}/governor"),
        &format!("{ddr}/available_governors"),
    );
    c.freq("ddrMin", "bus", ddr, "raw", true);
    c.freq("ddrMax", "bus", ddr, "raw", false);
    c.flag(
        "turboQos",
        "bus",
        &[
            "sys/module/mtk_dvfsrc/parameters/turbo_qos",
            "sys/kernel/mtk_dvfsrc/turbo_qos",
        ],
    );
    let ufs = "sys/class/devfreq/112b0000.ufshci";
    c.governor(
        "ufsGov",
        "bus",
        &format!("{ufs}/governor"),
        &format!("{ufs}/available_governors"),
    );
    c.flag(
        "ufsScale",
        "bus",
        &["sys/devices/platform/soc/112b0000.ufshci/clkscale_enable"],
    );
    for (k, p) in [
        ("fpsgo", "sys/kernel/fpsgo/common/enable"),
        ("boostTa", "sys/module/fbt_cpu/parameters/boost_ta"),
        ("rescue", "sys/module/fbt_cpu/parameters/rescue_enable"),
        ("ultraRescue", "sys/module/fbt_cpu/parameters/ultra_rescue"),
        (
            "filterFrames",
            "sys/module/fbt_cpu/parameters/filter_f_kmin",
        ),
        ("gbe", "sys/kernel/gbe/gbe_enable"),
        ("touchBoost", "proc/touch_boost/enable"),
        ("touchTa", "proc/touch_boost/boost_ta"),
        ("touchFg", "proc/touch_boost/boost_fg"),
        ("touchGame", "proc/touchpanel/game_switch_enable"),
        ("touchSmooth", "sys/class/touch/touch_dev/touch_thp_smooth"),
        ("touchDeboost", "proc/touch_boost/deboost_when_render"),
        ("fpsGame", "sys/kernel/fpsgo/common/fpsgo_game_enable"),
        ("vip", "sys/kernel/fpsgo/fbt/boost_VIP"),
        ("blcBoost", "sys/kernel/fpsgo/fbt/blc_boost"),
        (
            "fstbSelf",
            "sys/kernel/fpsgo/fstb/fstb_self_ctrl_fps_enable",
        ),
        ("gbeSecond", "sys/kernel/gbe/gbe_enable2"),
    ] {
        let alt = match k {
            "fpsgo" => "sys/kernel/fpsgo/common/fpsgo_enable",
            "gbe" => "sys/kernel/gbe/gbe_enable1",
            "boostTa" => "sys/kernel/fpsgo/fbt/boost_ta",
            "rescue" => "sys/kernel/fpsgo/fbt/rescue_enable",
            "ultraRescue" => "sys/kernel/fpsgo/fbt/ultra_rescue",
            "filterFrames" => "sys/kernel/fpsgo/fbt/filter_f_kmin",
            "touchGame" => "proc/touchscreen/game_mode",
            _ => p,
        };
        c.flag(
            k,
            if k.starts_with("touch") {
                "touch"
            } else {
                "game"
            },
            &[alt, p],
        );
    }
    c.number(
        "forceFpsgo",
        "game",
        "sys/kernel/fpsgo/common/force_onoff",
        "mode",
        &[0, 1, 2],
    );
    c.first_number(
        "heavyMask",
        "game",
        &[
            "sys/kernel/fpsgo/fbt/cpumask_heavy",
            "sys/module/fbt_cpu/parameters/cpumask_heavy",
        ],
        "mask",
        &[112, 240, 255],
    );
    c.number(
        "ufsDelay",
        "bus",
        "sys/devices/platform/soc/112b0000.ufshci/clkgate_delay_ms",
        "ms",
        &[10, 20, 30, 50, 80, 100, 150, 200],
    );
    for (k, p) in [
        ("magtAverage", "advice_bat_avg_current"),
        ("magtMax", "advice_bat_max_current"),
    ] {
        c.add(
            k,
            "game",
            &format!("sys/module/mtk_perf_ioctl_magt/parameters/{p}"),
            "mA",
            vec![],
        );
    }
    for (k, p, values) in [
        (
            "rescuePercent",
            "rescue_percent",
            &[10, 20, 30, 40, 50, 60, 70, 80, 90][..],
        ),
        (
            "floorBound",
            "floor_bound",
            &[1, 2, 3, 4, 5, 6, 7, 8, 9, 10][..],
        ),
        ("headroomOpp", "bhr_opp", &[0, 1, 2, 3, 4, 5][..]),
        (
            "rescueEnhance",
            "rescue_enhance_f",
            &[0, 5, 10, 15, 20, 25, 30][..],
        ),
        ("downThrottle", "down_throttle", &[0, 1, 2, 3, 4][..]),
    ] {
        let first = if k == "headroomOpp" {
            "sys/kernel/fpsgo/fstb/fbt_bhr_opp".to_owned()
        } else {
            format!("sys/kernel/fpsgo/fbt/{p}")
        };
        c.first_number(
            k,
            "game",
            &[
                &first,
                &format!("sys/module/fbt_cpu/parameters/{p}"),
                &format!("sys/module/mtk_fpsgo/parameters/{p}"),
            ],
            "",
            values,
        );
    }
    c.first_number(
        "quantile",
        "game",
        &[
            "sys/kernel/fpsgo/fstb/fstb_tune_quantile",
            "sys/kernel/fpsgo/fstb/quantile",
        ],
        "%",
        &[50, 70, 80, 90, 95, 99],
    );
    c.number(
        "dropThreshold",
        "game",
        "sys/module/mtk_perf_ioctl_magt/parameters/fpsdrop_thrs",
        "",
        &[1, 2, 3, 4, 5, 6],
    );
    for (k, path, unit, opts) in [
        (
            "swap",
            "proc/sys/vm/swappiness",
            "",
            &[5, 10, 20, 30, 40, 50, 60, 80, 100, 120, 140, 160, 180, 200][..],
        ),
        (
            "stat",
            "proc/sys/vm/stat_interval",
            "s",
            &[1, 2, 3, 5, 10][..],
        ),
        (
            "watermark",
            "proc/sys/vm/watermark_scale_factor",
            "",
            &[10, 20, 30, 40, 50, 60, 80, 100][..],
        ),
        (
            "compaction",
            "proc/sys/vm/compaction_proactiveness",
            "",
            &[0, 5, 10, 15, 20, 30, 40, 50][..],
        ),
        (
            "cache",
            "proc/sys/vm/vfs_cache_pressure",
            "",
            &[50, 60, 70, 80, 90, 100, 120, 140, 160][..],
        ),
        (
            "ttl",
            "sys/kernel/mm/lru_gen/min_ttl_ms",
            "ms",
            &[0, 100, 250, 500, 1000, 1500, 2000][..],
        ),
        (
            "fastOpen",
            "proc/sys/net/ipv4/tcp_fastopen",
            "",
            &[0, 1, 2, 3][..],
        ),
    ] {
        c.number(
            k,
            if k == "fastOpen" { "network" } else { "memory" },
            path,
            unit,
            opts,
        );
    }
    c.flag(
        "schedStats",
        "memory",
        &["proc/sys/kernel/sched_schedstats"],
    );
    c.flag(
        "autoCork",
        "network",
        &["proc/sys/net/ipv4/tcp_autocorking"],
    );
    c.flag("vmaRead", "memory", &["sys/kernel/mm/swap/vma_ra_enabled"]);
    let lru = "sys/kernel/mm/lru_gen/enabled";
    let mask = dev.read(lru);
    let options = match mask.as_deref() {
        Some("0x0007" | "0x0003" | "0x0001") => words("0x0001 0x0003 0x0007"),
        Some("1" | "3" | "7") => words("1 3 7"),
        _ => vec![],
    };
    c.add("mglru", "memory", lru, "mask-lru", options);
    c.number(
        "chargeEnd",
        "battery",
        "sys/class/power_supply/battery/charge_control_end_threshold",
        "%",
        &(75..=90).collect::<Vec<_>>(),
    );
    c.number(
        "currentLimit",
        "battery",
        "sys/class/power_supply/battery/constant_charge_current_max",
        "uA",
        &[
            500_000, 750_000, 1_000_000, 1_250_000, 1_500_000, 1_750_000, 2_000_000, 2_500_000,
            3_000_000,
        ],
    );
    for row in &mut c.rows {
        if row.decrease_only {
            let val = row
                .value
                .as_deref()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            if (row.id == "chargeEnd" && !(50..=100).contains(&val))
                || (row.id == "currentLimit" && !(100_000..=12_000_000).contains(&val))
            {
                row.choices.clear();
            } else {
                row.choices
                    .retain(|s| s.parse::<u64>().is_ok_and(|n| n <= val));
            }
        }
    }
    c.rows
}
