//! Generate suggestions exclusively from discovered frequency tables.
use crate::{Device, Result, bounded, catalog::token};
use serde_json::{Value, json};
use std::collections::BTreeSet;

fn groups(input: &str) -> Option<String> {
    let mut cpus = BTreeSet::new();
    for part in input
        .split(|c: char| c == ',' || c.is_ascii_whitespace())
        .filter(|s| !s.is_empty())
    {
        let (a, b) = part.split_once('-').unwrap_or((part, part));
        let start = a.parse::<u8>().ok()?;
        let end = b.parse::<u8>().ok()?;
        if end < start {
            return None;
        }
        cpus.extend(start..=end);
    }
    let mut ranges = Vec::new();
    let mut it = cpus.into_iter().peekable();
    while let Some(a) = it.next() {
        let mut last = a;
        while it.peek().is_some_and(|v| last.checked_add(1) == Some(*v)) {
            last = it.next()?;
        }
        ranges.push(if a == last {
            a.to_string()
        } else {
            format!("{a}-{last}")
        });
    }
    (!ranges.is_empty()).then(|| ranges.join(","))
}
fn saved(dev: &Device, key: &str, now: u64, max: u64) -> Option<u64> {
    let data = bounded(&dev.state.join(key), 192).ok()?;
    let mut it = data.split_ascii_whitespace();
    let old = it.next()?.parse::<u64>().ok()?;
    let last = it.next()?.parse::<u64>().ok()?;
    (it.next()? == dev.boot().ok()? && it.next().is_none() && last == now && old >= last)
        .then_some(old.min(max))
}
fn domain(dev: &Device, base: &str, id: &str, is_gpu: bool) -> Option<Value> {
    let prefix = if is_gpu { "" } else { "scaling_" };
    let parse = |key: &str| {
        dev.read(&format!("{base}/{key}"))?
            .parse::<u64>()
            .ok()
            .filter(|x| *x <= 9_999_999_999)
    };
    let minimum = parse(&format!("{prefix}min_freq")).unwrap_or(0);
    let maximum = parse(&format!("{prefix}max_freq"))?;
    let mut table = dev
        .read(&format!("{base}/{prefix}available_frequencies"))?
        .split_ascii_whitespace()
        .map(str::parse::<u64>)
        .collect::<std::result::Result<Vec<_>, _>>()
        .ok()?;
    if table.is_empty() || table.len() > 128 || table.iter().any(|x| *x == 0 || *x > 9_999_999_999)
    {
        return None;
    }
    table.sort_unstable();
    table.dedup();
    let hw = if is_gpu {
        *table.last()?
    } else {
        parse("cpuinfo_max_freq").unwrap_or(maximum)
    };
    let live = maximum.min(hw);
    let key = if is_gpu {
        "clock_gpu_mali".to_owned()
    } else {
        format!("clock_cpu_{id}")
    };
    let ceiling = if is_gpu && id != "13000000.mali" {
        live
    } else {
        saved(dev, &key, live, hw).unwrap_or(live)
    };
    table.retain(|x| *x >= minimum && *x <= ceiling);
    let pick = |p: u64| {
        table
            .iter()
            .rev()
            .copied()
            .find(|v| *v <= ceiling * p / 100)
    };
    let profiles = json!({"balanced":pick(85)?,"battery":pick(70),"eco":pick(55)});
    if is_gpu {
        let name = dev
            .read(&format!("{base}/name"))
            .unwrap_or_else(|| id.into());
        let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
        if ![id.to_lowercase(), name.to_lowercase()]
            .iter()
            .any(|n| n.contains("mali") || n.contains("gpu"))
        {
            return None;
        }
        Some(
            json!({"id":id,"name":name,"maxHz":hw,"runtimeMaxHz":live,"ceilingHz":ceiling,
            "minHz":minimum,"stepsHz":table,"profiles":profiles}),
        )
    } else {
        let cpus = ["related_cpus", "affected_cpus"]
            .iter()
            .find_map(|k| groups(&dev.read(&format!("{base}/{k}"))?));
        Some(
            json!({"id":id,"cpus":cpus,"maxKHz":hw,"runtimeMaxKHz":live,"ceilingKHz":ceiling,
            "minKHz":minimum,"stepsKHz":table,"profiles":profiles}),
        )
    }
}

fn names(dev: &Device, base: &str) -> Vec<String> {
    let mut items: Vec<_> = std::fs::read_dir(dev.root.join(base))
        .into_iter()
        .flatten()
        .filter_map(std::result::Result::ok)
        .take(256)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|s| token(s))
        .collect();
    items.sort();
    items
}
fn numeric_suffix(name: &str, prefix: &str) -> Option<u8> {
    name.strip_prefix(prefix)?.parse::<u8>().ok()
}
pub fn generate(dev: &Device) -> Result<Value> {
    let root = "sys/devices/system/cpu";
    let capacities: Option<BTreeSet<_>> = names(dev, root)
        .iter()
        .filter(|n| numeric_suffix(n, "cpu").is_some())
        .map(|n| {
            dev.read(&format!("{root}/{n}/cpu_capacity"))?
                .parse::<u32>()
                .ok()
        })
        .collect();
    let layout = match capacities.as_ref().map(BTreeSet::len) {
        None | Some(0) => "unknown",
        Some(1) => "uniform",
        _ => "heterogeneous",
    };
    let cpus = format!("{root}/cpufreq");
    let mut policies = names(dev, &cpus);
    policies.retain(|n| numeric_suffix(n, "policy").is_some());
    policies.sort_by_key(|n| numeric_suffix(n, "policy"));
    let cpu: Vec<_> = policies
        .iter()
        .filter_map(|n| domain(dev, &format!("{cpus}/{n}"), n, false))
        .collect();
    let topology = match cpu.len() {
        0 => return Err("no_table"),
        1 => "single-cluster",
        2 => "dual-cluster",
        3 => "tri-cluster",
        _ => "multi-cluster",
    };
    let gpu: Vec<_> = names(dev, "sys/class/devfreq")
        .iter()
        .filter_map(|n| domain(dev, &format!("sys/class/devfreq/{n}"), n, true))
        .collect();
    let total = dev.read("proc/meminfo").and_then(|m| {
        m.lines().find_map(|l| {
            l.strip_prefix("MemTotal:")?
                .split_whitespace()
                .next()?
                .parse::<u64>()
                .ok()
                .filter(|v| *v > 0)
        })
    });
    let (class, size) = match total {
        None => ("unknown", None),
        Some(0..=8_388_608) => ("up_to_8_gib", Some(4)),
        _ => ("above_8_gib", Some(8)),
    };
    let mut custom = Value::Null;
    if cpu.len() == 3
        && policies == ["policy0", "policy4", "policy7"]
        && gpu.len() == 1
        && gpu[0]["id"] == "13000000.mali"
        && cpu
            .iter()
            .zip(["0-3", "4-6", "7"])
            .all(|(p, expected)| p["cpus"] == expected)
    {
        let mut map = serde_json::Map::new();
        for key in ["balanced", "battery", "eco"] {
            let points: Option<Vec<_>> = cpu
                .iter()
                .chain(gpu.iter())
                .map(|x| {
                    x["profiles"][key]
                        .as_u64()
                        .filter(|f| *f <= 999_999_999)
                        .map(|f| f.to_string())
                })
                .collect();
            if let Some(steps) = points {
                map.insert(key.into(), Value::String(steps.join(",")));
            }
        }
        if map.len() == 3 {
            custom = Value::Object(map);
        }
    }
    Ok(
        json!({"schema":1,"topology":topology,"capacityLayout":layout,
        "ram":{"totalKiB":total,"profileClass":class,"zramGiB":size},"cpu":cpu,"gpu":gpu,
        "customLimits":{"compatible":!custom.is_null(),"limits":custom}}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn groups_are_bounded() {
        assert_eq!(groups("3,2,1 0,7,5-6"), Some("0-3,5-7".into()));
        assert_eq!(groups("255"), Some("255".into()));
        for v in ["4-2", "cpu1", "256", "", "0-9999999"] {
            assert!(groups(v).is_none());
        }
    }
}
