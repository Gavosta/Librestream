import type { MediaItem } from '../types/media';

function normalizeFollowLabel(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

export function getContentFollowKey(
  item: Pick<MediaItem, 'category' | 'seriesName' | 'collectionName' | 'seasonNumber' | 'episodeNumber'>
): string | null {
  const isSeries =
    item.category === 'Séries' ||
    item.seasonNumber !== undefined ||
    item.episodeNumber !== undefined;
  const label = isSeries ? item.seriesName : item.collectionName;
  const normalized = label ? normalizeFollowLabel(label) : '';
  if (!normalized) return null;
  return `${isSeries ? 'series' : 'film'}:${normalized}`;
}
