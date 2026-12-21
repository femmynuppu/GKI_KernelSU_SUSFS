//! Sample only a single identifiable foreground surface. Do not print layer names.
use rustix::time::{ClockId, clock_gettime};
use serde_json::{Value, json};
#[cfg(not(feature = "testbed"))]
use std::io::{BufReader, Read};
#[cfg(not(feature = "testbed"))]
use std::process::{Command, Stdio};

#[cfg(feature = "testbed")]
pub fn dumpsys(service: &str, args: &[&str]) -> Option<String> {
    let dev = crate::Device::new().ok()?;
    let name = match (service, args.first().copied()) {
        ("activity", Some("activities")) => "top",
        ("SurfaceFlinger", Some("--list")) => "layers",
        ("SurfaceFlinger", Some("--latency")) => "times",
        _ => return None,
    };
    crate::bounded(&dev.root.join("fixtures").join(name), 1_048_576).ok()
}

#[cfg(not(feature = "testbed"))]
pub fn dumpsys(service: &str, args: &[&str]) -> Option<String> {
    let mut child = Command::new("/data/adb/ksu/bin/busybox")
        .args(["timeout", "2", "/system/bin/dumpsys", service])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut text = String::new();
    let res = child.stdout.take().map(|out| {
        BufReader::new(out)
            .take(1_048_577)
            .read_to_string(&mut text)
    });
    if !matches!(res, Some(Ok(0..=1_048_576))) {
        let _ = child.kill();
    }
    if !child.wait().ok()?.success() || text.len() > 1_048_576 || !matches!(res, Some(Ok(_))) {
        return None;
    }
    Some(text)
}
fn foreground(dump: &str) -> Option<&str> {
    for key in ["topResumedActivity", "mResumedActivity"] {
        for line in dump.lines().filter(|l| l.contains(key)) {
            for word in line.split_ascii_whitespace() {
                let Some((left, _)) = word.split_once('/') else {
                    continue;
                };
                let app = left.rsplit(['=', '{', ':']).next()?;
                if crate::package(app) {
                    return Some(app);
                }
            }
        }
    }
    None
}
pub fn current_app() -> Option<String> {
    foreground(&dumpsys("activity", &["activities"])?).map(str::to_owned)
}

fn surface<'a>(list: &'a str, app: &str) -> Option<&'a str> {
    let mut possible = list.lines().filter(|line| {
        line.contains("SurfaceView")
            && !line.starts_with('-')
            && line.len() < 512
            && !line.chars().any(char::is_control)
            && line.match_indices(app).any(|(i, _)| {
                let part = |b: u8| b.is_ascii_alphanumeric() || b == b'.' || b == b'_';
                (i == 0 || !part(line.as_bytes()[i - 1]))
                    && line.as_bytes().get(i + app.len()).is_none_or(|b| !part(*b))
            })
    });
    let layer = possible.next()?;
    possible.next().is_none().then_some(layer)
}

fn stats(dump: &str, now: u64) -> Option<Value> {
    let mut lines = dump.lines();
    let period = lines
        .next()?
        .trim()
        .parse::<u64>()
        .ok()
        .filter(|v| (3_000_000..=100_000_000).contains(v))?;
    let mut stamps = Vec::with_capacity(128);
    for row in lines.take(256) {
        let mut cols = row.split_whitespace();
        let (Some(_), Some(present), Some(_)) = (cols.next(), cols.next(), cols.next()) else {
            continue;
        };
        let Ok(t) = present.parse::<u64>() else {
            continue;
        };
        if t > 0 && t <= now && now - t <= 2_500_000_000 {
            stamps.push(t);
        }
    }
    stamps.sort_unstable();
    stamps.dedup();
    if stamps.len() < 8 || now - *stamps.last()? > 500_000_000 {
        return None;
    }
    let mut deltas: Vec<_> = stamps.windows(2).map(|x| x[1] - x[0]).collect();
    let elapsed = stamps.last()? - stamps.first()?;
    if elapsed < 80_000_000 || deltas.iter().any(|d| *d < 1_000_000 || *d > 500_000_000) {
        return None;
    }
    let fps = (1_000_000_000_u64 * u64::try_from(deltas.len()).ok()? + elapsed / 2) / elapsed;
    if !(1..=250).contains(&fps) {
        return None;
    }
    let last: Vec<_> = deltas
        .iter()
        .rev()
        .take(24)
        .rev()
        .map(|d| (d + 50_000) / 100_000)
        .collect();
    deltas.sort_unstable();
    let p95 = deltas[(deltas.len() * 95).div_ceil(100) - 1];
    Some(
        json!({"fps":fps,"p95Tenths":(p95+50_000)/100_000,"intervalTenths":(period+50_000)/100_000,
        "samples":stamps.len(),"spanMs":elapsed/1_000_000,"deltas":last}),
    )
}
fn acquire() -> Option<Value> {
    let app = current_app()?;
    measure(&app)
}
pub fn for_app(app: &str) -> Option<Value> {
    if current_app()?.as_str() != app {
        return None;
    }
    measure(app)
}
fn measure(app: &str) -> Option<Value> {
    let list = dumpsys("SurfaceFlinger", &["--list"])?;
    let name = surface(&list, app)?;
    let text = dumpsys("SurfaceFlinger", &["--latency", name])?;
    let now = clock_gettime(ClockId::Monotonic);
    let n = u64::try_from(now.tv_sec)
        .ok()?
        .checked_mul(1_000_000_000)?
        .checked_add(u64::try_from(now.tv_nsec).ok()?)?;
    stats(&text, n)
}
pub fn capture() -> Value {
    acquire().unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_are_strict() {
        let raw = "mResumedActivity: ActivityRecord{aa u0 com.android.home/.Launcher}\ntopResumedActivity=ActivityRecord{ba u0 com.test.game/.Stage}";
        assert_eq!(foreground(raw), Some("com.test.game"));
        let layer = "SurfaceView[com.test.game/.Stage](BLAST)#121";
        assert_eq!(surface(layer, "com.test.game"), Some(layer));
        assert!(surface(layer, "com.test").is_none());
        assert!(surface(&format!("{layer}\n{layer}"), "com.test.game").is_none());
    }
    #[test]
    fn present_time_not_refresh() {
        let mut input = String::from("6944444\n");
        for i in 0..61_u64 {
            use std::fmt::Write;
            writeln!(input, "0 {} 0", 1_000_000_000 + i * 16_666_667).unwrap();
        }
        input.push_str("0 9223372036854775807 0\n");
        let v = stats(&input, 2_000_000_120).unwrap();
        assert_eq!(v["fps"], 60);
        assert_eq!(v["p95Tenths"], 167);
        assert!(stats(&input, 3_000_000_000).is_none());
        assert!(stats("111\n0 1 2", 1).is_none());
    }
}
