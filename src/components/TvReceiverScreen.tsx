import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  Pause,
  Play,
  Sparkles,
  Tv,
} from 'lucide-react';
import { PlayOnWordmark } from './PlayOnBrand';
import type {
  CastSessionState,
  MediaItem,
  UpdateStatus,
  WatchProgressEntry,
} from '../types/media';
import {
  formatDuration,
  getClientDeviceMeta,
  saveWatchProgress,
} from '../utils/format';

interface TvReceiverScreenProps {
  catalog: MediaItem[];
  updateStatus?: UpdateStatus | null;
  activeProfileId?: string;
  authToken?: string | null;
  disableHistory?: boolean;
  onOpenUpdates?: () => void;
  onProgressUpdated?: (entry: WatchProgressEntry) => void;
  onExitTvMode: () => void;
}

export function TvReceiverScreen({
  catalog,
  updateStatus,
  activeProfileId = 'default',
  authToken = null,
  disableHistory = false,
  onOpenUpdates,
  onProgressUpdated,
  onExitTvMode,
}: TvReceiverScreenProps) {
  const [session, setSession] = useState<CastSessionState | null>(null);
  const [localMedia, setLocalMedia] = useState<MediaItem | null>(null);
  const [streamTicket, setStreamTicket] = useState<string | null>(null);
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);
  const [playbackError, setPlaybackError] = useState('');
  const [connected, setConnected] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastTvSyncRef = useRef<number>(0);

  useEffect(() => {
    setFallbackLevel(0);
    setPlaybackError('');
    setStreamTicket(null);
    if (!localMedia || !authToken) return;

    let active = true;
    const device = getClientDeviceMeta();
    fetch(`/api/media/${encodeURIComponent(localMedia.id)}/stream-ticket`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'x-device-id': device.deviceId,
        'x-device-name': device.deviceName,
      },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ticket?: string } | null) => {
        if (active && data?.ticket) {
          setStreamTicket(data.ticket);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [localMedia?.id, authToken]);

  const syncTvProgress = (
    mediaItem: MediaItem,
    posSec: number,
    durSec: number,
    force = false
  ) => {
    if (disableHistory || posSec < 1) return;
    const entry = saveWatchProgress(
      mediaItem.id,
      posSec,
      false,
      durSec,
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
          durationSec: Math.floor(durSec || mediaItem.durationSec || 0),
        }),
      }).catch(() => {});
    }
  };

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
          positionSec: Math.floor(el?.currentTime || 0),
          durationSec: Math.floor(el?.duration || localMedia.durationSec || 0),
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
  }, [localMedia?.id, activeProfileId, authToken]);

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
              const found = catalog.find((item) => item.id === next.mediaId) || null;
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
  }, [catalog]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !session) return;
    el.volume = session.volume;
    el.muted = session.muted;

    if (Math.abs(el.currentTime - session.positionSec) > 2.5) {
      el.currentTime = session.positionSec;
    }

    if (session.status === 'playing' && el.paused) {
      el.play().catch(() => {});
    } else if (session.status === 'paused' && !el.paused) {
      el.pause();
    }
  }, [session]);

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

  if (localMedia) {
    const params = new URLSearchParams();
    if (streamTicket) params.set('ticket', streamTicket);
    if (fallbackLevel >= 1) {
      params.set('quality', '1080p');
      params.set('vcodec', 'h264');
      params.set('acodec', 'aac');
    }
    if (fallbackLevel >= 2) {
      params.set('hw', 'cpu');
    }
    const qs = params.toString();
    const streamSrc = qs
      ? `/api/stream/${encodeURIComponent(localMedia.id)}?${qs}`
      : `/api/stream/${encodeURIComponent(localMedia.id)}`;

    return (
      <div className="min-h-screen bg-black text-[#F4F5F7] flex flex-col pt-[env(safe-area-inset-top)]">
        <div className="flex items-center justify-between px-8 py-4 bg-[#090B10]/90 border-b border-white/10">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setLocalMedia(null)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#171C28] text-sm font-medium text-[#F4F5F7] focus-visible:ring-2 focus-visible:ring-[#FB923C] focus:outline-none cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Catalogue TV</span>
            </button>
            <div>
              <h1 className="text-lg font-semibold">{localMedia.title}</h1>
              <p className="text-xs text-[#9AA3B2]">
                {localMedia.category} · {localMedia.resolution} · {localMedia.codec}
              </p>
            </div>
          </div>

          {session && (
            <div className="text-right">
              <p className="text-xs text-[#9AA3B2]">Code télécommande</p>
              <p className="text-lg font-mono tabular-nums playon-text-gradient">
                {session.code}
              </p>
            </div>
          )}
        </div>

        <div className="relative flex-1 flex items-center justify-center bg-black p-4">
          <video
            ref={videoRef}
            src={streamSrc}
            poster={localMedia.backdropUrl || localMedia.posterUrl || undefined}
            controls
            autoPlay
            playsInline
            preload="metadata"
            onLoadedMetadata={() => {
              const el = videoRef.current;
              if (!el) return;
              el.muted = false;
              el.volume = 1;
              setPlaybackError('');
              el.play().catch(() => {});
            }}
            onLoadedData={() => {
              const el = videoRef.current;
              if (
                el &&
                localMedia.mediaKind !== 'audio' &&
                el.videoWidth === 0 &&
                fallbackLevel < 2
              ) {
                setFallbackLevel(2);
              }
            }}
            onError={() => {
              if (fallbackLevel === 0) {
                setFallbackLevel(1);
              } else if (fallbackLevel === 1) {
                setFallbackLevel(2);
              } else {
                setPlaybackError(
                  'Flux vidéo incompatible sur cet appareil TV. Vérifiez FFmpeg sur le PC Hôte.'
                );
              }
            }}
            onTimeUpdate={() => {
              const el = videoRef.current;
              if (el)
                syncTvProgress(
                  localMedia,
                  el.currentTime,
                  el.duration || localMedia.durationSec || 0,
                  false
                );
            }}
            onPause={() => {
              const el = videoRef.current;
              if (el)
                syncTvProgress(
                  localMedia,
                  el.currentTime,
                  el.duration || localMedia.durationSec || 0,
                  true
                );
            }}
            className="w-full max-h-[82vh] rounded-xl"
          />

          {playbackError && (
            <div className="absolute inset-x-0 bottom-10 mx-auto max-w-md p-4 rounded-2xl bg-[#11151E]/95 border border-[#EF4444]/40 text-center space-y-2">
              <AlertTriangle className="w-6 h-6 text-[#EF4444] mx-auto" />
              <p className="text-xs text-[#F4F5F7]">{playbackError}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#090B10] text-[#F4F5F7] px-8 py-10 md:px-14 pt-[max(2.5rem,env(safe-area-inset-top))]">
      <div className="max-w-6xl mx-auto space-y-10">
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
                    : `v${updateStatus?.currentVersion || '1.1.3'}`}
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

        {/* D-Pad Navigable Media Grid */}
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Sélectionner un média avec la télécommande</h2>
          {catalog.length === 0 ? (
            <div className="rounded-2xl bg-[#11151E] border border-white/10 p-10 text-center text-sm text-[#9AA3B2]">
              Aucun média disponible pour le moment. Ajoutez et synchronisez vos dossiers depuis l’onglet Admin du serveur Hôte.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {catalog.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLocalMedia(item)}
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
                    <p className="text-xs text-[#9AA3B2] tabular-nums">
                      {item.sourceLabel || 'Hôte Windows'} · {item.category} · {item.resolution} ·{' '}
                      {formatDuration(item.durationSec)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
