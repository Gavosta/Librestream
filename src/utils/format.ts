import type { WatchProgressEntry } from '../types/media';

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 Mo';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return 'Flux local';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const PROGRESS_KEY_PREFIX = 'librestream_watch_progress_v2_';
const LEGACY_PROGRESS_KEY = 'librestream_watch_progress_v1';
const ACTIVE_PROFILE_KEY = 'librestream_active_profile_id';

export function getActiveProfileId(): string {
  try {
    return localStorage.getItem(ACTIVE_PROFILE_KEY) || 'default';
  } catch {
    return 'default';
  }
}

export function setActiveProfileId(profileId: string): void {
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, profileId || 'default');
  } catch {
    // Ignore
  }
}

export function getProgressMap(profileId = getActiveProfileId()): Record<string, WatchProgressEntry> {
  try {
    const raw = localStorage.getItem(`${PROGRESS_KEY_PREFIX}${profileId}`);
    if (raw) {
      return JSON.parse(raw) as Record<string, WatchProgressEntry>;
    }
    if (profileId === 'default') {
      const legacy = localStorage.getItem(LEGACY_PROGRESS_KEY);
      if (legacy) {
        const legacyMap = JSON.parse(legacy) as Record<string, number>;
        const converted: Record<string, WatchProgressEntry> = {};
        for (const [mediaId, pos] of Object.entries(legacyMap)) {
          if (typeof pos === 'number' && pos > 0) {
            converted[mediaId] = {
              mediaId,
              positionSec: pos,
              durationSec: 0,
              updatedAt: Date.now(),
            };
          }
        }
        return converted;
      }
    }
    return {};
  } catch {
    return {};
  }
}

export function mergeServerProgressMap(
  serverMap: Record<string, WatchProgressEntry>,
  profileId = getActiveProfileId()
): Record<string, WatchProgressEntry> {
  const localMap = getProgressMap(profileId);
  const merged: Record<string, WatchProgressEntry> = { ...localMap };
  for (const [mediaId, entry] of Object.entries(serverMap || {})) {
    const existing = merged[mediaId];
    if (!existing || entry.updatedAt >= existing.updatedAt) {
      merged[mediaId] = entry;
    }
  }
  try {
    localStorage.setItem(`${PROGRESS_KEY_PREFIX}${profileId}`, JSON.stringify(merged));
  } catch {
    // Ignore
  }
  return merged;
}

export function getSavedProgress(mediaId: string, profileId = getActiveProfileId()): number {
  const map = getProgressMap(profileId);
  return map[mediaId]?.positionSec || 0;
}

export function saveWatchProgress(
  mediaId: string,
  seconds: number,
  disabled: boolean,
  durationSec = 0,
  profileId = getActiveProfileId()
): WatchProgressEntry | null {
  if (disabled) return null;
  const entry: WatchProgressEntry = {
    mediaId,
    positionSec: Math.floor(seconds),
    durationSec: Math.floor(durationSec || 0),
    updatedAt: Date.now(),
  };
  try {
    const map = getProgressMap(profileId);
    map[mediaId] = entry;
    localStorage.setItem(`${PROGRESS_KEY_PREFIX}${profileId}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
  return entry;
}

export function removeWatchProgress(mediaId: string, profileId = getActiveProfileId()): void {
  try {
    const map = getProgressMap(profileId);
    delete map[mediaId];
    localStorage.setItem(`${PROGRESS_KEY_PREFIX}${profileId}`, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function clearAllWatchProgress(profileId = getActiveProfileId()): void {
  try {
    localStorage.removeItem(`${PROGRESS_KEY_PREFIX}${profileId}`);
    if (profileId === 'default') {
      localStorage.removeItem(LEGACY_PROGRESS_KEY);
    }
  } catch {
    // Ignore
  }
}
