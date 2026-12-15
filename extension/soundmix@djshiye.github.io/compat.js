// SPDX-License-Identifier: Apache-2.0
//
// The few places where GNOME Shell 46 and GNOME Shell 50/51 need different
// code. Newer shells handle input with Clutter controllers and gestures and
// have dropped St's `vertical` property; older ones only have event signals.
// Everything is feature-detected, so there are no version numbers here.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

let WheelFreeSlider = null;

/**
 * A shell Slider that leaves the mouse wheel alone, so the row around it can
 * decide whether a scroll changes the volume or scrolls a long list.
 */
export function createSlider(value) {
    if (WheelFreeSlider === null) {
        try {
            // Shells up to 50 handle the wheel in this virtual function.
            WheelFreeSlider = GObject.registerClass(
                class SoundMixSlider extends Slider {
                    vfunc_scroll_event() {
                        return Clutter.EVENT_PROPAGATE;
                    }
                });
        } catch {
            WheelFreeSlider = Slider;
        }
    }

    const slider = new WheelFreeSlider(value);
    // Shell 51 handles it in scroll controllers instead.
    if (Clutter.ScrollController) {
        for (const action of slider.get_actions()) {
            if (action instanceof Clutter.ScrollController)
                action.enabled = false;
        }
    }
    return slider;
}

/** A vertical St.BoxLayout on every supported shell. */
export function verticalBox(params = {}) {
    const box = new St.BoxLayout(params);
    box.layout_manager.orientation = Clutter.Orientation.VERTICAL;
    return box;
}

/**
 * Calls `handler(keySymbol)` for key presses on `actor`. Return true from the
 * handler to consume the key.
 */
export function addKeyHandler(actor, handler) {
    const result = handled => handled ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;

    if (Clutter.KeyController) {
        const controller = new Clutter.KeyController();
        controller.connect('key-press', () => {
            const [, symbol] = controller.get_key();
            return result(handler(symbol));
        });
        actor.add_action(controller);
    } else {
        actor.connect('key-press-event',
            (_actor, event) => result(handler(event.get_key_symbol())));
    }
}

/**
 * Calls `handler(steps)` when the user scrolls over `actor`: positive steps
 * mean "more" (wheel up, or towards the end of the text direction).
 *
 * Returns a switch: `setEnabled(false)` hands the wheel back to whatever is
 * around the actor, for example a scroll view. (A scroll controller claims
 * the scroll for itself, so it has to be turned off, not just ignored.)
 */
export function addScrollHandler(actor, handler) {
    const rtl = () => actor.get_text_direction() === Clutter.TextDirection.RTL;
    let enabled = true;

    if (Clutter.ScrollController) {
        const vertical = new Clutter.ScrollController({
            flags: Clutter.ScrollControllerFlags.DISCRETE |
                Clutter.ScrollControllerFlags.SCROLL_VERTICAL,
        });
        vertical.connect('scroll', (_c, _sprite, _source, _dx, dy) => handler(-dy));
        actor.add_action(vertical);

        const horizontal = new Clutter.ScrollController({
            flags: Clutter.ScrollControllerFlags.PHYSICAL_DIRECTION |
                Clutter.ScrollControllerFlags.SCROLL_HORIZONTAL,
        });
        horizontal.connect('scroll',
            (_c, _sprite, _source, dx) => handler(rtl() ? -dx : dx));
        actor.add_action(horizontal);
        return {
            setEnabled(value) {
                vertical.enabled = value;
                horizontal.enabled = value;
            },
        };
    }

    actor.connect('scroll-event', (_actor, event) => {
        if (!enabled || event.is_pointer_emulated())
            return Clutter.EVENT_PROPAGATE;

        let steps;
        switch (event.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP:
            steps = 1;
            break;
        case Clutter.ScrollDirection.DOWN:
            steps = -1;
            break;
        case Clutter.ScrollDirection.RIGHT:
            steps = rtl() ? -1 : 1;
            break;
        case Clutter.ScrollDirection.LEFT:
            steps = rtl() ? 1 : -1;
            break;
        case Clutter.ScrollDirection.SMOOTH: {
            const [dx, dy] = event.get_scroll_delta();
            if (Math.abs(dy) >= Math.abs(dx))
                steps = -dy;
            else
                steps = rtl() ? -dx : dx;
            break;
        }
        default:
            return Clutter.EVENT_PROPAGATE;
        }
        handler(steps);
        return Clutter.EVENT_STOP;
    });
    return {
        setEnabled(value) {
            enabled = value;
        },
    };
}

/**
 * Calls `handler()` on a middle-click of a panel button, without the click
 * also opening the button's menu.
 */
export function addMiddleClickHandler(panelButton, handler) {
    if (Clutter.ClickGesture) {
        // The button's own gesture opens the menu on any mouse button.
        panelButton._clickGesture?.set_required_button(Clutter.BUTTON_PRIMARY);

        const gesture = new Clutter.ClickGesture();
        gesture.set_required_button(Clutter.BUTTON_MIDDLE);
        gesture.connect('recognize', () => handler());
        panelButton.add_action(gesture);
    } else {
        panelButton.connect('captured-event', (_actor, event) => {
            if (event.type() !== Clutter.EventType.BUTTON_PRESS ||
                event.get_button() !== Clutter.BUTTON_MIDDLE)
                return Clutter.EVENT_PROPAGATE;
            handler();
            return Clutter.EVENT_STOP;
        });
    }
}
