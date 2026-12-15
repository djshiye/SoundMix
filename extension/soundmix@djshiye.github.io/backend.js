// SPDX-License-Identifier: Apache-2.0
//
// Where the popup gets its data.
//
//   EngineSource — the SoundMix Rust engine over D-Bus (preferred; adds meters)
//   GvcSource    — GNOME Shell's own mixer control (always there; no meters)
//
// `Mixer` picks the engine whenever it is on the bus with a compatible API and
// silently falls back to GvcSource otherwise, so the popup always works.
// Every D-Bus call here is asynchronous: nothing may block the shell.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gvc from 'gi://Gvc';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

export const BUS_NAME = 'io.github.djshiye.SoundMix';
export const OBJECT_PATH = '/io/github/djshiye/SoundMix';
export const INTERFACE = 'io.github.djshiye.SoundMix.Mixer1';
export const API_VERSION = 1;
export const MAX_VOLUME = 1.5;

/** Why the engine is, or is not, in use. */
export const EngineState = Object.freeze({
    CONNECTED: 'connected',
    MISSING: 'missing',     // never seen on the bus
    OUTDATED: 'outdated',   // on the bus, but speaks another API version
    CRASHED: 'crashed',     // was connected, then left the bus
});

const SET_VOLUME_INTERVAL_MS = 30;

function clampVolume(v) {
    return Number.isFinite(v) ? Math.min(Math.max(v, 0), MAX_VOLUME) : 0;
}

/**
 * @typedef {object} StreamInfo
 * @property {number} id
 * @property {string} appKey
 * @property {string} appId   desktop-file id without ".desktop"; may be empty
 * @property {string} appName
 * @property {string} iconName
 * @property {string} title
 * @property {number} volume  0 – 1.5, 1 = 100 %
 * @property {boolean} muted
 * @property {boolean} active
 */

// ---------------------------------------------------------------------------

class GvcSource extends Signals.EventEmitter {
    constructor(control) {
        super();
        this._control = control;
        this._streams = new Map(); // id → {stream, handlerIds}
        this._controlIds = [
            control.connect('state-changed', () => this._reload()),
            control.connect('stream-added', (_c, id) => this._add(id, true)),
            control.connect('stream-removed', (_c, id) => this._remove(id, true)),
        ];
        this._reload();
    }

    get streams() {
        return [...this._streams.values()].map(({stream}) => this._describe(stream));
    }

    setVolume(id, volume) {
        const stream = this._streams.get(id)?.stream;
        if (!stream)
            return;
        stream.volume = Math.round(clampVolume(volume) * this._control.get_vol_max_norm());
        stream.push_volume();
    }

    setMute(id, muted) {
        this._streams.get(id)?.stream.change_is_muted(muted);
    }

    destroy() {
        this._controlIds.forEach(id => this._control.disconnect(id));
        this._controlIds = [];
        for (const id of [...this._streams.keys()])
            this._remove(id, false);
    }

    _reload() {
        for (const id of [...this._streams.keys()])
            this._remove(id, false);
        if (this._control.get_state() === Gvc.MixerControlState.READY) {
            for (const stream of this._control.get_sink_inputs())
                this._add(stream.id, false);
        }
        this.emit('reset');
    }

    _add(id, announce) {
        if (this._streams.has(id))
            return;
        const stream = this._control.lookup_stream_id(id);
        if (!(stream instanceof Gvc.MixerSinkInput) || stream.is_event_stream)
            return;

        const changed = () => this.emit('stream-changed', this._describe(stream));
        const handlerIds = ['volume', 'is-muted', 'name', 'description', 'icon-name']
            .map(prop => stream.connect(`notify::${prop}`, changed));
        this._streams.set(id, {stream, handlerIds});
        if (announce)
            this.emit('stream-added', this._describe(stream));
    }

    _remove(id, announce) {
        const entry = this._streams.get(id);
        if (!entry)
            return;
        entry.handlerIds.forEach(h => entry.stream.disconnect(h));
        this._streams.delete(id);
        if (announce)
            this.emit('stream-removed', id);
    }

    /** @returns {StreamInfo} */
    _describe(stream) {
        const appName = stream.get_name() || '';
        return {
            id: stream.id,
            appKey: stream.get_application_id() || appName.toLowerCase(),
            appId: stream.get_application_id() || '',
            appName,
            iconName: stream.get_icon_name() || '',
            title: stream.get_description() || '',
            volume: stream.volume / this._control.get_vol_max_norm(),
            muted: stream.is_muted,
            // Gvc does not say whether a sink input is paused.
            active: true,
        };
    }
}

// ---------------------------------------------------------------------------

function unpackDict(dict) {
    const out = {};
    for (const [key, value] of Object.entries(dict))
        out[key] = value instanceof GLib.Variant ? value.recursiveUnpack() : value;
    return out;
}

/** @returns {StreamInfo|null} */
function streamFromDict(dict) {
    const d = unpackDict(dict);
    if (!Number.isInteger(d.id))
        return null;
    const appName = typeof d.app_name === 'string' ? d.app_name : '';
    return {
        id: d.id,
        appKey: typeof d.app_key === 'string' && d.app_key ? d.app_key : appName.toLowerCase(),
        appId: typeof d.app_id === 'string' ? d.app_id : '',
        appName,
        iconName: typeof d.icon_name === 'string' ? d.icon_name : '',
        title: typeof d.title === 'string' ? d.title : '',
        volume: clampVolume(d.volume),
        muted: d.muted === true,
        active: d.active !== false,
    };
}

// Local promise wrappers, so the extension does not patch Gio for everyone.
function newEngineProxy(cancellable) {
    return new Promise((resolve, reject) => {
        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null,
            BUS_NAME, OBJECT_PATH, INTERFACE, cancellable, (_source, result) => {
                try {
                    resolve(Gio.DBusProxy.new_for_bus_finish(result));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

function callAsync(proxy, method, parameters, cancellable) {
    return new Promise((resolve, reject) => {
        proxy.call(method, parameters, Gio.DBusCallFlags.NO_AUTO_START, 2000,
            cancellable, (_source, result) => {
                try {
                    resolve(proxy.call_finish(result));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

class EngineSource extends Signals.EventEmitter {
    constructor() {
        super();
        this.state = EngineState.MISSING;
        this._streams = new Map(); // id → StreamInfo
        this._proxy = null;
        this._signalId = 0;
        this._cancellable = null;
        this._wantLevels = false;
        this._pendingVolumes = new Map();
        this._flushId = 0;

        // AUTO_START lets D-Bus activation launch the engine when it is
        // installed; without a service file it is a no-op.
        this._watchId = Gio.bus_watch_name(
            Gio.BusType.SESSION, BUS_NAME, Gio.BusNameWatcherFlags.AUTO_START,
            () => this._onAppeared().catch(e => this._fail(e)),
            () => this._onVanished());
    }

    get streams() {
        return [...this._streams.values()];
    }

    setVolume(id, volume) {
        // Dragging a slider fires far more often than the engine needs.
        this._pendingVolumes.set(id, clampVolume(volume));
        if (this._flushId)
            return;
        this._flushId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SET_VOLUME_INTERVAL_MS, () => {
            this._flushId = 0;
            this._flushVolumes();
            return GLib.SOURCE_REMOVE;
        });
    }

    setMute(id, muted) {
        this._call('SetMute', new GLib.Variant('(ub)', [id, muted]));
    }

    watchLevels(enable) {
        if (this._wantLevels === enable)
            return;
        this._wantLevels = enable;
        // Optional in the API: an engine without meters just returns an error.
        this._call('WatchLevels', new GLib.Variant('(b)', [enable]), true);
    }

    destroy() {
        if (this._wantLevels)
            this.watchLevels(false);
        if (this._watchId)
            Gio.bus_unwatch_name(this._watchId);
        this._watchId = 0;
        this._teardown();
    }

    _flushVolumes() {
        for (const [id, volume] of this._pendingVolumes)
            this._call('SetVolume', new GLib.Variant('(ud)', [id, volume]));
        this._pendingVolumes.clear();
    }

    _call(method, parameters, quiet = false) {
        if (!this._proxy)
            return;
        this._proxy.call(method, parameters, Gio.DBusCallFlags.NO_AUTO_START, 2000,
            this._cancellable, (proxy, result) => {
                try {
                    proxy.call_finish(result);
                } catch (e) {
                    if (!quiet && !e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`SoundMix: ${method} failed: ${e.message}`);
                }
            });
    }

    async _onAppeared() {
        this._teardown();
        const cancellable = this._cancellable = new Gio.Cancellable();

        const proxy = await newEngineProxy(cancellable);

        const version = proxy.get_cached_property('ApiVersion')?.unpack();
        if (version !== API_VERSION) {
            this._setState(EngineState.OUTDATED);
            return;
        }

        const reply = await callAsync(proxy, 'GetStreams', null, cancellable);
        if (cancellable.is_cancelled())
            return;

        const [dicts] = reply.deepUnpack();
        for (const stream of dicts.map(streamFromDict)) {
            if (stream)
                this._streams.set(stream.id, stream);
        }

        this._proxy = proxy;
        this._signalId = proxy.connect('g-signal',
            (_p, _sender, name, params) => this._onSignal(name, params));
        if (this._wantLevels)
            this._call('WatchLevels', new GLib.Variant('(b)', [true]), true);
        this._setState(EngineState.CONNECTED);
    }

    _onVanished() {
        const wasConnected = this.state === EngineState.CONNECTED;
        this._teardown();
        this._setState(wasConnected ? EngineState.CRASHED
            : this.state === EngineState.CRASHED ? EngineState.CRASHED : EngineState.MISSING);
    }

    _fail(error) {
        if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            return;
        console.warn(`SoundMix: could not talk to the engine: ${error.message}`);
        this._teardown();
        this._setState(EngineState.CRASHED);
    }

    _teardown() {
        this._cancellable?.cancel();
        this._cancellable = null;
        if (this._flushId)
            GLib.source_remove(this._flushId);
        this._flushId = 0;
        this._pendingVolumes.clear();
        if (this._proxy && this._signalId)
            this._proxy.disconnect(this._signalId);
        this._signalId = 0;
        this._proxy = null;
        this._streams.clear();
    }

    _setState(state) {
        if (this.state === state && state !== EngineState.CONNECTED)
            return;
        this.state = state;
        this.emit('state-changed');
    }

    _onSignal(name, params) {
        switch (name) {
        case 'StreamAdded':
        case 'StreamChanged': {
            const stream = streamFromDict(params.deepUnpack()[0]);
            if (!stream)
                break;
            const known = this._streams.has(stream.id);
            this._streams.set(stream.id, stream);
            this.emit(known ? 'stream-changed' : 'stream-added', stream);
            break;
        }
        case 'StreamRemoved': {
            const [id] = params.deepUnpack();
            if (this._streams.delete(id))
                this.emit('stream-removed', id);
            break;
        }
        case 'Levels': {
            const [peaks] = params.deepUnpack();
            this.emit('levels', new Map(peaks));
            break;
        }
        }
    }
}

// ---------------------------------------------------------------------------

/**
 * The one object the UI talks to.
 *
 * Signals: reset · stream-added(StreamInfo) · stream-changed(StreamInfo) ·
 *          stream-removed(id) · levels(Map id→peak) · output-changed ·
 *          engine-state-changed
 */
export class Mixer extends Signals.EventEmitter {
    constructor() {
        super();
        this._control = Volume.getMixerControl();
        this._gvc = new GvcSource(this._control);
        this._engine = new EngineSource();
        this._active = this._gvc;

        for (const source of [this._gvc, this._engine]) {
            for (const signal of ['reset', 'stream-added', 'stream-changed', 'stream-removed']) {
                source.connect(signal, (_s, ...args) => {
                    if (source === this._active)
                        this.emit(signal, ...args);
                });
            }
        }
        this._engine.connect('levels', (_s, peaks) => this.emit('levels', peaks));
        this._engine.connect('state-changed', () => {
            this._active = this._engine.state === EngineState.CONNECTED ? this._engine : this._gvc;
            this.emit('engine-state-changed');
            this.emit('reset');
        });

        this._sink = null;
        this._sinkIds = [];
        this._controlIds = [
            this._control.connect('default-sink-changed', () => this._trackSink()),
            this._control.connect('state-changed', () => this._trackSink()),
        ];
        this._trackSink();
    }

    get engineState() {
        return this._engine.state;
    }

    /** @returns {StreamInfo[]} */
    get streams() {
        return this._active.streams;
    }

    setVolume(id, volume) {
        this._active.setVolume(id, volume);
    }

    setMute(id, muted) {
        this._active.setMute(id, muted);
    }

    watchLevels(enable) {
        this._engine.watchLevels(enable);
    }

    /** Asks the session bus to start the engine again (after a crash). */
    restartEngine() {
        Gio.DBus.session.call(
            'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'StartServiceByName', new GLib.Variant('(su)', [BUS_NAME, 0]),
            null, Gio.DBusCallFlags.NONE, 5000, null, (connection, result) => {
                try {
                    connection.call_finish(result);
                } catch (e) {
                    console.warn(`SoundMix: could not restart the engine: ${e.message}`);
                }
            });
    }

    /** The default output device, or null while there is none. */
    get output() {
        if (!this._sink)
            return null;
        // get_port() logs a critical on devices that have no ports at all.
        const port = this._sink.get_ports().length > 0 ? this._sink.get_port() : null;
        return {
            description: port?.human_port || this._sink.get_description() || '',
            volume: this._sink.volume / this._control.get_vol_max_norm(),
            muted: this._sink.is_muted,
        };
    }

    setOutputVolume(volume) {
        if (!this._sink)
            return;
        this._sink.volume = Math.round(clampVolume(volume) * this._control.get_vol_max_norm());
        this._sink.push_volume();
    }

    setOutputMute(muted) {
        this._sink?.change_is_muted(muted);
    }

    destroy() {
        this._untrackSink();
        this._controlIds.forEach(id => this._control.disconnect(id));
        this._controlIds = [];
        this._gvc.destroy();
        this._engine.destroy();
    }

    _untrackSink() {
        this._sinkIds.forEach(id => this._sink.disconnect(id));
        this._sinkIds = [];
        this._sink = null;
    }

    _trackSink() {
        this._untrackSink();
        this._sink = this._control.get_state() === Gvc.MixerControlState.READY
            ? this._control.get_default_sink() : null;
        if (this._sink) {
            this._sinkIds = ['volume', 'is-muted', 'port'].map(prop =>
                this._sink.connect(`notify::${prop}`, () => this.emit('output-changed')));
        }
        this.emit('output-changed');
    }
}
