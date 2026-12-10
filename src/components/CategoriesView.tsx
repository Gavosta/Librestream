import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Film,
  FolderOpen,
  LayoutGrid,
  Music,
  Play,
  Tv,
} from 'lucide-react';
import type {
  MediaCategory,
  MediaItem,
  WatchlistEntry,
  WatchProgressEntry,
} from '../types/media';
import {
  isMediaInWatchlist,
  isSeriesItemWatched,
  isWatchEntryCompleted,
} from '../utils/format';
import {
  getMediaGenre,
  groupCatalogSeriesForDisplay,
  type DisplayMediaGroup,
} from '../utils/mediaOrganization';
import { MediaPosterCard } from './MediaShelvesView';
import { isSeriesMediaItem } from './MediaDetailView';

interface CategoriesViewProps {
  catalog: MediaItem[];
  vaultIdSet: Set<string>;
  disableHistory: boolean;
  progressMap: Record<string, WatchProgressEntry>;
  watchlist?: WatchlistEntry[];
  onPlay: (item: MediaItem, trailer?: boolean) => void;
  onOpenDetail: (item: MediaItem, seasonNumber?: number) => void;
  onToggleWatched?: (item: MediaItem, isSeriesGroup?: boolean, explicitWatched?: boolean) => void;
  onToggleWatchlist?: (item: MediaItem, isSeriesGroup?: boolean) => void;
}

const ORDERED_CATEGORIES: Array<{
  category: MediaCategory;
  label: string;
}> = [
  { category: 'Film', label: 'Films' },
  { category: 'Séries', label: 'Séries' },
  { category: 'Documentaire', label: 'Documentaires' },
  { category: 'Animation', label: 'Animation' },
  { category: 'Musique', label: 'Musique & Audio' },
  { category: 'Podcast', label: 'Podcasts' },
  { category: 'Personnel', label: 'Vidéos personnelles' },
];

export function CategoriesView({
  catalog,
  vaultIdSet,
  disableHistory,
  progressMap,
  watchlist = [],
  onOpenDetail,
  onToggleWatched,
  onToggleWatchlist,
}: CategoriesViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<'Toutes' | MediaCategory>('Toutes');
  const [selectedGenre, setSelectedGenre] = useState<string>('Tous');

  const categoryBuckets = useMemo(() => {
    const out: Array<{
      category: MediaCategory;
      label: string;
      groups: DisplayMediaGroup[];
      rawCount: number;
    }> = [];

    for (const entry of ORDERED_CATEGORIES) {
      const items = catalog.filter((item) => {
        if (entry.category === 'Séries') {
          return isSeriesMediaItem(item);
        }
        return item.category === entry.category && !isSeriesMediaItem(item);
      });
      if (items.length === 0) continue;

      if (entry.category === 'Séries') {
        const grouped = groupCatalogSeriesForDisplay(items, progressMap).sort((a, b) =>
          (a.item.seriesName || a.item.title).localeCompare(
            b.item.seriesName || b.item.title,
            'fr',
            { sensitivity: 'base' }
          )
        );
        out.push({
          category: entry.category,
          label: entry.label,
          groups: grouped,
          rawCount: grouped.length,
        });
      } else {
        const sorted = [...items]
          .sort(
            (a, b) =>
              (b.year || 0) - (a.year || 0) ||
              a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })
          )
          .map((item): DisplayMediaGroup => ({
            item,
            isGroupedSeries: false,
            episodeCount: 1,
            seasonCount: 0,
          }));
        out.push({
          category: entry.category,
          label: entry.label,
          groups: sorted,
          rawCount: sorted.length,
        });
      }
    }

    return out;
  }, [catalog, progressMap]);

  const genreBuckets = useMemo(() => {
    const map = new Map<
      string,
      {
        genre: string;
        items: MediaItem[];
      }
    >();

    for (const item of catalog) {
      if (selectedCategory !== 'Toutes') {
        const matchesCat =
          selectedCategory === 'Séries'
            ? isSeriesMediaItem(item)
            : item.category === selectedCategory && !isSeriesMediaItem(item);
        if (!matchesCat) continue;
      }
      const genre = getMediaGenre(item);
      if (!genre) continue;
      const key = genre.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(key, { genre, items: [item] });
      }
    }

    return Array.from(map.values())
      .map((entry) => {
        const nonSeries: DisplayMediaGroup[] = entry.items
          .filter((item) => !isSeriesMediaItem(item))
          .map((item) => ({
            item,
            isGroupedSeries: false,
            episodeCount: 1,
            seasonCount: 0,
          }));
        const seriesOnly = entry.items.filter((item) => isSeriesMediaItem(item));
        const groupedSeries = groupCatalogSeriesForDisplay(seriesOnly, progressMap);
        const groups = [...nonSeries, ...groupedSeries].sort(
          (a, b) =>
            (b.item.year || 0) - (a.item.year || 0) ||
            (a.item.seriesName || a.item.title).localeCompare(
              b.item.seriesName || b.item.title,
              'fr',
              { sensitivity: 'base' }
            )
        );
        return {
          genre: entry.genre,
          groups,
        };
      })
      .sort((a, b) => b.groups.length - a.groups.length || a.genre.localeCompare(b.genre, 'fr'));
  }, [catalog, progressMap, selectedCategory]);

  const filteredGroups = useMemo(() => {
    if (selectedGenre !== 'Tous') {
      const matched = genreBuckets.find(
        (g) => g.genre.toLowerCase() === selectedGenre.toLowerCase()
      );
      return matched ? matched.groups : [];
    }
    if (selectedCategory !== 'Toutes') {
      const matched = categoryBuckets.find((b) => b.category === selectedCategory);
      return matched ? matched.groups : [];
    }
    return [];
  }, [categoryBuckets, genreBuckets, selectedCategory, selectedGenre]);

  const renderGroupCard = (group: DisplayMediaGroup, idx: number, keyPrefix: string) => {
    const { item, isGroupedSeries } = group;
    const isWatched = isGroupedSeries
      ? isSeriesItemWatched(catalog, item, progressMap)
      : isWatchEntryCompleted(progressMap[item.id], item.durationSec);

    return (
      <MediaPosterCard
        key={`${keyPrefix}-${group.item.id}`}
        item={item}
        fluidWidth
        inVault={vaultIdSet.has(item.id)}
        savedSec={disableHistory ? 0 : progressMap[item.id]?.positionSec || 0}
        durationSec={progressMap[item.id]?.durationSec || 0}
        isWatched={isWatched}
        inWatchlist={isMediaInWatchlist(watchlist, item, isGroupedSeries)}
        priority={idx < 12}
        seriesGroup={isGroupedSeries ? group : undefined}
        onClick={() => onOpenDetail(item)}
        onToggleWatched={
          onToggleWatched ? () => onToggleWatched(item, isGroupedSeries) : undefined
        }
        onToggleWatchlist={
          onToggleWatchlist ? () => onToggleWatchlist(item, isGroupedSeries) : undefined
        }
      />
    );
  };

  if (catalog.length === 0) {
    return (
      <section className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 sm:p-12 text-center space-y-3">
        <LayoutGrid className="w-10 h-10 text-[#FB923C] mx-auto" />
        <h2 className="text-xl font-bold text-[#F4F5F7]">Aucune catégorie disponible</h2>
        <p className="text-xs sm:text-sm text-[#9AA3B2] max-w-md mx-auto">
          Les films, séries et médias apparaîtront ici dès que le serveur aura indexé le catalogue.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header + Category / Genre Filter Bar */}
      <section className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <LayoutGrid className="w-5 h-5 text-[#FB923C]" />
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F4F5F7]">
                Catégories
              </h1>
              <p className="text-xs text-[#9AA3B2]">
                Vos médias classés par catégorie et par genre
              </p>
            </div>
          </div>

          {(selectedCategory !== 'Toutes' || selectedGenre !== 'Tous') && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('Toutes');
                setSelectedGenre('Tous');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/60 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Toutes les catégories</span>
            </button>
          )}
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar -mx-1 px-1">
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('Toutes');
              setSelectedGenre('Tous');
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[38px] ${
              selectedCategory === 'Toutes' && selectedGenre === 'Tous'
                ? 'playon-btn-primary'
                : 'bg-[#090B10] border border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            Toutes ({categoryBuckets.length})
          </button>

          {categoryBuckets.map((bucket) => {
            const active = selectedCategory === bucket.category;
            return (
              <button
                key={bucket.category}
                type="button"
                onClick={() => {
                  setSelectedCategory(bucket.category);
                  setSelectedGenre('Tous');
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors min-h-[38px] flex items-center gap-1.5 ${
                  active
                    ? 'playon-btn-primary font-semibold'
                    : 'bg-[#090B10] border border-white/[0.08] text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-[#FDBA74]'
                }`}
              >
                <span>{bucket.label}</span>
                <span className="font-mono tabular-nums text-[10px] opacity-80">
                  {bucket.rawCount}
                </span>
              </button>
            );
          })}
        </div>

        {/* Genre Pills */}
        {genreBuckets.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar -mx-1 px-1 pt-0.5">
            <span className="text-[11px] font-medium text-[#9AA3B2] shrink-0 mr-1">Genres :</span>
            <button
              type="button"
              onClick={() => setSelectedGenre('Tous')}
              className={`px-2.5 py-1 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedGenre === 'Tous'
                  ? 'bg-[#171C28] text-[#F4F5F7] font-semibold'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04]'
              }`}
            >
              Tous
            </button>
            {genreBuckets.map((g) => {
              const active = selectedGenre.toLowerCase() === g.genre.toLowerCase();
              return (
                <button
                  key={`cat-genre-${g.genre}`}
                  type="button"
                  onClick={() => setSelectedGenre(active ? 'Tous' : g.genre)}
                  className={`px-2.5 py-1 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? 'playon-btn-primary font-semibold'
                      : 'bg-[#090B10] border border-white/[0.07] text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-[#FDBA74]'
                  }`}
                >
                  <span>{g.genre}</span>
                  <span className="font-mono tabular-nums text-[10px] opacity-75">
                    {g.groups.length}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Filtered View: Selected Category or Genre */}
      {selectedCategory !== 'Toutes' || selectedGenre !== 'Tous' ? (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between gap-3 border-b border-white/[0.07] pb-2.5">
            <h2 className="text-lg sm:text-xl font-bold text-[#F4F5F7]">
              {selectedGenre !== 'Tous' && selectedCategory !== 'Toutes'
                ? `${ORDERED_CATEGORIES.find((c) => c.category === selectedCategory)?.label || selectedCategory} · ${selectedGenre}`
                : selectedGenre !== 'Tous'
                  ? selectedGenre
                  : ORDERED_CATEGORIES.find((c) => c.category === selectedCategory)?.label ||
                    selectedCategory}
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
              {filteredGroups.length}
            </span>
          </div>

          {filteredGroups.length === 0 ? (
            <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 text-center text-sm text-[#9AA3B2]">
              Aucun média dans cette sélection.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
              {filteredGroups.map((group, idx) =>
                renderGroupCard(group, idx, `filtered-${selectedCategory}-${selectedGenre}`)
              )}
            </div>
          )}
        </section>
      ) : (
        /* Default View: Placed cleanly by Category, then by Genre */
        <div className="space-y-10">
          {categoryBuckets.map((bucket) => (
            <section key={`cat-section-${bucket.category}`} className="space-y-4">
              <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] pb-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategory(bucket.category)}
                  className="flex items-baseline gap-2.5 text-left group cursor-pointer"
                >
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors flex items-center gap-2">
                    {bucket.category === 'Séries' ? (
                      <Tv className="w-4 h-4 text-[#FB923C]" />
                    ) : bucket.category === 'Musique' ? (
                      <Music className="w-4 h-4 text-[#FB923C]" />
                    ) : (
                      <Film className="w-4 h-4 text-[#FB923C]" />
                    )}
                    <span>{bucket.label}</span>
                  </h2>
                  <span className="text-xs font-mono font-normal tabular-nums text-[#FDBA74]">
                    {bucket.rawCount}
                  </span>
                </button>

                {bucket.groups.length > 12 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory(bucket.category)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] transition-colors cursor-pointer"
                  >
                    <span>Tout voir ({bucket.groups.length})</span>
                    <Play className="w-3 h-3 fill-current" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                {bucket.groups
                  .slice(0, 12)
                  .map((group, idx) => renderGroupCard(group, idx, `cat-${bucket.category}`))}
              </div>
            </section>
          ))}

          {/* Genre / Directory-derived Sections */}
          {genreBuckets.length > 0 && (
            <div className="space-y-8 pt-2 border-t border-white/[0.08]">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#FB923C]" />
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#F4F5F7]">
                  Par genre
                </h2>
              </div>

              {genreBuckets.map((gBucket) => (
                <section key={`genre-sec-${gBucket.genre}`} className="space-y-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedGenre(gBucket.genre)}
                      className="flex items-baseline gap-2.5 text-left group cursor-pointer"
                    >
                      <h3 className="text-base sm:text-lg font-semibold text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors">
                        {gBucket.genre}
                      </h3>
                      <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
                        {gBucket.groups.length}
                      </span>
                    </button>

                    {gBucket.groups.length > 12 && (
                      <button
                        type="button"
                        onClick={() => setSelectedGenre(gBucket.genre)}
                        className="text-xs font-medium text-[#9AA3B2] hover:text-[#FB923C] cursor-pointer"
                      >
                        Tout voir ({gBucket.groups.length})
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                    {gBucket.groups
                      .slice(0, 12)
                      .map((group, idx) => renderGroupCard(group, idx, `genre-${gBucket.genre}`))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
