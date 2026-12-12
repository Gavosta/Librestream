import type { WatchPartyState } from '../types/media';

type PlaybackSnapshot = Pick<WatchPartyState, 'positionSec' | 'status' | 'playbackRate'>;

export function getWatchPartyPositionAt(
  snapshot: PlaybackSnapshot,
  receivedAtMs: number,
  nowMs = Date.now()
): number {
  const elapsedSec = Math.max(0, (nowMs - receivedAtMs) / 1000);
  const rate = Number.isFinite(snapshot.playbackRate) && snapshot.playbackRate > 0
    ? snapshot.playbackRate
    : 1;
  return Math.max(
    0,
    snapshot.positionSec + (snapshot.status === 'playing' ? elapsedSec * rate : 0)
  );
}
