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

const PROGRESS_KEY = 'librestream_watch_progress_v1';

export function getSavedProgress(mediaId: string): number {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    return typeof map[mediaId] === 'number' ? map[mediaId] : 0;
  } catch {
    return 0;
  }
}

export function saveWatchProgress(mediaId: string, seconds: number, disabled: boolean): void {
  if (disabled) return;
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[mediaId] = Math.floor(seconds);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAllWatchProgress(): void {
  try {
    localStorage.removeItem(PROGRESS_KEY);
  } catch {
    // Ignore
  }
}
