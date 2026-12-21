#![forbid(unsafe_code)]
// The installable Android binary has no user-selectable sysfs or state root.
#[cfg(all(feature = "testbed", not(debug_assertions)))]
compile_error!("testbed is restricted to debug builds");
mod catalog;
mod frames;
mod generate;
mod import;
mod policy;
mod preset;
mod session;
mod stream;
mod telemetry;
mod tune;
mod watch;

use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
#[cfg(not(feature = "testbed"))]
use std::os::unix::fs::MetadataExt;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Debug)]
struct Device {
    root: PathBuf,
    state: PathBuf,
}
impl Device {
    fn new() -> Result<Self> {
        #[cfg(feature = "testbed")]
        {
            let root = PathBuf::from(env::var_os("SYSROOT").ok_or("fixture")?)
                .canonicalize()
                .map_err(|_| "fixture")?;
            if !root.is_absolute()
                || root.parent().is_none()
                || !root.join("fixture-only").is_file()
            {
                return Err("fixture");
            }
            Ok(Self {
                state: env::var_os("FIXTURE_STATE")
                    .map_or_else(|| root.join("state"), PathBuf::from),
                root,
            })
        }
        #[cfg(not(feature = "testbed"))]
        {
            if !cfg!(all(
                target_os = "linux",
                target_arch = "aarch64",
                target_env = "musl"
            )) {
                return Err("target");
            }
            let state = PathBuf::from("/data/adb/kyroo_13t");
            let m = fs::symlink_metadata(&state).map_err(|_| "state")?;
            if !m.is_dir() || m.uid() != 0 || m.mode() & 0o077 != 0 {
                return Err("state");
            }
            Ok(Self {
                root: PathBuf::from("/"),
                state,
            })
        }
    }

    fn read(&self, rel: &str) -> Option<String> {
        bounded(&self.root.join(rel), 8192)
            .ok()
            .map(|v| v.trim().to_owned())
    }

    fn boot(&self) -> Result<String> {
        self.read("proc/sys/kernel/random/boot_id")
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 64
                    && s.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
            })
            .ok_or("boot")
    }

    fn allowed(&self) -> bool {
        let folder = self.root.join("data/adb/modules");
        let module = folder.join("kyroo_13t");
        !module.join("disable").exists()
            && !module.join("remove").exists()
            && !self.state.join("conflict").exists()
            && ![
                "HOS3_13T_Tweaks",
                "femii-kernel-optimizer",
                "perfmtk",
                "thermal_engine_disabler_only",
                "uperf",
                "asoul_affinity_opt",
                "unity_affinity_opt",
            ]
            .iter()
            .any(|name| {
                let path = folder.join(name);
                path.is_dir() && !path.join("disable").exists()
            })
    }
}

fn bounded(path: &Path, len: u64) -> io::Result<String> {
    if path.is_symlink() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut buf = String::new();
    File::open(path)?.take(len + 1).read_to_string(&mut buf)?;
    if buf.len() as u64 > len {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(buf)
}

fn atomic(path: &Path, data: &[u8]) -> Result<()> {
    if path.is_symlink() {
        return Err("state");
    }
    let temp = path.with_extension(format!("tmp.{}", std::process::id()));
    let mut file = OpenOptions::new()
        .mode(0o600)
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|_| "state")?;
    let op = file
        .write_all(data)
        .and_then(|()| file.sync_all())
        .and_then(|()| fs::rename(&temp, path));
    if op.is_err() {
        let _ = fs::remove_file(&temp);
    }
    op.map_err(|_| "state")
}

fn package(s: &str) -> bool {
    s.len() <= 150
        && s.contains('.')
        && s.split('.').all(|piece| {
            piece
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_alphabetic)
                && piece
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
}
fn dispatch(args: &[&str]) -> Result<()> {
    match args {
        #[cfg(feature = "testbed")]
        ["preset-map"] => println!("{}", serde_json::json!(preset::FIELDS)),
        ["brief" | "full"] | ["brief" | "full", _] => {
            println!(
                "{}",
                telemetry::collect(args[0] == "brief", args.get(1).copied())
            );
        }
        ["frames"] => println!("{}", frames::capture()),
        ["stream", key, detail] => stream::start(&Device::new()?, key, detail)?,
        ["lease", key, op] => {
            stream::message(&Device::new()?, key, op)?;
            println!("true");
        }
        ["generate" | "-g"] => println!("{}", generate::generate(&Device::new()?)?),
        ["import", hex] => println!("{}", import::preview(hex)?),
        ["session", "record", app] => session::run(&Device::new()?, app)?,
        ["session", verb] => println!("{}", session::read(&Device::new()?, verb)?),
        ["thermal"] => {
            let mut data = String::new();
            io::stdin()
                .take(262_145)
                .read_to_string(&mut data)
                .map_err(|_| "thermal")?;
            println!(
                "{}",
                policy::severity(&data).map_or_else(|| "unknown".to_owned(), |n| n.to_string())
            );
        }
        ["choose", raw @ ..] => println!("{}", policy::choose(raw)?),
        ["cap", list, base, pct, min] => println!("{}", policy::cap(list, base, pct, min)?),
        ["watch"] => watch::run(&Device::new()?)?,
        ["notify"] => watch::notify(&Device::new()?)?,
        ["studio", params @ ..] => {
            let dev = Device::new()?;
            if !dev.allowed() && !matches!(params, ["status" | "reset" | "uninstall"]) {
                return Err("blocked");
            }
            let response = tune::command(&dev, params)?;
            if !response.is_null() {
                println!("{response}");
            }
        }
        ["version"] => println!("KYRO Modules {}", env!("CARGO_PKG_VERSION")),
        _ => return Err("arguments"),
    }
    Ok(())
}
fn main() -> ExitCode {
    let args: Vec<_> = env::args().skip(1).collect();
    if args.len() > 20 || args.iter().any(|a| a.len() > 8192) {
        return ExitCode::from(2);
    }
    let words: Vec<_> = args.iter().map(String::as_str).collect();
    match dispatch(&words) {
        Ok(()) => ExitCode::SUCCESS,
        Err(code) => {
            eprintln!("KYRO_{code}");
            ExitCode::from(if code == "no_table" { 1 } else { 2 })
        }
    }
}
