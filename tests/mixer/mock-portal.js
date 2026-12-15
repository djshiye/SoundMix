#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: Apache-2.0
//
// A stand-in for the desktop's settings portal, for tests in sessions that
// have none. It answers what the mixer window and Qt ask a desktop: which
// icon theme the user has chosen, and whether they want a dark style or high
// contrast.
//
//   gjs -m tests/mixer/mock-portal.js Yaru [--dark] [--high-contrast]

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const IFACE = `
<node>
  <interface name="org.freedesktop.portal.Settings">
    <method name="ReadAll">
      <arg type="as" direction="in"/>
      <arg type="a{sa{sv}}" direction="out"/>
    </method>
    <method name="ReadOne">
      <arg type="s" direction="in"/>
      <arg type="s" direction="in"/>
      <arg type="v" direction="out"/>
    </method>
  </interface>
</node>`;

const iconTheme = ARGV.find(arg => !arg.startsWith('--')) ?? 'Adwaita';
// The portal's own numbers: colour scheme 1 is dark, 2 is light; contrast 1 is high.
const settings = {
    'org.gnome.desktop.interface': {
        'icon-theme': new GLib.Variant('s', iconTheme),
    },
    'org.freedesktop.appearance': {
        'color-scheme': new GLib.Variant('u', ARGV.includes('--dark') ? 1 : 2),
        'contrast': new GLib.Variant('u', ARGV.includes('--high-contrast') ? 1 : 0),
    },
};

const portal = Gio.DBusExportedObject.wrapJSObject(IFACE, {
    // Qt's own desktop integration asks for everything at start-up.
    ReadAllAsync([namespaces], invocation) {
        const wanted = Object.entries(settings).filter(([namespace]) =>
            namespaces.length === 0 || namespaces.includes(namespace));
        invocation.return_value(
            new GLib.Variant('(a{sa{sv}})', [Object.fromEntries(wanted)]));
    },

    ReadOneAsync([namespace, key], invocation) {
        const value = settings[namespace]?.[key];
        if (value) {
            invocation.return_value(new GLib.Variant('(v)', [value]));
        } else {
            invocation.return_dbus_error('org.freedesktop.portal.Error.NotFound',
                'Requested setting not found');
        }
    },
});

const loop = new GLib.MainLoop(null, false);
Gio.bus_own_name(Gio.BusType.SESSION, 'org.freedesktop.portal.Desktop',
    Gio.BusNameOwnerFlags.NONE,
    connection => portal.export(connection, '/org/freedesktop/portal/desktop'),
    () => print(`mock settings portal on the bus (icon theme ${iconTheme})`),
    () => {
        printerr('could not own the portal name');
        loop.quit();
    });
loop.run();
