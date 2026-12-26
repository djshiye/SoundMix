// SPDX-License-Identifier: Apache-2.0
//
// The volume of the Babyface's headphones or speakers, in dB. Unlike an app's
// volume it can be uncertain: the Babyface does not say where its knob is. An
// uncertain volume changes only when the user picks a level on purpose, by
// dragging to it or with Enter.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {VolumeRow} from './volumeRow.js';

// The slider's range, in dB below the highest volume allowed. All the way down
// is silence.
const RANGE_DB = 60;
const SILENCE_DB = -120;
const QUIET_DB = -40;

const DRAG_INTERVAL_MS = 30;
// Audius may fade each call in from quiet, so a burst of steps becomes one.
const BURST_MS = 200;
// Audius's fade takes 0.7 s. Until then its reports are on their way to the
// level the user picked.
const HOLD_MS = 1000;

function formatDb(db) {
    if (db <= SILENCE_DB)
        return _('Silent');
    // Translators: a volume level in decibels, e.g. "−20 dB".
    return _('%s dB').replace('%s', `${Math.round(db)}`.replace('-', '−').replace(/^−0$/, '0'));
}

export class AudiusRow extends VolumeRow {
    static {
        GObject.registerClass({
            Signals: {
                // The level in dB, and whether the user picked it on purpose.
                'level-chosen': {param_types: [GObject.TYPE_DOUBLE, GObject.TYPE_BOOLEAN]},
            },
        }, this);
    }

    constructor(name, iconName) {
        super();
        this.setIconName(iconName);
        this._output = null;
        this._picked = false; // a level is waiting for Enter
        this._moved = false; // since the drag began
        this._sendId = 0;
        this._holdId = 0;

        // Audius has no mute. Keep the slider as long as the others.
        this._muteButton.visible = false;
        this._muteButton.get_parent().add_child(new St.Widget({style_class: 'soundmix-no-mute'}));

        this._slider.connect('drag-begin', () => (this._moved = false));
        this._slider.connect('drag-end', () => this._onDragEnd());
        this.connect('destroy', () => this._clearTimers());
        this.setLabels(name, '');
    }

    /** @param {import('./audius.js').AudiusOutput} output what Audius reports */
    setOutput(output) {
        this._output = output;
        if (output.certain)
            this._picked = false;
        this._showOutput();
    }

    /** Forgets a level that was not confirmed with Enter. */
    reset() {
        this._picked = false;
        this._showOutput();
    }

    get _db() {
        const value = this._slider.value;
        if (value <= 0)
            return SILENCE_DB;
        return Math.round(this._output.limit - RANGE_DB * (1 - value));
    }

    _showOutput() {
        if (!this._output)
            return;
        if (!this._dragging && !this._picked && !this._sendId && !this._holdId) {
            const {certain, volume, last, limit} = this._output;
            const db = certain ? volume : last ?? QUIET_DB;
            this._volume = Math.min(Math.max(1 - (limit - db) / RANGE_DB, 0), 1);
            this._showVolume();
        }
        this._sync();
    }

    _onSliderChanged() {
        if (this._updating)
            return;
        this._volume = this._slider.value;
        this._moved = true;
        if (!this._output.certain)
            this._picked = !this._dragging;
        else if (!this._sendId)
            this._sendLater(this._dragging ? DRAG_INTERVAL_MS : BURST_MS);
        else if (!this._dragging)
            this._sendLater(BURST_MS); // the burst goes on
        this._sync();
    }

    _onDragEnd() {
        if (this._moved)
            this._send(true);
    }

    _onKeyPress(symbol) {
        switch (symbol) {
        case Clutter.KEY_m:
        case Clutter.KEY_M:
            return false;
        case Clutter.KEY_space:
        case Clutter.KEY_Return:
        case Clutter.KEY_KP_Enter:
            if (!this._output.certain)
                this._send(true);
            return true;
        default:
            return super._onKeyPress(symbol);
        }
    }

    _sendLater(delay) {
        if (this._sendId)
            GLib.source_remove(this._sendId);
        this._sendId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._sendId = 0;
            this._send(false);
            return GLib.SOURCE_REMOVE;
        });
    }

    _send(deliberate) {
        this._clearTimers();
        this._picked = false;
        this._holdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOLD_MS, () => {
            this._holdId = 0;
            this._showOutput();
            return GLib.SOURCE_REMOVE;
        });
        this._sync();
        this.emit('level-chosen', this._db, deliberate);
    }

    _clearTimers() {
        for (const id of [this._sendId, this._holdId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._sendId = 0;
        this._holdId = 0;
    }

    _sync() {
        // The base class calls this before there is anything to show.
        if (!this._output)
            return;
        const {certain, dimmed, last} = this._output;
        const level = formatDb(this._db);
        const choosing = this._dragging || this._picked || this._holdId !== 0;

        this._percentLabel.text = certain || choosing ? level : '?';
        let note = '';
        if (this._picked)
            note = _('Press Enter to set');
        else if (!certain && !choosing)
            note = last === null ? _('Volume unknown') : _('Last set: %s').replace('%s', formatDb(last));
        else if (dimmed)
            note = _('Dimmed');
        this._subtitleLabel.text = note;
        this._slider.opacity = certain || choosing ? 255 : 100;
        this._percentLabel.opacity = 165;

        this._slider.accessible_name = this._name;
        this.accessible_name = [this._name, certain || choosing ? level : null, note]
            .filter(part => part).join(', ');
    }
}
