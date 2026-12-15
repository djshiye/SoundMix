// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class SoundMixPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        const popup = new Adw.PreferencesGroup({title: _('Popup')});
        page.add(popup);

        const addSwitch = (key, title, subtitle) => {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            popup.add(row);
        };
        addSwitch('show-output', _('Output volume'),
            _('Show the speaker or headphone volume above the apps'));
        addSwitch('show-inactive', _('Paused apps'),
            _('Keep apps in the list while they are paused'));
        addSwitch('show-meters', _('Level meters'),
            _('Show live sound levels. Needs the SoundMix engine'));
        addSwitch('allow-overamplify', _('Over-amplification'),
            _('Let volumes go up to 150%. May distort the sound'));

        const keyboard = new Adw.PreferencesGroup({
            title: _('Keyboard'),
            description: _('In the popup: ↑ ↓ pick an app, ← → change its volume, M mutes it.'),
        });
        page.add(keyboard);

        const shortcutRow = new Adw.ActionRow({title: _('Open the popup')});
        const [accelerator] = settings.get_strv('toggle-popup');
        shortcutRow.add_suffix(new Gtk.ShortcutLabel({
            accelerator: accelerator ?? '',
            disabled_text: _('Disabled'),
            valign: Gtk.Align.CENTER,
        }));
        keyboard.add(shortcutRow);
    }
}
