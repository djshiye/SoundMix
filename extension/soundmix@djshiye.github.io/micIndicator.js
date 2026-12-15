// SPDX-License-Identifier: Apache-2.0
//
// Keeps GNOME's "microphone in use" icon honest while the level meters run.
//
// The SoundMix engine draws its meters by listening to what the speakers
// play, and GNOME counts every listening stream as a recording. GNOME 51 only
// shows the microphone icon while a microphone is really open, so a meter on
// its own is harmless. But when a volume tool that GNOME already ignores
// (its own volume control, pavucontrol) holds the microphone open for its
// level bar, opening the SoundMix popup would light the icon although nothing
// records. This adds the engine's meter streams to GNOME's list of ignored
// tools and nothing else: the shell's own check still runs first, and any
// other recording, from any app, lights the icon as before.

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const METER_APP_ID = 'io.github.djshiye.SoundMix';
const METER_STREAM_NAME = 'Peak detect';
// The shell's own exceptions (js/ui/status/volume.js).
const SHELL_EXCEPTIONS = ['org.gnome.VolumeControl', 'org.PulseAudio.pavucontrol'];
// At login, extensions load before the shell has built its sound controls.
const RETRY_MS = 500;
const RETRIES = 20;

function isMeter(stream) {
    return stream.get_application_id() === METER_APP_ID &&
        (stream.get_name() === METER_STREAM_NAME ||
         stream.get_description() === METER_STREAM_NAME);
}

function somethingElseRecords(control) {
    return control.get_source_outputs().some(stream =>
        !SHELL_EXCEPTIONS.includes(stream.get_application_id()) && !isMeter(stream));
}

export class MeterMicIndicatorFix {
    constructor() {
        this._slider = null;
        this._retryId = 0;

        if (this._install())
            return;
        let retriesLeft = RETRIES;
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RETRY_MS, () => {
            if (!this._install() && --retriesLeft > 0)
                return GLib.SOURCE_CONTINUE;
            this._retryId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;

        if (this._slider) {
            // Back to the shell's own method, and let it decide again.
            delete this._slider._maybeShowInput;
            this._slider._maybeShowInput();
            this._slider = null;
        }
    }

    _install() {
        // The shell's microphone slider decides whether the icon shows. This
        // is private shell code, so check every step and leave it alone if a
        // future shell is built differently: the worst case is a stray icon.
        const slider = Main.panel.statusArea.quickSettings?._volumeInput?._input;
        const fits = slider &&
            typeof slider._maybeShowInput === 'function' &&
            typeof slider._sync === 'function' &&
            typeof slider._showInput === 'boolean' &&
            typeof slider._control?.get_source_outputs === 'function' &&
            !Object.hasOwn(slider, '_maybeShowInput');
        if (!fits)
            return false;

        const shellDecides = slider._maybeShowInput;
        slider._maybeShowInput = function () {
            shellDecides.call(this);
            if (this._showInput && !somethingElseRecords(this._control)) {
                this._showInput = false;
                this._sync();
            }
        };
        slider._maybeShowInput();
        this._slider = slider;
        return true;
    }
}
