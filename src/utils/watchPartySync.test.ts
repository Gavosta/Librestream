import assert from 'node:assert/strict';
import test from 'node:test';
import { getWatchPartyPositionAt } from './watchPartySync';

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
