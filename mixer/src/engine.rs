// SPDX-License-Identifier: Apache-2.0
//! `Engine`: what the QML window sees of the SoundMix engine.
//!
//! Qt's thread never waits on D-Bus. Requests from QML are handed to a worker
//! thread; everything the engine says comes back through `qt_thread().queue`.

use std::pin::Pin;
use std::sync::mpsc::{self, Sender};

use cxx_qt::{CxxQtType, Threading};
use cxx_qt_lib::QString;

use crate::dbus::{self, Command, Update};

#[cxx_qt::bridge]
pub mod qobject {
    unsafe extern "C++" {
        include!("cxx-qt-lib/qstring.h");
        type QString = cxx_qt_lib::QString;
    }

    extern "RustQt" {
        #[qobject]
        #[qml_element]
        #[qproperty(QString, state)]
        #[qproperty(QString, streams_json, cxx_name = "streamsJson")]
        #[qproperty(QString, output_json, cxx_name = "outputJson")]
        type Engine = super::EngineRust;

        /// Peak levels as a JSON array of `[id, peak]`; id 0 is the output.
        #[qsignal]
        fn levels(self: Pin<&mut Engine>, json: QString);

        #[qinvokable]
        #[cxx_name = "setVolume"]
        fn set_volume(self: &Engine, id: u32, volume: f64);

        #[qinvokable]
        #[cxx_name = "setMute"]
        fn set_mute(self: &Engine, id: u32, muted: bool);

        #[qinvokable]
        #[cxx_name = "setOutputVolume"]
        fn set_output_volume(self: &Engine, volume: f64);

        #[qinvokable]
        #[cxx_name = "setOutputMute"]
        fn set_output_mute(self: &Engine, muted: bool);

        #[qinvokable]
        #[cxx_name = "watchLevels"]
        fn watch_levels(self: &Engine, enable: bool);

        #[qinvokable]
        fn retry(self: &Engine);
    }

    impl cxx_qt::Threading for Engine {}
    impl cxx_qt::Initialize for Engine {}
}

pub struct EngineRust {
    state: QString,
    streams_json: QString,
    output_json: QString,
    commands: Option<Sender<Command>>,
}

impl Default for EngineRust {
    fn default() -> Self {
        Self {
            state: QString::from("connecting"),
            streams_json: QString::from("[]"),
            output_json: QString::default(),
            commands: None,
        }
    }
}

impl cxx_qt::Initialize for qobject::Engine {
    fn initialize(mut self: Pin<&mut Self>) {
        let (commands, inbox) = mpsc::channel();
        self.as_mut().rust_mut().commands = Some(commands);

        let qt_thread = self.qt_thread();
        dbus::spawn(inbox, move |update| {
            // An error only means the window is already gone.
            let _ = qt_thread.queue(move |mut engine| match update {
                Update::State(state) => engine.as_mut().set_state(QString::from(state)),
                Update::Streams(json) => engine.as_mut().set_streams_json(QString::from(&json)),
                Update::Output(json) => engine.as_mut().set_output_json(QString::from(&json)),
                Update::Levels(json) => engine.as_mut().levels(QString::from(&json)),
            });
        });
    }
}

impl qobject::Engine {
    fn send(&self, command: Command) {
        if let Some(commands) = &self.rust().commands {
            // The worker lives as long as the process.
            let _ = commands.send(command);
        }
    }

    fn set_volume(&self, id: u32, volume: f64) {
        if let Some(volume) = dbus::valid_volume(volume) {
            self.send(Command::SetVolume(id, volume));
        }
    }

    fn set_mute(&self, id: u32, muted: bool) {
        self.send(Command::SetMute(id, muted));
    }

    fn set_output_volume(&self, volume: f64) {
        if let Some(volume) = dbus::valid_volume(volume) {
            self.send(Command::SetOutputVolume(volume));
        }
    }

    fn set_output_mute(&self, muted: bool) {
        self.send(Command::SetOutputMute(muted));
    }

    fn watch_levels(&self, enable: bool) {
        self.send(Command::WatchLevels(enable));
    }

    fn retry(&self) {
        self.send(Command::Retry);
    }
}
