import { useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  FolderOpen,
  History,
  Layers,
  Lock,
  Music,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  Tv,
} from 'lucide-react';
import type {
  MediaCategory,
  MediaItem,
  WatchlistEntry,
  WatchProgressEntry,
} from '../types/media';
import {
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
  getFastCoverUrl,
  isMediaInWatchlist,
  isSeriesItemWatched,
  isWatchEntryCompleted,
  normalizeSeriesLookupKey,
} from '../utils/format';
import {
  createRandomShuffleSeed,
  getCurrentYearFeaturedSeriesGroups,
  getMediaGenre,
  groupCatalogSeriesForDisplay,
  isCurrentYearFeaturedMovie,
  seededShuffleArray,
  type DisplayMediaGroup,
  type MediaCollectionGroup,
} from '../utils/mediaOrganization';
import { SagaPosterArt } from './CollectionDetailView';

interface MediaShelvesViewProps {
  catalog: MediaItem[];
  serverName: string;
  vaultIdSet: Set<string>;
  disableHistory: boolean;
  progressMap: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  activeProfileName?: string;
  isAdmin?: boolean;
  shuffleSeed?: number;
  onReshuffleFeatured?: () => void;
  collections?: MediaCollectionGroup[];
  onPlay: (item: MediaItem, trailer?: boolean) => void;
  onOpenDetail?: (item: MediaItem) => void;
  onOpenCollection?: (collectionId: string) => void;
  onOpenSagasCategory?: () => void;
  onOpenFeaturedMovies?: () => void;
  onOpenFeaturedSeries?: () => void;
  onOpenCategory: (category: MediaCategory) => void;
  onOpenGenre?: (genre: string, category?: MediaCategory) => void;
  onOpenProvenance?: (provenanceLabel: string) => void;
  onOpenCast?: () => void;
  onClearProgress?: (mediaId: string) => void;
  onOpenHistory?: () => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
}

const SECONDARY_CATEGORY_HEADINGS: Array<{ category: MediaCategory; heading: string }> = [
  { category: 'Film', heading: 'Films' },
  { category: 'Séries', heading: 'Séries' },
  { category: 'Musique', heading: 'Musique & Audio Hi-Fi' },
  { category: 'Documentaire', heading: 'Documentaires' },
  { category: 'Animation', heading: 'Animation' },
  { category: 'Podcast', heading: 'Podcasts' },
  { category: 'Personnel', heading: 'Archives personnelles' },
];

const MAX_SHELF_CARDS = 30;

function ShelfRowScroller({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const scrollShelf = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(280, Math.round(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <div className="relative group/shelf">
      <button
        type="button"
        onClick={() => scrollShelf(-1)}
        aria-label={`Défiler ${label} vers la gauche`}
        className="hidden md:flex items-center justify-center w-9 h-9 rounded-full bg-[#090B10]/90 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDE047] absolute -left-3 top-[38%] -translate-y-1/2 z-10 opacity-0 group-hover/shelf:opacity-100 transition-opacity shadow-lg cursor-pointer backdrop-blur-md"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      <div
        ref={scrollerRef}
        className="flex items-stretch gap-3.5 sm:gap-4 overflow-x-auto pb-2 snap-x snap-mandatory playon-no-scrollbar"
      >
        {children}
      </div>

      <button
        type="button"
        onClick={() => scrollShelf(1)}
        aria-label={`Défiler ${label} vers la droite`}
        className="hidden md:flex items-center justify-center w-9 h-9 rounded-full bg-[#090B10]/90 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDE047] absolute -right-3 top-[38%] -translate-y-1/2 z-10 opacity-0 group-hover/shelf:opacity-100 transition-opacity shadow-lg cursor-pointer backdrop-blur-md"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}

function MediaPosterCard({
  item,
  inVault,
  savedSec,
  durationSec = 0,
  isWatched = false,
  inWatchlist = false,
  priority = false,
  seriesGroup,
  onClick,
  onToggleWatched,
  onToggleWatchlist,
}: {
  item: MediaItem;
  inVault: boolean;
  savedSec: number;
  durationSec?: number;
  isWatched?: boolean;
  inWatchlist?: boolean;
  priority?: boolean;
  seriesGroup?: Pick<DisplayMediaGroup, 'isGroupedSeries' | 'episodeCount' | 'seasonCount'>;
  onClick: () => void;
  onToggleWatched?: () => void;
  onToggleWatchlist?: () => void;
}) {
  const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
  const effectiveDur = item.durationSec || durationSec || 0;
  const genre = getMediaGenre(item);
  const episodeLabel = isGroupedSeries ? '' : formatSeriesEpisodeLabel(item);
  const resolutionLabel =
    item.resolution && item.resolution !== 'Source locale' && item.resolution !== 'Flux hôte'
      ? item.resolution.replace(/^\d+×\d+\s*/, '').replace(/[()]/g, '') || item.codec
      : '';

  const displayTitle = isGroupedSeries ? item.seriesName || item.title : item.title;

  const metadataLine = isGroupedSeries
    ? [
        genre || item.category,
        seriesGroup && seriesGroup.seasonCount > 1
          ? `${seriesGroup.seasonCount} saisons`
          : seriesGroup && seriesGroup.seasonCount === 1
            ? '1 saison'
            : '',
        seriesGroup && seriesGroup.episodeCount > 1
          ? `${seriesGroup.episodeCount} ép.`
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : episodeLabel
      ? genre
        ? `${genre} · ${episodeLabel}`
        : episodeLabel
      : [genre || item.category, item.year ? String(item.year) : '', resolutionLabel]
          .filter(Boolean)
          .join(' · ');

  return (
    <div className="group/card relative w-32 sm:w-36 md:w-44 shrink-0 snap-start space-y-2">
      <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/60 transition-all duration-200 shadow-lg">
        <button
          type="button"
          onClick={onClick}
          aria-label={`Ouvrir ${displayTitle}`}
          className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
        >
          {item.posterUrl || item.backdropUrl ? (
            <img
              src={getFastCoverUrl(item.posterUrl || item.backdropUrl, 'thumb')}
              alt={displayTitle}
              referrerPolicy="no-referrer"
              loading={priority ? 'eager' : 'lazy'}
              fetchPriority={priority ? 'high' : undefined}
              decoding="async"
              onError={(e) => {
                const raw = item.posterUrl || item.backdropUrl || '';
                if (raw && e.currentTarget.src.includes('/api/covers/ext?')) {
                  e.currentTarget.src = raw;
                }
              }}
              className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] via-[#121724] to-[#090B10]">
              {item.mediaKind === 'audio' ? (
                <Music className="w-8 h-8 text-[#FB923C]" />
              ) : (
                <Film className="w-8 h-8 text-[#FB923C]" />
              )}
              <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2 font-medium">
                {displayTitle}
              </span>
            </div>
          )}

          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
            <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center shadow-xl">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </span>
          </div>

          {!isGroupedSeries && !isWatched && effectiveDur > 0 && savedSec > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
              <div className="h-full w-full bg-white/20">
                <div
                  className="h-full playon-gradient-bar"
                  style={{
                    width: `${Math.min(100, Math.max(4, Math.round((savedSec / effectiveDur) * 100)))}%`,
                  }}
                />
              </div>
            </div>
          )}
        </button>

        {/* Top-left corner: À visionner prochainement (+) */}
        {onToggleWatchlist && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWatchlist();
            }}
            aria-label={
              inWatchlist
                ? `Retirer ${displayTitle} de À visionner prochainement`
                : `Ajouter ${displayTitle} à visionner prochainement`
            }
            title={
              inWatchlist
                ? 'Dans À visionner prochainement (cliquer pour retirer)'
                : 'Ajouter à visionner prochainement'
            }
            className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all cursor-pointer ${
              inWatchlist
                ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md opacity-100'
                : 'bg-[#090B10]/75 border-white/20 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100'
            }`}
          >
            {inWatchlist ? (
              <Bookmark className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Plus className="w-4 h-4 stroke-[2.5]" />
            )}
          </button>
        )}

        {/* Top-right corner: Vu / Non vu (✓) */}
        {onToggleWatched ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWatched();
            }}
            aria-label={
              isWatched
                ? `Retirer le statut vu pour ${displayTitle}`
                : `Marquer ${displayTitle} comme vu`
            }
            title={isWatched ? 'Vu · cliquer pour retirer le vu' : 'Marquer comme vu'}
            className={`absolute top-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all cursor-pointer ${
              isWatched
                ? 'playon-gradient-bg border-white/30 text-[#090B10] shadow-md opacity-100'
                : 'bg-[#090B10]/75 border-white/20 text-[#F4F5F7]/85 hover:border-[#22C55E] hover:text-[#22C55E] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100'
            }`}
          >
            <Check className="w-3.5 h-3.5 stroke-[2.75]" />
          </button>
        ) : isWatched ? (
          <div
            className="pointer-events-none absolute top-2 right-2 z-10 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border playon-gradient-bg border-white/25 text-[#090B10]"
            title="Déjà visionné"
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
          </div>
        ) : null}

        {inVault && (
          <div
            className="pointer-events-none absolute bottom-2.5 right-2 z-10 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border bg-[#22C55E]/90 border-[#22C55E] text-[#090B10]"
            title="Disponible hors-ligne"
          >
            <Lock className="w-3 h-3" />
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onClick}
        className="w-full text-left px-0.5 space-y-0.5 cursor-pointer focus-visible:outline-none"
      >
        <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
          {displayTitle}
        </p>
        {metadataLine && (
          <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">{metadataLine}</p>
        )}
      </button>
    </div>
  );
}

export function MediaShelvesView({
  catalog,
  vaultIdSet,
  disableHistory,
  progressMap,
  watchlist = [],
  activeProfileName,
  isAdmin = false,
  shuffleSeed: externalShuffleSeed,
  collections = [],
  onReshuffleFeatured,
  onPlay,
  onOpenDetail,
  onOpenCollection,
  onOpenSagasCategory,
  onOpenFeaturedMovies,
  onOpenFeaturedSeries,
  onOpenCategory,
  onOpenGenre,
  onOpenProvenance,
  onOpenHistory,
  onToggleWatched,
  onToggleWatchlist,
}: MediaShelvesViewProps) {
  const [localShuffleSeed, setLocalShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const activeShuffleSeed = externalShuffleSeed ?? localShuffleSeed;

  const currentYear = new Date().getFullYear();

  const continueWatchingItems = useMemo(() => {
    if (disableHistory) return [];
    return catalog
      .map((item) => ({
        item,
        entry: progressMap[item.id],
      }))
      .filter(({ item, entry }) => {
        if (!entry || entry.positionSec < 2) return false;
        const dur = item.durationSec || entry.durationSec || 0;
        if (isWatchEntryCompleted(entry, dur)) return false;
        return true;
      })
      .sort((a, b) => (b.entry?.updatedAt || 0) - (a.entry?.updatedAt || 0));
  }, [catalog, disableHistory, progressMap]);

  const watchlistShelfItems = useMemo(() => {
    if (!Array.isArray(watchlist) || watchlist.length === 0) return [];
    const byId = new Map(catalog.map((m) => [m.id, m]));
    const out: Array<{
      key: string;
      item: MediaItem;
      seriesGroup?: DisplayMediaGroup;
      isWatched: boolean;
    }> = [];
    const seenKeys = new Set<string>();

    for (const entry of watchlist) {
      const seriesKey = normalizeSeriesLookupKey(entry.seriesName);
      if (seriesKey) {
        if (seenKeys.has(`series:${seriesKey}`)) continue;
        const episodes = catalog.filter(
          (m) => normalizeSeriesLookupKey(m.seriesName) === seriesKey
        );
        if (episodes.length === 0) continue;
        seenKeys.add(`series:${seriesKey}`);
        const grouped = groupCatalogSeriesForDisplay(episodes, progressMap)[0];
        if (!grouped) continue;
        out.push({
          key: `wl-series-${seriesKey}`,
          item: grouped.item,
          seriesGroup: grouped,
          isWatched: isSeriesItemWatched(catalog, grouped.item, progressMap),
        });
      } else {
        if (seenKeys.has(`media:${entry.mediaId}`)) continue;
        const matched = byId.get(entry.mediaId);
        if (!matched) continue;
        seenKeys.add(`media:${entry.mediaId}`);
        out.push({
          key: `wl-media-${matched.id}`,
          item: matched,
          isWatched: isWatchEntryCompleted(progressMap[matched.id], matched.durationSec),
        });
      }
    }
    return out;
  }, [catalog, progressMap, watchlist]);

  const historyItems = useMemo(() => {
    if (disableHistory) return [];
    const byId = new Map(catalog.map((m) => [m.id, m]));
    return Object.values(progressMap)
      .filter(
        (entry) =>
          Boolean(entry) &&
          byId.has(entry.mediaId) &&
          (entry.positionSec >= 1 || entry.watched === true)
      )
      .map((entry) => {
        const item = byId.get(entry.mediaId)!;
        return {
          entry,
          item,
          title: item.title || entry.title || 'Média écouté',
          posterUrl: item.posterUrl || entry.posterUrl || '',
          category: item.category || entry.category || 'Média',
          mediaKind: item.mediaKind || entry.mediaKind || 'video',
          seriesLabel: formatSeriesEpisodeLabel({
            seriesName: item.seriesName ?? entry.seriesName,
            seasonNumber: item.seasonNumber ?? entry.seasonNumber,
            episodeNumber: item.episodeNumber ?? entry.episodeNumber,
          }),
          durationSec: item.durationSec || entry.durationSec || 0,
        };
      })
      .sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));
  }, [catalog, disableHistory, progressMap]);

  // "Films à l'affiche": Random selection of verified current-year movies, max 30 per app launch
  const { eligibleFeaturedCount, featuredMovies } = useMemo(() => {
    const nowMs = Date.now();
    const eligible = catalog.filter((item) => isCurrentYearFeaturedMovie(item, nowMs));
    const randomized = seededShuffleArray(eligible, activeShuffleSeed).slice(0, 30);
    return {
      eligibleFeaturedCount: eligible.length,
      featuredMovies: randomized,
    };
  }, [catalog, activeShuffleSeed]);

  // "Séries à l'affiche": Random selection of verified current-year series, max 30 per app launch
  const { eligibleFeaturedSeriesCount, featuredSeries } = useMemo(() => {
    const nowMs = Date.now();
    const eligible = getCurrentYearFeaturedSeriesGroups(catalog, progressMap, nowMs);
    const randomized = seededShuffleArray(
      eligible,
      (activeShuffleSeed ^ 0x9e3779b9) >>> 0
    ).slice(0, 30);
    return {
      eligibleFeaturedSeriesCount: eligible.length,
      featuredSeries: randomized,
    };
  }, [catalog, progressMap, activeShuffleSeed]);

  // Shelves grouped by user-configured Host Directory Libellé (Admin only)
  const { directoryShelves, coveredSingleCategoryLabels } = useMemo(() => {
    if (!isAdmin) {
      return {
        directoryShelves: [],
        coveredSingleCategoryLabels: new Set<string>(),
      };
    }

    const byLabel = new Map<
      string,
      {
        label: string;
        categories: Map<MediaCategory, number>;
        items: MediaItem[];
      }
    >();

    for (const item of catalog) {
      const label = (item.sourceLabel || '').trim();
      if (!label || label === 'Import manuel' || label === 'Dossier hôte') continue;
      let bucket = byLabel.get(label);
      if (!bucket) {
        bucket = {
          label,
          categories: new Map<MediaCategory, number>(),
          items: [],
        };
        byLabel.set(label, bucket);
      }
      bucket.categories.set(item.category, (bucket.categories.get(item.category) || 0) + 1);
      bucket.items.push(item);
    }

    const shelves = Array.from(byLabel.values())
      .map((entry) => {
        const sortedItems = [...entry.items].sort((a, b) => {
          const yearDiff = (b.year || 0) - (a.year || 0);
          if (yearDiff !== 0) return yearDiff;
          return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
        });
        const grouped = groupCatalogSeriesForDisplay(sortedItems, progressMap);
        const dominantCategory = Array.from(entry.categories.entries()).sort(
          (a, b) => b[1] - a[1]
        )[0]?.[0];
        return {
          label: entry.label,
          dominantCategory,
          categorySummary: Array.from(entry.categories.keys()).join(' · '),
          isSingleCategory: entry.categories.size === 1,
          groupedItems: grouped,
        };
      })
      .sort((a, b) => b.groupedItems.length - a.groupedItems.length);

    const covered = new Set<string>();
    if (shelves.length >= 2) {
      for (const s of shelves) {
        if (s.isSingleCategory) {
          covered.add(s.label);
        }
      }
    }

    return {
      directoryShelves: shelves,
      coveredSingleCategoryLabels: covered,
    };
  }, [catalog, isAdmin, progressMap]);

  // Directory-derived Genre / Subfolder shelves (e.g., /c:/playon/film/action/ -> genre "Action")
  const genreShelves = useMemo(() => {
    const dirLabelSet = new Set(directoryShelves.map((d) => d.label.toLowerCase()));
    const byKey = new Map<
      string,
      {
        key: string;
        genre: string;
        categories: Map<MediaCategory, number>;
        items: MediaItem[];
      }
    >();

    for (const item of catalog) {
      const genre = getMediaGenre(item);
      if (!genre) continue;
      // Avoid duplicating an identical directory shelf row
      if (dirLabelSet.has(genre.toLowerCase())) continue;
      const key = genre.toLowerCase();
      let bucket = byKey.get(key);
      if (!bucket) {
        bucket = {
          key,
          genre,
          categories: new Map<MediaCategory, number>(),
          items: [],
        };
        byKey.set(key, bucket);
      }
      bucket.categories.set(item.category, (bucket.categories.get(item.category) || 0) + 1);
      bucket.items.push(item);
    }

    return Array.from(byKey.values())
      .map((entry) => {
        const dominantCategory = Array.from(entry.categories.entries()).sort(
          (a, b) => b[1] - a[1]
        )[0]?.[0];
        const sortedItems = [...entry.items].sort((a, b) => {
          const yearDiff = (b.year || 0) - (a.year || 0);
          if (yearDiff !== 0) return yearDiff;
          return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
        });
        const groupedItems = groupCatalogSeriesForDisplay(sortedItems, progressMap);
        return {
          key: entry.key,
          genre: entry.genre,
          dominantCategory,
          categorySummary: Array.from(entry.categories.keys()).join(' · '),
          groupedItems,
        };
      })
      .sort((a, b) => {
        if (b.groupedItems.length !== a.groupedItems.length) {
          return b.groupedItems.length - a.groupedItems.length;
        }
        return a.genre.localeCompare(b.genre, 'fr', { sensitivity: 'base' });
      });
  }, [catalog, directoryShelves, progressMap]);

  // Fallback category shelves for items without a directory genre and not already shown in a dedicated directory shelf
  const secondaryCategoryShelves = useMemo(() => {
    const dirLabelSet = new Set(directoryShelves.map((d) => d.label.toLowerCase()));
    const ungenredItems = catalog.filter((item) => {
      const g = getMediaGenre(item);
      if (g && !dirLabelSet.has(g.toLowerCase())) return false;
      const srcLabel = (item.sourceLabel || '').trim();
      if (srcLabel && coveredSingleCategoryLabels.has(srcLabel)) return false;
      return true;
    });
    return SECONDARY_CATEGORY_HEADINGS.map((shelf) => {
      const matching = ungenredItems.filter((item) => item.category === shelf.category);
      const groupedItems = groupCatalogSeriesForDisplay(matching, progressMap);
      return {
        ...shelf,
        groupedItems,
      };
    }).filter((shelf) => shelf.groupedItems.length > 0);
  }, [catalog, coveredSingleCategoryLabels, directoryShelves, progressMap]);

  return (
    <div className="space-y-9">
      {catalog.length === 0 && (
        <section className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 sm:p-12 text-center space-y-3">
          <Film className="w-10 h-10 text-[#FB923C] mx-auto" />
          <h2 className="text-xl font-bold text-[#F4F5F7]">
            Aucun média indexé sur votre serveur
          </h2>
          <p className="text-xs sm:text-sm text-[#9AA3B2] max-w-lg mx-auto">
            Ouvrez l’onglet Admin pour sélectionner vos dossiers locaux ou importer des films, séries, documentaires et musiques, puis cliquez sur « Synchroniser tout le catalogue ».
          </p>
        </section>
      )}

      {/* Continuer à écouter */}
      {continueWatchingItems.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#FB923C]" />
              <span>Continuer à écouter</span>
              {activeProfileName && (
                <span className="text-xs font-normal text-[#9AA3B2]">· {activeProfileName}</span>
              )}
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#9AA3B2]">
              {continueWatchingItems.length}
            </span>
          </div>

          <ShelfRowScroller label="Continuer à écouter">
            {continueWatchingItems.slice(0, MAX_SHELF_CARDS).map(({ item, entry }) => {
              const dur = item.durationSec || entry.durationSec || 0;
              const pct =
                dur > 0
                  ? Math.min(99, Math.max(4, Math.round((entry.positionSec / dur) * 100)))
                  : 15;
              const coverSrc = item.posterUrl || item.backdropUrl;
              const episodeLabel = formatSeriesEpisodeLabel(item);
              const genre = getMediaGenre(item);

              const inWatchlist = isMediaInWatchlist(watchlist, item, false);

              return (
                <div
                  key={`continue-${item.id}`}
                  className="group/card relative w-32 sm:w-36 md:w-44 shrink-0 snap-start space-y-2"
                >
                  <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                    <button
                      type="button"
                      onClick={() => onPlay(item)}
                      aria-label={`Reprendre ${item.title}`}
                      className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
                    >
                      {coverSrc ? (
                        <img
                          src={getFastCoverUrl(coverSrc, 'thumb')}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          loading="eager"
                          decoding="async"
                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                          {item.mediaKind === 'audio' ? (
                            <Music className="w-8 h-8 text-[#FB923C]" />
                          ) : (
                            <Film className="w-8 h-8 text-[#FB923C]" />
                          )}
                          <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                            {item.title}
                          </span>
                        </div>
                      )}

                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </span>
                      </div>

                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                        <div className="h-full w-full bg-white/20">
                          <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </button>

                    {onToggleWatchlist && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatchlist(item, false);
                        }}
                        aria-label={
                          inWatchlist
                            ? `Retirer ${item.title} de À visionner prochainement`
                            : `Ajouter ${item.title} à visionner prochainement`
                        }
                        title={
                          inWatchlist
                            ? 'Dans À visionner prochainement (cliquer pour retirer)'
                            : 'Ajouter à visionner prochainement'
                        }
                        className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all cursor-pointer ${
                          inWatchlist
                            ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md opacity-100'
                            : 'bg-[#090B10]/75 border-white/20 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100'
                        }`}
                      >
                        {inWatchlist ? (
                          <Bookmark className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Plus className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    )}

                    {onToggleWatched && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatched(item, false, true);
                        }}
                        aria-label={`Marquer ${item.title} comme vu`}
                        title="Marquer comme vu"
                        className="absolute top-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border bg-[#090B10]/75 border-white/20 text-[#F4F5F7]/85 hover:border-[#22C55E] hover:text-[#22C55E] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100 transition-all cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlay(item)}
                    className="w-full text-left px-0.5 cursor-pointer focus-visible:outline-none"
                  >
                    <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                      {[
                        episodeLabel || genre || String(item.year || ''),
                        `Reprise ${formatDuration(entry.positionSec)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </button>
                </div>
              );
            })}
          </ShelfRowScroller>
        </section>
      )}

      {/* À visionner prochainement */}
      {watchlistShelfItems.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
              <Bookmark className="w-4 h-4 text-[#FB923C]" />
              <span>À visionner prochainement</span>
              {activeProfileName && (
                <span className="text-xs font-normal text-[#9AA3B2]">· {activeProfileName}</span>
              )}
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
              {watchlistShelfItems.length}
            </span>
          </div>

          <ShelfRowScroller label="À visionner prochainement">
            {watchlistShelfItems.map(({ key, item, seriesGroup, isWatched }, idx) => (
              <MediaPosterCard
                key={key}
                item={item}
                inVault={vaultIdSet.has(item.id)}
                savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                durationSec={progressMap[item.id]?.durationSec || 0}
                isWatched={isWatched}
                inWatchlist={true}
                priority={idx < 8}
                seriesGroup={seriesGroup}
                onClick={() => (onOpenDetail ? onOpenDetail(item) : onPlay(item))}
                onToggleWatched={
                  onToggleWatched
                    ? () => onToggleWatched(item, Boolean(seriesGroup?.isGroupedSeries))
                    : undefined
                }
                onToggleWatchlist={
                  onToggleWatchlist
                    ? () => onToggleWatchlist(item, Boolean(seriesGroup?.isGroupedSeries))
                    : undefined
                }
              />
            ))}
          </ShelfRowScroller>
        </section>
      )}

      {/* Films à l'affiche — Uniquement affiché si des films vérifiés de l'année en cours existent */}
      {featuredMovies.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#FB923C]" />
                  <span>Films à l’affiche</span>
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
                  {featuredMovies.length}
                  {eligibleFeaturedCount > 30 ? ` / ${eligibleFeaturedCount}` : ''}
                </span>
              </div>
              <p className="text-xs text-[#9AA3B2] tabular-nums">
                Sélection aléatoire des sorties {currentYear} · 30 films maximum
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {eligibleFeaturedCount > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    onReshuffleFeatured
                      ? onReshuffleFeatured()
                      : setLocalShuffleSeed(createRandomShuffleSeed())
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:border-[#FB923C]/55 hover:text-[#FDBA74] transition-colors cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5 text-[#FB923C]" />
                  <span>Mélanger</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onOpenFeaturedMovies ? onOpenFeaturedMovies() : onOpenCategory('Film')
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer"
              >
                <span>{onOpenFeaturedMovies ? 'Tout voir' : 'Tous les films'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <ShelfRowScroller label="Films à l’affiche">
            {featuredMovies.map((item, idx) => (
              <MediaPosterCard
                key={`featured-${item.id}`}
                item={item}
                inVault={vaultIdSet.has(item.id)}
                savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                durationSec={progressMap[item.id]?.durationSec || 0}
                isWatched={isWatchEntryCompleted(progressMap[item.id], item.durationSec)}
                inWatchlist={isMediaInWatchlist(watchlist, item, false)}
                priority={idx < 8}
                onClick={() => (onOpenDetail ? onOpenDetail(item) : onPlay(item))}
                onToggleWatched={onToggleWatched ? () => onToggleWatched(item, false) : undefined}
                onToggleWatchlist={
                  onToggleWatchlist ? () => onToggleWatchlist(item, false) : undefined
                }
              />
            ))}
          </ShelfRowScroller>
        </section>
      )}

      {/* Séries à l'affiche — Séries vérifiées de l'année en cours, max 30 aléatoires */}
      {featuredSeries.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
                  <Tv className="w-4 h-4 text-[#FB923C]" />
                  <span>Séries à l’affiche</span>
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
                  {featuredSeries.length}
                  {eligibleFeaturedSeriesCount > 30 ? ` / ${eligibleFeaturedSeriesCount}` : ''}
                </span>
              </div>
              <p className="text-xs text-[#9AA3B2] tabular-nums">
                Sélection aléatoire des séries {currentYear} · 30 séries maximum
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {eligibleFeaturedSeriesCount > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    onReshuffleFeatured
                      ? onReshuffleFeatured()
                      : setLocalShuffleSeed(createRandomShuffleSeed())
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:border-[#FB923C]/55 hover:text-[#FDBA74] transition-colors cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5 text-[#FB923C]" />
                  <span>Mélanger</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onOpenFeaturedSeries ? onOpenFeaturedSeries() : onOpenCategory('Séries')
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer"
              >
                <span>{onOpenFeaturedSeries ? 'Tout voir' : 'Toutes les séries'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <ShelfRowScroller label="Séries à l’affiche">
            {featuredSeries.map((group, idx) => (
              <MediaPosterCard
                key={`featured-series-${group.item.id}`}
                item={group.item}
                inVault={vaultIdSet.has(group.item.id)}
                savedSec={disableHistory ? 0 : progressMap[group.item.id]?.positionSec || 0}
                durationSec={progressMap[group.item.id]?.durationSec || 0}
                isWatched={
                  group.isGroupedSeries
                    ? isSeriesItemWatched(catalog, group.item, progressMap)
                    : isWatchEntryCompleted(progressMap[group.item.id], group.item.durationSec)
                }
                inWatchlist={isMediaInWatchlist(watchlist, group.item, group.isGroupedSeries)}
                priority={idx < 8}
                seriesGroup={group}
                onClick={() => (onOpenDetail ? onOpenDetail(group.item) : onPlay(group.item))}
                onToggleWatched={
                  onToggleWatched
                    ? () => onToggleWatched(group.item, group.isGroupedSeries)
                    : undefined
                }
                onToggleWatchlist={
                  onToggleWatchlist
                    ? () => onToggleWatchlist(group.item, group.isGroupedSeries)
                    : undefined
                }
              />
            ))}
          </ShelfRowScroller>
        </section>
      )}

      {/* Sagas & Suites — Regroupe les films ayant une suite tout en conservant les fichiers individuels */}
      {collections.length > 0 && onOpenCollection && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => (onOpenSagasCategory ? onOpenSagasCategory() : undefined)}
              className="flex items-baseline gap-2.5 text-left group cursor-pointer"
            >
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#FB923C]" />
                <span>Sagas &amp; Suites</span>
              </h2>
              <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
                {collections.length}
              </span>
            </button>

            {onOpenSagasCategory && (
              <button
                type="button"
                onClick={onOpenSagasCategory}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer shrink-0"
              >
                <span>Tout voir ({collections.length})</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>

          <ShelfRowScroller label="Sagas et Suites">
            {collections.slice(0, MAX_SHELF_CARDS).map((col) => (
              <div
                key={`saga-${col.id}`}
                className="group/card relative w-32 sm:w-36 md:w-44 shrink-0 snap-start space-y-2"
              >
                <button
                  type="button"
                  onClick={() => onOpenCollection(col.id)}
                  aria-label={`Ouvrir la collection ${col.title}`}
                  className="relative block aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/60 transition-all duration-200 shadow-lg cursor-pointer"
                >
                  <SagaPosterArt collection={col} size="card" />

                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                    <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center shadow-xl">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </span>
                  </div>

                  <span className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#090B10]/85 border border-white/15 text-[10px] font-bold font-mono tabular-nums text-[#FDBA74] backdrop-blur-sm">
                    {col.movies.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenCollection(col.id)}
                  className="w-full text-left px-0.5 space-y-0.5 cursor-pointer focus-visible:outline-none"
                >
                  <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
                    {col.title}
                  </p>
                  <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                    {[
                      `${col.movies.length} films`,
                      col.yearRangeLabel,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </button>
              </div>
            ))}
          </ShelfRowScroller>
        </section>
      )}

      {/* Shelves grouped by User-Configured Directory Libellé */}
      {directoryShelves.map((shelf, shelfIdx) => (
        <section key={`dir-shelf-${shelf.label}`} className="space-y-3.5">
          <button
            type="button"
            onClick={() =>
              onOpenProvenance
                ? onOpenProvenance(shelf.label)
                : onOpenCategory(shelf.dominantCategory || 'Film')
            }
            className="w-full flex items-center justify-between gap-3 text-left group cursor-pointer"
          >
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors flex items-center gap-2.5 min-w-0">
              <FolderOpen className="w-4 h-4 text-[#FB923C] shrink-0" />
              <span className="truncate">{shelf.label}</span>
              <span className="text-xs font-normal text-[#9AA3B2] shrink-0">
                · {shelf.categorySummary}
              </span>
              <span className="text-xs font-mono font-normal tabular-nums text-[#FDBA74] shrink-0">
                {shelf.groupedItems.length}
              </span>
            </h2>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] group-hover:text-[#FB923C] transition-colors shrink-0">
              <span className="hidden sm:inline">
                {shelf.groupedItems.length > MAX_SHELF_CARDS
                  ? `Tout voir (${shelf.groupedItems.length})`
                  : 'Explorer'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <ShelfRowScroller label={shelf.label}>
            {shelf.groupedItems.slice(0, MAX_SHELF_CARDS).map((group, cardIdx) => {
              const watched = group.isGroupedSeries
                ? isSeriesItemWatched(catalog, group.item, progressMap)
                : isWatchEntryCompleted(progressMap[group.item.id], group.item.durationSec);
              const inWl = isMediaInWatchlist(watchlist, group.item, group.isGroupedSeries);
              return (
                <MediaPosterCard
                  key={`dir-${shelf.label}-${group.item.id}`}
                  item={group.item}
                  inVault={vaultIdSet.has(group.item.id)}
                  savedSec={disableHistory ? 0 : progressMap[group.item.id]?.positionSec || 0}
                  durationSec={progressMap[group.item.id]?.durationSec || 0}
                  isWatched={watched}
                  inWatchlist={inWl}
                  priority={shelfIdx === 0 && cardIdx < 8}
                  seriesGroup={group}
                  onClick={() => (onOpenDetail ? onOpenDetail(group.item) : onPlay(group.item))}
                  onToggleWatched={
                    onToggleWatched
                      ? () => onToggleWatched(group.item, group.isGroupedSeries)
                      : undefined
                  }
                  onToggleWatchlist={
                    onToggleWatchlist
                      ? () => onToggleWatchlist(group.item, group.isGroupedSeries)
                      : undefined
                  }
                />
              );
            })}
          </ShelfRowScroller>
        </section>
      ))}

      {/* Categorized Shelves Derived From Directory Structure (e.g. /c:/playon/film/action/ -> Action) */}
      {genreShelves.map((shelf) => (
        <section key={`genre-shelf-${shelf.key}`} className="space-y-3.5">
          <button
            type="button"
            onClick={() =>
              onOpenGenre
                ? onOpenGenre(shelf.genre, shelf.dominantCategory)
                : onOpenCategory(shelf.dominantCategory || 'Film')
            }
            className="w-full flex items-center justify-between gap-3 text-left group cursor-pointer"
          >
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors flex items-baseline gap-2.5">
              <span>{shelf.genre}</span>
              <span className="text-xs font-normal text-[#9AA3B2]">
                · {shelf.categorySummary}
              </span>
              <span className="text-xs font-mono font-normal tabular-nums text-[#FDBA74]">
                {shelf.groupedItems.length}
              </span>
            </h2>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] group-hover:text-[#FB923C] transition-colors shrink-0">
              <span className="hidden sm:inline">
                {shelf.groupedItems.length > MAX_SHELF_CARDS
                  ? `Tout voir (${shelf.groupedItems.length})`
                  : 'Explorer'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <ShelfRowScroller label={shelf.genre}>
            {shelf.groupedItems.slice(0, MAX_SHELF_CARDS).map((group) => {
              const watched = group.isGroupedSeries
                ? isSeriesItemWatched(catalog, group.item, progressMap)
                : isWatchEntryCompleted(progressMap[group.item.id], group.item.durationSec);
              const inWl = isMediaInWatchlist(watchlist, group.item, group.isGroupedSeries);
              return (
                <MediaPosterCard
                  key={`${shelf.key}-${group.item.id}`}
                  item={group.item}
                  inVault={vaultIdSet.has(group.item.id)}
                  savedSec={disableHistory ? 0 : progressMap[group.item.id]?.positionSec || 0}
                  durationSec={progressMap[group.item.id]?.durationSec || 0}
                  isWatched={watched}
                  inWatchlist={inWl}
                  seriesGroup={group}
                  onClick={() => (onOpenDetail ? onOpenDetail(group.item) : onPlay(group.item))}
                  onToggleWatched={
                    onToggleWatched
                      ? () => onToggleWatched(group.item, group.isGroupedSeries)
                      : undefined
                  }
                  onToggleWatchlist={
                    onToggleWatchlist
                      ? () => onToggleWatchlist(group.item, group.isGroupedSeries)
                      : undefined
                  }
                />
              );
            })}
          </ShelfRowScroller>
        </section>
      ))}

      {/* Remaining Category Shelves (for items not inside a genre subfolder or single-category directory shelf) */}
      {secondaryCategoryShelves.map((shelf) => (
        <section key={`cat-shelf-${shelf.category}`} className="space-y-3.5">
          <button
            type="button"
            onClick={() => onOpenCategory(shelf.category)}
            className="w-full flex items-center justify-between gap-3 text-left group cursor-pointer"
          >
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors flex items-baseline gap-2.5">
              <span>{shelf.heading}</span>
              <span className="text-xs font-mono font-normal tabular-nums text-[#9AA3B2]">
                {shelf.groupedItems.length}
              </span>
            </h2>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] group-hover:text-[#FB923C] transition-colors shrink-0">
              <span className="hidden sm:inline">
                {shelf.groupedItems.length > MAX_SHELF_CARDS
                  ? `Tout voir (${shelf.groupedItems.length})`
                  : 'Explorer'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <ShelfRowScroller label={shelf.heading}>
            {shelf.groupedItems.slice(0, MAX_SHELF_CARDS).map((group) => {
              const watched = group.isGroupedSeries
                ? isSeriesItemWatched(catalog, group.item, progressMap)
                : isWatchEntryCompleted(progressMap[group.item.id], group.item.durationSec);
              const inWl = isMediaInWatchlist(watchlist, group.item, group.isGroupedSeries);
              return (
                <MediaPosterCard
                  key={`sec-${group.item.id}`}
                  item={group.item}
                  inVault={vaultIdSet.has(group.item.id)}
                  savedSec={disableHistory ? 0 : progressMap[group.item.id]?.positionSec || 0}
                  durationSec={progressMap[group.item.id]?.durationSec || 0}
                  isWatched={watched}
                  inWatchlist={inWl}
                  seriesGroup={group}
                  onClick={() => (onOpenDetail ? onOpenDetail(group.item) : onPlay(group.item))}
                  onToggleWatched={
                    onToggleWatched
                      ? () => onToggleWatched(group.item, group.isGroupedSeries)
                      : undefined
                  }
                  onToggleWatchlist={
                    onToggleWatchlist
                      ? () => onToggleWatchlist(group.item, group.isGroupedSeries)
                      : undefined
                  }
                />
              );
            })}
          </ShelfRowScroller>
        </section>
      ))}

      {/* Historique des écoutes */}
      {historyItems.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
              <History className="w-4 h-4 text-[#FB923C]" />
              <span>Historique des écoutes</span>
              <span className="text-xs font-mono font-normal tabular-nums text-[#9AA3B2]">
                ({historyItems.length})
              </span>
            </h2>
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Tout voir</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>

          <ShelfRowScroller label="Historique des écoutes">
            {historyItems
              .slice(0, 12)
              .map(({ entry, item, title, posterUrl, category, mediaKind, seriesLabel, durationSec }) => {
                const pct =
                  durationSec > 0
                    ? Math.min(100, Math.max(4, Math.round((entry.positionSec / durationSec) * 100)))
                    : 15;
                const isCompleted = isWatchEntryCompleted(entry, durationSec);
                const coverSrc = item?.posterUrl || posterUrl || item?.backdropUrl || '';
                const inWatchlist = item ? isMediaInWatchlist(watchlist, item, false) : false;

                return (
                  <div
                    key={`hist-${entry.mediaId}`}
                    className="group/card relative w-32 sm:w-36 md:w-44 shrink-0 snap-start space-y-2"
                  >
                    <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                      <button
                        type="button"
                        onClick={() => (item ? onPlay(item) : onOpenHistory?.())}
                        aria-label={`Lire ${title}`}
                        className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
                      >
                        {coverSrc ? (
                          <img
                            src={getFastCoverUrl(coverSrc, 'thumb')}
                            alt={title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                            {mediaKind === 'audio' ? (
                              <Music className="w-8 h-8 text-[#FB923C]" />
                            ) : (
                              <Film className="w-8 h-8 text-[#FB923C]" />
                            )}
                            <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                              {title}
                            </span>
                          </div>
                        )}

                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                          <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                            <Play className="w-5 h-5 fill-current ml-0.5" />
                          </span>
                        </div>

                        {!isCompleted && entry.positionSec > 0 && (
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                            <div className="h-full w-full bg-white/20">
                              <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        )}
                      </button>

                      {item && onToggleWatchlist && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatchlist(item, false);
                          }}
                          aria-label={
                            inWatchlist
                              ? `Retirer ${title} de À visionner prochainement`
                              : `Ajouter ${title} à visionner prochainement`
                          }
                          title={
                            inWatchlist
                              ? 'Dans À visionner prochainement (cliquer pour retirer)'
                              : 'Ajouter à visionner prochainement'
                          }
                          className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all cursor-pointer ${
                            inWatchlist
                              ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md opacity-100'
                              : 'bg-[#090B10]/75 border-white/20 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100'
                          }`}
                        >
                          {inWatchlist ? (
                            <Bookmark className="w-3.5 h-3.5 fill-current" />
                          ) : (
                            <Plus className="w-4 h-4 stroke-[2.5]" />
                          )}
                        </button>
                      )}

                      {item && onToggleWatched ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatched(item, false);
                          }}
                          aria-label={
                            isCompleted
                              ? `Retirer le statut vu pour ${title}`
                              : `Marquer ${title} comme vu`
                          }
                          title={isCompleted ? 'Vu · cliquer pour retirer le vu' : 'Marquer comme vu'}
                          className={`absolute top-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all cursor-pointer ${
                            isCompleted
                              ? 'playon-gradient-bg border-white/30 text-[#090B10] shadow-md opacity-100'
                              : 'bg-[#090B10]/75 border-white/20 text-[#F4F5F7]/85 hover:border-[#22C55E] hover:text-[#22C55E] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                        </button>
                      ) : isCompleted ? (
                        <div
                          className="pointer-events-none absolute top-2 right-2 z-10 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border playon-gradient-bg border-white/25 text-[#090B10]"
                          title="Déjà visionné"
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </div>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => (item ? onPlay(item) : onOpenHistory?.())}
                      className="w-full text-left px-0.5 cursor-pointer focus-visible:outline-none"
                    >
                      <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
                        {title}
                      </p>
                      <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                        {seriesLabel
                          ? `${seriesLabel} · ${isCompleted ? 'Terminé' : formatDuration(entry.positionSec)}`
                          : `${category} · ${
                              isCompleted ? 'Terminé' : formatDuration(entry.positionSec)
                            }${entry.updatedAt > 0 ? ` · ${formatHistoryTimestamp(entry.updatedAt)}` : ''}`}
                      </p>
                    </button>
                  </div>
                );
              })}
          </ShelfRowScroller>
        </section>
      )}
    </div>
  );
}
