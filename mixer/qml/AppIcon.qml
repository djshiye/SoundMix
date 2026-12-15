// SPDX-License-Identifier: Apache-2.0
// An app's icon from the system icon theme, with a friendly coloured initial
// when the theme has nothing for it.
import QtQuick
import QtQuick.Controls.impl as Impl

Item {
    id: root

    property string iconName: ""
    property string appName: ""
    implicitWidth: 48
    implicitHeight: 48

    readonly property bool found: themed.status === Image.Ready && themed.implicitWidth > 0

    Impl.IconImage {
        id: themed
        anchors.fill: parent
        name: root.iconName
        sourceSize: Qt.size(root.width, root.height)
        visible: root.found
    }

    Rectangle {
        anchors.fill: parent
        visible: !root.found
        radius: width * 0.28
        // A stable, pleasant colour per app name.
        color: {
            let hash = 0;
            for (let i = 0; i < root.appName.length; i++)
                hash = (hash * 31 + root.appName.charCodeAt(i)) % 360;
            return Qt.hsla(hash / 360, 0.55, 0.52, 1);
        }

        Text {
            anchors.centerIn: parent
            text: root.appName.length > 0 ? root.appName.charAt(0).toUpperCase() : "♪"
            color: "white"
            font.pixelSize: parent.height * 0.5
            font.weight: Font.DemiBold
        }
    }
}
