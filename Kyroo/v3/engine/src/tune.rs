//! A profile is a map of catalog IDs to choices, never a script or a path.
use crate::{
    Device, Result, atomic, bounded,
    catalog::{self, Control},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::os::unix::fs::OpenOptionsExt;
use std::time::{SystemTime, UNIX_EPOCH};

type Map = BTreeMap<String, String>;
const PROFILES: [&str; 6] = [
    "stock",
    "balanced",
    "battery",
    "performance",
    "eco",
    "custom",
];
const DB: &str = "studio.json";
const JOURNAL: &str = "studio.pending";
const LIMIT: u64 = 524_288;

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Preferences {
    profiles: BTreeMap<String, Map>,
    poll: u64,
    debounce: u64,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            profiles: BTreeMap::new(),
            poll: 2000,
            debounce: 500,
        }
    }
}
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Backup {
    stamp: u64,
    config: Preferences,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Owner {
    original: String,
    written: String,
}

#[derive(Serialize, Deserialize, Clone, Default, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
struct State {
    revision: u64,
    boot: String,
    config: Preferences,
    backups: Vec<Backup>,
    owners: BTreeMap<String, Owner>,
    paused: BTreeSet<String>,
    profile: String,
    app: String,
    suspended: bool,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Step {
    key: String,
    before: String,
    after: String,
}
#[derive(Serialize, Deserialize)]
struct Journal {
    revision: u64,
    boot: String,
    steps: Vec<Step>,
}

fn scope(s: &str) -> bool {
    s == "global" || PROFILES.contains(&s) || crate::package(s)
}
fn valid_pref(c: &Preferences) -> bool {
    [1000, 1500, 2000, 3000, 4000, 6000].contains(&c.poll)
        && [0, 250, 500, 1000, 1500, 2000, 3000].contains(&c.debounce)
        && c.profiles.len() <= 32
        && c.profiles.iter().all(|(k, m)| {
            scope(k)
                && m.len() <= 96
                && m.iter()
                    .all(|(id, v)| catalog::token(id) && catalog::token(v))
        })
}
fn read_state(dev: &Device) -> Result<State> {
    let path = dev.state.join(DB);
    if !path.exists() && !path.is_symlink() {
        return Ok(State::default());
    }
    let s: State = serde_json::from_str(&bounded(&path, LIMIT).map_err(|_| "state")?)
        .map_err(|_| "invalid")?;
    if !valid_pref(&s.config)
        || s.backups.len() > 5
        || s.backups.iter().any(|b| !valid_pref(&b.config))
        || s.owners.len() > 96
        || !s
            .owners
            .values()
            .all(|o| catalog::token(&o.written) && catalog::token(&o.original))
    {
        return Err("invalid");
    }
    Ok(s)
}

pub fn timing(dev: &Device) -> (u64, u64) {
    read_state(dev).map_or((2000, 500), |s| (s.config.poll, s.config.debounce))
}

fn backup(s: &mut State, previous: &Preferences) {
    if s.backups.first().is_some_and(|b| b.config == *previous) {
        return;
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |v| v.as_secs());
    let stamp = now.max(s.backups.first().map_or(1, |b| b.stamp.saturating_add(1)));
    s.backups.insert(
        0,
        Backup {
            stamp,
            config: previous.clone(),
        },
    );
    s.backups.truncate(5);
}
fn get<'a>(catalog: &'a [Control], key: &str) -> Result<&'a Control> {
    catalog.iter().find(|c| c.id == key).ok_or("unknown")
}

fn recover(dev: &Device, old: &State, boot: &str, catalog: &[Control]) -> Result<()> {
    let path = dev.state.join(JOURNAL);
    if !path.exists() && !path.is_symlink() {
        return Ok(());
    }
    let pending: Journal = serde_json::from_str(&bounded(&path, 65536).map_err(|_| "journal")?)
        .map_err(|_| "journal")?;
    if pending.revision > old.revision && pending.boot == boot {
        for step in pending.steps.iter().rev() {
            let control = get(catalog, &step.key)?;
            if control.current().as_deref() == Some(&step.after) {
                control
                    .write(&step.after, &step.before)
                    .map_err(|_| "recovery")?;
            }
        }
    }
    fs::remove_file(path).map_err(|_| "journal")
}

fn desired(s: &State) -> Map {
    let mut values = Map::new();
    for key in ["global", &s.profile, &s.app] {
        if let Some(overrides) = s.config.profiles.get(key) {
            values.extend(overrides.clone());
        }
    }
    if s.suspended {
        values.retain(|k, _| {
            matches!(
                k.as_str(),
                "currentLimit"
                    | "chargeEnd"
                    | "fastOpen"
                    | "autoCork"
                    | "cache"
                    | "stat"
                    | "swap"
                    | "vmaRead"
                    | "compaction"
                    | "ttl"
                    | "watermark"
            )
        });
    }
    values
}

fn plans(s: &mut State, catalog: &[Control], explicit: Option<&str>) -> Result<Vec<Step>> {
    let want = desired(s);
    let mut actions = Vec::new();
    for c in catalog {
        let id = &c.id;
        let Some(chosen) = want
            .get(id)
            .or_else(|| s.owners.get(id).map(|o| &o.original))
            .cloned()
        else {
            s.paused.remove(id);
            continue;
        };
        let Some(value) = c.current() else {
            if explicit == Some(id) {
                return Err("unsupported");
            }
            s.paused.insert(id.clone());
            continue;
        };
        let owner = s.owners.get(id).cloned();
        let drift = owner.as_ref().is_some_and(|o| o.written != value);
        if drift {
            s.owners.remove(id);
            if want.contains_key(id) {
                s.paused.insert(id.clone());
            } else {
                s.paused.remove(id);
            }
        }
        if explicit == Some(id) || !want.contains_key(id) && !drift {
            s.paused.remove(id);
        } else if s.paused.contains(id) || drift {
            continue;
        }
        let original = if drift {
            value.clone()
        } else {
            owner.map_or_else(|| value.clone(), |o| o.original)
        };
        if want.contains_key(id) && chosen != value {
            if c.validate(&chosen).is_err() {
                if explicit == Some(id) {
                    return Err("unsupported");
                }
                s.paused.insert(id.clone());
                continue;
            }
            if c.decrease_only
                && chosen.parse::<u64>().map_err(|_| "number")?
                    > value.parse::<u64>().map_err(|_| "number")?
            {
                return Err("ceiling");
            }
        }
        if value != chosen {
            actions.push(Step {
                key: id.clone(),
                before: value,
                after: chosen.clone(),
            });
        }
        if chosen == original {
            s.owners.remove(id);
        } else {
            s.owners.insert(
                id.clone(),
                Owner {
                    original,
                    written: chosen,
                },
            );
        }
    }
    for (lo, hi) in [
        ("topMin", "topMax"),
        ("fgMin", "fgMax"),
        ("ddrMin", "ddrMax"),
    ] {
        let final_value = |key: &str| -> Option<f64> {
            let end = actions
                .iter()
                .find(|op| op.key == key)
                .map(|op| op.after.as_str())
                .or_else(|| get(catalog, key).ok()?.value.as_deref())?;
            if end == "max" {
                return Some(100.);
            }
            end.parse().ok()
        };
        if let (Some(a), Some(b)) = (final_value(lo), final_value(hi))
            && a > b
            && actions.iter().any(|a| a.key == lo || a.key == hi)
        {
            return Err("range");
        }
    }
    actions.sort_by_key(|op| {
        let number = |x: &str| x.parse::<f64>().unwrap_or(100.);
        let increasing = number(&op.after) > number(&op.before);
        if (op.key.ends_with("Max") && increasing) || (op.key.ends_with("Min") && !increasing) {
            0
        } else if op.key.ends_with("Gov") {
            1
        } else {
            2
        }
    });
    Ok(actions)
}

fn commit(
    dev: &Device,
    old: &State,
    s: &mut State,
    steps: Vec<Step>,
    catalog: &[Control],
) -> Result<()> {
    if s == old && steps.is_empty() {
        return Ok(());
    }
    s.revision = old.revision.checked_add(1).ok_or("revision")?;
    let data = serde_json::to_vec(s).map_err(|_| "state")?;
    if data.len() as u64 > LIMIT {
        return Err("capacity");
    }
    let path = dev.state.join(JOURNAL);
    let journal = Journal {
        revision: s.revision,
        boot: s.boot.clone(),
        steps,
    };
    if !journal.steps.is_empty() {
        atomic(&path, &serde_json::to_vec(&journal).map_err(|_| "journal")?)?;
    }
    let result = (|| {
        for step in &journal.steps {
            get(catalog, &step.key)?.write(&step.before, &step.after)?;
        }
        for step in &journal.steps {
            if get(catalog, &step.key)?.current().as_deref() != Some(&step.after) {
                return Err("readback");
            }
        }
        atomic(&dev.state.join(DB), &data)
    })();
    if result.is_err() {
        recover(dev, old, &s.boot, catalog)?;
    } else if !journal.steps.is_empty() {
        let _ = fs::remove_file(path);
    }
    result
}

fn describe(dev: &Device, s: &State) -> Value {
    let controls = catalog::discover(dev);
    let backups: Vec<_> = s
        .backups
        .iter()
        .map(|b| {
            json!({"stamp":b.stamp,
        "count":b.config.profiles.values().map(Map::len).sum::<usize>()})
        })
        .collect();
    let mode = if s.profile.is_empty() {
        "stock"
    } else {
        &s.profile
    };
    let mut paused = s.paused.clone();
    let has_boot = dev.boot().is_ok_and(|b| b == s.boot);
    if !has_boot && !s.owners.is_empty() {
        paused.extend(s.owners.keys().cloned());
    }
    for (key, owner) in &s.owners {
        if get(&controls, key).ok().and_then(|c| c.value.as_ref()) != Some(&owner.written) {
            paused.insert(key.clone());
        }
    }
    json!({"revision":s.revision,"profile":mode,"suspended":s.suspended,"controls":controls,
        "profiles":s.config.profiles,"poll":s.config.poll,"debounce":s.config.debounce,"paused":paused,
        "backups":backups,"owned":s.owners.keys().collect::<Vec<_>>(),"pending":dev.state.join(JOURNAL).exists()})
}

fn context(dev: &Device, s: &mut State) {
    let state = bounded(&dev.state.join("effective"), 160).unwrap_or_default();
    let profile = state.trim().split(':').next().unwrap_or("stock");
    s.profile = if PROFILES.contains(&profile) {
        profile.to_owned()
    } else {
        "stock".into()
    };
    s.suspended = bounded(&dev.state.join("reason"), 64).is_ok_and(|v| {
        matches!(
            v.trim(),
            "thermal" | "thermalUnknown" | "cooldown" | "sleep"
        )
    });
    if s.suspended {
        s.app.clear();
    }
}

pub fn command(dev: &Device, args: &[&str]) -> Result<Value> {
    if dev.state.join("studio.lock").is_symlink() {
        return Err("state");
    }
    let lock = fs::OpenOptions::new()
        .create(true)
        .mode(0o600)
        .truncate(false)
        .write(true)
        .open(dev.state.join("studio.lock"))
        .map_err(|_| "state")?;
    lock.try_lock().map_err(|_| "busy")?;
    let old = read_state(dev)?;
    if args == ["status"] {
        return Ok(describe(dev, &old));
    }
    let boot = dev.boot()?;
    if args.first() == Some(&"sync") && old == State::default() && !dev.state.join(JOURNAL).exists()
    {
        return Ok(Value::Null);
    }
    let mut s = old.clone();
    if s.boot != boot {
        s.boot.clone_from(&boot);
        s.owners.clear();
        s.paused.clear();
        s.app.clear();
        s.profile.clear();
    }
    let mut explicit = None;
    let mut edited = false;
    let mut binding = None;
    let mut batch = Vec::new();
    match args {
        ["sync", profile, app, reason]
            if PROFILES.contains(profile) && (*app == "-" || crate::package(app)) =>
        {
            (*profile).clone_into(&mut s.profile);
            s.app = if *reason == "rule" && s.config.profiles.contains_key(*app) {
                (*app).to_owned()
            } else {
                String::new()
            };
            s.suspended = matches!(*reason, "thermal" | "thermalUnknown" | "cooldown" | "sleep");
            if old == s && !dev.state.join(JOURNAL).exists() {
                return Ok(Value::Null);
            }
        }
        ["reset" | "uninstall"] => {
            s.config = Preferences::default();
            s.paused.clear();
            s.app.clear();
            if args[0] == "uninstall" {
                s.backups.clear();
            } else if old.config != s.config {
                backup(&mut s, &old.config);
            }
        }
        ["preview", target, hex] if scope(target) => {
            return crate::preset::preview(dev, target, hex);
        }
        ["merge", target, list, revision] if scope(target) => {
            if revision.parse::<u64>().ok() != Some(old.revision) {
                return Err("revision");
            }
            let values = s.config.profiles.entry((*target).to_owned()).or_default();
            for item in list.split(',') {
                let (key, val) = item.split_once(':').ok_or("arguments")?;
                if !catalog::token(key)
                    || !catalog::token(val)
                    || batch.iter().any(|(k, _)| *k == key)
                    || batch.len() >= 75
                {
                    return Err("arguments");
                }
                batch.push((key, val));
                values.insert(key.to_owned(), val.to_owned());
            }
            edited = true;
        }
        ["set", target, key, val, revision]
            if scope(target) && catalog::token(key) && (catalog::token(val) || *val == "auto") =>
        {
            if revision.parse::<u64>().ok() != Some(old.revision) {
                return Err("revision");
            }
            binding = Some((*target, *key, *val));
            let values = s.config.profiles.entry((*target).to_owned()).or_default();
            if *val == "auto" {
                values.remove(*key);
            } else {
                values.insert((*key).to_owned(), (*val).to_owned());
            }
            if values.is_empty() {
                s.config.profiles.remove(*target);
            }
            edited = true;
            if *val != "auto" {
                explicit = Some(*key);
            }
        }
        ["timing", poll, debounce] => {
            s.config.poll = poll.parse().map_err(|_| "range")?;
            s.config.debounce = debounce.parse().map_err(|_| "range")?;
            edited = true;
        }
        ["clear", target] if scope(target) => {
            s.config.profiles.remove(*target);
            edited = true;
        }
        ["save"] => backup(&mut s, &old.config),
        ["restore" | "delete", stamp] => {
            let n = stamp.parse::<u64>().map_err(|_| "stamp")?;
            let idx = s.backups.iter().position(|b| b.stamp == n).ok_or("stamp")?;
            if args[0] == "delete" {
                s.backups.remove(idx);
            } else {
                s.config = s.backups[idx].config.clone();
                edited = true;
            }
        }
        _ => return Err("arguments"),
    }
    if !valid_pref(&s.config) {
        return Err("range");
    }
    if edited && s.config != old.config {
        backup(&mut s, &old.config);
    }
    if args[0] != "sync" {
        context(dev, &mut s);
    }
    if matches!(args, ["save"] | ["delete", _] | ["timing", _, _])
        && !dev.state.join(JOURNAL).exists()
    {
        commit(dev, &old, &mut s, Vec::new(), &[])?;
        return Ok(describe(dev, &s));
    }
    let mut controls = catalog::discover(dev);
    if dev.state.join(JOURNAL).exists() {
        recover(dev, &old, &boot, &controls)?;
        controls = catalog::discover(dev);
    }
    if let Some((target, key, val)) = binding {
        let row = get(&controls, key)?;
        if row.global && target != "global" {
            return Err("global");
        }
        if val != "auto" {
            row.validate(val)?;
        }
        if target != "global" && target != s.profile && target != s.app {
            explicit = None;
        }
    }
    for (key, value) in &batch {
        let row = get(&controls, key)?;
        if row.group == "battery" || row.global && args[1] != "global" {
            return Err("global");
        }
        row.validate(value)?;
        if s.owners
            .get(*key)
            .is_some_and(|owner| Some(&owner.written) != row.value.as_ref())
        {
            return Err("changed");
        }
        s.paused.remove(*key);
    }
    let steps = plans(&mut s, &controls, explicit)?;
    if batch.iter().any(|(key, _)| s.paused.contains(*key)) {
        return Err("unsupported");
    }
    if matches!(args, ["reset" | "uninstall"]) && !s.owners.is_empty() {
        return Err("recovery");
    }
    commit(dev, &old, &mut s, steps, &controls)?;
    if matches!(args, ["reset" | "uninstall"]) {
        if s.backups.is_empty() && dev.state.join(DB).exists() {
            fs::remove_file(dev.state.join(DB)).map_err(|_| "state")?;
        }
        return Ok(Value::Null);
    }
    if args.first() == Some(&"sync") {
        return Ok(Value::Null);
    }
    Ok(describe(dev, &s))
}
