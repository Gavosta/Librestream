import type { MediaItem, WatchProgressEntry } from '../types/media';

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
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Flux local';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSeriesEpisodeLabel(item: {
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
}): string {
  const parts: string[] = [];
  if (item.seriesName) parts.push(item.seriesName);
  if (item.seasonNumber && item.episodeNumber) {
    parts.push(`Saison ${item.seasonNumber} · Épisode ${item.episodeNumber}`);
  } else if (item.seasonNumber) {
    parts.push(`Saison ${item.seasonNumber}`);
  } else if (item.episodeNumber) {
    parts.push(`Épisode ${item.episodeNumber}`);
  }
  return parts.join(' · ');
}

export function formatHistoryTimestamp(timestamp: number): string {
  if (!timestamp) return '';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

export function formatDateTimeFr(value: string | number): string {
  const ts = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '—';
  }
}

export function formatWatchHours(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 h';
  const totalSec = Math.floor(seconds);
  if (totalSec < 60) return '< 1 min';
  const totalMin = Math.floor(totalSec / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours} h`;
  return `${hours} h ${String(mins).padStart(2, '0')} min`;
}

const PROGRESS_KEY_V3_PREFIX = 'playon_watch_progress_v3_';
const PROGRESS_KEY_PREFIX = 'playon_watch_progress_v2_';
const LEGACY_PROGRESS_KEY_V2 = 'librestream_watch_progress_v2_';
const LEGACY_PROGRESS_KEY = 'librestream_watch_progress_v1';
const ACTIVE_ACCOUNT_KEY = 'playon_active_account_id';
const ACTIVE_PROFILE_KEY = 'playon_active_profile_id';
const LEGACY_ACTIVE_PROFILE_KEY = 'librestream_active_profile_id';

let activeAccountIdCache: string | null = null;

function normalizeAccountScope(accountId?: string | null): string {
  const cleaned = typeof accountId === 'string' ? accountId.trim() : '';
  return cleaned || 'household';
}

export function getActiveProgressAccountId(): string {
  if (activeAccountIdCache) return activeAccountIdCache;
  try {
    const stored = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    if (stored && stored.trim()) {
      activeAccountIdCache = stored.trim();
      return activeAccountIdCache;
    }
  } catch {
    // Ignore
  }
  return 'household';
}

export function setActiveProgressAccountId(accountId?: string | null): string {
  const normalized = normalizeAccountScope(accountId);
  activeAccountIdCache = normalized;
  try {
    localStorage.setItem(ACTIVE_ACCOUNT_KEY, normalized);
  } catch {
    // Ignore
  }
  return normalized;
}

function getScopedProgressStorageKey(
  profileId: string,
  accountId = getActiveProgressAccountId()
): string {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  return `${PROGRESS_KEY_V3_PREFIX}${safeAccount}__${safeProfile}`;
}

export function getActiveProfileId(accountId = getActiveProgressAccountId()): string {
  const safeAccount = normalizeAccountScope(accountId);
  try {
    const scoped = localStorage.getItem(`${ACTIVE_PROFILE_KEY}_${safeAccount}`);
    if (scoped && scoped.trim()) return scoped.trim();
    if (safeAccount === 'household') {
      return (
        localStorage.getItem(ACTIVE_PROFILE_KEY) ||
        localStorage.getItem(LEGACY_ACTIVE_PROFILE_KEY) ||
        'default'
      );
    }
    return 'default';
  } catch {
    return 'default';
  }
}

export function setActiveProfileId(
  profileId: string,
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    localStorage.setItem(`${ACTIVE_PROFILE_KEY}_${safeAccount}`, safeProfile);
    if (safeAccount === 'household') {
      localStorage.setItem(ACTIVE_PROFILE_KEY, safeProfile);
    }
  } catch {
    // Ignore
  }
}

export function getProgressMap(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): Record<string, WatchProgressEntry> {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    const scopedRaw = localStorage.getItem(getScopedProgressStorageKey(safeProfile, safeAccount));
    if (scopedRaw) {
      return JSON.parse(scopedRaw) as Record<string, WatchProgressEntry>;
    }
    if (safeAccount === 'household') {
      const raw =
        localStorage.getItem(`${PROGRESS_KEY_PREFIX}${safeProfile}`) ||
        localStorage.getItem(`${LEGACY_PROGRESS_KEY_V2}${safeProfile}`);
      if (raw) {
        return JSON.parse(raw) as Record<string, WatchProgressEntry>;
      }
      if (safeProfile === 'default') {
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
    }
    return {};
  } catch {
    return {};
  }
}

export function getUnsyncedLocalProgressEntries(
  serverMap: Record<string, WatchProgressEntry>,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): WatchProgressEntry[] {
  const localMap = getProgressMap(profileId, accountId);
  const out: WatchProgressEntry[] = [];
  for (const [mediaId, entry] of Object.entries(localMap)) {
    if (!entry || entry.positionSec < 1) continue;
    const serverEntry = serverMap?.[mediaId];
    if (!serverEntry || (entry.updatedAt || 0) > (serverEntry.updatedAt || 0) + 1000) {
      out.push(entry);
    }
  }
  return out;
}

export function mergeServerProgressMap(
  serverMap: Record<string, WatchProgressEntry>,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): Record<string, WatchProgressEntry> {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const localMap = getProgressMap(safeProfile, safeAccount);
  const merged: Record<string, WatchProgressEntry> = { ...localMap };
  for (const [mediaId, entry] of Object.entries(serverMap || {})) {
    const existing = merged[mediaId];
    if (!existing || (entry.updatedAt || 0) >= (existing.updatedAt || 0)) {
      merged[mediaId] = entry;
    }
  }
  try {
    localStorage.setItem(getScopedProgressStorageKey(safeProfile, safeAccount), JSON.stringify(merged));
  } catch {
    // Ignore
  }
  return merged;
}

export function getSavedProgress(
  mediaId: string,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): number {
  const map = getProgressMap(profileId, accountId);
  return map[mediaId]?.positionSec || 0;
}

export function saveWatchProgress(
  mediaId: string,
  seconds: number,
  disabled: boolean,
  durationSec = 0,
  profileId = getActiveProfileId(),
  mediaSnapshot?: Partial<MediaItem>,
  accountId = getActiveProgressAccountId()
): WatchProgressEntry | null {
  if (disabled) return null;
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  const entry: WatchProgressEntry = {
    mediaId,
    positionSec: Math.floor(seconds),
    durationSec: Math.floor(durationSec || 0),
    updatedAt: Date.now(),
    ...(mediaSnapshot
      ? {
          title: mediaSnapshot.title,
          posterUrl: mediaSnapshot.posterUrl,
          category: mediaSnapshot.category,
          mediaKind: mediaSnapshot.mediaKind,
          seriesName: mediaSnapshot.seriesName,
          seasonNumber: mediaSnapshot.seasonNumber,
          episodeNumber: mediaSnapshot.episodeNumber,
          artistName: mediaSnapshot.artistName,
        }
      : {}),
  };
  try {
    const map = getProgressMap(safeProfile, safeAccount);
    const prev = map[mediaId];
    map[mediaId] = {
      ...prev,
      ...entry,
    };
    localStorage.setItem(getScopedProgressStorageKey(safeProfile, safeAccount), JSON.stringify(map));
    return map[mediaId];
  } catch {
    // Ignore storage quota errors
  }
  return entry;
}

export function removeWatchProgress(
  mediaId: string,
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    const map = getProgressMap(safeProfile, safeAccount);
    delete map[mediaId];
    localStorage.setItem(getScopedProgressStorageKey(safeProfile, safeAccount), JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function clearAllWatchProgress(
  profileId = getActiveProfileId(),
  accountId = getActiveProgressAccountId()
): void {
  const safeAccount = normalizeAccountScope(accountId);
  const safeProfile = (profileId || 'default').trim() || 'default';
  try {
    localStorage.removeItem(getScopedProgressStorageKey(safeProfile, safeAccount));
    if (safeAccount === 'household') {
      localStorage.removeItem(`${PROGRESS_KEY_PREFIX}${safeProfile}`);
      if (safeProfile === 'default') {
        localStorage.removeItem(LEGACY_PROGRESS_KEY);
      }
    }
  } catch {
    // Ignore
  }
}

const CLIENT_DEVICE_ID_KEY = 'playon_client_device_id';
const LEGACY_CLIENT_DEVICE_ID_KEY = 'librestream_client_device_id';

export function getClientDeviceId(): string {
  try {
    const existing =
      localStorage.getItem(CLIENT_DEVICE_ID_KEY) ||
      localStorage.getItem(LEGACY_CLIENT_DEVICE_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) {
      return existing;
    }
    const generated = `dev-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    localStorage.setItem(CLIENT_DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return 'dev-web-client';
  }
}

export function getClientDeviceMeta(): {
  deviceId: string;
  deviceName: string;
  deviceType: 'windows' | 'android' | 'firestick' | 'tv' | 'ios' | 'macos' | 'linux' | 'web';
} {
  const deviceId = getClientDeviceId();
  if (typeof navigator === 'undefined') {
    return { deviceId, deviceName: 'Client PlayOn', deviceType: 'web' };
  }
  const ua = navigator.userAgent || '';
  const search = typeof window !== 'undefined' ? window.location.search : '';
  if (search.includes('mode=tv')) {
    return { deviceId, deviceName: 'TV / Récepteur Cast', deviceType: 'tv' };
  }
  if (/AFT[A-Z0-9]+|FireTV|Silk/i.test(ua)) {
    return { deviceId, deviceName: 'Amazon Fire TV Stick', deviceType: 'firestick' };
  }
  if (/Android/i.test(ua)) {
    return { deviceId, deviceName: 'Android Mobile / APK', deviceType: 'android' };
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return { deviceId, deviceName: 'iPhone / iPad Safari', deviceType: 'ios' };
  }
  if (/Windows/i.test(ua)) {
    const browser = /Edg\//.test(ua)
      ? 'Edge'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : 'App Windows';
    return { deviceId, deviceName: `Windows · ${browser}`, deviceType: 'windows' };
  }
  if (/Macintosh|Mac OS X/i.test(ua)) {
    return { deviceId, deviceName: 'macOS · Navigateur', deviceType: 'macos' };
  }
  if (/Linux/i.test(ua)) {
    return { deviceId, deviceName: 'Linux · Navigateur', deviceType: 'linux' };
  }
  return { deviceId, deviceName: 'Navigateur Web', deviceType: 'web' };
}

