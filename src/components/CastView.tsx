import { useState, type FormEvent } from 'react';
import {
  Cast,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  Tv,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CastSessionState,
  MediaItem,
  NetworkStatus,
  WatchPartyState,
} from '../types/media';
import { formatDuration } from '../utils/format';

interface CastViewProps {
  catalog: MediaItem[];
  network: NetworkStatus | null;
  pairedSession: CastSessionState | null;
  activeCastCode: string;
  watchParty: WatchPartyState | null;
  onJoinSession: (code: string) => Promise<void>;
  onSendCommand: (
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => Promise<void>;
  onOpenTvMode: () => void;
  onCreateWatchParty: (userName: string, mediaId: string) => Promise<void>;
  onJoinWatchParty: (roomCode: string, userName: string) => Promise<void>;
  onOpenMedia: (item: MediaItem) => void;
}

export function CastView({
  catalog,
  network,
  pairedSession,
  activeCastCode,
  watchParty,
  onJoinSession,
  onSendCommand,
  onOpenTvMode,
  onCreateWatchParty,
  onJoinWatchParty,
  onOpenMedia,
}: CastViewProps) {
  const [codeInput, setCodeInput] = useState(activeCastCode || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [chromecastMsg, setChromecastMsg] = useState('');

  const [partyUser, setPartyUser] = useState('Hôte');
  const [partyCodeInput, setPartyCodeInput] = useState('');
  const [partyMediaId, setPartyMediaId] = useState(catalog[0]?.id || '');
  const [partyError, setPartyError] = useState('');

  const tvUrl = `${network?.lanUrls[0] || window.location.origin}/?mode=tv`;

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
    const targetId = partyMediaId || catalog[0]?.id;
    if (!targetId) return;
    try {
      await onCreateWatchParty(partyUser.trim() || 'Hôte', targetId);
      const item = catalog.find((c) => c.id === targetId);
      if (item) onOpenMedia(item);
    } catch {
      setPartyError('Impossible de créer la session.');
    }
  };

  const handleJoinPartyForm = async (e: FormEvent) => {
    e.preventDefault();
    setPartyError('');
    try {
      await onJoinWatchParty(partyCodeInput.trim().toUpperCase(), partyUser.trim() || 'Invité');
      const targetId = watchParty?.mediaId || catalog[0]?.id;
      const item = catalog.find((c) => c.id === targetId);
      if (item) onOpenMedia(item);
    } catch {
      setPartyError('Salon introuvable.');
    }
  };

  const activeMedia = pairedSession?.mediaId
    ? catalog.find((item) => item.id === pairedSession.mediaId) || null
    : null;

  return (
    <div className="space-y-10">
      <section className="space-y-2 max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight text-[#F4F5F7]">
          Diffusion TV, Fire TV Stick &amp; Lecture Simultanée
        </h1>
        <p className="text-sm text-[#9AA3B2] leading-relaxed">
          Diffusez vos médias locaux sur Fire TV Stick, Android TV ou Google Cast, ou regardez un film en synchronisation temps réel avec un autre utilisateur.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Left: Pair & Remote Control */}
        <div className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 space-y-6">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Télécommande &amp; Jumelage Récepteur TV
            </h2>
            <p className="text-xs text-[#9AA3B2]">
              Ouvrez <code className="font-mono text-[#F4F5F7]">{tvUrl}</code> sur votre Fire TV Stick ou téléviseur, puis entrez le code affiché.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
              placeholder="Code à 6 chiffres"
              className="flex-1 min-w-[180px] px-4 py-2.5 rounded-lg bg-[#0B0D12] border border-white/15 font-mono tabular-nums text-sm text-[#F4F5F7] focus:outline-none focus:border-[#E5A93C]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={handleConnect}
              className="px-5 py-2.5 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-sm font-semibold hover:bg-[#F0B952] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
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

              <div className="p-4 rounded-lg bg-[#0B0D12] border border-white/[0.06] space-y-3">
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
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] text-xs text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] text-xs text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>+5s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendCommand('mute', { muted: !pairedSession.muted })}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] text-xs text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] text-xs text-[#EF4444] hover:bg-white/10 cursor-pointer"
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
                <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-lg overflow-hidden">
                  {catalog.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#0B0D12]/70 hover:bg-[#181D29] transition-colors"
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
                        className="px-3 py-1.5 rounded-md bg-[#181D29] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#E5A93C] hover:text-[#E5A93C] whitespace-nowrap shrink-0 cursor-pointer"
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
          <div className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-[#E5A93C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Lecture simultanée à plusieurs (Watch Party)
              </h2>
            </div>
            <p className="text-sm text-[#9AA3B2] leading-relaxed">
              Regardez un film, une série ou écoutez un album en même temps qu’un autre utilisateur. Chaque action (lecture, pause, avance) reste synchronisée.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={partyUser}
                onChange={(e) => setPartyUser(e.target.value)}
                placeholder="Votre pseudo"
                className="px-3 py-2 rounded-lg bg-[#0B0D12] border border-white/10 text-xs text-[#F4F5F7]"
              />
              <select
                value={partyMediaId}
                onChange={(e) => setPartyMediaId(e.target.value)}
                aria-label="Média pour le salon"
                className="px-3 py-2 rounded-lg bg-[#0B0D12] border border-white/10 text-xs text-[#F4F5F7]"
              >
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleStartWatchParty}
                className="px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer"
              >
                Créer un salon simultané
              </button>

              <form onSubmit={handleJoinPartyForm} className="flex items-center gap-2">
                <input
                  type="text"
                  value={partyCodeInput}
                  onChange={(e) => setPartyCodeInput(e.target.value.toUpperCase())}
                  placeholder="Code LS-XXXX"
                  className="w-28 px-3 py-2 rounded-lg bg-[#0B0D12] border border-white/10 text-xs font-mono text-[#F4F5F7]"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-lg bg-[#181D29] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#E5A93C] cursor-pointer"
                >
                  Rejoindre
                </button>
              </form>
            </div>
            {partyError && <p className="text-xs text-[#EF4444]">{partyError}</p>}
          </div>

          <div className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Tv className="w-5 h-5 text-[#E5A93C]" />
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
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-sm font-semibold hover:bg-[#F0B952] cursor-pointer"
              >
                <Tv className="w-4 h-4" />
                <span>Passer cet écran en Mode TV</span>
              </button>
              <a
                href="/?mode=tv"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#181D29] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:bg-white/10"
              >
                <span>Nouvel onglet</span>
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          </div>

          <div className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Cast className="w-5 h-5 text-[#E5A93C]" />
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
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#181D29] border border-white/10 text-sm font-medium text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
            >
              <Cast className="w-4 h-4" />
              <span>Rechercher un appareil Chromecast</span>
            </button>
            {chromecastMsg && <p className="text-xs text-[#E5A93C]">{chromecastMsg}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
