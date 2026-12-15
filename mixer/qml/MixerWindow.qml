// SPDX-License-Identifier: Apache-2.0
// The SoundMix mixer window: a small mixing desk with one fader per app.
//
// `engine` is the only thing this window talks to. It mirrors the engine's
// D-Bus contract (docs/dbus-api.md):
//
//   state        "connecting" · "connected" · "missing" · "outdated"
//   streamsJson  JSON array of stream records
//   outputJson   JSON object for the output device, or "" if not offered
//   levels(json) signal, JSON array of [id, peak]; id 0 is the output
//   setVolume(id, volume) · setMute(id, muted)
//   setOutputVolume(volume) · setOutputMute(muted)
//   watchLevels(enable) · retry()
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import Qt.labs.settings

ApplicationWindow {
    id: window

    required property QtObject engine
    property alias theme: theme

    width: 860
    height: 560
    minimumWidth: 420
    minimumHeight: 460
    visible: true
    title: qsTr("SoundMix")
    color: theme.window

    LayoutMirroring.enabled: Qt.application.layoutDirection === Qt.RightToLeft
    LayoutMirroring.childrenInherit: true

    Theme { id: theme }

    Settings {
        id: settings
        category: "mixer"
        property bool boost: false
        property alias width: window.width
        property alias height: window.height
    }

    readonly property real maximum: settings.boost ? 1.5 : 1
    readonly property var output: engine.outputJson !== "" ? JSON.parse(engine.outputJson) : null
    readonly property bool connected: engine.state === "connected"
    property real outputPeak: 0
    property bool metersSeen: false

    ListModel { id: streams }

    // Keep the list in step with the engine without rebuilding it, so faders
    // never jump and strips animate in and out.
    function syncStreams() {
        let records = [];
        try {
            records = JSON.parse(engine.streamsJson || "[]");
        } catch (error) {
            console.warn("SoundMix: bad stream list from the engine:", error);
        }
        const wanted = new Set(records.map(r => r.id));
        for (let i = streams.count - 1; i >= 0; i--) {
            if (!wanted.has(streams.get(i).streamId))
                streams.remove(i);
        }
        for (const r of records) {
            const row = {
                streamId: r.id,
                appName: r.app_name || qsTr("Unknown app"),
                iconName: r.icon_name || "",
                title: r.title || "",
                volume: Number(r.volume) || 0,
                muted: r.muted === true,
                active: r.active !== false,
            };
            let index = -1;
            for (let i = 0; i < streams.count; i++) {
                if (streams.get(i).streamId === r.id) {
                    index = i;
                    break;
                }
            }
            if (index >= 0)
                streams.set(index, row);
            else
                streams.append(Object.assign({peak: 0}, row));
        }
    }

    function applyLevels(json) {
        let peaks;
        try {
            peaks = JSON.parse(json);
        } catch (error) {
            return;
        }
        metersSeen = true;
        // The engine reports a stream going silent once (a single 0) and then
        // leaves it out, so only touch the ids that are in this message.
        const byId = new Map(peaks);
        if (byId.has(0))
            outputPeak = byId.get(0);
        for (let i = 0; i < streams.count; i++) {
            const id = streams.get(i).streamId;
            if (byId.has(id))
                streams.setProperty(i, "peak", byId.get(id));
        }
    }

    Connections {
        target: window.engine
        function onStreamsJsonChanged() { window.syncStreams(); }
        function onLevels(json) { window.applyLevels(json); }
        function onStateChanged() {
            if (!window.connected)
                window.metersSeen = false;
            window.syncStreams();
        }
    }

    // Meters only cost anything while the window is actually on screen.
    readonly property bool wantLevels: connected && visible && visibility !== Window.Minimized
    onWantLevelsChanged: engine.watchLevels(wantLevels)
    Component.onCompleted: {
        syncStreams();
        engine.watchLevels(wantLevels);
    }
    onClosing: engine.watchLevels(false)

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 20
        spacing: 16

        // ---- Header ------------------------------------------------------
        RowLayout {
            Layout.fillWidth: true
            spacing: 12

            ColumnLayout {
                spacing: 0
                Text {
                    text: qsTr("SoundMix")
                    color: theme.text
                    font.pixelSize: 22
                    font.weight: Font.Bold
                }
                Text {
                    color: theme.dim
                    font.pixelSize: 13
                    text: {
                        if (!window.connected)
                            return qsTr("Not connected");
                        let playing = 0;
                        for (let i = 0; i < streams.count; i++)
                            playing += streams.get(i).active ? 1 : 0;
                        return playing === 0 ? qsTr("Nothing is playing")
                             : playing === 1 ? qsTr("1 app is playing")
                             : qsTr("%1 apps are playing").arg(playing);
                    }
                }
            }

            Item { Layout.fillWidth: true }

            Toggle {
                theme: theme
                visible: window.connected
                text: qsTr("Allow up to 150%")
                checked: settings.boost
                onToggled: checked => settings.boost = checked
                Accessible.description: qsTr("Lets faders go above 100%. May distort the sound.")
            }
        }

        // ---- The desk ----------------------------------------------------
        RowLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            spacing: 12
            visible: window.connected

            ChannelStrip {
                id: outputStrip
                visible: window.output !== null
                Layout.fillHeight: true
                theme: theme
                isOutput: true
                name: qsTr("Output")
                subtitle: window.output ? (window.output.description || "") : ""
                volume: window.output ? Number(window.output.volume) || 0 : 0
                muted: window.output ? window.output.muted === true : false
                maximum: window.maximum
                peak: window.outputPeak
                meterVisible: window.metersSeen
                onVolumeRequested: volume => window.engine.setOutputVolume(volume)
                onMuteRequested: muted => window.engine.setOutputMute(muted)
                KeyNavigation.right: list
            }

            Rectangle {
                visible: outputStrip.visible
                Layout.fillHeight: true
                Layout.topMargin: 24
                Layout.bottomMargin: 24
                Layout.preferredWidth: 1
                color: theme.track
            }

            ListView {
                id: list
                Layout.fillWidth: true
                Layout.fillHeight: true
                orientation: ListView.Horizontal
                spacing: 12
                clip: true
                model: streams
                boundsBehavior: Flickable.StopAtBounds
                keyNavigationEnabled: true
                activeFocusOnTab: true
                highlightFollowsCurrentItem: true
                ScrollBar.horizontal: ScrollBar { policy: ScrollBar.AsNeeded }

                delegate: ChannelStrip {
                    required property int index
                    required property int streamId
                    required property string appName
                    required property string title
                    required property var model

                    height: ListView.view.height - (ListView.view.contentWidth > ListView.view.width ? 14 : 0)
                    theme: window.theme
                    name: appName
                    subtitle: title
                    iconName: model.iconName
                    volume: model.volume
                    muted: model.muted
                    active: model.active
                    peak: model.peak
                    maximum: Math.max(window.maximum, model.volume > 1.001 ? 1.5 : 1)
                    meterVisible: window.metersSeen && model.active
                    focus: ListView.isCurrentItem
                    onActiveFocusChanged: if (activeFocus) ListView.view.currentIndex = index
                    onVolumeRequested: volume => window.engine.setVolume(streamId, volume)
                    onMuteRequested: muted => window.engine.setMute(streamId, muted)
                }

                add: Transition {
                    ParallelAnimation {
                        NumberAnimation { property: "opacity"; from: 0; to: 1; duration: theme.smooth }
                        NumberAnimation { property: "scale"; from: 0.92; to: 1; duration: theme.smooth; easing.type: Easing.OutCubic }
                    }
                }
                remove: Transition {
                    ParallelAnimation {
                        NumberAnimation { property: "opacity"; to: 0; duration: theme.smooth }
                        NumberAnimation { property: "scale"; to: 0.92; duration: theme.smooth }
                    }
                }
                displaced: Transition {
                    NumberAnimation { properties: "x"; duration: theme.smooth; easing.type: Easing.OutCubic }
                }

                // Nothing playing
                ColumnLayout {
                    anchors.centerIn: parent
                    width: Math.min(parent.width - 32, 340)
                    spacing: 6
                    visible: streams.count === 0
                    Glyph {
                        Layout.alignment: Qt.AlignHCenter
                        Layout.preferredWidth: 56
                        Layout.preferredHeight: 56
                        Layout.bottomMargin: 8
                        name: "volume-low"
                        color: theme.track
                    }
                    Text {
                        Layout.fillWidth: true
                        text: qsTr("Nothing is playing")
                        color: theme.text
                        font.pixelSize: 18
                        font.weight: Font.DemiBold
                        horizontalAlignment: Text.AlignHCenter
                    }
                    Text {
                        Layout.fillWidth: true
                        text: qsTr("Apps show up here as soon as they make sound.")
                        color: theme.dim
                        font.pixelSize: 13
                        wrapMode: Text.WordWrap
                        horizontalAlignment: Text.AlignHCenter
                    }
                }
            }
        }

        // ---- Not connected -----------------------------------------------
        Item {
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: !window.connected

            ColumnLayout {
                anchors.centerIn: parent
                width: Math.min(parent.width - 32, 420)
                spacing: 8

                BusyIndicator {
                    Layout.alignment: Qt.AlignHCenter
                    running: window.engine.state === "connecting"
                    visible: running
                    palette.dark: theme.accent
                }
                Glyph {
                    Layout.alignment: Qt.AlignHCenter
                    Layout.preferredWidth: 56
                    Layout.preferredHeight: 56
                    Layout.bottomMargin: 8
                    visible: window.engine.state !== "connecting"
                    name: "volume-muted"
                    color: theme.track
                }
                Text {
                    Layout.fillWidth: true
                    color: theme.text
                    font.pixelSize: 18
                    font.weight: Font.DemiBold
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.WordWrap
                    text: window.engine.state === "connecting" ? qsTr("Connecting to the SoundMix engine…")
                        : window.engine.state === "outdated" ? qsTr("SoundMix needs an update")
                        : qsTr("The SoundMix engine is not running")
                }
                Text {
                    Layout.fillWidth: true
                    color: theme.dim
                    font.pixelSize: 13
                    horizontalAlignment: Text.AlignHCenter
                    wrapMode: Text.WordWrap
                    visible: window.engine.state !== "connecting"
                    text: window.engine.state === "outdated"
                        ? qsTr("This window and the engine are different versions. Update SoundMix with your package manager, then try again.")
                        : qsTr("The engine is the small background service that talks to your sound system. It may have stopped, or it may not be installed.")
                }
                Rectangle {
                    id: retryButton
                    Layout.alignment: Qt.AlignHCenter
                    Layout.topMargin: 14
                    Layout.preferredWidth: retryLabel.implicitWidth + 44
                    Layout.preferredHeight: 40
                    visible: window.engine.state !== "connecting"
                    radius: 20
                    color: retryHover.hovered ? Qt.lighter(theme.accent, 1.12) : theme.accent
                    border.width: activeFocus ? 2 : 0
                    border.color: theme.text
                    scale: retryTap.pressed ? 0.96 : 1
                    activeFocusOnTab: true
                    Behavior on color { ColorAnimation { duration: theme.quick } }
                    Behavior on scale { NumberAnimation { duration: theme.quick } }

                    Accessible.role: Accessible.Button
                    Accessible.name: retryLabel.text
                    Accessible.onPressAction: window.engine.retry()
                    Keys.onReturnPressed: window.engine.retry()
                    Keys.onSpacePressed: window.engine.retry()

                    Text {
                        id: retryLabel
                        anchors.centerIn: parent
                        text: qsTr("Try Again")
                        color: "white"
                        font.pixelSize: 14
                        font.weight: Font.DemiBold
                    }
                    HoverHandler { id: retryHover; cursorShape: Qt.PointingHandCursor }
                    TapHandler { id: retryTap; onTapped: window.engine.retry() }
                }
            }
        }

        // ---- Hint --------------------------------------------------------
        Text {
            Layout.fillWidth: true
            visible: window.connected && streams.count > 0
            text: qsTr("Scroll or drag a fader · double-click for 100% · ↑ ↓ adjust · M mutes")
            color: theme.dim
            font.pixelSize: 12
            horizontalAlignment: Text.AlignHCenter
            elide: Text.ElideRight
        }
    }
}
