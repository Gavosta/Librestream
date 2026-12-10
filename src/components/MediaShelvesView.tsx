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

export function MediaPosterCard({
  item,
  inVault,
  savedSec,
  durationSec = 0,
  isWatched = false,
  inWatchlist = false,
  priority = false,
  seriesGroup,
  fluidWidth = false,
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
  fluidWidth?: boolean;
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
    <div
      className={`group/card relative space-y-2 ${
        fluidWidth ? 'w-full' : 'w-32 sm:w-36 md:w-44 shrink-0 snap-start'
      }`}
    >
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

const INITIAL_UNIFIED_GRID_COUNT = 36;

export function MediaShelvesView({
  catalog,
  vaultIdSet,
  disableHistory,
  progressMap,
  watchlist = [],
  activeProfileName,
  shuffleSeed: externalShuffleSeed,
  onReshuffleFeatured,
  onPlay,
  onOpenDetail,
  onOpenFeaturedMovies,
  onOpenCategory,
  onOpenHistory,
  onToggleWatched,
  onToggleWatchlist,
}: MediaShelvesViewProps) {
  const [localShuffleSeed, setLocalShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const [unifiedExpandedCount, setUnifiedExpandedCount] = useState(INITIAL_UNIFIED_GRID_COUNT);
  const activeShuffleSeed = externalShuffleSeed ?? localShuffleSeed;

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

  // Regroup ALL categories (Film, Documentaire, Animation, Musique, Podcast, Personnel...) into ONE unified category
  const unifiedNonSeriesItems = useMemo(() => {
    return catalog
      .filter(
        (item) =>
          item.category !== 'Séries' &&
          !Boolean(item.seriesName && item.seriesName.trim()) &&
          item.seasonNumber === undefined &&
          item.episodeNumber === undefined
      )
      .sort((a, b) => {
        const yearDiff = (b.year || 0) - (a.year || 0);
        if (yearDiff !== 0) return yearDiff;
        return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });
      });
  }, [catalog]);

  // Standalone Category ONLY for Séries
  const seriesGroups = useMemo(() => {
    const seriesOnly = catalog.filter(
      (item) =>
        item.category === 'Séries' ||
        Boolean(item.seriesName && item.seriesName.trim()) ||
        item.seasonNumber !== undefined ||
        item.episodeNumber !== undefined
    );
    return groupCatalogSeriesForDisplay(seriesOnly, progressMap).sort((a, b) => {
      const yearDiff = (b.item.year || 0) - (a.item.year || 0);
      if (yearDiff !== 0) return yearDiff;
      return (a.item.seriesName || a.item.title).localeCompare(
        b.item.seriesName || b.item.title,
        'fr',
        { sensitivity: 'base' }
      );
    });
  }, [catalog, progressMap]);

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
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FB923C]" />
              <span>Films à l’affiche</span>
            </h2>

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

      {/* Catégorie unique regroupant toutes les catégories (hors Séries) */}
      {unifiedNonSeriesItems.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-baseline gap-2.5">
              <span>Films &amp; Médias</span>
              <span className="text-xs font-mono font-normal tabular-nums text-[#FDBA74]">
                {unifiedNonSeriesItems.length}
              </span>
            </h2>

            {unifiedNonSeriesItems.length > unifiedExpandedCount && (
              <button
                type="button"
                onClick={() => setUnifiedExpandedCount(unifiedNonSeriesItems.length)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer shrink-0"
              >
                <span>Tout voir ({unifiedNonSeriesItems.length})</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
            {unifiedNonSeriesItems.slice(0, unifiedExpandedCount).map((item, idx) => (
              <MediaPosterCard
                key={`unified-${item.id}`}
                item={item}
                fluidWidth
                inVault={vaultIdSet.has(item.id)}
                savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                durationSec={progressMap[item.id]?.durationSec || 0}
                isWatched={isWatchEntryCompleted(progressMap[item.id], item.durationSec)}
                inWatchlist={isMediaInWatchlist(watchlist, item, false)}
                priority={idx < 12}
                onClick={() => (onOpenDetail ? onOpenDetail(item) : onPlay(item))}
                onToggleWatched={onToggleWatched ? () => onToggleWatched(item, false) : undefined}
                onToggleWatchlist={
                  onToggleWatchlist ? () => onToggleWatchlist(item, false) : undefined
                }
              />
            ))}
          </div>

          {unifiedNonSeriesItems.length > unifiedExpandedCount && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() =>
                  setUnifiedExpandedCount((prev) =>
                    Math.min(unifiedNonSeriesItems.length, prev + 36)
                  )
                }
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/55 hover:text-[#FDBA74] transition-colors cursor-pointer min-h-[42px]"
              >
                <span>
                  Afficher plus ({unifiedNonSeriesItems.length - unifiedExpandedCount} restants)
                </span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Catégorie séparée dédiée uniquement aux Séries */}
      {seriesGroups.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onOpenCategory('Séries')}
              className="flex items-baseline gap-2.5 text-left group cursor-pointer"
            >
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors flex items-center gap-2">
                <Tv className="w-4 h-4 text-[#FB923C]" />
                <span>Séries</span>
              </h2>
              <span className="text-xs font-mono font-normal tabular-nums text-[#FDBA74]">
                {seriesGroups.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onOpenCategory('Séries')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer shrink-0"
            >
              <span>Tout voir ({seriesGroups.length})</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <ShelfRowScroller label="Séries">
            {seriesGroups.slice(0, MAX_SHELF_CARDS).map((group, idx) => (
              <MediaPosterCard
                key={`series-cat-${group.item.id}`}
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
