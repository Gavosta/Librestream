import { useEffect, useState } from 'react';
import {
  Clock,
  Film,
  Music,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Square,
  Tv,
  Users,
} from 'lucide-react';
import type { AdminWatchPartyOverview } from '../types/media';

interface WatchPartyAdminPanelProps {
  overview: AdminWatchPartyOverview;
  authToken: string | null;
  loading: boolean;
  onRefresh: () => void;
}

export function formatElapsedClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function WatchPartyAdminPanel({
  overview,
  authToken,
  loading,
  onRefresh,
}: WatchPartyAdminPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [closingCode, setClosingCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleCloseRoom = async (roomCode: string) => {
    setClosingCode(roomCode);
    setErrorMsg('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/admin/watch-parties/${encodeURIComponent(roomCode)}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(body.error || 'Impossible de fermer le salon.');
      } else {
        onRefresh();
      }
    } catch {
      setErrorMsg('Erreur réseau lors de la fermeture du salon.');
    } finally {
      setClosingCode(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Active Watch Party Salons */}
      <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <Radio
                className={`w-5 h-5 ${
                  overview.activeRooms.length > 0 ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
                }`}
              />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Salons simultanés actifs
              </h2>
              <span
                className={`text-xs font-medium tabular-nums ${
                  overview.activeRooms.length > 0 ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
                }`}
              >
                {overview.activeRooms.length > 0
                  ? `· ${overview.activeRooms.length} actif${overview.activeRooms.length > 1 ? 's' : ''}`
                  : '· Aucun salon actif'}
              </span>
            </div>
            <p className="text-xs text-[#9AA3B2]">
              Suivez en direct les salons ouverts, leur durée, les participants et le film, la série ou la musique en cours.
            </p>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
        </div>

        {errorMsg && <p className="text-xs text-[#EF4444]">{errorMsg}</p>}

        {overview.activeRooms.length === 0 ? (
          <div className="p-6 rounded-xl bg-[#090B10] border border-white/[0.06] text-center space-y-1">
            <p className="text-sm font-medium text-[#F4F5F7]">
              Aucun salon simultané actif actuellement
            </p>
            <p className="text-xs text-[#9AA3B2]">
              Dès qu’un utilisateur lance un salon dans Diffusion TV, son nom, sa durée et le média écouté apparaîtront ici en temps réel.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {overview.activeRooms.map((room) => {
              const liveDurationSec = Math.max(
                room.durationSec,
                Math.round((nowMs - room.createdAt) / 1000)
              );
              const MediaIcon =
                room.seriesName ? Tv : room.mediaKind === 'audio' ? Music : Film;
              return (
                <article
                  key={room.roomCode}
                  className="bg-[#090B10] border border-[#22C55E]/30 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[#22C55E]">Actif</span>
                        <span className="text-[#6B7280]">·</span>
                        <span className="text-xs font-mono tabular-nums text-[#FDBA74]">
                          Code {room.roomCode.replace(/^LS-/, '')}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                        {room.roomName}
                      </h3>
                    </div>

                    <div className="text-right shrink-0 space-y-0.5">
                      <p className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-[#F4F5F7]">
                        <Clock className="w-3.5 h-3.5 text-[#FB923C]" />
                        <span>{formatElapsedClock(liveDurationSec)}</span>
                      </p>
                      <p className="text-[11px] text-[#9AA3B2]">Créé par {room.createdBy}</p>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#11151E] border border-white/[0.06] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <MediaIcon className="w-4 h-4 text-[#FB923C] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F4F5F7] truncate">
                          {room.mediaTitle}
                        </p>
                        <p className="text-[11px] text-[#9AA3B2] tabular-nums">
                          {room.status === 'playing' ? (
                            <span className="inline-flex items-center gap-1 text-[#22C55E]">
                              <Play className="w-3 h-3" /> En lecture
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#FDBA74]">
                              <Pause className="w-3 h-3" /> En pause
                            </span>
                          )}{' '}
                          · Position {formatElapsedClock(room.positionSec)} · Enchaîner épisodes :{' '}
                          {room.autoPlayNextEpisode ? 'Oui' : 'Non'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    <div className="flex items-center gap-1.5 text-[#9AA3B2] min-w-0">
                      <Users className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                      <span className="truncate">
                        {room.participants.length} participant
                        {room.participants.length > 1 ? 's' : ''} :{' '}
                        <strong className="text-[#F4F5F7]">
                          {room.participants.map((p) => p.name).join(', ')}
                        </strong>
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={closingCode === room.roomCode}
                      onClick={() => handleCloseRoom(room.roomCode)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#EF4444] hover:border-[#EF4444]/50 cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <Square className="w-3 h-3" />
                      <span>{closingCode === room.roomCode ? 'Fermeture...' : 'Fermer'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Watch Party History */}
      <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Historique des salons simultanés
            </h2>
            <p className="text-xs text-[#9AA3B2]">
              Archive des sessions passées et en cours avec durée totale et liste des médias regardés ou écoutés.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#9AA3B2]">
            {overview.history.length} session{overview.history.length > 1 ? 's' : ''}
          </span>
        </div>

        {overview.history.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#9AA3B2]">
            Aucun salon enregistré dans l’historique pour le moment.
          </p>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto border border-white/[0.06] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#090B10] border-b border-white/[0.08] text-[#9AA3B2]">
                    <th className="py-2.5 px-3.5 font-medium">Salon &amp; Code</th>
                    <th className="py-2.5 px-3.5 font-medium">Début</th>
                    <th className="py-2.5 px-3.5 font-medium">Durée</th>
                    <th className="py-2.5 px-3.5 font-medium">Participants</th>
                    <th className="py-2.5 px-3.5 font-medium">Médias regardés / écoutés</th>
                    <th className="py-2.5 px-3.5 font-medium text-right">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {overview.history.map((entry) => {
                    const liveDuration =
                      entry.status === 'active'
                        ? Math.max(entry.durationSec, Math.round((nowMs - entry.startedAt) / 1000))
                        : entry.durationSec;
                    return (
                      <tr key={entry.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-3.5 align-top">
                          <p className="font-medium text-[#F4F5F7]">{entry.roomName}</p>
                          <p className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                            Code {entry.roomCode.replace(/^LS-/, '')} · {entry.createdBy}
                          </p>
                        </td>
                        <td className="py-3 px-3.5 align-top font-mono tabular-nums text-[#9AA3B2] whitespace-nowrap">
                          {formatDateTime(entry.startedAt)}
                        </td>
                        <td className="py-3 px-3.5 align-top font-mono tabular-nums text-[#F4F5F7] whitespace-nowrap">
                          {formatElapsedClock(liveDuration)}
                        </td>
                        <td className="py-3 px-3.5 align-top text-[#D1D5DB]">
                          {entry.participants.join(', ') || entry.createdBy}
                        </td>
                        <td className="py-3 px-3.5 align-top text-[#D1D5DB]">
                          {entry.mediaTitles.length > 0 ? (
                            <ul className="space-y-0.5">
                              {entry.mediaTitles.map((title, idx) => (
                                <li key={`${entry.id}-${idx}`} className="truncate max-w-xs">
                                  · {title}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-[#6B7280]">Aucun média</span>
                          )}
                        </td>
                        <td className="py-3 px-3.5 align-top text-right whitespace-nowrap">
                          <span
                            className={`font-medium ${
                              entry.status === 'active' ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
                            }`}
                          >
                            {entry.status === 'active' ? 'Actif' : 'Terminé'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-3">
              {overview.history.map((entry) => {
                const liveDuration =
                  entry.status === 'active'
                    ? Math.max(entry.durationSec, Math.round((nowMs - entry.startedAt) / 1000))
                    : entry.durationSec;
                return (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#F4F5F7] truncate">{entry.roomName}</span>
                      <span
                        className={`font-medium shrink-0 ${
                          entry.status === 'active' ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
                        }`}
                      >
                        {entry.status === 'active' ? 'Actif' : 'Terminé'}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono tabular-nums text-[#9AA3B2]">
                      Code {entry.roomCode.replace(/^LS-/, '')} · {formatDateTime(entry.startedAt)} ·{' '}
                      {formatElapsedClock(liveDuration)}
                    </p>
                    <p className="text-[11px] text-[#9AA3B2]">
                      Participants :{' '}
                      <span className="text-[#F4F5F7]">
                        {entry.participants.join(', ') || entry.createdBy}
                      </span>
                    </p>
                    {entry.mediaTitles.length > 0 && (
                      <div className="pt-1 border-t border-white/[0.06] space-y-0.5 text-[11px] text-[#D1D5DB]">
                        {entry.mediaTitles.map((title, idx) => (
                          <p key={`${entry.id}-m-${idx}`} className="truncate">
                            · {title}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
