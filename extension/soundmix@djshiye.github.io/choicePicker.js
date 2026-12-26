// SPDX-License-Identifier: Apache-2.0
//
// A line that names the current choice and opens into a list of all of them.
// The popup uses it for the output, and for Audius's listening presets.

import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const FALLBACK_ICON = new Gio.ThemedIcon({name: 'audio-speakers-symbolic'});

/**
 * @typedef {object} Choice
 * @property {string} id
 * @property {string} name
 * @property {Gio.Icon} gicon
 * @property {boolean} active whether this is the current one
 */

class ChoiceItem extends PopupMenu.PopupImageMenuItem {
    static {
        GObject.registerClass({Signals: {'chosen': {}}}, this);
    }

    // The usual 'activate' would close the whole popup. It stays open, so that
    // the effect of the choice can be seen, and the volume set, right away.
    activate() {
        this.emit('chosen');
    }
}

export class ChoicePicker extends PopupMenu.PopupSubMenuMenuItem {
    static {
        GObject.registerClass({
            Signals: {'chosen': {param_types: [GObject.TYPE_STRING]}},
        }, this);
    }

    /**
     * @param {string} title what is being chosen, e.g. "Sound output"
     * @param {string} noneText shown when no choice is the current one
     */
    constructor(title, noneText) {
        super('', true);
        this.add_style_class_name('soundmix-choices');
        this.visible = false;
        this._title = title;
        this._noneText = noneText;
        this._items = new Map(); // id → ChoiceItem
        this._current = '';
        this.menu.connect('open-state-changed', () => this._syncLabel());
    }

    /** @param {Choice[]} choices none hides the picker */
    setChoices(choices) {
        const wanted = new Set(choices.map(choice => choice.id));
        for (const [id, item] of this._items) {
            if (wanted.has(id))
                continue;
            // Unplugged while the keyboard was on it.
            if (item.has_key_focus() && choices.length > 0)
                this.grab_key_focus();
            item.destroy();
            this._items.delete(id);
        }

        for (const choice of choices) {
            let item = this._items.get(choice.id);
            if (!item) {
                item = new ChoiceItem(choice.name, choice.gicon);
                item.connect('chosen', () => this._choose(choice.id));
                this._items.set(choice.id, item);
                this.menu.addMenuItem(item);
            }
            item.label.text = choice.name;
            item.setOrnament(choice.active
                ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }

        // For outputs, none is active for a moment when the one in use is unplugged.
        const active = choices.find(choice => choice.active);
        this._current = active?.name ?? this._noneText;
        this._syncLabel();
        this.icon.gicon = active?.gicon ?? FALLBACK_ICON;
        // Screen readers say e.g. "Sound output: Headphones".
        this.accessible_name = `${this._title}: ${this._current}`;

        this.visible = choices.length > 0;
        if (!this.visible)
            this.menu.close(false);
    }

    // The open list has the current choice in it, with a check mark, so the line
    // above it does not name it a second time.
    _syncLabel() {
        this.label.text = this.menu.isOpen ? this._title : this._current;
    }

    _choose(id) {
        this.emit('chosen', id);
        this.grab_key_focus();
        this.menu.close(true);
    }
}
