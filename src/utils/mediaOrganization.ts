import type { MediaCategory, MediaItem } from '../types/media';

const CATEGORY_DIR_ALIASES: Record<string, MediaCategory> = {
  film: 'Film',
  films: 'Film',
  movie: 'Film',
  movies: 'Film',
  cinema: 'Film',
  'long-metrage': 'Film',
  'longs-metrages': 'Film',
  serie: 'Séries',
  series: 'Séries',
  tv: 'Séries',
  show: 'Séries',
  shows: 'Séries',
  emission: 'Séries',
  emissions: 'Séries',
  musique: 'Musique',
  music: 'Musique',
  audio: 'Musique',
  album: 'Musique',
  albums: 'Musique',
  chanson: 'Musique',
  chansons: 'Musique',
  documentaire: 'Documentaire',
  documentaires: 'Documentaire',
  documentary: 'Documentaire',
  documentaries: 'Documentaire',
  doc: 'Documentaire',
  docs: 'Documentaire',
  animation: 'Animation',
  animations: 'Animation',
  anime: 'Animation',
  animes: 'Animation',
  cartoon: 'Animation',
  cartoons: 'Animation',
  'dessin anime': 'Animation',
  'dessins animes': 'Animation',
  podcast: 'Podcast',
  podcasts: 'Podcast',
  personnel: 'Personnel',
  perso: 'Personnel',
  personal: 'Personnel',
  archive: 'Personnel',
  archives: 'Personnel',
  'home-video': 'Personnel',
  'home video': 'Personnel',
};

const CANONICAL_GENRES: Record<string, string> = {
  action: 'Action',
  aventure: 'Aventure',
  adventure: 'Aventure',
  comedie: 'Comédie',
  comedy: 'Comédie',
  drame: 'Drame',
  drama: 'Drame',
  horreur: 'Horreur',
  horror: 'Horreur',
  epouvante: 'Épouvante',
  thriller: 'Thriller',
  suspense: 'Suspense',
  policier: 'Policier',
  polar: 'Polar',
  crime: 'Policier',
  'science-fiction': 'Science-Fiction',
  'science fiction': 'Science-Fiction',
  scifi: 'Sci-Fi',
  'sci-fi': 'Sci-Fi',
  sf: 'Sci-Fi',
  fantastique: 'Fantastique',
  fantasy: 'Fantastique',
  romance: 'Romance',
  romantique: 'Romance',
  'comedie romantique': 'Comédie romantique',
  famille: 'Famille',
  family: 'Famille',
  jeunesse: 'Jeunesse',
  enfants: 'Jeunesse',
  kids: 'Jeunesse',
  guerre: 'Guerre',
  war: 'Guerre',
  western: 'Western',
  historique: 'Historique',
  histoire: 'Histoire',
  history: 'Histoire',
  biopic: 'Biopic',
  biographie: 'Biopic',
  biography: 'Biopic',
  musical: 'Musical',
  'comedie musicale': 'Comédie musicale',
  mystere: 'Mystère',
  mystery: 'Mystère',
  sport: 'Sport',
  sports: 'Sport',
  'super-heros': 'Super-Héros',
  superheros: 'Super-Héros',
  superhero: 'Super-Héros',
  'arts martiaux': 'Arts Martiaux',
  'martial arts': 'Arts Martiaux',
  manga: 'Manga',
  mangas: 'Manga',
  spectacle: 'Spectacle',
  humour: 'Humour',
  'stand-up': 'Stand-Up',
  standup: 'Stand-Up',
  concert: 'Concert',
  concerts: 'Concert',
  noel: 'Noël',
  christmas: 'Noël',
  catastrophe: 'Catastrophe',
  espionnage: 'Espionnage',
  spy: 'Espionnage',
  peplum: 'Péplum',
  classique: 'Classiques',
  classiques: 'Classiques',
  independant: 'Indépendant',
  marvel: 'Marvel',
  dc: 'DC Comics',
  disney: 'Disney',
  pixar: 'Pixar',
  ghibli: 'Studio Ghibli',
  rock: 'Rock',
  pop: 'Pop',
  jazz: 'Jazz',
  rap: 'Rap & Hip-Hop',
  electro: 'Électro',
  classique_music: 'Classique',
  nature: 'Nature',
  science: 'Science',
  espace: 'Espace',
  technologie: 'Technologie',
  voyage: 'Voyage',
};

const GENERIC_ROOT_CONTAINERS = new Set([
  'playon',
  'librestream',
  'media',
  'medias',
  'uploads',
  'data',
  'users',
  'user',
  'home',
  'mnt',
  'volumes',
  'volume',
  'downloads',
  'download',
  'telechargements',
  'public',
  'desktop',
  'documents',
  'video',
  'videos',
  'share',
  'shared',
  'partage',
  'storage',
  'disk',
  'drive',
  'library',
  'bibliotheque',
  'nas',
]);

const WRAPPER_DIR_REGEX =
  /^(?:season|saison|series|s|disc|disque|cd|part|partie|volume|vol)\s*\d+$|^(?:extras?|bonus|featurettes?|samples?|subs?|subtitles?|sous[-_\s]?titres?|video_ts|bdmv|stream|audio|tracks?|trailers?|bande[-_\s]?annonce|2160p|1080p|720p|480p|4k|uhd|hdr|vf|vostfr|multi)$/i;

export function normalizeDirectoryToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectCategoryFromDirSegment(segment: string): MediaCategory | null {
  const norm = normalizeDirectoryToken(segment);
  return CATEGORY_DIR_ALIASES[norm] || null;
}

export function isKnownGenreSegment(segment: string): boolean {
  const norm = normalizeDirectoryToken(segment);
  return Boolean(CANONICAL_GENRES[norm]);
}

export function isGenreOrCategoryDirectory(segment: string): boolean {
  return Boolean(detectCategoryFromDirSegment(segment) || isKnownGenreSegment(segment));
}

export function formatGenreLabel(segment: string): string {
  const cleaned = segment
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const norm = normalizeDirectoryToken(cleaned);
  if (CANONICAL_GENRES[norm]) {
    return CANONICAL_GENRES[norm];
  }

  return cleaned
    .split(/(\s+|-)/)
    .map((part) => {
      if (part === '-' || /^\s+$/.test(part)) return part;
      if (!part) return part;
      if (part.length <= 3 && part === part.toUpperCase() && /^[A-Z0-9]+$/.test(part)) {
        return part;
      }
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join('');
}

function normalizeTitleForComparison(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(?:19\d{2}|20\d{2})\s*\)/g, ' ')
    .replace(/\b(19\d{2}|20[0-3]\d)\b/g, ' ')
    .replace(/[._-]+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitPathDirectories(rawPath: string): string[] {
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized) return [];
  const parts = normalized.split('/').map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 1) return [];
  // Drop filename (last segment)
  const dirParts = parts.slice(0, -1);
  // Drop Windows drive letter like C: or D:
  return dirParts.filter((seg, idx) => !(idx === 0 && /^[a-zA-Z]:$/.test(seg)));
}

export interface DirectoryMediaContext {
  categoryFromPath?: MediaCategory;
  genre?: string;
  folderTrail: string[];
}

const dirContextMemo = new Map<string, DirectoryMediaContext>();
const mediaGenreMemo = new Map<string, string>();
const mediaBreadcrumbMemo = new Map<string, string>();
const MAX_MEMO_ENTRIES = 4000;

function setBoundedMemo<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.size >= MAX_MEMO_ENTRIES) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, value);
}

export function extractDirectoryMediaContext(opts: {
  sourcePath?: string;
  rootFolderPath?: string;
  title?: string;
  seriesName?: string;
  filename?: string;
}): DirectoryMediaContext {
  const rawPath = (opts.sourcePath || '').trim();
  if (!rawPath) {
    return { folderTrail: [] };
  }

  const cacheKey = `${rawPath}|${opts.rootFolderPath || ''}|${opts.title || ''}|${opts.seriesName || ''}|${opts.filename || ''}`;
  const cached = dirContextMemo.get(cacheKey);
  if (cached) return cached;

  const allDirs = splitPathDirectories(rawPath);
  if (allDirs.length === 0) {
    const empty = { folderTrail: [] };
    setBoundedMemo(dirContextMemo, cacheKey, empty);
    return empty;
  }

  let workingDirs = allDirs;
  if (opts.rootFolderPath) {
    const rootNorm = opts.rootFolderPath.replace(/\\/g, '/').replace(/\/+$/, '').trim();
    const fullNorm = rawPath.replace(/\\/g, '/').trim();
    const isWinLike = /^[a-zA-Z]:/.test(rootNorm) || /^[a-zA-Z]:/.test(fullNorm);
    const matchesRoot = isWinLike
      ? fullNorm.toLowerCase().startsWith(rootNorm.toLowerCase() + '/')
      : fullNorm.startsWith(rootNorm + '/');
    if (matchesRoot) {
      const rel = fullNorm.slice(rootNorm.length + 1);
      const relParts = rel.split('/').map((s) => s.trim()).filter(Boolean);
      const relDirs = relParts.length > 1 ? relParts.slice(0, -1) : [];
      const rootBase = rootNorm.split('/').filter(Boolean).pop();
      // If root itself is a category or genre folder (e.g. C:\playon\film or C:\playon\film\action), preserve it for context
      if (rootBase && isGenreOrCategoryDirectory(rootBase)) {
        workingDirs = [rootBase, ...relDirs];
      } else if (relDirs.length > 0) {
        workingDirs = relDirs;
      }
    }
  }

  // Filter out technical / season wrapper dirs
  const cleanDirs = workingDirs.filter((seg) => !WRAPPER_DIR_REGEX.test(seg));
  if (cleanDirs.length === 0) {
    const empty = { folderTrail: [] };
    setBoundedMemo(dirContextMemo, cacheKey, empty);
    return empty;
  }

  const normTitle = opts.title ? normalizeTitleForComparison(opts.title) : '';
  const normSeries = opts.seriesName ? normalizeTitleForComparison(opts.seriesName) : '';
  const normFileStem = opts.filename
    ? normalizeTitleForComparison(opts.filename.replace(/\.[^.]+$/, ''))
    : '';

  const isOwnTitleFolder = (seg: string): boolean => {
    if (isGenreOrCategoryDirectory(seg)) return false;
    const normSeg = normalizeTitleForComparison(seg);
    if (!normSeg) return false;
    const compactSeg = normSeg.replace(/\s+/g, '');
    if (normSeries) {
      const compactSeries = normSeries.replace(/\s+/g, '');
      if (
        normSeg === normSeries ||
        normSeg.includes(normSeries) ||
        normSeries.includes(normSeg) ||
        compactSeg === compactSeries
      ) {
        return true;
      }
    }
    if (normTitle) {
      const compactTitle = normTitle.replace(/\s+/g, '');
      if (
        normSeg === normTitle ||
        normSeg.includes(normTitle) ||
        normTitle.includes(normSeg) ||
        compactSeg === compactTitle
      ) {
        return true;
      }
    }
    if (normFileStem && normFileStem.length >= 4) {
      const compactStem = normFileStem.replace(/\s+/g, '');
      if (
        normSeg === normFileStem ||
        normFileStem.startsWith(normSeg) ||
        compactSeg === compactStem
      ) {
        return true;
      }
    }
    return false;
  };

  // Find the deepest category marker (e.g., "film", "series", "documentaire", "musique")
  let categoryIdx = -1;
  let categoryFromPath: MediaCategory | undefined;
  for (let i = 0; i < cleanDirs.length; i++) {
    const detected = detectCategoryFromDirSegment(cleanDirs[i]);
    if (detected) {
      categoryIdx = i;
      categoryFromPath = detected;
    }
  }

  // Case 1: Category marker found (e.g. /c:/playon/film/action/titre du film/video.mp4)
  if (categoryIdx >= 0) {
    const afterCategory = cleanDirs.slice(categoryIdx + 1);
    const meaningfulAfter = afterCategory.filter((seg, idx) => {
      if (idx === afterCategory.length - 1 && isOwnTitleFolder(seg)) return false;
      return true;
    });

    const genreSegment = meaningfulAfter[0];
    const genre = genreSegment ? formatGenreLabel(genreSegment) : undefined;
    const trail = [cleanDirs[categoryIdx], ...meaningfulAfter].filter(Boolean);
    const res = { categoryFromPath, genre: genre || undefined, folderTrail: trail };
    setBoundedMemo(dirContextMemo, cacheKey, res);
    return res;
  }

  // Case 2: No explicit category folder in path — strip generic roots (playon, users, media, ...)
  const nonGenericDirs = cleanDirs.filter((seg) => !GENERIC_ROOT_CONTAINERS.has(normalizeDirectoryToken(seg)));
  const candidates = nonGenericDirs.filter((seg, idx) => {
    if (idx === nonGenericDirs.length - 1 && isOwnTitleFolder(seg)) return false;
    return true;
  });

  if (candidates.length > 0) {
    // Prefer an explicitly recognized genre folder if present, otherwise take the primary subfolder
    const knownGenre = candidates.find((seg) => isKnownGenreSegment(seg));
    const chosen = knownGenre || candidates[0];
    const genre = chosen ? formatGenreLabel(chosen) : undefined;
    const res = { genre: genre || undefined, folderTrail: candidates };
    setBoundedMemo(dirContextMemo, cacheKey, res);
    return res;
  }

  const empty = { folderTrail: [] };
  setBoundedMemo(dirContextMemo, cacheKey, empty);
  return empty;
}

export function getMediaGenre(item: Pick<MediaItem, 'genre' | 'sourcePath' | 'title' | 'seriesName' | 'filename'>): string {
  const cacheKey = `${item.genre || ''}|${item.sourcePath || ''}|${item.title || ''}|${item.seriesName || ''}|${item.filename || ''}`;
  const cached = mediaGenreMemo.get(cacheKey);
  if (cached !== undefined) return cached;

  let result = '';
  if (item.genre && item.genre.trim()) {
    result = formatGenreLabel(item.genre);
  } else {
    const ctx = extractDirectoryMediaContext({
      sourcePath: item.sourcePath,
      title: item.title,
      seriesName: item.seriesName,
      filename: item.filename,
    });
    result = ctx.genre || '';
  }
  setBoundedMemo(mediaGenreMemo, cacheKey, result);
  return result;
}

export function getMediaFolderBreadcrumb(item: Pick<MediaItem, 'sourcePath' | 'title' | 'seriesName' | 'filename' | 'category' | 'genre'>): string {
  const cacheKey = `${item.sourcePath || ''}|${item.title || ''}|${item.seriesName || ''}|${item.filename || ''}|${item.category}|${item.genre || ''}`;
  const cached = mediaBreadcrumbMemo.get(cacheKey);
  if (cached !== undefined) return cached;

  const ctx = extractDirectoryMediaContext({
    sourcePath: item.sourcePath,
    title: item.title,
    seriesName: item.seriesName,
    filename: item.filename,
  });
  let result = '';
  if (ctx.folderTrail.length > 0) {
    result = ctx.folderTrail.map((part) => formatGenreLabel(part)).join(' / ');
  } else {
    const genre = item.genre ? formatGenreLabel(item.genre) : '';
    result = genre ? `${item.category} / ${genre}` : item.category;
  }
  setBoundedMemo(mediaBreadcrumbMemo, cacheKey, result);
  return result;
}

const THREE_WEEKS_MS = 21 * 24 * 60 * 60 * 1000;

function parseIsoDateUtcMidday(rawDate: string): { year: number; ms: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDate.trim());
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day, 12, 0, 0);
  return Number.isFinite(ms) ? { year, ms } : null;
}

export function isMovieReleasedWithinLastThreeWeeksCurrentYear(
  item: MediaItem,
  referenceNowMs = Date.now()
): boolean {
  const isSeries =
    item.category === 'Séries' ||
    Boolean(item.seriesName && item.seriesName.trim()) ||
    item.seasonNumber !== undefined ||
    item.episodeNumber !== undefined;

  if (isSeries) return false;
  if (item.category !== 'Film') return false;

  const currentYear = new Date(referenceNowMs).getFullYear();
  if (item.year !== currentYear) return false;

  const windowStart = referenceNowMs - THREE_WEEKS_MS;
  const windowEnd = referenceNowMs + 24 * 60 * 60 * 1000;

  if (item.releaseDate && item.releaseDate.trim().length >= 10) {
    const parsedUtc = parseIsoDateUtcMidday(item.releaseDate);
    if (parsedUtc) {
      return (
        parsedUtc.year === currentYear &&
        parsedUtc.ms >= windowStart &&
        parsedUtc.ms <= windowEnd
      );
    }
    const parsed = Date.parse(item.releaseDate.trim());
    if (Number.isFinite(parsed)) {
      return new Date(parsed).getFullYear() === currentYear && parsed >= windowStart && parsed <= windowEnd;
    }
  }

  // Fallback when exact releaseDate is unknown: item belongs to current year and was indexed/added within the last 3 weeks
  const createdMs = Date.parse(item.createdAt || '');
  if (Number.isFinite(createdMs)) {
    return createdMs >= windowStart && createdMs <= windowEnd;
  }

  return false;
}

export function createRandomShuffleSeed(): number {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
      const buf = new Uint32Array(1);
      globalThis.crypto.getRandomValues(buf);
      const val = (buf[0] ^ (Date.now() & 0xffffffff)) >>> 0;
      return val || 1;
    }
  } catch {
    // Fallback below
  }
  return ((Math.floor(Math.random() * 0x7fffffff) ^ Date.now()) >>> 0) || 1;
}

export function seededShuffleArray<T>(items: T[], seed: number): T[] {
  const copy = [...items];
  let state = (seed >>> 0) || 1;
  for (let i = copy.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export interface DisplayMediaGroup {
  item: MediaItem;
  isGroupedSeries: boolean;
  episodeCount: number;
  seasonCount: number;
}

export function groupCatalogSeriesForDisplay(
  items: MediaItem[],
  progressMap?: Record<string, { positionSec?: number; updatedAt?: number }>
): DisplayMediaGroup[] {
  const out: Array<{ order: number; groupKey: string | null; items: MediaItem[] }> = [];
  const seriesBuckets = new Map<string, { order: number; groupKey: string; items: MediaItem[] }>();

  items.forEach((item, index) => {
    const rawSeries = (item.seriesName || '').trim();
    const isSeries =
      Boolean(rawSeries) &&
      (item.category === 'Séries' ||
        item.category === 'Animation' ||
        item.seasonNumber !== undefined ||
        item.episodeNumber !== undefined);
    if (!isSeries) {
      out.push({ order: index, groupKey: null, items: [item] });
      return;
    }
    const normSeries = rawSeries
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    const key = `${item.category.toLowerCase()}::${normSeries}`;
    let bucket = seriesBuckets.get(key);
    if (!bucket) {
      bucket = { order: index, groupKey: key, items: [] };
      seriesBuckets.set(key, bucket);
      out.push(bucket);
    }
    bucket.items.push(item);
  });

  return out.map((entry) => {
    if (!entry.groupKey || entry.items.length === 1) {
      const single = entry.items[0];
      const hasSeries = Boolean((single.seriesName || '').trim());
      return {
        item: single,
        isGroupedSeries: hasSeries && single.category === 'Séries',
        episodeCount: 1,
        seasonCount: single.seasonNumber ? 1 : 0,
      };
    }

    const seasons = new Set<number>();
    let best = entry.items[0];
    let bestScore = -Infinity;

    for (const candidate of entry.items) {
      seasons.add(candidate.seasonNumber || 1);
      let score = 0;
      if (candidate.posterUrl) score += 100;
      if (candidate.backdropUrl) score += 40;
      const prog = progressMap?.[candidate.id];
      if (prog && (prog.positionSec || 0) > 2) {
        score += 200;
      }
      // Prefer earlier season/episode as clean default cover
      const s = candidate.seasonNumber || 1;
      const e = candidate.episodeNumber || 1;
      score -= s * 0.5 + e * 0.01;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    // Ensure poster/backdrop fallback from any sibling episode if best lacks artwork
    const fallbackPoster =
      best.posterUrl || entry.items.find((ep) => ep.posterUrl)?.posterUrl || '';
    const fallbackBackdrop =
      best.backdropUrl || entry.items.find((ep) => ep.backdropUrl)?.backdropUrl || '';
    const rep: MediaItem =
      fallbackPoster !== best.posterUrl || fallbackBackdrop !== best.backdropUrl
        ? { ...best, posterUrl: fallbackPoster, backdropUrl: fallbackBackdrop }
        : best;

    return {
      item: rep,
      isGroupedSeries: true,
      episodeCount: entry.items.length,
      seasonCount: seasons.size,
    };
  });
}
