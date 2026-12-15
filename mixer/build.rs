// SPDX-License-Identifier: Apache-2.0
use cxx_qt_build::{CxxQtBuilder, QmlModule};

fn main() {
    CxxQtBuilder::new_qml_module(QmlModule::new("io.github.djshiye.soundmix").qml_files([
        "qml/Main.qml",
        "qml/MixerWindow.qml",
        "qml/ChannelStrip.qml",
        "qml/Fader.qml",
        "qml/AppIcon.qml",
        "qml/Glyph.qml",
        "qml/Toggle.qml",
        "qml/Theme.qml",
    ]))
    .qt_module("Quick")
    .files(["src/engine.rs"])
    .build();
}
