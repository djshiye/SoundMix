#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: Apache-2.0
//
// A stand-in for the SoundMix engine, for working on the UIs without audio.
// It owns io.github.djshiye.SoundMix on the session bus, serves a few fake
// apps and animates their level meters. The real contract is data/dbus/io.github.djshiye.SoundMix.Mixer1.xml.
//
//   gjs -m tools/mock-engine.js            # API version 1
//   gjs -m tools/mock-engine.js --api=2    # pretend to be an incompatible engine
//   gjs -m tools/mock-engine.js --many     # a long list, to test scrolling
//   gjs -m tools/mock-engine.js --empty    # nothing is playing
//   gjs -m tools/mock-engine.js --churn    # an app comes and one goes while a
//                                          # client is still reading the snapshot
//   gjs -m tools/mock-engine.js --no-output # no output device yet, as right after login

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const IFACE = `
<node>
  <interface name="io.github.djshiye.SoundMix.Mixer1">
    <property name="ApiVersion" type="u" access="read"/>
    <property name="Backend" type="s" access="read"/>
    <property name="MeterStreams" type="au" access="read"/>
    <method name="GetStreams"><arg type="aa{sv}" direction="out"/></method>
    <method name="SetVolume"><arg type="u" direction="in"/><arg type="d" direction="in"/></method>
    <method name="SetMute"><arg type="u" direction="in"/><arg type="b" direction="in"/></method>
    <method name="SetAppVolume"><arg type="s" direction="in"/><arg type="d" direction="in"/></method>
    <method name="SetAppMute"><arg type="s" direction="in"/><arg type="b" direction="in"/></method>
    <method name="GetOutput"><arg type="a{sv}" direction="out"/></method>
    <method name="SetOutputVolume"><arg type="d" direction="in"/></method>
    <method name="SetOutputMute"><arg type="b" direction="in"/></method>
    <method name="WatchLevels"><arg type="b" direction="in"/></method>
    <signal name="StreamAdded"><arg type="a{sv}"/></signal>
    <signal name="StreamChanged"><arg type="a{sv}"/></signal>
    <signal name="StreamRemoved"><arg type="u"/></signal>
    <signal name="OutputChanged"><arg type="a{sv}"/></signal>
    <signal name="OutputsChanged"/>
    <signal name="Levels"><arg type="a(ud)"/></signal>
  </interface>
</node>`;

// Only the mock has this. The tests ask it how many clients watch levels, tell
// it which recording streams to list as its meters (the real engine lists the
// ones it opened itself), end a stream, and plug the output in and out.
const CONTROL_IFACE = `
<node>
  <interface name="io.github.djshiye.SoundMix.MockControl">
    <method name="Watchers"><arg type="u" direction="out"/></method>
    <method name="SetMeterStreams"><arg type="au" direction="in"/></method>
    <method name="EndStream"><arg type="u" direction="in"/></method>
    <method name="PlugOutput"><arg type="b" direction="in"/></method>
  </interface>
</node>`;

const apiVersion = Number(ARGV.find(a => a.startsWith('--api='))?.slice(6) ?? 1);

const streams = [
    {id: 41, app_key: 'org.gnome.Epiphany', app_name: 'Web', icon_name: 'org.gnome.Epiphany', title: 'Lo-fi beats to relax to — YouTube', volume: 0.72, muted: false, active: true},
    {id: 45, app_key: 'org.gnome.Epiphany', app_name: 'Web', icon_name: 'org.gnome.Epiphany', title: 'GNOME 51 release video — YouTube', volume: 0.72, muted: false, active: true},
    {id: 42, app_key: 'rhythmbox', app_name: 'Rhythmbox', icon_name: 'rhythmbox', title: 'Daft Punk — Giorgio by Moroder', volume: 0.9, muted: false, active: true},
    {id: 43, app_key: 'org.gnome.Calls', app_name: 'Calls', icon_name: 'org.gnome.Calls', title: 'Team stand-up', volume: 1.0, muted: true, active: true},
    {id: 44, app_key: 'io.github.celluloid_player.Celluloid', app_name: 'Celluloid', icon_name: 'io.github.celluloid_player.Celluloid', title: 'Big Buck Bunny.mkv', volume: 0.46, muted: false, active: false},
];
if (ARGV.includes('--many')) {
    // Two of them have long names, to show how those are laid out.
    const names = ['Spotify', 'Firefox', 'Steam', 'Discord', 'VLC', 'Zoom', 'Visual Studio Code', 'Telegram Desktop'];
    names.forEach((name, i) => {
        const key = name.toLowerCase().replaceAll(' ', '-');
        streams.push({
            id: 100 + i, app_key: key, app_name: name, icon_name: key,
            title: '', volume: 0.3 + 0.08 * i, muted: false, active: i % 3 !== 2,
        });
    });
}
if (ARGV.includes('--empty'))
    streams.length = 0;
const output = {name: 'mock', description: 'Headphones', icon_name: 'audio-headphones', volume: 0.8, muted: false};

const TYPES = {id: 'u', volume: 'd', muted: 'b', active: 'b'};
const pack = record => Object.fromEntries(Object.entries(record)
    .map(([key, value]) => [key, new GLib.Variant(TYPES[key] ?? 's', value)]));

let outputPlugged = !ARGV.includes('--no-output');
const churn = ARGV.includes('--churn');
let churned = false;

const badVolume = v => !Number.isFinite(v) || v < 0 || v > 1.5;
let watchers = 0;
let meterStreams = [];

class MockEngine {
    get ApiVersion() {
        return apiVersion;
    }

    get Backend() {
        return 'mock';
    }

    get MeterStreams() {
        return meterStreams;
    }

    GetStreams() {
        return streams.map(pack);
    }

    GetOutputAsync(_parameters, invocation) {
        // --churn: a stream starts and another one ends after GetStreams was
        // answered but before GetOutput is. A client that only starts to
        // listen once it has both answers misses both changes.
        if (churn && !churned) {
            churned = true;
            const gone = streams.findIndex(s => s.id === 44);
            if (gone >= 0) {
                streams.splice(gone, 1);
                this.dbus.emit_signal('StreamRemoved', new GLib.Variant('(u)', [44]));
            }
            const added = {id: 46, app_key: 'org.gnome.Lollypop', app_name: 'Lollypop', icon_name: 'org.gnome.Lollypop', title: 'Radio', volume: 0.6, muted: false, active: true};
            streams.push(added);
            this.dbus.emit_signal('StreamAdded', new GLib.Variant('(a{sv})', [pack(added)]));
        }
        if (!outputPlugged) {
            invocation.return_dbus_error('io.github.djshiye.SoundMix.Error.NotFound',
                'there is no default output');
            return;
        }
        invocation.return_value(new GLib.Variant('(a{sv})', [pack(output)]));
    }

    WatchLevels(enable) {
        watchers = Math.max(0, watchers + (enable ? 1 : -1));
    }

    SetVolumeAsync([id, volume], invocation) {
        const stream = streams.find(s => s.id === id);
        if (!stream || badVolume(volume)) {
            invocation.return_dbus_error('org.freedesktop.DBus.Error.InvalidArgs', 'bad id or volume');
            return;
        }
        stream.volume = volume;
        invocation.return_value(null);
        this._changed(stream);
    }

    SetMute(id, muted) {
        const stream = streams.find(s => s.id === id);
        if (stream) {
            stream.muted = muted;
            this._changed(stream);
        }
    }

    SetAppVolume(key, volume) {
        if (!badVolume(volume)) {
            streams.filter(s => s.app_key === key).forEach(s => {
                s.volume = volume;
                this._changed(s);
            });
        }
    }

    SetAppMute(key, muted) {
        streams.filter(s => s.app_key === key).forEach(s => {
            s.muted = muted;
            this._changed(s);
        });
    }

    SetOutputVolume(volume) {
        if (!badVolume(volume)) {
            output.volume = volume;
            this._outputChanged();
        }
    }

    SetOutputMute(muted) {
        output.muted = muted;
        this._outputChanged();
    }

    _changed(stream) {
        this.dbus.emit_signal('StreamChanged', new GLib.Variant('(a{sv})', [pack(stream)]));
    }

    _outputChanged() {
        this.dbus.emit_signal('OutputChanged', new GLib.Variant('(a{sv})', [pack(output)]));
    }
}

const engine = new MockEngine();
engine.dbus = Gio.DBusExportedObject.wrapJSObject(IFACE, engine);
const control = Gio.DBusExportedObject.wrapJSObject(CONTROL_IFACE, {
    Watchers: () => watchers,
    SetMeterStreams(indexes) {
        meterStreams = indexes;
        engine.dbus.emit_property_changed('MeterStreams', new GLib.Variant('au', indexes));
    },
    EndStream(id) {
        const index = streams.findIndex(s => s.id === id);
        if (index >= 0) {
            streams.splice(index, 1);
            engine.dbus.emit_signal('StreamRemoved', new GLib.Variant('(u)', [id]));
        }
    },
    // Like the real engine: the list of outputs changes either way, but only
    // an output that is there has a record to send.
    PlugOutput(plugged) {
        outputPlugged = plugged;
        if (plugged)
            engine._outputChanged();
        engine.dbus.emit_signal('OutputsChanged', null);
    },
});

const loop = new GLib.MainLoop(null, false);
Gio.bus_own_name(Gio.BusType.SESSION, 'io.github.djshiye.SoundMix', Gio.BusNameOwnerFlags.NONE,
    connection => {
        engine.dbus.export(connection, '/io/github/djshiye/SoundMix');
        control.export(connection, '/io/github/djshiye/SoundMix');
    },
    () => print(`mock engine on the bus (ApiVersion ${apiVersion})`),
    () => {
        printerr('could not own the bus name');
        loop.quit();
    });

// Fake, music-like peaks at 30 Hz while somebody is watching.
let tick = 0;
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
    tick++;
    if (watchers === 0)
        return GLib.SOURCE_CONTINUE;
    const peaks = streams.filter(s => s.active).map((s, i) => {
        const beat = Math.abs(Math.sin(tick / (5 + i * 2))) ** 3;
        const raw = 0.25 + 0.6 * beat + 0.15 * Math.random();
        return [s.id, s.muted ? 0 : Math.min(1, raw * s.volume)];
    });
    const loudest = Math.max(0, ...peaks.map(([, p]) => p));
    peaks.push([0, output.muted ? 0 : loudest * output.volume]);
    engine.dbus.emit_signal('Levels', new GLib.Variant('(a(ud))', [peaks]));
    return GLib.SOURCE_CONTINUE;
});

loop.run();
