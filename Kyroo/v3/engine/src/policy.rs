use crate::{Result, package};

pub fn severity(report: &str) -> Option<u8> {
    if report.len() > 262_144 {
        return None;
    }
    let (mut status, mut in_hal, mut worst) = (None, false, 0);
    for line in report.lines().map(str::trim) {
        if let Some(val) = line.strip_prefix("Thermal Status:") {
            let raw = val.trim();
            if status.is_some() || raw.len() != 1 {
                return None;
            }
            status = Some(raw.parse::<u8>().ok().filter(|v| *v <= 6)?);
        } else if let Some(val) = line.strip_prefix("IsStatusOverride:") {
            if val.trim() != "false" {
                return None;
            }
        } else if let Some(val) = line
            .strip_prefix("HAL Ready:")
            .or_else(|| line.strip_prefix("Thermal HAL Ready:"))
        {
            if val.trim() != "true" {
                return None;
            }
        } else if line.starts_with("Current temperatures from HAL:") {
            in_hal = true;
        } else if line.starts_with("Current cooling") || line.starts_with("Temperature thresholds")
        {
            in_hal = false;
        } else if in_hal && line.contains("Temperature{") {
            for temp in line.split("Temperature{").skip(1) {
                let body = temp.split_once('}')?.0;
                let value = body.split_once("mStatus=")?.1.split(',').next()?.trim();
                if value.len() != 1 || body.matches("mStatus=").count() != 1 {
                    return None;
                }
                worst = worst.max(value.parse::<u8>().ok().filter(|v| *v <= 6)?);
            }
        }
    }
    status.map(|n| n.max(worst))
}

pub fn cap(steps: &str, base: &str, pct: &str, minimum: &str) -> Result<u64> {
    let parse = |v: &str| v.parse::<u64>().map_err(|_| "number");
    let (base, percent, min) = (parse(base)?, parse(pct)?, parse(minimum)?);
    if base == 0 || percent > 100 || min > base {
        return Err("limit");
    }
    let max = base.checked_mul(percent).ok_or("overflow")? / 100;
    let mut picked = None;
    for token in steps.split_ascii_whitespace() {
        let n = parse(token)?;
        if n > 0 && n >= min && n <= max {
            picked = Some(picked.unwrap_or(0).max(n));
        }
    }
    picked.ok_or("step")
}
fn profile(s: &str) -> bool {
    matches!(
        s,
        "stock" | "eco" | "battery" | "balanced" | "performance" | "custom"
    )
}
fn rate(s: &str) -> bool {
    matches!(s, "stock" | "60" | "90" | "120" | "144")
}

// Only validated tokens return to the shell. A rule can never supply syntax.
pub fn choose(args: &[&str]) -> Result<String> {
    let &[base, hz, touch, sleep, asleep, heat, status, front, rules] = args else {
        return Err("policy");
    };
    if !profile(base)
        || !rate(hz)
        || !matches!(touch, "0" | "1")
        || !matches!(sleep, "battery" | "eco")
        || !matches!(asleep, "0" | "1")
        || !matches!(heat, "0" | "2" | "3")
        || (front != "-" && !package(front))
    {
        return Err("policy");
    }
    if asleep == "1" {
        return Ok(format!("{sleep} stock 0 sleep - -"));
    }
    let level = status.parse::<u8>().ok().filter(|v| *v <= 6);
    if heat != "0" && level.is_none_or(|n| n >= if heat == "2" { 2 } else { 3 }) {
        let mode = if matches!(base, "eco" | "custom") {
            base
        } else {
            "battery"
        };
        let reason = if level.is_none() {
            "thermalUnknown"
        } else {
            "thermal"
        };
        return Ok(format!("{mode} stock 0 {reason} - -"));
    }
    for rule in rules.split(',').filter(|_| front != "-") {
        let mut parts = rule.split(':');
        if parts.next() != Some(front) {
            continue;
        }
        let mode = parts.next().ok_or("rule")?;
        let mut target = parts.next().ok_or("rule")?;
        if target == "inherit" {
            target = hz;
        }
        let option = parts.next().unwrap_or("");
        if !profile(mode)
            || !rate(target)
            || !matches!(option, "" | "game" | "both" | "render" | "split" | "paired")
            || parts.next().is_some()
        {
            return Err("rule");
        }
        let rate_touch = if matches!(option, "game" | "both" | "paired") {
            "1"
        } else {
            touch
        };
        let thread = if matches!(option, "render" | "both" | "split" | "paired") {
            front
        } else {
            "-"
        };
        let layout = if matches!(option, "split" | "paired") {
            " split"
        } else {
            ""
        };
        return Ok(format!(
            "{mode} {target} {rate_touch} rule {thread} {front}{layout}"
        ));
    }
    Ok(format!("{base} {hz} {touch} none - -"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fail_closed() {
        for example in [
            "",
            "Thermal Status: 0\nThermal Status: 3",
            "Thermal Status: 0\nHAL Ready: false",
            "Thermal Status: 0\nIsStatusOverride: true",
            "Thermal Status: 0\nCurrent temperatures from HAL:\nTemperature{mStatus=na}",
            "Thermal Status: 8",
        ] {
            assert_eq!(severity(example), None);
        }
        assert_eq!(severity("Thermal Status: 0\nHAL Ready: true"), Some(0));
        assert_eq!(
            severity("Thermal Status: 0\nCurrent temperatures from HAL:\nTemperature{mStatus=3}"),
            Some(3)
        );
        assert_eq!(
            severity(&format!(
                "Thermal Status: 3\nCurrent temperatures from HAL:\n{}",
                "Temperature{mStatus=0}\n".repeat(4)
            )),
            Some(3)
        );
    }
    #[test]
    fn rules_are_exact() {
        let mut a = [
            "balanced",
            "90",
            "0",
            "eco",
            "0",
            "2",
            "0",
            "com.example.game",
            "com.example:eco:60,com.example.game:performance:144:both",
        ];
        assert_eq!(
            choose(&a).unwrap(),
            "performance 144 1 rule com.example.game com.example.game"
        );
        a[6] = "unknown";
        assert_eq!(choose(&a).unwrap(), "battery stock 0 thermalUnknown - -");
        a[4] = "1";
        assert_eq!(choose(&a).unwrap(), "eco stock 0 sleep - -");
        a[7] = "com.x;id";
        assert!(choose(&a).is_err());
    }
    #[test]
    fn ceilings() {
        assert_eq!(cap("200 600 500 1000", "1000", "55", "200"), Ok(500));
        for bad in ["-1", "0", "a", "900 broken"] {
            assert!(cap(bad, "1000", "55", "200").is_err());
        }
    }
}
