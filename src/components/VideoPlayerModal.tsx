import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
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
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  SlidersHorizontal,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  MediaItem,
  TranscodeAudioCodec,
  TranscodeHardwareMode,
  TranscodeQuality,
  TranscodeVideoCodec,
  WatchPartyState,
  WatchProgressEntry,
} from '../types/media';
import {
  formatBytes,
  formatDuration,
  getClientDeviceMeta,
  getSavedProgress,
  saveWatchProgress,
} from '../utils/format';
import { createVaultPlaybackUrl, downloadMediaToVault } from '../utils/offlineVault';

const HIDE_CONTROLS_DELAY_MS = 10_000;
const SKIP_SECONDS = 10;

interface VideoPlayerModalProps {
  media: MediaItem | null;
  initialTrailerMode?: boolean;
  disableHistory: boolean;
  isDownloadedOffline: boolean;
  allowOfflineDownloads?: boolean;
  canCastTv?: boolean;
  canUseWatchParty?: boolean;
  canChangeTranscode?: boolean;
  authToken: string | null;
  streamTicket: string | null;
  activeProfileId?: string;
  onProgressUpdated?: (entry: WatchProgressEntry) => void;
  watchParty: WatchPartyState | null;
  watchPartyUserName: string;
  onClose: () => void;
  onCastToCode: (code: string, media: MediaItem) => Promise<void>;
  activeCastCode: string;
  onVaultChanged: () => Promise<void>;
  onCreateWatchParty: (userName: string, mediaId: string) => Promise<void>;
  onJoinWatchParty: (roomCode: string, userName: string) => Promise<void>;
  onSyncWatchParty: (patch: {
    mediaId?: string;
    status?: 'playing' | 'paused';
    positionSec?: number;
    playbackRate?: number;
  }) => Promise<void>;
  onSendPartyChat: (text: string) => Promise<void>;
  onLeaveWatchParty: () => void;
}

export function VideoPlayerModal({
  media,
  initialTrailerMode = false,
  disableHistory,
  isDownloadedOffline,
  allowOfflineDownloads = false,
  canCastTv = true,
  canUseWatchParty = true,
  canChangeTranscode = true,
  authToken,
  streamTicket,
  activeProfileId = 'default',
  onProgressUpdated,
  watchParty,
  watchPartyUserName,
  onClose,
  onCastToCode,
  activeCastCode,
  onVaultChanged,
  onCreateWatchParty,
  onJoinWatchParty,
  onSyncWatchParty,
  onSendPartyChat,
  onLeaveWatchParty,
}: VideoPlayerModalProps) {
  const mediaElRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const isApplyingRemoteSync = useRef(false);
  const lastServerSyncRef = useRef<number>(0);
  const silentAudioCheckedRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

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
  const [vcodec, setVcodec] = useState<TranscodeVideoCodec>('auto');
  const [acodec, setAcodec] = useState<TranscodeAudioCodec>('auto');
  const [hwMode, setHwMode] = useState<TranscodeHardwareMode>('auto');
  const [transcodeStartSec, setTranscodeStartSec] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [autoTranscodeFallback, setAutoTranscodeFallback] = useState(false);
  const [fallbackStep, setFallbackStep] = useState(0);
  const [playbackError, setPlaybackError] = useState('');

  const isNativeWebView =
    typeof navigator !== 'undefined' && /PlayOnAndroid|PlayOnFireTV/i.test(navigator.userAgent || '');

  const [partyNameInput, setPartyNameInput] = useState(watchPartyUserName || 'Spectateur');
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [partyError, setPartyError] = useState('');
  const [partyCopied, setPartyCopied] = useState(false);
  const [chatText, setChatText] = useState('');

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

  // Enter fullscreen automatically when a media opens & exit on close (skip on native Android/FireTV WebViews)
  useEffect(() => {
    if (!media) return;
    const target = containerRef.current;
    if (!isNativeWebView && target && !document.fullscreenElement && target.requestFullscreen) {
      target.requestFullscreen().catch(() => {});
    }

    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [media?.id, isNativeWebView]);

  const persistProgress = useCallback(
    (posSec: number, durSec: number, forceServer = false) => {
      if (!media || trailerMode || disableHistory) return;
      const entry = saveWatchProgress(
        media.id,
        posSec,
        disableHistory,
        durSec || media.durationSec || 0,
        activeProfileId,
        media
      );
      if (entry) {
        onProgressUpdated?.(entry);
      }
      const now = Date.now();
      if (forceServer || now - lastServerSyncRef.current >= 3000) {
        lastServerSyncRef.current = now;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        fetch('/api/progress', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: media.id,
            positionSec: Math.floor(posSec),
            durationSec: Math.floor(durSec || media.durationSec || 0),
          }),
        }).catch(() => {});
      }
    },
    [media, trailerMode, disableHistory, activeProfileId, authToken, onProgressUpdated]
  );

  const sendPlaybackHeartbeat = useCallback(
    (status: 'playing' | 'paused', posSec?: number, durSec?: number) => {
      if (!media || trailerMode) return;
      const device = getClientDeviceMeta();
      const el = mediaElRef.current;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/playback/heartbeat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mediaId: media.id,
          profileId: activeProfileId,
          positionSec: Math.floor(posSec ?? el?.currentTime ?? 0),
          durationSec: Math.floor(durSec ?? el?.duration ?? media.durationSec ?? 0),
          status,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: device.deviceType,
        }),
      }).catch(() => {});
    },
    [media, trailerMode, activeProfileId, authToken]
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
    return () => {
      sendPlaybackStop();
    };
  }, [media?.id, sendPlaybackStop]);

  const handleClosePlayer = useCallback(() => {
    const el = mediaElRef.current;
    if (el && el.currentTime >= 1) {
      persistProgress(el.currentTime, el.duration || duration || 0, true);
    }
    sendPlaybackStop();
    clearHideTimer();
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    onClose();
  }, [clearHideTimer, duration, onClose, persistProgress, sendPlaybackStop]);

  useEffect(() => {
    setTrailerMode(initialTrailerMode);
    setTrailerTicket(null);
    setQuality('original');
    setVcodec('auto');
    setAcodec('auto');
    setHwMode('auto');
    setTranscodeStartSec(0);
    setIsBuffering(false);
    setAutoTranscodeFallback(false);
    setFallbackStep(0);
    setPlaybackError('');
    setDrawerTab('none');
    setControlsVisible(true);
    silentAudioCheckedRef.current = false;
  }, [initialTrailerMode, media?.id]);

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

  // Apply incoming Watch Party synchronization
  useEffect(() => {
    const el = mediaElRef.current;
    if (!el || !watchParty || trailerMode) return;
    isApplyingRemoteSync.current = true;

    if (Math.abs(el.currentTime - watchParty.positionSec) > 1.8) {
      el.currentTime = watchParty.positionSec;
    }
    if (el.playbackRate !== watchParty.playbackRate) {
      el.playbackRate = watchParty.playbackRate;
      setPlaybackRate(watchParty.playbackRate);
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
  }, [watchParty, trailerMode]);

  const emitPartySync = useCallback(
    (patch: { status?: 'playing' | 'paused'; positionSec?: number; playbackRate?: number }) => {
      if (!watchParty || isApplyingRemoteSync.current || trailerMode) return;
      onSyncWatchParty(patch).catch(() => {});
    },
    [watchParty, trailerMode, onSyncWatchParty]
  );

  const togglePlay = useCallback(() => {
    const el = mediaElRef.current;
    if (!el) return;
    revealControls();
    if (el.paused) {
      el.play().catch(() => {});
      emitPartySync({ status: 'playing', positionSec: el.currentTime });
    } else {
      el.pause();
      emitPartySync({ status: 'paused', positionSec: el.currentTime });
    }
  }, [emitPartySync, revealControls]);

  const handleSeek = useCallback(
    (val: number) => {
      const el = mediaElRef.current;
      if (!el) return;
      const maxDur = el.duration || duration || 0;
      const clamped = Math.max(0, maxDur > 0 ? Math.min(val, maxDur) : val);
      el.currentTime = clamped;
      setCurrentTime(clamped);
      revealControls();
      persistProgress(clamped, maxDur, true);
      emitPartySync({ positionSec: clamped });
    },
    [duration, emitPartySync, persistProgress, revealControls]
  );

  const handleSkipBy = useCallback(
    (deltaSec: number) => {
      const el = mediaElRef.current;
      const base = el ? el.currentTime : currentTime;
      handleSeek(base + deltaSec);
    },
    [currentTime, handleSeek]
  );

  const handleFullscreen = useCallback(async () => {
    const target = containerRef.current;
    if (!target) return;
    revealControls();
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await target.requestFullscreen();
      }
    } catch {
      // Fallback already covers 100vw x 100vh viewport
    }
  }, [revealControls]);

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

  if (!media) return null;

  const streamParams = new URLSearchParams();
  if (streamTicket) streamParams.set('ticket', streamTicket);
  if (quality !== 'original') streamParams.set('quality', quality);
  if (vcodec !== 'auto') streamParams.set('vcodec', vcodec);
  if (acodec !== 'auto') streamParams.set('acodec', acodec);
  if (hwMode !== 'auto') streamParams.set('hw', hwMode);
  if (transcodeStartSec > 0 && (quality !== 'original' || vcodec !== 'auto' || acodec !== 'auto')) {
    streamParams.set('t', String(Math.floor(transcodeStartSec)));
  }
  const streamQuery = streamParams.toString();
  const baseStreamUrl = streamQuery
    ? `/api/stream/${encodeURIComponent(media.id)}?${streamQuery}`
    : `/api/stream/${encodeURIComponent(media.id)}`;

  const resolvedTrailerUrl =
    media.trailerUrl && media.trailerUrl.startsWith('/api/stream/') && trailerTicket
      ? `${media.trailerUrl.split('?')[0]}?ticket=${encodeURIComponent(trailerTicket)}`
      : media.trailerUrl;

  const streamUrl =
    trailerMode && resolvedTrailerUrl
      ? resolvedTrailerUrl
      : offlineBlobUrl || baseStreamUrl;

  const triggerTranscodeFallback = (kind: 'video' | 'audio') => {
    if (offlineBlobUrl || trailerMode) return;
    if (kind === 'audio') {
      if (fallbackStep < 1) {
        setFallbackStep(1);
        setAutoTranscodeFallback(true);
        setQuality('audio-aac');
        setAcodec('aac');
        setHwMode('cpu');
        setPlaybackError('');
      } else {
        setIsBuffering(false);
        setPlaybackError('Impossible de lire ce flux audio. Vérifiez le codec ou FFmpeg sur le serveur hôte.');
      }
      return;
    }
    const resumeAt = mediaElRef.current?.currentTime || 0;
    if (fallbackStep === 0) {
      setFallbackStep(1);
      setAutoTranscodeFallback(true);
      setTranscodeStartSec(resumeAt);
      setQuality('1080p');
      setVcodec('h264');
      setAcodec('aac');
      setPlaybackError('');
    } else if (fallbackStep === 1) {
      setFallbackStep(2);
      setAutoTranscodeFallback(true);
      setTranscodeStartSec(resumeAt);
      setQuality('1080p');
      setVcodec('h264');
      setAcodec('aac');
      setHwMode('cpu');
      setPlaybackError('');
    } else {
      setIsBuffering(false);
      setPlaybackError(
        'Le lecteur n’a pas pu décoder cette piste vidéo. Vérifiez FFmpeg ou ouvrez Qualité -> CPU (libx264).'
      );
    }
  };

  const handleLoadedMetadata = () => {
    const el = mediaElRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = volume;
    setPlaybackError('');
    setDuration(el.duration || media.durationSec || 0);
    if (!disableHistory && !trailerMode && !watchParty) {
      const saved = getSavedProgress(media.id, activeProfileId);
      if (saved > 1 && saved < (el.duration || 9999) - 2) {
        el.currentTime = saved;
      }
    }
    if (!watchParty || watchParty.status === 'playing') {
      el.play().catch(() => {});
    }
  };

  const handleTimeUpdate = () => {
    const el = mediaElRef.current;
    if (!el) return;
    setCurrentTime(el.currentTime);
    if (!trailerMode && el.currentTime >= 1) {
      persistProgress(el.currentTime, el.duration || media.durationSec || 0, false);
    }
    const audioDecoded = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number })
      .webkitAudioDecodedByteCount;
    if (
      !silentAudioCheckedRef.current &&
      media.mediaKind !== 'audio' &&
      !trailerMode &&
      !offlineBlobUrl &&
      quality === 'original' &&
      fallbackStep === 0 &&
      !el.paused &&
      !el.muted &&
      el.volume > 0 &&
      el.videoWidth > 0 &&
      el.currentTime >= 1.5 &&
      el.currentTime <= 5 &&
      typeof audioDecoded === 'number' &&
      audioDecoded === 0
    ) {
      silentAudioCheckedRef.current = true;
      triggerTranscodeFallback('video');
    }
  };

  const handleVolumeChange = (val: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    el.volume = val;
    el.muted = val === 0;
    setVolume(val);
    setMuted(val === 0);
    revealControls();
  };

  const toggleMute = () => {
    const el = mediaElRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
    revealControls();
  };

  const handleSpeedChange = (rate: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    el.playbackRate = rate;
    setPlaybackRate(rate);
    revealControls();
    emitPartySync({ playbackRate: rate });
  };

  const handlePip = async () => {
    const el = mediaElRef.current;
    if (!el || !document.pictureInPictureEnabled || media.mediaKind === 'audio') return;
    revealControls();
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await el.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP unsupported
    }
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
    setPartyError('');
    try {
      await onCreateWatchParty(partyNameInput.trim() || 'Hôte', media.id);
    } catch {
      setPartyError('Impossible de créer le salon simultané.');
    }
  };

  const handleJoinParty = async (e: FormEvent) => {
    e.preventDefault();
    setPartyError('');
    try {
      await onJoinWatchParty(partyCodeInput.trim().toUpperCase(), partyNameInput.trim() || 'Invité');
    } catch {
      setPartyError('Salon introuvable. Vérifiez le code LS-XXXX.');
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
    if (!controlsVisible) {
      revealControls();
      return;
    }
    togglePlay();
  };

  const overlayVisibilityClass = controlsVisible
    ? 'opacity-100 pointer-events-auto'
    : 'opacity-0 pointer-events-none';

  return (
    <div
      ref={containerRef}
      onMouseMove={revealControls}
      onTouchStart={revealControls}
      className={`fixed inset-0 z-50 w-screen h-screen bg-black overflow-hidden select-none ${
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
            <video
              ref={mediaElRef}
              src={streamUrl}
              autoPlay
              playsInline
              preload="metadata"
              controlsList="nodownload"
              onContextMenu={(e) => e.preventDefault()}
              className="sr-only"
              onLoadStart={() => setIsBuffering(true)}
              onCanPlay={() => setIsBuffering(false)}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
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
                const el = mediaElRef.current;
                if (el && el.currentTime >= 1) {
                  persistProgress(el.currentTime, el.duration || media.durationSec || 0, true);
                }
              }}
              onError={() => triggerTranscodeFallback('audio')}
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
            />
          </div>
        ) : (
          <video
            ref={mediaElRef}
            src={streamUrl}
            poster={media.backdropUrl || media.posterUrl || undefined}
            className="w-full h-full object-contain"
            autoPlay
            preload="metadata"
            playsInline
            controlsList="nodownload"
            onContextMenu={(e) => e.preventDefault()}
            onClick={handleSurfaceClick}
            onLoadStart={() => setIsBuffering(true)}
            onCanPlay={() => setIsBuffering(false)}
            onLoadedData={() => {
              const el = mediaElRef.current;
              if (
                el &&
                media.mediaKind !== 'audio' &&
                !trailerMode &&
                !offlineBlobUrl &&
                el.videoWidth === 0
              ) {
                triggerTranscodeFallback('video');
              }
            }}
            onWaiting={() => setIsBuffering(true)}
            onPlaying={() => {
              const el = mediaElRef.current;
              if (el) {
                el.muted = muted;
                el.volume = volume;
                if (
                  media.mediaKind !== 'audio' &&
                  !trailerMode &&
                  !offlineBlobUrl &&
                  el.videoWidth === 0
                ) {
                  triggerTranscodeFallback('video');
                  return;
                }
              }
              setPlaybackError('');
              setIsBuffering(false);
              setIsPlaying(true);
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => {
              setIsPlaying(false);
              const el = mediaElRef.current;
              if (el && el.currentTime >= 1) {
                persistProgress(el.currentTime, el.duration || media.durationSec || 0, true);
              }
            }}
            onError={() => triggerTranscodeFallback('video')}
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
          />
        )}

        {isBuffering && !playbackError && (
          <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-lg bg-black/75 border border-white/10 text-xs text-[#F4F5F7]">
            Streaming en direct{autoTranscodeFallback ? ' (Transcodage H.264/AAC)' : '...'}
          </div>
        )}

        {playbackError && (
          <div className="absolute inset-0 m-auto max-w-md h-fit p-6 rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-3 z-20 shadow-2xl">
            <AlertTriangle className="w-8 h-8 text-[#EF4444] mx-auto" />
            <p className="text-sm font-semibold text-[#F4F5F7]">Lecture impossible</p>
            <p className="text-xs text-[#9AA3B2] leading-relaxed">{playbackError}</p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setFallbackStep(2);
                  setAutoTranscodeFallback(true);
                  setQuality('720p');
                  setVcodec('h264');
                  setAcodec('aac');
                  setHwMode('cpu');
                  setPlaybackError('');
                }}
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
              >
                Forcer transcodage CPU 720p
              </button>
              <button
                type="button"
                onClick={handleClosePlayer}
                className="px-4 py-2 rounded-xl bg-[#171C28] text-xs text-[#F4F5F7] cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        )}

        {/* Center Play indicator when paused */}
        {!isPlaying && !isBuffering && !playbackError && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Lire le média"
            className="absolute inset-0 m-auto w-20 h-20 rounded-full playon-btn-primary flex items-center justify-center shadow-2xl hover:scale-105 transition-transform duration-150 cursor-pointer z-10"
          >
            <Play className="w-9 h-9 fill-current ml-1" />
          </button>
        )}

        {/* Top Floating Overlay (fades out after 10s of inactivity) */}
        <div
          className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/90 via-black/55 to-transparent px-4 sm:px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-10 transition-opacity duration-500 ${overlayVisibilityClass}`}
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-[#F4F5F7] truncate">
                {trailerMode ? `Bande-annonce · ${media.title}` : media.title}
              </h2>
              <p className="text-xs text-[#D1D5DB]/85 truncate tabular-nums">
                {media.category} · {media.year} · {media.resolution} · {formatBytes(media.sizeBytes)}
                {offlineBlobUrl ? ' · Lecture coffre chiffré hors-ligne' : ''}
              </p>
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

              {canChangeTranscode && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab((t) => (t === 'quality' ? 'none' : 'quality'));
                    setControlsVisible(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'quality' || quality !== 'original' || vcodec !== 'auto' || acodec !== 'auto'
                      ? 'playon-btn-primary'
                      : 'bg-black/60 text-[#F4F5F7] border border-white/15 hover:bg-white/15'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {quality === 'original' ? 'Qualité / Transcodage' : quality.toUpperCase()}
                  </span>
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
                onClick={handleClosePlayer}
                aria-label="Fermer le lecteur"
                className="p-2 rounded-xl bg-black/60 border border-white/15 text-[#F4F5F7] hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Floating Overlay: Drawers + Timeline + Skip Back / Play-Pause / Skip Forward (fades out after 10s) */}
        <div
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 sm:px-6 pt-14 pb-5 transition-opacity duration-500 ${overlayVisibilityClass}`}
        >
          <div className="max-w-7xl mx-auto space-y-3">
            {/* Watch Party Drawer */}
            {canUseWatchParty && drawerTab === 'party' && (
              <div className="p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 space-y-4">
                {!watchParty ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                    <div className="space-y-2">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Créer une session de lecture simultanée
                      </p>
                      <p className="text-xs text-[#9AA3B2]">
                        Synchronise lecture, pause, vitesse et position avec un autre utilisateur sur le réseau local ou externe.
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={partyNameInput}
                          onChange={(e) => setPartyNameInput(e.target.value)}
                          placeholder="Votre pseudo"
                          className="w-36 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7]"
                        />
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
                          value={partyCodeInput}
                          onChange={(e) => setPartyCodeInput(e.target.value.toUpperCase())}
                          placeholder="Code (ex. LS-4821)"
                          className="flex-1 px-3 py-2 rounded-xl bg-[#090B10] border border-white/15 text-xs font-mono text-[#F4F5F7]"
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
                          Salon simultané{' '}
                          <span className="font-mono text-[#FB923C]">{watchParty.roomCode}</span> ·{' '}
                          {watchParty.participants.map((p) => p.name).join(', ')}
                        </p>
                        <p className="text-xs text-[#9AA3B2]">
                          Dernière synchro par {watchParty.updatedBy} · Toute pause/avance s’applique à tous les participants.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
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

            {/* Quality & CPU/GPU Transcode Drawer */}
            {canChangeTranscode && drawerTab === 'quality' && (
              <div className="p-4 rounded-2xl bg-[#11151E]/95 backdrop-blur-xl border border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#F4F5F7]">
                    Transcodage en temps réel (CPU / GPU) · Source : {media.codec} ({media.resolution})
                  </p>
                  <span className="text-xs font-mono text-[#FB923C]">
                    {quality === 'original'
                      ? 'Direct Play (Source)'
                      : `${quality.toUpperCase()} · ${vcodec.toUpperCase()} · ${acodec.toUpperCase()} · ${hwMode.toUpperCase()}`}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="pl-quality" className="block text-[11px] text-[#9AA3B2]">
                      Résolution / Profil
                    </label>
                    <select
                      id="pl-quality"
                      value={quality}
                      onChange={(e) => {
                        setTranscodeStartSec(mediaElRef.current?.currentTime || 0);
                        setQuality(e.target.value as TranscodeQuality);
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 focus:outline-none focus:border-[#FB923C] text-xs text-[#F4F5F7]"
                    >
                      {media.mediaKind === 'audio' ? (
                        <>
                          <option value="original">Original (Direct Play)</option>
                          <option value="audio-lossless">Audio Lossless (FLAC)</option>
                          <option value="audio-aac">Audio AAC (320 kbps)</option>
                          <option value="audio-ac3">Audio AC3 (448 kbps)</option>
                        </>
                      ) : (
                        <>
                          <option value="original">Original (Direct Play)</option>
                          <option value="4k">4K Ultra HD (2160p)</option>
                          <option value="2k">2K QHD (1440p)</option>
                          <option value="1080p">Full HD (1080p)</option>
                          <option value="720p">HD (720p)</option>
                        </>
                      )}
                    </select>
                  </div>

                  {media.mediaKind !== 'audio' && (
                    <div className="space-y-1">
                      <label htmlFor="pl-vcodec" className="block text-[11px] text-[#9AA3B2]">
                        Codec Vidéo
                      </label>
                      <select
                        id="pl-vcodec"
                        value={vcodec}
                        onChange={(e) => {
                          setTranscodeStartSec(mediaElRef.current?.currentTime || 0);
                          setVcodec(e.target.value as TranscodeVideoCodec);
                          if (quality === 'original') setQuality('1080p');
                        }}
                        className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 focus:outline-none focus:border-[#FB923C] text-xs text-[#F4F5F7]"
                      >
                        <option value="auto">Auto (H.264 universel)</option>
                        <option value="h264">H.264 / AVC</option>
                        <option value="h265">H.265 / HEVC</option>
                      </select>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label htmlFor="pl-acodec" className="block text-[11px] text-[#9AA3B2]">
                      Codec Audio
                    </label>
                    <select
                      id="pl-acodec"
                      value={acodec}
                      onChange={(e) => {
                        setTranscodeStartSec(mediaElRef.current?.currentTime || 0);
                        setAcodec(e.target.value as TranscodeAudioCodec);
                        if (quality === 'original' && media.mediaKind === 'audio') {
                          setQuality('audio-aac');
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 focus:outline-none focus:border-[#FB923C] text-xs text-[#F4F5F7]"
                    >
                      <option value="auto">Auto</option>
                      <option value="aac">AAC</option>
                      <option value="ac3">AC3 (Dolby Digital)</option>
                      <option value="lossless">Lossless (FLAC)</option>
                      <option value="opus">Opus</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="pl-hw" className="block text-[11px] text-[#9AA3B2]">
                      Moteur (CPU / GPU)
                    </label>
                    <select
                      id="pl-hw"
                      value={hwMode}
                      onChange={(e) => {
                        setTranscodeStartSec(mediaElRef.current?.currentTime || 0);
                        setHwMode(e.target.value as TranscodeHardwareMode);
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 focus:outline-none focus:border-[#FB923C] text-xs text-[#F4F5F7]"
                    >
                      <option value="auto">Auto (GPU prioritaire)</option>
                      <option value="gpu">GPU (NVENC / QSV / AMF)</option>
                      <option value="cpu">CPU (libx264 / libx265)</option>
                    </select>
                  </div>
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

            {/* Progress Bar */}
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] w-12">
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={duration || 1}
                step={0.1}
                value={currentTime}
                onChange={(e) => handleSeek(Number(e.target.value))}
                aria-label="Position de lecture"
                className="w-full accent-[#FB923C] cursor-pointer h-1.5"
              />
              <span className="text-xs font-mono tabular-nums text-[#D1D5DB] w-12 text-right">
                {formatDuration(duration)}
              </span>
            </div>

            {/* Bottom Transport Bar: Reculer · Pause/Play · Avancer + Volume/Speed/Fullscreen */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              {/* Left: Volume */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Activer le son' : 'Couper le son'}
                  className="p-2 rounded-lg text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/15 cursor-pointer"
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
                  className="w-20 accent-[#FB923C] cursor-pointer h-1"
                />
              </div>

              {/* Center: Reculer (-10s), Pause/Play, Avancer (+10s) */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleSkipBy(-SKIP_SECONDS)}
                  aria-label={`Reculer de ${SKIP_SECONDS} secondes`}
                  title={`Reculer (${SKIP_SECONDS}s)`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/10 hover:bg-white/20 text-[#F4F5F7] text-xs font-medium transition-colors cursor-pointer"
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
              </div>

              {/* Right: Speed, PiP, Fullscreen */}
              <div className="flex items-center gap-2">
                <div className="hidden sm:flex items-center gap-1 bg-black/50 p-1 rounded-xl border border-white/10">
                  {[0.75, 1, 1.25, 1.5].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => handleSpeedChange(rate)}
                      className={`px-2 py-1 text-xs font-mono tabular-nums rounded-lg cursor-pointer ${
                        playbackRate === rate
                          ? 'playon-btn-primary'
                          : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                      }`}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>

                {media.mediaKind !== 'audio' && (
                  <button
                    type="button"
                    onClick={handlePip}
                    title="Image dans l'image"
                    aria-label="Image dans l'image"
                    className="p-2 rounded-lg text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/15 cursor-pointer"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                )}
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
