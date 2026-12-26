// SPDX-License-Identifier: Apache-2.0
//
// Test driver for the SoundMix popup. tests/shell/run.sh loads it into a
// throw-away headless GNOME Shell next to the real extension. It moves a
// virtual pointer, presses virtual keys and checks what the popup did, then
// writes one line per check to $SOUNDMIX_TEST_REPORT.
//
// This is test code: it reads the popup's private fields and is never packaged.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const TARGET = 'soundmix@djshiye.github.io';
const BUS_NAME = 'io.github.djshiye.SoundMix';

const sleep = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

async function until(condition, timeoutMs = 5000) {
    for (let waited = 0; waited < timeoutMs; waited += 50) {
        if (await condition())
            return true;
        await sleep(50);
    }
    return condition();
}

class Driver {
    constructor() {
        const backend = global.stage.context.get_backend();
        const seat = backend.get_default_seat();
        this._pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        this._keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._mock = null;
        this.lines = [];
        this.failed = 0;
    }

    get indicator() {
        return Main.panel.statusArea[TARGET];
    }

    get mixer() {
        return this.indicator._mixer;
    }

    // -- reporting ----------------------------------------------------------

    check(name, got, want = true) {
        const ok = JSON.stringify(got) === JSON.stringify(want);
        if (!ok)
            this.failed++;
        this.lines.push(ok ? `ok - ${name}`
            : `not ok - ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    }

    // -- input --------------------------------------------------------------

    async move(x, y) {
        // A freshly created virtual device drops its first events, so keep
        // nudging until the pointer has really arrived.
        for (let attempt = 0; attempt < 20; attempt++) {
            this._pointer.notify_absolute_motion(GLib.get_monotonic_time(), x - 2, y - 2);
            await sleep(60);
            this._pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
            await sleep(60);
            const [pointerX, pointerY] = global.get_pointer();
            if (Math.abs(pointerX - x) <= 1 && Math.abs(pointerY - y) <= 1)
                break;
            await sleep(200);
        }
        await sleep(200);
    }

    /**
     * A freshly created virtual device drops its first events. Spend them on
     * the empty desktop, where they do nothing.
     */
    async warmUp() {
        await this.leaveOverview();
        await this.move(640, 600);
        await this.click();
        await this.keys('Shift_L');
        await this.leaveOverview();
    }

    // In a right-to-left layout everything is mirrored: sliders grow towards
    // the left, and the Left key means "more".
    get rtl() {
        return Clutter.get_default_text_direction() === Clutter.TextDirection.RTL;
    }

    get lessKey() {
        return this.rtl ? 'Right' : 'Left';
    }

    get moreKey() {
        return this.rtl ? 'Left' : 'Right';
    }

    // `xFraction` counts from the start of the text direction.
    async moveTo(actor, xFraction = 0.5, yFraction = 0.5) {
        const [x, y] = actor.get_transformed_position();
        const [width, height] = actor.get_transformed_size();
        if (this.rtl)
            xFraction = 1 - xFraction;
        await this.move(Math.round(x + width * xFraction), Math.round(y + height * yFraction));
    }

    async click(button = Clutter.BUTTON_PRIMARY) {
        this._pointer.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.PRESSED);
        await sleep(40);
        this._pointer.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.RELEASED);
        await sleep(400);
    }

    async keys(...names) {
        for (const name of names) {
            const keyval = Clutter[`KEY_${name}`];
            this._keyboard.notify_keyval(GLib.get_monotonic_time(), keyval, Clutter.KeyState.PRESSED);
            this._keyboard.notify_keyval(GLib.get_monotonic_time(), keyval, Clutter.KeyState.RELEASED);
            await sleep(120);
        }
        await sleep(300);
    }

    /** Presses `key` while holding `modifiers`. */
    async chord(modifiers, key) {
        const press = (name, state) => this._keyboard.notify_keyval(
            GLib.get_monotonic_time(), Clutter[`KEY_${name}`], state);
        for (const name of modifiers) {
            press(name, Clutter.KeyState.PRESSED);
            await sleep(60);
        }
        press(key, Clutter.KeyState.PRESSED);
        await sleep(60);
        press(key, Clutter.KeyState.RELEASED);
        for (const name of [...modifiers].reverse()) {
            await sleep(60);
            press(name, Clutter.KeyState.RELEASED);
        }
        await sleep(500);
    }

    async wheel(direction, notches) {
        for (let i = 0; i < notches; i++) {
            this._pointer.notify_discrete_scroll(GLib.get_monotonic_time(),
                Clutter.ScrollDirection[direction], Clutter.ScrollSource.WHEEL);
            // Faster than a hand can turn a wheel, to catch lost steps.
            await sleep(15);
        }
        await sleep(600);
    }

    async touchpadScroll(dy, events) {
        for (let i = 0; i < events; i++) {
            this._pointer.notify_scroll_continuous(GLib.get_monotonic_time(), 0, dy,
                Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.NONE);
            await sleep(15);
        }
        await sleep(600);
    }

    // -- the popup ----------------------------------------------------------

    row(name) {
        for (const row of this.indicator._rows.values()) {
            if (row._name === name)
                return row;
        }
        throw new Error(`no row called ${name}`);
    }

    /** What the popup shows for an app: [percent, muted]. */
    shown(name) {
        const row = name === 'Output' ? this.indicator._outputRow : this.row(name);
        return [Math.round(row._volume * 100), row._muted];
    }

    /** What the data source says about an app: [percent, muted]. */
    actual(name) {
        const app = this.mixer.apps.find(candidate => candidate.appName === name);
        return app ? [Math.round(app.volume * 100), app.muted] : null;
    }

    /** A fresh session starts in the overview. */
    async leaveOverview() {
        if (!Main.overview.visible)
            return;
        Main.overview.hide();
        await until(() => !Main.overview.visible);
        await sleep(400);
    }

    async openPopup() {
        for (let attempt = 1; attempt <= 3 && !this.indicator.menu.isOpen; attempt++) {
            await this.leaveOverview();
            await this.moveTo(this.indicator);
            await this.click();
            if (await until(() => this.indicator.menu.isOpen, 1500))
                break;
            const [x, y] = global.get_pointer();
            this.lines.push(`# click ${attempt} did not open the popup ` +
                `(pointer at ${x},${y}, overview ${Main.overview.visible})`);
        }
        await sleep(500);
    }

    async closePopup() {
        if (this.indicator.menu.isOpen)
            await this.keys('Escape');
        await until(() => !this.indicator.menu.isOpen, 2000);
        await sleep(300);
    }

    /** Switches SoundMix off and on again. */
    async toggleExtension() {
        Main.extensionManager.disableExtension(TARGET);
        await sleep(400);
        Main.extensionManager.enableExtension(TARGET);
        await until(() => !!this.indicator);
        await sleep(400);
    }

    // -- the stand-in engine ------------------------------------------------

    async startEngine(...args) {
        await this.stopEngine();
        const script = GLib.build_filenamev(
            [GLib.getenv('SOUNDMIX_REPO'), 'tools', 'mock-engine.js']);
        this._mock = Gio.Subprocess.new(['gjs', '-m', script, ...args],
            Gio.SubprocessFlags.STDOUT_SILENCE);
        await until(() => this.mixer.engineState !== 'missing' &&
            this.mixer.engineState !== 'crashed');
        await sleep(300);
    }

    async stopEngine() {
        if (!this._mock)
            return;
        this._mock.force_exit();
        this._mock = null;
        await until(() => this.mixer.engineState !== 'connected' &&
            this.mixer.engineState !== 'outdated');
        await sleep(300);
    }

    pressButton() {
        this._pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY,
            Clutter.ButtonState.PRESSED);
    }

    releaseButton() {
        this._pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY,
            Clutter.ButtonState.RELEASED);
    }

    /** Changes one stream's volume on the engine side, as another app would. */
    engineSetVolume(id, volume) {
        return new Promise(resolve => {
            Gio.DBus.session.call(BUS_NAME, '/io/github/djshiye/SoundMix',
                'io.github.djshiye.SoundMix.Mixer1', 'SetVolume',
                new GLib.Variant('(ud)', [id, volume]), null,
                Gio.DBusCallFlags.NO_AUTO_START, 2000, null, (connection, result) => {
                    try {
                        connection.call_finish(result);
                    } catch (e) {
                        this.lines.push(`# SetVolume failed: ${e.message}`);
                    }
                    resolve();
                });
        });
    }

    engineWatchers() {
        return new Promise(resolve => {
            Gio.DBus.session.call(BUS_NAME, '/io/github/djshiye/SoundMix',
                'io.github.djshiye.SoundMix.MockControl', 'Watchers', null, null,
                Gio.DBusCallFlags.NO_AUTO_START, 2000, null, (connection, result) => {
                    try {
                        resolve(connection.call_finish(result).deepUnpack()[0]);
                    } catch {
                        resolve(-1);
                    }
                });
        });
    }

    setMeterStreams(indexes) {
        return new Promise(resolve => {
            Gio.DBus.session.call(BUS_NAME, '/io/github/djshiye/SoundMix',
                'io.github.djshiye.SoundMix.MockControl', 'SetMeterStreams',
                new GLib.Variant('(au)', [indexes]), null,
                Gio.DBusCallFlags.NO_AUTO_START, 2000, null, (connection, result) => {
                    try {
                        connection.call_finish(result);
                    } catch (e) {
                        this.lines.push(`# SetMeterStreams failed: ${e.message}`);
                    }
                    resolve();
                });
        });
    }

    /** Tells the stand-in engine to do something of its own accord. */
    mockControl(method, parameters) {
        return new Promise(resolve => {
            Gio.DBus.session.call(BUS_NAME, '/io/github/djshiye/SoundMix',
                'io.github.djshiye.SoundMix.MockControl', method, parameters, null,
                Gio.DBusCallFlags.NO_AUTO_START, 2000, null, (connection, result) => {
                    try {
                        connection.call_finish(result);
                    } catch (e) {
                        this.lines.push(`# ${method} failed: ${e.message}`);
                    }
                    resolve();
                });
        });
    }

    async screenshot(name) {
        const directory = GLib.getenv('SOUNDMIX_TEST_SHOTS');
        if (!directory)
            return;
        await sleep(400);
        const file = Gio.File.new_for_path(GLib.build_filenamev([directory, `${name}.png`]));
        const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
        const shooter = new Shell.Screenshot();
        await new Promise((resolve, reject) => {
            shooter.screenshot(false, stream, (_source, result) => {
                try {
                    shooter.screenshot_finish(result);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });
        stream.close(null);
    }
}

// ---------------------------------------------------------------------------

async function testPointer(t) {
    await t.startEngine();
    await t.openPopup();
    t.check('popup opens on a click', t.indicator.menu.isOpen);
    t.check('engine is in use', t.mixer.engineState, 'connected');
    t.check('one row per app: 5 streams of 4 apps make 4 rows', t.indicator._rows.size, 4);
    t.check('an app with two streams says so', t.row('Web')._subtitleLabel.text, '2 streams');
    t.check('an app with one stream shows its title',
        t.row('Rhythmbox')._subtitleLabel.text, 'Daft Punk — Giorgio by Moroder');
    t.check('playing apps come first, paused last',
        [...t.indicator._streamSection.box.get_children()].map(row => row._name),
        ['Calls', 'Rhythmbox', 'Web', 'Celluloid']);
    await sleep(400);
    t.check('level meters run while the popup is open', t.row('Rhythmbox')._meter.visible);
    t.check('the output row comes from the engine too',
        t.indicator._outputRow._subtitleLabel.text, 'Headphones');
    await t.screenshot('popup');

    await t.moveTo(t.row('Web')._slider, 0.25);
    await t.click();
    const [web] = t.actual('Web');
    t.check(`a click on the slider sets the volume (${web}%)`, web >= 21 && web <= 29);
    t.check('the app volume reaches every stream of the app',
        t.mixer._active.streams.filter(s => s.appName === 'Web').map(s => Math.round(s.volume * 100)),
        [web, web]);

    await t.moveTo(t.row('Rhythmbox')._muteButton);
    await t.click();
    t.check('a click on the mute button mutes', t.actual('Rhythmbox'), [90, true]);
    await t.click();
    t.check('a second click unmutes', t.actual('Rhythmbox'), [90, false]);

    await t.moveTo(t.row('Calls'), 0.3);
    await t.wheel('DOWN', 3);
    t.check('wheel over a row: 3 fast notches are -6%', t.actual('Calls'), [94, true]);
    t.check('the row shows the same', t.shown('Calls'), [94, true]);
    await t.moveTo(t.row('Celluloid')._slider);
    await t.wheel('UP', 2);
    t.check('wheel over the slider itself: 2 notches are +4%, not double',
        t.actual('Celluloid'), [50, false]);
    await t.closePopup();
}

async function testKeyboard(t) {
    await t.startEngine();
    await t.move(640, 700);
    t.indicator.menu.open();
    await sleep(600);
    t.check('no keyboard hint for mouse users', t.indicator._hintItem.visible, false);

    // Output, Calls, Rhythmbox, Web, Celluloid.
    await t.keys('Down', 'Down', 'Down', 'Down', 'Down');
    t.check('the keyboard hint appears once keys are used', t.indicator._hintItem.visible);
    await t.screenshot('popup-keyboard');
    await t.keys(t.lessKey, t.lessKey, t.lessKey);
    t.check('5x Down reaches the last app, 3 steps down are -15%', t.actual('Celluloid'), [31, false]);
    await t.keys('Up', 'm');
    t.check('Up then M mutes the app above', t.actual('Web'), [72, true]);
    await t.keys('space');
    t.check('Space unmutes it again', t.actual('Web'), [72, false]);
    await t.keys('Up', t.moreKey);
    t.check('Up then one step up is +5%', t.actual('Rhythmbox'), [95, false]);
    t.check('the popup stays open through all of that', t.indicator.menu.isOpen);
    await t.keys('Escape');
    t.check('Escape closes the popup', t.indicator.menu.isOpen, false);
    t.indicator.menu.open();
    await sleep(500);
    t.check('the hint is gone again on the next open', t.indicator._hintItem.visible, false);
    await t.closePopup();
}

async function testTopBarIcon(t) {
    await t.startEngine();
    await t.moveTo(t.indicator);
    await t.wheel('DOWN', 4);
    t.check('wheel on the top-bar icon: 4 fast notches are -20% output',
        Math.round(t.mixer.output.volume * 100), 60);
    await t.click(Clutter.BUTTON_MIDDLE);
    t.check('middle-click on the icon mutes the output', t.mixer.output.muted);
    t.check('middle-click does not open the popup', t.indicator.menu.isOpen, false);
    await t.click(Clutter.BUTTON_MIDDLE);
    t.check('middle-click again unmutes', t.mixer.output.muted, false);
    await t.move(640, 700);
}

async function testEngineStates(t) {
    await t.startEngine();
    await t.openPopup();
    t.check('the engine hears that the popup is watching levels', await t.engineWatchers(), 1);

    await t.stopEngine();
    t.check('engine stops: noticed', t.mixer.engineState, 'crashed');
    t.check('engine stops: popup stays open', t.indicator.menu.isOpen);
    t.check('engine stops: Restart is offered', t.indicator._restartButton.visible);
    t.check('engine stops: output falls back to the shell mixer',
        t.indicator._outputRow._subtitleLabel.text !== 'Headphones');
    await t.screenshot('popup-engine-stopped');

    await t.startEngine('--api=2');
    t.check('other API version: noticed', t.mixer.engineState, 'outdated');
    t.check('other API version: none of its apps are shown', t.indicator._rows.size, 0);
    t.check('other API version: says to update', t.indicator._statusItem.visible);
    await t.screenshot('popup-engine-outdated');

    await t.startEngine('--empty');
    t.check('engine is back: reconnects by itself', t.mixer.engineState, 'connected');
    t.check('nothing playing: friendly empty state', t.indicator._emptyItem.visible);
    await t.screenshot('popup-empty');
    await t.closePopup();
    t.check('closing the popup stops the level meters', await t.engineWatchers(), 0);
}

async function testLongList(t) {
    await t.startEngine('--many');
    await t.openPopup();
    t.check('12 apps make a list that scrolls', t.indicator._listOverflows());
    await t.screenshot('popup-long-list');
    const before = JSON.stringify(t.mixer.apps.map(app => [app.key, app.volume]));
    await t.moveTo(t.indicator._scrollView);
    await t.touchpadScroll(20, 5);
    const offset = Math.round(t.indicator._listAdjustment.value);
    t.check(`in a long list the wheel scrolls the list (${offset} px)`, offset > 0);
    t.check('and changes no volume',
        JSON.stringify(t.mixer.apps.map(app => [app.key, app.volume])), before);
    await t.closePopup();

    await t.move(640, 760);
    t.indicator.menu.open();
    await sleep(500);
    t.check('the list starts at the top again when the popup reopens',
        Math.round(t.indicator._listAdjustment.value), 0);
    const expected = ['Output',
        ...t.indicator._streamSection.box.get_children().map(row => row._name)];
    const visited = [];
    let allInView = true;
    for (let i = 0; i < expected.length; i++) {
        await t.keys('Down');
        const focused = global.stage.key_focus;
        visited.push(focused?._name ?? '?');
        if (i === 0)
            continue;
        const [, rowY] = focused.get_transformed_position();
        const [, viewY] = t.indicator._scrollView.get_transformed_position();
        allInView &&= rowY >= viewY - 1 &&
            rowY + focused.height <= viewY + t.indicator._scrollView.height + 1;
    }
    t.check('Down walks through every app in the order shown', visited, expected);
    t.check('and the list follows, so the focused app is always in view', allInView);
    await t.closePopup();
}

async function testAccessibility(t) {
    await t.startEngine();
    await t.openPopup();
    const row = t.row('Rhythmbox');
    const describe = actor => {
        const accessible = actor.get_accessible();
        // The properties, not get_name(): Atk.Action has a get_name() as well.
        return [Atk.role_get_name(accessible.accessible_role), accessible.accessible_name];
    };
    t.check('screen reader: an app row is a menu item named with its volume',
        describe(row), ['menu item', 'Rhythmbox, 90%']);
    t.check('screen reader: a muted app says so',
        describe(t.row('Calls')), ['menu item', 'Calls, 100%, muted']);
    t.check('screen reader: the slider is a slider named after the app',
        describe(row._slider), ['slider', 'Rhythmbox']);
    t.check('screen reader: the mute button is named after what it does',
        describe(row._muteButton)[1], 'Mute Rhythmbox');
    t.check('screen reader: so is an unmute button',
        describe(t.row('Calls')._muteButton)[1], 'Unmute Calls');
    t.check('screen reader: the settings button has a name',
        describe(t.indicator._prefsButton)[1], 'SoundMix Settings');
    t.check('screen reader: the top-bar icon has a name',
        describe(t.indicator)[1], 'SoundMix');
    await t.keys('Down', 'Down', 'Down');
    await t.keys(t.moreKey);
    t.check('screen reader: the name follows a keyboard change',
        describe(row)[1], 'Rhythmbox, 95%');
    t.check('screen reader: the focused row reports focus',
        row.get_accessible().ref_state_set().contains_state(Atk.StateType.FOCUSED));
    await t.closePopup();
}

async function testWithoutEngine(t) {
    await t.stopEngine();
    await t.openPopup();
    t.check('without the engine the popup still opens', t.indicator.menu.isOpen);
    t.check('without the engine the output is the shell mixer\'s',
        t.mixer.output !== null);
    const before = Math.round(t.mixer.output.volume * 100);
    await t.moveTo(t.indicator._outputRow._slider, 0.5);
    await t.click();
    const after = Math.round(t.mixer.output.volume * 100);
    t.check(`without the engine the output slider still works (${before}% to ${after}%)`,
        after >= 45 && after <= 55);
    await t.closePopup();
}

// The engine's meters listen to the speakers. That must not light GNOME's
// microphone icon, and a real recording still must.
async function testMicrophoneIcon(t) {
    if (!GLib.find_program_in_path('parec')) {
        t.lines.push('ok - microphone icon # SKIP parec is not installed');
        return;
    }
    const micIcon = Main.panel.statusArea.quickSettings._volumeInput;
    const control = micIcon._input._control;
    const record = (...args) => Gio.Subprocess.new(['parec', ...args],
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    const settle = () => sleep(1200);
    // What the real engine does by itself: list the streams it opened.
    const listMeters = async listed => {
        const indexes = listed
            ? control.get_source_outputs()
                .filter(stream => stream.get_application_id() === 'io.github.djshiye.SoundMix')
                .map(stream => stream.index)
            : [];
        await t.setMeterStreams(indexes);
        await settle();
        return indexes.length;
    };

    await t.startEngine();
    t.check('microphone icon is off when nothing records', micIcon.visible, false);

    const meter = record('--device=speakers.monitor', '--client-name=SoundMix',
        '--stream-name=Peak detect', '--property=application.id=io.github.djshiye.SoundMix');
    await settle();
    t.check('a level meter on its own does not light the microphone icon',
        micIcon.visible, false);

    // The case the extension's fix exists for: a volume tool that GNOME
    // itself ignores keeps the microphone open for its own level bar.
    const volumeTool = record('--device=microphone', '--client-name=Volume Control',
        '--property=application.id=org.PulseAudio.pavucontrol');
    await settle();
    t.check('next to an open volume tool, a stream that only calls itself a SoundMix meter lights it',
        micIcon.visible, true);
    t.check('the engine lists that stream as one of its meters', await listMeters(true), 1);
    t.check('and now the icon is off: the engine\'s word counts, not the name',
        micIcon.visible, false);

    Main.extensionManager.disableExtension(TARGET);
    await settle();
    t.check('without the extension\'s fix, GNOME does light it in that case',
        micIcon.visible, true);
    Main.extensionManager.enableExtension(TARGET);
    await until(() => !!t.indicator);
    await until(() => t.mixer.engineState === 'connected');
    await settle();
    t.check('off again once the extension is back on', micIcon.visible, false);

    await listMeters(false);
    t.check('the engine drops it from its list: the icon is back', micIcon.visible, true);

    // A meter shows up a moment before the engine can list it. Right after
    // the popup asks for levels it gets a short benefit of the doubt, so the
    // icon does not blink on every open.
    t.mixer.watchLevels(true);
    micIcon._input._maybeShowInput();
    t.check('just after levels are asked for, an unlisted meter is given a moment',
        micIcon.visible, false);
    await settle();
    t.check('but only a moment: still unlisted, the icon is on', micIcon.visible, true);
    t.mixer.watchLevels(false);
    await listMeters(true);
    t.check('listed again: off', micIcon.visible, false);

    volumeTool.force_exit();
    await settle();

    const recorder = record('--device=microphone');
    await settle();
    t.check('a real recording lights the microphone icon, meters or not',
        micIcon.visible, true);
    recorder.force_exit();
    await settle();
    t.check('and the icon goes off when that recording ends', micIcon.visible, false);

    meter.force_exit();
    await settle();
    await t.setMeterStreams([]);
    t.check('everything stopped: icon off', micIcon.visible, false);
}

async function testSettings(t) {
    const settings = t.indicator._settings;
    await t.leaveOverview();
    const windows = () => global.get_window_actors()
        .filter(actor => actor.meta_window.get_wm_class()?.includes('Extensions'));
    Main.extensionManager.openExtensionPrefs(TARGET, '', {});
    t.check('the settings window opens', await until(() => windows().length === 1, 15000));
    await sleep(1500);
    await t.screenshot('settings');

    // Focus starts on the first switch; the shortcut row is four rows on.
    await t.keys('Tab', 'Tab', 'Tab', 'Tab', 'Return');
    t.check('choosing the shortcut row asks for a new shortcut',
        await until(() => windows().length === 2, 3000));
    await sleep(500);
    await t.screenshot('settings-shortcut');
    await t.keys('a');
    t.check('a plain key is refused, the old shortcut stays',
        settings.get_strv('toggle-popup'), ['<Super><Shift>a']);
    await t.chord(['Control_L', 'Alt_L'], 'm');
    await until(() => windows().length === 1, 3000);
    t.check('Ctrl+Alt+M becomes the shortcut',
        settings.get_strv('toggle-popup'), ['<Control><Alt>m']);
    await sleep(300);
    await t.chord(['Control_L', 'Alt_L'], 'm');
    t.check('and it opens the popup straight away', t.indicator.menu.isOpen);
    await t.closePopup();

    await t.keys('Return');
    await until(() => windows().length === 2, 3000);
    await sleep(400);
    await t.keys('BackSpace');
    await until(() => windows().length === 1, 3000);
    t.check('Backspace turns the shortcut off', settings.get_strv('toggle-popup'), []);
    settings.reset('toggle-popup');

    for (const actor of windows())
        actor.meta_window.delete(global.display.get_current_time_roundtrip());
    await until(() => windows().length === 0, 3000);
}

async function testLifecycle(t) {
    await t.startEngine();
    await t.openPopup();
    await t.closePopup();
    const manager = Main.extensionManager;
    for (let cycle = 0; cycle < 3; cycle++) {
        manager.disableExtension(TARGET);
        await sleep(400);
        manager.enableExtension(TARGET);
        await until(() => !!t.indicator);
        await sleep(400);
    }
    t.check('survives 3 disable/enable cycles', !!t.indicator);
    await t.openPopup();
    t.check('and still works afterwards', t.indicator._rows.size, 4);
    manager.disableExtension(TARGET);
    await sleep(600);
    t.check('disabling removes the top-bar icon', t.indicator === undefined);
    t.check('disabling with the popup open stops the level meters',
        await t.engineWatchers(), 0);
    manager.enableExtension(TARGET);
    await until(() => !!t.indicator);
}

// A second pass with no checks: it only takes the pictures for the docs.
async function takeShots(t) {
    await t.startEngine();
    await t.openPopup();
    await t.move(640, 760);
    await t.screenshot(GLib.getenv('SOUNDMIX_TEST_SHOT_NAME') || 'popup');
    await t.closePopup();
}

// -- against the real engine --------------------------------------------------
//
// tests/integration/run.sh runs this one on its own. Nothing here is a
// stand-in: the engine is the real one on the session bus, three apps are
// really playing, and every result is read back from the audio server with
// pactl. Expected at the start: "SoundMix IT One" at 100%, "SoundMix IT Two"
// at 50% and muted, "SoundMix IT Three" at 80%.

function commandOutput(argv) {
    return new Promise((resolve, reject) => {
        const process = Gio.Subprocess.new(argv,
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        process.communicate_utf8_async(null, null, (_process, result) => {
            try {
                resolve(process.communicate_utf8_finish(result)[1]);
            } catch (e) {
                reject(e);
            }
        });
    });
}

/** What the audio server itself says about an app's stream: [percent, muted]. */
async function serverSays(appName) {
    const inputs = JSON.parse(await commandOutput(['pactl', '--format=json', 'list', 'sink-inputs']));
    const input = inputs.find(candidate => candidate.properties?.['application.name'] === appName);
    if (!input)
        return null;
    const [channel] = Object.values(input.volume);
    return [parseInt(channel.value_percent), input.mute];
}

async function serverSettles(appName, test, timeoutMs = 3000) {
    let last = null;
    for (let waited = 0; waited < timeoutMs; waited += 200) {
        last = await serverSays(appName);
        if (last && test(last))
            break;
        await sleep(200);
    }
    return last;
}

async function testIntegration(t) {
    const ONE = 'SoundMix IT One', TWO = 'SoundMix IT Two', THREE = 'SoundMix IT Three';
    const micIcon = Main.panel.statusArea.quickSettings._volumeInput;

    t.check('the extension finds the real engine',
        await until(() => t.mixer.engineState === 'connected', 15000));
    t.check('the audio server has the three test apps',
        [await serverSays(ONE), await serverSays(TWO), await serverSays(THREE)],
        [[100, false], [50, true], [80, false]]);

    await t.openPopup();
    await until(() => t.indicator._rows.size >= 3, 5000);
    t.check('the popup shows one row for each of them',
        [...t.indicator._rows.values()].map(row => row._name)
            .filter(name => name.startsWith('SoundMix IT')).sort(),
        [ONE, THREE, TWO]);
    t.check('with the volumes and mutes the audio server has',
        [t.shown(ONE), t.shown(TWO), t.shown(THREE)], [[100, false], [50, true], [80, false]]);

    t.check('level meters move for a playing app',
        await until(() => t.row(ONE)._meter.visible && t.row(ONE)._meterFill.scale_x > 0.01, 6000));
    t.check('the engine lists the meters it opened',
        await until(() => t.mixer.meterStreams.length >= 1, 3000));
    await sleep(600);
    t.check('and GNOME\'s microphone icon stays off while they run', micIcon.visible, false);
    await t.screenshot('integration-popup');

    await t.moveTo(t.row(ONE)._slider, 0.25);
    await t.click();
    const one = await serverSettles(ONE, ([volume]) => volume < 90);
    t.check(`a click on the slider reaches the audio server (${one?.[0]}%)`,
        !!one && one[0] >= 21 && one[0] <= 29);
    t.check('and the row shows what the server has',
        await until(() => t.shown(ONE)[0] === one?.[0], 2000));

    await t.moveTo(t.row(THREE)._muteButton);
    await t.click();
    t.check('a click on mute reaches the audio server',
        await serverSettles(THREE, ([, muted]) => muted), [80, true]);
    await t.click();
    t.check('and so does unmute',
        await serverSettles(THREE, ([, muted]) => !muted), [80, false]);

    await t.moveTo(t.row(TWO), 0.3);
    await t.wheel('UP', 3);
    t.check('three wheel notches on a row are +6% on the audio server',
        await serverSettles(TWO, ([volume]) => volume === 56), [56, true]);

    // Something outside SoundMix changes a volume: the popup must follow.
    const inputs = JSON.parse(await commandOutput(['pactl', '--format=json', 'list', 'sink-inputs']));
    const three = inputs.find(input => input.properties?.['application.name'] === THREE);
    await commandOutput(['pactl', 'set-sink-input-volume', `${three.index}`, '65%']);
    t.check('a change made elsewhere shows up in the open popup',
        await until(() => t.shown(THREE)[0] === 65, 3000));

    await t.closePopup();
    t.check('closing the popup closes the engine\'s meters',
        await until(() => t.mixer.meterStreams.length === 0, 4000));
}

// Timing problems found in the December 2026 bug hunt. Each check failed
// before its fix.
async function testRaces(t) {
    // Changes the engine makes while the popup is still reading its first
    // snapshot must not be lost.
    await t.startEngine('--churn');
    await t.openPopup();
    const names = [...t.indicator._rows.values()].map(row => row._name).sort();
    t.check('an app that starts while the popup connects gets a row',
        names.includes('Lollypop'));
    t.check('an app that ends while the popup connects loses its row',
        !names.includes('Celluloid'));

    // Two quick presses of mute, faster than the engine answers, are a mute
    // and an unmute, not two mutes.
    const before = t.actual('Rhythmbox')[1];
    t.row('Rhythmbox').emit('mute-toggled');
    t.row('Rhythmbox').emit('mute-toggled');
    await sleep(800);
    t.check('two quick mute presses leave the app as it was',
        t.actual('Rhythmbox')[1], before);
    t.check('two quick mute presses: the row agrees',
        t.shown('Rhythmbox')[1], before);

    // One volume step on an app with two streams updates the list once per
    // burst of changes, not once per stream.
    let syncs = 0;
    const indicator = t.indicator;
    const realSync = indicator._syncApps;
    indicator._syncApps = function (...args) {
        syncs++;
        return realSync.apply(this, args);
    };
    t.mixer.setAppVolume('org.gnome.Epiphany', 0.5);
    await sleep(800);
    delete indicator._syncApps;
    t.lines.push(`# one volume step on a two-stream app: ${syncs} list updates`);
    t.check('one volume step: at most 2 list updates', syncs <= 2);

    // An update from the engine while the user holds the slider still must
    // not move the knob away from the pointer.
    const slider = t.row('Web')._slider;
    await t.moveTo(slider, 0.3);
    t.pressButton();
    await sleep(100);
    await t.moveTo(slider, 0.6);
    await sleep(600); // longer than the popup holds its own value
    const held = slider.value;
    await t.engineSetVolume(45, 0.95);
    await sleep(300);
    await t.engineSetVolume(45, 0.95);
    await sleep(300);
    t.check(`the knob stays under the pointer during a drag (${held.toFixed(2)} → ` +
        `${slider.value.toFixed(2)})`, Math.abs(slider.value - held) < 0.02);
    t.releaseButton();
    await sleep(400);
    t.check('after the drag the knob shows the volume',
        Math.abs(slider.value - t.row('Web')._volume) < 0.01);
    await t.closePopup();
}

// The engine can be up before there is any output device (right after login),
// and the output can go away while the popup is open.
async function testNoOutput(t) {
    await t.startEngine('--no-output');
    t.check('no output yet: the engine is used all the same', t.mixer.engineState, 'connected');
    await t.openPopup();
    t.check('no output yet: the apps are there', t.indicator._rows.size, 4);
    t.check('no output yet: the output row is the shell mixer\'s, not the engine\'s',
        t.indicator._outputRow._subtitleLabel.text !== 'Headphones');
    await t.screenshot('popup-no-output');
    await t.mockControl('PlugOutput', new GLib.Variant('(b)', [true]));
    t.check('an output that is plugged in shows up',
        await until(() => t.indicator._outputRow._subtitleLabel.text === 'Headphones', 2000));
    await t.mockControl('PlugOutput', new GLib.Variant('(b)', [false]));
    t.check('an output that is unplugged does not stay on screen',
        await until(() => t.indicator._outputRow._subtitleLabel.text !== 'Headphones', 2000));
    await t.closePopup();
}

// When the app that has the keyboard stops, the keyboard moves to its
// neighbour instead of getting lost.
async function testFocusAfterAppEnds(t) {
    await t.startEngine();
    await t.move(640, 700);
    t.indicator.menu.open();
    await sleep(600);
    // Output, Calls, Rhythmbox, Web, Celluloid.
    await t.keys('Down', 'Down', 'Down');
    t.check('Rhythmbox has the keyboard', global.stage.key_focus?._name, 'Rhythmbox');
    await t.mockControl('EndStream', new GLib.Variant('(u)', [42]));
    await until(() => t.indicator._rows.size === 3, 2000);
    await sleep(200);
    t.check('after it ends, the app that took its place has it',
        global.stage.key_focus?._name, 'Web');
    await t.keys(t.lessKey);
    t.check('and keys work on it at once', t.actual('Web'), [67, false]);
    await t.closePopup();
}

// Audius is a separate app. With it installed the popup has a button that opens
// it; without it nothing in the popup mentions it.
/** Runs `pactl` with `args` and returns what it printed. */
function pactl(...args) {
    return new Promise((resolve, reject) => {
        const process = Gio.Subprocess.new(['pactl', ...args], Gio.SubprocessFlags.STDOUT_PIPE);
        process.communicate_utf8_async(null, null, (_p, result) => {
            try {
                resolve(process.communicate_utf8_finish(result)[1].trim());
            } catch (e) {
                reject(e);
            }
        });
    });
}

// Choosing the output, against a real audio server.
async function testDevicePicker(t) {
    const picker = () => t.indicator._devicePicker;
    const items = () => [...picker()._items.values()];
    const names = () => items().map(item => item.label.text);
    const item = name => items().find(candidate => candidate.label.text === name);
    const checked = () => items().filter(candidate =>
        candidate._ornament === PopupMenu.Ornament.CHECK).map(candidate => candidate.label.text);
    const plug = (name, description) => pactl('load-module', 'module-null-sink',
        `sink_name=${name}`, `sink_properties=device.description=${description}`);

    await t.startEngine();
    await pactl('set-default-sink', 'speakers');
    await t.openPopup();
    t.check('one output: there is nothing to choose', picker().visible, false);
    t.check('and the output row names it', t.indicator._outputRow._subtitleLabel.text, 'Headphones');

    const hdmi = await plug('hdmi', 'HDMI');
    t.check('a second output that is plugged in brings the picker',
        await until(() => picker().visible));
    t.check('it says where the sound goes now', picker().label.text, 'Speakers');
    t.check('which the row above does not repeat', t.indicator._outputRow._subtitleLabel.text, '');
    t.check('the list starts closed', picker().menu.isOpen, false);
    await t.screenshot('popup-outputs-closed');
    await t.closePopup();

    // The way it is for a real user: every output was there before the extension.
    await t.toggleExtension();
    await t.openPopup();
    t.check('outputs from before the extension started are listed',
        await until(() => names().sort().join() === 'HDMI,Speakers'));
    t.check('screen reader: the picker says what it is',
        picker().get_accessible().accessible_name, 'Sound output: Speakers');

    await t.moveTo(picker());
    await t.click();
    t.check('a click opens the list', picker().menu.isOpen);
    t.check('with a check mark at the output in use', checked(), ['Speakers']);
    t.check('which the line above the list does not name again', picker().label.text, 'Sound output');
    await t.screenshot('popup-outputs');
    await t.moveTo(item('HDMI'));
    await t.click();
    t.check('a click on an output moves the sound there',
        await until(() => picker().label.text === 'HDMI'));
    t.check('the audio server agrees', await pactl('get-default-sink'), 'hdmi');
    t.check('the check mark moved too', checked(), ['HDMI']);
    t.check('the list closes and the popup stays',
        [picker().menu.isOpen, t.indicator.menu.isOpen], [false, true]);
    await t.closePopup();

    await t.openPopup();
    await t.keys('Down');
    for (let i = 0; i < 4 && !picker().has_key_focus(); i++)
        await t.keys('Down');
    t.check('keyboard: the arrows reach the picker', picker().has_key_focus());
    await t.keys('Return');
    t.check('keyboard: Enter opens the list', picker().menu.isOpen);
    for (let i = 0; i < 4 && !item('Speakers').has_key_focus(); i++)
        await t.keys('Down');
    await t.keys('Return');
    t.check('keyboard: Enter on an output chooses it',
        await until(() => picker().label.text === 'Speakers'));
    t.check('keyboard: the audio server agrees', await pactl('get-default-sink'), 'speakers');
    t.check('keyboard: the focus is back on the picker', picker().has_key_focus());

    const long = 'A_very_long_output_name_that_no_popup_has_room_for_on_a_single_line_at_all';
    const usb = await plug('usb', long);
    await until(() => names().length === 3);
    await pactl('set-default-sink', 'usb');
    t.check('a change made elsewhere shows up', await until(() => picker().label.text === long));
    await t.keys('Return');
    t.check('a long name stays inside the popup',
        picker().width <= t.indicator.menu.box.width);
    await t.screenshot('popup-outputs-long');
    for (let i = 0; i < 4 && !item(long).has_key_focus(); i++)
        await t.keys('Down');
    t.check('the keyboard is on the output that is about to go', item(long).has_key_focus());
    await pactl('unload-module', usb);
    t.check('an output that is unplugged leaves the open list',
        await until(() => names().length === 2 && !names().includes(long)));
    t.check('and the keyboard goes back to the picker', picker().has_key_focus());
    t.check('the sound moved to one that is left', await until(() => checked().length === 1));

    await pactl('unload-module', hdmi);
    t.check('with one output left the picker goes away', await until(() => !picker().visible));
    await t.closePopup();
}

async function testAudius(t) {
    const button = () => t.indicator._audiusButton;
    const applications = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications']);
    const entry = GLib.build_filenamev([applications, 'io.github.djshiye.Audius.desktop']);
    // The other two apps the popup has buttons for, so that the row is at its fullest.
    const others = ['io.github.djshiye.SoundMix.desktop', 'gnome-sound-panel.desktop'];
    const opened = GLib.build_filenamev([GLib.get_home_dir(), 'audius-opened']);
    const installed = () =>
        Shell.AppSystem.get_default().lookup_app('io.github.djshiye.Audius.desktop') !== null;

    const hdmi = await pactl('load-module', 'module-null-sink', 'sink_name=hdmi',
        'sink_properties=device.description=HDMI');
    await t.startEngine();
    await t.openPopup();
    t.check('without Audius there is no button for it', button().visible, false);
    t.check('but there is a choice of outputs',
        await until(() => t.indicator._devicePicker.visible));
    await t.closePopup();

    GLib.mkdir_with_parents(applications, 0o755);
    GLib.file_set_contents(entry,
        `[Desktop Entry]\nType=Application\nName=Audius\nExec=touch ${opened}\n`);
    for (const id of others) {
        GLib.file_set_contents(GLib.build_filenamev([applications, id]),
            '[Desktop Entry]\nType=Application\nName=Test\nExec=true\n');
    }
    const lookup = id => Shell.AppSystem.get_default().lookup_app(id) !== null;
    t.check('the shell notices that Audius was installed',
        await until(() => installed() && others.every(lookup), 15000));
    await t.openPopup();
    t.check('with Audius installed its button is there', button().visible);
    t.check('instead of the choice of outputs', t.indicator._devicePicker.visible, false);
    t.check('and the output row names the output again',
        t.indicator._outputRow._subtitleLabel.text, 'Headphones');
    const [x] = button().get_transformed_position();
    const [menuX] = t.indicator.menu.box.get_transformed_position();
    const fits = [button(), t.indicator._mixerButton, t.indicator._soundSettingsButton,
        t.indicator._prefsButton].every(actor => {
        const [left] = actor.get_transformed_position();
        return actor.visible && left >= menuX &&
            left + actor.width <= menuX + t.indicator.menu.box.width &&
            // Narrower than it wants to be means that its text is cut off.
            actor.width >= actor.get_preferred_width(-1)[1] - 0.5;
    });
    t.check(`and every button at the bottom fits in full (Audius at ${Math.round(x - menuX)} px)`, fits);
    t.check('screen reader: the button is named after what it does',
        button().get_accessible().accessible_name, 'Open Audius');
    await t.screenshot('popup-audius');
    await t.moveTo(button());
    await t.click();
    t.check('a click on it opens Audius',
        await until(() => GLib.file_test(opened, GLib.FileTest.EXISTS)));
    t.check('and closes the popup', t.indicator.menu.isOpen, false);

    GLib.unlink(entry);
    others.forEach(id => GLib.unlink(GLib.build_filenamev([applications, id])));
    t.check('the shell notices that Audius was removed', await until(() => !installed(), 15000));
    await t.openPopup();
    t.check('once it is removed the button is gone again', button().visible, false);
    t.check('and the choice of outputs is back', t.indicator._devicePicker.visible);
    await t.closePopup();
    await pactl('unload-module', hdmi);
}

const AUDIUS = 'io.github.djshiye.Audius';

/** Calls Audius, or its stand-in, and returns the unpacked answer. */
function callAudius(iface, method, parameters = null) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(AUDIUS, '/io/github/djshiye/Audius', iface, method, parameters,
            null, Gio.DBusCallFlags.NO_AUTO_START, 3000, null, (connection, result) => {
                try {
                    resolve(connection.call_finish(result).recursiveUnpack());
                } catch (e) {
                    reject(e);
                }
            });
    });
}

const audiusRuns = () => new Promise(resolve => {
    Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
        'org.freedesktop.DBus', 'NameHasOwner', new GLib.Variant('(s)', [AUDIUS]), null,
        Gio.DBusCallFlags.NONE, 3000, null, (connection, result) =>
            resolve(connection.call_finish(result).deepUnpack()[0]));
});

/** Puts an Audius on this session, the way its package does. Returns how to remove it. */
async function installAudius(command) {
    const data = GLib.get_user_data_dir();
    const files = {
        [`${data}/applications/${AUDIUS}.desktop`]:
            '[Desktop Entry]\nType=Application\nName=Audius\nExec=true\n',
        [`${data}/dbus-1/services/${AUDIUS}.service`]:
            `[D-BUS Service]\nName=${AUDIUS}\nExec=${command}\n`,
    };
    for (const [path, text] of Object.entries(files)) {
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        GLib.file_set_contents(path, text);
    }
    const reload = () => new Promise(resolve => Gio.DBus.session.call('org.freedesktop.DBus',
        '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ReloadConfig', null, null,
        Gio.DBusCallFlags.NONE, 3000, null, resolve));
    const installed = () => Shell.AppSystem.get_default().lookup_app(`${AUDIUS}.desktop`) !== null;
    await reload();
    await until(installed, 15000);
    return async () => {
        Object.keys(files).forEach(path => GLib.unlink(path));
        await reload();
        await until(() => !installed(), 15000);
    };
}

const mockAudius = (...args) => ['/usr/bin/env', 'gjs', '-m',
    GLib.build_filenamev([GLib.getenv('SOUNDMIX_REPO'), 'tools', 'mock-audius.js']),
    ...args].join(' ');

// Audius's presets and volumes in the popup, against the stand-in for Audius.
async function testAudiusControls(t) {
    const picker = () => t.indicator._presetPicker;
    const row = name => t.indicator._audiusRows.get(name);
    const level = name => row(name)._percentLabel.text;
    const note = name => row(name)._subtitleLabel.text;
    const control = (method, parameters) =>
        callAudius(`${AUDIUS}.MockControl`, method, parameters);
    const calls = async () => (await control('Calls'))[0];
    const knob = name => control('TurnKnob', new GLib.Variant('(s)', [name]));
    const choose = async name => {
        await t.moveTo(picker());
        await t.click();
        await t.moveTo([...picker()._items.values()].find(item => item.label.text === name));
        await t.click();
    };

    await t.startEngine();
    const remove = await installAudius(mockAudius());
    t.check('Audius is not started before the popup opens', await audiusRuns(), false);
    await t.openPopup();
    t.check('opening the popup starts it and shows its presets',
        await until(() => picker().visible));
    t.check('the preset in use is named', picker().label.text, 'Headphones + Mic');
    t.check('screen reader: the presets say what they are',
        picker().get_accessible().accessible_name, 'Listen on: Headphones + Mic');
    t.check('the headphones are on: they have a volume', [row('phones').visible, level('phones')],
        [true, '−20 dB']);
    t.check('the speakers are off: they have none', row('speakers').visible, false);
    t.check('the button that opens Audius stays', t.indicator._audiusButton.visible);
    t.check('opening the popup asked Audius for nothing', await calls(), []);
    t.check('the sliders line up with the others',
        Math.round(row('phones')._slider.width), Math.round(t.indicator._outputRow._slider.width));
    await t.screenshot('popup-audius-controls');

    await choose('Speakers');
    t.check('a click on a preset is passed on', await calls(), ['SetPreset speakers']);
    t.check('the popup follows: speakers on, headphones off',
        await until(() => row('speakers').visible && !row('phones').visible));
    t.check('at the quiet start that Audius chose', level('speakers'), '−40 dB');

    // Dragging a certain volume: heard at once, and it ends where it was let go.
    // The highest volume allowed is −10 dB, so the middle is −40 and 75% is −25.
    await t.moveTo(row('speakers')._slider, 0.5);
    t.pressButton();
    await sleep(100);
    await t.moveTo(row('speakers')._slider, 0.75);
    const during = await calls();
    t.releaseButton();
    await sleep(300);
    t.check('a drag is heard while it lasts', during.length > 0 &&
        during.every(call => call.endsWith(' false')));
    const [last] = (await calls()).slice(-1);
    const db = Number(last?.split(' ')[2]);
    t.check(`and ends at the level it was let go at (${db})`, Math.abs(db + 25) <= 2);
    t.check('the popup says so', level('speakers'), `−${Math.abs(db)} dB`);

    await t.moveTo(row('speakers'), 0.5, 0.2);
    await t.wheel('DOWN', 5);
    t.check('five steps of the wheel are one call', (await calls()).length, 1);

    // The knob was turned.
    await choose('Headphones + Mic');
    await until(() => row('phones').visible);
    await calls();
    await sleep(1100);
    await knob('phones');
    t.check('an uncertain volume is not shown as if it were known',
        await until(() => level('phones') === '?'));
    t.check('but what Audius set last is', note('phones'), 'Last set: −20 dB');
    t.check('screen reader: it says so too', row('phones').get_accessible().accessible_name,
        'Headphones, Last set: −20 dB');
    await t.screenshot('popup-audius-uncertain');
    await t.moveTo(row('phones'), 0.5, 0.2);
    await t.wheel('UP', 3);
    t.check('the wheel alone does not set it', await calls(), []);
    t.check('it asks for Enter first', note('phones'), 'Press Enter to set');
    row('phones').grab_key_focus();
    await t.keys(t.lessKey, t.lessKey, t.lessKey);
    t.check('and neither do the arrow keys', await calls(), []);
    const picked = level('phones');
    await t.keys('Return');
    const entered = await calls();
    t.check('Enter sets it, faded in from quiet', entered.length === 1 &&
        entered[0].endsWith(' true') && picked === `−${Math.abs(Number(entered[0].split(' ')[2]))} dB`);
    await sleep(1100);
    t.check('and then it is certain', [level('phones'), note('phones')], [picked, '']);

    await knob('phones');
    await until(() => level('phones') === '?');
    await t.moveTo(row('phones')._slider, 0.3);
    t.pressButton();
    await sleep(100);
    await t.moveTo(row('phones')._slider, 0.5);
    t.check('a drag from an uncertain volume waits until it ends', await calls(), []);
    t.releaseButton();
    await sleep(300);
    t.check('and is then one call, faded in from quiet',
        (await calls()).map(call => call.endsWith(' true')), [true]);

    // An idle Audius leaves. The popup stays as it is and starts it when needed.
    await control('Leave');
    await until(async () => !await audiusRuns());
    await sleep(500);
    t.check('Audius left: its controls stay', [picker().visible, row('phones').visible], [true, true]);
    t.check('and nothing starts it again by itself', await audiusRuns(), false);
    await choose('Speakers');
    t.check('the next click starts it and does what was asked',
        await until(() => row('speakers').visible));
    t.check('once', await calls(), ['SetPreset speakers']);
    await t.closePopup();
    await control('Leave');
    await remove();

    for (const [what, option] of [['no Babyface', '--disconnected'], ['another version', '--api=2']]) {
        const removeThis = await installAudius(mockAudius(option));
        await t.openPopup();
        await until(audiusRuns);
        await sleep(300);
        t.check(`${what}: only the button is there`,
            [t.indicator._audiusButton.visible, picker().visible, row('phones').visible],
            [true, false, false]);
        await t.closePopup();
        await control('Leave');
        await removeThis();
    }
    await t.openPopup();
    t.check('without Audius nothing of it is left',
        [t.indicator._audiusButton.visible, picker().visible], [false, false]);
    await t.closePopup();
}

// The same controls against the real Audius with its demo Babyface. Runs only when
// asked for: SOUNDMIX_TEST_AUDIUS=/path/to/audius-run SOUNDMIX_TEST_ONLY=testRealAudius
async function testRealAudius(t) {
    const picker = () => t.indicator._presetPicker;
    const row = name => t.indicator._audiusRows.get(name);
    const read = async name => (await callAudius('org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', [`${AUDIUS}.Listen1`, name])))[0];
    const choose = async name => {
        await t.moveTo(picker());
        await t.click();
        await t.moveTo([...picker()._items.values()].find(item => item.label.text === name));
        await t.click();
    };
    await t.startEngine();
    const remove = await installAudius(
        `${GLib.getenv('SOUNDMIX_TEST_AUDIUS')} --demo --gapplication-service`);
    await t.openPopup();
    t.check('real Audius: its presets are there', await until(() => picker().visible, 10000));
    const before = await read('Preset');
    t.check('real Audius: opening the popup changed nothing', before, t.indicator._audius.state.preset);

    await choose('Speakers');
    t.check('real Audius: it switched', await until(async () => await read('Preset') === 'speakers'));
    t.check('real Audius: the popup followed',
        await until(() => row('speakers').visible && !row('phones').visible));
    await choose('Headphones + Mic');
    await until(() => row('phones').visible);
    t.lines.push(`# headphones: ${JSON.stringify((await read('Outputs')).phones)}`);
    await t.screenshot('popup-real-audius');
    await t.moveTo(row('phones')._slider, 0.3);
    t.pressButton();
    await sleep(100);
    await t.moveTo(row('phones')._slider, 0.5);
    t.releaseButton();
    await sleep(1500);
    const {volume, certain} = (await read('Outputs')).phones;
    t.check(`real Audius: a drag set the volume (${volume} dB)`,
        certain && `−${Math.abs(Math.round(volume))} dB` === row('phones')._percentLabel.text);
    await t.closePopup();
    await remove();
}

const SUITES = [testPointer, testKeyboard, testTopBarIcon, testEngineStates, testLongList,
    testAccessibility, testWithoutEngine, testMicrophoneIcon, testSettings, testLifecycle, testRaces,
    testNoOutput, testFocusAfterAppEnds, testDevicePicker, testAudius,
    testAudiusControls];

// Disabling the extension under test makes the shell restart every extension
// loaded after it, this one included. The checks must still run only once.
let started = false;

export default class SoundMixTestDriver extends Extension {
    enable() {
        if (started)
            return;
        started = true;
        this._run().catch(logError);
    }

    disable() {
    }

    async _run() {
        const report = GLib.getenv('SOUNDMIX_TEST_REPORT');
        if (!report)
            return;

        let t = {lines: [], failed: 0, stopEngine: async () => {}};
        try {
            t = new Driver();
            if (Main.layoutManager._startingUp) {
                await new Promise(resolve => {
                    const id = Main.layoutManager.connect('startup-complete', () => {
                        Main.layoutManager.disconnect(id);
                        resolve();
                    });
                });
            }
            await until(() => !!t.indicator, 15000);
            await sleep(1500);
            if (!t.indicator)
                throw new Error('the SoundMix extension did not load');
            await t.warmUp();

            const only = GLib.getenv('SOUNDMIX_TEST_ONLY');
            let suites = SUITES.filter(suite => !only || suite.name === only);
            if (only === 'shots')
                suites = [takeShots];
            else if (only === 'testIntegration')
                suites = [testIntegration];
            else if (only === 'testRealAudius')
                suites = [testRealAudius];
            for (const suite of suites) {
                try {
                    await suite(t);
                } catch (e) {
                    t.failed++;
                    t.lines.push(`not ok - ${suite.name} stopped: ${e.message}\n${e.stack}`);
                    if (t.indicator?.menu.isOpen)
                        t.indicator.menu.close();
                    await sleep(500);
                }
            }
        } catch (e) {
            t.failed++;
            t.lines.push(`not ok - test driver: ${e.message}\n${e.stack}`);
        }
        await t.stopEngine().catch(() => {});
        t.lines.push(`# ${t.lines.length} checks, ${t.failed} failed`);
        GLib.file_set_contents(report, `${t.lines.join('\n')}\n`);
    }
}
