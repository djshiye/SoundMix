// SPDX-License-Identifier: Apache-2.0
//! The D-Bus side of the mixer window: a client of the SoundMix engine.
//!
//! The contract is `docs/dbus-api.md`. Output control and level meters are
//! optional parts of it; when the engine does not offer them the window simply
//! hides those features.
//!
//! Nothing received from the bus is trusted: records are size-capped, only
//! known keys with the expected types are kept, and numbers are range-checked
//! before they reach the interface.

use std::collections::HashMap;
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;

use futures_lite::StreamExt;
use serde_json::{json, Map, Value};
use zbus::{fdo, Connection, OwnedVariant, Proxy, Variant};

const BUS_NAME: &str = "io.github.djshiye.SoundMix";
const OBJECT_PATH: &str = "/io/github/djshiye/SoundMix";
const INTERFACE: &str = "io.github.djshiye.SoundMix.Mixer1";
const API_VERSION: u32 = 1;

pub const MAX_VOLUME: f64 = 1.5;
const MAX_STREAMS: usize = 256;
const MAX_TEXT: usize = 512;

/// A request from the window.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Command {
    SetVolume(u32, f64),
    SetMute(u32, bool),
    SetOutputVolume(f64),
    SetOutputMute(bool),
    WatchLevels(bool),
    Retry,
}

/// Something the window should show.
#[derive(Debug, Clone, PartialEq)]
pub enum Update {
    /// `connecting`, `connected`, `missing` or `outdated`.
    State(&'static str),
    /// JSON array of stream records.
    Streams(String),
    /// JSON object for the output device; empty when the engine has none.
    Output(String),
    /// JSON array of `[id, peak]`.
    Levels(String),
}

type Record = HashMap<String, OwnedVariant>;

/// Returns the volume if the engine would accept it.
pub fn valid_volume(volume: f64) -> Option<f64> {
    (volume.is_finite() && (0.0..=MAX_VOLUME).contains(&volume)).then_some(volume)
}

fn text(value: &Variant<'_>) -> Option<Value> {
    match value {
        Variant::Str(s) => Some(Value::from(
            s.as_str().chars().take(MAX_TEXT).collect::<String>(),
        )),
        _ => None,
    }
}

fn volume(value: &Variant<'_>) -> Option<Value> {
    match value {
        Variant::F64(v) if v.is_finite() => Some(json!(v.clamp(0.0, MAX_VOLUME))),
        _ => None,
    }
}

fn flag(value: &Variant<'_>) -> Option<Value> {
    match value {
        Variant::Bool(b) => Some(Value::from(*b)),
        _ => None,
    }
}

/// Keeps the known, well-typed keys of a stream record. `None` without an id.
pub fn stream_to_json(record: &Record) -> Option<Value> {
    let mut out = Map::new();
    for (key, value) in record {
        let value: &Variant<'_> = value;
        let converted = match key.as_str() {
            "id" => match value {
                Variant::U32(id) => Some(Value::from(*id)),
                _ => None,
            },
            "app_key" | "app_name" | "icon_name" | "title" => text(value),
            "volume" => volume(value),
            "muted" | "active" => flag(value),
            _ => None,
        };
        if let Some(converted) = converted {
            out.insert(key.clone(), converted);
        }
    }
    out.contains_key("id").then_some(Value::Object(out))
}

/// Keeps the known, well-typed keys of an output record.
pub fn output_to_json(record: &Record) -> Value {
    let mut out = Map::new();
    for (key, value) in record {
        let value: &Variant<'_> = value;
        let converted = match key.as_str() {
            "name" | "description" | "icon_name" => text(value),
            "volume" => volume(value),
            "muted" => flag(value),
            _ => None,
        };
        if let Some(converted) = converted {
            out.insert(key.clone(), converted);
        }
    }
    Value::Object(out)
}

pub fn levels_to_json(peaks: &[(u32, f64)]) -> String {
    let pairs: Vec<Value> = peaks
        .iter()
        .take(MAX_STREAMS + 1)
        .filter(|(_, peak)| peak.is_finite())
        .map(|(id, peak)| json!([id, peak.clamp(0.0, 1.0)]))
        .collect();
    Value::Array(pairs).to_string()
}

/// The stream list, kept in the order the engine announced it.
#[derive(Default)]
pub struct Streams(Vec<Value>);

impl Streams {
    pub fn replace(&mut self, records: &[Record]) {
        self.0 = records
            .iter()
            .filter_map(stream_to_json)
            .take(MAX_STREAMS)
            .collect();
    }

    /// Adds a stream, or replaces the one with the same id.
    pub fn upsert(&mut self, record: &Record) {
        let Some(stream) = stream_to_json(record) else {
            return;
        };
        match self.0.iter().position(|s| s["id"] == stream["id"]) {
            Some(index) => self.0[index] = stream,
            None if self.0.len() < MAX_STREAMS => self.0.push(stream),
            None => {}
        }
    }

    pub fn remove(&mut self, id: u32) {
        self.0.retain(|s| s["id"] != id);
    }

    pub fn clear(&mut self) {
        self.0.clear();
    }

    pub fn to_json(&self) -> String {
        Value::Array(self.0.clone()).to_string()
    }
}

#[derive(Default)]
struct Shared {
    streams: Streams,
    want_levels: bool,
}

#[derive(Clone)]
struct Client<F> {
    proxy: Proxy<'static>,
    shared: Arc<Mutex<Shared>>,
    notify: F,
}

impl<F: Fn(Update) + Send + Clone + 'static> Client<F> {
    fn shared(&self) -> MutexGuard<'_, Shared> {
        // The data is plain; a panic elsewhere cannot leave it half-updated.
        self.shared.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn publish_streams(&self) {
        let json = self.shared().streams.to_json();
        (self.notify)(Update::Streams(json));
    }

    fn disconnected(&self, state: &'static str) {
        self.shared().streams.clear();
        (self.notify)(Update::State(state));
        self.publish_streams();
        (self.notify)(Update::Output(String::new()));
    }

    /// Loads everything from an engine that is on the bus.
    async fn sync(&self) {
        match self.proxy.get_property::<u32>("ApiVersion").await {
            Ok(API_VERSION) => {}
            Ok(_) => return self.disconnected("outdated"),
            Err(_) => return self.disconnected("missing"),
        }

        let records: Vec<Record> = match self.proxy.call("GetStreams", &()).await {
            Ok(records) => records,
            Err(_) => return self.disconnected("missing"),
        };
        self.shared().streams.replace(&records);
        self.publish_streams();

        // Optional in the contract.
        let output = match self.proxy.call::<_, _, Record>("GetOutput", &()).await {
            Ok(record) => output_to_json(&record).to_string(),
            Err(_) => String::new(),
        };
        (self.notify)(Update::Output(output));

        if self.shared().want_levels {
            let _ = self.proxy.call::<_, _, ()>("WatchLevels", &(true,)).await;
        }
        (self.notify)(Update::State("connected"));
    }

    /// Starts the engine if D-Bus knows how to, then syncs.
    async fn connect(&self) {
        (self.notify)(Update::State("connecting"));
        if let Ok(bus) = fdo::DBusProxy::new(self.proxy.connection()).await {
            if let Ok(name) = BUS_NAME.try_into() {
                let _ = bus.start_service_by_name(name, 0).await;
            }
        }
        self.sync().await;
    }

    async fn run(&self, command: Command) {
        let result: zbus::Result<()> = match command {
            Command::SetVolume(id, volume) => self.proxy.call("SetVolume", &(id, volume)).await,
            Command::SetMute(id, muted) => self.proxy.call("SetMute", &(id, muted)).await,
            Command::SetOutputVolume(volume) => {
                self.proxy.call("SetOutputVolume", &(volume,)).await
            }
            Command::SetOutputMute(muted) => self.proxy.call("SetOutputMute", &(muted,)).await,
            Command::WatchLevels(enable) => {
                let changed = std::mem::replace(&mut self.shared().want_levels, enable) != enable;
                if !changed {
                    return;
                }
                // Meters are optional: an engine without them answers with an error.
                let _ = self.proxy.call::<_, _, ()>("WatchLevels", &(enable,)).await;
                return;
            }
            Command::Retry => return self.connect().await,
        };
        if let Err(error) = result {
            eprintln!("soundmix-mixer: {command:?} failed: {error}");
        }
    }

    /// Applies the engine's signals until the bus connection ends.
    async fn follow_signals(&self) -> zbus::Result<()> {
        let mut signals = self.proxy.receive_all_signals().await?;
        while let Some(message) = signals.next().await {
            let header = message.header();
            let Some(member) = header.member() else {
                continue;
            };
            let body = message.body();
            match member.as_str() {
                "StreamAdded" | "StreamChanged" => {
                    if let Ok((record,)) = body.deserialize::<(Record,)>() {
                        self.shared().streams.upsert(&record);
                        self.publish_streams();
                    }
                }
                "StreamRemoved" => {
                    if let Ok((id,)) = body.deserialize::<(u32,)>() {
                        self.shared().streams.remove(id);
                        self.publish_streams();
                    }
                }
                "OutputChanged" => {
                    if let Ok((record,)) = body.deserialize::<(Record,)>() {
                        (self.notify)(Update::Output(output_to_json(&record).to_string()));
                    }
                }
                "Levels" => {
                    if let Ok((peaks,)) = body.deserialize::<(Vec<(u32, f64)>,)>() {
                        (self.notify)(Update::Levels(levels_to_json(&peaks)));
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Re-syncs whenever the engine appears and clears when it leaves.
    async fn follow_owner(&self) -> zbus::Result<()> {
        let mut changes = self.proxy.receive_owner_changed().await?;
        while let Some(owner) = changes.next().await {
            match owner {
                Some(_) => self.sync().await,
                None => self.disconnected("missing"),
            }
        }
        Ok(())
    }
}

async fn open_proxy() -> zbus::Result<Proxy<'static>> {
    let connection = Connection::session().await?;
    zbus::proxy::Builder::<Proxy<'static>>::new(&connection)
        .destination(BUS_NAME)
        .path(OBJECT_PATH)
        .interface(INTERFACE)
        // The API version must be read fresh after every engine restart.
        .cache_properties(zbus::proxy::CacheProperties::No)
        .build()
        .await
}

/// Starts the worker threads. `notify` is called from them with every update.
pub fn spawn<F>(commands: Receiver<Command>, notify: F)
where
    F: Fn(Update) + Send + Clone + 'static,
{
    thread::spawn(move || {
        let proxy = match zbus::block_on(open_proxy()) {
            Ok(proxy) => proxy,
            Err(error) => {
                eprintln!("soundmix-mixer: no session bus: {error}");
                notify(Update::State("missing"));
                return;
            }
        };
        let client = Client {
            proxy,
            shared: Arc::new(Mutex::new(Shared::default())),
            notify,
        };

        let signals = client.clone();
        thread::spawn(move || {
            if let Err(error) = zbus::block_on(signals.follow_signals()) {
                eprintln!("soundmix-mixer: lost the engine's signals: {error}");
            }
        });

        let owner = client.clone();
        thread::spawn(move || {
            if let Err(error) = zbus::block_on(owner.follow_owner()) {
                eprintln!("soundmix-mixer: lost track of the engine: {error}");
            }
        });

        zbus::block_on(client.connect());
        // Ends when the window, and with it the sender, is gone.
        for command in commands {
            zbus::block_on(client.run(command));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(entries: Vec<(&str, Variant<'static>)>) -> Record {
        entries
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value.try_into().expect("owned variant")))
            .collect()
    }

    fn firefox(volume: f64) -> Record {
        record(vec![
            ("id", Variant::U32(7)),
            ("app_name", Variant::from("Firefox")),
            ("volume", Variant::F64(volume)),
            ("muted", Variant::Bool(false)),
        ])
    }

    #[test]
    fn volumes_outside_the_contract_are_refused() {
        assert_eq!(valid_volume(0.0), Some(0.0));
        assert_eq!(valid_volume(1.5), Some(1.5));
        assert_eq!(valid_volume(1.51), None);
        assert_eq!(valid_volume(-0.1), None);
        assert_eq!(valid_volume(f64::NAN), None);
        assert_eq!(valid_volume(f64::INFINITY), None);
    }

    #[test]
    fn stream_keeps_known_keys_and_clamps() {
        let mut input = firefox(9.0);
        input.extend(record(vec![("surprise", Variant::from("ignored"))]));
        let stream = stream_to_json(&input).expect("has an id");
        assert_eq!(stream["id"], 7);
        assert_eq!(stream["app_name"], "Firefox");
        assert_eq!(stream["volume"], 1.5);
        assert!(stream.get("surprise").is_none());
    }

    #[test]
    fn stream_with_wrong_types_loses_those_keys() {
        let input = record(vec![
            ("id", Variant::U32(1)),
            ("volume", Variant::from("loud")),
            ("muted", Variant::U32(1)),
        ]);
        let stream = stream_to_json(&input).expect("has an id");
        assert!(stream.get("volume").is_none());
        assert!(stream.get("muted").is_none());
    }

    #[test]
    fn stream_without_id_is_dropped() {
        assert!(stream_to_json(&record(vec![("app_name", Variant::from("x"))])).is_none());
        assert!(stream_to_json(&record(vec![("id", Variant::from("7"))])).is_none());
    }

    #[test]
    fn long_text_is_cut() {
        let input = record(vec![
            ("id", Variant::U32(1)),
            ("title", Variant::from("x".repeat(10_000))),
        ]);
        let stream = stream_to_json(&input).expect("has an id");
        assert_eq!(stream["title"].as_str().map(str::len), Some(MAX_TEXT));
    }

    #[test]
    fn list_upserts_in_place_and_removes() {
        let mut streams = Streams::default();
        streams.upsert(&firefox(0.5));
        streams.upsert(&record(vec![("id", Variant::U32(8))]));
        streams.upsert(&firefox(0.25));
        assert_eq!(streams.0.len(), 2);
        assert_eq!(streams.0[0]["volume"], 0.25);
        streams.remove(7);
        assert_eq!(streams.to_json(), r#"[{"id":8}]"#);
    }

    #[test]
    fn list_is_capped() {
        let mut streams = Streams::default();
        for id in 0..(MAX_STREAMS as u32 + 50) {
            streams.upsert(&record(vec![("id", Variant::U32(id))]));
        }
        assert_eq!(streams.0.len(), MAX_STREAMS);
    }

    #[test]
    fn levels_are_clamped_and_nan_dropped() {
        let json = levels_to_json(&[(0, 0.5), (3, 7.0), (4, f64::NAN), (5, -1.0)]);
        assert_eq!(json, "[[0,0.5],[3,1.0],[5,0.0]]");
    }
}
