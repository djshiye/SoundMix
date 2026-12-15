// SPDX-License-Identifier: Apache-2.0
// Small monochrome speaker glyphs, drawn as vectors so they stay sharp at any
// scale and take the theme's colour without needing an icon theme.
import QtQuick
import QtQuick.Shapes

Item {
    id: glyph

    property string name: "volume-high" // volume-high · volume-low · volume-muted · speakers
    property color color: "white"
    implicitWidth: 16
    implicitHeight: 16

    Shape {
        anchors.centerIn: parent
        width: 16
        height: 16
        scale: Math.min(glyph.width, glyph.height) / 16

        // Speaker body
        ShapePath {
            strokeWidth: 0
            strokeColor: "transparent"
            fillColor: glyph.color
            PathSvg { path: glyph.name === "speakers"
                ? "M4 1h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2zm4 6.2a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8zm0-4.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z"
                : "M1.5 5.5h2.4L7.4 2.3c.4-.3.9 0 .9.5v10.4c0 .5-.5.8-.9.5L3.9 10.5H1.5a.5.5 0 0 1-.5-.5V6c0-.3.2-.5.5-.5z" }
        }
        // Inner wave
        ShapePath {
            strokeWidth: 1.5
            strokeColor: glyph.name === "volume-high" || glyph.name === "volume-low" ? glyph.color : "transparent"
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            PathSvg { path: "M10.4 5.7a3.2 3.2 0 0 1 0 4.6" }
        }
        // Outer wave
        ShapePath {
            strokeWidth: 1.5
            strokeColor: glyph.name === "volume-high" ? glyph.color : "transparent"
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            PathSvg { path: "M12.4 3.6a6.2 6.2 0 0 1 0 8.8" }
        }
        // Muted cross
        ShapePath {
            strokeWidth: 1.5
            strokeColor: glyph.name === "volume-muted" ? glyph.color : "transparent"
            fillColor: "transparent"
            capStyle: ShapePath.RoundCap
            PathSvg { path: "M10.6 6l4 4M14.6 6l-4 4" }
        }
    }
}
