//! Translate only the portable subset of `app_profiles.conf`. Input is never executed.
use crate::{Result, package};
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub fn decode(encoded: &str) -> Result<String> {
    if !encoded.is_ascii() || encoded.len() > 8192 || !encoded.len().is_multiple_of(2) {
        return Err("size");
    }
    let bytes = encoded
        .as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            let hex = std::str::from_utf8(pair).map_err(|_| "hex")?;
            u8::from_str_radix(hex, 16).map_err(|_| "hex")
        })
        .collect::<Result<Vec<_>>>()?;
    String::from_utf8(bytes).map_err(|_| "encoding")
}
pub fn preview(raw: &str) -> Result<Value> {
    parse(&decode(raw)?)
}
fn parse(text: &str) -> Result<Value> {
    let mut names = BTreeSet::new();
    let mut entries = Vec::new();
    let mut skipped = 0u32;
    for l in text.lines() {
        let row = l.trim();
        if row.is_empty() || row.starts_with('#') {
            continue;
        }
        let Some((pkg, rest)) = row.split_once('=') else {
            skipped += 1;
            continue;
        };
        let pkg = pkg.trim();
        if !package(pkg) {
            skipped += 1;
            continue;
        }
        let mut fields = rest.split(';').map(str::trim);
        let mode = match fields.next() {
            Some("balanced") => "balanced",
            Some("performance") => "performance",
            Some("powersave") => "battery",
            Some("powersave+") => "eco",
            _ => {
                skipped += 1;
                continue;
            }
        };
        if !names.insert(pkg) {
            return Err("duplicate");
        }
        let mut hz = "inherit";
        let (mut touch, mut render, mut ignored) = (false, false, 0u32);
        for part in fields {
            match part.split_once('=') {
                Some(("refresh" | "fps", v @ ("60" | "90" | "120" | "144"))) => hz = v,
                Some(("touch" | "touch_boost", "1" | "game" | "true" | "on")) => touch = true,
                Some(("render_boost", "1" | "on" | "true")) => render = true,
                _ => ignored += 1,
            }
        }
        entries.push(json!({"package":pkg,"mode":mode,"hz":hz,"touch":touch,"render":render,"ignored":ignored}));
        if entries.len() > 64 {
            return Err("capacity");
        }
    }
    Ok(json!({"entries":entries,"skipped":skipped}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn skips_unmapped_and_global() {
        let v=parse("# one\nDEFAULT_PROFILE=performance\ncom.game.test=performance;fps=120;touch=game;render_boost=1;other=1\ncom.alt.test=powersave+\nnot a rule").unwrap();
        assert_eq!(v["skipped"], 2);
        let game = &v["entries"][0];
        assert_eq!(game["ignored"], 1);
        assert_eq!(game["hz"], "120");
        assert_eq!(game["touch"], true);
        assert_eq!(game["render"], true);
        assert_eq!(v["entries"][1]["mode"], "eco");
        assert_eq!(v["entries"][1]["hz"], "inherit");
        assert!(parse("a.b=balanced\na.b=powersave").is_err());
    }
    #[test]
    fn encoding() {
        for raw in ["0", "xz", "ff", "q8", "📱"] {
            assert!(preview(raw).is_err());
        }
        assert_eq!(decode("74657374").unwrap(), "test");
        assert!(preview(&"00".repeat(4097)).is_err());
    }
}
