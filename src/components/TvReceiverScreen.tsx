import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Shield,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tv,
} from 'lucide-react';
import { PlayOnWordmark } from './PlayOnBrand';
import { isSeriesMediaItem } from './MediaDetailView';
import type {
  CastSessionState,
  FamilyProfile,
  MediaCategory,
  MediaItem,
  TranscodeQuality,
  UpdateStatus,
  WatchProgressEntry,
} from '../types/media';
import {
  formatDuration,
  formatPlayerTime,
  formatSeriesEpisodeLabel,
  getClientDeviceMeta,
  saveWatchProgress,
} from '../utils/format';
import {
  createRandomShuffleSeed,
  getMediaGenre,
  isMovieReleasedWithinLastThreeWeeksCurrentYear,
  seededShuffleArray,
} from '../utils/mediaOrganization';

interface TvReceiverScreenProps {
  catalog: MediaItem[];
  updateStatus?: UpdateStatus | null;
  activeProfileId?: string;
  activeProfile?: FamilyProfile | null;
  authToken?: string | null;
  disableHistory?: boolean;
  shuffleSeed?: number;
  onReshuffleFeatured?: () => void;
  onOpenUpdates?: () => void;
  onSwitchProfile?: () => void;
  onProgressUpdated?: (entry: WatchProgressEntry) => void;
  onExitTvMode: () => void;
  renderAdminView?: () => ReactNode;
}

export function TvReceiverScreen({
  catalog,
  updateStatus,
  activeProfileId = 'default',
  activeProfile = null,
  authToken = null,
  disableHistory = false,
  shuffleSeed: externalShuffleSeed,
  onReshuffleFeatured,
  onOpenUpdates,
  onSwitchProfile,
  onProgressUpdated,
  onExitTvMode,
  renderAdminView,
}: TvReceiverScreenProps) {
  const [tvAdminOpen, setTvAdminOpen] = useState(false);
  const [session, setSession] = useState<CastSessionState | null>(null);
  const [localMedia, setLocalMedia] = useState<MediaItem | null>(null);
  const [tvDetail, setTvDetail] = useState<{ item: MediaItem; seasonNumber?: number } | null>(null);
  const [streamTicket, setStreamTicket] = useState<string | null>(null);
  const [quality, setQuality] = useState<TranscodeQuality>('original');
  const [safeMode, setSafeMode] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [transcodeStartSec, setTranscodeStartSec] = useState(0);
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const [playbackError, setPlaybackError] = useState('');
  const [connected, setConnected] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [probedDurationSec, setProbedDurationSec] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [localTvShuffleSeed, setLocalTvShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const activeTvShuffleSeed = externalShuffleSeed ?? localTvShuffleSeed;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const catalogRef = useRef<MediaItem[]>(catalog);
  catalogRef.current = catalog;
  const lastTvSyncRef = useRef<number>(0);
  const isLiveTranscodeRef = useRef(false);
  const pointerScrubbingRef = useRef(false);

  const knownDuration =
    localMedia && localMedia.durationSec > 0 ? localMedia.durationSec : probedDurationSec;

  const getActualCurrentTime = useCallback(() => {
    const el = videoRef.current;
    const raw = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
    const offset = isLiveTranscodeRef.current ? transcodeStartSec : 0;
    const total = offset + raw;
    const maxDur = duration > 0 ? duration : knownDuration;
    return maxDur > 0 ? Math.min(total, maxDur) : total;
  }, [duration, knownDuration, transcodeStartSec]);

  const getEffectiveDuration = useCallback(() => {
    const el = videoRef.current;
    const nativeDur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    if (isLiveTranscodeRef.current) {
      if (knownDuration > 0) return knownDuration;
      if (nativeDur > 0) return transcodeStartSec + nativeDur;
      return duration > 0 ? duration : 0;
    }
    if (nativeDur > 0) return nativeDur;
    if (knownDuration > 0) return knownDuration;
    return duration > 0 ? duration : 0;
  }, [duration, knownDuration, transcodeStartSec]);

  useEffect(() => {
    setFallbackLevel(0);
    setPlaybackError('');
    setStreamTicket(null);
    setQuality('original');
    setSafeMode(false);
    setQualityOpen(false);
    setTranscodeStartSec(0);
    setCurrentTime(0);
    setProbedDurationSec(0);
    setScrubTime(null);
    isLiveTranscodeRef.current = false;
    setDuration(localMedia?.durationSec && localMedia.durationSec > 0 ? localMedia.durationSec : 0);

    if (!localMedia) return;

    let active = true;
    const device = getClientDeviceMeta();
    const authHeaders: Record<string, string> = {};
    if (authToken) authHeaders.Authorization = `Bearer ${authToken}`;

    const run = async () => {
      let ticket: string | null = null;
      if (authToken) {
        const ticketRes = await fetch(`/api/media/${encodeURIComponent(localMedia.id)}/stream-ticket`, {
          method: 'POST',
          headers: {
            ...authHeaders,
            'x-device-id': device.deviceId,
            'x-device-name': device.deviceName,
          },
        }).catch(() => null);
        if (ticketRes && ticketRes.ok) {
          const data = (await ticketRes.json()) as { ticket?: string };
          if (active && data.ticket) {
            ticket = data.ticket;
            setStreamTicket(data.ticket);
          }
        }
      }

      if (localMedia.durationSec <= 0) {
        const qs = ticket ? `?ticket=${encodeURIComponent(ticket)}` : '';
        const probeRes = await fetch(
          `/api/media/${encodeURIComponent(localMedia.id)}/probe${qs}`,
          { headers: authHeaders }
        ).catch(() => null);
        if (probeRes && probeRes.ok) {
          const pData = (await probeRes.json()) as { durationSec?: number };
          if (active && pData.durationSec && pData.durationSec > 0) {
            setProbedDurationSec(pData.durationSec);
            setDuration((prev) => (prev > 0 ? prev : pData.durationSec || 0));
          }
        }
      }
    };

    run().catch(() => {});

    return () => {
      active = false;
    };
  }, [localMedia?.id, localMedia?.durationSec, authToken]);

  const syncTvProgress = useCallback(
    (mediaItem: MediaItem, posSec: number, durSec: number, force = false) => {
      if (disableHistory || !Number.isFinite(posSec) || posSec < 1) return;
      const safeDur = Number.isFinite(durSec) && durSec > 0 ? durSec : 0;
      const entry = saveWatchProgress(
        mediaItem.id,
        posSec,
        false,
        safeDur,
        activeProfileId,
        mediaItem
      );
      if (entry) onProgressUpdated?.(entry);
      const now = Date.now();
      if (force || now - lastTvSyncRef.current >= 4000) {
        lastTvSyncRef.current = now;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        fetch('/api/progress', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: mediaItem.id,
            positionSec: Math.floor(posSec),
            durationSec: Math.floor(safeDur || mediaItem.durationSec || 0),
          }),
        }).catch(() => {});
      }
    },
    [activeProfileId, authToken, disableHistory, onProgressUpdated]
  );

  useEffect(() => {
    if (!localMedia) return;
    const sendBeat = () => {
      const el = videoRef.current;
      const device = getClientDeviceMeta();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/playback/heartbeat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mediaId: localMedia.id,
          profileId: activeProfileId,
          positionSec: Math.floor(getActualCurrentTime()),
          durationSec: Math.floor(getEffectiveDuration()),
          status: el?.paused ? 'paused' : 'playing',
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: 'tv',
        }),
      }).catch(() => {});
    };
    sendBeat();
    const timer = window.setInterval(sendBeat, 10000);
    return () => {
      window.clearInterval(timer);
      const device = getClientDeviceMeta();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/playback/stop', {
        method: 'POST',
        headers,
        body: JSON.stringify({ profileId: activeProfileId, deviceId: device.deviceId }),
      }).catch(() => {});
    };
  }, [localMedia?.id, activeProfileId, authToken, getActualCurrentTime, getEffectiveDuration]);

  useEffect(() => {
    let active = true;
    let source: EventSource | null = null;

    const init = async () => {
      try {
        const res = await fetch('/api/cast/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const created = (await res.json()) as CastSessionState;
        if (!active) return;
        setSession(created);

        source = new EventSource(`/api/cast/events/${created.code}?role=receiver`);
        source.onopen = () => {
          if (active) setConnected(true);
        };
        source.onmessage = (evt) => {
          try {
            const next = JSON.parse(evt.data) as CastSessionState;
            setSession(next);
            if (next.mediaId) {
              const found = catalogRef.current.find((item) => item.id === next.mediaId) || null;
              setLocalMedia(found);
            } else if (next.status === 'idle') {
              setLocalMedia(null);
            }
          } catch {
            // Ignore malformed event
          }
        };
        source.onerror = () => {
          if (active) setConnected(false);
        };
      } catch {
        if (active) setConnected(false);
      }
    };

    init();
    return () => {
      active = false;
      source?.close();
    };
  }, []);

  const handleSeekTv = useCallback(
    (targetSec: number) => {
      const el = videoRef.current;
      if (!el || !localMedia) return;
      const maxDur = getEffectiveDuration();
      const clamped = Math.max(0, maxDur > 0 ? Math.min(targetSec, maxDur) : targetSec);
      setCurrentTime(clamped);
      syncTvProgress(localMedia, clamped, maxDur, true);

      if (!isLiveTranscodeRef.current) {
        el.currentTime = clamped;
        return;
      }

      const localTarget = clamped - transcodeStartSec;
      let insideSeekable = false;
      if (localTarget >= 0) {
        try {
          for (let i = 0; i < el.seekable.length; i++) {
            if (localTarget >= el.seekable.start(i) && localTarget <= el.seekable.end(i)) {
              insideSeekable = true;
              break;
            }
          }
        } catch {
          insideSeekable = false;
        }
      }

      if (insideSeekable) {
        el.currentTime = localTarget;
      } else {
        setTranscodeStartSec(Math.floor(clamped));
      }
    },
    [getEffectiveDuration, localMedia, syncTvProgress, transcodeStartSec]
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !session || !localMedia) return;
    el.volume = session.volume;
    el.muted = session.muted;

    if (Math.abs(getActualCurrentTime() - session.positionSec) > 2.5) {
      handleSeekTv(session.positionSec);
    }

    if (session.status === 'playing' && el.paused) {
      el.play().catch(() => {});
    } else if (session.status === 'paused' && !el.paused) {
      el.pause();
    }
  }, [session, localMedia, getActualCurrentTime, handleSeekTv]);

  useEffect(() => {
    const onTvToggle = () => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) el.play().catch(() => {});
      else el.pause();
    };
    window.addEventListener('playon-tv-toggle', onTvToggle);
    window.addEventListener('librestream-tv-toggle', onTvToggle);
    return () => {
      window.removeEventListener('playon-tv-toggle', onTvToggle);
      window.removeEventListener('librestream-tv-toggle', onTvToggle);
    };
  }, []);

  const handleStopTvPlayback = () => {
    if (!localMedia) return;
    const pos = getActualCurrentTime();
    const dur = getEffectiveDuration();
    if (pos >= 1) {
      syncTvProgress(localMedia, pos, dur, true);
    }
    const stopped = localMedia;
    setLocalMedia(null);
    setTvDetail({
      item: stopped,
      seasonNumber: isSeriesMediaItem(stopped) ? stopped.seasonNumber || 1 : undefined,
    });
  };

  const tvDetailSeasons = useMemo(() => {
    if (!tvDetail || !isSeriesMediaItem(tvDetail.item)) return [];
    const sName = (tvDetail.item.seriesName || '').trim().toLowerCase();
    const eps = catalog.filter(
      (c) =>
        isSeriesMediaItem(c) &&
        (sName ? (c.seriesName || '').trim().toLowerCase() === sName : c.id === tvDetail.item.id)
    );
    const seasons = Array.from(new Set((eps.length > 0 ? eps : [tvDetail.item]).map((e) => e.seasonNumber || 1)));
    return seasons.sort((a, b) => a - b);
  }, [catalog, tvDetail]);

  const tvDetailSeasonEpisodes = useMemo(() => {
    if (!tvDetail || !isSeriesMediaItem(tvDetail.item)) return [];
    const targetSeason = tvDetail.seasonNumber ?? tvDetail.item.seasonNumber ?? 1;
    const sName = (tvDetail.item.seriesName || '').trim().toLowerCase();
    const eps = catalog.filter(
      (c) =>
        isSeriesMediaItem(c) &&
        (c.seasonNumber || 1) === targetSeason &&
        (sName ? (c.seriesName || '').trim().toLowerCase() === sName : c.id === tvDetail.item.id)
    );
    return (eps.length > 0 ? eps : [tvDetail.item]).sort(
      (a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0) || a.title.localeCompare(b.title)
    );
  }, [catalog, tvDetail]);

  const tvFeatured = useMemo(() => {
    const eligible = catalog.filter((item) =>
      isMovieReleasedWithinLastThreeWeeksCurrentYear(item)
    );
    return {
      totalEligible: eligible.length,
      items: seededShuffleArray(eligible, activeTvShuffleSeed).slice(0, 20),
    };
  }, [catalog, activeTvShuffleSeed]);

  const tvGenreShelves = useMemo(() => {
    const byKey = new Map<
      string,
      { genre: string; categories: Set<MediaCategory>; items: MediaItem[] }
    >();
    for (const item of catalog) {
      const genre = getMediaGenre(item);
      if (!genre) continue;
      const key = genre.toLowerCase();
      let group = byKey.get(key);
      if (!group) {
        group = { genre, categories: new Set(), items: [] };
        byKey.set(key, group);
      }
      group.categories.add(item.category);
      group.items.push(item);
    }
    return Array.from(byKey.values())
      .map((g) => ({
        genre: g.genre,
        categorySummary: Array.from(g.categories).join(' · '),
        items: [...g.items].sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, 'fr')),
      }))
      .sort((a, b) => b.items.length - a.items.length || a.genre.localeCompare(b.genre, 'fr'));
  }, [catalog]);

  const tvOtherItems = useMemo(
    () => catalog.filter((item) => !getMediaGenre(item)),
    [catalog]
  );

  if (localMedia) {
    const activeQuality: TranscodeQuality =
      quality !== 'original'
        ? quality
        : fallbackLevel >= 2
          ? '720p'
          : fallbackLevel === 1
            ? localMedia.mediaKind === 'audio'
              ? 'audio-aac'
              : '1080p'
            : 'original';

    const useSafeMode = safeMode || fallbackLevel > 0;
    const params = new URLSearchParams();
    if (streamTicket) params.set('ticket', streamTicket);
    if (activeQuality !== 'original') params.set('quality', activeQuality);
    if (useSafeMode) params.set('safe', '1');
    if (transcodeStartSec > 0) params.set('t', String(Math.floor(transcodeStartSec)));
    const qs = params.toString();
    const streamSrc = qs
      ? `/api/stream/${encodeURIComponent(localMedia.id)}?${qs}`
      : `/api/stream/${encodeURIComponent(localMedia.id)}`;

    const qualityOptions: Array<{ id: TranscodeQuality; label: string }> =
      localMedia.mediaKind === 'audio'
        ? [
            { id: 'original', label: 'Original' },
            { id: 'audio-lossless', label: 'Lossless (FLAC)' },
            { id: 'audio-aac', label: 'AAC 320 kbps' },
            { id: 'audio-ac3', label: 'AC3 448 kbps' },
          ]
        : [
            { id: 'original', label: 'Original' },
            { id: '4k', label: '4K (2160p)' },
            { id: '2k', label: '2K (1440p)' },
            { id: '1080p', label: '1080p' },
            { id: '720p', label: '720p' },
          ];

    const displayedTime = scrubTime !== null ? scrubTime : currentTime;
    const sliderMax = Number.isFinite(duration) && duration > 0 ? duration : Math.max(displayedTime, 1);

    const streamElementKey = `${localMedia.id}-${activeQuality}-${useSafeMode ? 'safe' : 'auto'}-${transcodeStartSec}`;

    return (
      <div className="h-[100dvh] bg-black text-[#F4F5F7] flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-[max(1.5rem,4vw)] py-3 sm:py-4 bg-[#090B10]/90 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={handleStopTvPlayback}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#171C28] text-sm font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Fiche</span>
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold truncate">{localMedia.title}</h1>
              <p className="text-xs text-[#9AA3B2] truncate">
                {localMedia.category} · {localMedia.resolution}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setQualityOpen((v) => !v)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                qualityOpen || activeQuality !== 'original'
                  ? 'playon-btn-primary'
                  : 'bg-[#171C28] border border-white/10 text-[#F4F5F7]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{activeQuality === 'original' ? 'Qualité' : activeQuality.toUpperCase()}</span>
            </button>

            {session && (
              <div className="text-right">
                <p className="text-xs text-[#9AA3B2]">Code TV</p>
                <p className="text-lg font-mono tabular-nums playon-text-gradient">
                  {session.code}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center bg-black px-[max(1rem,4vw)] py-3 gap-3">
          <video
            key={streamElementKey}
            ref={videoRef}
            src={streamSrc}
            poster={localMedia.backdropUrl || localMedia.posterUrl || undefined}
            autoPlay
            playsInline
            preload="auto"
            disablePictureInPicture
            controlsList="nodownload noplaybackrate"
            onContextMenu={(e) => e.preventDefault()}
            onClick={() => {
              const el = videoRef.current;
              if (!el) return;
              if (el.paused) el.play().catch(() => {});
              else el.pause();
            }}
            onLoadedMetadata={() => {
              const el = videoRef.current;
              if (!el) return;
              el.muted = false;
              el.volume = 1;
              setPlaybackError('');
              const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
              const isLive =
                activeQuality !== 'original' ||
                useSafeMode ||
                !Number.isFinite(el.duration) ||
                el.duration <= 0;
              isLiveTranscodeRef.current = isLive;
              const resolvedDur = isLive
                ? knownDuration > 0
                  ? knownDuration
                  : nativeDur > 0
                    ? transcodeStartSec + nativeDur
                    : 0
                : nativeDur > 0
                  ? nativeDur
                  : knownDuration;
              setDuration(resolvedDur);
              el.play().catch(() => {});
            }}
            onDurationChange={() => {
              const el = videoRef.current;
              if (!el) return;
              const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
              const isLive =
                activeQuality !== 'original' ||
                useSafeMode ||
                !Number.isFinite(el.duration) ||
                el.duration <= 0;
              isLiveTranscodeRef.current = isLive;
              const resolvedDur = isLive
                ? knownDuration > 0
                  ? knownDuration
                  : nativeDur > 0
                    ? transcodeStartSec + nativeDur
                    : 0
                : nativeDur > 0
                  ? nativeDur
                  : knownDuration;
              setDuration(resolvedDur);
            }}
            onPlay={() => setIsPlaying(true)}
            onPlaying={() => setIsPlaying(true)}
            onError={() => {
              if (fallbackLevel === 0) {
                setTranscodeStartSec(Math.floor(getActualCurrentTime()));
                setSafeMode(true);
                setFallbackLevel(1);
              } else if (fallbackLevel === 1) {
                setTranscodeStartSec(Math.floor(getActualCurrentTime()));
                setSafeMode(true);
                setFallbackLevel(2);
              } else {
                setPlaybackError('Flux vidéo incompatible sur cet appareil TV.');
              }
            }}
            onTimeUpdate={() => {
              const el = videoRef.current;
              const pos = getActualCurrentTime();
              const dur = getEffectiveDuration();
              if (!pointerScrubbingRef.current) setCurrentTime(pos);
              if (dur > 0 && dur !== duration) setDuration(dur);
              syncTvProgress(localMedia, pos, dur, false);
              if (
                el &&
                localMedia.mediaKind !== 'audio' &&
                fallbackLevel === 0 &&
                !safeMode &&
                quality === 'original' &&
                !el.paused &&
                el.readyState >= 2 &&
                el.currentTime >= 4.0
              ) {
                const vFrames = (el as HTMLVideoElement & { webkitDecodedFrameCount?: number }).webkitDecodedFrameCount;
                const aBytes = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
                if (
                  (typeof vFrames === 'number' && vFrames === 0) ||
                  (Boolean(localMedia.audioCodec) &&
                    typeof aBytes === 'number' &&
                    !el.muted &&
                    el.volume > 0 &&
                    aBytes === 0)
                ) {
                  setTranscodeStartSec(Math.floor(pos));
                  setSafeMode(true);
                  setFallbackLevel(1);
                }
              }
            }}
            onPause={() => {
              setIsPlaying(false);
              syncTvProgress(localMedia, getActualCurrentTime(), getEffectiveDuration(), true);
            }}
            className="w-full flex-1 min-h-0 max-h-[calc(100dvh-14.5rem)] object-contain rounded-xl bg-black"
          />

          {qualityOpen && (
            <div className="w-full max-w-4xl p-3 rounded-2xl bg-[#11151E] border border-white/10 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#9AA3B2] mr-2">Qualité :</span>
              {qualityOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const pos = getActualCurrentTime();
                    setFallbackLevel(0);
                    setSafeMode(false);
                    setTranscodeStartSec(opt.id === 'original' ? 0 : Math.floor(pos));
                    setQuality(opt.id);
                    setQualityOpen(false);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                    activeQuality === opt.id
                      ? 'playon-btn-primary'
                      : 'bg-[#090B10] border border-white/10 text-[#D1D5DB]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {/* Synchronized TV Progress & Transport Bar (No speed selector, no mini-player) */}
          <div className="w-full max-w-5xl bg-[#090B10]/90 border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem]">
                {formatPlayerTime(displayedTime)}
              </span>
              <input
                type="range"
                min={0}
                max={sliderMax}
                step={0.5}
                value={Math.min(displayedTime, sliderMax)}
                onPointerDown={() => {
                  pointerScrubbingRef.current = true;
                  setScrubTime(currentTime);
                }}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (pointerScrubbingRef.current) setScrubTime(val);
                  else handleSeekTv(val);
                }}
                onPointerUp={(e) => {
                  if (pointerScrubbingRef.current) {
                    pointerScrubbingRef.current = false;
                    const val = Number((e.target as HTMLInputElement).value);
                    setScrubTime(null);
                    handleSeekTv(val);
                  }
                }}
                aria-label="Position de lecture TV"
                className="w-full accent-[#FB923C] cursor-pointer h-1.5"
              />
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem] text-right">
                {duration > 0 ? formatPlayerTime(duration) : '--:--'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => handleSeekTv(getActualCurrentTime() - 10)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>-10s</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const el = videoRef.current;
                  if (!el) return;
                  if (el.paused) el.play().catch(() => {});
                  else el.pause();
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl playon-btn-primary text-xs font-semibold focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{isPlaying ? 'Pause' : 'Lecture'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleSeekTv(getActualCurrentTime() + 10)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <span>+10s</span>
                <RotateCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleStopTvPlayback}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] hover:bg-[#EF4444]/85 text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop</span>
              </button>
            </div>
          </div>

          {playbackError && (
            <div className="mx-auto max-w-md p-4 rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-2">
              <AlertTriangle className="w-6 h-6 text-[#EF4444] mx-auto" />
              <p className="text-xs text-[#F4F5F7]">{playbackError}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // TV Movie / Series Season Detail View (shown after pressing Stop in TV mode)
  if (tvDetail) {
    const detailIsSeries = isSeriesMediaItem(tvDetail.item);
    const currentSeason = tvDetail.seasonNumber ?? tvDetail.item.seasonNumber ?? 1;
    const title = detailIsSeries ? tvDetail.item.seriesName || tvDetail.item.title : tvDetail.item.title;

    return (
      <div className="min-h-[100dvh] bg-[#090B10] text-[#F4F5F7] px-[max(1.5rem,4vw)] py-[max(1.5rem,3.5vh)] pt-[max(2rem,env(safe-area-inset-top))]">
        <div className="max-w-5xl mx-auto space-y-8">
          <button
            type="button"
            onClick={() => setTvDetail(null)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Catalogue TV</span>
          </button>

          <div className="rounded-2xl bg-[#11151E] border border-white/10 p-6 md:p-8 flex flex-col md:flex-row gap-6 items-start">
            {(tvDetail.item.posterUrl || tvDetail.item.backdropUrl) && (
              <img
                src={tvDetail.item.posterUrl || tvDetail.item.backdropUrl}
                alt={title}
                referrerPolicy="no-referrer"
                className="w-36 sm:w-44 aspect-[2/3] rounded-xl object-cover border border-white/10 shrink-0"
              />
            )}
            <div className="space-y-3 flex-1 min-w-0">
              <p className="text-xs font-mono text-[#FDBA74] uppercase">
                {tvDetail.item.category} · {tvDetail.item.year} · {tvDetail.item.resolution}
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-[#F4F5F7]">{title}</h1>
              {tvDetail.item.description && (
                <p className="text-sm text-[#D1D5DB] leading-relaxed">{tvDetail.item.description}</p>
              )}
              {!detailIsSeries && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setLocalMedia(tvDetail.item)}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl playon-btn-primary text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Lire maintenant</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {detailIsSeries && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {tvDetailSeasons.map((sNum) => (
                  <button
                    key={sNum}
                    type="button"
                    onClick={() => setTvDetail({ item: tvDetail.item, seasonNumber: sNum })}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none ${
                      sNum === currentSeason
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                    }`}
                  >
                    Saison {sNum}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {tvDetailSeasonEpisodes.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => setLocalMedia(ep)}
                    className="text-left p-4 rounded-2xl bg-[#11151E] border border-white/10 hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-mono text-[#FDBA74]">
                        {formatSeriesEpisodeLabel(ep) || `Saison ${currentSeason}`}
                      </p>
                      <p className="text-sm font-semibold text-[#F4F5F7] truncate">{ep.title}</p>
                      <p className="text-xs text-[#9AA3B2] tabular-nums">
                        {formatDuration(ep.durationSec)}
                      </p>
                    </div>
                    <span className="w-10 h-10 rounded-full playon-btn-primary flex items-center justify-center shrink-0">
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#090B10] text-[#F4F5F7] px-[max(1.5rem,4vw)] py-[max(1.5rem,3.5vh)] pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="max-w-7xl mx-auto space-y-8 lg:space-y-10">
        {/* 10-foot Fire TV / Android TV Header */}
        <header className="flex flex-wrap items-center justify-between gap-6 pb-6 border-b border-white/10">
          <div className="space-y-2">
            <PlayOnWordmark size="lg" suffix="TV" />
            <p className="text-sm text-[#9AA3B2]">
              Interface 10 pieds pour Amazon Fire TV Stick, Android TV et Récepteur Cast
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="px-5 py-3 rounded-2xl bg-[#11151E] border border-white/10">
              <div className="flex items-center gap-2 text-xs text-[#9AA3B2]">
                <Tv className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>
                  {connected
                    ? 'Récepteur prêt · Code d’appairage'
                    : 'Connexion au serveur local...'}
                </span>
              </div>
              <p className="text-2xl font-mono font-semibold tabular-nums tracking-widest playon-text-gradient mt-1">
                {session ? `${session.code.slice(0, 3)} ${session.code.slice(3)}` : '------'}
              </p>
            </div>

            {onOpenUpdates && (
              <button
                type="button"
                onClick={onOpenUpdates}
                className={`inline-flex items-center gap-2 px-4 py-3 rounded-xl border text-sm font-medium focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                  updateStatus?.hasUpdate
                    ? 'bg-[#FB923C]/20 border-[#FB923C] text-[#FDBA74]'
                    : 'bg-[#171C28] border-white/10 text-[#F4F5F7]'
                }`}
              >
                {updateStatus?.hasUpdate ? (
                  <Sparkles className="w-4 h-4" />
                ) : (
                  <ArrowDownToLine className="w-4 h-4" />
                )}
                <span>
                  {updateStatus?.hasUpdate
                    ? `MÀJ v${updateStatus.latestVersion}`
                    : `v${updateStatus?.currentVersion || '1.1.25'}`}
                </span>
              </button>
            )}

            {renderAdminView && (
              <button
                type="button"
                onClick={() => setTvAdminOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <Shield className="w-4 h-4 text-[#FB923C]" />
                <span>Admin</span>
              </button>
            )}

            {onSwitchProfile && (
              <button
                type="button"
                onClick={onSwitchProfile}
                title="Changer de profil utilisateur"
                className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <span
                  className="w-7 h-7 rounded-full text-[#090B10] text-xs font-bold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: activeProfile?.avatarColor || '#FB923C' }}
                >
                  {(
                    activeProfile?.username ||
                    activeProfile?.linkedUsername ||
                    activeProfile?.name ||
                    'P'
                  )
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
                <span className="max-w-[120px] truncate">
                  {activeProfile?.username ||
                    activeProfile?.linkedUsername ||
                    activeProfile?.name ||
                    'Profil'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onExitTvMode}
              className="px-5 py-3 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
            >
              Quitter le mode TV
            </button>
          </div>
        </header>

        {tvAdminOpen && renderAdminView ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => setTvAdminOpen(false)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Retour au catalogue TV</span>
              </button>
              <span className="text-xs font-mono text-[#FDBA74]">Onglet Admin · TV</span>
            </div>
            {renderAdminView()}
          </div>
        ) : (
        <>

        {/* D-Pad Navigable Organized Media Catalog */}
        {catalog.length === 0 ? (
          <section className="space-y-4">
            <div className="rounded-2xl bg-[#11151E] border border-white/10 p-10 text-center text-sm text-[#9AA3B2]">
              Aucun média disponible pour le moment. Ajoutez et synchronisez vos dossiers depuis l’onglet Admin du serveur Hôte.
            </div>
          </section>
        ) : (
          <div className="space-y-10">
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-[#FB923C]" />
                    <span>Films à l’affiche</span>
                    <span className="text-sm font-mono text-[#FDBA74] tabular-nums">
                      {tvFeatured.items.length}
                      {tvFeatured.totalEligible > 20 ? ` / ${tvFeatured.totalEligible}` : ''}
                    </span>
                  </h2>
                  <p className="text-xs text-[#9AA3B2]">
                    Sélection aléatoire des films sortis cette année ({new Date().getFullYear()} · 3 dernières semaines · max 20)
                  </p>
                </div>
                {tvFeatured.totalEligible > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      onReshuffleFeatured
                        ? onReshuffleFeatured()
                        : setLocalTvShuffleSeed(createRandomShuffleSeed())
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                  >
                    <Shuffle className="w-4 h-4 text-[#FB923C]" />
                    <span>Mélanger</span>
                  </button>
                )}
              </div>

              {tvFeatured.items.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {tvFeatured.items.map((item) => {
                    const genre = getMediaGenre(item);
                    return (
                      <button
                        key={`tv-feat-${item.id}`}
                        type="button"
                        onClick={() =>
                          setTvDetail({
                            item,
                            seasonNumber: isSeriesMediaItem(item) ? item.seasonNumber || 1 : undefined,
                          })
                        }
                        className="group text-left bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#FB923C]/50 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus-visible:outline-none cursor-pointer"
                      >
                        <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                          {item.backdropUrl || item.posterUrl ? (
                            <img
                              src={item.backdropUrl || item.posterUrl}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                              <Play className="w-10 h-10 text-[#FB923C]" />
                            </div>
                          )}
                        </div>
                        <div className="p-4 space-y-1">
                          <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                            {item.title}
                          </h3>
                          <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                            {[
                              genre || item.category,
                              item.year ? String(item.year) : '',
                              item.resolution,
                              formatDuration(item.durationSec),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl bg-[#11151E] border border-white/10 px-6 py-5 text-sm text-[#9AA3B2]">
                  Aucun film sorti en {new Date().getFullYear()} sur les 3 dernières semaines pour le moment.
                </div>
              )}
            </section>

            {tvGenreShelves.map((shelf) => (
              <section key={`tv-genre-${shelf.genre}`} className="space-y-4">
                <h2 className="text-xl font-semibold flex items-baseline gap-2.5">
                  <span>{shelf.genre}</span>
                  <span className="text-xs font-normal text-[#9AA3B2]">· {shelf.categorySummary}</span>
                  <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                    {shelf.items.length}
                  </span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {shelf.items.map((item) => (
                    <button
                      key={`tv-g-${shelf.genre}-${item.id}`}
                      type="button"
                      onClick={() =>
                        setTvDetail({
                          item,
                          seasonNumber: isSeriesMediaItem(item) ? item.seasonNumber || 1 : undefined,
                        })
                      }
                      className="group text-left bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-white/20 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus-visible:outline-none cursor-pointer"
                    >
                      <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                        {item.backdropUrl || item.posterUrl ? (
                          <img
                            src={item.backdropUrl || item.posterUrl}
                            alt={item.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                            <Play className="w-10 h-10 text-[#FB923C]" />
                          </div>
                        )}
                      </div>
                      <div className="p-4 space-y-1">
                        <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                          {item.title}
                        </h3>
                        <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                          {shelf.genre} · {item.year || ''} · {item.resolution} ·{' '}
                          {formatDuration(item.durationSec)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            ))}

            {tvOtherItems.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-xl font-semibold">
                  {tvGenreShelves.length > 0
                    ? 'Autres médias du répertoire'
                    : 'Sélectionner un média avec la télécommande'}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {tvOtherItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        setTvDetail({
                          item,
                          seasonNumber: isSeriesMediaItem(item) ? item.seasonNumber || 1 : undefined,
                        })
                      }
                      className="group text-left bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-white/20 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus-visible:outline-none cursor-pointer"
                    >
                      <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                        {item.backdropUrl || item.posterUrl ? (
                          <img
                            src={item.backdropUrl || item.posterUrl}
                            alt={item.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                            <Play className="w-10 h-10 text-[#FB923C]" />
                          </div>
                        )}
                      </div>
                      <div className="p-4 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                            {item.title}
                          </h3>
                          <Pause className="w-4 h-4 text-[#9AA3B2] hidden" />
                        </div>
                        <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                          {item.sourceLabel || 'Hôte Windows'} · {item.category} · {item.resolution} ·{' '}
                          {formatDuration(item.durationSec)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}
