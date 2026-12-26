#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Drives the real mixer window and checks what it did.

Started by tests/mixer/run.sh inside a throw-away X display and D-Bus session.
It finds the window's controls the way a screen reader does (AT-SPI), clicks
and types with xdotool, and asks the stand-in engine what arrived. One line
is printed per check.
"""

import json
import os
import subprocess
import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, Gio, GLib  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BINARY = sys.argv[1]
BUS = "io.github.djshiye.SoundMix"
PATH = "/io/github/djshiye/SoundMix"
SHOTS = os.environ.get("SOUNDMIX_TEST_SHOTS")

failed = 0
count = 0


def check(name, got, want=True):
    global failed, count
    count += 1
    if got == want:
        print(f"ok - {name}", flush=True)
    else:
        failed += 1
        print(f"not ok - {name}: got {got!r}, want {want!r}", flush=True)


def until(condition, timeout=8.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if condition():
                return True
        except GLib.Error:
            pass
        time.sleep(0.1)
    return False


# -- the stand-in engine ------------------------------------------------------

session = Gio.bus_get_sync(Gio.BusType.SESSION, None)
processes = {}


def start(name, *command):
    stop(name)
    processes[name] = subprocess.Popen(command, stdout=subprocess.DEVNULL)


def start_mixer():
    # The window's own output goes to a file the test reads back at the end.
    stop("mixer")
    with open(os.environ["SOUNDMIX_MIXER_LOG"], "w", encoding="utf-8") as log:
        processes["mixer"] = subprocess.Popen([BINARY], stdout=log, stderr=subprocess.STDOUT)


def stop(name):
    process = processes.pop(name, None)
    if process:
        process.terminate()
        process.wait()


def engine_call(interface, method):
    reply = session.call_sync(BUS, PATH, interface, method, None, None,
                              Gio.DBusCallFlags.NO_AUTO_START, 2000, None)
    return reply.unpack()[0]


def start_engine(*args):
    start("engine", "gjs", "-m", os.path.join(REPO, "tools", "mock-engine.js"), *args)
    until(lambda: engine_call(f"{BUS}.Mixer1", "GetStreams") is not None)


def streams(app_name):
    """[(percent, muted)] for every stream of an app, as the engine has it."""
    return [(round(s["volume"] * 100), s["muted"])
            for s in engine_call(f"{BUS}.Mixer1", "GetStreams") if s["app_name"] == app_name]


def watchers():
    return engine_call(f"{BUS}.MockControl", "Watchers")


# -- the window, as a screen reader sees it -----------------------------------

def window():
    desktop = Atspi.get_desktop(0)
    for i in range(desktop.get_child_count()):
        app = desktop.get_child_at_index(i)
        if app and app.get_name() == "SoundMix" and app.get_child_count() > 0:
            return app.get_child_at_index(0)
    return None


def walk(node):
    yield node
    for i in range(node.get_child_count()):
        child = node.get_child_at_index(i)
        if child:
            yield from walk(child)


def showing(node):
    return node.get_state_set().contains(Atspi.StateType.SHOWING)


def find(role, name):
    for node in walk(window()):
        if node.get_role_name() == role and node.get_name() == name and showing(node):
            return node
    return None


def tree():
    """(role, name) of everything on screen, in reading order."""
    Atspi.Accessible.clear_cache(window())
    return [(node.get_role_name(), node.get_name()) for node in walk(window()) if showing(node)]


def says(text, timeout=8.0):
    """True once a text on screen reads `text`. Prints what is there if not."""
    if until(lambda: ("label", text) in tree(), timeout):
        return True
    print(f"# on screen instead: {tree()!r}", flush=True)
    return False


def focused_slider():
    """(name, fully inside the window) of the slider that has the keyboard."""
    Atspi.Accessible.clear_cache(window())
    left, _, width, _ = box(window())
    for node in walk(window()):
        if node.get_role_name() == "slider" and \
                node.get_state_set().contains(Atspi.StateType.FOCUSED):
            x, _, w, _ = box(node)
            return node.get_name(), showing(node) and x >= left and x + w <= left + width
    return "nothing", False


def value(role, name):
    node = find(role, name)
    return round(node.get_value_iface().get_current_value()) if node else None


def box(node):
    extents = node.get_extents(Atspi.CoordType.SCREEN)
    return extents.x, extents.y, extents.width, extents.height


# -- input ---------------------------------------------------------------------

def xdotool(*args):
    subprocess.run(["xdotool", *map(str, args)], check=True)
    time.sleep(0.4)


def drag_across_100(app_name):
    """Drags a fader on the 150% scale from above 100% to below it, in small
    steps. Returns the app's volume after each one."""
    x, y, width, height = box(find("slider", app_name))
    volumes = []
    for step in range(16):
        where = round(x + width / 2), round(y + height * (0.40 + 0.01 * step))
        subprocess.run(["xdotool", "mousemove", *map(str, where)], check=True)
        if step == 0:
            xdotool("mousedown", 1)
        time.sleep(0.15)
        volumes.append(streams(app_name)[0][0])
    xdotool("mouseup", 1)
    return volumes


# Where, down a channel, a click lands low on its fader: the fader takes up
# roughly the part from a third to four fifths of a channel's height.
FADER_LOW = 0.7


def click_in(node, x_fraction=0.5, y_fraction=0.5, button=1, repeat=1):
    x, y, width, height = box(node)
    xdotool("mousemove", round(x + width * x_fraction), round(y + height * y_fraction))
    # --delay 15: faster than a hand turns a wheel, to catch lost steps.
    xdotool("click", "--repeat", repeat, "--delay", 15, button)
    time.sleep(0.5)


def keys(*names):
    for name in names:
        xdotool("key", name)
    time.sleep(0.4)


def screenshot(name):
    if SHOTS:
        time.sleep(0.5)
        subprocess.run(["import", "-window", "root", os.path.join(SHOTS, f"{name}.png")],
                       check=False)


# -- the checks ----------------------------------------------------------------

def mixer_log():
    try:
        with open(os.environ["SOUNDMIX_MIXER_LOG"], encoding="utf-8") as log:
            return log.read()
    except OSError:
        return ""


def main():
    # The screen-reader service first: asking it for the desktop starts it, so
    # the window finds it ready however slow the machine is.
    until(lambda: Atspi.get_desktop(0).get_child_count() >= 0, 30)
    start("portal", "gjs", "-m", os.path.join(REPO, "tests", "mixer", "mock-portal.js"), "Adwaita")
    start_engine()
    start_mixer()

    opened = until(lambda: window() is not None and find("slider", "Web") is not None, 45)
    check("the window opens", opened, True)
    if not opened:
        print("# the window's own output:", flush=True)
        for line in mixer_log().splitlines():
            print(f"# {line}", flush=True)
        print(f"# {count} checks, {failed} failed", flush=True)
        return 1
    check("the window is told to the engine as a level-meter watcher",
          until(lambda: watchers() == 1), True)
    time.sleep(0.5)
    screenshot("mixer")

    check("screen reader: one slider per app, each with a mute button, in order", tree(), [
        ("frame", "SoundMix"),
        ("check box", "Allow up to 150%"),
        ("slider", "Output"), ("button", "Mute Output"),
        ("slider", "Calls, muted"), ("button", "Unmute Calls"),
        ("slider", "Celluloid"), ("button", "Mute Celluloid"),
        ("slider", "Rhythmbox"), ("button", "Mute Rhythmbox"),
        ("slider", "Web"), ("button", "Mute Web"),
    ])
    check("screen reader: sliders report their volume in percent",
          [value("slider", name) for name in ("Output", "Calls, muted", "Celluloid", "Rhythmbox", "Web")],
          [80, 100, 46, 90, 72])
    web = find("slider", "Web")
    check("screen reader: sliders go from 0 to 100",
          (web.get_value_iface().get_minimum_value(), web.get_value_iface().get_maximum_value()),
          (0.0, 100.0))
    check("5 streams of 4 apps make 4 channels", len([1 for role, _ in tree() if role == "slider"]), 5)

    # Mouse
    # Low on the fader, well away from its handle (a click on the handle is a
    # grab and moves nothing).
    click_in(find("slider", "Web"), 0.5, FADER_LOW)
    web_streams = streams("Web")
    check(f"a click low on a fader sets a low volume ({web_streams[0][0]}%)",
          5 <= web_streams[0][0] <= 45, True)
    check("the volume reaches every stream of the app", web_streams[0], web_streams[1])
    check("the window shows what the engine has", value("slider", "Web"), web_streams[0][0])

    click_in(find("button", "Mute Rhythmbox"))
    check("a click on the mute button mutes", streams("Rhythmbox"), [(90, True)])
    check("screen reader: the channel now reads as muted",
          until(lambda: find("slider", "Rhythmbox, muted") is not None), True)
    click_in(find("button", "Unmute Rhythmbox"))
    check("a second click unmutes", streams("Rhythmbox"), [(90, False)])

    click_in(find("slider", "Celluloid"), 0.5, 0.5, button=4, repeat=5)
    until(lambda: streams("Celluloid") == [(56, False)], 2)
    check("wheel over a fader: 5 fast notches are +10%", streams("Celluloid"), [(56, False)])
    check("and the window agrees once it settles",
          until(lambda: value("slider", "Celluloid") == 56, 2), True)

    # Keyboard
    click_in(find("slider", "Calls, muted"), 0.5, 0.2)
    keys("Down", "Down")
    check("keyboard: Down twice is -10%", streams("Calls"), [(90, True)])
    keys("m")
    check("keyboard: M unmutes", streams("Calls"), [(90, False)])
    keys("Right", "Up")
    check("keyboard: Right moves to the next app, Up is +5%", streams("Celluloid"), [(61, False)])
    keys("space")
    check("keyboard: Space mutes", streams("Celluloid"), [(61, True)])
    keys("space", "Home")
    check("keyboard: Home is 100%", streams("Celluloid"), [(100, False)])

    # Over-amplification
    click_in(find("check box", "Allow up to 150%"), 0.85, 0.5)
    check("the 150% switch turns on",
          until(lambda: find("check box", "Allow up to 150%").get_state_set()
                .contains(Atspi.StateType.CHECKED), 2), True)
    click_in(find("slider", "Celluloid"), 0.5, 0.2)
    keys("Home")
    check("with it on, Home is 150%", streams("Celluloid"), [(150, False)])
    check("screen reader: the slider now goes to 150",
          find("slider", "Celluloid").get_value_iface().get_maximum_value(), 150.0)
    screenshot("mixer-boost")
    keys("End")
    check("End is 0%", streams("Celluloid"), [(0, False)])
    click_in(find("check box", "Allow up to 150%"), 0.85, 0.5)

    # The keyboard goes back to the output, and two quick presses of mute,
    # faster than the engine answers, are a mute and an unmute.
    click_in(find("slider", "Calls"), 0.5, 0.2)
    keys("Left")
    check("keyboard: Left on the first app moves to the output", focused_slider()[0], "Output")
    keys("Right")
    subprocess.run(["xdotool", "key", "--delay", "0", "m", "m"], check=True)
    time.sleep(0.8)
    check("two quick presses of M leave the app as it was", streams("Calls")[0][1], False)

    # The 150% switch is off, but something else set an app to 130%. Dragged
    # below 100%, the volume must follow the pointer, not leap.
    session.call_sync(BUS, PATH, f"{BUS}.Mixer1", "SetAppVolume",
                      GLib.Variant("(sd)", ("rhythmbox", 1.3)), None,
                      Gio.DBusCallFlags.NO_AUTO_START, 2000, None)
    until(lambda: value("slider", "Rhythmbox") == 130, 3)
    steps = drag_across_100("Rhythmbox")
    check(f"a drag from 130% to below 100% has no leaps ({steps})",
          steps[0] > 100 > steps[-1] and max(a - b for a, b in zip(steps, steps[1:])) <= 12, True)

    # Engine comes and goes
    stop("engine")
    check("engine stops: the window says so",
          says("The SoundMix engine is not running"), True)
    check("engine stops: a Try Again button is offered", find("button", "Try Again") is not None, True)
    check("engine stops: no stale channels are left",
          [role for role, _ in tree() if role == "slider"], [])
    screenshot("mixer-engine-missing")
    click_in(find("button", "Try Again"))
    check("Try Again with no engine: still says so, does not hang",
          says("The SoundMix engine is not running", 5), True)

    start_engine("--api=2")
    check("other API version: asks for an update",
          says("SoundMix needs an update"), True)
    screenshot("mixer-engine-outdated")

    start_engine("--empty")
    check("engine is back: connects by itself, shows the empty state",
          says("Nothing is playing"), True)
    screenshot("mixer-empty")

    # An app starts and another ends while the window reads the engine's
    # first answer: both changes must show.
    start_engine("--churn")
    check("changes made while the window connects: the new app has a channel",
          until(lambda: find("slider", "Lollypop") is not None), True)
    check("changes made while the window connects: the app that ended has none",
          find("slider", "Celluloid"), None)

    start_engine("--many")
    check("12 apps: more than fit, so the list scrolls",
          until(lambda: 5 < len([1 for role, _ in tree() if role == "slider"]) < 13), True)
    # Only the channels in view exist for a screen reader, so every app has to
    # be reachable with the arrow keys, and the list has to follow the focus.
    apps = sorted({s["app_name"] for s in engine_call(f"{BUS}.Mixer1", "GetStreams")},
                  key=str.lower)
    click_in(find("slider", "Output"), 0.5, 0.2)
    visited = []
    before = focused_slider()[0]
    for _ in apps:
        keys("Right")
        # The next channel may still be sliding into view on a slow machine.
        until(lambda: focused_slider()[0] not in (before, "nothing") and focused_slider()[1], 10)
        visited.append(focused_slider())
        before = visited[-1][0]
    check("12 apps: Right walks through every one, in alphabetical order",
          [name.removesuffix(", muted") for name, _ in visited], apps)
    check("and the list follows, so the focused channel is always in view",
          [in_view for _, in_view in visited], [True] * len(apps))
    screenshot("mixer-many")

    # The remembered window size is a file anyone can edit.
    stop("mixer")
    remembered = os.path.join(os.environ["XDG_CONFIG_HOME"], "SoundMix", "SoundMix.conf")
    check("the window remembers its size", os.path.exists(remembered), True)
    with open(remembered, "w", encoding="utf-8") as settings:
        settings.write("[mixer]\nboost=false\nwidth=200\nheight=150\n")
    start_mixer()
    until(lambda: window() is not None and find("slider", "Output") is not None, 45)
    _, _, width, height = box(window()) if window() else (0, 0, 0, 0)
    check("a remembered size that is too small is not used",
          (width >= 420, height >= 480), (True, True))

    complaints = [line for line in mixer_log().splitlines()
                  if "qml" in line.lower() or "warning" in line.lower() or "error" in line.lower()]
    check("the window logged no QML warnings or errors", complaints, [])

    for name in list(processes):
        stop(name)
    print(f"# {count} checks, {failed} failed", flush=True)
    return 1 if failed else 0


# -- against the real engine ------------------------------------------------------
#
# tests/integration/run.sh sets SOUNDMIX_TEST_SESSION=existing. Nothing is a
# stand-in then: the engine is the real one on the session bus, three apps
# ("SoundMix IT One", "Two", "Three") are really playing, and every result is
# read back from the audio server with pactl.

def server_says(app_name):
    """(percent, muted) of an app's stream, as the audio server has it."""
    listing = subprocess.run(["pactl", "--format=json", "list", "sink-inputs"],
                             check=True, capture_output=True, text=True).stdout
    for sink_input in json.loads(listing):
        if sink_input.get("properties", {}).get("application.name") == app_name:
            channel = next(iter(sink_input["volume"].values()))
            return int(channel["value_percent"].rstrip("%")), sink_input["mute"]
    return None


def slider_name(app_name):
    return f"{app_name}, muted" if server_says(app_name)[1] else app_name


def integration():
    one, two, three = "SoundMix IT One", "SoundMix IT Two", "SoundMix IT Three"
    until(lambda: Atspi.get_desktop(0).get_child_count() >= 0, 30)
    start_mixer()

    opened = until(lambda: window() is not None and
                   all(find("slider", slider_name(app)) is not None for app in (one, two, three)), 45)
    check("the window opens and shows the three test apps", opened, True)
    if not opened:
        print(f"# on screen: {tree()!r}" if window() else "# no window", flush=True)
        for line in mixer_log().splitlines():
            print(f"# {line}", flush=True)
        print(f"# {count} checks, {failed} failed", flush=True)
        return 1
    time.sleep(0.5)
    screenshot("integration-mixer")

    check("one channel per app, in alphabetical order, next to the output",
          [name.removesuffix(", muted") for role, name in tree() if role == "slider"],
          ["Output", one, three, two])
    check("faders show the volumes the audio server has",
          [value("slider", slider_name(app)) for app in (one, two, three)],
          [server_says(app)[0] for app in (one, two, three)])

    before = server_says(three)[0]
    click_in(find("slider", slider_name(three)), 0.5, FADER_LOW)
    until(lambda: 5 <= server_says(three)[0] <= 45 and
          value("slider", slider_name(three)) == server_says(three)[0], 3)
    volume = server_says(three)[0]
    check(f"a click low on a fader reaches the audio server ({before}% to {volume}%)",
          before > 45 and 5 <= volume <= 45, True)
    check("and the fader shows what the server has", value("slider", slider_name(three)), volume)

    was_muted = server_says(two)[1]
    click_in(find("button", f"{'Unmute' if was_muted else 'Mute'} {two}"))
    until(lambda: server_says(two)[1] != was_muted, 3)
    check("a click on the mute button reaches the audio server", server_says(two)[1], not was_muted)
    check("and the channel reads that way to a screen reader",
          until(lambda: find("slider", slider_name(two)) is not None, 3), True)

    click_in(find("slider", slider_name(one)), 0.5, 0.2)
    keys("Home")
    until(lambda: server_says(one)[0] == 100, 3)
    check("keyboard: Home sets 100% on the audio server", server_says(one)[0], 100)
    keys("Down", "Down")
    until(lambda: server_says(one)[0] == 90, 3)
    check("keyboard: Down twice is -10% on the audio server", server_says(one)[0], 90)

    # Something outside SoundMix changes a volume: the window must follow.
    listing = json.loads(subprocess.run(["pactl", "--format=json", "list", "sink-inputs"],
                                        check=True, capture_output=True, text=True).stdout)
    index = next(i["index"] for i in listing
                 if i.get("properties", {}).get("application.name") == three)
    subprocess.run(["pactl", "set-sink-input-volume", str(index), "35%"], check=True)
    check("a change made elsewhere shows up in the window",
          until(lambda: value("slider", slider_name(three)) == 35, 4), True)

    complaints = [line for line in mixer_log().splitlines()
                  if "qml" in line.lower() or "warning" in line.lower() or "error" in line.lower()]
    check("the window logged no QML warnings or errors", complaints, [])

    for name in list(processes):
        stop(name)
    print(f"# {count} checks, {failed} failed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    try:
        code = integration() if os.environ.get("SOUNDMIX_TEST_SESSION") == "existing" else main()
    except Exception as error:  # a crashed test is a failed test, with a reason
        print(f"not ok - the test driver stopped: {error!r}", flush=True)
        code = 1
    finally:
        for process in processes.values():
            process.terminate()
    sys.exit(code)
