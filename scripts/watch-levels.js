#!/usr/bin/env -S gjs -m
// Test helper: watches SoundMix level meters for a few seconds and prints
// what arrives. Usage: gjs -m scripts/watch-levels.js [seconds]
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const seconds = Number(ARGV[0] ?? 2);
const bus = Gio.DBus.session;
const NAME = 'io.github.djshiye.SoundMix';
const PATH = '/io/github/djshiye/SoundMix';
const IFACE = 'io.github.djshiye.SoundMix.Mixer1';
const loop = new GLib.MainLoop(null, false);

let frames = 0;
const peaks = new Map();
const firstSeen = new Map();
const started = GLib.get_monotonic_time();
bus.signal_subscribe(NAME, IFACE, 'Levels', PATH, null, Gio.DBusSignalFlags.NONE,
    (_c, _s, _p, _i, _n, params) => {
        frames++;
        for (const [id, peak] of params.deepUnpack()[0]) {
            if (!firstSeen.has(id))
                firstSeen.set(id, Math.round((GLib.get_monotonic_time() - started) / 1000));
            peaks.set(id, Math.max(peaks.get(id) ?? 0, peak));
        }
    });

const call = (method, args) => bus.call_sync(NAME, PATH, IFACE, method, args, null,
    Gio.DBusCallFlags.NONE, 2000, null);

call('WatchLevels', new GLib.Variant('(b)', [true]));
GLib.timeout_add(GLib.PRIORITY_DEFAULT, seconds * 1000, () => {
    if (ARGV[1] !== 'leave-rudely')
        call('WatchLevels', new GLib.Variant('(b)', [false]));
    loop.quit();
    return GLib.SOURCE_REMOVE;
});
loop.run();

print(`frames=${frames} rate=${(frames / seconds).toFixed(1)}/s`);
for (const [id, peak] of [...peaks].sort((a, b) => a[0] - b[0]))
    print(`id=${id} peak=${peak.toFixed(3)} first_after=${firstSeen.get(id)}ms`);
