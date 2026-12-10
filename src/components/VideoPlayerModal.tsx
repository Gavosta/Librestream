import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Cast,
  Check,
  Copy,
  Download,
  Film,
  Lock,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  SlidersHorizontal,
  Square,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AudioTrackInfo,
  MediaItem,
  TranscodeAudioLayout,
  TranscodeBitDepth,
  TranscodeQuality,
  TranscodeSettings,
  WatchPartyState,
  WatchProgressEntry,
} from '../types/media';
import {
  getAllowedVideoQualities,
  getVideoQualityPreset,
  isVideoTranscodeQuality,
  pickFallbackVideoQuality,
  resolveInitialVideoQuality,
} from '../utils/transcodePresets';
import {
  formatPlayerTime,
  getClientDeviceMeta,
  getSavedProgress,
  isPlaybackAtCredits,
  saveWatchProgress,
} from '../utils/format';
import { createVaultPlaybackUrl, downloadMediaToVault } from '../utils/offlineVault';
import type { CreateWatchPartyOptions } from './CastView';
import { isSeriesMediaItem } from './MediaDetailView';

const HIDE_CONTROLS_DELAY_MS = 10_000;
const SKIP_SECONDS = 10;

const DIRECT_CONTAINER_EXTS = [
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

interface ClientCodecCaps {
  supportsHevc8: boolean;
  supportsHevc10: boolean;
  supportsAc3: boolean;
  supportsEac3: boolean;
  supportsAv1: boolean;
  isAppleWebKit: boolean;
}

function detectClientCodecCaps(): ClientCodecCaps {
  if (typeof document === 'undefined') {
    return {
      supportsHevc8: false,
      supportsHevc10: false,
      supportsAc3: false,
      supportsEac3: false,
      supportsAv1: false,
      isAppleWebKit: false,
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
  return {
    supportsHevc8:
      check('video/mp4; codecs="hvc1.1.6.L120.B0"') ||
      check('video/mp4; codecs="hev1.1.6.L120.B0"'),
    supportsHevc10:
      check('video/mp4; codecs="hvc1.2.4.L120.B0"') ||
      check('video/mp4; codecs="hev1.2.4.L120.B0"'),
    supportsAc3: check('audio/mp4; codecs="ac-3"') || check('video/mp4; codecs="ac-3"'),
    supportsEac3: check('audio/mp4; codecs="ec-3"') || check('video/mp4; codecs="ec-3"'),
    supportsAv1: check('video/mp4; codecs="av01.0.04M.08"'),
    isAppleWebKit,
  };
}

function isLikelyAutoTranscoded(item: MediaItem, caps?: ClientCodecCaps): boolean {
  const fname = (item.filename || '').toLowerCase();
  const hasKnownDirectExt = DIRECT_CONTAINER_EXTS.some((ext) => fname.endsWith(ext));
  if (fname && !hasKnownDirectExt) {
    return true;
  }
  const vc = (item.videoCodec || '').toLowerCase();
  const isTenBit =
    (item.bitDepth !== undefined && item.bitDepth >= 10) ||
    /10-bit|10bit|12-bit|12bit|high 10|main 10|yuv420p10|yuv422|yuv444/.test(vc);
  const isHevc = vc.includes('hevc') || vc.includes('h.265') || vc.includes('h265');

  if (isHevc) {
    if (isTenBit ? !caps?.supportsHevc10 : !caps?.supportsHevc8) return true;
  } else if (isTenBit) {
    return true;
  } else if (vc.includes('av1') && !caps?.supportsAv1) {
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
    if (!caps?.supportsEac3) return true;
  } else if (ac.includes('ac3')) {
    if (!caps?.supportsAc3) return true;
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

interface VideoPlayerModalProps {
  media: MediaItem | null;
  catalog?: MediaItem[];
  initialTrailerMode?: boolean;
  startFromBeginning?: boolean;
  disableHistory: boolean;
  isDownloadedOffline: boolean;
  allowOfflineDownloads?: boolean;
  canCastTv?: boolean;
  canUseWatchParty?: boolean;
  authToken: string | null;
  streamTicket: string | null;
  ticketLoading?: boolean;
  activeProfileId?: string;
  onProgressUpdated?: (entry: WatchProgressEntry) => void;
  watchParty: WatchPartyState | null;
  watchPartyUserName: string;
  onClose: () => void;
  onStop?: (media: MediaItem) => void;
  onSwitchMedia?: (next: MediaItem) => void;
  onCastToCode: (code: string, media: MediaItem) => Promise<void>;
  activeCastCode: string;
  onVaultChanged: () => Promise<void>;
  onCreateWatchParty: (options: CreateWatchPartyOptions) => Promise<void>;
  onJoinWatchParty: (roomCode: string, userName: string) => Promise<void>;
  onSyncWatchParty: (patch: {
    mediaId?: string;
    autoPlayNextEpisode?: boolean;
    status?: 'playing' | 'paused';
    positionSec?: number;
  }) => Promise<void>;
  onSendPartyChat: (text: string) => Promise<void>;
  onLeaveWatchParty: () => void;
}

export function VideoPlayerModal({
  media,
  catalog = [],
  initialTrailerMode = false,
  startFromBeginning = false,
  disableHistory,
  isDownloadedOffline,
  allowOfflineDownloads = false,
  canCastTv = true,
  canUseWatchParty = true,
  authToken,
  streamTicket,
  ticketLoading = false,
  activeProfileId = 'default',
  onProgressUpdated,
  watchParty,
  watchPartyUserName,
  onClose,
  onStop,
  onSwitchMedia,
  onCastToCode,
  activeCastCode,
  onVaultChanged,
  onCreateWatchParty,
  onJoinWatchParty,
  onSyncWatchParty,
  onSendPartyChat,
  onLeaveWatchParty,
}: VideoPlayerModalProps) {
  const mediaElRef = useRef<HTMLMediaElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const isApplyingRemoteSync = useRef(false);
  const lastServerSyncRef = useRef<number>(0);
  const silentAudioCheckedRef = useRef(false);
  const zeroFrameCheckedRef = useRef(false);

  const hasAppliedInitialResumeRef = useRef(false);
  const pendingNativeSeekRef = useRef<number | null>(null);
  const isLiveTranscodeRef = useRef(false);
  const pointerScrubbingRef = useRef(false);
  const userPausedRef = useRef(false);
  const controlsWereHiddenOnTouchRef = useRef(false);
  const hasMediaStartedRef = useRef(false);
  const historyPushedRef = useRef(false);
  const closingViaUiRef = useRef(false);
  const initialTicketSnapshotRef = useRef<{ mediaId: string; ticket: string | null }>({
    mediaId: '',
    ticket: null,
  });

  const clientCaps = useMemo(() => detectClientCodecCaps(), []);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [duration, setDuration] = useState(0);
  const [probedDurationSec, setProbedDurationSec] = useState(0);
  const [probedAudioTracks, setProbedAudioTracks] = useState<AudioTrackInfo[]>([]);
  const [probedBitDepth, setProbedBitDepth] = useState<number | undefined>(undefined);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [autoplayMutedNotice, setAutoplayMutedNotice] = useState(false);

  const [trailerMode, setTrailerMode] = useState(initialTrailerMode);
  const [trailerTicket, setTrailerTicket] = useState<string | null>(null);
  const [offlineBlobUrl, setOfflineBlobUrl] = useState<string | null>(null);
  const [offlineDownloading, setOfflineDownloading] = useState<number | null>(null);
  const [offlineMessage, setOfflineMessage] = useState('');

  const [drawerTab, setDrawerTab] = useState<'none' | 'cast' | 'party' | 'quality'>('none');
  const [pairCodeInput, setPairCodeInput] = useState(activeCastCode || '');
  const [castFeedback, setCastFeedback] = useState('');
  const [castBusy, setCastBusy] = useState(false);

  const [quality, setQuality] = useState<TranscodeQuality>('original');
  const [transcodeSettings, setTranscodeSettings] = useState<TranscodeSettings | null>(null);
  const userChangedQualityRef = useRef(false);
  const [audioTrackIndex, setAudioTrackIndex] = useState(0);
  const [audioLayout, setAudioLayout] = useState<TranscodeAudioLayout>('auto');
  const [bitDepthMode, setBitDepthMode] = useState<TranscodeBitDepth>('auto');
  const [safeMode, setSafeMode] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [transcodeStartSec, setTranscodeStartSec] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [fallbackStep, setFallbackStep] = useState(0);
  const [playbackError, setPlaybackError] = useState('');

  useEffect(() => {
    let active = true;
    const loadSettings = () => {
      fetch('/api/transcode/capabilities')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { settings?: TranscodeSettings } | null) => {
          if (active && data?.settings) {
            setTranscodeSettings(data.settings);
          }
        })
        .catch(() => {});
    };
    loadSettings();
    const onUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<TranscodeSettings>;
      if (custom.detail) {
        setTranscodeSettings(custom.detail);
      } else {
        loadSettings();
      }
    };
    window.addEventListener('playon:transcode-settings-updated', onUpdated);
    return () => {
      active = false;
      window.removeEventListener('playon:transcode-settings-updated', onUpdated);
    };
  }, [media?.id]);

  const isNativeWebView =
    typeof navigator !== 'undefined' &&
    /PlayOnAndroid|PlayOnFireTV|PlayOnIOS|PlayOnMac/i.test(navigator.userAgent || '');
  const isTouchOrStandalone =
    typeof window !== 'undefined' &&
    (Boolean(window.matchMedia?.('(pointer: coarse)')?.matches) ||
      Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches));

  const fallbackRef = useRef({
    fallbackStep: 0,
    quality: 'original' as TranscodeQuality,
    safeMode: false,
    isAutoTranscoded: false,
    offlineBlobUrl: null as string | null,
    trailerMode: false,
    mediaKind: 'video' as MediaItem['mediaKind'],
  });
  fallbackRef.current = {
    fallbackStep,
    quality,
    safeMode,
    isAutoTranscoded: Boolean(media && isLikelyAutoTranscoded(media, clientCaps)),
    offlineBlobUrl,
    trailerMode,
    mediaKind: media?.mediaKind || 'video',
  };

  const [partyNameInput, setPartyNameInput] = useState(watchPartyUserName || 'Spectateur');
  const [partyRoomNameInput, setPartyRoomNameInput] = useState('');
  const [partyCustomPinInput, setPartyCustomPinInput] = useState('');
  const [partyAutoNextInput, setPartyAutoNextInput] = useState(true);
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [partyError, setPartyError] = useState('');
  const [partyCopied, setPartyCopied] = useState(false);
  const [chatText, setChatText] = useState('');

  const nextSeriesEpisode = useMemo<MediaItem | null>(() => {
    if (!media || !isSeriesMediaItem(media) || catalog.length === 0) return null;
    const normalizedSeries = (media.seriesName || '').trim().toLowerCase();
    if (!normalizedSeries) return null;
    const episodes = catalog
      .filter(
        (item) =>
          isSeriesMediaItem(item) &&
          (item.seriesName || '').trim().toLowerCase() === normalizedSeries
      )
      .sort((a, b) => {
        const sa = a.seasonNumber || 1;
        const sb = b.seasonNumber || 1;
        if (sa !== sb) return sa - sb;
        const ea = a.episodeNumber || 0;
        const eb = b.episodeNumber || 0;
        if (ea !== eb) return ea - eb;
        return a.title.localeCompare(b.title);
      });
    const idx = episodes.findIndex((ep) => ep.id === media.id);
    if (idx === -1 || idx + 1 >= episodes.length) return null;
    return episodes[idx + 1] || null;
  }, [catalog, media]);

  const knownDuration =
    media && media.durationSec > 0 ? media.durationSec : probedDurationSec;

  const getActualCurrentTime = useCallback(() => {
    const el = mediaElRef.current;
    const raw = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
    const offset = isLiveTranscodeRef.current ? transcodeStartSec : 0;
    const total = offset + raw;
    const maxDur = duration > 0 ? duration : knownDuration;
    return maxDur > 0 ? Math.min(total, maxDur) : total;
  }, [duration, knownDuration, transcodeStartSec]);

  const getEffectiveDuration = useCallback(() => {
    const el = mediaElRef.current;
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

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (!isPlaying || drawerTab !== 'none') return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, HIDE_CONTROLS_DELAY_MS);
  }, [clearHideTimer, isPlaying, drawerTab]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  // Keep controls visible while paused or drawer open; auto-hide 10s after playback starts
  useEffect(() => {
    if (!media) return;
    if (!isPlaying || drawerTab !== 'none') {
      clearHideTimer();
      setControlsVisible(true);
      return;
    }
    scheduleAutoHide();
    return () => clearHideTimer();
  }, [media?.id, isPlaying, drawerTab, clearHideTimer, scheduleAutoHide]);

  // Track fullscreen changes (never auto-request fullscreen on touch/mobile/WebView outside tap gesture)
  useEffect(() => {
    if (!media) return;
    const target = containerRef.current;
    if (
      !isNativeWebView &&
      !isTouchOrStandalone &&
      target &&
      !document.fullscreenElement &&
      target.requestFullscreen
    ) {
      target.requestFullscreen().catch(() => {});
    }

    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    const onNativeFsExit = () => {
      setIsNativeFullscreen(false);
      revealControls();
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('playon-native-fullscreen-exit', onNativeFsExit);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('playon-native-fullscreen-exit', onNativeFsExit);
      if (isNativeWebView) {
        const nativeBridge = (
          window as Window & { PlayOnNative?: { setFullscreen?: (enabled: boolean) => void } }
        ).PlayOnNative;
        try {
          nativeBridge?.setFullscreen?.(false);
        } catch {
          // Ignore native bridge error
        }
      }
    };
  }, [media?.id, isNativeWebView, isTouchOrStandalone, revealControls]);

  // Probe duration, bitDepth & multi-audio tracks on demand
  useEffect(() => {
    if (!media || trailerMode || ticketLoading) return;
    const alreadyComplete =
      media.durationSec > 0 &&
      (media.audioTracks !== undefined || media.mediaKind === 'audio') &&
      (media.bitDepth !== undefined || media.mediaKind === 'audio');
    if (alreadyComplete) return;
    let active = true;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const qs = streamTicket ? `?ticket=${encodeURIComponent(streamTicket)}` : '';
    fetch(`/api/media/${encodeURIComponent(media.id)}/probe${qs}`, { headers })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            durationSec?: number;
            bitDepth?: number;
            audioTracks?: AudioTrackInfo[];
          } | null
        ) => {
          if (!active || !data) return;
          if (data.durationSec && data.durationSec > 0) {
            setProbedDurationSec(data.durationSec);
            setDuration((prev) => (prev > 0 ? prev : data.durationSec || 0));
          }
          if (Array.isArray(data.audioTracks)) {
            setProbedAudioTracks(data.audioTracks);
          }
          if (typeof data.bitDepth === 'number') {
            setProbedBitDepth(data.bitDepth);
          }
        }
      )
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [media?.id, media?.durationSec, media?.audioTracks, media?.bitDepth, media?.mediaKind, trailerMode, ticketLoading, authToken, streamTicket]);

  const creditsMarkedMediaRef = useRef<string>('');

  const persistProgress = useCallback(
    (posSec: number, durSec: number, forceServer = false, watchedOverride?: boolean) => {
      if (!media || trailerMode || disableHistory) return;
      const safePos = Number.isFinite(posSec) ? Math.max(0, posSec) : 0;
      const safeDur =
        Number.isFinite(durSec) && durSec > 0
          ? durSec
          : knownDuration > 0
            ? knownDuration
            : 0;
      const reachedCredits = isPlaybackAtCredits(safePos, safeDur);
      const justReachedCredits =
        (reachedCredits || watchedOverride === true) && creditsMarkedMediaRef.current !== media.id;
      if (justReachedCredits) {
        creditsMarkedMediaRef.current = media.id;
      }

      const entry = saveWatchProgress(
        media.id,
        safePos,
        disableHistory,
        safeDur,
        activeProfileId,
        media,
        undefined,
        watchedOverride ?? (reachedCredits ? true : undefined)
      );
      if (entry) {
        onProgressUpdated?.(entry);
      }
      const now = Date.now();
      const shouldForce = forceServer || justReachedCredits;
      if (shouldForce || now - lastServerSyncRef.current >= 3000) {
        lastServerSyncRef.current = now;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        fetch('/api/progress', {
          method: 'POST',
          headers,
          keepalive: shouldForce,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: media.id,
            positionSec: Math.floor(safePos),
            durationSec: Math.floor(safeDur),
            ...(typeof watchedOverride === 'boolean'
              ? { watched: watchedOverride }
              : reachedCredits
                ? { watched: true }
                : {}),
          }),
        }).catch(() => {});
      }
    },
    [media, trailerMode, disableHistory, knownDuration, activeProfileId, authToken, onProgressUpdated]
  );

  const sendPlaybackHeartbeat = useCallback(
    (status: 'playing' | 'paused', posSec?: number, durSec?: number) => {
      if (!media || trailerMode) return;
      const device = getClientDeviceMeta();
      const resolvedPos = posSec ?? getActualCurrentTime();
      const resolvedDur = durSec ?? getEffectiveDuration();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/playback/heartbeat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mediaId: media.id,
          profileId: activeProfileId,
          positionSec: Math.floor(Number.isFinite(resolvedPos) ? resolvedPos : 0),
          durationSec: Math.floor(Number.isFinite(resolvedDur) ? resolvedDur : 0),
          status,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: device.deviceType,
        }),
      }).catch(() => {});
    },
    [media, trailerMode, activeProfileId, authToken, getActualCurrentTime, getEffectiveDuration]
  );

  const sendPlaybackStop = useCallback(() => {
    const device = getClientDeviceMeta();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    fetch('/api/playback/stop', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        profileId: activeProfileId,
        deviceId: device.deviceId,
      }),
    }).catch(() => {});
  }, [activeProfileId, authToken]);

  useEffect(() => {
    if (!media || trailerMode) return;
    sendPlaybackHeartbeat(isPlaying ? 'playing' : 'paused');
    const timer = window.setInterval(() => {
      sendPlaybackHeartbeat(isPlaying ? 'playing' : 'paused');
    }, 10000);
    return () => {
      window.clearInterval(timer);
    };
  }, [media?.id, trailerMode, isPlaying, sendPlaybackHeartbeat]);

  useEffect(() => {
    if (!media) return;
    const flushOnLeave = () => {
      const actualPos = getActualCurrentTime();
      const effectiveDur = getEffectiveDuration();
      if (actualPos >= 1) {
        persistProgress(actualPos, effectiveDur, true);
      }
      sendPlaybackStop();
    };
    window.addEventListener('pagehide', flushOnLeave);
    window.addEventListener('beforeunload', flushOnLeave);
    return () => {
      window.removeEventListener('pagehide', flushOnLeave);
      window.removeEventListener('beforeunload', flushOnLeave);
      flushOnLeave();
    };
  }, [media?.id, getActualCurrentTime, getEffectiveDuration, persistProgress, sendPlaybackStop]);

  const stopAndSaveBeforeExit = useCallback(() => {
    const el = mediaElRef.current;
    const actualPos = getActualCurrentTime();
    const effectiveDur = getEffectiveDuration();
    if (actualPos >= 1) {
      persistProgress(actualPos, effectiveDur, true);
    }
    if (el && !el.paused) {
      el.pause();
    }
    sendPlaybackStop();
    clearHideTimer();
    if (isNativeWebView) {
      const nativeBridge = (
        window as Window & { PlayOnNative?: { setFullscreen?: (enabled: boolean) => void } }
      ).PlayOnNative;
      try {
        nativeBridge?.setFullscreen?.(false);
      } catch {
        // Ignore native bridge error
      }
      setIsNativeFullscreen(false);
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }, [
    clearHideTimer,
    getActualCurrentTime,
    getEffectiveDuration,
    isNativeWebView,
    persistProgress,
    sendPlaybackStop,
  ]);

  const handleClosePlayer = useCallback(
    (fromPopState = false) => {
      stopAndSaveBeforeExit();
      if (!fromPopState && historyPushedRef.current) {
        historyPushedRef.current = false;
        closingViaUiRef.current = true;
        try {
          window.history.back();
        } catch {
          closingViaUiRef.current = false;
        }
      } else {
        historyPushedRef.current = false;
      }
      onClose();
    },
    [onClose, stopAndSaveBeforeExit]
  );

  const handleStopPlayer = useCallback(() => {
    if (!media) return;
    stopAndSaveBeforeExit();
    if (historyPushedRef.current) {
      historyPushedRef.current = false;
      closingViaUiRef.current = true;
      try {
        window.history.back();
      } catch {
        closingViaUiRef.current = false;
      }
    }
    if (onStop) {
      onStop(media);
    } else {
      onClose();
    }
  }, [media, onClose, onStop, stopAndSaveBeforeExit]);

  // Reset player state when opening a new media
  useEffect(() => {
    const initialVideoQuality =
      media?.mediaKind === 'audio'
        ? 'original'
        : resolveInitialVideoQuality(transcodeSettings);
    userChangedQualityRef.current = false;
    setTrailerMode(initialTrailerMode);
    setTrailerTicket(null);
    setQuality(initialVideoQuality);
    setAudioTrackIndex(0);
    setAudioLayout('auto');
    setBitDepthMode('auto');
    setSafeMode(false);
    setRetryNonce(0);
    setIsBuffering(false);
    setIsPlaying(false);
    setAutoplayMutedNotice(false);
    setFallbackStep(0);
    setPlaybackError('');
    setDrawerTab('none');
    setControlsVisible(true);
    setProbedDurationSec(0);
    setProbedAudioTracks([]);
    setProbedBitDepth(undefined);
    setScrubTime(null);
    userPausedRef.current = false;
    hasMediaStartedRef.current = false;
    pointerScrubbingRef.current = false;
    silentAudioCheckedRef.current = false;
    zeroFrameCheckedRef.current = false;
    pendingNativeSeekRef.current = null;

    if (!media) {
      initialTicketSnapshotRef.current = { mediaId: '', ticket: null };
      setCurrentTime(0);
      setDuration(0);
      setTranscodeStartSec(0);
      hasAppliedInitialResumeRef.current = false;
      isLiveTranscodeRef.current = false;
      return;
    }

    initialTicketSnapshotRef.current = {
      mediaId: media.id,
      ticket: streamTicket || null,
    };

    const initialDur = media.durationSec > 0 ? media.durationSec : 0;
    setDuration(initialDur);

    const saved =
      !disableHistory && !initialTrailerMode && !startFromBeginning && !watchParty
        ? getSavedProgress(media.id, activeProfileId)
        : 0;
    const validResume = saved > 2 && (initialDur <= 0 || saved < initialDur - 2);

    if (validResume && (initialVideoQuality !== 'original' || isLikelyAutoTranscoded(media, clientCaps))) {
      isLiveTranscodeRef.current = true;
      hasAppliedInitialResumeRef.current = true;
      setTranscodeStartSec(Math.floor(saved));
      setCurrentTime(saved);
    } else {
      isLiveTranscodeRef.current = initialVideoQuality !== 'original';
      hasAppliedInitialResumeRef.current = false;
      setTranscodeStartSec(0);
      setCurrentTime(0);
    }
  }, [initialTrailerMode, startFromBeginning, media?.id, disableHistory, activeProfileId, clientCaps]);

  // Apply updated admin bitrate limit if settings arrive after opening or while playing
  useEffect(() => {
    if (!media || media.mediaKind === 'audio' || !transcodeSettings) return;
    const allowed = getAllowedVideoQualities(transcodeSettings);
    if (!userChangedQualityRef.current) {
      const target = resolveInitialVideoQuality(transcodeSettings);
      setQuality((prev) => (prev === target ? prev : target));
    } else if (isVideoTranscodeQuality(quality) && !allowed.includes(quality)) {
      setQuality(resolveInitialVideoQuality(transcodeSettings));
    }
  }, [media?.id, media?.mediaKind, transcodeSettings]);

  // Adopt non-null streamTicket if initial snapshot captured null before ticket arrived
  useEffect(() => {
    if (!media || !streamTicket) return;
    if (
      initialTicketSnapshotRef.current.mediaId === media.id &&
      !initialTicketSnapshotRef.current.ticket
    ) {
      initialTicketSnapshotRef.current.ticket = streamTicket;
    }
  }, [media?.id, streamTicket]);

  useEffect(() => {
    let active = true;
    setTrailerTicket(null);
    if (!media || !trailerMode || !authToken || !media.trailerUrl?.startsWith('/api/stream/')) {
      return;
    }
    const targetId = media.trailerUrl.slice('/api/stream/'.length).split('?')[0];
    if (!targetId) return;

    fetch(`/api/media/${encodeURIComponent(targetId)}/stream-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ticket?: string } | null) => {
        if (active && data?.ticket) {
          setTrailerTicket(data.ticket);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [media?.id, media?.trailerUrl, trailerMode, authToken]);

  useEffect(() => {
    setPairCodeInput(activeCastCode || '');
  }, [activeCastCode]);

  // If saved in encrypted IndexedDB vault, decrypt to memory-only blob URL
  useEffect(() => {
    let revoked = false;
    let createdUrl: string | null = null;
    setOfflineBlobUrl(null);

    if (!media || !isDownloadedOffline || trailerMode) return;
    createVaultPlaybackUrl(media.id)
      .then((url) => {
        if (revoked) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setOfflineBlobUrl(url);
      })
      .catch(() => {});

    return () => {
      revoked = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [media?.id, isDownloadedOffline, trailerMode]);

  const emitPartySync = useCallback(
    (patch: {
      mediaId?: string;
      autoPlayNextEpisode?: boolean;
      status?: 'playing' | 'paused';
      positionSec?: number;
    }) => {
      if (!watchParty || isApplyingRemoteSync.current || trailerMode) return;
      onSyncWatchParty(patch).catch(() => {});
    },
    [watchParty, trailerMode, onSyncWatchParty]
  );

  const handleSeek = useCallback(
    (val: number) => {
      const el = mediaElRef.current;
      if (!el) return;
      const maxDur = getEffectiveDuration();
      const clamped = Math.max(0, maxDur > 0 ? Math.min(val, maxDur) : val);
      const currentActual = getActualCurrentTime();

      revealControls();
      setCurrentTime(clamped);
      persistProgress(clamped, maxDur, true);
      emitPartySync({ positionSec: clamped });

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
      } else if (Math.abs(clamped - currentActual) >= 0.5 || localTarget < 0) {
        setIsBuffering(true);
        setTranscodeStartSec(Math.floor(clamped));
      }
    },
    [
      emitPartySync,
      getActualCurrentTime,
      getEffectiveDuration,
      persistProgress,
      revealControls,
      transcodeStartSec,
    ]
  );

  // Apply incoming Watch Party synchronization
  useEffect(() => {
    const el = mediaElRef.current;
    if (!el || !watchParty || trailerMode) return;
    isApplyingRemoteSync.current = true;

    const currentActual = getActualCurrentTime();
    if (Math.abs(currentActual - watchParty.positionSec) > 1.8) {
      if (!isLiveTranscodeRef.current) {
        el.currentTime = watchParty.positionSec;
        setCurrentTime(watchParty.positionSec);
      } else {
        const localTarget = watchParty.positionSec - transcodeStartSec;
        if (localTarget >= 0 && el.seekable.length > 0 && localTarget <= el.seekable.end(el.seekable.length - 1)) {
          el.currentTime = localTarget;
          setCurrentTime(watchParty.positionSec);
        } else {
          setTranscodeStartSec(Math.floor(watchParty.positionSec));
          setCurrentTime(watchParty.positionSec);
        }
      }
    }
    if (watchParty.status === 'playing' && el.paused) {
      el.play().catch(() => {});
    } else if (watchParty.status === 'paused' && !el.paused) {
      el.pause();
    }

    const t = setTimeout(() => {
      isApplyingRemoteSync.current = false;
    }, 300);
    return () => clearTimeout(t);
  }, [watchParty, trailerMode, getActualCurrentTime, transcodeStartSec]);

  const attemptPlay = useCallback((el: HTMLMediaElement | null) => {
    if (!el) return;
    if (userPausedRef.current) return;
    if (!el.getAttribute('src')) return;
    if (el.networkState === HTMLMediaElement.NETWORK_EMPTY) {
      el.load();
    }
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          setIsBuffering(false);
          setIsPlaying(true);
        })
        .catch((err: unknown) => {
          const errName =
            err && typeof err === 'object' && 'name' in err
              ? String((err as { name?: string }).name || '')
              : '';
          if (errName === 'AbortError') return;
          // Autoplay with audio blocked on mobile / app / Safari -> start muted & show instant unmute button
          if (!el.muted) {
            el.muted = true;
            setMuted(true);
            setAutoplayMutedNotice(true);
            const mutedPromise = el.play();
            if (mutedPromise && typeof mutedPromise.catch === 'function') {
              mutedPromise.catch(() => {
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

  const togglePlay = useCallback(() => {
    const el = mediaElRef.current;
    if (!el) return;
    revealControls();
    const pos = getActualCurrentTime();
    if (el.paused) {
      userPausedRef.current = false;
      if (autoplayMutedNotice) {
        el.muted = false;
        setMuted(false);
        setAutoplayMutedNotice(false);
      }
      if (el.error || el.networkState === HTMLMediaElement.NETWORK_EMPTY) {
        el.load();
      }
      el.play().catch(() => {
        attemptPlay(el);
      });
      emitPartySync({ status: 'playing', positionSec: pos });
    } else {
      userPausedRef.current = true;
      el.pause();
      emitPartySync({ status: 'paused', positionSec: pos });
    }
  }, [attemptPlay, autoplayMutedNotice, emitPartySync, getActualCurrentTime, revealControls]);

  const handleSkipBy = useCallback(
    (deltaSec: number) => {
      const base = getActualCurrentTime();
      handleSeek(base + deltaSec);
    },
    [getActualCurrentTime, handleSeek]
  );

  const handleFullscreen = useCallback(async () => {
    const target = containerRef.current;
    const videoEl = mediaElRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (!target) return;
    revealControls();

    // On native PlayOn APK WebView, toggle system bars via native bridge while keeping PlayOn UI & exit button visible
    if (isNativeWebView) {
      const nextFs = !isNativeFullscreen;
      const nativeBridge = (
        window as Window & { PlayOnNative?: { setFullscreen?: (enabled: boolean) => void } }
      ).PlayOnNative;
      try {
        nativeBridge?.setFullscreen?.(nextFs);
      } catch {
        // Ignore native bridge error
      }
      setIsNativeFullscreen(nextFs);
      return;
    }

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (target.requestFullscreen) {
        await target.requestFullscreen();
      } else if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
        videoEl.webkitEnterFullscreen();
      }
    } catch {
      if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
        try {
          videoEl.webkitEnterFullscreen();
        } catch {
          // Fallback already covers 100vw x 100vh viewport
        }
      }
    }
  }, [isNativeFullscreen, isNativeWebView, revealControls]);

  // Coordinate browser History Back & Android native Back with active VideoPlayerModal
  useEffect(() => {
    if (!media) return;
    const win = window as Window & {
      __playonCloseActivePlayer?: () => boolean;
    };
    win.__playonCloseActivePlayer = () => {
      handleClosePlayer(false);
      return true;
    };

    if (!historyPushedRef.current) {
      try {
        window.history.pushState({ playonPlayer: media.id }, '');
        historyPushedRef.current = true;
      } catch {
        historyPushedRef.current = false;
      }
    }

    const onPopState = () => {
      if (closingViaUiRef.current) {
        closingViaUiRef.current = false;
        return;
      }
      if (historyPushedRef.current) {
        historyPushedRef.current = false;
        handleClosePlayer(true);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (win.__playonCloseActivePlayer) {
        delete win.__playonCloseActivePlayer;
      }
    };
  }, [media?.id, handleClosePlayer]);

  useEffect(() => {
    if (!media) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        handleClosePlayer();
      } else if (isTyping) {
        return;
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkipBy(-SKIP_SECONDS);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkipBy(SKIP_SECONDS);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media, handleClosePlayer, togglePlay, handleSkipBy, handleFullscreen]);

  const triggerQualityFallback = useCallback(
    (kind: 'video' | 'audio') => {
      const snap = fallbackRef.current;
      if (snap.offlineBlobUrl || snap.trailerMode) {
        setIsBuffering(false);
        setPlaybackError('Impossible de lire ce flux local.');
        return;
      }
      if (kind === 'audio') {
        if (snap.fallbackStep < 1) {
          const resumeAt = getActualCurrentTime();
          setFallbackStep(1);
          setSafeMode(true);
          setTranscodeStartSec(Math.floor(resumeAt));
          setQuality('audio-aac');
          setPlaybackError('');
        } else {
          setIsBuffering(false);
          setPlaybackError('Impossible de lire ce flux audio.');
        }
        return;
      }
      const resumeAt = getActualCurrentTime();
      userPausedRef.current = false;
      if (snap.fallbackStep === 0 && snap.quality === 'original' && !snap.isAutoTranscoded) {
        setFallbackStep(1);
        setSafeMode(true);
        setTranscodeStartSec(Math.floor(resumeAt));
        setQuality(pickFallbackVideoQuality(1, transcodeSettings));
        setPlaybackError('');
      } else if (snap.fallbackStep < 2) {
        setFallbackStep(2);
        setSafeMode(true);
        setAudioLayout('stereo');
        setBitDepthMode('8bit');
        setTranscodeStartSec(Math.floor(resumeAt));
        setQuality(pickFallbackVideoQuality(2, transcodeSettings));
        setRetryNonce((n) => n + 1);
        setPlaybackError('');
      } else {
        setIsBuffering(false);
        setPlaybackError(
          'Le lecteur n’a pas pu décoder ce flux vidéo/audio. Vérifiez que FFmpeg est bien présent sur le serveur Hôte.'
        );
      }
    },
    [getActualCurrentTime, transcodeSettings]
  );

  const stableTicketForStream =
    media && initialTicketSnapshotRef.current.mediaId === media.id
      ? initialTicketSnapshotRef.current.ticket || streamTicket || null
      : streamTicket;

  const streamParams = new URLSearchParams();
  if (stableTicketForStream) streamParams.set('ticket', stableTicketForStream);
  if (quality !== 'original') streamParams.set('quality', quality);
  if (audioTrackIndex > 0) streamParams.set('atrack', String(audioTrackIndex));
  if (audioLayout !== 'auto') streamParams.set('alayout', audioLayout);
  if (bitDepthMode !== 'auto') streamParams.set('bdepth', bitDepthMode);
  if (safeMode) streamParams.set('safe', '1');
  if (transcodeStartSec > 0) {
    streamParams.set('t', String(Math.floor(transcodeStartSec)));
  }
  if (clientCaps.supportsHevc8) streamParams.set('hevc', '1');
  if (clientCaps.supportsHevc10) streamParams.set('hevc10', '1');
  if (clientCaps.supportsAc3) streamParams.set('ac3', '1');
  if (clientCaps.supportsEac3) streamParams.set('eac3', '1');
  if (clientCaps.supportsAv1) streamParams.set('av1', '1');

  const isLiveTranscodeRequested =
    Boolean(media) &&
    !offlineBlobUrl &&
    !trailerMode &&
    (safeMode ||
      quality !== 'original' ||
      audioTrackIndex > 0 ||
      audioLayout !== 'auto' ||
      bitDepthMode !== 'auto' ||
      (media
        ? isLikelyAutoTranscoded(
            {
              ...media,
              bitDepth: media.bitDepth ?? probedBitDepth,
            },
            clientCaps
          )
        : false));

  const streamQuery = streamParams.toString();
  const baseStreamPath =
    clientCaps.isAppleWebKit && isLiveTranscodeRequested
      ? `/api/stream/${encodeURIComponent(media?.id || '')}/hls/index.m3u8`
      : `/api/stream/${encodeURIComponent(media?.id || '')}`;
  const baseStreamUrl = streamQuery ? `${baseStreamPath}?${streamQuery}` : baseStreamPath;

  const resolvedTrailerUrl =
    media?.trailerUrl && media.trailerUrl.startsWith('/api/stream/') && trailerTicket
      ? `${media.trailerUrl.split('?')[0]}?ticket=${encodeURIComponent(trailerTicket)}`
      : media?.trailerUrl;

  const streamUrl = !media
    ? ''
    : ticketLoading && !offlineBlobUrl
      ? ''
      : trailerMode && resolvedTrailerUrl
        ? resolvedTrailerUrl
        : offlineBlobUrl || baseStreamUrl;
  const mediaElementKey = `${media?.id || 'none'}-${trailerMode ? 'trailer' : 'main'}-${offlineBlobUrl ? 'offline' : `${quality}-${audioTrackIndex}-${audioLayout}-${bitDepthMode}-${safeMode ? 'safe' : 'auto'}`}-${transcodeStartSec}-${retryNonce}`;

  useEffect(() => {
    hasMediaStartedRef.current = false;
  }, [mediaElementKey]);

  // Playback health watchdog: detect unplayable source or stalled video with missing picture/frames
  useEffect(() => {
    if (!media || !streamUrl || trailerMode || offlineBlobUrl || playbackError || ticketLoading) return;
    const isVideo = media.mediaKind !== 'audio';
    const checkTimer = window.setTimeout(() => {
      const el = mediaElRef.current;
      if (!el) return;
      if ((el.error || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) && fallbackStep < 2) {
        triggerQualityFallback(isVideo ? 'video' : 'audio');
        return;
      }
      if (isVideo && (el.readyState >= 2 || el.currentTime >= 2.0)) {
        const videoEl = el instanceof HTMLVideoElement ? el : null;
        const missingPicture = videoEl ? videoEl.videoWidth === 0 : false;
        const vFrames = (el as HTMLVideoElement & { webkitDecodedFrameCount?: number })
          .webkitDecodedFrameCount;
        const aBytes = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number })
          .webkitAudioDecodedByteCount;
        const blackFrames = !el.paused && el.currentTime >= 2.5 && typeof vFrames === 'number' && vFrames === 0;
        const noAudio =
          !el.paused &&
          el.currentTime >= 2.5 &&
          Boolean(media.audioCodec) &&
          !el.muted &&
          el.volume > 0 &&
          typeof aBytes === 'number' &&
          aBytes === 0;
        if ((missingPicture || blackFrames || noAudio) && fallbackStep < 2) {
          triggerQualityFallback('video');
        }
      }
    }, 6500);

    return () => window.clearTimeout(checkTimer);
  }, [media?.id, media?.audioCodec, quality, safeMode, transcodeStartSec, fallbackStep, trailerMode, offlineBlobUrl, playbackError, ticketLoading, streamUrl, triggerQualityFallback]);

  // Startup stall watchdog: never trap the user on an endless black screen if the stream fails to start
  useEffect(() => {
    if (!media || !streamUrl || ticketLoading || playbackError || trailerMode || offlineBlobUrl) {
      return;
    }
    const isVideo = media.mediaKind !== 'audio';
    const stallTimer = window.setTimeout(() => {
      const el = mediaElRef.current;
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
      if (fallbackStep < 2) {
        triggerQualityFallback(isVideo ? 'video' : 'audio');
      } else {
        setIsBuffering(false);
        setPlaybackError(
          'La vidéo met trop de temps à démarrer sur cet appareil. Essayez le mode 720p compatible ou fermez le lecteur.'
        );
      }
    }, 10_000);
    return () => window.clearTimeout(stallTimer);
  }, [
    media?.id,
    media?.mediaKind,
    mediaElementKey,
    streamUrl,
    ticketLoading,
    playbackError,
    trailerMode,
    offlineBlobUrl,
    fallbackStep,
    triggerQualityFallback,
  ]);

  useEffect(() => {
    if (!media || !streamUrl || ticketLoading || playbackError) return;
    const el = mediaElRef.current;
    if (!el) return;
    if (el.paused && !userPausedRef.current && (!watchParty || watchParty.status === 'playing')) {
      const timer = window.setTimeout(() => {
        if (mediaElRef.current && mediaElRef.current.paused && !userPausedRef.current) {
          attemptPlay(mediaElRef.current);
        }
      }, 180);
      return () => window.clearTimeout(timer);
    }
  }, [media?.id, streamUrl, ticketLoading, playbackError, attemptPlay, watchParty?.status]);

  const handlePlaybackEnded = useCallback(() => {
    const dur = getEffectiveDuration();
    if (!trailerMode) {
      const finalDur = dur > 0 ? dur : Math.max(1, getActualCurrentTime());
      persistProgress(finalDur, finalDur, true, true);
    }
    if (!trailerMode && watchParty && watchParty.autoPlayNextEpisode && nextSeriesEpisode) {
      onSyncWatchParty({
        mediaId: nextSeriesEpisode.id,
        status: 'playing',
        positionSec: 0,
      }).catch(() => {});
      onSwitchMedia?.(nextSeriesEpisode);
    }
  }, [
    getEffectiveDuration,
    nextSeriesEpisode,
    onSwitchMedia,
    onSyncWatchParty,
    persistProgress,
    trailerMode,
    watchParty,
  ]);

  if (!media) return null;

  const syncDurationFromElement = (el: HTMLMediaElement) => {
    const nativeDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const isLive =
      !offlineBlobUrl &&
      !trailerMode &&
      (quality !== 'original' ||
        audioTrackIndex > 0 ||
        audioLayout !== 'auto' ||
        bitDepthMode !== 'auto' ||
        safeMode ||
        !Number.isFinite(el.duration) ||
        el.duration <= 0 ||
        (transcodeStartSec > 0 &&
          knownDuration > 0 &&
          nativeDur > 0 &&
          nativeDur < knownDuration - 2 &&
          Math.abs(transcodeStartSec + nativeDur - knownDuration) <= 8));

    isLiveTranscodeRef.current = isLive;

    const resolvedDuration = isLive
      ? knownDuration > 0
        ? knownDuration
        : nativeDur > 0
          ? transcodeStartSec + nativeDur
          : 0
      : nativeDur > 0
        ? nativeDur
        : knownDuration;

    setDuration(resolvedDuration);
    return { isLive, resolvedDuration };
  };

  const handleLoadedMetadata = () => {
    const el = mediaElRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = volume;
    setPlaybackError('');

    const { isLive, resolvedDuration } = syncDurationFromElement(el);

    if (!hasAppliedInitialResumeRef.current) {
      hasAppliedInitialResumeRef.current = true;
      if (!disableHistory && !trailerMode && !startFromBeginning && !watchParty) {
        const saved = getSavedProgress(media.id, activeProfileId);
        if (saved > 2 && (resolvedDuration <= 0 || saved < resolvedDuration - 2)) {
          if (!isLive) {
            el.currentTime = saved;
            setCurrentTime(saved);
          } else if (transcodeStartSec === 0 && saved > 4) {
            setIsBuffering(true);
            setTranscodeStartSec(Math.floor(saved));
            setCurrentTime(saved);
            return;
          }
        }
      }
    } else if (pendingNativeSeekRef.current !== null) {
      const target = pendingNativeSeekRef.current;
      pendingNativeSeekRef.current = null;
      if (!isLive) {
        el.currentTime = target;
        setCurrentTime(target);
      } else {
        setIsBuffering(true);
        setTranscodeStartSec(Math.floor(target));
        setCurrentTime(target);
        return;
      }
    }

    if (!watchParty || watchParty.status === 'playing') {
      attemptPlay(el);
    } else {
      setIsBuffering(false);
    }
  };

  const handleDurationChange = () => {
    const el = mediaElRef.current;
    if (el) syncDurationFromElement(el);
  };

  const handleTimeUpdate = () => {
    const el = mediaElRef.current;
    if (!el) return;
    const actualPos = getActualCurrentTime();
    const effectiveDur = getEffectiveDuration();
    if (effectiveDur > 0 && effectiveDur !== duration) {
      setDuration(effectiveDur);
    }
    if (!pointerScrubbingRef.current) {
      setCurrentTime(actualPos);
    }
    if (!trailerMode && actualPos >= 1) {
      persistProgress(actualPos, effectiveDur, false);
    }
    const audioDecoded = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number })
      .webkitAudioDecodedByteCount;
    const videoDecodedFrames = (el as HTMLVideoElement & { webkitDecodedFrameCount?: number })
      .webkitDecodedFrameCount;
    if (
      !zeroFrameCheckedRef.current &&
      media.mediaKind !== 'audio' &&
      !trailerMode &&
      !offlineBlobUrl &&
      quality === 'original' &&
      !safeMode &&
      fallbackStep === 0 &&
      !el.paused &&
      el.readyState >= 2 &&
      el.currentTime >= 4.0 &&
      el.currentTime <= 10 &&
      typeof videoDecodedFrames === 'number' &&
      videoDecodedFrames === 0
    ) {
      zeroFrameCheckedRef.current = true;
      triggerQualityFallback('video');
      return;
    }
    if (
      !silentAudioCheckedRef.current &&
      media.mediaKind !== 'audio' &&
      Boolean(media.audioCodec) &&
      !trailerMode &&
      !offlineBlobUrl &&
      quality === 'original' &&
      !safeMode &&
      fallbackStep === 0 &&
      !el.paused &&
      el.readyState >= 2 &&
      !el.muted &&
      el.volume > 0 &&
      el instanceof HTMLVideoElement &&
      el.videoWidth > 0 &&
      el.currentTime >= 4.0 &&
      el.currentTime <= 10 &&
      typeof audioDecoded === 'number' &&
      audioDecoded === 0
    ) {
      silentAudioCheckedRef.current = true;
      triggerQualityFallback('video');
    }
  };

  const handleQualityChange = (nextQuality: TranscodeQuality) => {
    if (nextQuality === quality && !safeMode) return;
    userChangedQualityRef.current = true;
    const pos = getActualCurrentTime();
    revealControls();
    setPlaybackError('');
    setIsBuffering(true);
    setSafeMode(false);
    setFallbackStep(nextQuality === 'original' ? 0 : 1);

    if (
      nextQuality === 'original' &&
      audioTrackIndex === 0 &&
      audioLayout === 'auto' &&
      bitDepthMode === 'auto' &&
      !isLikelyAutoTranscoded(media, clientCaps)
    ) {
      pendingNativeSeekRef.current = pos;
      setTranscodeStartSec(0);
      setQuality('original');
    } else {
      pendingNativeSeekRef.current = null;
      setTranscodeStartSec(Math.floor(pos));
      setQuality(nextQuality);
    }
    setCurrentTime(pos);
  };

  const handleAudioConfigChange = (next: {
    trackIndex?: number;
    layout?: TranscodeAudioLayout;
    bitDepth?: TranscodeBitDepth;
  }) => {
    const pos = getActualCurrentTime();
    revealControls();
    setPlaybackError('');
    setIsBuffering(true);
    setSafeMode(false);
    setFallbackStep(0);
    if (typeof next.trackIndex === 'number') setAudioTrackIndex(next.trackIndex);
    if (next.layout !== undefined) setAudioLayout(next.layout);
    if (next.bitDepth !== undefined) setBitDepthMode(next.bitDepth);
    pendingNativeSeekRef.current = null;
    setTranscodeStartSec(Math.floor(pos));
    setCurrentTime(pos);
  };

  const handleVolumeChange = (val: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    el.volume = val;
    el.muted = val === 0;
    setVolume(val);
    setMuted(val === 0);
    if (val > 0) setAutoplayMutedNotice(false);
    revealControls();
  };

  const toggleMute = () => {
    const el = mediaElRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
    if (!el.muted) setAutoplayMutedNotice(false);
    revealControls();
  };

  const handleSaveOffline = async () => {
    setOfflineDownloading(0);
    setOfflineMessage('');
    revealControls();
    try {
      await downloadMediaToVault(media, (pct) => setOfflineDownloading(pct), {
        authToken,
        streamTicket,
      });
      await onVaultChanged();
      setOfflineMessage('Chiffré dans le coffre PlayOn (lisible uniquement dans cette application).');
    } catch (err) {
      setOfflineMessage(
        err instanceof Error ? err.message : 'Erreur lors du chiffrement hors-ligne.'
      );
    } finally {
      setOfflineDownloading(null);
    }
  };

  const submitCastPairing = async () => {
    const cleaned = pairCodeInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setCastFeedback('Entrez un code TV à 6 chiffres valide.');
      return;
    }
    setCastBusy(true);
    setCastFeedback('');
    try {
      await onCastToCode(cleaned, media);
      mediaElRef.current?.pause();
      setCastFeedback(`Flux envoyé vers l'écran TV (${cleaned}).`);
    } catch {
      setCastFeedback('Impossible de joindre la session TV. Vérifiez le code.');
    } finally {
      setCastBusy(false);
    }
  };

  const handleCreateParty = async () => {
    if (!media) return;
    setPartyError('');
    const cleanPin = partyCustomPinInput.replace(/\D/g, '');
    if (partyCustomPinInput.trim() && cleanPin.length !== 4) {
      setPartyError('Le code personnalisé doit contenir exactement 4 chiffres.');
      return;
    }
    try {
      const cleanUser = partyNameInput.trim() || 'Hôte';
      await onCreateWatchParty({
        userName: cleanUser,
        roomName: partyRoomNameInput.trim() || `Salon de ${cleanUser}`,
        mediaId: media.id,
        customCode: cleanPin.length === 4 ? cleanPin : undefined,
        autoPlayNextEpisode: partyAutoNextInput,
      });
    } catch (err) {
      setPartyError(
        err instanceof Error ? err.message : 'Impossible de créer le salon simultané.'
      );
    }
  };

  const handleJoinParty = async (e: FormEvent) => {
    e.preventDefault();
    setPartyError('');
    try {
      await onJoinWatchParty(partyCodeInput.trim().toUpperCase(), partyNameInput.trim() || 'Invité');
    } catch (err) {
      setPartyError(err instanceof Error ? err.message : 'Salon introuvable. Vérifiez le code à 4 chiffres.');
    }
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    await onSendPartyChat(chatText.trim());
    setChatText('');
  };

  const copyPartyLink = () => {
    if (!watchParty) return;
    const url = `${window.location.origin}/?party=${watchParty.roomCode}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setPartyCopied(true);
    setTimeout(() => setPartyCopied(false), 1800);
  };

  const handleSurfaceClick = () => {
    if (controlsWereHiddenOnTouchRef.current) {
      controlsWereHiddenOnTouchRef.current = false;
      revealControls();
      return;
    }
    if (!controlsVisible) {
      revealControls();
      return;
    }
    togglePlay();
  };

  const overlayVisibilityClass = controlsVisible
    ? 'opacity-100 pointer-events-auto'
    : 'opacity-0 pointer-events-none';

  const allowedVideoQualities = getAllowedVideoQualities(transcodeSettings);
  const qualityOptions: Array<{ id: TranscodeQuality; label: string }> =
    media.mediaKind === 'audio'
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

  const activeQualityBadge =
    quality === 'original'
      ? 'Qualité'
      : isVideoTranscodeQuality(quality)
        ? getVideoQualityPreset(quality).shortLabel
        : quality.replace('audio-', '').toUpperCase();

  const displayedTime = scrubTime !== null ? scrubTime : currentTime;
  const effectiveSliderMax =
    Number.isFinite(duration) && duration > 0
      ? duration
      : Math.max(displayedTime, 1);

  return (
    <div
      ref={containerRef}
      onMouseMove={revealControls}
      onTouchStart={() => {
        controlsWereHiddenOnTouchRef.current = !controlsVisible;
        revealControls();
      }}
      className={`fixed inset-0 z-50 w-full h-[100dvh] bg-black overflow-hidden select-none ${
        controlsVisible ? 'cursor-default' : 'cursor-none'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={`Lecteur plein écran : ${media.title}`}
    >
      {/* Fullscreen Video / Audio Stage */}
      <div className="relative w-full h-full flex items-center justify-center bg-black">
        {media.mediaKind === 'audio' && !trailerMode ? (
          <div
            onClick={handleSurfaceClick}
            className="relative w-full h-full flex flex-col items-center justify-center gap-5 p-6 bg-gradient-to-br from-[#171C28] via-[#090B10] to-black"
          >
            {media.posterUrl ? (
              <img
                src={media.posterUrl}
                alt={media.title}
                referrerPolicy="no-referrer"
                className="w-48 h-48 sm:w-56 sm:h-56 rounded-xl object-cover border border-white/10 shadow-2xl"
              />
            ) : (
              <div className="w-40 h-40 rounded-2xl bg-[#11151E] border border-white/10 flex items-center justify-center shadow-2xl">
                <Music className="w-14 h-14 text-[#FB923C]" />
              </div>
            )}
            <div className="text-center space-y-1 max-w-lg">
              <p className="text-xl font-semibold text-[#F4F5F7]">{media.title}</p>
              <p className="text-sm text-[#9AA3B2]">
                {media.artistName || media.subtitle}
              </p>
            </div>
            <audio
              key={mediaElementKey}
              ref={(node) => {
                mediaElRef.current = node;
              }}
              src={streamUrl || undefined}
              autoPlay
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
                const el = mediaElRef.current;
                if (
                  el &&
                  el.paused &&
                  !userPausedRef.current &&
                  (!watchParty || watchParty.status === 'playing')
                ) {
                  attemptPlay(el);
                }
              }}
              onStalled={() => {
                if (!hasMediaStartedRef.current) setIsBuffering(true);
              }}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
                hasMediaStartedRef.current = true;
                const el = mediaElRef.current;
                if (el) {
                  el.muted = muted;
                  el.volume = volume;
                }
                setPlaybackError('');
                setIsBuffering(false);
                setIsPlaying(true);
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => {
                setIsPlaying(false);
                setIsBuffering(false);
                const actualPos = getActualCurrentTime();
                if (actualPos >= 1) {
                  persistProgress(actualPos, getEffectiveDuration(), true);
                }
              }}
              onError={() => {
                if (streamUrl) triggerQualityFallback('audio');
              }}
              onLoadedMetadata={handleLoadedMetadata}
              onDurationChange={handleDurationChange}
              onTimeUpdate={handleTimeUpdate}
              onEnded={handlePlaybackEnded}
            />
          </div>
        ) : (
          <video
            key={mediaElementKey}
            ref={(node) => {
              mediaElRef.current = node;
            }}
            src={streamUrl || undefined}
            poster={media.backdropUrl || media.posterUrl || undefined}
            className="w-full h-full object-contain"
            autoPlay
            preload="auto"
            playsInline
            x-webkit-airplay="allow"
            disablePictureInPicture
            controlsList="nodownload noplaybackrate"
            onContextMenu={(e) => e.preventDefault()}
            onClick={handleSurfaceClick}
            onLoadStart={() => setIsBuffering(true)}
            onLoadedData={() => {
              hasMediaStartedRef.current = true;
              setIsBuffering(false);
            }}
            onCanPlay={() => {
              hasMediaStartedRef.current = true;
              setIsBuffering(false);
              const el = mediaElRef.current;
              if (
                el &&
                el.paused &&
                !userPausedRef.current &&
                (!watchParty || watchParty.status === 'playing')
              ) {
                attemptPlay(el);
              }
            }}
            onStalled={() => {
              if (!hasMediaStartedRef.current) setIsBuffering(true);
            }}
            onWaiting={() => setIsBuffering(true)}
            onPlaying={() => {
              hasMediaStartedRef.current = true;
              const el = mediaElRef.current;
              if (el) {
                el.muted = muted;
                el.volume = volume;
              }
              setPlaybackError('');
              setIsBuffering(false);
              setIsPlaying(true);
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => {
              setIsPlaying(false);
              setIsBuffering(false);
              const actualPos = getActualCurrentTime();
              if (actualPos >= 1) {
                persistProgress(actualPos, getEffectiveDuration(), true);
              }
            }}
            onError={() => {
              if (streamUrl) triggerQualityFallback('video');
            }}
            onLoadedMetadata={handleLoadedMetadata}
            onDurationChange={handleDurationChange}
            onTimeUpdate={handleTimeUpdate}
            onEnded={handlePlaybackEnded}
          />
        )}

        {/* Always-visible floating top-center close button (X) */}
        <button
          type="button"
          onClick={() => handleClosePlayer(false)}
          aria-label="Fermer le film"
          title="Fermer la lecture (Échap)"
          className={`fixed sm:absolute top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[60] pointer-events-auto min-w-[44px] min-h-[44px] px-3.5 rounded-full inline-flex items-center justify-center gap-1.5 border shadow-2xl backdrop-blur-md transition-all cursor-pointer ${
            controlsVisible || !isPlaying || Boolean(playbackError)
              ? 'bg-black/85 border-white/35 text-[#F4F5F7] hover:bg-[#EF4444] hover:border-[#EF4444]'
              : 'bg-black/55 border-white/25 text-[#F4F5F7]/90 hover:bg-[#EF4444] hover:text-white hover:border-[#EF4444]'
          }`}
        >
          <X className="w-5 h-5" />
          <span className="text-xs font-semibold sm:hidden">Fermer</span>
        </button>

        {(ticketLoading || isBuffering) && !playbackError && (
          <div className="pointer-events-none absolute top-24 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-lg bg-black/80 border border-white/15 text-xs text-[#F4F5F7] whitespace-nowrap shadow-lg">
            {ticketLoading ? 'Ouverture du flux...' : 'Chargement du flux progressif...'}
          </div>
        )}

        {autoplayMutedNotice && !playbackError && (
          <button
            type="button"
            onClick={() => {
              const el = mediaElRef.current;
              if (el) {
                el.muted = false;
                el.volume = volume || 1;
              }
              setMuted(false);
              setAutoplayMutedNotice(false);
              revealControls();
            }}
            className="absolute top-24 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-4 py-2 rounded-xl playon-btn-primary text-xs font-semibold shadow-2xl cursor-pointer"
          >
            <VolumeX className="w-4 h-4" />
            <span>Son coupé par l’appareil — Appuyez pour activer l’audio</span>
          </button>
        )}

        {playbackError && (
          <div className="absolute inset-0 m-auto max-w-md h-fit p-6 mx-4 sm:mx-auto rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-3 z-50 shadow-2xl">
            <AlertTriangle className="w-8 h-8 text-[#EF4444] mx-auto" />
            <p className="text-sm font-semibold text-[#F4F5F7]">Lecture impossible</p>
            <p className="text-xs text-[#9AA3B2] leading-relaxed">{playbackError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  userPausedRef.current = false;
                  setFallbackStep(2);
                  setSafeMode(true);
                  setAudioLayout('stereo');
                  setBitDepthMode('8bit');
                  setTranscodeStartSec(Math.floor(getActualCurrentTime()));
                  setQuality(
                    media.mediaKind === 'audio'
                      ? 'audio-aac'
                      : pickFallbackVideoQuality(2, transcodeSettings)
                  );
                  setRetryNonce((n) => n + 1);
                  setPlaybackError('');
                }}
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
              >
                {media.mediaKind === 'audio'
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
                className="px-4 py-2 rounded-xl bg-[#171C28] border border-white/15 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
              >
                Réessayer
              </button>
              <button
                type="button"
                onClick={handleStopPlayer}
                className="px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        )}

        {/* Center Play indicator when paused */}
        {!isPlaying && !playbackError && !ticketLoading && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Lire le média"
            className="absolute inset-0 m-auto w-20 h-20 rounded-full playon-btn-primary flex items-center justify-center shadow-2xl hover:scale-105 transition-transform duration-150 cursor-pointer z-10"
          >
            <Play className="w-9 h-9 fill-current ml-1" />
          </button>
        )}

        {/* Top Floating Overlay */}
        <div
          className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/90 via-black/55 to-transparent pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-10 transition-opacity duration-500 ${overlayVisibilityClass}`}
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-[#F4F5F7] truncate">
                {trailerMode ? `Bande-annonce · ${media.title}` : media.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {media.trailerUrl && (
                <button
                  type="button"
                  onClick={() => {
                    revealControls();
                    setTrailerMode((v) => !v);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    trailerMode
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  {trailerMode ? 'Voir le média complet' : 'Bande-annonce'}
                </button>
              )}

              {allowOfflineDownloads && (
                <button
                  type="button"
                  disabled={offlineDownloading !== null}
                  onClick={handleSaveOffline}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-black/60 border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isDownloadedOffline ? (
                    <Lock className="w-3.5 h-3.5 text-[#22C55E]" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-[#FB923C]" />
                  )}
                  <span>
                    {offlineDownloading !== null
                      ? `Chiffrement ${offlineDownloading}%`
                      : isDownloadedOffline
                        ? 'Dans le coffre App'
                        : 'Télécharger (App)'}
                  </span>
                </button>
              )}

              {canUseWatchParty && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab((t) => (t === 'party' ? 'none' : 'party'));
                    setControlsVisible(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'party' || watchParty
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {watchParty
                      ? `Simultané (${watchParty.participants.length})`
                      : 'Lecture simultanée'}
                  </span>
                </button>
              )}

              {!offlineBlobUrl && !trailerMode && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab((t) => (t === 'quality' ? 'none' : 'quality'));
                    setControlsVisible(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'quality' || quality !== 'original'
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{activeQualityBadge}</span>
                </button>
              )}

              {canCastTv && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab((t) => (t === 'cast' ? 'none' : 'cast'));
                    setControlsVisible(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'cast'
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  <Cast className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Cast / TV</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleClosePlayer(false)}
                aria-label="Fermer le lecteur"
                className="p-2 rounded-xl bg-black/60 border border-white/15 text-[#F4F5F7] hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Floating Overlay: Drawers + Timeline + Transport Bar */}
        <div
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 pt-12 sm:pt-14 pb-[max(0.85rem,env(safe-area-inset-bottom))] transition-opacity duration-500 ${overlayVisibilityClass}`}
        >
          <div className="max-w-7xl mx-auto space-y-3">
            {/* Watch Party Drawer */}
            {canUseWatchParty && drawerTab === 'party' && (
              <div className="p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 space-y-4">
                {!watchParty ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                    <div className="space-y-2.5">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Créer une session de lecture simultanée
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          maxLength={48}
                          value={partyRoomNameInput}
                          onChange={(e) => setPartyRoomNameInput(e.target.value)}
                          placeholder="Nom du salon"
                          className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7]"
                        />
                        <input
                          type="text"
                          maxLength={32}
                          value={partyNameInput}
                          onChange={(e) => setPartyNameInput(e.target.value)}
                          placeholder="Votre pseudo"
                          className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7]"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          value={partyCustomPinInput}
                          onChange={(e) =>
                            setPartyCustomPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))
                          }
                          placeholder="Code 4 chiffres"
                          className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 font-mono tabular-nums text-xs text-[#F4F5F7]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 text-xs text-[#9AA3B2]">
                          <span>Enchaîner épisodes :</span>
                          <button
                            type="button"
                            onClick={() => setPartyAutoNextInput(true)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                              partyAutoNextInput
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                            }`}
                          >
                            Oui
                          </button>
                          <button
                            type="button"
                            onClick={() => setPartyAutoNextInput(false)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                              !partyAutoNextInput
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#9AA3B2]'
                            }`}
                          >
                            Non
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={handleCreateParty}
                          className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
                        >
                          Créer un salon
                        </button>
                      </div>
                    </div>

                    <form onSubmit={handleJoinParty} className="space-y-2">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Rejoindre un salon existant
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={7}
                          value={partyCodeInput}
                          onChange={(e) => setPartyCodeInput(e.target.value.toUpperCase())}
                          placeholder="Code 4 chiffres (ex. 4821)"
                          className="flex-1 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs font-mono tabular-nums text-[#F4F5F7]"
                        />
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                        >
                          Rejoindre
                        </button>
                      </div>
                      {partyError && <p className="text-xs text-[#EF4444]">{partyError}</p>}
                    </form>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="text-sm font-semibold text-[#F4F5F7]">
                          {watchParty.roomName || 'Salon simultané'}{' '}
                          <span className="font-mono tabular-nums text-[#FB923C]">
                            (Code {watchParty.roomCode.replace(/^LS-/, '')})
                          </span>{' '}
                          · {watchParty.participants.map((p) => p.name).join(', ')}
                        </p>
                        <p className="text-xs text-[#9AA3B2]">
                          Dernière synchro par {watchParty.updatedBy} · Toute pause/avance s’applique à tous les participants.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#090B10] border border-white/10 text-[11px]">
                          <span className="text-[#9AA3B2] mr-1">Enchaîner :</span>
                          <button
                            type="button"
                            onClick={() =>
                              onSyncWatchParty({ autoPlayNextEpisode: true }).catch(() => {})
                            }
                            className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                              watchParty.autoPlayNextEpisode
                                ? 'playon-btn-primary'
                                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                            }`}
                          >
                            Oui
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onSyncWatchParty({ autoPlayNextEpisode: false }).catch(() => {})
                            }
                            className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                              !watchParty.autoPlayNextEpisode
                                ? 'playon-btn-primary'
                                : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                            }`}
                          >
                            Non
                          </button>
                        </div>
                        {nextSeriesEpisode && (
                          <button
                            type="button"
                            onClick={() => {
                              onSyncWatchParty({
                                mediaId: nextSeriesEpisode.id,
                                status: 'playing',
                                positionSec: 0,
                              }).catch(() => {});
                              onSwitchMedia?.(nextSeriesEpisode);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-[#090B10] border border-[#FB923C]/40 text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                          >
                            Épisode suivant
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={copyPartyLink}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] cursor-pointer"
                        >
                          {partyCopied ? (
                            <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{partyCopied ? 'Lien copié' : 'Copier lien d’invitation'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={onLeaveWatchParty}
                          className="px-3 py-1.5 rounded-xl bg-[#090B10] text-xs text-[#EF4444] cursor-pointer"
                        >
                          Quitter
                        </button>
                      </div>
                    </div>

                    <div className="bg-[#090B10] border border-white/[0.06] rounded-xl p-3 space-y-2">
                      <div className="max-h-24 overflow-y-auto space-y-1 text-xs playon-scroll">
                        {watchParty.messages.length === 0 ? (
                          <p className="text-[#6B7280]">
                            Discussion éphémère en mémoire uniquement (aucun message sauvegardé sur disque).
                          </p>
                        ) : (
                          watchParty.messages.map((m) => (
                            <p key={m.id} className="text-[#D1D5DB]">
                              <span className="font-semibold text-[#FB923C]">{m.author} :</span>{' '}
                              {m.text}
                            </p>
                          ))
                        )}
                      </div>
                      <form onSubmit={handleSendChat} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={chatText}
                          onChange={(e) => setChatText(e.target.value)}
                          placeholder="Message aux spectateurs..."
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7]"
                        />
                        <button
                          type="submit"
                          aria-label="Envoyer"
                          className="p-2 rounded-lg playon-btn-primary cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Quality, Bit-Depth & Audio / Duo / 5.0 / Optic Selection Drawer */}
            {!offlineBlobUrl && !trailerMode && drawerTab === 'quality' && (
              <div className="p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 space-y-3.5 max-h-[55vh] overflow-y-auto playon-scroll">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#F4F5F7]">
                    Qualité, Son &amp; Pistes · Source : {media.resolution}
                    {(media.bitDepth || probedBitDepth) ? ` · ${media.bitDepth || probedBitDepth}-bit` : ''}
                  </p>
                  <span className="text-xs font-mono text-[#FB923C]">
                    {qualityOptions.find((o) => o.id === quality)?.label || quality}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {qualityOptions.map((opt) => {
                    const active = quality === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleQualityChange(opt.id)}
                        className={`px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer min-h-[38px] ${
                          active
                            ? 'playon-btn-primary'
                            : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-[#F4F5F7]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {(media.audioTracks?.length || probedAudioTracks.length) > 1 && (
                  <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                    <p className="text-[11px] font-medium text-[#9AA3B2]">
                      Piste audio / Duo (VF · VO · Multi-pistes)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(media.audioTracks?.length ? media.audioTracks : probedAudioTracks).map((track) => {
                        const active = audioTrackIndex === track.audioIndex;
                        return (
                          <button
                            key={track.audioIndex}
                            type="button"
                            onClick={() => handleAudioConfigChange({ trackIndex: track.audioIndex })}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                            }`}
                          >
                            {track.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-[#9AA3B2]">
                      Sortie Son (Duo · 5.0 · 5.1 · Optique)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'auto', label: 'Auto' },
                          { id: 'stereo', label: 'Duo 2.0' },
                          { id: '5.0', label: '5.0' },
                          { id: '5.1', label: '5.1' },
                          { id: 'optic', label: 'Optique AC3' },
                        ] as Array<{ id: TranscodeAudioLayout; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleAudioConfigChange({ layout: opt.id })}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            audioLayout === opt.id
                              ? 'playon-btn-primary'
                              : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {media.mediaKind !== 'audio' && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-[#9AA3B2]">
                        Profondeur vidéo (8-bit / 10-bit)
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { id: 'auto', label: 'Auto' },
                            { id: '8bit', label: '8-bit (Compat. max)' },
                            { id: '10bit', label: '10-bit (HEVC Main10)' },
                          ] as Array<{ id: TranscodeBitDepth; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleAudioConfigChange({ bitDepth: opt.id })}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              bitDepthMode === opt.id
                                ? 'playon-btn-primary'
                                : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Cast / Fire TV Drawer */}
            {canCastTv && drawerTab === 'cast' && (
              <div className="p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#F4F5F7]">
                    <Tv className="w-4 h-4 text-[#FB923C]" />
                    <span>Diffusion Google Cast &amp; Amazon Fire TV Stick</span>
                  </div>
                  <p className="text-xs text-[#9AA3B2]">
                    Saisissez le code à 6 chiffres affiché sur l’écran TV (<code className="font-mono text-[#F4F5F7]">/?mode=tv</code>).
                  </p>
                  {castFeedback && <p className="text-xs text-[#FDBA74] pt-1">{castFeedback}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pairCodeInput}
                    onChange={(e) => setPairCodeInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="Code 6 chiffres"
                    className="w-36 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-sm font-mono tabular-nums text-[#F4F5F7]"
                  />
                  <button
                    type="button"
                    disabled={castBusy}
                    onClick={submitCastPairing}
                    className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                  >
                    {castBusy ? 'Connexion...' : 'Envoyer sur TV'}
                  </button>
                </div>
              </div>
            )}

            {offlineMessage && (
              <p className="text-xs text-[#22C55E] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>{offlineMessage}</span>
              </p>
            )}

            {/* Synchronized Progress Bar */}
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem]">
                {formatPlayerTime(displayedTime)}
              </span>
              <input
                type="range"
                min={0}
                max={effectiveSliderMax}
                step={0.5}
                value={Math.min(displayedTime, effectiveSliderMax)}
                onPointerDown={() => {
                  pointerScrubbingRef.current = true;
                  setScrubTime(currentTime);
                }}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (pointerScrubbingRef.current) {
                    setScrubTime(val);
                  } else {
                    handleSeek(val);
                  }
                }}
                onPointerUp={(e) => {
                  if (pointerScrubbingRef.current) {
                    pointerScrubbingRef.current = false;
                    const finalVal = Number((e.target as HTMLInputElement).value);
                    setScrubTime(null);
                    handleSeek(finalVal);
                  }
                }}
                onPointerCancel={() => {
                  pointerScrubbingRef.current = false;
                  setScrubTime(null);
                }}
                aria-label="Position de lecture"
                className="w-full accent-[#FB923C] cursor-pointer h-1.5"
              />
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] min-w-[3.5rem] text-right">
                {duration > 0 ? formatPlayerTime(duration) : '--:--'}
              </span>
            </div>

            {/* Bottom Transport Bar: Volume · (-10s · Play/Pause · +10s · Stop) · Fullscreen */}
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
              {/* Left: Volume */}
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Activer le son' : 'Couper le son'}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/15 cursor-pointer"
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Volume"
                  className="w-16 sm:w-20 accent-[#FB923C] cursor-pointer h-1"
                />
              </div>

              {/* Center: Reculer (-10s), Pause/Play, Avancer (+10s), Stop */}
              <div className="flex items-center gap-1.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => handleSkipBy(-SKIP_SECONDS)}
                  aria-label={`Reculer de ${SKIP_SECONDS} secondes`}
                  title={`Reculer (${SKIP_SECONDS}s)`}
                  className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-white/20 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>-{SKIP_SECONDS}s</span>
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Lecture'}
                  title={isPlaying ? 'Pause' : 'Lecture'}
                  className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center shadow-lg hover:scale-105 cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5 fill-current" />
                  ) : (
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSkipBy(SKIP_SECONDS)}
                  aria-label={`Avancer de ${SKIP_SECONDS} secondes`}
                  title={`Avancer (${SKIP_SECONDS}s)`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/10 hover:bg-white/20 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
                >
                  <span>+{SKIP_SECONDS}s</span>
                  <RotateCw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={handleStopPlayer}
                  aria-label="Stop"
                  title="Arrêter et revenir à la fiche"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/10 hover:bg-[#EF4444]/85 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              </div>

              {/* Right: Fullscreen only (No speed selector, no PiP mini-player) */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleFullscreen}
                  title={isNativeFullscreen ? 'Quitter le plein écran' : 'Plein écran'}
                  aria-label={isNativeFullscreen ? 'Quitter le plein écran' : 'Plein écran'}
                  className="p-2 rounded-lg text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/15 cursor-pointer"
                >
                  {isNativeFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {disableHistory && (
              <div className="flex items-center gap-1.5 text-xs text-[#9AA3B2]">
                <Film className="w-3.5 h-3.5 text-[#22C55E]" />
                <span>Mode éphémère actif : aucune progression de lecture enregistrée.</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
