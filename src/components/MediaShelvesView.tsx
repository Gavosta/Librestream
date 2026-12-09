import { useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  FolderOpen,
  History,
  Info,
  Lock,
  Music,
  Play,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react';
import type { MediaCategory, MediaItem, WatchProgressEntry } from '../types/media';
import {
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
} from '../utils/format';
import {
  createRandomShuffleSeed,
  getMediaFolderBreadcrumb,
  getMediaGenre,
  groupCatalogSeriesForDisplay,
  isMovieReleasedWithinLastThreeWeeksCurrentYear,
  seededShuffleArray,
  type DisplayMediaGroup,
} from '../utils/mediaOrganization';

interface MediaShelvesViewProps {
  catalog: MediaItem[];
  serverName: string;
  vaultIdSet: Set<string>;
  disableHistory: boolean;
  progressMap: Record<string, WatchProgressEntry>;
  activeProfileName?: string;
  shuffleSeed?: number;
  onReshuffleFeatured?: () => void;
  onPlay: (item: MediaItem, trailer?: boolean) => void;
  onOpenDetail?: (item: MediaItem) => void;
  onOpenCategory: (category: MediaCategory) => void;
  onOpenGenre?: (genre: string, category?: MediaCategory) => void;
  onOpenProvenance?: (provenanceLabel: string) => void;
  onOpenCast?: () => void;
  onClearProgress?: (mediaId: string) => void;
  onOpenHistory?: () => void;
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
  seriesGroup,
  onClick,
}: {
  item: MediaItem;
  inVault: boolean;
  savedSec: number;
  seriesGroup?: Pick<DisplayMediaGroup, 'isGroupedSeries' | 'episodeCount' | 'seasonCount'>;
  onClick: () => void;
}) {
  const isGroupedSeries = Boolean(seriesGroup?.isGroupedSeries);
  const isWatched =
    !isGroupedSeries && !inVault && item.durationSec > 0 && savedSec / item.durationSec > 0.85;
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
    <button
      type="button"
      onClick={onClick}
      className="group/card w-32 sm:w-36 md:w-44 shrink-0 snap-start text-left space-y-2 cursor-pointer focus-visible:outline-none"
    >
      <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/60 transition-all duration-200 shadow-lg">
        {item.posterUrl || item.backdropUrl ? (
          <img
            src={item.posterUrl || item.backdropUrl}
            alt={displayTitle}
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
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

        {(inVault || isWatched) && (
          <div
            className={`absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border ${
              inVault
                ? 'bg-[#22C55E]/90 border-[#22C55E] text-[#090B10]'
                : 'playon-gradient-bg border-white/25 text-[#090B10]'
            }`}
            title={inVault ? 'Disponible hors-ligne' : 'Déjà visionné'}
          >
            {inVault ? <Lock className="w-3 h-3" /> : <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
          <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center shadow-xl">
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </span>
        </div>

        {!isGroupedSeries && item.durationSec > 0 && savedSec > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
            <div className="h-full w-full bg-white/20">
              <div
                className="h-full playon-gradient-bar"
                style={{
                  width: `${Math.min(100, Math.max(4, Math.round((savedSec / item.durationSec) * 100)))}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="px-0.5 space-y-0.5">
        <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
          {displayTitle}
        </p>
        {metadataLine && (
          <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">{metadataLine}</p>
        )}
      </div>
    </button>
  );
}

export function MediaShelvesView({
  catalog,
  vaultIdSet,
  disableHistory,
  progressMap,
  activeProfileName,
  shuffleSeed: externalShuffleSeed,
  onReshuffleFeatured,
  onPlay,
  onOpenDetail,
  onOpenCategory,
  onOpenGenre,
  onOpenProvenance,
  onClearProgress,
  onOpenHistory,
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
        if (dur > 0 && entry.positionSec / dur >= 0.95) return false;
        return true;
      })
      .sort((a, b) => (b.entry?.updatedAt || 0) - (a.entry?.updatedAt || 0));
  }, [catalog, disableHistory, progressMap]);

  const historyItems = useMemo(() => {
    if (disableHistory) return [];
    const byId = new Map(catalog.map((m) => [m.id, m]));
    return Object.values(progressMap)
      .filter((entry) => entry && entry.positionSec >= 1)
      .map((entry) => {
        const item = byId.get(entry.mediaId);
        return {
          entry,
          item,
          title: item?.title || entry.title || 'Média écouté',
          posterUrl: item?.posterUrl || entry.posterUrl || '',
          category: item?.category || entry.category || 'Média',
          mediaKind: item?.mediaKind || entry.mediaKind || 'video',
          seriesLabel: formatSeriesEpisodeLabel({
            seriesName: item?.seriesName ?? entry.seriesName,
            seasonNumber: item?.seasonNumber ?? entry.seasonNumber,
            episodeNumber: item?.episodeNumber ?? entry.episodeNumber,
          }),
          durationSec: item?.durationSec || entry.durationSec || 0,
        };
      })
      .sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));
  }, [catalog, disableHistory, progressMap]);

  // "Films à l'affiche": Random selection of movies released in the current year from present back to 3 weeks, max 20
  const { eligibleFeaturedCount, featuredMovies } = useMemo(() => {
    const nowMs = Date.now();
    const eligible = catalog.filter((item) =>
      isMovieReleasedWithinLastThreeWeeksCurrentYear(item, nowMs)
    );
    const randomized = seededShuffleArray(eligible, activeShuffleSeed).slice(0, 20);
    return {
      eligibleFeaturedCount: eligible.length,
      featuredMovies: randomized,
    };
  }, [catalog, activeShuffleSeed]);

  // Hero spotlight: prioritize a movie from Films à l'affiche with artwork, else most recent catalog item with artwork
  const heroItem = useMemo(() => {
    if (catalog.length === 0) return null;
    const fromFeatured =
      featuredMovies.find((m) => m.backdropUrl || m.posterUrl) || featuredMovies[0];
    if (fromFeatured) return fromFeatured;
    return catalog.find((m) => m.backdropUrl || m.posterUrl) || catalog[0];
  }, [catalog, featuredMovies]);

  // Shelves grouped by user-configured Host Directory Libellé (when distinct directories are configured)
  const { directoryShelves, coveredSingleCategoryLabels } = useMemo(() => {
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
  }, [catalog, progressMap]);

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

  const heroImage = heroItem ? heroItem.backdropUrl || heroItem.posterUrl : '';
  const heroGenre = heroItem ? getMediaGenre(heroItem) : '';
  const heroFolderTrail = heroItem ? getMediaFolderBreadcrumb(heroItem) : '';
  const heroSavedSec =
    heroItem && !disableHistory ? progressMap[heroItem.id]?.positionSec || 0 : 0;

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

      {/* Cinematic Focal Hero Showcase */}
      {heroItem && (
        <section className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#11151E] shadow-2xl">
          <div className="relative min-h-[260px] sm:min-h-[340px] flex items-end">
            {heroImage ? (
              <img
                src={heroImage}
                alt={heroItem.title}
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-55"
              />
            ) : (
              <div className="absolute inset-0 bg-gradient-to-br from-[#1C2436] via-[#11151E] to-[#090B10]" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/70 to-[#090B10]/25" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#090B10]/95 via-[#090B10]/65 to-transparent" />

            <div className="relative z-10 w-full p-5 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="space-y-3 max-w-2xl">
                <p className="text-xs font-mono tracking-wide text-[#FDBA74] tabular-nums">
                  {[
                    featuredMovies.some((f) => f.id === heroItem.id)
                      ? 'À l’affiche'
                      : heroItem.category,
                    heroGenre,
                    heroItem.year ? String(heroItem.year) : '',
                    heroItem.durationSec > 0 ? formatDuration(heroItem.durationSec) : '',
                    heroItem.resolution && heroItem.resolution !== 'Source locale'
                      ? heroItem.resolution
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>

                <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F4F5F7] text-balance leading-tight">
                  {heroItem.seriesName || heroItem.title}
                </h1>

                {heroItem.description && (
                  <p className="text-xs sm:text-sm text-[#D1D5DB] line-clamp-2 leading-relaxed">
                    {heroItem.description}
                  </p>
                )}

                {heroFolderTrail && (
                  <p className="text-[11px] font-mono text-[#9AA3B2] flex items-center gap-1.5">
                    <FolderOpen className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                    <span className="truncate">{heroFolderTrail}</span>
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onPlay(heroItem)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl playon-btn-primary text-xs sm:text-sm cursor-pointer min-h-[42px]"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>
                      {heroSavedSec > 2
                        ? `Reprendre (${formatDuration(heroSavedSec)})`
                        : 'Lire maintenant'}
                    </span>
                  </button>

                  {onOpenDetail && (
                    <button
                      type="button"
                      onClick={() => onOpenDetail(heroItem)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28]/90 border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/55 transition-colors cursor-pointer min-h-[42px] backdrop-blur-md"
                    >
                      <Info className="w-4 h-4 text-[#FB923C]" />
                      <span>Fiche &amp; détails</span>
                    </button>
                  )}
                </div>
              </div>

              {heroItem.posterUrl && (
                <div className="hidden lg:block w-32 aspect-[2/3] rounded-xl overflow-hidden border border-white/15 shadow-2xl shrink-0">
                  <img
                    src={heroItem.posterUrl}
                    alt={heroItem.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>
          </div>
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

              return (
                <div
                  key={`continue-${item.id}`}
                  className="group/card relative w-32 sm:w-36 md:w-44 shrink-0 snap-start space-y-2"
                >
                  <button
                    type="button"
                    onClick={() => onPlay(item)}
                    className="w-full text-left space-y-2 cursor-pointer focus-visible:outline-none"
                  >
                    <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                      {coverSrc ? (
                        <img
                          src={coverSrc}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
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

                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </span>
                      </div>

                      <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                        <div className="h-full w-full bg-white/20">
                          <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </div>

                    <div className="px-0.5">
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
                    </div>
                  </button>

                  {onClearProgress && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClearProgress(item.id);
                      }}
                      title="Retirer de Continuer à écouter"
                      aria-label={`Retirer ${item.title} de Continuer à écouter`}
                      className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/75 text-[#D1D5DB] hover:text-[#EF4444] flex items-center justify-center opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </ShelfRowScroller>
        </section>
      )}

      {/* Films à l'affiche — Uniquement affiché si des films récents existent */}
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
                  {eligibleFeaturedCount > 20 ? ` / ${eligibleFeaturedCount}` : ''}
                </span>
              </div>
              <p className="text-xs text-[#9AA3B2] tabular-nums">
                Sélection aléatoire des sorties {currentYear} (3 dernières semaines · 20 films maximum)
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
                onClick={() => onOpenCategory('Film')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer"
              >
                <span>Tous les films</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <ShelfRowScroller label="Films à l’affiche">
            {featuredMovies.map((item) => (
              <MediaPosterCard
                key={`featured-${item.id}`}
                item={item}
                inVault={vaultIdSet.has(item.id)}
                savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
                onClick={() => (onOpenDetail ? onOpenDetail(item) : onPlay(item))}
              />
            ))}
          </ShelfRowScroller>
        </section>
      )}

      {/* Shelves grouped by User-Configured Directory Libellé */}
      {directoryShelves.map((shelf) => (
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
            {shelf.groupedItems.slice(0, MAX_SHELF_CARDS).map((group) => (
              <MediaPosterCard
                key={`dir-${shelf.label}-${group.item.id}`}
                item={group.item}
                inVault={vaultIdSet.has(group.item.id)}
                savedSec={disableHistory ? 0 : progressMap[group.item.id]?.positionSec || 0}
                seriesGroup={group}
                onClick={() => (onOpenDetail ? onOpenDetail(group.item) : onPlay(group.item))}
              />
            ))}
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
            {shelf.groupedItems.slice(0, MAX_SHELF_CARDS).map((group) => (
              <MediaPosterCard
                key={`${shelf.key}-${group.item.id}`}
                item={group.item}
                inVault={vaultIdSet.has(group.item.id)}
                savedSec={disableHistory ? 0 : progressMap[group.item.id]?.positionSec || 0}
                seriesGroup={group}
                onClick={() => (onOpenDetail ? onOpenDetail(group.item) : onPlay(group.item))}
              />
            ))}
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
            {shelf.groupedItems.slice(0, MAX_SHELF_CARDS).map((group) => (
              <MediaPosterCard
                key={`sec-${group.item.id}`}
                item={group.item}
                inVault={vaultIdSet.has(group.item.id)}
                savedSec={disableHistory ? 0 : progressMap[group.item.id]?.positionSec || 0}
                seriesGroup={group}
                onClick={() => (onOpenDetail ? onOpenDetail(group.item) : onPlay(group.item))}
              />
            ))}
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
                const isCompleted = durationSec > 0 && entry.positionSec / durationSec >= 0.95;
                const coverSrc = item?.posterUrl || posterUrl || item?.backdropUrl || '';

                return (
                  <button
                    key={`hist-${entry.mediaId}`}
                    type="button"
                    onClick={() => (item ? onPlay(item) : onOpenHistory?.())}
                    className="group/card w-32 sm:w-36 md:w-44 shrink-0 snap-start text-left space-y-2 cursor-pointer focus-visible:outline-none"
                  >
                    <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                      {coverSrc ? (
                        <img
                          src={coverSrc}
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

                      {isCompleted && (
                        <div
                          className="absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border playon-gradient-bg border-white/25 text-[#090B10]"
                          title="Déjà visionné"
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </div>
                      )}

                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </span>
                      </div>

                      <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                        <div className="h-full w-full bg-white/20">
                          <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </div>

                    <div className="px-0.5">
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
                    </div>
                  </button>
                );
              })}
          </ShelfRowScroller>
        </section>
      )}
    </div>
  );
}
