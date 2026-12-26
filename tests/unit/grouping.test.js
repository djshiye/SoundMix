// SPDX-License-Identifier: Apache-2.0
//
// Unit tests for the popup's stream grouping. Run with:
//   gjs -m tests/unit/grouping.test.js

import System from 'system';

import {
    LevelTracker, MAX_VOLUME, clampVolume, groupStreams,
} from '../../extension/soundmix@djshiye.github.io/grouping.js';

let failed = 0;
let count = 0;

function check(name, got, want) {
    count++;
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok)
        failed++;
    print(ok ? `ok - ${name}`
        : `not ok - ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

function stream(id, appKey, overrides = {}) {
    return {
        id, appKey, appId: '', appName: appKey, iconName: appKey, title: '',
        volume: 0.5, muted: false, active: true, ...overrides,
    };
}

// -- clampVolume ------------------------------------------------------------

check('volume stays as it is inside the range', clampVolume(0.4), 0.4);
check('volume below zero becomes zero', clampVolume(-1), 0);
check('volume above the maximum becomes the maximum', clampVolume(9), MAX_VOLUME);
check('not-a-number becomes zero', clampVolume(NaN), 0);
check('infinity becomes zero', clampVolume(Infinity), 0);
check('a missing volume becomes zero', clampVolume(undefined), 0);

// -- groupStreams -----------------------------------------------------------

check('no streams, no apps', groupStreams([]), []);

const browser = groupStreams([
    stream(7, 'firefox', {title: 'Video B', volume: 0.3}),
    stream(3, 'firefox', {title: 'Video A', volume: 0.8, muted: true}),
    stream(5, 'mpv', {title: 'film.mkv'}),
]);
check('streams of one app become one entry', browser.map(app => app.key), ['firefox', 'mpv']);
check('stream ids are kept, lowest first', browser[0].streamIds, [3, 7]);
check('the app volume is its loudest stream', browser[0].volume, 0.8);
check('an app is only muted when every stream is', browser[0].muted, false);
check('distinct titles are all kept', browser[0].titles, ['Video A', 'Video B']);

const allMuted = groupStreams([
    stream(1, 'firefox', {muted: true}),
    stream(2, 'firefox', {muted: true}),
])[0];
check('all streams muted means the app is muted', allMuted.muted, true);

const sameTitle = groupStreams([
    stream(1, 'spotify', {title: 'Song'}),
    stream(2, 'spotify', {title: 'Song'}),
])[0];
check('a title shared by all streams is listed once', sameTitle.titles, ['Song']);

const mixed = groupStreams([
    stream(1, 'vlc', {active: false, title: 'Paused film', appName: '', iconName: ''}),
    stream(2, 'vlc', {active: true, title: 'Playing film', appName: 'VLC', iconName: 'vlc'}),
])[0];
check('an app plays when any stream plays', mixed.active, true);
check('a playing stream describes the app', [mixed.appName, mixed.iconName, mixed.titles],
    ['VLC', 'vlc', ['Playing film']]);

const paused = groupStreams([
    stream(1, 'vlc', {active: false, title: 'Paused film'}),
])[0];
check('an app with only paused streams is not active', paused.active, false);
check('and is described by its paused stream', paused.titles, ['Paused film']);

const sparse = groupStreams([
    stream(1, 'game', {appName: '', iconName: ''}),
    stream(2, 'game', {appName: 'Game', iconName: 'game-icon', active: false}),
])[0];
check('missing names fall back to any stream that has one',
    [sparse.appName, sparse.iconName], ['Game', 'game-icon']);

const input = [stream(2, 'b'), stream(1, 'a')];
groupStreams(input);
check('the input is left untouched', input.map(s => s.id), [2, 1]);

// -- LevelTracker -----------------------------------------------------------

const levels = new LevelTracker();
check('unknown streams are silent', levels.peakOf([1, 2]), 0);
check('update reports which streams were named',
    [...levels.update([[1, 0.2], [2, 0.7], [0, 0.5]])], [1, 2, 0]);
check('an app is as loud as its loudest stream', levels.peakOf([1, 2]), 0.7);
levels.update([[2, 0.1]]);
check('a stream left out of an update keeps its last level', levels.peakOf([1]), 0.2);
check('a stream in the update gets the new level', levels.peakOf([2]), 0.1);
levels.update([[1, 7], [2, -3]]);
check('levels are kept between 0 and 1', [levels.peakOf([1]), levels.peakOf([2])], [1, 0]);
levels.update([[1, NaN], ['x', 0.5], [1.5, 0.5]]);
check('nonsense is ignored', levels.peakOf([1]), 1);
check('non-array input is ignored', [...levels.update(null)], []);
check('malformed entries are skipped without throwing',
    [...levels.update([null, [2], 'bad', [1, 0.25]])], [1]);
check('valid entries after malformed ones still apply', levels.peakOf([1]), 0.25);
levels.keepOnly([2]);
check('streams that went away are forgotten', levels.peakOf([1]), 0);
levels.update([[2, 0.4]]);
levels.clear();
check('clear forgets everything', levels.peakOf([2]), 0);

print(`# ${count} checks, ${failed} failed`);
System.exit(failed === 0 ? 0 : 1);
