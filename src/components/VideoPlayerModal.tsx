import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Cast,
  Check,
  Copy,
  Download,
  Film,
  Lock,
  Maximize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Send,
  Tv,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MediaItem, WatchPartyState } from '../types/media';
import { formatBytes, formatDuration, getSavedProgress, saveWatchProgress } from '../utils/format';
import { createVaultPlaybackUrl, downloadMediaToVault } from '../utils/offlineVault';

interface VideoPlayerModalProps {
  media: MediaItem | null;
  initialTrailerMode?: boolean;
  disableHistory: boolean;
  isDownloadedOffline: boolean;
  authToken: string | null;
  streamTicket: string | null;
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
  authToken,
  streamTicket,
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
  const isApplyingRemoteSync = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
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

  const [drawerTab, setDrawerTab] = useState<'none' | 'cast' | 'party'>('none');
  const [pairCodeInput, setPairCodeInput] = useState(activeCastCode || '');
  const [castFeedback, setCastFeedback] = useState('');
  const [castBusy, setCastBusy] = useState(false);

  const [partyNameInput, setPartyNameInput] = useState(watchPartyUserName || 'Spectateur');
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [partyError, setPartyError] = useState('');
  const [partyCopied, setPartyCopied] = useState(false);
  const [chatText, setChatText] = useState('');

  useEffect(() => {
    setTrailerMode(initialTrailerMode);
    setTrailerTicket(null);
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

  useEffect(() => {
    if (!media) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (
        e.key === ' ' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media]);

  if (!media) return null;

  const baseStreamUrl = streamTicket
    ? `/api/stream/${encodeURIComponent(media.id)}?ticket=${encodeURIComponent(streamTicket)}`
    : `/api/stream/${encodeURIComponent(media.id)}`;

  const resolvedTrailerUrl =
    media.trailerUrl && media.trailerUrl.startsWith('/api/stream/') && trailerTicket
      ? `${media.trailerUrl.split('?')[0]}?ticket=${encodeURIComponent(trailerTicket)}`
      : media.trailerUrl;

  const streamUrl =
    trailerMode && resolvedTrailerUrl
      ? resolvedTrailerUrl
      : offlineBlobUrl || baseStreamUrl;

  const emitPartySync = (patch: {
    status?: 'playing' | 'paused';
    positionSec?: number;
    playbackRate?: number;
  }) => {
    if (!watchParty || isApplyingRemoteSync.current || trailerMode) return;
    onSyncWatchParty(patch).catch(() => {});
  };

  const togglePlay = () => {
    const el = mediaElRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      emitPartySync({ status: 'playing', positionSec: el.currentTime });
    } else {
      el.pause();
      emitPartySync({ status: 'paused', positionSec: el.currentTime });
    }
  };

  const handleLoadedMetadata = () => {
    const el = mediaElRef.current;
    if (!el) return;
    setDuration(el.duration || media.durationSec || 0);
    if (!disableHistory && !trailerMode && !watchParty) {
      const saved = getSavedProgress(media.id);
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
    if (!trailerMode) {
      saveWatchProgress(media.id, el.currentTime, disableHistory);
    }
  };

  const handleSeek = (val: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    el.currentTime = val;
    setCurrentTime(val);
    emitPartySync({ positionSec: val });
  };

  const handleVolumeChange = (val: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    el.volume = val;
    el.muted = val === 0;
    setVolume(val);
    setMuted(val === 0);
  };

  const toggleMute = () => {
    const el = mediaElRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };

  const handleSpeedChange = (rate: number) => {
    const el = mediaElRef.current;
    if (!el) return;
    el.playbackRate = rate;
    setPlaybackRate(rate);
    emitPartySync({ playbackRate: rate });
  };

  const handlePip = async () => {
    const el = mediaElRef.current;
    if (!el || !document.pictureInPictureEnabled || media.mediaKind === 'audio') return;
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

  const handleFullscreen = async () => {
    const target = containerRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await target.requestFullscreen();
      }
    } catch {
      // Ignore
    }
  };

  const handleSaveOffline = async () => {
    setOfflineDownloading(0);
    setOfflineMessage('');
    try {
      await downloadMediaToVault(media, (pct) => setOfflineDownloading(pct), {
        authToken,
        streamTicket,
      });
      await onVaultChanged();
      setOfflineMessage('Chiffré dans le coffre LibreStream (lisible uniquement dans cette application).');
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-3 md:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Lecteur : ${media.title}`}
    >
      <div
        ref={containerRef}
        className="w-full max-w-5xl bg-[#12161F] border border-white/10 rounded-xl overflow-hidden flex flex-col my-auto"
      >
        {/* Top Player Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#F4F5F7] truncate">
              {trailerMode ? `Bande-annonce · ${media.title}` : media.title}
            </h2>
            <p className="text-xs text-[#9AA3B2] truncate">
              {media.category} · {media.year} · {media.resolution} · {formatBytes(media.sizeBytes)}
              {offlineBlobUrl ? ' · Lecture coffre chiffré hors-ligne' : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {media.trailerUrl && (
              <button
                type="button"
                onClick={() => setTrailerMode((v) => !v)}
                className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  trailerMode
                    ? 'bg-[#E5A93C] text-[#0B0D12]'
                    : 'bg-[#181D29] text-[#F4F5F7] border border-white/[0.08] hover:bg-white/10'
                }`}
              >
                {trailerMode ? 'Voir le média complet' : 'Bande-annonce'}
              </button>
            )}

            <button
              type="button"
              disabled={offlineDownloading !== null}
              onClick={handleSaveOffline}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] border border-white/[0.08] text-xs font-medium text-[#F4F5F7] hover:border-[#E5A93C] transition-colors cursor-pointer disabled:opacity-50"
            >
              {isDownloadedOffline ? (
                <Lock className="w-3.5 h-3.5 text-[#22C55E]" />
              ) : (
                <Download className="w-3.5 h-3.5 text-[#E5A93C]" />
              )}
              <span>
                {offlineDownloading !== null
                  ? `Chiffrement ${offlineDownloading}%`
                  : isDownloadedOffline
                    ? 'Dans le coffre App'
                    : 'Télécharger (App)'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerTab((t) => (t === 'party' ? 'none' : 'party'))}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                drawerTab === 'party' || watchParty
                  ? 'bg-[#E5A93C] text-[#0B0D12]'
                  : 'bg-[#181D29] text-[#F4F5F7] border border-white/[0.08] hover:bg-white/10'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>
                {watchParty
                  ? `Simultané (${watchParty.participants.length})`
                  : 'Lecture simultanée'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerTab((t) => (t === 'cast' ? 'none' : 'cast'))}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                drawerTab === 'cast'
                  ? 'bg-[#E5A93C] text-[#0B0D12]'
                  : 'bg-[#181D29] text-[#F4F5F7] border border-white/[0.08] hover:bg-white/10'
              }`}
            >
              <Cast className="w-3.5 h-3.5" />
              <span>Cast / TV</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer le lecteur"
              className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Video or Audio Viewport */}
        <div className="relative bg-black aspect-video w-full flex items-center justify-center">
          {media.mediaKind === 'audio' && !trailerMode ? (
            <div className="relative w-full h-full flex flex-col items-center justify-center gap-4 p-6 bg-gradient-to-br from-[#181D29] to-[#0B0D12]">
              {media.posterUrl ? (
                <img
                  src={media.posterUrl}
                  alt={media.title}
                  referrerPolicy="no-referrer"
                  className="w-44 h-44 rounded-xl object-cover border border-white/10 shadow-xl"
                />
              ) : (
                <div className="w-36 h-36 rounded-xl bg-[#12161F] border border-white/10 flex items-center justify-center">
                  <Music className="w-12 h-12 text-[#E5A93C]" />
                </div>
              )}
              <div className="text-center space-y-1">
                <p className="text-lg font-semibold text-[#F4F5F7]">{media.title}</p>
                <p className="text-xs text-[#9AA3B2]">
                  {media.artistName || media.subtitle}
                </p>
              </div>
              <video
                ref={mediaElRef}
                src={streamUrl}
                className="sr-only"
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
              />
            </div>
          ) : (
            <video
              ref={mediaElRef}
              src={streamUrl}
              poster={media.posterUrl || undefined}
              className="w-full h-full object-contain"
              playsInline
              onClick={togglePlay}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
            />
          )}

          {!isPlaying && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="Lire le média"
              className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-[#E5A93C] text-[#0B0D12] flex items-center justify-center shadow-lg hover:bg-[#F0B952] transition-transform duration-150 hover:scale-105 cursor-pointer"
            >
              <Play className="w-7 h-7 fill-current ml-0.5" />
            </button>
          )}
        </div>

        {/* Watch Party Drawer (Lecture simultanee multi-utilisateurs) */}
        {drawerTab === 'party' && (
          <div className="px-5 py-4 bg-[#181D29] border-t border-white/[0.08] space-y-4">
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
                      className="w-36 px-3 py-2 rounded-lg bg-[#0B0D12] border border-white/15 text-xs text-[#F4F5F7]"
                    />
                    <button
                      type="button"
                      onClick={handleCreateParty}
                      className="px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer"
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
                      className="flex-1 px-3 py-2 rounded-lg bg-[#0B0D12] border border-white/15 text-xs font-mono text-[#F4F5F7]"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-[#0B0D12] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#E5A93C] cursor-pointer"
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
                      <span className="font-mono text-[#E5A93C]">{watchParty.roomCode}</span> ·{' '}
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
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B0D12] border border-white/10 text-xs text-[#F4F5F7] cursor-pointer"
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
                      className="px-3 py-1.5 rounded-lg bg-[#0B0D12] text-xs text-[#EF4444] cursor-pointer"
                    >
                      Quitter
                    </button>
                  </div>
                </div>

                {/* Ephemeral live chat */}
                <div className="bg-[#0B0D12] border border-white/[0.06] rounded-lg p-3 space-y-2">
                  <div className="max-h-24 overflow-y-auto space-y-1 text-xs">
                    {watchParty.messages.length === 0 ? (
                      <p className="text-[#6B7280]">
                        Discussion éphémère en mémoire uniquement (aucun message sauvegardé sur disque).
                      </p>
                    ) : (
                      watchParty.messages.map((m) => (
                        <p key={m.id} className="text-[#D1D5DB]">
                          <span className="font-semibold text-[#E5A93C]">{m.author} :</span>{' '}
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
                      className="flex-1 px-3 py-1.5 rounded bg-[#12161F] border border-white/10 text-xs text-[#F4F5F7]"
                    />
                    <button
                      type="submit"
                      aria-label="Envoyer"
                      className="p-2 rounded bg-[#E5A93C] text-[#0B0D12] cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Cast / Fire TV Drawer */}
        {drawerTab === 'cast' && (
          <div className="px-5 py-4 bg-[#181D29] border-t border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium text-[#F4F5F7]">
                <Tv className="w-4 h-4 text-[#E5A93C]" />
                <span>Diffusion Google Cast &amp; Amazon Fire TV Stick</span>
              </div>
              <p className="text-xs text-[#9AA3B2]">
                Saisissez le code à 6 chiffres affiché sur l’écran TV (<code className="font-mono text-[#F4F5F7]">/?mode=tv</code>).
              </p>
              {castFeedback && <p className="text-xs text-[#E5A93C] pt-1">{castFeedback}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={pairCodeInput}
                onChange={(e) => setPairCodeInput(e.target.value.replace(/\D/g, ''))}
                placeholder="Code 6 chiffres"
                className="w-36 px-3 py-2 rounded-lg bg-[#0B0D12] border border-white/15 text-sm font-mono tabular-nums text-[#F4F5F7]"
              />
              <button
                type="button"
                disabled={castBusy}
                onClick={submitCastPairing}
                className="px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer disabled:opacity-50"
              >
                {castBusy ? 'Connexion...' : 'Envoyer sur TV'}
              </button>
            </div>
          </div>
        )}

        {/* Transport Controls */}
        <div className="px-5 py-3.5 bg-[#12161F] border-t border-white/[0.08] space-y-2.5">
          {offlineMessage && (
            <p className="text-xs text-[#22C55E] flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>{offlineMessage}</span>
            </p>
          )}

          <div className="flex items-center gap-3">
            <span className="text-xs font-mono tabular-nums text-[#9AA3B2] w-12">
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
              className="w-full accent-[#E5A93C] cursor-pointer h-1.5"
            />
            <span className="text-xs font-mono tabular-nums text-[#9AA3B2] w-12 text-right">
              {formatDuration(duration)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Lecture'}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#181D29] hover:bg-white/10 text-xs font-medium text-[#F4F5F7] cursor-pointer"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                <span>{isPlaying ? 'Pause' : 'Lecture'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Activer le son' : 'Couper le son'}
                  className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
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
                  className="w-20 accent-[#E5A93C] cursor-pointer h-1"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 bg-[#0B0D12] p-1 rounded-lg border border-white/[0.06]">
                {[0.75, 1, 1.25, 1.5].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => handleSpeedChange(rate)}
                    className={`px-2 py-1 text-xs font-mono tabular-nums rounded cursor-pointer ${
                      playbackRate === rate
                        ? 'bg-[#E5A93C] text-[#0B0D12] font-semibold'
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
                  className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={handleFullscreen}
                title="Plein écran"
                aria-label="Plein écran"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
              >
                <Maximize2 className="w-4 h-4" />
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
  );
}
