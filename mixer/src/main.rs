// SPDX-License-Identifier: Apache-2.0
//! The SoundMix mixer window.
//!
//! All of the interface is QML (see `qml/`). This binary only starts Qt and
//! provides `Engine`, the QML object that speaks to the SoundMix engine over
//! the session D-Bus (see `docs/dbus-api.md`).

mod dbus;
mod engine;

use cxx_qt_lib::{QGuiApplication, QQmlApplicationEngine, QString, QUrl};

const APP_ID: &str = "io.github.djshiye.SoundMix";

fn main() {
    cxx_qt::init_crate!(soundmix_mixer);
    cxx_qt::init_qml_module!("io.github.djshiye.soundmix");

    let mut app = QGuiApplication::new();
    if let Some(mut app) = app.as_mut() {
        // Used for the settings file and to match the window to its launcher.
        app.as_mut()
            .set_organization_name(&QString::from("SoundMix"));
        app.as_mut()
            .set_organization_domain(&QString::from("djshiye.github.io"));
        app.as_mut()
            .set_application_name(&QString::from("SoundMix"));
    }
    QGuiApplication::set_desktop_file_name(&QString::from(APP_ID));

    let mut qml = QQmlApplicationEngine::new();
    if let Some(qml) = qml.as_mut() {
        qml.load(&QUrl::from(
            "qrc:/qt/qml/io/github/djshiye/soundmix/qml/Main.qml",
        ));
    }

    if let Some(app) = app.as_mut() {
        app.exec();
    }
}
