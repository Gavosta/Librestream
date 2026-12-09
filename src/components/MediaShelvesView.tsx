import { useMemo, useRef } from 'react';
import {
  Cast,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  History,
  Lock,
  Music,
  Play,
  X,
} from 'lucide-react';
import type { MediaCategory, MediaItem, WatchProgressEntry } from '../types/media';
import {
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
} from '../utils/format';

interface MediaShelvesViewProps {
  catalog: MediaItem[];
  serverName: string;
  vaultIdSet: Set<string>;
  disableHistory: boolean;
  progressMap: Record<string, WatchProgressEntry>;
  activeProfileName?: string;
  onPlay: (item: MediaItem, trailer?: boolean) => void;
  onOpenDetail?: (item: MediaItem) => void;
  onOpenCategory: (category: MediaCategory) => void;
  onOpenCast?: () => void;
  onClearProgress?: (mediaId: string) => void;
  onOpenHistory?: () => void;
}

const SHELF_CATEGORIES: Array<{ category: MediaCategory; heading: string }> = [
  { category: 'Film', heading: 'Films à l’affiche' },
  { category: 'Séries', heading: 'Séries & Épisodes' },
  { category: 'Musique', heading: 'Musique & Audio Hi-Fi' },
  { category: 'Documentaire', heading: 'Documentaires' },
  { category: 'Animation', heading: 'Animation' },
  { category: 'Podcast', heading: 'Podcasts' },
  { category: 'Personnel', heading: 'Archives personnelles' },
];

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
        className="hidden md:flex items-center justify-center w-9 h-9 rounded-full bg-[#090B10]/85 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDE047] absolute -left-3 top-[38%] -translate-y-1/2 z-10 opacity-0 group-hover/shelf:opacity-100 transition-opacity shadow-lg cursor-pointer backdrop-blur-md"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>

      <div
        ref={scrollerRef}
        className="flex items-stretch gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory playon-no-scrollbar"
      >
        {children}
      </div>

      <button
        type="button"
        onClick={() => scrollShelf(1)}
        aria-label={`Défiler ${label} vers la droite`}
        className="hidden md:flex items-center justify-center w-9 h-9 rounded-full bg-[#090B10]/85 border border-white/15 text-[#F4F5F7] hover:border-[#FB923C]/60 hover:text-[#FDE047] absolute -right-3 top-[38%] -translate-y-1/2 z-10 opacity-0 group-hover/shelf:opacity-100 transition-opacity shadow-lg cursor-pointer backdrop-blur-md"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}

export function MediaShelvesView({
  catalog,
  serverName,
  vaultIdSet,
  disableHistory,
  progressMap,
  activeProfileName,
  onPlay,
  onOpenDetail,
  onOpenCategory,
  onOpenCast,
  onClearProgress,
  onOpenHistory,
}: MediaShelvesViewProps) {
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

  const shelvesToRender = useMemo(() => {
    const populated = SHELF_CATEGORIES.map((shelf) => ({
      ...shelf,
      items: catalog.filter((item) => item.category === shelf.category),
    })).filter((shelf) => shelf.items.length > 0);

    if (populated.length > 0) return populated;
    return [
      {
        category: 'Film' as MediaCategory,
        heading: 'Ajouts récents sur votre serveur',
        items: catalog,
      },
    ];
  }, [catalog]);

  // Spotlight priority: latest paused media or first video with poster
  const heroCandidate = useMemo(() => {
    if (continueWatchingItems.length > 0) {
      return continueWatchingItems[0];
    }
    const firstWithPoster = catalog.find((item) => Boolean(item.posterUrl)) || catalog[0];
    return firstWithPoster ? { item: firstWithPoster, entry: progressMap[firstWithPoster.id] } : null;
  }, [catalog, continueWatchingItems, progressMap]);

  const shortServerTag = serverName.toUpperCase().slice(0, 28);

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

      {/* Cinematic PlayOn Hero Spotlight */}
      {heroCandidate && (
        <section className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#11151E]">
          <div
            aria-hidden="true"
            className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-[radial-gradient(circle,rgba(251,146,60,0.22)_0%,rgba(251,113,133,0.1)_48%,transparent_75%)] blur-3xl pointer-events-none"
          />
          <div className="relative aspect-[16/10] sm:aspect-[21/9] w-full max-h-[420px]">
            {heroCandidate.item.backdropUrl || heroCandidate.item.posterUrl ? (
              <img
                src={heroCandidate.item.backdropUrl || heroCandidate.item.posterUrl}
                alt={heroCandidate.item.title}
                referrerPolicy="no-referrer"
                fetchPriority="high"
                decoding="async"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-[#1B2232] via-[#11151E] to-[#090B10]" />
            )}

            {/* Measured contrast scrims */}
            <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/65 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#090B10]/90 via-[#090B10]/45 to-transparent" />

            <div className="absolute inset-x-0 bottom-0 p-5 sm:p-8 lg:p-10 max-w-2xl space-y-3">
              <p className="text-[11px] font-mono uppercase tracking-wider text-[#FDBA74] tabular-nums">
                {heroCandidate.entry && heroCandidate.entry.positionSec > 2
                  ? `Reprendre à ${formatDuration(heroCandidate.entry.positionSec)}`
                  : 'À la une sur votre serveur'}{' '}
                · {heroCandidate.item.category} · {heroCandidate.item.year}
                {heroCandidate.item.resolution ? ` · ${heroCandidate.item.resolution}` : ''}
              </p>

              <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F4F5F7] text-balance leading-tight">
                {heroCandidate.item.title}
              </h1>

              {heroCandidate.item.description && (
                <p className="text-xs sm:text-sm text-[#D1D5DB] line-clamp-2 leading-relaxed">
                  {heroCandidate.item.description}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onPlay(heroCandidate.item, false)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl playon-btn-primary text-xs sm:text-sm cursor-pointer min-h-[44px]"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {heroCandidate.entry && heroCandidate.entry.positionSec > 2
                      ? 'Reprendre la lecture'
                      : 'Lire maintenant'}
                  </span>
                </button>

                {heroCandidate.item.trailerUrl && (
                  <button
                    type="button"
                    onClick={() => onPlay(heroCandidate.item, true)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#11151E]/85 backdrop-blur-md border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:bg-[#171C28] transition-colors cursor-pointer min-h-[44px]"
                  >
                    <Film className="w-4 h-4 text-[#FB923C]" />
                    <span>Bande-annonce</span>
                  </button>
                )}

                {onOpenDetail && (
                  <button
                    type="button"
                    onClick={() => onOpenDetail(heroCandidate.item)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#11151E]/85 backdrop-blur-md border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:bg-[#171C28] transition-colors cursor-pointer min-h-[44px]"
                  >
                    <span>
                      {heroCandidate.item.category === 'Séries' || heroCandidate.item.seriesName
                        ? 'Saisons & Épisodes'
                        : 'Fiche du film'}
                    </span>
                  </button>
                )}

                {onOpenCast && (
                  <button
                    type="button"
                    onClick={onOpenCast}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#11151E]/85 backdrop-blur-md border border-white/15 text-xs sm:text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:bg-[#171C28] transition-colors cursor-pointer min-h-[44px]"
                  >
                    <Cast className="w-4 h-4 text-[#FB923C]" />
                    <span className="hidden sm:inline">Diffuser sur TV</span>
                    <span className="sm:hidden">TV</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Continuer à écouter (Resume paused series, films, and audio) */}
      {continueWatchingItems.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
                <Clock className="w-5 h-5 text-[#FB923C]" />
                <span>Continuer à écouter</span>
              </h2>
              <p className="text-[11px] font-mono tracking-wider text-[#9AA3B2]">
                {activeProfileName ? `${activeProfileName.toUpperCase()} · ` : ''}
                {shortServerTag}
              </p>
            </div>
          </div>

          <ShelfRowScroller label="Continuer à écouter">
            {continueWatchingItems.map(({ item, entry }) => {
              const dur = item.durationSec || entry.durationSec || 0;
              const pct =
                dur > 0
                  ? Math.min(99, Math.max(4, Math.round((entry.positionSec / dur) * 100)))
                  : 15;
              const coverSrc = item.posterUrl || item.backdropUrl;
              const episodeLabel = formatSeriesEpisodeLabel(item);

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

                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                        <div
                          className="h-full playon-gradient-bar"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="px-0.5">
                      <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                        {episodeLabel
                          ? `${episodeLabel} · Reprise ${formatDuration(entry.positionSec)}`
                          : `${item.year} · Reprise ${formatDuration(entry.positionSec)}`}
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

      {/* Historique des écoutes */}
      {historyItems.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
                <History className="w-5 h-5 text-[#FB923C]" />
                <span>Historique des écoutes</span>
              </h2>
              <p className="text-[11px] font-mono tracking-wider text-[#9AA3B2] tabular-nums">
                {activeProfileName ? `${activeProfileName.toUpperCase()} · ` : ''}
                {historyItems.length} {historyItems.length > 1 ? 'TITRES ÉCOUTÉS' : 'TITRE ÉCOUTÉ'}
              </p>
            </div>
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
                const coverSrc = posterUrl || item?.backdropUrl || '';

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

                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                        <div className="h-full playon-gradient-bar" style={{ width: `${pct}%` }} />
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

      {/* Categorized Media Shelves */}
      {shelvesToRender.map((shelf) => (
        <section key={shelf.heading} className="space-y-3.5">
          <button
            type="button"
            onClick={() => onOpenCategory(shelf.category)}
            className="w-full flex items-center justify-between gap-3 text-left group cursor-pointer"
          >
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#FB923C] transition-colors">
                {shelf.heading}
              </h2>
              <p className="text-[11px] font-mono tracking-wider text-[#9AA3B2] tabular-nums">
                {shortServerTag} · {shelf.items.length} média{shelf.items.length > 1 ? 's' : ''}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA3B2] group-hover:text-[#FB923C] transition-colors shrink-0">
              <span className="hidden sm:inline">Explorer</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <ShelfRowScroller label={shelf.heading}>
            {shelf.items.map((item) => {
              const inVault = vaultIdSet.has(item.id);
              const savedSec = disableHistory ? 0 : progressMap[item.id]?.positionSec || 0;
              const isWatched =
                !inVault && item.durationSec > 0 && savedSec / item.durationSec > 0.85;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => (onOpenDetail ? onOpenDetail(item) : onPlay(item))}
                  className="group/card w-32 sm:w-36 md:w-44 shrink-0 snap-start text-left space-y-2 cursor-pointer focus-visible:outline-none"
                >
                  <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                    {item.posterUrl || item.backdropUrl ? (
                      <img
                        src={item.posterUrl || item.backdropUrl}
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

                    {(inVault || isWatched) && (
                      <div
                        className={`absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border ${
                          inVault
                            ? 'bg-[#22C55E]/90 border-[#22C55E] text-[#090B10]'
                            : 'playon-gradient-bg border-white/25 text-[#090B10]'
                        }`}
                        title={inVault ? 'Disponible hors-ligne' : 'Déjà visionné'}
                      >
                        {inVault ? (
                          <Lock className="w-3 h-3" />
                        ) : (
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        )}
                      </div>
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </span>
                    </div>

                    {item.durationSec > 0 && savedSec > 0 && (
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                        <div
                          className="h-full playon-gradient-bar"
                          style={{
                            width: `${Math.min(100, Math.round((savedSec / item.durationSec) * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="px-0.5">
                    <p className="text-xs sm:text-sm font-semibold text-[#F4F5F7] truncate group-hover/card:text-[#FB923C] transition-colors">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                      {formatSeriesEpisodeLabel(item) ||
                        `${item.year}${
                          item.resolution && item.resolution !== 'Source locale'
                            ? ` · ${item.resolution.replace(/^\d+×\d+\s*/, '').replace(/[()]/g, '') || item.codec}`
                            : ''
                        }`}
                    </p>
                  </div>
                </button>
              );
            })}
          </ShelfRowScroller>
        </section>
      ))}
    </div>
  );
}
