// SPDX-License-Identifier: Apache-2.0
//
// The line under the output volume that says where the sound goes, and opens
// into a list of the places it can go.

import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const FALLBACK_ICON = new Gio.ThemedIcon({name: 'audio-speakers-symbolic'});

class DeviceItem extends PopupMenu.PopupImageMenuItem {
    static {
        GObject.registerClass({Signals: {'chosen': {}}}, this);
    }

    // The usual 'activate' would close the whole popup. It stays open, so that
    // the new output and its volume can be seen, and set, right away.
    activate() {
        this.emit('chosen');
    }
}

export class DevicePicker extends PopupMenu.PopupSubMenuMenuItem {
    static {
        GObject.registerClass({
            Signals: {'device-chosen': {param_types: [GObject.TYPE_UINT]}},
        }, this);
    }

    constructor() {
        super('', true);
        this.add_style_class_name('soundmix-devices');
        this.visible = false;
        this._items = new Map(); // device id → DeviceItem
        this._current = '';
        this.menu.connect('open-state-changed', () => this._syncLabel());
    }

    /** @param {import('./backend.js').DeviceInfo[]} devices none hides the picker */
    setDevices(devices) {
        const wanted = new Set(devices.map(device => device.id));
        for (const [id, item] of this._items) {
            if (wanted.has(id))
                continue;
            // Unplugged while the keyboard was on it.
            if (item.has_key_focus() && devices.length > 0)
                this.grab_key_focus();
            item.destroy();
            this._items.delete(id);
        }

        for (const device of devices) {
            let item = this._items.get(device.id);
            if (!item) {
                item = new DeviceItem(device.name, device.gicon);
                item.connect('chosen', () => this._choose(device.id));
                this._items.set(device.id, item);
                this.menu.addMenuItem(item);
            }
            item.label.text = device.name;
            item.setOrnament(device.active
                ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }

        // None is active for a moment when the one in use is unplugged.
        const active = devices.find(device => device.active);
        const name = this._current = active?.name ?? _('Choose an output');
        this._syncLabel();
        this.icon.gicon = active?.gicon ?? FALLBACK_ICON;
        // Translators: screen-reader text, e.g. "Sound output: Headphones".
        this.accessible_name = _('Sound output: %s').replace('%s', () => name);

        this.visible = devices.length > 0;
        if (!this.visible)
            this.menu.close(false);
    }

    // The open list has the current output in it, with a check mark, so the line
    // above it does not name it a second time.
    _syncLabel() {
        this.label.text = this.menu.isOpen ? _('Sound output') : this._current;
    }

    _choose(id) {
        this.emit('device-chosen', id);
        this.grab_key_focus();
        this.menu.close(true);
    }
}
