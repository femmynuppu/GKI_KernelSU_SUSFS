use crate::{Device, Result, frames, tune};
use std::fs::{self, OpenOptions};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::os::unix::net::UnixDatagram;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const SOCKET: &str = "wake.sock";

#[derive(Default)]
struct Focus {
    active: String,
    pending: Option<(String, Instant)>,
}
impl Focus {
    fn update(&mut self, app: &str, now: Instant, debounce: Duration) -> &str {
        if self.active == app {
            self.pending = None;
        } else if app.is_empty()
            || self.active.is_empty() && self.pending.is_none() && debounce.is_zero()
        {
            app.clone_into(&mut self.active);
            self.pending = None;
        } else {
            if self.pending.as_ref().is_none_or(|(name, _)| name != app) {
                self.pending = Some((app.to_owned(), now));
            }
            if let Some((_, since)) = &self.pending
                && now.duration_since(*since) >= debounce
            {
                app.clone_into(&mut self.active);
                self.pending = None;
            }
        }
        &self.active
    }
}

pub fn notify(dev: &Device) -> Result<()> {
    let socket = UnixDatagram::unbound().map_err(|_| "socket")?;
    socket.set_nonblocking(true).map_err(|_| "socket")?;
    socket
        .send_to(b"r", dev.state.join(SOCKET))
        .map(|_| ())
        .map_err(|_| "asleep")
}

struct Cleanup(std::path::PathBuf);
impl Drop for Cleanup {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub fn run(dev: &Device) -> Result<()> {
    if dev.state.join("monitor.lock").is_symlink() {
        return Err("state");
    }
    let lock = OpenOptions::new()
        .mode(0o600)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dev.state.join("monitor.lock"))
        .map_err(|_| "state")?;
    if lock.try_lock().is_err() {
        return Ok(());
    }
    let path = dev.state.join(SOCKET);
    if path.is_symlink() {
        return Err("socket");
    }
    let _ = fs::remove_file(&path);
    let socket = UnixDatagram::bind(&path).ok();
    if socket.is_some() {
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    let cleanup = Cleanup(path);
    let script = dev.root.join("data/adb/modules/kyroo_13t/kyroo.sh");
    let mut focus = Focus::default();
    let mut settings = tune::timing(dev);
    let mut failures = 0_u8;
    while script.is_file() {
        let rules = crate::bounded(&dev.state.join("config"), 8192).unwrap_or_default();
        let enabled = rules
            .split_whitespace()
            .nth(11)
            .is_some_and(|s| s != "-" && !s.is_empty());
        let pause = if enabled {
            if focus.pending.is_some() {
                settings.1.min(settings.0).max(250)
            } else {
                settings.0
            }
        } else {
            6000
        };
        // On ROMs that disallow local sockets, bounded polling remains available.
        let delay = Duration::from_millis(pause);
        if let Some(s) = &socket {
            if s.set_read_timeout(Some(delay)).is_ok() {
                match s.recv(&mut [0u8; 1]) {
                    Ok(_) => {
                        settings = tune::timing(dev);
                        std::thread::sleep(Duration::from_millis(80));
                    }
                    Err(e)
                        if matches!(
                            e.kind(),
                            std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                        ) => {}
                    Err(_) => std::thread::sleep(delay),
                }
            } else {
                std::thread::sleep(delay);
            }
        } else {
            std::thread::sleep(delay);
            settings = tune::timing(dev);
        }
        if !script.is_file() {
            break;
        }
        let enabled = crate::bounded(&dev.state.join("config"), 8192)
            .unwrap_or_default()
            .split_whitespace()
            .nth(11)
            .is_some_and(|v| v != "-");
        let front = if enabled && dev.allowed() {
            frames::current_app().unwrap_or_default()
        } else {
            String::new()
        };
        let chosen = focus.update(&front, Instant::now(), Duration::from_millis(settings.1));
        #[cfg(not(feature = "testbed"))]
        let mut cmd = Command::new("/data/adb/ksu/bin/busybox");
        #[cfg(not(feature = "testbed"))]
        cmd.arg("sh");
        #[cfg(feature = "testbed")]
        let mut cmd = Command::new("/bin/sh");
        cmd.arg(&script)
            .arg("tick")
            .arg(if chosen.is_empty() { "-" } else { chosen });
        let status = cmd
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        match status.ok().and_then(|s| s.code()) {
            Some(0) => failures = 0,
            Some(3) => {
                // Synchronize exit with start_monitor, which holds the same write lock.
                let guard_path = dev.state.join("write.lock");
                if guard_path.is_symlink() {
                    return Err("state");
                }
                let writer = OpenOptions::new()
                    .mode(0o600)
                    .write(true)
                    .create(true)
                    .truncate(false)
                    .open(guard_path)
                    .map_err(|_| "state")?;
                if writer.try_lock().is_err() {
                    continue;
                }
                if dev.state.join("watch.request").is_file() && dev.allowed() {
                    // A new write requested monitoring in the middle of the hand-off.
                    if watch_requested(dev) {
                        continue;
                    }
                    let _ = fs::remove_file(dev.state.join("watch.request"));
                }
                drop(cleanup);
                drop(lock);
                drop(writer);
                return Ok(());
            }
            Some(4) => {}
            _ => {
                failures += 1;
                if failures >= 3 {
                    let _ = crate::atomic(&dev.state.join("problem"), b"watch\n");
                    return Err("watch");
                }
            }
        }
    }
    Ok(())
}

fn watch_requested(dev: &Device) -> bool {
    let raw = crate::bounded(&dev.state.join("config"), 8192).unwrap_or_default();
    let cfg: Vec<_> = raw.split_ascii_whitespace().collect();
    if cfg.get(1).is_some_and(|v| *v != "stock")
        || [2, 3, 12].iter().any(|&i| cfg.get(i) == Some(&"1"))
        || cfg.get(11).is_some_and(|v| *v != "-")
        || dev.state.join("render").exists()
        || dev.state.join("routing").exists()
    {
        return true;
    }
    let data = crate::bounded(&dev.state.join("options"), 512).unwrap_or_default();
    let mut lines = data.lines();
    let options: Vec<_> = lines
        .next()
        .unwrap_or("")
        .split_ascii_whitespace()
        .collect();
    let session: Vec<_> = lines
        .next()
        .unwrap_or("")
        .split_ascii_whitespace()
        .collect();
    let scoped = dev
        .boot()
        .is_ok_and(|b| session.get(3) == Some(&b.as_str()));
    options.first().is_some_and(|v| *v != "0")
        || if scoped {
            session.get(2) == Some(&"1")
        } else {
            options.get(3).is_some_and(|v| *v != "0")
        }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn foreground_debounces_and_drops_on_loss() {
        let mut f = Focus::default();
        let start = Instant::now();
        let mut sample = |s: &str, ms: u64| {
            f.update(
                s,
                start + Duration::from_millis(ms),
                Duration::from_millis(500),
            )
            .to_owned()
        };
        assert_eq!(sample("a.b", 0), "");
        assert_eq!(sample("a.b", 500), "a.b");
        assert_eq!(sample("c.d", 600), "a.b");
        assert_eq!(sample("a.b", 700), "a.b");
        assert_eq!(sample("", 800), "");
    }
}
