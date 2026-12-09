import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Cast,
  Check,
  Copy,
  ExternalLink,
  Film,
  Music,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Square,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CastSessionState,
  MediaItem,
  NetworkStatus,
  WatchPartyState,
} from '../types/media';
import { formatDuration, formatSeriesEpisodeLabel } from '../utils/format';
import { isSeriesMediaItem } from './MediaDetailView';

export interface CreateWatchPartyOptions {
  userName: string;
  roomName: string;
  mediaId: string;
  customCode?: string;
  autoPlayNextEpisode: boolean;
}

interface CastViewProps {
  catalog: MediaItem[];
  network: NetworkStatus | null;
  pairedSession: CastSessionState | null;
  activeCastCode: string;
  watchParty: WatchPartyState | null;
  defaultUserName?: string;
  onJoinSession: (code: string) => Promise<void>;
  onSendCommand: (
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => Promise<void>;
  onOpenTvMode: () => void;
  onCreateWatchParty: (options: CreateWatchPartyOptions) => Promise<void>;
  onJoinWatchParty: (roomCode: string, userName: string) => Promise<void>;
  onLeaveWatchParty?: () => void;
  onOpenMedia: (item: MediaItem) => void;
}

type CatalogPickerEntry =
  | {
      kind: 'single';
      key: string;
      title: string;
      subtitle: string;
      item: MediaItem;
      searchText: string;
    }
  | {
      kind: 'series';
      key: string;
      title: string;
      subtitle: string;
      seasons: number[];
      episodes: MediaItem[];
      searchText: string;
    };

export function CastView({
  catalog,
  network,
  pairedSession,
  activeCastCode,
  watchParty,
  defaultUserName = 'Hôte',
  onJoinSession,
  onSendCommand,
  onOpenTvMode,
  onCreateWatchParty,
  onJoinWatchParty,
  onLeaveWatchParty,
  onOpenMedia,
}: CastViewProps) {
  const [codeInput, setCodeInput] = useState(activeCastCode || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chromecastMsg, setChromecastMsg] = useState('');

  const [partyUser, setPartyUser] = useState(defaultUserName || 'Hôte');
  const [roomName, setRoomName] = useState('');
  const [customPin, setCustomPin] = useState('');
  const [mediaSearch, setMediaSearch] = useState('');
  const [selectedEntryKey, setSelectedEntryKey] = useState<string>('');
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [autoPlayNextEpisode, setAutoPlayNextEpisode] = useState<boolean>(true);
  const [creatingParty, setCreatingParty] = useState(false);
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [partyError, setPartyError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const tvUrl = `${network?.lanUrls[0] || window.location.origin}/?mode=tv`;

  // Group server catalog into individual media + grouped series for clean selection
  const catalogEntries = useMemo<CatalogPickerEntry[]>(() => {
    const seriesMap = new Map<string, MediaItem[]>();
    const singles: CatalogPickerEntry[] = [];

    for (const item of catalog) {
      if (isSeriesMediaItem(item)) {
        const seriesKey = (item.seriesName || item.title || item.id).trim().toLowerCase();
        const existing = seriesMap.get(seriesKey) || [];
        existing.push(item);
        seriesMap.set(seriesKey, existing);
      } else {
        singles.push({
          kind: 'single',
          key: `item:${item.id}`,
          title: item.title,
          subtitle: `${item.category}${item.year ? ` · ${item.year}` : ''}${item.durationSec > 0 ? ` · ${formatDuration(item.durationSec)}` : ''}`,
          item,
          searchText: `${item.title} ${item.category} ${item.artistName || ''} ${item.year || ''} ${item.description || ''}`.toLowerCase(),
        });
      }
    }

    const seriesEntries: CatalogPickerEntry[] = Array.from(seriesMap.entries()).map(
      ([seriesKey, eps]) => {
        const sortedEps = [...eps].sort((a, b) => {
          const sa = a.seasonNumber || 1;
          const sb = b.seasonNumber || 1;
          if (sa !== sb) return sa - sb;
          const ea = a.episodeNumber || 0;
          const eb = b.episodeNumber || 0;
          if (ea !== eb) return ea - eb;
          return a.title.localeCompare(b.title);
        });
        const seasons = Array.from(
          new Set(sortedEps.map((ep) => ep.seasonNumber || 1))
        ).sort((a, b) => a - b);
        const seriesTitle = (sortedEps[0]?.seriesName || sortedEps[0]?.title || 'Série').trim();
        return {
          kind: 'series',
          key: `series:${seriesKey}`,
          title: seriesTitle,
          subtitle: `Série · ${seasons.length} saison${seasons.length > 1 ? 's' : ''} · ${sortedEps.length} épisode${sortedEps.length > 1 ? 's' : ''}`,
          seasons,
          episodes: sortedEps,
          searchText: `${seriesTitle} séries ${sortedEps
            .map((e) => `${e.title} ${e.description || ''}`)
            .join(' ')}`.toLowerCase(),
        };
      }
    );

    return [...seriesEntries, ...singles].sort((a, b) => a.title.localeCompare(b.title));
  }, [catalog]);

  const filteredEntries = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    if (!q) return catalogEntries;
    return catalogEntries.filter((entry) => entry.searchText.includes(q));
  }, [catalogEntries, mediaSearch]);

  // Keep a valid default selection whenever catalog loads
  useEffect(() => {
    if (catalogEntries.length === 0) return;
    if (!selectedEntryKey || !catalogEntries.some((e) => e.key === selectedEntryKey)) {
      const first = catalogEntries[0];
      setSelectedEntryKey(first.key);
      if (first.kind === 'series') {
        const firstSeason = first.seasons[0] ?? 1;
        setSelectedSeason(firstSeason);
        const firstEp =
          first.episodes.find((ep) => (ep.seasonNumber || 1) === firstSeason) || first.episodes[0];
        setSelectedEpisodeId(firstEp?.id || '');
      } else {
        setSelectedEpisodeId(first.item.id);
      }
    }
  }, [catalogEntries, selectedEntryKey]);

  const selectedEntry = useMemo(
    () => catalogEntries.find((e) => e.key === selectedEntryKey) || null,
    [catalogEntries, selectedEntryKey]
  );

  const selectedSeriesSeasonEpisodes = useMemo(() => {
    if (!selectedEntry || selectedEntry.kind !== 'series') return [];
    return selectedEntry.episodes.filter((ep) => (ep.seasonNumber || 1) === selectedSeason);
  }, [selectedEntry, selectedSeason]);

  const resolvedMedia = useMemo<MediaItem | null>(() => {
    if (!selectedEntry) return null;
    if (selectedEntry.kind === 'single') return selectedEntry.item;
    return (
      selectedSeriesSeasonEpisodes.find((ep) => ep.id === selectedEpisodeId) ||
      selectedSeriesSeasonEpisodes[0] ||
      selectedEntry.episodes[0] ||
      null
    );
  }, [selectedEntry, selectedSeriesSeasonEpisodes, selectedEpisodeId]);

  const handleSelectEntry = (entry: CatalogPickerEntry) => {
    setSelectedEntryKey(entry.key);
    if (entry.kind === 'series') {
      const firstSeason = entry.seasons[0] ?? 1;
      setSelectedSeason(firstSeason);
      const firstEp =
        entry.episodes.find((ep) => (ep.seasonNumber || 1) === firstSeason) || entry.episodes[0];
      setSelectedEpisodeId(firstEp?.id || '');
    } else {
      setSelectedEpisodeId(entry.item.id);
    }
  };

  const handleSelectSeason = (seasonNum: number) => {
    setSelectedSeason(seasonNum);
    if (selectedEntry?.kind === 'series') {
      const firstEp =
        selectedEntry.episodes.find((ep) => (ep.seasonNumber || 1) === seasonNum) ||
        selectedEntry.episodes[0];
      setSelectedEpisodeId(firstEp?.id || '');
    }
  };

  const handleConnect = async () => {
    const cleaned = codeInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Saisissez le code à 6 chiffres affiché sur l’écran TV.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onJoinSession(cleaned);
    } catch {
      setError('Aucune session active trouvée pour ce code.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleCastDiscovery = () => {
    const win = window as unknown as {
      chrome?: { cast?: { requestSession?: (ok: () => void, err: () => void) => void } };
    };
    if (win.chrome?.cast?.requestSession) {
      win.chrome.cast.requestSession(
        () => setChromecastMsg('Chromecast connecté sur le réseau local.'),
        () => setChromecastMsg('Aucun Chromecast détecté par le navigateur.')
      );
      return;
    }
    setChromecastMsg(
      'Pour Chromecast matériel, ouvrez cette page dans Chrome sur votre réseau local, ou utilisez le Récepteur universel pour Fire TV Stick et Android TV.'
    );
  };

  const handleStartWatchParty = async () => {
    setPartyError('');
    const targetMedia = resolvedMedia || catalog[0] || null;
    if (!targetMedia) {
      setPartyError('Aucun média disponible sur le serveur.');
      return;
    }
    const cleanPin = customPin.replace(/\D/g, '');
    if (customPin.trim() && cleanPin.length !== 4) {
      setPartyError('Le code personnalisé doit contenir exactement 4 chiffres.');
      return;
    }
    setCreatingParty(true);
    try {
      const cleanUser = partyUser.trim() || 'Hôte';
      await onCreateWatchParty({
        userName: cleanUser,
        roomName: roomName.trim() || `Salon de ${cleanUser}`,
        mediaId: targetMedia.id,
        customCode: cleanPin.length === 4 ? cleanPin : undefined,
        autoPlayNextEpisode,
      });
      onOpenMedia(targetMedia);
    } catch (err) {
      setPartyError(
        err instanceof Error ? err.message : 'Impossible de créer le salon simultané.'
      );
    } finally {
      setCreatingParty(false);
    }
  };

  const handleJoinPartyForm = async (e: FormEvent) => {
    e.preventDefault();
    setPartyError('');
    const rawCode = partyCodeInput.trim().toUpperCase();
    if (!rawCode) {
      setPartyError('Entrez le code à 4 chiffres du salon.');
      return;
    }
    try {
      await onJoinWatchParty(rawCode, partyUser.trim() || 'Invité');
    } catch (err) {
      setPartyError(err instanceof Error ? err.message : 'Salon introuvable.');
    }
  };

  const activeMedia = pairedSession?.mediaId
    ? catalog.find((item) => item.id === pairedSession.mediaId) || null
    : null;

  const currentPartyMedia = watchParty?.mediaId
    ? catalog.find((item) => item.id === watchParty.mediaId) || null
    : null;

  return (
    <div className="space-y-6">
      <section className="space-y-1 max-w-2xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F5F7]">
          Diffusion TV &amp; Lecture Simultanée
        </h1>
        <p className="text-xs sm:text-sm text-[#9AA3B2]">
          Diffusez sur Fire TV Stick, Android TV ou Chromecast, ou lancez un salon synchronisé à plusieurs.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Left: Pair & Remote Control */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Télécommande &amp; Jumelage Récepteur TV
            </h2>
            <p className="text-xs text-[#9AA3B2]">
              Ouvrez <code className="font-mono text-[#F4F5F7]">{tvUrl}</code> sur votre Fire TV Stick ou téléviseur, puis entrez le code affiché.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
              placeholder="Code à 6 chiffres"
              className="flex-1 min-w-[160px] px-4 py-2.5 rounded-xl bg-[#090B10] border border-white/15 font-mono tabular-nums text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] min-h-[44px]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={handleConnect}
              className="px-5 py-2.5 rounded-xl playon-btn-primary text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 min-h-[44px]"
            >
              {busy ? 'Connexion...' : 'Connecter l’écran'}
            </button>
          </div>

          {error && <p className="text-xs text-[#EF4444]">{error}</p>}

          {pairedSession ? (
            <div className="pt-4 border-t border-white/[0.08] space-y-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-[#9AA3B2]">Session active</p>
                  <p className="text-base font-mono font-semibold tabular-nums text-[#F4F5F7]">
                    Code {pairedSession.code} · {pairedSession.receiversCount} écran(s) connecté(s)
                  </p>
                </div>
                <span className="text-xs font-medium text-[#22C55E]">
                  {pairedSession.receiversCount > 0 ? 'Connecté en direct' : 'En attente d’écran'}
                </span>
              </div>

              <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-[#F4F5F7] truncate">
                    {activeMedia ? activeMedia.title : 'Aucun média en cours sur la TV'}
                  </p>
                  <span className="text-xs font-mono tabular-nums text-[#9AA3B2]">
                    {pairedSession.status === 'playing'
                      ? 'Lecture'
                      : pairedSession.status === 'paused'
                        ? 'En pause'
                        : 'Inactif'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onSendCommand(pairedSession.status === 'playing' ? 'pause' : 'play')
                    }
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
                  >
                    {pairedSession.status === 'playing' ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Lecture</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSendCommand('seek', {
                        positionSec: Math.max(0, pairedSession.positionSec - 5),
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#171C28] text-xs text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>-5s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSendCommand('seek', {
                        positionSec: pairedSession.positionSec + 5,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>+5s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendCommand('mute', { muted: !pairedSession.muted })}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    {pairedSession.muted ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    <span>{pairedSession.muted ? 'Son coupé' : 'Muet'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendCommand('stop')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#EF4444] hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Arrêter</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#9AA3B2]">
                  Envoyer immédiatement un média sur la TV :
                </p>
                <div className="max-h-64 overflow-y-auto playon-scroll divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl">
                  {catalog.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#090B10]/70 hover:bg-[#171C28] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#F4F5F7] truncate">{item.title}</p>
                        <p className="text-xs text-[#9AA3B2] truncate">
                          {item.category} · {formatDuration(item.durationSec)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSendCommand('load', { mediaId: item.id })}
                        className="px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Lancer sur TV
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="pt-4 border-t border-white/[0.08] text-xs text-[#9AA3B2]">
              Aucune TV jumelée pour le moment. Ouvrez le Récepteur TV pour obtenir un code.
            </div>
          )}
        </div>

        {/* Right: Watch Party + Fire TV Stick + Google Cast */}
        <div className="space-y-6">
          {/* Watch Together Card */}
          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5">
                  <Users className="w-5 h-5 text-[#FB923C]" />
                  <h2 className="text-lg font-semibold text-[#F4F5F7]">
                    Lecture simultanée à plusieurs (Watch Party)
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-[#9AA3B2] leading-relaxed">
                  Créez un salon avec nom et code à 4 chiffres, recherchez un film ou une série et regardez ensemble en temps réel.
                </p>
              </div>
            </div>

            {watchParty && (
              <div className="p-4 rounded-xl bg-[#090B10] border border-[#22C55E]/35 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                      {watchParty.roomName || 'Salon actif'}
                    </p>
                    <p className="text-xs text-[#9AA3B2] truncate">
                      {currentPartyMedia
                        ? `${currentPartyMedia.seriesName ? `${currentPartyMedia.seriesName} · ` : ''}${formatSeriesEpisodeLabel(currentPartyMedia) ? `${formatSeriesEpisodeLabel(currentPartyMedia)} — ` : ''}${currentPartyMedia.title}`
                        : 'Lecture synchronisée active'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(watchParty.roomCode.replace(/^LS-/, '')).catch(() => {});
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 1600);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 font-mono tabular-nums text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                  >
                    <span>Code : {watchParty.roomCode.replace(/^LS-/, '')}</span>
                    {copiedCode ? (
                      <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9AA3B2]">
                  <span>
                    Participants ({watchParty.participants.length}) :{' '}
                    <strong className="text-[#F4F5F7]">
                      {watchParty.participants.map((p) => p.name).join(', ')}
                    </strong>
                  </span>
                  <span>
                    Enchaîner épisodes :{' '}
                    <strong className={watchParty.autoPlayNextEpisode ? 'text-[#22C55E]' : 'text-[#F4F5F7]'}>
                      {watchParty.autoPlayNextEpisode ? 'Oui' : 'Non'}
                    </strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {currentPartyMedia && (
                    <button
                      type="button"
                      onClick={() => onOpenMedia(currentPartyMedia)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Ouvrir le lecteur du salon</span>
                    </button>
                  )}
                  {onLeaveWatchParty && (
                    <button
                      type="button"
                      onClick={onLeaveWatchParty}
                      className="px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#EF4444] hover:bg-white/10 cursor-pointer"
                    >
                      Quitter le salon
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Salon Identity + 4-digit PIN */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="wp-room-name" className="block text-xs text-[#9AA3B2]">
                  Nom du salon
                </label>
                <input
                  id="wp-room-name"
                  type="text"
                  maxLength={48}
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="Ex. Soirée Ciné"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wp-user-name" className="block text-xs text-[#9AA3B2]">
                  Votre pseudo
                </label>
                <input
                  id="wp-user-name"
                  type="text"
                  maxLength={32}
                  value={partyUser}
                  onChange={(e) => setPartyUser(e.target.value)}
                  placeholder="Votre pseudo"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wp-custom-pin" className="block text-xs text-[#9AA3B2]">
                  Code à 4 chiffres
                </label>
                <input
                  id="wp-custom-pin"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={customPin}
                  onChange={(e) => setCustomPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Auto (ex. 4821)"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/10 font-mono tabular-nums text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
            </div>

            {/* Server-wide Media Search & Picker */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="wp-media-search" className="text-xs font-medium text-[#F4F5F7]">
                  Choisir un film, une série ou une musique sur le serveur
                </label>
                <span className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                  {filteredEntries.length} résultat{filteredEntries.length > 1 ? 's' : ''}
                </span>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="wp-media-search"
                  type="search"
                  value={mediaSearch}
                  onChange={(e) => setMediaSearch(e.target.value)}
                  placeholder="Rechercher parmi tout le serveur (titre, série, genre, année)..."
                  className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                {mediaSearch && (
                  <button
                    type="button"
                    onClick={() => setMediaSearch('')}
                    aria-label="Effacer la recherche"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="max-h-52 overflow-y-auto playon-scroll border border-white/[0.08] rounded-xl divide-y divide-white/[0.06] bg-[#090B10]/80">
                {filteredEntries.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-[#9AA3B2]">
                    Aucun média ne correspond à « {mediaSearch} ».
                  </p>
                ) : (
                  filteredEntries.map((entry) => {
                    const active = selectedEntry?.key === entry.key;
                    const Icon =
                      entry.kind === 'series'
                        ? Tv
                        : entry.item.mediaKind === 'audio'
                          ? Music
                          : Film;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => handleSelectEntry(entry)}
                        className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                          active ? 'bg-[#FB923C]/15' : 'hover:bg-[#171C28]/80'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-[#FB923C]' : 'text-[#9AA3B2]'
                            }`}
                          />
                          <div className="min-w-0">
                            <p
                              className={`text-xs font-medium truncate ${
                                active ? 'text-[#FDBA74]' : 'text-[#F4F5F7]'
                              }`}
                            >
                              {entry.title}
                            </p>
                            <p className="text-[11px] text-[#9AA3B2] truncate">{entry.subtitle}</p>
                          </div>
                        </div>
                        {active && <Check className="w-4 h-4 text-[#FB923C] shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Cascading Season -> Episode selector when a Series is chosen */}
            {selectedEntry?.kind === 'series' && (
              <div className="p-3.5 rounded-xl bg-[#090B10] border border-[#FB923C]/30 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="wp-season-select" className="block text-xs text-[#9AA3B2]">
                      Saison
                    </label>
                    <select
                      id="wp-season-select"
                      value={selectedSeason}
                      onChange={(e) => handleSelectSeason(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/15 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      {selectedEntry.seasons.map((seasonNum) => (
                        <option key={seasonNum} value={seasonNum}>
                          Saison {seasonNum}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="wp-episode-select" className="block text-xs text-[#9AA3B2]">
                      Épisode
                    </label>
                    <select
                      id="wp-episode-select"
                      value={resolvedMedia?.id || ''}
                      onChange={(e) => setSelectedEpisodeId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/15 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      {selectedSeriesSeasonEpisodes.map((ep) => (
                        <option key={ep.id} value={ep.id}>
                          {ep.episodeNumber
                            ? `Ép. ${String(ep.episodeNumber).padStart(2, '0')} · `
                            : ''}
                          {ep.title}
                          {ep.durationSec > 0 ? ` (${formatDuration(ep.durationSec)})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Oui / Non button for automatic episode chaining */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <span className="text-xs text-[#D1D5DB]">
                Enchaîner les épisodes automatiquement dans le salon :
              </span>
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#11151E] border border-white/10">
                <button
                  type="button"
                  onClick={() => setAutoPlayNextEpisode(true)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    autoPlayNextEpisode
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Oui
                </button>
                <button
                  type="button"
                  onClick={() => setAutoPlayNextEpisode(false)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    !autoPlayNextEpisode
                      ? 'playon-btn-primary'
                      : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Non
                </button>
              </div>
            </div>

            {/* Create & Join Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={creatingParty || catalog.length === 0}
                onClick={handleStartWatchParty}
                className="px-4 py-2.5 rounded-xl playon-btn-primary text-xs sm:text-sm cursor-pointer disabled:opacity-50 min-h-[44px]"
              >
                {creatingParty ? 'Création...' : 'Créer le salon simultané'}
              </button>

              <form onSubmit={handleJoinPartyForm} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={7}
                  value={partyCodeInput}
                  onChange={(e) => setPartyCodeInput(e.target.value.toUpperCase())}
                  placeholder="Code (ex. 4821)"
                  className="w-32 px-3 py-2.5 rounded-xl bg-[#090B10] border border-white/15 text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] min-h-[44px]"
                />
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer min-h-[44px]"
                >
                  Rejoindre
                </button>
              </form>
            </div>
            {partyError && <p className="text-xs text-[#EF4444]">{partyError}</p>}
          </div>

          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Tv className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Écran Récepteur Fire TV Stick &amp; Android TV
              </h2>
            </div>
            <p className="text-sm text-[#9AA3B2] leading-relaxed">
              Affiche une interface plein écran pilotable à la télécommande (D-pad) et génère un code d’appairage temps réel.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onOpenTvMode}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer"
              >
                <Tv className="w-4 h-4" />
                <span>Passer cet écran en Mode TV</span>
              </button>
              <a
                href="/?mode=tv"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:bg-white/10"
              >
                <span>Nouvel onglet</span>
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          </div>

          <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Cast className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Google Cast &amp; Chromecast LAN
              </h2>
            </div>
            <p className="text-sm text-[#9AA3B2] leading-relaxed">
              Flux servis avec HTTP Byte-Range (206) sans transcodage cloud tiers.
            </p>
            <button
              type="button"
              onClick={handleGoogleCastDiscovery}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:bg-white/10 cursor-pointer"
            >
              <Cast className="w-4 h-4 text-[#FB923C]" />
              <span>Rechercher un appareil Chromecast</span>
            </button>
            {chromecastMsg && <p className="text-xs text-[#FDBA74]">{chromecastMsg}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
