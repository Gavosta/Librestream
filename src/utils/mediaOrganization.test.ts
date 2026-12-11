import assert from 'node:assert/strict';
import test from 'node:test';
import type { MediaItem } from '../types/media';
import { buildLibraryShelves, RECENT_SHELF_LIMIT } from './mediaOrganization';

function mediaItem(
  id: string,
  category: MediaItem['category'],
  createdAt: string,
  details: Partial<MediaItem> = {}
): MediaItem {
  return {
    id,
    title: id,
    subtitle: '',
    description: '',
    category,
    genre: 'Action',
    mediaKind: 'video',
    year: 2025,
    durationSec: 120,
    resolution: '',
    codec: '',
    sizeBytes: 1,
    filename: `${id}.mp4`,
    posterUrl: '',
    createdAt,
    isSample: false,
    visibility: 'external',
    ...details,
  };
}

test('buildLibraryShelves caps recent films at 70 and keeps series out of film genres', () => {
  const films = Array.from({ length: 80 }, (_, index) =>
    mediaItem(
      `film-${index}`,
      'Film',
      new Date(Date.UTC(2025, 0, index + 1)).toISOString()
    )
  );
  const episodes = [
    mediaItem('series-1', 'Séries', '2025-01-01T00:00:00.000Z', {
      seriesName: 'Example Show',
      seasonNumber: 1,
      episodeNumber: 1,
    }),
    mediaItem('series-2', 'Séries', '2025-01-02T00:00:00.000Z', {
      seriesName: 'Example Show',
      seasonNumber: 1,
      episodeNumber: 2,
    }),
  ];

  const shelves = buildLibraryShelves([...films, ...episodes]);
  const recentFilms = shelves.find((shelf) => shelf.filterKind === 'recent-films');
  const allSeries = shelves.find((shelf) => shelf.filterKind === 'all-series');
  const recentSeries = shelves.find((shelf) => shelf.filterKind === 'recent-series');
  const genreShelves = shelves.filter((shelf) => shelf.filterKind === 'genre');

  assert.equal(RECENT_SHELF_LIMIT, 70);
  assert.equal(recentFilms?.entries.length, 70);
  assert.equal(recentFilms?.entries[0]?.item.id, 'film-79');
  assert.equal(allSeries?.title, 'Séries');
  assert.equal(allSeries?.entries.length, 1);
  assert.equal(recentSeries?.entries.length, 1);
  assert.equal(
    genreShelves.some((shelf) => shelf.entries.some((entry) => entry.item.category === 'Séries')),
    false
  );
});
