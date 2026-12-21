//! On-demand sampler. The Unix socket carries aggregate statistics and fixed verbs only.
use crate::{Device, Result, bounded, frames, package};
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use serde_json::{Value, json};
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::time::{Duration, Instant};

const KEY: &str = "game.sock";
const LIFE: Duration = Duration::from_secs(270);
const RECORD: Duration = Duration::from_secs(90);
const PERIOD: Duration = Duration::from_secs(3);

fn median(values: &[u64]) -> Option<u64> {
    let mut numbers = values.to_vec();
    numbers.sort_unstable();
    let i = numbers.len() / 2;
    if numbers.is_empty() {
        return None;
    }
    if numbers.len().is_multiple_of(2) {
        return Some(numbers[i - 1].midpoint(numbers[i]));
    }
    Some(numbers[i])
}
#[derive(Default)]
struct Windows {
    fps: Vec<u64>,
    p95: Vec<u64>,
    attempts: usize,
    finished: bool,
}

impl Windows {
    fn add(&mut self, sample: Option<&Value>) {
        if self.finished || self.attempts >= 30 {
            return;
        }
        self.attempts += 1;
        let Some(s) = sample else { return };
        if let (Some(n), Some(ms)) = (s["fps"].as_u64(), s["p95Tenths"].as_u64())
            && (1..=250).contains(&n)
            && (10..=5000).contains(&ms)
        {
            self.fps.push(n);
            self.p95.push(ms);
        }
    }
    fn status(&self, game: &str, elapsed: Duration) -> Value {
        let active = !self.finished && elapsed < RECORD;
        json!({"phase":if active{"active"}else{"ready"},"package":game,"count":self.fps.len(),
            "attempts":self.attempts,"fps":median(&self.fps),"p95Tenths":median(&self.p95),
            "left":if active{RECORD.saturating_sub(elapsed).as_secs()}else{0},
            "ttl":LIFE.saturating_sub(elapsed).as_secs()})
    }
}
pub fn read(dev: &Device, verb: &str) -> Result<Value> {
    let code = match verb {
        "get" => b'g',
        "finish" => b'f',
        "clear" => b'c',
        _ => return Err("arguments"),
    };
    let mut link = match UnixStream::connect(dev.state.join(KEY)) {
        Ok(s) => s,
        Err(e)
            if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::ConnectionRefused)
                && verb == "get" =>
        {
            return Ok(Value::Null);
        }
        Err(_) => return Err("session"),
    };
    link.set_read_timeout(Some(Duration::from_secs(3)))
        .map_err(|_| "timeout")?;
    link.write_all(&[code]).map_err(|_| "session")?;
    let mut resp = Vec::with_capacity(384);
    link.take(2048)
        .read_to_end(&mut resp)
        .map_err(|_| "session")?;
    serde_json::from_slice(&resp).map_err(|_| "session")
}

struct Lease(std::path::PathBuf);
impl Drop for Lease {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub fn run(dev: &Device, game: &str) -> Result<()> {
    if !package(game) || !dev.allowed() {
        return Err("blocked");
    }
    let config = bounded(&dev.state.join("config"), 8192).map_err(|_| "rule")?;
    if !config
        .split_ascii_whitespace()
        .nth(11)
        .is_some_and(|rules| {
            rules
                .split(',')
                .any(|r| r.split_once(':').is_some_and(|(pkg, _)| pkg == game))
        })
    {
        return Err("rule");
    }
    let lock_path = dev.state.join("game.lock");
    let path = dev.state.join(KEY);
    if path.is_symlink() || lock_path.is_symlink() {
        return Err("socket");
    }
    let lock = OpenOptions::new()
        .mode(0o600)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_path)
        .map_err(|_| "lock")?;
    lock.try_lock().map_err(|_| "busy")?;
    let _ = fs::remove_file(&path);
    let socket = UnixListener::bind(&path).map_err(|_| "socket")?;
    let _lease = Lease(path.clone());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).map_err(|_| "socket")?;
    socket.set_nonblocking(true).map_err(|_| "socket")?;
    let started = Instant::now();
    let mut next = PERIOD;
    let mut summary = Windows::default();
    let (tx, rx) = std::sync::mpsc::sync_channel::<(Duration, Option<Value>)>(1);
    // Wake only for a control request, a measurement, a deadline or a module check.
    let (mut result_ready, wake) = UnixStream::pair().map_err(|_| "socket")?;
    let mut sampling = false;
    while started.elapsed() < LIFE && dev.allowed() {
        let elapsed = started.elapsed();
        if let Ok((finished, v)) = rx.try_recv() {
            sampling = false;
            result_ready.read_exact(&mut [0]).map_err(|_| "socket")?;
            if finished < RECORD {
                summary.add(v.as_ref());
            }
        }
        if !summary.finished && !sampling && elapsed < RECORD && elapsed >= next {
            next = elapsed + PERIOD;
            let pkg = game.to_owned();
            let sender = tx.clone();
            let mut notify = wake.try_clone().map_err(|_| "socket")?;
            sampling = true;
            std::thread::Builder::new()
                .stack_size(192 * 1024)
                .spawn(move || {
                    let sample = frames::for_app(&pkg);
                    if sender.try_send((started.elapsed(), sample)).is_ok() {
                        let _ = notify.write_all(b"r");
                    }
                })
                .map_err(|_| "session")?;
        }
        match socket.accept() {
            Ok((mut conn, _)) => {
                let wait = Some(Duration::from_millis(120));
                if conn.set_read_timeout(wait).is_err() || conn.set_write_timeout(wait).is_err() {
                    continue;
                }
                let mut code = [0u8; 1];
                if conn.read_exact(&mut code).is_err() {
                    continue;
                }
                match code[0] {
                    b'f' => summary.finished = true,
                    b'c' => {
                        let _ = conn.write_all(b"null");
                        break;
                    }
                    b'g' => (),
                    _ => continue,
                }
                let _ = serde_json::to_writer(&mut conn, &summary.status(game, elapsed));
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                let deadline = if !sampling && !summary.finished && elapsed < RECORD {
                    next.min(RECORD)
                } else {
                    LIFE
                };
                let wait = deadline.saturating_sub(started.elapsed()).min(PERIOD);
                let timeout = Timespec::try_from(wait).map_err(|_| "timeout")?;
                let mut sources = [
                    PollFd::new(&socket, PollFlags::IN),
                    PollFd::new(&result_ready, PollFlags::IN),
                ];
                match poll(&mut sources, Some(&timeout)) {
                    Ok(_) | Err(rustix::io::Errno::INTR) => (),
                    Err(_) => return Err("socket"),
                }
            }
            Err(_) => return Err("socket"),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_synthetic_fps() {
        let mut w = Windows::default();
        w.add(None);
        w.add(Some(&json!({"fps":60})));
        assert_eq!(w.status("a.b", PERIOD)["fps"], Value::Null);
        for raw in [58, 60, 62, 70] {
            w.add(Some(&json!({"fps":raw,"p95Tenths":190})));
        }
        assert_eq!(w.status("a.b", PERIOD)["fps"], 61);
        assert_eq!(w.status("a.b", RECORD)["phase"], "ready");
        w.finished = true;
        w.add(Some(&json!({"fps":13,"p95Tenths":300})));
        assert_eq!(w.status("a.b", PERIOD)["count"], 4);
    }
}
