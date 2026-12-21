//! Bounded stdout sampling. A page lease is renewed by the slower panel reader.
use crate::{Device, Result, telemetry};
use std::fs::{self, Permissions};
use std::io::{self, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixDatagram;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const LEASE: Duration = Duration::from_secs(12);
fn socket(dev: &Device, key: &str) -> Result<PathBuf> {
    if !(6..=20).contains(&key.len()) || !key.bytes().all(|c| c.is_ascii_digit()) {
        return Err("key");
    }
    Ok(dev.state.join(format!("view-{key}.sock")))
}

pub fn message(dev: &Device, key: &str, op: &str) -> Result<()> {
    let code = match op {
        "end" => b'e',
        "brief" => b'b',
        "full" => b'f',
        _ => return Err("verb"),
    };
    let tx = UnixDatagram::unbound().map_err(|_| "socket")?;
    tx.set_nonblocking(true).map_err(|_| "socket")?;
    match tx.send_to(&[code], socket(dev, key)?) {
        Ok(_) => (),
        Err(e)
            if code == b'e'
                && matches!(
                    e.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                ) => {}
        Err(_) => return Err("inactive"),
    }
    Ok(())
}

struct Lease(PathBuf);
impl Drop for Lease {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub fn start(dev: &Device, key: &str, detail: &str) -> Result<()> {
    let mut brief = match detail {
        "full" => false,
        "brief" => true,
        _ => return Err("mode"),
    };
    let path = socket(dev, key)?;
    let listener = UnixDatagram::bind(&path).map_err(|_| "socket")?;
    let _cleanup = Lease(path.clone());
    fs::set_permissions(path, Permissions::from_mode(0o600)).map_err(|_| "socket")?;
    let mut expires = Instant::now() + LEASE;
    let mut next = Instant::now();
    let mut previous = String::with_capacity(320);
    let mut out = io::stdout().lock();
    while Instant::now() < expires {
        let now = Instant::now();
        if now >= next {
            let line = telemetry::stream_sample(brief, &mut previous);
            if writeln!(out, "{line}").and_then(|()| out.flush()).is_err() {
                break;
            }
            next = Instant::now() + Duration::from_millis(if brief { 1000 } else { 850 });
        }
        let timeout = next
            .min(expires)
            .saturating_duration_since(Instant::now())
            .max(Duration::from_millis(1));
        listener
            .set_read_timeout(Some(timeout))
            .map_err(|_| "socket")?;
        let mut bytes = [0u8; 2];
        match listener.recv(&mut bytes) {
            Ok(1) if bytes[0] == b'e' => break,
            Ok(1) if matches!(bytes[0], b'b' | b'f') => {
                if brief != (bytes[0] == b'b') {
                    next = Instant::now();
                }
                brief = bytes[0] == b'b';
                expires = Instant::now() + LEASE;
            }
            Err(e)
                if !matches!(
                    e.kind(),
                    io::ErrorKind::TimedOut
                        | io::ErrorKind::WouldBlock
                        | io::ErrorKind::Interrupted
                ) =>
            {
                return Err("socket");
            }
            _ => (),
        }
    }
    Ok(())
}
