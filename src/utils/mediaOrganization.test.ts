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

test('buildLibraryShelves sorts Nouveautés Films and Séries by year descending from current year', () => {
  const refNowMs = Date.UTC(2026, 11, 11);
  const films: MediaItem[] = [
    mediaItem('film-2023-newer', 'Film', '2026-12-10T10:00:00.000Z', { year: 2023 }),
    mediaItem('film-2025', 'Film', '2026-12-08T10:00:00.000Z', { year: 2025 }),
    mediaItem('film-2026-older', 'Film', '2026-12-01T10:00:00.000Z', { year: 2026 }),
    mediaItem('film-2026-newer', 'Film', '2026-12-09T10:00:00.000Z', { year: 2026 }),
    mediaItem('film-2024', 'Film', '2026-12-07T10:00:00.000Z', { year: 2024 }),
  ];

  const series: MediaItem[] = [
    mediaItem('ser-2022', 'Séries', '2026-12-10T12:00:00.000Z', {
      seriesName: 'Our House',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2022,
    }),
    mediaItem('ser-2025', 'Séries', '2026-12-09T12:00:00.000Z', {
      seriesName: 'Yellowjackets',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2025,
    }),
    mediaItem('ser-2026', 'Séries', '2026-12-01T12:00:00.000Z', {
      seriesName: 'Hamish',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2026,
    }),
    mediaItem('ser-2024', 'Séries', '2026-12-08T12:00:00.000Z', {
      seriesName: 'Tulsa King',
      seasonNumber: 2,
      episodeNumber: 1,
      year: 2024,
    }),
  ];

  const shelves = buildLibraryShelves([...films, ...series], {}, refNowMs);
  const recentFilms = shelves.find((s) => s.filterKind === 'recent-films');
  const recentSeries = shelves.find((s) => s.filterKind === 'recent-series');

  assert.deepEqual(
    recentFilms?.entries.map((e) => e.item.id),
    ['film-2026-newer', 'film-2026-older', 'film-2025', 'film-2024', 'film-2023-newer']
  );
  assert.deepEqual(
    recentSeries?.entries.map((e) => e.item.seriesName),
    ['Hamish', 'Yellowjackets', 'Tulsa King', 'Our House']
  );
});

test('buildLibraryShelves builds recent-seasons for single-episode seasons with zero duplicate cover art', () => {
  const refNowMs = Date.UTC(2026, 11, 11);
  const episodes: MediaItem[] = [
    // Show A: Season 1 and Season 2 share the exact same cover art URL -> keep only newest Season 2
    mediaItem('a-s1e1', 'Séries', '2026-12-01T00:00:00.000Z', {
      seriesName: 'Alpha Show',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2024,
      posterUrl: 'https://img.example.com/alpha.jpg',
    }),
    mediaItem('a-s2e1', 'Séries', '2026-12-10T00:00:00.000Z', {
      seriesName: 'Alpha Show',
      seasonNumber: 2,
      episodeNumber: 1,
      year: 2026,
      posterUrl: '/api/covers/ext?url=https%3A%2F%2Fimg.example.com%2Falpha.jpg&variant=thumb',
    }),
    // Show A Season 3 has a distinct season-specific poster -> allowed alongside Season 2
    mediaItem('a-s3e1', 'Séries', '2026-12-11T00:00:00.000Z', {
      seriesName: 'Alpha Show',
      seasonNumber: 3,
      episodeNumber: 1,
      year: 2026,
      posterUrl: 'https://img.example.com/alpha-s3.jpg',
    }),
    // Show B: Season 1 with 2 episodes
    mediaItem('b-s1e1', 'Séries', '2026-12-05T00:00:00.000Z', {
      seriesName: 'Beta Show',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2025,
      posterUrl: 'https://img.example.com/beta.jpg',
    }),
    mediaItem('b-s1e2', 'Séries', '2026-12-06T00:00:00.000Z', {
      seriesName: 'Beta Show',
      seasonNumber: 1,
      episodeNumber: 2,
      year: 2025,
      posterUrl: 'https://img.example.com/beta.jpg',
    }),
  ];

  const shelves = buildLibraryShelves(episodes, {}, refNowMs);
  const recentSeasons = shelves.find((s) => s.filterKind === 'recent-seasons');

  assert.ok(recentSeasons);
  assert.equal(recentSeasons?.title, 'Nouvelles saisons ajoutées');
  assert.deepEqual(
    recentSeasons?.entries.map((e) => `${e.item.seriesName}:S${e.seasonNumber}:${e.seasonEpisodeCount}`),
    ['Alpha Show:S3:1', 'Alpha Show:S2:1', 'Beta Show:S1:2']
  );
});

