// SPDX-License-Identifier: Apache-2.0
// A pretend engine with the same surface as the real one (src/engine.rs), so
// the window can be designed, demoed and screenshotted without any audio.
// Used by preview.qml.
import QtQuick

QtObject {
    id: mock

    property string state: "connected"
    property bool animate: true
    property var apps: [
        {key: "org.gnome.Calls", name: "Calls", icon: "", titles: ["Team stand-up"], volume: 1.0, muted: true, active: true, streams: 1},
        {key: "celluloid", name: "Celluloid", icon: "", titles: ["Big Buck Bunny.mkv"], volume: 0.46, muted: false, active: false, streams: 1},
        {key: "rhythmbox", name: "Rhythmbox", icon: "", titles: ["Giorgio by Moroder"], volume: 0.9, muted: false, active: true, streams: 1},
        {key: "spotify", name: "Spotify", icon: "", titles: ["Daily Mix 2"], volume: 0.58, muted: false, active: true, streams: 1},
        {key: "org.gnome.Epiphany", name: "Web", icon: "", titles: ["Lo-fi beats — YouTube", "GNOME 51 release video"], volume: 0.72, muted: false, active: true, streams: 2},
    ]
    property var output: ({description: "Headphones", volume: 0.8, muted: false})

    readonly property string appsJson: JSON.stringify(apps)
    readonly property string outputJson: output ? JSON.stringify(output) : ""
    signal levels(string json)

    function _update(key, change) {
        apps = apps.map(app => app.key === key ? Object.assign({}, app, change) : app);
    }
    function setAppVolume(key, volume) { _update(key, {volume: volume}); }
    function setAppMute(key, muted) { _update(key, {muted: muted}); }
    function setOutputVolume(volume) { output = Object.assign({}, output, {volume: volume}); }
    function setOutputMute(muted) { output = Object.assign({}, output, {muted: muted}); }
    function watchLevels(enable) { ticker.running = enable && animate; }
    function retry() { state = "connected"; }

    /** One frame of fake levels; `phase` makes it repeatable for screenshots. */
    function emitLevels(phase) {
        const peaks = {};
        let loudest = 0;
        apps.filter(app => app.active).forEach((app, i) => {
            const beat = Math.pow(Math.abs(Math.sin(phase / (5 + i * 2) + i)), 2);
            peaks[app.key] = app.muted ? 0 : Math.min(1, (0.3 + 0.7 * beat) * app.volume);
            loudest = Math.max(loudest, peaks[app.key]);
        });
        levels(JSON.stringify({
            output: output && !output.muted ? loudest * output.volume : 0,
            apps: peaks,
        }));
    }

    property int _tick: 0
    property Timer _ticker: Timer {
        id: ticker
        interval: 33
        repeat: true
        onTriggered: mock.emitLevels(++mock._tick)
    }
}
