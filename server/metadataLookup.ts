import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MediaCategory, MediaKind } from '../src/types/media.ts';
import {
  extractDirectoryMediaContext,
  isGenreOrCategoryDirectory,
} from '../src/utils/mediaOrganization.ts';

export interface ParsedFilenameInfo {
  cleanTitle: string;
  year?: number;
  seriesName?: string;
  artistName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  detectedCategory?: MediaCategory;
  detectedGenre?: string;
}

export interface MetadataCandidate {
  id: string;
  title: string;
  year?: number;
  releaseDate?: string;
  category: MediaCategory;
  description: string;
  posterUrl: string;
  backdropUrl?: string;
  seriesName?: string;
  actors?: string[];
  source: 'IMDb' | 'TVMaze' | 'iTunes' | 'Wikipedia';
  externalId?: string;
}

const RELEASE_NOISE_REGEX =
  /\b(2160p|1080p|720p|480p|4k|uhd|hdr|hdr10|dv|dolby|vision|bluray|bdrip|brrip|webrip|web[-.\s]?dl|hdrip|dvdrip|cam|ts|hdts|remux|x264|x265|h264|h265|hevc|av1|xvid|divx|10bit|aac|ac3|eac3|dts|dtshd|truehd|atmos|flac|mp3|french|truefrench|vff|vfq|vostfr|multi|subfrench|eng|vo|proper|repack|extended|unrated|directors\.?cut|complete)\b/gi;

const GENERIC_WRAPPER_DIR_REGEX =
  /^(?:season|saison|series|s|disc|disque|cd|part|partie|volume|vol)\s*\d+$|^(?:extras?|bonus|featurettes?|samples?|subs?|subtitles?|sous[-_\s]?titres?|video_ts|bdmv|stream|audio|tracks?|trailers?|bande[-_\s]?annonce)$/i;

const GENERIC_MEDIA_FILENAME_REGEX =
  /^(?:video|movie|film|media|main|feature|stream|track|audio|song|piste|episode|ep|disc|cd|part|partie|clip|output|recording|vid|mov|img)?[\s._-]*\d{0,4}$|^s\d{1,2}\s*e\d{1,3}$|^\d{1,2}x\d{1,3}$/i;

export function extractExplicitYearFromText(raw: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(2160p|1080p|720p|480p|x264|x265|h264|h265)\b/gi, ' ');
  const matches = [...cleaned.matchAll(/\b(19\d{2}|20[0-3]\d)\b/g)];
  if (matches.length === 0) return undefined;
  const last = matches[matches.length - 1];
  const parsed = parseInt(last[1], 10);
  return parsed >= 1900 && parsed <= 2035 ? parsed : undefined;
}

function normalizeLookupText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeTitleSimilarityScore(query: string, candidateTitle: string): number {
  const nq = normalizeLookupText(query);
  const nc = normalizeLookupText(candidateTitle);
  if (!nq || !nc) return 0;
  if (nq === nc) return 120;

  // Strip common French/English wrapper tokens for closer core comparison
  const stripWrappers = (s: string) =>
    s
      .replace(/\b(?:le film|the movie|film|movie|part|partie|edition|integrale)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const sq = stripWrappers(nq);
  const sc = stripWrappers(nc);
  if (sq && sc && sq === sc) return 105;

  let score = 0;
  if (nc.startsWith(nq) || nq.startsWith(nc)) score += 55;
  else if (nc.includes(nq) || nq.includes(nc)) score += 40;

  const stop = new Set(['le', 'la', 'les', 'de', 'du', 'des', 'un', 'une', 'et', 'en', 'the', 'of', 'and', 'in', 'a', 'an']);
  const qTokens = (sq || nq).split(' ').filter((w) => w.length >= 2 && !stop.has(w));
  const cTokens = new Set((sc || nc).split(' ').filter((w) => w.length >= 2 && !stop.has(w)));
  if (qTokens.length > 0 && cTokens.size > 0) {
    let hits = 0;
    for (const t of qTokens) {
      if (cTokens.has(t)) hits += 1;
    }
    const recall = hits / qTokens.length;
    const precision = hits / cTokens.size;
    score += Math.round((recall * 0.7 + precision * 0.3) * 75);
  }
  return score;
}

function scoreImdbEntryMatch(opts: {
  query: string;
  candidateTitle: string;
  qid?: string;
  qLabel?: string;
  fallbackCategory: MediaCategory;
  preferredYear?: number;
  candidateYear?: number;
  hasImage: boolean;
}): number {
  let score = computeTitleSimilarityScore(opts.query, opts.candidateTitle);
  const qid = (opts.qid || opts.qLabel || '').toLowerCase();
  const isSeriesTarget = opts.fallbackCategory === 'Séries';

  if (qid.includes('videogame') || qid.includes('musicvideo') || qid.includes('podcast')) {
    score -= 90;
  } else if (isSeriesTarget) {
    if (qid.includes('tvseries') || qid.includes('tvminiseries') || qid.includes('tv')) score += 40;
    else if (qid.includes('movie') || qid.includes('feature')) score -= 25;
  } else {
    if (qid.includes('movie') || qid.includes('feature') || qid.includes('tvmovie')) score += 35;
    else if (qid.includes('tvseries') || qid.includes('tvminiseries')) score -= 30;
  }

  if (opts.preferredYear && opts.preferredYear >= 1900 && opts.candidateYear) {
    const diff = Math.abs(opts.preferredYear - opts.candidateYear);
    if (diff === 0) score += 45;
    else if (diff === 1) score += 20;
    else if (diff > 4) score -= 25;
  }

  if (opts.hasImage) score += 10;
  return score;
}

function buildImdbQueryVariants(query: string): string[] {
  const cleaned = query
    .replace(RELEASE_NOISE_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const variants: string[] = [];
  const push = (v: string) => {
    const t = v.trim();
    if (t.length >= 2 && !variants.some((x) => x.toLowerCase() === t.toLowerCase())) {
      variants.push(t);
    }
  };
  push(cleaned);

  // Handle patterns like "Pokémon Le Film 6 – Jirachi le génie des vœux" -> "Pokémon Jirachi" & "Jirachi le génie des vœux"
  const filmNumMatch = /^(.+?)\s+(?:le\s+film|the\s+movie|film|movie)\s*\d{0,2}\s*[-–:]\s*(.+)$/i.exec(
    cleaned
  );
  if (filmNumMatch) {
    const franchise = filmNumMatch[1].trim();
    const subtitle = filmNumMatch[2].trim();
    const subFirstWords = subtitle.split(/\s+/).slice(0, 3).join(' ');
    push(`${franchise} ${subFirstWords}`);
    push(subtitle);
  }

  const sepMatch = /^(.+?)\s*[-–:]\s*(.+)$/.exec(cleaned);
  if (sepMatch) {
    if (sepMatch[2].trim().length >= 4) push(sepMatch[2].trim());
    if (sepMatch[1].trim().length >= 4) push(sepMatch[1].trim());
  }

  return variants.slice(0, 3);
}

function extractTitleAndYear(raw: string): { title: string; year?: number } {
  let working = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(?:19\d{2}|20\d{2})\s*\)/g, (m) => ` ${m.replace(/[()]/g, '').trim()} `)
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let year: number | undefined;
  const yearMatches = [...working.matchAll(/\b(19\d{2}|20[0-3]\d)\b/g)];
  if (yearMatches.length > 0) {
    const last = yearMatches[yearMatches.length - 1];
    const parsedYear = parseInt(last[1], 10);
    if (parsedYear >= 1900 && parsedYear <= 2035) {
      year = parsedYear;
      const beforeYear = working.slice(0, last.index).trim();
      if (beforeYear.length >= 2) {
        working = beforeYear;
      }
    }
  }

  working = working
    .replace(RELEASE_NOISE_REGEX, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[-–:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { title: working, year };
}

export function parseMediaFilename(
  rawName: string,
  fallbackCategory: MediaCategory = 'Film',
  mediaKind: MediaKind = 'video',
  parentFolderName?: string
): ParsedFilenameInfo {
  const baseNoExt = path.basename(rawName, path.extname(rawName));
  let working = baseNoExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(?:19\d{2}|20\d{2})\s*\)/g, (m) => ` ${m.replace(/[()]/g, '').trim()} `)
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let seasonNumber: number | undefined;
  let episodeNumber: number | undefined;
  let seriesName: string | undefined;
  let detectedCategory: MediaCategory | undefined;

  const epMatch =
    /\bS(\d{1,2})\s*E(\d{1,3})\b/i.exec(working) ||
    /\b(\d{1,2})x(\d{1,3})\b/i.exec(working);
  if (epMatch) {
    seasonNumber = parseInt(epMatch[1], 10);
    episodeNumber = parseInt(epMatch[2], 10);
    detectedCategory = 'Séries';
    const beforeEp = working.slice(0, epMatch.index).trim();
    if (beforeEp.length >= 2) {
      seriesName = beforeEp.replace(/[-–:\s]+$/, '').trim();
      working = seriesName;
    } else if (parentFolderName && !GENERIC_WRAPPER_DIR_REGEX.test(parentFolderName.trim())) {
      seriesName = extractTitleAndYear(parentFolderName).title || parentFolderName.replace(/[._-]+/g, ' ').trim();
      working = seriesName;
    }
  }

  const extracted = extractTitleAndYear(working);
  working = extracted.title;

  if (!working) {
    working = baseNoExt.replace(/[._-]+/g, ' ').trim() || 'Média PlayOn';
  }

  if (mediaKind === 'audio' && !detectedCategory) {
    detectedCategory = fallbackCategory === 'Podcast' ? 'Podcast' : 'Musique';
  }

  return {
    cleanTitle: working,
    year: extracted.year,
    seriesName,
    seasonNumber,
    episodeNumber,
    detectedCategory: detectedCategory || fallbackCategory,
  };
}

export function parseMediaFromPath(
  fullFilePath: string,
  rootFolderPath: string,
  fallbackCategory: MediaCategory = 'Film',
  mediaKind: MediaKind = 'video',
  siblingMediaCount = 1
): ParsedFilenameInfo {
  const filename = path.basename(fullFilePath);
  const baseNoExt = path.basename(filename, path.extname(filename));
  const relDir = path.dirname(path.relative(path.resolve(rootFolderPath), path.resolve(fullFilePath)));
  const rawDirs =
    relDir && relDir !== '.'
      ? relDir.split(path.sep).map((s) => s.trim()).filter(Boolean)
      : [];

  let folderSeasonNumber: number | undefined;
  for (const seg of rawDirs) {
    const seasonFolderMatch = /^(?:season|saison|series|s)\s*(\d{1,2})$/i.exec(seg);
    if (seasonFolderMatch) {
      folderSeasonNumber = parseInt(seasonFolderMatch[1], 10);
    }
  }

  const meaningfulDirs = rawDirs.filter((seg) => !GENERIC_WRAPPER_DIR_REGEX.test(seg));
  const titleCandidateDirs = meaningfulDirs.filter((seg) => !isGenreOrCategoryDirectory(seg));
  const deepestDir = titleCandidateDirs[titleCandidateDirs.length - 1];
  const parentDir =
    titleCandidateDirs.length >= 2 ? titleCandidateDirs[titleCandidateDirs.length - 2] : undefined;

  const parsedFile = parseMediaFilename(filename, fallbackCategory, mediaKind, deepestDir);
  const seasonNumber = parsedFile.seasonNumber ?? folderSeasonNumber;
  const episodeNumber = parsedFile.episodeNumber;

  const tempContext = extractDirectoryMediaContext({
    sourcePath: fullFilePath,
    rootFolderPath,
    title: parsedFile.cleanTitle,
    seriesName: parsedFile.seriesName,
    filename,
  });

  const resolvedFallbackCategory =
    tempContext.categoryFromPath || fallbackCategory;

  const isExplicitNonSeriesCategory =
    !tempContext.categoryFromPath &&
    (fallbackCategory === 'Animation' ||
      fallbackCategory === 'Documentaire' ||
      fallbackCategory === 'Podcast' ||
      fallbackCategory === 'Personnel');

  const isSeries =
    parsedFile.detectedCategory === 'Séries' ||
    resolvedFallbackCategory === 'Séries' ||
    seasonNumber !== undefined ||
    episodeNumber !== undefined;

  if (!deepestDir) {
    return {
      ...parsedFile,
      seasonNumber,
      detectedCategory:
        isSeries && !isExplicitNonSeriesCategory
          ? 'Séries'
          : tempContext.categoryFromPath ||
            (isExplicitNonSeriesCategory ? fallbackCategory : parsedFile.detectedCategory),
      detectedGenre: tempContext.genre,
    };
  }

  const dirInfo = extractTitleAndYear(deepestDir);
  const dirTitle = dirInfo.title || deepestDir.replace(/[._-]+/g, ' ').trim();
  const fileCleanedForGeneric = baseNoExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(RELEASE_NOISE_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const isGenericFile =
    !fileCleanedForGeneric || GENERIC_MEDIA_FILENAME_REGEX.test(fileCleanedForGeneric);

  if (isSeries) {
    const finalSeriesName = dirTitle || parsedFile.seriesName;
    const finalContext = extractDirectoryMediaContext({
      sourcePath: fullFilePath,
      rootFolderPath,
      title: finalSeriesName || parsedFile.cleanTitle,
      seriesName: finalSeriesName,
      filename,
    });
    const seriesCategory: MediaCategory = isExplicitNonSeriesCategory
      ? fallbackCategory
      : tempContext.categoryFromPath || 'Séries';
    return {
      cleanTitle: dirTitle || parsedFile.cleanTitle,
      year: dirInfo.year || parsedFile.year,
      seriesName: finalSeriesName,
      seasonNumber,
      episodeNumber,
      detectedCategory: seriesCategory,
      detectedGenre: finalContext.genre,
    };
  }

  if (mediaKind === 'audio') {
    const cleanedTrack = parsedFile.cleanTitle.replace(/^\d{1,3}\s*[-–.]\s*/, '').trim();
    const artistRaw = parentDir ? extractTitleAndYear(parentDir).title : undefined;
    const cleanTitle =
      isGenericFile || siblingMediaCount <= 1
        ? dirTitle || cleanedTrack || parsedFile.cleanTitle
        : cleanedTrack || dirTitle || parsedFile.cleanTitle;
    const finalContext = extractDirectoryMediaContext({
      sourcePath: fullFilePath,
      rootFolderPath,
      title: cleanTitle,
      filename,
    });
    return {
      cleanTitle,
      year: dirInfo.year || parsedFile.year,
      artistName: artistRaw || (siblingMediaCount > 1 ? dirTitle : undefined),
      detectedCategory:
        tempContext.categoryFromPath ||
        parsedFile.detectedCategory ||
        (fallbackCategory === 'Podcast' ? 'Podcast' : 'Musique'),
      detectedGenre: finalContext.genre,
    };
  }

  // Video (Film, Documentaire, Animation, Personnel): use directory title when file is in its own media directory or filename is generic
  const preferDirTitle = Boolean(dirTitle) && (siblingMediaCount <= 1 || isGenericFile);
  const cleanTitle = preferDirTitle ? dirTitle : parsedFile.cleanTitle;
  const finalContext = extractDirectoryMediaContext({
    sourcePath: fullFilePath,
    rootFolderPath,
    title: cleanTitle,
    filename,
  });

  return {
    cleanTitle,
    year: dirInfo.year || parsedFile.year,
    seriesName: parsedFile.seriesName,
    seasonNumber,
    episodeNumber,
    detectedCategory: tempContext.categoryFromPath || parsedFile.detectedCategory || fallbackCategory,
    detectedGenre: finalContext.genre,
  };
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapGenresToCategory(genres: string[], fallback: MediaCategory): MediaCategory {
  const joined = genres.join(' ').toLowerCase();
  if (joined.includes('documentary') || joined.includes('documentaire')) return 'Documentaire';
  if (joined.includes('animation') || joined.includes('anime')) return 'Animation';
  if (joined.includes('music') || joined.includes('concert') || joined.includes('musique')) {
    return 'Musique';
  }
  return fallback;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 PlayOn/1.1',
        Accept: 'application/json,text/html,*/*',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 4000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*',
        'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchImdbDetails(ttId: string): Promise<{
  description?: string;
  backdropUrl?: string;
  posterUrl?: string;
  genres?: string[];
  year?: number;
  releaseDate?: string;
  actors?: string[];
}> {
  if (!/^tt\d+$/.test(ttId)) return {};
  const html = await fetchTextWithTimeout(`https://www.imdb.com/title/${ttId}/`, 3800);
  if (!html) return {};

  try {
    const ldMatch = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html);
    let description: string | undefined;
    let posterUrl: string | undefined;
    let backdropUrl: string | undefined;
    let genres: string[] | undefined;
    let year: number | undefined;
    let releaseDate: string | undefined;
    let actors: string[] | undefined;

    if (ldMatch?.[1]) {
      const ld = JSON.parse(ldMatch[1]) as {
        description?: string;
        image?: string;
        genre?: string[] | string;
        datePublished?: string;
        trailer?: { thumbnailUrl?: string };
        actor?: Array<{ name?: string }> | { name?: string };
      };
      if (ld.description) description = stripHtml(ld.description).slice(0, 600);
      if (typeof ld.image === 'string' && ld.image.startsWith('http')) posterUrl = ld.image;
      if (ld.trailer?.thumbnailUrl && ld.trailer.thumbnailUrl.startsWith('http')) {
        backdropUrl = ld.trailer.thumbnailUrl;
      }
      if (Array.isArray(ld.genre)) genres = ld.genre;
      else if (typeof ld.genre === 'string') genres = [ld.genre];
      if (ld.datePublished) {
        const cleanDate = ld.datePublished.trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
          releaseDate = cleanDate;
        }
        const y = parseInt(ld.datePublished.slice(0, 4), 10);
        if (y >= 1900 && y <= 2035) year = y;
      }
      if (Array.isArray(ld.actor)) {
        const parsedActors = ld.actor
          .map((a) => (typeof a?.name === 'string' ? stripHtml(a.name).trim() : ''))
          .filter(Boolean)
          .slice(0, 12);
        if (parsedActors.length > 0) actors = parsedActors;
      } else if (ld.actor && typeof ld.actor === 'object' && typeof ld.actor.name === 'string') {
        const single = stripHtml(ld.actor.name).trim();
        if (single) actors = [single];
      }
    }

    if (!backdropUrl) {
      const ogImg =
        /<meta property="og:image" content="([^"]+)"/i.exec(html)?.[1] ||
        /<meta name="twitter:image" content="([^"]+)"/i.exec(html)?.[1];
      if (ogImg && ogImg.startsWith('http')) {
        backdropUrl = ogImg;
      }
    }

    return { description, backdropUrl, posterUrl, genres, year, releaseDate, actors };
  } catch {
    return {};
  }
}

async function fetchImdbSuggestionList(query: string) {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const firstCharMatch = /[a-z0-9]/i.exec(cleaned.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const firstChar = (firstCharMatch?.[0] || 'a').toLowerCase();
  const slug = cleaned.replace(/\s+/g, '_').slice(0, 80);
  const url = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(slug)}.json`;

  const data = await fetchJsonWithTimeout<{
    d?: Array<{
      id?: string;
      l?: string;
      q?: string;
      qid?: string;
      y?: number;
      s?: string;
      i?: { imageUrl?: string };
    }>;
  }>(url, 4000);

  return (data?.d || []).filter((entry) => entry.id?.startsWith('tt') && entry.l);
}

async function searchImdb(
  query: string,
  fallbackCategory: MediaCategory,
  preferredYear?: number
): Promise<MetadataCandidate[]> {
  const variants = buildImdbQueryVariants(query);
  if (variants.length === 0) return [];

  const mergedById = new Map<
    string,
    {
      id?: string;
      l?: string;
      q?: string;
      qid?: string;
      y?: number;
      s?: string;
      i?: { imageUrl?: string };
    }
  >();

  const primaryList = await fetchImdbSuggestionList(variants[0]);
  for (const e of primaryList) {
    if (e.id && !mergedById.has(e.id)) mergedById.set(e.id, e);
  }

  // If primary query returned nothing or weak title match, query cleaned variants too
  const bestPrimaryScore = primaryList.reduce(
    (max, e) => Math.max(max, computeTitleSimilarityScore(query, e.l || '')),
    0
  );
  if (variants.length > 1 && (primaryList.length === 0 || bestPrimaryScore < 55)) {
    for (const v of variants.slice(1)) {
      const altList = await fetchImdbSuggestionList(v);
      for (const e of altList) {
        if (e.id && !mergedById.has(e.id)) mergedById.set(e.id, e);
      }
      if (mergedById.size >= 8) break;
    }
  }

  const rawList = Array.from(mergedById.values());
  if (rawList.length === 0) return [];

  const sorted = [...rawList].sort((a, b) => {
    const scoreA = scoreImdbEntryMatch({
      query,
      candidateTitle: a.l || '',
      qid: a.qid,
      qLabel: a.q,
      fallbackCategory,
      preferredYear,
      candidateYear: a.y,
      hasImage: Boolean(a.i?.imageUrl),
    });
    const scoreB = scoreImdbEntryMatch({
      query,
      candidateTitle: b.l || '',
      qid: b.qid,
      qLabel: b.q,
      fallbackCategory,
      preferredYear,
      candidateYear: b.y,
      hasImage: Boolean(b.i?.imageUrl),
    });
    return scoreB - scoreA;
  });

  const top = sorted.slice(0, 3);
  const results: MetadataCandidate[] = [];

  for (let idx = 0; idx < top.length; idx++) {
    const item = top[idx];
    const qid = (item.qid || item.q || '').toLowerCase();
    let cat: MediaCategory = fallbackCategory;
    if (qid.includes('tv')) cat = 'Séries';
    else if (fallbackCategory === 'Séries' && !qid.includes('movie')) cat = 'Séries';
    else if (qid.includes('movie') || qid.includes('feature')) {
      cat = fallbackCategory === 'Documentaire' || fallbackCategory === 'Animation' ? fallbackCategory : 'Film';
    }

    const details = idx < 2 && item.id ? await fetchImdbDetails(item.id) : {};
    if (details.genres?.length) {
      cat = mapGenresToCategory(details.genres, cat);
    }

    const poster = details.posterUrl || item.i?.imageUrl || '';
    const backdrop = details.backdropUrl || poster || undefined;
    const desc =
      details.description ||
      (item.s ? `${item.q || cat} · Avec ${item.s}` : '');
    const suggestionActors = item.s
      ? item.s
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 8)
      : undefined;
    const actors = details.actors?.length ? details.actors : suggestionActors;

    results.push({
      id: `imdb-${item.id}`,
      title: item.l || query,
      year: details.year || item.y || preferredYear,
      releaseDate: details.releaseDate,
      category: cat,
      description: desc,
      posterUrl: poster,
      backdropUrl: backdrop,
      seriesName: cat === 'Séries' ? item.l : undefined,
      actors,
      source: 'IMDb',
      externalId: item.id,
    });
  }

  return results;
}

async function searchTvMaze(
  query: string,
  fallbackCategory: MediaCategory
): Promise<MetadataCandidate[]> {
  const data = await fetchJsonWithTimeout<
    Array<{
      show?: {
        id?: number;
        name?: string;
        type?: string;
        genres?: string[];
        premiered?: string;
        summary?: string;
        image?: { medium?: string; original?: string };
      };
    }>
  >(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`, 3500);

  if (!Array.isArray(data) || data.length === 0) return [];
  const results: MetadataCandidate[] = [];

  for (const row of data.slice(0, 2)) {
    const show = row.show;
    if (!show?.id || !show.name) continue;
    let backdropUrl = show.image?.original || show.image?.medium || undefined;
    const [images, castList] = await Promise.all([
      fetchJsonWithTimeout<
        Array<{
          type?: string;
          resolutions?: { original?: { url?: string }; medium?: { url?: string } };
        }>
      >(`https://api.tvmaze.com/shows/${show.id}/images`, 3000),
      fetchJsonWithTimeout<
        Array<{ person?: { name?: string } }>
      >(`https://api.tvmaze.com/shows/${show.id}/cast`, 2500),
    ]);
    if (Array.isArray(images)) {
      const bg =
        images.find((im) => im.type === 'background') ||
        images.find((im) => im.type === 'banner');
      const bgUrl = bg?.resolutions?.original?.url || bg?.resolutions?.medium?.url;
      if (bgUrl) backdropUrl = bgUrl;
    }
    const actors = Array.isArray(castList)
      ? Array.from(
          new Set(
            castList
              .map((c) => (typeof c.person?.name === 'string' ? c.person.name.trim() : ''))
              .filter(Boolean)
          )
        ).slice(0, 12)
      : undefined;

    const year = show.premiered ? parseInt(show.premiered.slice(0, 4), 10) : undefined;
    const releaseDate =
      show.premiered && /^\d{4}-\d{2}-\d{2}/.test(show.premiered)
        ? show.premiered.slice(0, 10)
        : undefined;
    const genres = [...(show.genres || []), show.type || ''];
    const category = mapGenresToCategory(
      genres,
      fallbackCategory === 'Film' ? 'Séries' : fallbackCategory
    );

    results.push({
      id: `tvmaze-${show.id}`,
      title: show.name,
      year: Number.isFinite(year) ? year : undefined,
      releaseDate,
      category,
      description: show.summary ? stripHtml(show.summary).slice(0, 600) : '',
      posterUrl: show.image?.original || show.image?.medium || '',
      backdropUrl,
      seriesName: category === 'Séries' ? show.name : undefined,
      actors: actors && actors.length > 0 ? actors : undefined,
      source: 'TVMaze',
      externalId: String(show.id),
    });
  }

  return results;
}

async function searchItunes(
  query: string,
  fallbackCategory: MediaCategory,
  mediaKind: MediaKind = 'video'
): Promise<MetadataCandidate[]> {
  const mediaParam =
    mediaKind === 'audio'
      ? fallbackCategory === 'Podcast'
        ? 'podcast'
        : 'music'
      : fallbackCategory === 'Séries'
        ? 'tvShow'
        : 'movie';
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=fr&media=${mediaParam}&limit=3`;

  const data = await fetchJsonWithTimeout<{
    results?: Array<{
      trackId?: number;
      collectionId?: number;
      trackName?: string;
      collectionName?: string;
      artistName?: string;
      primaryGenreName?: string;
      releaseDate?: string;
      longDescription?: string;
      shortDescription?: string;
      artworkUrl100?: string;
    }>;
  }>(url, 3500);

  if (!data?.results?.length) return [];

  return data.results.slice(0, 3).map((r, i) => {
    const rawArt = r.artworkUrl100 || '';
    const hiResPoster = rawArt.replace(/\/\d+x\d+bb\./, '/600x900bb.');
    const hiResBackdrop = rawArt.replace(/\/\d+x\d+bb\./, '/1200x675bb.');
    const year = r.releaseDate ? parseInt(r.releaseDate.slice(0, 4), 10) : undefined;
    const releaseDate =
      r.releaseDate && /^\d{4}-\d{2}-\d{2}/.test(r.releaseDate)
        ? r.releaseDate.slice(0, 10)
        : undefined;
    const genres = [r.primaryGenreName || ''];
    const cat = mapGenresToCategory(genres, fallbackCategory);

    return {
      id: `itunes-${r.trackId || r.collectionId || i}`,
      title: r.trackName || r.collectionName || query,
      year: Number.isFinite(year) ? year : undefined,
      releaseDate,
      category: cat,
      description: stripHtml(r.longDescription || r.shortDescription || (r.artistName ? `Par ${r.artistName}` : '')).slice(0, 600),
      posterUrl: hiResPoster,
      backdropUrl: hiResBackdrop || hiResPoster,
      seriesName: cat === 'Séries' ? r.collectionName || r.trackName : undefined,
      source: 'iTunes',
      externalId: String(r.trackId || r.collectionId || ''),
    };
  });
}

async function searchWikipedia(
  query: string,
  fallbackCategory: MediaCategory
): Promise<MetadataCandidate[]> {
  for (const lang of ['fr', 'en']) {
    const slug = encodeURIComponent(query.trim().replace(/\s+/g, '_'));
    const data = await fetchJsonWithTimeout<{
      title?: string;
      extract?: string;
      thumbnail?: { source?: string };
      originalimage?: { source?: string };
      pageid?: number;
    }>(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`, 3000);

    if (data?.title && (data.originalimage?.source || data.thumbnail?.source || data.extract)) {
      const img = data.originalimage?.source || data.thumbnail?.source || '';
      return [
        {
          id: `wiki-${lang}-${data.pageid || slug}`,
          title: data.title,
          category: fallbackCategory,
          description: (data.extract || '').slice(0, 600),
          posterUrl: img,
          backdropUrl: img || undefined,
          source: 'Wikipedia',
        },
      ];
    }
  }
  return [];
}

export async function searchMetadataCandidates(opts: {
  query: string;
  category?: MediaCategory;
  year?: number;
  mediaKind?: MediaKind;
}): Promise<MetadataCandidate[]> {
  const query = opts.query.trim();
  if (!query) return [];
  const fallbackCategory = opts.category || (opts.mediaKind === 'audio' ? 'Musique' : 'Film');

  const tasks: Promise<MetadataCandidate[]>[] = [];
  if (opts.mediaKind !== 'audio') {
    tasks.push(searchImdb(query, fallbackCategory, opts.year));
    if (fallbackCategory === 'Séries' || fallbackCategory === 'Animation' || fallbackCategory === 'Documentaire') {
      tasks.push(searchTvMaze(query, fallbackCategory));
    }
  }
  tasks.push(searchItunes(query, fallbackCategory, opts.mediaKind || 'video'));

  const settled = await Promise.allSettled(tasks);
  const merged: MetadataCandidate[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value.length > 0) {
      merged.push(...res.value);
    }
  }

  if (merged.length === 0) {
    const wiki = await searchWikipedia(query, fallbackCategory);
    merged.push(...wiki);
  }

  // Prefer candidates with both poster & description, and prefer TVMaze wide background if IMDb lacked one
  const tvmazeMatch = merged.find((m) => m.source === 'TVMaze' && m.backdropUrl);
  if (tvmazeMatch) {
    for (const c of merged) {
      if (c.source === 'IMDb' && (!c.backdropUrl || c.backdropUrl === c.posterUrl)) {
        c.backdropUrl = tvmazeMatch.backdropUrl;
      }
      if (c.source === 'IMDb' && !c.description && tvmazeMatch.description) {
        c.description = tvmazeMatch.description;
      }
    }
  }

  const seen = new Set<string>();
  return merged
    .filter((item) => {
      const key = `${item.source}:${item.title.toLowerCase()}:${item.year || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      const simA =
        computeTitleSimilarityScore(query, a.title) +
        (a.source === 'IMDb' ? 20 : a.source === 'TVMaze' ? 15 : 0) +
        (a.year ? 8 : 0) +
        (a.posterUrl ? 8 : 0);
      const simB =
        computeTitleSimilarityScore(query, b.title) +
        (b.source === 'IMDb' ? 20 : b.source === 'TVMaze' ? 15 : 0) +
        (b.year ? 8 : 0) +
        (b.posterUrl ? 8 : 0);
      return simB - simA;
    })
    .slice(0, 8);
}

export async function cacheImageToCoversDir(
  imageUrl: string,
  prefixId: string,
  coversDir: string
): Promise<string> {
  if (!imageUrl) return '';
  if (imageUrl.startsWith('/api/covers/')) return imageUrl;
  if (!imageUrl.startsWith('http://') && !imageUrl.startsWith('https://')) {
    return imageUrl;
  }

  let fetchUrl = imageUrl;
  if (/^https?:\/\/m\.media-amazon\.com\/images\/M\/.+\._V1_\.(jpg|jpeg|png)$/i.test(fetchUrl)) {
    fetchUrl = fetchUrl.replace(/\._V1_\.(jpg|jpeg|png)$/i, '._V1_QL85_UX900_.jpg');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(fetchUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 PlayOn/1.1',
        Accept: 'image/*',
      },
    });
    if (!res.ok) return imageUrl;

    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.startsWith('image/')) return imageUrl;

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 10 * 1024 * 1024) return imageUrl;

    const ext = ctype.includes('png')
      ? '.png'
      : ctype.includes('webp')
        ? '.webp'
        : '.jpg';
    const safePrefix = prefixId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'cover';
    const filename = `${safePrefix}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    const dest = path.resolve(coversDir, filename);
    if (!dest.startsWith(path.resolve(coversDir) + path.sep)) return imageUrl;

    fs.mkdirSync(coversDir, { recursive: true });
    fs.writeFileSync(dest, buf);
    return `/api/covers/${filename}`;
  } catch {
    return imageUrl;
  } finally {
    clearTimeout(timer);
  }
}
