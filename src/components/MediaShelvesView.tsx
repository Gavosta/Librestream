import { Check, ChevronRight, Clock, Film, History, Lock, Music, Play, X } from 'lucide-react';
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
  onPlay: (item: MediaItem) => void;
  onOpenCategory: (category: MediaCategory) => void;
  onClearProgress?: (mediaId: string) => void;
  onOpenHistory?: () => void;
}

const SHELF_CATEGORIES: Array<{ category: MediaCategory; heading: string }> = [
  { category: 'Film', heading: 'Récemment ajouté dans Films' },
  { category: 'Séries', heading: 'Récemment ajouté dans Séries' },
  { category: 'Musique', heading: 'Récemment ajouté dans Musique' },
  { category: 'Documentaire', heading: 'Récemment ajouté dans Documentaires' },
  { category: 'Animation', heading: 'Récemment ajouté dans Animation' },
  { category: 'Podcast', heading: 'Récemment ajouté dans Podcasts' },
  { category: 'Personnel', heading: 'Récemment ajouté dans Personnel' },
];

export function MediaShelvesView({
  catalog,
  serverName,
  vaultIdSet,
  disableHistory,
  progressMap,
  activeProfileName,
  onPlay,
  onOpenCategory,
  onClearProgress,
  onOpenHistory,
}: MediaShelvesViewProps) {
  const continueWatchingItems = disableHistory
    ? []
    : catalog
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

  const historyItems = disableHistory
    ? []
    : Object.values(progressMap)
        .filter((entry) => entry && entry.positionSec >= 1)
        .map((entry) => {
          const item = catalog.find((m) => m.id === entry.mediaId);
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

  const populatedShelves = SHELF_CATEGORIES.map((shelf) => ({
    ...shelf,
    items: catalog.filter((item) => item.category === shelf.category),
  })).filter((shelf) => shelf.items.length > 0);

  // If few categories exist, also show an "Ajouts récents" shelf across all media
  const shelvesToRender =
    populatedShelves.length > 0
      ? populatedShelves
      : [
          {
            category: 'Film' as MediaCategory,
            heading: 'Récemment ajouté sur votre serveur',
            items: catalog,
          },
        ];

  const shortServerTag = serverName.toUpperCase().slice(0, 28);

  return (
    <div className="space-y-8">
      {/* Continuer à écouter (Resume paused series, films, and audio) */}
      {continueWatchingItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
                <Clock className="w-5 h-5 text-[#E5A93C]" />
                <span>Continuer à écouter</span>
              </h2>
              <p className="text-[11px] font-mono tracking-wider text-[#9AA3B2]">
                {activeProfileName ? `${activeProfileName.toUpperCase()} · ` : ''}
                {shortServerTag}
              </p>
            </div>
          </div>

          <div className="flex items-stretch gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory">
            {continueWatchingItems.map(({ item, entry }) => {
              const dur = item.durationSec || entry.durationSec || 0;
              const pct = dur > 0 ? Math.min(99, Math.max(4, Math.round((entry.positionSec / dur) * 100))) : 15;

              return (
                <div
                  key={`continue-${item.id}`}
                  className="group/card relative w-52 sm:w-60 shrink-0 snap-start space-y-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onPlay(item)}
                    className="w-full text-left space-y-1.5 cursor-pointer focus-visible:outline-none"
                  >
                    <div className="relative aspect-video w-full rounded-lg overflow-hidden bg-[#151923] border border-white/[0.1] shadow-md">
                      {item.posterUrl ? (
                        <img
                          src={item.posterUrl}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-3 bg-gradient-to-br from-[#1B2232] to-[#0B0D12]">
                          {item.mediaKind === 'audio' ? (
                            <Music className="w-7 h-7 text-[#E5A93C]" />
                          ) : (
                            <Film className="w-7 h-7 text-[#E5A93C]" />
                          )}
                          <span className="text-[11px] text-[#9AA3B2] truncate max-w-full">
                            {item.title}
                          </span>
                        </div>
                      )}

                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />

                      {/* Center / Hover Play Icon */}
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="w-10 h-10 rounded-full bg-[#E5A93C]/95 text-[#0B0D12] flex items-center justify-center shadow-lg group-hover/card:scale-110 transition-transform">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </div>

                      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between text-[11px] font-mono text-[#F4F5F7]">
                        <span className="px-1.5 py-0.5 rounded bg-black/70 text-[#E5A93C]">
                          Reprise {formatDuration(entry.positionSec)}
                        </span>
                        {dur > 0 && (
                          <span className="text-[#D1D5DB]">{formatDuration(dur)}</span>
                        )}
                      </div>

                      {/* Progress bar */}
                      <div className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20">
                        <div
                          className="h-full bg-[#E5A93C]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="px-0.5">
                      <p className="text-xs sm:text-sm font-medium text-[#F4F5F7] truncate group-hover/card:text-[#E5A93C] transition-colors">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-[#9AA3B2] truncate">
                        {formatSeriesEpisodeLabel(item) ||
                          `${item.category} · ${item.subtitle || item.year}`}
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
                      className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/70 text-[#D1D5DB] hover:text-[#EF4444] flex items-center justify-center opacity-0 group-hover/card:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Historique des écoutes (Cover art, Titre, Série / Saison / Épisode) */}
      {historyItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] flex items-center gap-2">
                <History className="w-5 h-5 text-[#E5A93C]" />
                <span>Historique des écoutes</span>
              </h2>
              <p className="text-[11px] font-mono tracking-wider text-[#9AA3B2]">
                {activeProfileName ? `${activeProfileName.toUpperCase()} · ` : ''}
                {historyItems.length} {historyItems.length > 1 ? 'TITRES ÉCOUTÉS' : 'TITRE ÉCOUTÉ'}
              </p>
            </div>
            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#E5A93C] hover:text-[#F0B952] cursor-pointer"
              >
                <span>Tout voir</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-stretch gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory">
            {historyItems.slice(0, 12).map(({ entry, item, title, posterUrl, category, mediaKind, seriesLabel, durationSec }) => {
              const pct =
                durationSec > 0
                  ? Math.min(100, Math.max(4, Math.round((entry.positionSec / durationSec) * 100)))
                  : 15;
              const isCompleted = durationSec > 0 && entry.positionSec / durationSec >= 0.95;

              return (
                <button
                  key={`hist-${entry.mediaId}`}
                  type="button"
                  onClick={() => (item ? onPlay(item) : onOpenHistory?.())}
                  className="group/card w-44 sm:w-52 shrink-0 snap-start text-left space-y-1.5 cursor-pointer focus-visible:outline-none"
                >
                  <div className="relative aspect-video w-full rounded-lg overflow-hidden bg-[#151923] border border-white/[0.1] shadow-md">
                    {posterUrl ? (
                      <img
                        src={posterUrl}
                        alt={title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-1 p-3 bg-gradient-to-br from-[#1B2232] to-[#0B0D12]">
                        {mediaKind === 'audio' ? (
                          <Music className="w-6 h-6 text-[#E5A93C]" />
                        ) : (
                          <Film className="w-6 h-6 text-[#E5A93C]" />
                        )}
                      </div>
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                    <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-[10px] font-mono text-[#F4F5F7]">
                      <span className="px-1.5 py-0.5 rounded bg-black/75 text-[#E5A93C]">
                        {isCompleted ? 'Terminé' : formatDuration(entry.positionSec)}
                      </span>
                      {entry.updatedAt > 0 && (
                        <span className="text-[#D1D5DB] truncate ml-1">
                          {formatHistoryTimestamp(entry.updatedAt)}
                        </span>
                      )}
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                      <div className="h-full bg-[#E5A93C]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>

                  <div className="px-0.5">
                    <p className="text-xs sm:text-sm font-medium text-[#F4F5F7] truncate group-hover/card:text-[#E5A93C] transition-colors">
                      {title}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2] truncate">
                      {seriesLabel || category}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {shelvesToRender.map((shelf) => (
        <section key={shelf.heading} className="space-y-3">
          <button
            type="button"
            onClick={() => onOpenCategory(shelf.category)}
            className="w-full flex items-center justify-between gap-3 text-left group cursor-pointer"
          >
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[#F4F5F7] group-hover:text-[#E5A93C] transition-colors">
                {shelf.heading}
              </h2>
              <p className="text-[11px] font-mono tracking-wider text-[#9AA3B2]">
                {shortServerTag}
              </p>
            </div>
            <ChevronRight className="w-5 h-5 text-[#9AA3B2] group-hover:text-[#E5A93C] shrink-0" />
          </button>

          <div className="flex items-stretch gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory">
            {shelf.items.map((item) => {
              const inVault = vaultIdSet.has(item.id);
              const savedSec = disableHistory ? 0 : progressMap[item.id]?.positionSec || 0;
              const isWatchedOrSaved =
                inVault || (item.durationSec > 0 && savedSec / item.durationSec > 0.85);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onPlay(item)}
                  className="group/card w-32 sm:w-36 md:w-40 shrink-0 snap-start text-left space-y-1.5 cursor-pointer focus-visible:outline-none"
                >
                  <div className="relative aspect-[2/3] w-full rounded-lg overflow-hidden bg-[#151923] border border-white/[0.08] shadow-md">
                    {item.posterUrl ? (
                      <img
                        src={item.posterUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#0B0D12]">
                        {item.mediaKind === 'audio' ? (
                          <Music className="w-8 h-8 text-[#E5A93C]" />
                        ) : (
                          <Film className="w-8 h-8 text-[#E5A93C]" />
                        )}
                        <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                          {item.title}
                        </span>
                      </div>
                    )}

                    {/* Top-right checkmark / offline badge */}
                    <div
                      className={`absolute top-2 right-2 w-6 h-6 rounded-md flex items-center justify-center backdrop-blur-sm border ${
                        inVault
                          ? 'bg-[#22C55E]/90 border-[#22C55E] text-[#0B0D12]'
                          : isWatchedOrSaved
                            ? 'bg-[#E5A93C] border-[#E5A93C] text-[#0B0D12]'
                            : 'bg-black/55 border-white/15 text-[#F4F5F7]'
                      }`}
                      title={inVault ? 'Disponible hors-ligne' : item.codec}
                    >
                      {inVault ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      )}
                    </div>

                    {/* Hover play overlay */}
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="w-11 h-11 rounded-full bg-[#E5A93C] text-[#0B0D12] flex items-center justify-center shadow-lg">
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </span>
                    </div>

                    {/* Progress bar at bottom */}
                    {item.durationSec > 0 && savedSec > 0 && (
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                        <div
                          className="h-full bg-[#E5A93C]"
                          style={{
                            width: `${Math.min(100, Math.round((savedSec / item.durationSec) * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="px-0.5">
                    <p className="text-xs sm:text-sm font-medium text-[#F4F5F7] truncate group-hover/card:text-[#E5A93C] transition-colors">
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
          </div>
        </section>
      ))}
    </div>
  );
}
