// SPDX-License-Identifier: Apache-2.0
// A pretend engine with the same surface as the real one, so the window can be
// designed, demoed and screenshotted without any audio. Used by preview.qml.
import QtQuick

QtObject {
    id: mock

    property string state: "connected"
    property bool animate: true
    property var streams: [
        {id: 41, app_key: "org.gnome.Epiphany", app_name: "Web", icon_name: "org.gnome.Epiphany", title: "Lo-fi beats — YouTube", volume: 0.72, muted: false, active: true},
        {id: 42, app_key: "rhythmbox", app_name: "Rhythmbox", icon_name: "rhythmbox", title: "Giorgio by Moroder", volume: 0.9, muted: false, active: true},
        {id: 43, app_key: "org.gnome.Calls", app_name: "Calls", icon_name: "org.gnome.Calls", title: "Team stand-up", volume: 1.0, muted: true, active: true},
        {id: 44, app_key: "celluloid", app_name: "Celluloid", icon_name: "io.github.celluloid_player.Celluloid", title: "Big Buck Bunny.mkv", volume: 0.46, muted: false, active: false},
        {id: 45, app_key: "spotify", app_name: "Spotify", icon_name: "spotify-client", title: "Daily Mix 2", volume: 0.58, muted: false, active: true},
    ]
    property var output: ({name: "mock", description: "Headphones", volume: 0.8, muted: false})

    readonly property string streamsJson: JSON.stringify(streams)
    readonly property string outputJson: output ? JSON.stringify(output) : ""
    signal levels(string json)

    function _update(id, change) {
        streams = streams.map(s => s.id === id ? Object.assign({}, s, change) : s);
    }
    function setVolume(id, volume) { _update(id, {volume: volume}); }
    function setMute(id, muted) { _update(id, {muted: muted}); }
    function setOutputVolume(volume) { output = Object.assign({}, output, {volume: volume}); }
    function setOutputMute(muted) { output = Object.assign({}, output, {muted: muted}); }
    function watchLevels(enable) { ticker.running = enable && animate; }
    function retry() { state = "connected"; }

    /** One frame of fake levels; `phase` makes it repeatable for screenshots. */
    function emitLevels(phase) {
        const peaks = streams.filter(s => s.active).map((s, i) => {
            const beat = Math.pow(Math.abs(Math.sin(phase / (5 + i * 2) + i)), 2);
            return [s.id, s.muted ? 0 : Math.min(1, (0.3 + 0.7 * beat) * s.volume)];
        });
        const loudest = peaks.reduce((max, p) => Math.max(max, p[1]), 0);
        peaks.push([0, output && !output.muted ? loudest * output.volume : 0]);
        levels(JSON.stringify(peaks));
    }

    property int _tick: 0
    property Timer _ticker: Timer {
        id: ticker
        interval: 33
        repeat: true
        onTriggered: mock.emitLevels(++mock._tick)
    }
}
