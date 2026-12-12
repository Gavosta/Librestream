import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getWatchPartyPositionAt,
  shouldApplyWatchPartySeek,
  shouldRestartTranscodedPlaybackForPartySeek,
} from './watchPartySync';

test('projects playing positions using playback rate and elapsed time', () => {
  assert.equal(
    getWatchPartyPositionAt(
      { positionSec: 30, status: 'playing', playbackRate: 1.5 },
      1000,
      5000
    ),
    36
  );
});

test('does not advance paused playback or project backwards in time', () => {
  assert.equal(
    getWatchPartyPositionAt(
      { positionSec: 30, status: 'paused', playbackRate: 1 },
      1000,
      5000
    ),
    30
  );
  assert.equal(
    getWatchPartyPositionAt(
      { positionSec: 30, status: 'playing', playbackRate: 1 },
      5000,
      1000
    ),
    30
  );
});

test('avoids repeated Watch Party seeks for small streaming drift', () => {
  assert.equal(shouldApplyWatchPartySeek(100, 103, 4.5), false);
  assert.equal(shouldApplyWatchPartySeek(100, 105, 4.5), true);
});

test('restarts transcoding only for an initial sync, a room join, or a backward seek', () => {
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: 8,
      hasMediaStarted: false,
      transcodeStartSec: 0,
      joinedRoom: false,
    }),
    true
  );
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: 8,
      hasMediaStarted: true,
      transcodeStartSec: 90,
      joinedRoom: false,
    }),
    false
  );
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: -2,
      hasMediaStarted: true,
      transcodeStartSec: 90,
      joinedRoom: false,
    }),
    true
  );
  assert.equal(
    shouldRestartTranscodedPlaybackForPartySeek({
      localTargetSec: 8,
      hasMediaStarted: true,
      transcodeStartSec: 90,
      joinedRoom: true,
    }),
    true
  );
});
