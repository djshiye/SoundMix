#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: Apache-2.0
//
// A stand-in for Audius and a Babyface, for working on the popup without
// either. It serves io.github.djshiye.Audius.Listen1 on the session bus (the
// contract is docs/LISTEN1.md in https://github.com/djshiye/audius) and keeps
// to its rules, but for the fades and the time limits.
//
//   gjs -m tools/mock-audius.js                 # everything as usual
//   gjs -m tools/mock-audius.js --disconnected  # no Babyface
//   gjs -m tools/mock-audius.js --api=2         # another version of the contract

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const NAME = 'io.github.djshiye.Audius';
const PATH = '/io/github/djshiye/Audius';
const IFACE = `
<node>
  <interface name="io.github.djshiye.Audius.Listen1">
    <property name="ApiVersion" type="u" access="read"/>
    <property name="Connected" type="b" access="read"/>
    <property name="Preset" type="s" access="read"/>
    <property name="Outputs" type="a{sa{sv}}" access="read"/>
    <method name="SetPreset"><arg type="s" direction="in"/></method>
    <method name="SetVolume">
      <arg type="s" direction="in"/><arg type="d" direction="in"/><arg type="b" direction="in"/>
    </method>
  </interface>
</node>`;

// Only the mock has this, for the tests: what was asked of it, turning the
// knob, and leaving the way an idle Audius does.
const CONTROL_IFACE = `
<node>
  <interface name="io.github.djshiye.Audius.MockControl">
    <method name="Calls"><arg type="as" direction="out"/></method>
    <method name="TurnKnob"><arg type="s" direction="in"/></method>
    <method name="Leave"/>
  </interface>
</node>`;

const apiVersion = Number(ARGV.find(a => a.startsWith('--api='))?.slice(6) ?? 1);
const connected = !ARGV.includes('--disconnected');
const PRESETS = {
    phones_mic: ['phones'],
    speakers_mic: ['speakers'],
    speakers: ['speakers'],
    both: ['phones', 'speakers'],
};
const START_DB = -40;

let preset = 'phones_mic';
const outputs = {
    phones: {on: true, certain: true, limit: 0, dimmed: false, volume: -20, last: -20},
    speakers: {on: false, certain: false, limit: -10, dimmed: false},
};
const calls = [];

const pack = record => Object.fromEntries(Object.entries(record)
    .filter(([key]) => key !== 'volume' || record.certain)
    .map(([key, value]) => [key, new GLib.Variant(typeof value === 'boolean' ? 'b' : 'd', value)]));
const packOutputs = () => connected
    ? Object.fromEntries(Object.entries(outputs).map(([name, o]) => [name, pack(o)])) : {};

const service = {
    get ApiVersion() {
        return apiVersion;
    },

    get Connected() {
        return connected;
    },

    get Preset() {
        return connected ? preset : '';
    },

    get Outputs() {
        return packOutputs();
    },

    SetPresetAsync([name], invocation) {
        calls.push(`SetPreset ${name}`);
        if (!connected || !PRESETS[name]) {
            refuse(invocation, connected ? 'UnknownName' : 'NotConnected');
            return;
        }
        preset = name;
        for (const [output, record] of Object.entries(outputs))
            record.on = PRESETS[name].includes(output);
        if (outputs.speakers.on && !outputs.speakers.certain)
            set(outputs.speakers, START_DB);
        invocation.return_value(null);
        changed();
    },

    SetVolumeAsync([name, db, fadeFromQuiet], invocation) {
        calls.push(`SetVolume ${name} ${db} ${fadeFromQuiet}`);
        const error = whyNot(name, db, fadeFromQuiet);
        if (error) {
            refuse(invocation, error);
            return;
        }
        set(outputs[name], Math.min(db, outputs[name].limit));
        invocation.return_value(null);
        changed();
    },
};

function whyNot(name, db, fadeFromQuiet) {
    if (!connected)
        return 'NotConnected';
    if (!outputs[name])
        return 'UnknownName';
    if (!Number.isFinite(db))
        return 'BadValue';
    if (!outputs[name].on)
        return 'OutputOff';
    return outputs[name].certain || fadeFromQuiet ? null : 'VolumeUncertain';
}

function refuse(invocation, error) {
    invocation.return_dbus_error(`${NAME}.Error.${error}`, `refused: ${error}`);
}

function set(output, db) {
    // The card has steps of its own, so -40 can come back as -39.99.
    Object.assign(output, {certain: true, volume: db + 0.01, last: db + 0.01});
}

function changed() {
    exported.emit_property_changed('Preset', new GLib.Variant('s', preset));
    exported.emit_property_changed('Outputs', new GLib.Variant('a{sa{sv}}', packOutputs()));
    exported.flush();
}

const loop = new GLib.MainLoop(null, false);
const exported = Gio.DBusExportedObject.wrapJSObject(IFACE, service);
const control = Gio.DBusExportedObject.wrapJSObject(CONTROL_IFACE, {
    Calls: () => calls.splice(0),
    TurnKnob(name) {
        outputs[name].certain = false;
        changed();
    },
    Leave() {
        GLib.idle_add(GLib.PRIORITY_LOW, () => loop.quit());
    },
});

Gio.bus_own_name(Gio.BusType.SESSION, NAME, Gio.BusNameOwnerFlags.NONE,
    connection => {
        exported.export(connection, PATH);
        control.export(connection, PATH);
    },
    () => print(`mock Audius on the bus (ApiVersion ${apiVersion})`),
    () => {
        printerr('could not own the bus name');
        loop.quit();
    });
loop.run();
