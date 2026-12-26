// SPDX-License-Identifier: Apache-2.0
//
// Audius, the control panel for the RME Babyface, over D-Bus: its listening
// presets and the volumes of the headphones and speakers. The contract is
// docs/LISTEN1.md in https://github.com/djshiye/audius.
//
// Audius makes every sound decision (quiet starts, fades, ceilings). This only
// says what the user picked and shows what Audius reports. It never sends
// anything on its own, and never repeats a call that failed.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

const BUS_NAME = 'io.github.djshiye.Audius';
const OBJECT_PATH = '/io/github/djshiye/Audius';
const INTERFACE = 'io.github.djshiye.Audius.Listen1';
const ERROR_PREFIX = 'io.github.djshiye.Audius.Error.';
const API_VERSION = 1;

const START_TIMEOUT_MS = 10000;
const CALL_TIMEOUT_MS = 5000;

export const PRESETS = Object.freeze(['phones_mic', 'speakers_mic', 'speakers', 'both']);
export const OUTPUTS = Object.freeze(['phones', 'speakers']);

/**
 * @typedef {object} AudiusOutput volumes are in dB
 * @property {boolean} on
 * @property {boolean} certain false once the Babyface's knob may have moved
 * @property {boolean} dimmed
 * @property {number} limit the highest volume Audius allows
 * @property {number|null} volume null when it is not certain
 * @property {number|null} last the last one Audius set, not the current one
 *
 * @typedef {object} AudiusState
 * @property {string} preset one of PRESETS, or '' for a custom mix
 * @property {Object<string, AudiusOutput>} outputs
 */

const finite = value => Number.isFinite(value) ? value : null;

/** @returns {AudiusOutput|null} */
function outputFrom(record) {
    const limit = finite(record?.limit);
    if (limit === null)
        return null;
    const volume = finite(record.volume);
    return {
        on: record.on === true,
        certain: record.certain === true && volume !== null,
        dimmed: record.dimmed === true,
        limit,
        volume,
        last: finite(record.last),
    };
}

// Signals: changed
export class Audius extends Signals.EventEmitter {
    constructor() {
        super();
        /** @type {AudiusState|null} null when there is nothing to control */
        this.state = null;
        this._proxy = null;
        this._proxyIds = [];
        this._starting = null;
        this._cancellable = new Gio.Cancellable();
    }

    /**
     * Starts Audius in the background, without its window, if it is not
     * running. For when the popup opens. An Audius that is too old for this
     * has no service file, or does not have the interface: state stays null.
     */
    start() {
        this._ensureRunning().catch(e => {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                this._setState(null);
        });
    }

    setPreset(name) {
        this._act(() => this._call('SetPreset', new GLib.Variant('(s)', [name])));
    }

    /**
     * @param {string} output one of OUTPUTS
     * @param {number} db
     * @param {boolean} deliberate the user picked this very level (the end of a
     *   drag, Enter) and did not just step up or down from another one. Only
     *   that may set a volume that is not certain; Audius fades it in from quiet.
     */
    setVolume(output, db, deliberate) {
        this._act(async () => {
            // Audius may have left and come back, so this looks at what it says now.
            const current = this.state?.outputs[output];
            if (!current?.on || !(current.certain || deliberate))
                return;
            await this._call('SetVolume',
                new GLib.Variant('(sdb)', [output, db, !current.certain]));
        });
    }

    destroy() {
        this._cancellable.cancel();
        this._proxyIds.forEach(id => this._proxy.disconnect(id));
        this._proxyIds = [];
        this._proxy = null;
    }

    _act(action) {
        this._ensureRunning().then(action).catch(e => {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            // Audius said no, for example because the knob has moved since: the
            // popup goes back to what Audius reports.
            const refused = Gio.DBusError.get_remote_error(e)?.startsWith(ERROR_PREFIX);
            if (!refused)
                console.warn(`SoundMix: Audius did not do that: ${e.message}`);
            this.emit('changed');
        });
    }

    async _ensureRunning() {
        if (this._proxy?.g_name_owner)
            return;
        this._starting ??= this._start().finally(() => (this._starting = null));
        await this._starting;
    }

    async _start() {
        if (!this._proxy)
            await this._connect();
        if (this._proxy.g_name_owner)
            return;
        await this._finish((cancellable, done) => Gio.DBus.session.call(
            'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'StartServiceByName', new GLib.Variant('(su)', [BUS_NAME, 0]),
            null, Gio.DBusCallFlags.NONE, START_TIMEOUT_MS, cancellable, done),
        (connection, result) => connection.call_finish(result));
        await this._owned();
    }

    async _connect() {
        // DO_NOT_AUTO_START: only start() and the user's own actions start Audius.
        const proxy = await this._finish((cancellable, done) => Gio.DBusProxy.new_for_bus(
            Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null,
            BUS_NAME, OBJECT_PATH, INTERFACE, cancellable, done),
        (_source, result) => Gio.DBusProxy.new_for_bus_finish(result));
        this._proxy = proxy;
        this._proxyIds = [
            proxy.connect('g-properties-changed', () => this._read()),
            proxy.connect('notify::g-name-owner', () => this._read()),
        ];
        this._read();
    }

    // The proxy has read Audius's properties by the time it names the owner.
    _owned() {
        const proxy = this._proxy;
        if (proxy.g_name_owner)
            return Promise.resolve();
        return new Promise((resolve, reject) => {
            let ownerId = 0, timeoutId = 0, cancelId = 0;
            const finish = error => {
                proxy.disconnect(ownerId);
                if (timeoutId)
                    GLib.source_remove(timeoutId);
                if (error)
                    reject(error);
                else
                    resolve();
            };
            ownerId = proxy.connect('notify::g-name-owner', () => {
                if (!proxy.g_name_owner)
                    return;
                this._cancellable.disconnect(cancelId);
                finish(null);
            });
            timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, START_TIMEOUT_MS, () => {
                timeoutId = 0;
                this._cancellable.disconnect(cancelId);
                finish(new Error('Audius did not start'));
                return GLib.SOURCE_REMOVE;
            });
            // Not Cancellable.disconnect() in here: it waits for this handler.
            cancelId = this._cancellable.connect(() => finish(
                new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'cancelled')));
        });
    }

    _read() {
        // Audius leaves after a few minutes without its window. What it said last
        // stays on screen, and the next click starts it again.
        if (!this._proxy.g_name_owner)
            return;
        const get = name => this._proxy.get_cached_property(name)?.recursiveUnpack();
        if (get('ApiVersion') !== API_VERSION || get('Connected') !== true) {
            this._setState(null);
            return;
        }
        const records = get('Outputs') ?? {};
        const outputs = {};
        for (const name of OUTPUTS) {
            const output = outputFrom(records[name]);
            if (output)
                outputs[name] = output;
        }
        const preset = get('Preset');
        this._setState({preset: PRESETS.includes(preset) ? preset : '', outputs});
    }

    _setState(state) {
        if (state === null && this.state === null)
            return;
        this.state = state;
        this.emit('changed');
    }

    _call(method, parameters) {
        return this._finish((cancellable, done) => this._proxy.call(method, parameters,
            Gio.DBusCallFlags.NO_AUTO_START, CALL_TIMEOUT_MS, cancellable, done),
        (proxy, result) => proxy.call_finish(result));
    }

    // Local promise wrapper, so the extension does not patch Gio for everyone.
    _finish(begin, end) {
        return new Promise((resolve, reject) => {
            begin(this._cancellable, (source, result) => {
                try {
                    resolve(end(source, result));
                } catch (e) {
                    reject(e);
                }
            });
        });
    }
}
