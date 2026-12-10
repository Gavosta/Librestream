import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  Music,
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
  VolumeX,
} from 'lucide-react';
import { PlayOnWordmark } from './PlayOnBrand';
import { isSeriesMediaItem } from './MediaDetailView';
import type {
  CastSessionState,
  FamilyProfile,
  MediaCategory,
  MediaItem,
  TranscodeQuality,
  TranscodeSettings,
  UpdateStatus,
  UserPlayerPreferences,
  VideoTranscodeQuality,
  WatchProgressEntry,
} from '../types/media';
import {
  getAllowedVideoQualities,
  getVideoQualityPreset,
  isVideoTranscodeQuality,
  pickFallbackVideoQuality,
  resolveEffectiveVideoQuality,
  resolveInitialVideoQuality,
} from '../utils/transcodePresets';
import {
  formatDuration,
  formatPlayerTime,
  formatSeriesEpisodeLabel,
  getClientDeviceMeta,
  getFastCoverUrl,
  getSavedProgress,
  isPlaybackAtCredits,
  saveWatchProgress,
} from '../utils/format';
import {
  createRandomShuffleSeed,
  getCurrentYearFeaturedSeriesGroups,
  getMediaGenre,
  isCurrentYearFeaturedMovie,
  seededShuffleArray,
} from '../utils/mediaOrganization';
import { compareSemverStrings, getNativeClientInfo } from '../utils/clientVersion';

const TV_DIRECT_CONTAINER_EXTS = [
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
  '.mp3',
  '.m4a',
  '.m4b',
  '.aac',
  '.wav',
  '.ogg',
  '.flac',
  '.opus',
];

interface TvCodecCaps {
  supportsHevc8: boolean;
  supportsHevc10: boolean;
  supportsAc3: boolean;
  supportsEac3: boolean;
  supportsAv1: boolean;
}

function detectTvCodecCaps(): TvCodecCaps {
  if (typeof document === 'undefined') {
    return {
      supportsHevc8: false,
      supportsHevc10: false,
      supportsAc3: false,
      supportsEac3: false,
      supportsAv1: false,
    };
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isAppleWebKit =
    /PlayOnIOS|PlayOnMac|iPhone|iPad|iPod/i.test(ua) ||
    (/^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(ua) && !/android/i.test(ua));
  const v = document.createElement('video');
  const check = (mime: string) => {
    try {
      return v.canPlayType(mime) === 'probably';
    } catch {
      return false;
    }
  };
  const rawHevc8 =
    check('video/mp4; codecs="hvc1.1.6.L120.B0"') ||
    check('video/mp4; codecs="hev1.1.6.L120.B0"');
  const rawHevc10 =
    check('video/mp4; codecs="hvc1.2.4.L120.B0"') ||
    check('video/mp4; codecs="hev1.2.4.L120.B0"');
  const rawAc3 = check('audio/mp4; codecs="ac-3"') || check('video/mp4; codecs="ac-3"');
  const rawEac3 = check('audio/mp4; codecs="ec-3"') || check('video/mp4; codecs="ec-3"');

  return {
    supportsHevc8: rawHevc8,
    supportsHevc10: isAppleWebKit && rawHevc10,
    supportsAc3: isAppleWebKit && rawAc3,
    supportsEac3: isAppleWebKit && rawEac3,
    supportsAv1: check('video/mp4; codecs="av01.0.04M.08"'),
  };
}

function getDecodedTvVideoFrameCount(videoEl: HTMLVideoElement | null): number | undefined {
  if (!videoEl) return undefined;
  const legacyFrames = (videoEl as HTMLVideoElement & { webkitDecodedFrameCount?: number })
    .webkitDecodedFrameCount;
  if (typeof legacyFrames === 'number') return legacyFrames;
  const qualityStats = videoEl.getVideoPlaybackQuality?.();
  if (qualityStats && typeof qualityStats.totalVideoFrames === 'number') {
    return qualityStats.totalVideoFrames;
  }
  return undefined;
}

function getTvElementAudioTrackCount(el: HTMLMediaElement | null): number | undefined {
  if (!el) return undefined;
  const tracks = (el as HTMLMediaElement & { audioTracks?: { length: number } }).audioTracks;
  return tracks && typeof tracks.length === 'number' ? tracks.length : undefined;
}

function isLikelyAutoTranscodedTv(item: MediaItem, caps: TvCodecCaps): boolean {
  const fname = (item.filename || '').toLowerCase();
  if (fname && !TV_DIRECT_CONTAINER_EXTS.some((ext) => fname.endsWith(ext))) {
    return true;
  }
  const vc = (item.videoCodec || '').toLowerCase();
  const isTenBit =
    (item.bitDepth !== undefined && item.bitDepth >= 10) ||
    /10-bit|10bit|12-bit|12bit|high 10|main 10|yuv420p10|yuv422|yuv444/.test(vc);
  const isHevc = vc.includes('hevc') || vc.includes('h.265') || vc.includes('h265');
  if (isHevc) {
    if (isTenBit ? !caps.supportsHevc10 : !caps.supportsHevc8) return true;
  } else if (isTenBit) {
    return true;
  } else if (vc.includes('av1') && !caps.supportsAv1) {
    return true;
  } else if (
    vc.includes('theora') ||
    vc.includes('h263') ||
    vc.includes('mjpeg') ||
    vc.includes('mpeg4') ||
    vc.includes('mpeg2') ||
    vc.includes('wmv') ||
    vc.includes('vc1') ||
    vc.includes('xvid') ||
    vc.includes('divx')
  ) {
    return true;
  }
  const ac = (item.audioCodec || '').toLowerCase();
  if (ac.includes('e-ac3') || ac.includes('eac3')) {
    if (!caps.supportsEac3) return true;
  } else if (ac.includes('ac3')) {
    if (!caps.supportsAc3) return true;
  } else if (
    ac.includes('dts') ||
    ac.includes('truehd') ||
    ac.includes('mlp') ||
    ac.includes('wma') ||
    ac.includes('pcm') ||
    ac.includes('mp2') ||
    (item.mediaKind !== 'audio' && ac.includes('alac'))
  ) {
    return true;
  }
  return false;
}

interface TvReceiverScreenProps {
  catalog: MediaItem[];
  updateStatus?: UpdateStatus | null;
  activeProfileId?: string;
  activeProfile?: FamilyProfile | null;
  authToken?: string | null;
  disableHistory?: boolean;
  playerPreferences?: UserPlayerPreferences | null;
  onUpdatePlayerPreferences?: (
    patch: Partial<UserPlayerPreferences>,
    immediate?: boolean
  ) => void;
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
  playerPreferences = null,
  onUpdatePlayerPreferences,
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
  const [ticketLoading, setTicketLoading] = useState(false);
  const [ticketResolvedForId, setTicketResolvedForId] = useState<string | null>(null);
  const [quality, setQuality] = useState<TranscodeQuality>('original');
  const [transcodeSettings, setTranscodeSettings] = useState<TranscodeSettings | null>(null);
  const [safeMode, setSafeMode] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [transcodeStartSec, setTranscodeStartSec] = useState(0);
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let active = true;
    const loadSettings = () => {
      fetch('/api/transcode/capabilities')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { settings?: TranscodeSettings } | null) => {
          if (active && data?.settings) setTranscodeSettings(data.settings);
        })
        .catch(() => {});
    };
    loadSettings();
    const onUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<TranscodeSettings>;
      if (custom.detail) setTranscodeSettings(custom.detail);
      else loadSettings();
    };
    window.addEventListener('playon:transcode-settings-updated', onUpdated);
    return () => {
      active = false;
      window.removeEventListener('playon:transcode-settings-updated', onUpdated);
    };
  }, [localMedia?.id]);
  const [isBuffering, setIsBuffering] = useState(false);
  const [muted, setMuted] = useState(false);
  const [autoplayMutedNotice, setAutoplayMutedNotice] = useState(false);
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

  const isTicketPending =
    Boolean(localMedia && authToken && ticketResolvedForId !== localMedia.id) || ticketLoading;

  const tvCaps = useMemo(() => detectTvCodecCaps(), []);
  const videoRef = useRef<HTMLMediaElement | null>(null);
  const catalogRef = useRef<MediaItem[]>(catalog);
  catalogRef.current = catalog;
  const lastTvSyncRef = useRef<number>(0);
  const lastAppliedCastKeyRef = useRef<string>('');
  const isLiveTranscodeRef = useRef(false);
  const pointerScrubbingRef = useRef(false);
  const seekLockUntilRef = useRef(0);
  const targetSeekTimeRef = useRef<number | null>(null);
  const userChangedQualityRef = useRef(false);
  const playAttemptTokenRef = useRef(0);
  const hasMediaStartedRef = useRef(false);
  const userPausedRef = useRef(false);
  const isTvDisposingRef = useRef(false);
  const hasAppliedInitialResumeRef = useRef(false);
  const fallbackRef = useRef<{
    fallbackLevel: 0 | 1 | 2;
    mediaKind: MediaItem['mediaKind'];
    ticketLoading: boolean;
  }>({
    fallbackLevel: 0,
    mediaKind: 'video',
    ticketLoading: false,
  });
  fallbackRef.current = {
    fallbackLevel,
    mediaKind: localMedia?.mediaKind || 'video',
    ticketLoading: isTicketPending,
  };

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

  const teardownTvMediaElement = useCallback(() => {
    playAttemptTokenRef.current += 1;
    userPausedRef.current = true;
    const el = videoRef.current;
    if (!el) return;
    try {
      el.pause();
      el.muted = true;
      el.volume = 0;
    } catch {
      // Ignore
    }
    try {
      el.removeAttribute('src');
      el.srcObject = null;
      el.load();
    } catch {
      // Ignore
    }
  }, []);

  const attemptTvPlay = useCallback((el: HTMLMediaElement | null) => {
    if (!el || userPausedRef.current || isTvDisposingRef.current) return;
    if (!el.getAttribute('src')) return;
    const attemptToken = ++playAttemptTokenRef.current;
    if (el.networkState === HTMLMediaElement.NETWORK_EMPTY) {
      el.load();
    }
    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (
          attemptToken !== playAttemptTokenRef.current ||
          userPausedRef.current ||
          isTvDisposingRef.current
        ) {
          try {
            el.pause();
          } catch {
            // Ignore
          }
          setIsBuffering(false);
          setIsPlaying(false);
          return;
        }
        setIsBuffering(false);
        setIsPlaying(true);
      }).catch((err: unknown) => {
        const errName =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name?: string }).name || '')
            : '';
        if (
          errName === 'AbortError' ||
          attemptToken !== playAttemptTokenRef.current ||
          userPausedRef.current ||
          isTvDisposingRef.current
        ) {
          return;
        }
        if (!el.muted) {
          el.muted = true;
          setMuted(true);
          setAutoplayMutedNotice(true);
          const mutedP = el.play();
          if (mutedP && typeof mutedP.then === 'function') {
            mutedP
              .then(() => {
                if (
                  attemptToken !== playAttemptTokenRef.current ||
                  userPausedRef.current ||
                  isTvDisposingRef.current
                ) {
                  try {
                    el.pause();
                  } catch {
                    // Ignore
                  }
                  setIsBuffering(false);
                  setIsPlaying(false);
                  return;
                }
                setIsBuffering(false);
                setIsPlaying(true);
              })
              .catch(() => {
                setIsBuffering(false);
                setIsPlaying(false);
              });
          }
          return;
        }
        setIsBuffering(false);
        setIsPlaying(false);
      });
    }
  }, []);

  const triggerTvFallback = useCallback(() => {
    const snap = fallbackRef.current;
    if (snap.ticketLoading) return;
    userPausedRef.current = false;
    const pos = Math.floor(getActualCurrentTime());
    if (snap.fallbackLevel === 0) {
      setTranscodeStartSec(pos);
      setSafeMode(true);
      setFallbackLevel(1);
      setRetryNonce((n) => n + 1);
      setPlaybackError('');
    } else if (snap.fallbackLevel === 1) {
      setTranscodeStartSec(pos);
      setSafeMode(true);
      setFallbackLevel(2);
      setRetryNonce((n) => n + 1);
      setPlaybackError('');
    } else {
      setIsBuffering(false);
      setPlaybackError(
        snap.mediaKind === 'audio'
          ? 'Flux audio incompatible sur cet appareil TV.'
          : 'Flux vidéo incompatible sur cet appareil TV. Vérifiez FFmpeg sur le serveur Hôte ou passez en 720p compatible.'
      );
    }
  }, [getActualCurrentTime]);

  useEffect(() => {
    const initialTvQuality: TranscodeQuality =
      localMedia?.mediaKind === 'audio'
        ? playerPreferences?.audioQuality || 'original'
        : playerPreferences?.videoQuality
          ? resolveEffectiveVideoQuality(playerPreferences.videoQuality, transcodeSettings)
          : resolveInitialVideoQuality(transcodeSettings);
    userChangedQualityRef.current = false;
    setFallbackLevel(0);
    setPlaybackError('');
    setStreamTicket(null);
    setTicketResolvedForId(null);
    setQuality(initialTvQuality);
    setSafeMode(false);
    setQualityOpen(false);
    setRetryNonce(0);
    setIsBuffering(Boolean(localMedia));
    setIsPlaying(false);
    setMuted(Boolean(playerPreferences?.muted));
    setAutoplayMutedNotice(false);
    setProbedDurationSec(0);
    setScrubTime(null);
    lastAppliedCastKeyRef.current = '';
    hasMediaStartedRef.current = false;
    playAttemptTokenRef.current += 1;
    userPausedRef.current = false;
    isTvDisposingRef.current = false;
    seekLockUntilRef.current = 0;
    targetSeekTimeRef.current = null;

    if (!localMedia) {
      teardownTvMediaElement();
      setTicketLoading(false);
      setTranscodeStartSec(0);
      setCurrentTime(0);
      setDuration(0);
      hasAppliedInitialResumeRef.current = false;
      isLiveTranscodeRef.current = false;
      return;
    }

    const initialDur = localMedia.durationSec > 0 ? localMedia.durationSec : 0;
    setDuration(initialDur);

    const saved =
      !disableHistory ? getSavedProgress(localMedia.id, activeProfileId) : 0;
    const validResume = saved > 4 && (initialDur <= 0 || saved < initialDur - 2);
    if (validResume && isLikelyAutoTranscodedTv(localMedia, tvCaps)) {
      isLiveTranscodeRef.current = true;
      hasAppliedInitialResumeRef.current = true;
      setTranscodeStartSec(Math.floor(saved));
      setCurrentTime(saved);
    } else {
      isLiveTranscodeRef.current = false;
      hasAppliedInitialResumeRef.current = false;
      setTranscodeStartSec(0);
      setCurrentTime(0);
    }

    let active = true;
    const needsTicket = Boolean(authToken);
    setTicketLoading(needsTicket);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 4000);
    const device = getClientDeviceMeta();
    const authHeaders: Record<string, string> = {};
    if (authToken) authHeaders.Authorization = `Bearer ${authToken}`;

    const run = async () => {
      let ticket: string | null = null;
      try {
        if (authToken) {
          const ticketRes = await fetch(
            `/api/media/${encodeURIComponent(localMedia.id)}/stream-ticket`,
            {
              method: 'POST',
              headers: {
                ...authHeaders,
                'x-device-id': device.deviceId,
                'x-device-name': device.deviceName,
              },
              signal: controller.signal,
            }
          ).catch(() => null);
          if (ticketRes && ticketRes.ok) {
            const data = (await ticketRes.json()) as { ticket?: string };
            if (active && data.ticket) {
              ticket = data.ticket;
              setStreamTicket(data.ticket);
            }
          }
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (active) {
          setTicketResolvedForId(localMedia.id);
          setTicketLoading(false);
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

    run().catch(() => {
      window.clearTimeout(timeoutId);
      if (active) {
        setTicketResolvedForId(localMedia.id);
        setTicketLoading(false);
      }
    });

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [localMedia?.id, localMedia?.durationSec, authToken, disableHistory, activeProfileId, tvCaps]);

  const tvCreditsMarkedRef = useRef<string>('');

  const syncTvProgress = useCallback(
    (mediaItem: MediaItem, posSec: number, durSec: number, force = false) => {
      if (disableHistory || !Number.isFinite(posSec) || posSec < 1) return;
      const safeDur = Number.isFinite(durSec) && durSec > 0 ? durSec : mediaItem.durationSec || 0;
      const reachedCredits = isPlaybackAtCredits(posSec, safeDur);
      const justReachedCredits = reachedCredits && tvCreditsMarkedRef.current !== mediaItem.id;
      if (justReachedCredits) {
        tvCreditsMarkedRef.current = mediaItem.id;
      }
      const entry = saveWatchProgress(
        mediaItem.id,
        posSec,
        false,
        safeDur,
        activeProfileId,
        mediaItem,
        undefined,
        reachedCredits ? true : undefined
      );
      if (entry) onProgressUpdated?.(entry);
      const now = Date.now();
      const shouldForce = force || justReachedCredits;
      if (shouldForce || now - lastTvSyncRef.current >= 4000) {
        lastTvSyncRef.current = now;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        fetch('/api/progress', {
          method: 'POST',
          headers,
          keepalive: shouldForce,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: mediaItem.id,
            positionSec: Math.floor(posSec),
            durationSec: Math.floor(safeDur),
            ...(reachedCredits ? { watched: true } : {}),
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

  useEffect(() => {
    if (!localMedia || userChangedQualityRef.current) return;
    const targetQuality: TranscodeQuality =
      localMedia.mediaKind === 'audio'
        ? playerPreferences?.audioQuality || 'original'
        : playerPreferences?.videoQuality
          ? resolveEffectiveVideoQuality(playerPreferences.videoQuality, transcodeSettings)
          : resolveInitialVideoQuality(transcodeSettings);
    setQuality((prev) => (prev === targetQuality ? prev : targetQuality));
  }, [localMedia?.id, localMedia?.mediaKind, playerPreferences, transcodeSettings]);

  const handleSeekTv = useCallback(
    (targetSec: number) => {
      const el = videoRef.current;
      if (!el || !localMedia) return;
      const maxDur = getEffectiveDuration();
      const clamped = Math.max(0, maxDur > 0 ? Math.min(targetSec, maxDur) : targetSec);
      targetSeekTimeRef.current = clamped;
      setCurrentTime(clamped);
      syncTvProgress(localMedia, clamped, maxDur, true);

      if (!isLiveTranscodeRef.current) {
        seekLockUntilRef.current = Date.now() + 850;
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
        seekLockUntilRef.current = Date.now() + 850;
        el.currentTime = localTarget;
      } else {
        seekLockUntilRef.current = Date.now() + 1500;
        setTranscodeStartSec(Math.floor(clamped));
      }
    },
    [getEffectiveDuration, localMedia, syncTvProgress, transcodeStartSec]
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !session || !localMedia) return;
    if (!session.mediaId || session.mediaId !== localMedia.id) return;
    const castKey = `${session.mediaId}|${session.status}|${Math.round(session.positionSec)}|${session.volume}|${session.muted ? 1 : 0}|${session.updatedAt || ''}`;
    if (lastAppliedCastKeyRef.current === castKey) return;
    lastAppliedCastKeyRef.current = castKey;

    el.volume = session.volume;
    el.muted = session.muted;

    if (Math.abs(getActualCurrentTime() - session.positionSec) > 2.5) {
      handleSeekTv(session.positionSec);
    }

    if (session.status === 'playing' && el.paused) {
      userPausedRef.current = false;
      attemptTvPlay(el);
    } else if (session.status === 'paused' && !el.paused) {
      userPausedRef.current = true;
      el.pause();
    }
  }, [session, localMedia, attemptTvPlay, getActualCurrentTime, handleSeekTv]);

  const handleStopTvPlayback = useCallback(() => {
    if (!localMedia) return;
    userPausedRef.current = true;
    isTvDisposingRef.current = true;
    const pos = getActualCurrentTime();
    const dur = getEffectiveDuration();
    if (pos >= 1) {
      syncTvProgress(localMedia, pos, dur, true);
    }
    teardownTvMediaElement();
    setIsPlaying(false);
    setIsBuffering(false);
    const stopped = localMedia;
    setLocalMedia(null);
    setTvDetail({
      item: stopped,
      seasonNumber: isSeriesMediaItem(stopped) ? stopped.seasonNumber || 1 : undefined,
    });
  }, [getActualCurrentTime, getEffectiveDuration, localMedia, syncTvProgress, teardownTvMediaElement]);

  useEffect(() => {
    return () => {
      userPausedRef.current = true;
      isTvDisposingRef.current = true;
      teardownTvMediaElement();
    };
  }, [teardownTvMediaElement]);

  useEffect(() => {
    const onTvToggle = () => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) {
        userPausedRef.current = false;
        if (autoplayMutedNotice) {
          el.muted = false;
          el.volume = 1;
          setMuted(false);
          setAutoplayMutedNotice(false);
        }
        attemptTvPlay(el);
      } else {
        playAttemptTokenRef.current += 1;
        userPausedRef.current = true;
        el.pause();
        setIsPlaying(false);
        setIsBuffering(false);
      }
    };
    const onTvSeek = (ev: Event) => {
      const delta = Number((ev as CustomEvent<number>).detail || 0);
      if (Number.isFinite(delta) && delta !== 0) {
        const base =
          targetSeekTimeRef.current !== null && Date.now() < seekLockUntilRef.current
            ? targetSeekTimeRef.current
            : getActualCurrentTime();
        handleSeekTv(base + delta);
      }
    };
    const onTvStop = () => {
      handleStopTvPlayback();
    };
    window.addEventListener('playon-tv-toggle', onTvToggle);
    window.addEventListener('librestream-tv-toggle', onTvToggle);
    window.addEventListener('playon-tv-seek', onTvSeek);
    window.addEventListener('playon-tv-stop', onTvStop);
    return () => {
      window.removeEventListener('playon-tv-toggle', onTvToggle);
      window.removeEventListener('librestream-tv-toggle', onTvToggle);
      window.removeEventListener('playon-tv-seek', onTvSeek);
      window.removeEventListener('playon-tv-stop', onTvStop);
    };
  }, [attemptTvPlay, autoplayMutedNotice, getActualCurrentTime, handleSeekTv, handleStopTvPlayback]);

  useEffect(() => {
    const win = window as Window & { __playonHandleTvBack?: () => boolean };
    win.__playonHandleTvBack = () => {
      if (qualityOpen) {
        setQualityOpen(false);
        return true;
      }
      if (localMedia) {
        handleStopTvPlayback();
        return true;
      }
      if (tvDetail) {
        setTvDetail(null);
        return true;
      }
      if (tvAdminOpen) {
        setTvAdminOpen(false);
        return true;
      }
      return false;
    };
    return () => {
      if (win.__playonHandleTvBack) delete win.__playonHandleTvBack;
    };
  }, [qualityOpen, localMedia, tvDetail, tvAdminOpen, handleStopTvPlayback]);

  // TV Playback health watchdog: catch black picture (videoWidth===0), zero decoded frames, or silent audio
  useEffect(() => {
    if (!localMedia || isTicketPending || playbackError) return;
    const isVideo = localMedia.mediaKind !== 'audio';
    const healthTimer = window.setTimeout(() => {
      const el = videoRef.current;
      if (!el) return;
      if ((el.error || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) && fallbackLevel < 2) {
        triggerTvFallback();
        return;
      }
      if (isVideo && (el.readyState >= 2 || el.currentTime >= 2.0)) {
        const videoEl = el instanceof HTMLVideoElement ? el : null;
        const missingPicture = videoEl ? videoEl.videoWidth === 0 : false;
        const vFrames = getDecodedTvVideoFrameCount(videoEl);
        const aBytes = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
        const audioTrackCount = getTvElementAudioTrackCount(el);
        const blackFrames = !el.paused && el.currentTime >= 2.5 && typeof vFrames === 'number' && vFrames === 0;
        const noAudio =
          !el.paused &&
          el.currentTime >= 2.5 &&
          Boolean(localMedia.audioCodec) &&
          !el.muted &&
          el.volume > 0 &&
          ((typeof aBytes === 'number' && aBytes === 0) || audioTrackCount === 0);
        if ((missingPicture || blackFrames || noAudio) && fallbackLevel < 2) {
          triggerTvFallback();
        }
      }
    }, 6500);
    return () => window.clearTimeout(healthTimer);
  }, [localMedia?.id, localMedia?.mediaKind, localMedia?.audioCodec, isTicketPending, playbackError, fallbackLevel, quality, safeMode, transcodeStartSec, retryNonce, triggerTvFallback]);

  // Startup stall watchdog on TV: auto-fallback cleanly if stream never starts within 10s
  useEffect(() => {
    if (!localMedia || isTicketPending || playbackError) return;
    const isVideo = localMedia.mediaKind !== 'audio';
    const stallTimer = window.setTimeout(() => {
      const el = videoRef.current;
      if (!el || userPausedRef.current) return;
      const videoEl = el instanceof HTMLVideoElement ? el : null;
      const hasPicture = !isVideo || (videoEl ? videoEl.videoWidth > 0 : false);
      if (hasMediaStartedRef.current && hasPicture && (el.currentTime > 0.25 || el.readyState >= 3)) {
        return;
      }
      if (el.readyState >= 2 && el.currentTime > 0.5 && hasPicture) {
        hasMediaStartedRef.current = true;
        return;
      }
      triggerTvFallback();
    }, 10_000);
    return () => window.clearTimeout(stallTimer);
  }, [localMedia?.id, localMedia?.mediaKind, isTicketPending, playbackError, fallbackLevel, quality, safeMode, transcodeStartSec, retryNonce, triggerTvFallback]);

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
    const eligible = catalog.filter((item) => isCurrentYearFeaturedMovie(item));
    return {
      totalEligible: eligible.length,
      items: seededShuffleArray(eligible, activeTvShuffleSeed).slice(0, 30),
    };
  }, [catalog, activeTvShuffleSeed]);

  const tvFeaturedSeries = useMemo(() => {
    const eligible = getCurrentYearFeaturedSeriesGroups(catalog);
    return {
      totalEligible: eligible.length,
      groups: seededShuffleArray(eligible, (activeTvShuffleSeed ^ 0x9e3779b9) >>> 0).slice(0, 30),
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
    const allowedVideoQualities = getAllowedVideoQualities(transcodeSettings);
    const activeQuality: TranscodeQuality =
      localMedia.mediaKind === 'audio'
        ? quality !== 'original'
          ? quality
          : fallbackLevel >= 1
            ? 'audio-aac'
            : 'original'
        : quality !== 'original'
          ? resolveEffectiveVideoQuality(quality, transcodeSettings)
          : fallbackLevel >= 2
            ? pickFallbackVideoQuality(2, transcodeSettings)
            : fallbackLevel === 1
              ? pickFallbackVideoQuality(1, transcodeSettings)
              : resolveInitialVideoQuality(transcodeSettings);

    const useSafeMode = safeMode || fallbackLevel > 0;
    const params = new URLSearchParams();
    if (streamTicket) params.set('ticket', streamTicket);
    if (activeQuality !== 'original') params.set('quality', activeQuality);
    if (useSafeMode) {
      params.set('safe', '1');
      params.set('alayout', 'stereo');
      params.set('bdepth', '8bit');
    }
    if (transcodeStartSec > 0) params.set('t', String(Math.floor(transcodeStartSec)));
    if (tvCaps.supportsHevc8) params.set('hevc', '1');
    if (tvCaps.supportsHevc10) params.set('hevc10', '1');
    if (tvCaps.supportsAc3) params.set('ac3', '1');
    if (tvCaps.supportsEac3) params.set('eac3', '1');
    if (tvCaps.supportsAv1) params.set('av1', '1');

    const qs = params.toString();
    const streamSrc = isTicketPending
      ? ''
      : qs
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
        : allowedVideoQualities.map((id) => {
            const preset = getVideoQualityPreset(id);
            return {
              id,
              label:
                id === 'original'
                  ? 'Lire en Qualité Originale'
                  : `${preset.title} · ${preset.bitrateLabel}`,
            };
          });

    const displayedTime = scrubTime !== null ? scrubTime : currentTime;
    const sliderMax = Number.isFinite(duration) && duration > 0 ? duration : 0;

    const streamElementKey = `${localMedia.id}-${activeQuality}-${useSafeMode ? 'safe' : 'auto'}-${transcodeStartSec}-${retryNonce}`;
    const isAudioOnly = localMedia.mediaKind === 'audio';

    const syncTvDurationFromElement = (el: HTMLMediaElement) => {
      const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      const isLive =
        activeQuality !== 'original' ||
        useSafeMode ||
        isLikelyAutoTranscodedTv(localMedia, tvCaps) ||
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
      return { isLive, resolvedDur };
    };

    const handleTvLoadedMetadata = () => {
      const el = videoRef.current;
      if (!el) return;
      el.muted = muted;
      el.volume = 1;
      setPlaybackError('');
      const { isLive, resolvedDur } = syncTvDurationFromElement(el);

      if (!hasAppliedInitialResumeRef.current) {
        hasAppliedInitialResumeRef.current = true;
        if (!disableHistory) {
          const saved = getSavedProgress(localMedia.id, activeProfileId);
          if (saved > 4 && (resolvedDur <= 0 || saved < resolvedDur - 2)) {
            if (!isLive) {
              el.currentTime = saved;
              setCurrentTime(saved);
            } else if (transcodeStartSec === 0) {
              setIsBuffering(true);
              setTranscodeStartSec(Math.floor(saved));
              setCurrentTime(saved);
              return;
            }
          }
        }
      }
      attemptTvPlay(el);
    };

    const handleTvTimeUpdate = () => {
      const el = videoRef.current;
      const pos = getActualCurrentTime();
      const dur = getEffectiveDuration();
      if (!pointerScrubbingRef.current && Date.now() >= seekLockUntilRef.current) {
        setCurrentTime(pos);
      }
      if (dur > 0 && dur !== duration) setDuration(dur);
      syncTvProgress(localMedia, pos, dur, false);
      if (
        el &&
        !isAudioOnly &&
        fallbackLevel === 0 &&
        !safeMode &&
        quality === 'original' &&
        !el.paused &&
        el.readyState >= 2 &&
        el.currentTime >= 4.0 &&
        el.currentTime <= 10
      ) {
        const videoEl = el instanceof HTMLVideoElement ? el : null;
        const vFrames = getDecodedTvVideoFrameCount(videoEl);
        const aBytes = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
        const audioTrackCount = getTvElementAudioTrackCount(el);
        if (
          (typeof vFrames === 'number' && vFrames === 0) ||
          (Boolean(localMedia.audioCodec) &&
            !el.muted &&
            el.volume > 0 &&
            ((typeof aBytes === 'number' && aBytes === 0) || audioTrackCount === 0))
        ) {
          triggerTvFallback();
        }
      }
    };

    const handleTvToggleClick = () => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) {
        userPausedRef.current = false;
        if (autoplayMutedNotice) {
          el.muted = false;
          el.volume = 1;
          setMuted(false);
          setAutoplayMutedNotice(false);
        }
        attemptTvPlay(el);
      } else {
        playAttemptTokenRef.current += 1;
        userPausedRef.current = true;
        el.pause();
        setIsPlaying(false);
        setIsBuffering(false);
      }
    };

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
              <span>
                {activeQuality === 'original'
                  ? 'Qualité'
                  : isVideoTranscodeQuality(activeQuality)
                    ? getVideoQualityPreset(activeQuality).shortLabel
                    : activeQuality.replace('audio-', '').toUpperCase()}
              </span>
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
          {isAudioOnly ? (
            <div
              onClick={handleTvToggleClick}
              className="w-full flex-1 min-h-0 flex flex-col items-center justify-center gap-4 rounded-xl bg-gradient-to-br from-[#171C28] via-[#090B10] to-black p-6"
            >
              {localMedia.posterUrl ? (
                <img
                  src={getFastCoverUrl(localMedia.posterUrl, 'hero')}
                  alt={localMedia.title}
                  referrerPolicy="no-referrer"
                  className="w-40 h-40 sm:w-48 sm:h-48 rounded-2xl object-cover border border-white/10 shadow-2xl"
                />
              ) : (
                <div className="w-36 h-36 rounded-2xl bg-[#11151E] border border-white/10 flex items-center justify-center shadow-2xl">
                  <Music className="w-12 h-12 text-[#FB923C]" />
                </div>
              )}
              <audio
                key={streamElementKey}
                ref={(node) => {
                  videoRef.current = node;
                }}
                src={streamSrc || undefined}
                preload="auto"
                controlsList="nodownload noplaybackrate"
                onContextMenu={(e) => e.preventDefault()}
                className="sr-only"
                onLoadStart={() => setIsBuffering(true)}
                onLoadedData={() => {
                  hasMediaStartedRef.current = true;
                  setIsBuffering(false);
                }}
                onCanPlay={() => {
                  hasMediaStartedRef.current = true;
                  setIsBuffering(false);
                  if (videoRef.current?.paused && !userPausedRef.current && !isTvDisposingRef.current) {
                    attemptTvPlay(videoRef.current);
                  }
                }}
                onSeeking={() => setIsBuffering(true)}
                onSeeked={() => {
                  seekLockUntilRef.current = 0;
                  targetSeekTimeRef.current = null;
                  setIsBuffering(false);
                  setCurrentTime(getActualCurrentTime());
                }}
                onWaiting={() => setIsBuffering(true)}
                onStalled={() => {
                  if (!hasMediaStartedRef.current) setIsBuffering(true);
                }}
                onLoadedMetadata={handleTvLoadedMetadata}
                onDurationChange={() => {
                  if (videoRef.current) syncTvDurationFromElement(videoRef.current);
                }}
                onPlay={(e) => {
                  if (userPausedRef.current || isTvDisposingRef.current) {
                    try {
                      e.currentTarget.pause();
                    } catch {
                      // Ignore
                    }
                    setIsPlaying(false);
                    return;
                  }
                  setIsPlaying(true);
                }}
                onPlaying={(e) => {
                  if (userPausedRef.current || isTvDisposingRef.current) {
                    try {
                      e.currentTarget.pause();
                    } catch {
                      // Ignore
                    }
                    setIsPlaying(false);
                    return;
                  }
                  hasMediaStartedRef.current = true;
                  setPlaybackError('');
                  setIsBuffering(false);
                  setIsPlaying(true);
                }}
                onError={() => {
                  if (streamSrc && !isTicketPending && !isTvDisposingRef.current) triggerTvFallback();
                }}
                onTimeUpdate={handleTvTimeUpdate}
                onPause={(e) => {
                  if (!e.currentTarget.ended && !isTvDisposingRef.current) {
                    userPausedRef.current = true;
                  }
                  setIsPlaying(false);
                  setIsBuffering(false);
                  syncTvProgress(localMedia, getActualCurrentTime(), getEffectiveDuration(), true);
                }}
              />
            </div>
          ) : (
            <video
              key={streamElementKey}
              ref={(node) => {
                videoRef.current = node;
              }}
              src={streamSrc || undefined}
              poster={getFastCoverUrl(localMedia.backdropUrl || localMedia.posterUrl, 'hero') || undefined}
              playsInline
              preload="auto"
              disablePictureInPicture
              controlsList="nodownload noplaybackrate"
              onContextMenu={(e) => e.preventDefault()}
              onClick={handleTvToggleClick}
              onLoadStart={() => setIsBuffering(true)}
              onLoadedData={() => {
                hasMediaStartedRef.current = true;
                setIsBuffering(false);
              }}
              onCanPlay={() => {
                hasMediaStartedRef.current = true;
                setIsBuffering(false);
                if (videoRef.current?.paused && !userPausedRef.current && !isTvDisposingRef.current) {
                  attemptTvPlay(videoRef.current);
                }
              }}
              onSeeking={() => setIsBuffering(true)}
              onSeeked={() => {
                seekLockUntilRef.current = 0;
                targetSeekTimeRef.current = null;
                setIsBuffering(false);
                setCurrentTime(getActualCurrentTime());
              }}
              onWaiting={() => setIsBuffering(true)}
              onStalled={() => {
                if (!hasMediaStartedRef.current) setIsBuffering(true);
              }}
              onLoadedMetadata={handleTvLoadedMetadata}
              onDurationChange={() => {
                if (videoRef.current) syncTvDurationFromElement(videoRef.current);
              }}
              onPlay={(e) => {
                if (userPausedRef.current || isTvDisposingRef.current) {
                  try {
                    e.currentTarget.pause();
                  } catch {
                    // Ignore
                  }
                  setIsPlaying(false);
                  return;
                }
                setIsPlaying(true);
              }}
              onPlaying={(e) => {
                if (userPausedRef.current || isTvDisposingRef.current) {
                  try {
                    e.currentTarget.pause();
                  } catch {
                    // Ignore
                  }
                  setIsPlaying(false);
                  return;
                }
                hasMediaStartedRef.current = true;
                setPlaybackError('');
                setIsBuffering(false);
                setIsPlaying(true);
              }}
              onError={() => {
                if (streamSrc && !isTicketPending && !isTvDisposingRef.current) triggerTvFallback();
              }}
              onTimeUpdate={handleTvTimeUpdate}
              onPause={(e) => {
                if (!e.currentTarget.ended && !isTvDisposingRef.current) {
                  userPausedRef.current = true;
                }
                setIsPlaying(false);
                setIsBuffering(false);
                syncTvProgress(localMedia, getActualCurrentTime(), getEffectiveDuration(), true);
              }}
              className="w-full flex-1 min-h-0 max-h-[calc(100dvh-14.5rem)] object-contain rounded-xl bg-black"
            />
          )}

          {(isTicketPending || isBuffering) && !playbackError && (
            <div className="pointer-events-none absolute top-6 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-lg bg-black/80 border border-white/15 text-xs text-[#F4F5F7] whitespace-nowrap shadow-lg">
              {isTicketPending ? 'Ouverture du flux...' : 'Chargement du flux TV...'}
            </div>
          )}

          {autoplayMutedNotice && !playbackError && (
            <button
              type="button"
              onClick={() => {
                const el = videoRef.current;
                if (el) {
                  el.muted = false;
                  el.volume = 1;
                }
                setMuted(false);
                setAutoplayMutedNotice(false);
              }}
              className="absolute top-16 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold shadow-2xl focus-visible:ring-2 focus-visible:ring-white focus:outline-none cursor-pointer"
            >
              <VolumeX className="w-4 h-4" />
              <span>Son coupé par la TV — Appuyez sur OK pour activer l’audio</span>
            </button>
          )}

          {qualityOpen && (
            <div className="w-full max-w-4xl p-3 rounded-2xl bg-[#11151E] border border-white/10 flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#9AA3B2] mr-2">Qualité :</span>
              {qualityOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const pos = getActualCurrentTime();
                    userChangedQualityRef.current = true;
                    userPausedRef.current = false;
                    setFallbackLevel(0);
                    setSafeMode(false);
                    setPlaybackError('');
                    setTranscodeStartSec(opt.id === 'original' ? 0 : Math.floor(pos));
                    setQuality(opt.id);
                    setRetryNonce((n) => n + 1);
                    setQualityOpen(false);
                    if (localMedia.mediaKind === 'audio') {
                      if (
                        opt.id === 'original' ||
                        opt.id === 'audio-lossless' ||
                        opt.id === 'audio-aac' ||
                        opt.id === 'audio-ac3'
                      ) {
                        onUpdatePlayerPreferences?.({ audioQuality: opt.id }, true);
                      }
                    } else if (isVideoTranscodeQuality(opt.id)) {
                      onUpdatePlayerPreferences?.({ videoQuality: opt.id as VideoTranscodeQuality }, true);
                    }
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
                max={sliderMax > 0 ? sliderMax : 1}
                step={0.5}
                value={sliderMax > 0 ? Math.min(displayedTime, sliderMax) : 0}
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
                onClick={() => {
                  const base =
                    targetSeekTimeRef.current !== null && Date.now() < seekLockUntilRef.current
                      ? targetSeekTimeRef.current
                      : getActualCurrentTime();
                  handleSeekTv(base - 10);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>-10s</span>
              </button>

              <button
                type="button"
                onClick={handleTvToggleClick}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl playon-btn-primary text-xs font-semibold focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{isPlaying ? 'Pause' : 'Lecture'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const base =
                    targetSeekTimeRef.current !== null && Date.now() < seekLockUntilRef.current
                      ? targetSeekTimeRef.current
                      : getActualCurrentTime();
                  handleSeekTv(base + 10);
                }}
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
            <div className="absolute inset-0 m-auto max-w-md h-fit p-5 mx-4 rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-3 z-50 shadow-2xl">
              <AlertTriangle className="w-7 h-7 text-[#EF4444] mx-auto" />
              <p className="text-sm font-semibold text-[#F4F5F7]">Lecture TV impossible</p>
              <p className="text-xs text-[#9AA3B2] leading-relaxed">{playbackError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    userPausedRef.current = false;
                    setFallbackLevel(2);
                    setSafeMode(true);
                    setQuality(
                      isAudioOnly ? 'audio-aac' : pickFallbackVideoQuality(2, transcodeSettings)
                    );
                    setTranscodeStartSec(Math.floor(getActualCurrentTime()));
                    setRetryNonce((n) => n + 1);
                    setPlaybackError('');
                  }}
                  className="px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold focus-visible:ring-2 focus-visible:ring-white focus:outline-none cursor-pointer"
                >
                  {isAudioOnly
                    ? 'Passer en AAC compatible'
                    : `Passer en ${getVideoQualityPreset(pickFallbackVideoQuality(2, transcodeSettings)).shortLabel}`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    userPausedRef.current = false;
                    setRetryNonce((n) => n + 1);
                    setPlaybackError('');
                  }}
                  className="px-4 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                >
                  Réessayer
                </button>
                <button
                  type="button"
                  onClick={handleStopTvPlayback}
                  className="px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                >
                  Retour fiche
                </button>
              </div>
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
                src={getFastCoverUrl(tvDetail.item.posterUrl || tvDetail.item.backdropUrl, 'hero')}
                alt={title}
                decoding="async"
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

            {onOpenUpdates && (() => {
              const tvNativeVer = getNativeClientInfo().appVersion;
              const tvHasUpdate = tvNativeVer
                ? Boolean(updateStatus && compareSemverStrings(updateStatus.latestVersion || '', tvNativeVer) > 0)
                : Boolean(updateStatus?.hasUpdate);
              const tvDisplayVer = tvNativeVer || updateStatus?.currentVersion || '1.1.39';
              return (
              <button
                type="button"
                onClick={onOpenUpdates}
                className={`inline-flex items-center gap-2 px-4 py-3 rounded-xl border text-sm font-medium focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer ${
                  tvHasUpdate
                    ? 'bg-[#FB923C]/20 border-[#FB923C] text-[#FDBA74]'
                    : 'bg-[#171C28] border-white/10 text-[#F4F5F7]'
                }`}
              >
                {tvHasUpdate ? (
                  <Sparkles className="w-4 h-4" />
                ) : (
                  <ArrowDownToLine className="w-4 h-4" />
                )}
                <span>
                  {tvHasUpdate
                    ? `MÀJ v${updateStatus?.latestVersion || ''}`
                    : `v${tvDisplayVer}`}
                </span>
              </button>
              );
            })()}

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
                      {tvFeatured.totalEligible > 30 ? ` / ${tvFeatured.totalEligible}` : ''}
                    </span>
                  </h2>
                  <p className="text-xs text-[#9AA3B2]">
                    Sélection aléatoire des sorties {new Date().getFullYear()} · max 30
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
                              src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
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
                  Aucun film sorti en {new Date().getFullYear()} détecté pour le moment.
                </div>
              )}
            </section>

            {/* Séries à l'affiche — Max 30 aléatoires de l'année en cours */}
            {tvFeaturedSeries.groups.length > 0 && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold flex items-center gap-2">
                      <Tv className="w-5 h-5 text-[#FB923C]" />
                      <span>Séries à l’affiche</span>
                      <span className="text-sm font-mono text-[#FDBA74] tabular-nums">
                        {tvFeaturedSeries.groups.length}
                        {tvFeaturedSeries.totalEligible > 30
                          ? ` / ${tvFeaturedSeries.totalEligible}`
                          : ''}
                      </span>
                    </h2>
                    <p className="text-xs text-[#9AA3B2]">
                      Sélection aléatoire des séries {new Date().getFullYear()} · max 30
                    </p>
                  </div>
                  {tvFeaturedSeries.totalEligible > 1 && (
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

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {tvFeaturedSeries.groups.map((group) => {
                    const item = group.item;
                    const genre = getMediaGenre(item);
                    const seriesTitle = item.seriesName || item.title;
                    return (
                      <button
                        key={`tv-feat-series-${item.id}`}
                        type="button"
                        onClick={() =>
                          setTvDetail({
                            item,
                            seasonNumber: item.seasonNumber || 1,
                          })
                        }
                        className="group text-left bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden transition-transform duration-150 hover:-translate-y-0.5 hover:border-[#FB923C]/50 focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
                      >
                        <div className="aspect-video bg-[#171C28] relative overflow-hidden">
                          {item.backdropUrl || item.posterUrl ? (
                            <img
                              src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
                              alt={seriesTitle}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                              <Tv className="w-10 h-10 text-[#FB923C]" />
                            </div>
                          )}
                        </div>
                        <div className="p-4 space-y-1">
                          <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                            {seriesTitle}
                          </h3>
                          <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                            {[
                              genre || 'Série',
                              item.year ? String(item.year) : '',
                              group.seasonCount > 0 ? `${group.seasonCount} saison${group.seasonCount > 1 ? 's' : ''}` : '',
                              group.episodeCount > 1 ? `${group.episodeCount} ép.` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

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
                            src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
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
                            src={getFastCoverUrl(item.backdropUrl || item.posterUrl, 'thumb')}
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
                          {item.category} · {item.resolution} ·{' '}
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
