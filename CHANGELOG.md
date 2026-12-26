# Changelog

What changed for the people who use SoundMix, newest first.

## Unreleased

- **"Listen on" in the popup, with Audius.** Switch your RME Babyface between headphones and speakers, and set their volume, without opening Audius. Audius keeps its quiet starts, fades and volume limits. Needs an Audius version that offers this. With an older one you keep the button.

## 0.9.0 (2026-12-26)

The test version for 1.0. If nothing serious turns up in two weeks of normal use, this becomes 1.0.

- **Choose where the sound goes.** With more than one output, the popup lists them: speakers, headphones, HDMI, Bluetooth.
- **A button for Audius.** If you have [Audius](https://github.com/djshiye/audius) for your RME Babyface, the popup has a button that opens it instead of that list.

## 0.1.3 (2026-12-26)

- The popup works with the engine from login on, also when no output is ready yet.
- Level meters no longer freeze when an output goes to sleep.
- The volume no longer leaps when you drag a fader in the mixer window from above 100% to below it.
- Two quick presses of mute in the mixer window mute and unmute.
- The keyboard stays in the list when the app it was on goes away.
- Better contrast, and fixes for right-to-left languages.

## 0.1.2 (2026-12-19)

- The popup's shortcut is now `Super` + `Shift` + `A`, because the old one clashed with Clipperino. A shortcut you chose yourself stays.
- SoundMix can be installed together with Elite.

## 0.1.1 (2026-12-16)

- Apps that start or stop while the popup connects no longer go missing or stay behind.
- A slider no longer jumps away from the pointer while you hold it.
- Two quick presses of mute in the popup mute and unmute.
- Meters no longer show an old level when you open the popup again.
- The engine does less work while the meters run.

## 0.1.0 (2026-12-16)

- First release: per-app volume in the GNOME top bar, live level meters, and a mixer window, for GNOME 51 on Fedora, Ubuntu and Arch Linux.
