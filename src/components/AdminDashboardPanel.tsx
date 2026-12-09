import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownCircle,
  ArrowUpCircle,
  Clock,
  Monitor,
  Play,
  RefreshCw,
  Smartphone,
  Tv,
  Users,
} from 'lucide-react';
import type { AdminDashboardStats, DeviceType } from '../types/media';
import { formatBytes } from '../utils/format';

interface AdminDashboardPanelProps {
  authToken: string | null;
}

function formatThroughputRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 Ko/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} o/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} Ko/s`;
  if (bytesPerSec < 1024 * 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} Mo/s`;
  return `${(bytesPerSec / (1024 * 1024 * 1024)).toFixed(2)} Go/s`;
}

function formatMbps(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0.00 Mbps';
  const mbps = (bytesPerSec * 8) / 1_000_000;
  return `${mbps >= 10 ? mbps.toFixed(1) : mbps.toFixed(2)} Mbps`;
}

function formatUptimeHours(uptimeSeconds: number): string {
  const safeSec = Math.max(0, Math.floor(uptimeSeconds));
  const totalHours = safeSec / 3600;
  const wholeHours = Math.floor(totalHours);
  const mins = Math.floor((safeSec % 3600) / 60);
  if (wholeHours >= 1) {
    return `${wholeHours} h ${String(mins).padStart(2, '0')} min`;
  }
  return `${totalHours.toFixed(2)} h (${mins} min)`;
}

function formatRestartClockHour(startedAt: number): string {
  if (!startedAt) return '—';
  const d = new Date(startedAt);
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${hours}h${mins} · ${day}/${month}/${d.getFullYear()}`;
}

function DeviceIcon({ type }: { type: DeviceType }) {
  if (type === 'tv') return <Tv className="w-3.5 h-3.5 text-[#FB923C]" />;
  if (type === 'android' || type === 'ios') {
    return <Smartphone className="w-3.5 h-3.5 text-[#FB923C]" />;
  }
  return <Monitor className="w-3.5 h-3.5 text-[#FB923C]" />;
}

export function AdminDashboardPanel({ authToken }: AdminDashboardPanelProps) {
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchStats = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/dashboard', { headers });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        setError(errJson.error || 'Impossible de charger les métriques du serveur.');
        return;
      }
      const data = (await res.json()) as AdminDashboardStats;
      setStats(data);
      setError('');
    } catch {
      setError('Erreur réseau lors de la récupération du tableau de bord.');
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchStats();
    const timer = window.setInterval(() => {
      void fetchStats();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [fetchStats]);

  const maxSampleBps = useMemo(() => {
    if (!stats || stats.samples.length === 0) return 1024;
    let peak = 1024;
    for (const s of stats.samples) {
      if (s.downloadBytesPerSec > peak) peak = s.downloadBytesPerSec;
      if (s.uploadBytesPerSec > peak) peak = s.uploadBytesPerSec;
    }
    return peak;
  }, [stats]);

  if (loading && !stats) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-32 rounded-2xl bg-[#11151E] border border-white/[0.08] animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (error && !stats) {
    return (
      <div className="rounded-2xl bg-[#11151E] border border-[#EF4444]/35 p-6 text-sm text-[#FCA5A5] flex items-center justify-between gap-4">
        <span>{error}</span>
        <button
          type="button"
          onClick={() => void fetchStats()}
          className="px-3.5 py-2 rounded-xl bg-[#171C28] text-xs text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer"
        >
          Réessayer
        </button>
      </div>
    );
  }

  const samples = stats?.samples || [];

  return (
    <div className="space-y-6">
      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Débit Download */}
        <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#9AA3B2]">Débit Download</span>
            <span className="p-2 rounded-xl bg-[#22C55E]/15 text-[#22C55E]">
              <ArrowDownCircle className="w-4 h-4" />
            </span>
          </div>
          <div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
              {formatThroughputRate(stats?.downloadBytesPerSec || 0)}
            </p>
            <p className="text-xs font-mono tabular-nums text-[#22C55E] mt-0.5">
              {formatMbps(stats?.downloadBytesPerSec || 0)}
            </p>
          </div>
          <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA3B2] font-mono tabular-nums">
            <span>Pic : {formatThroughputRate(stats?.peakDownloadBytesPerSec || 0)}</span>
            <span>Total : {formatBytes(stats?.totalDownloadBytes || 0)}</span>
          </div>
        </div>

        {/* Débit Upload */}
        <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#9AA3B2]">Débit Upload</span>
            <span className="p-2 rounded-xl bg-[#38BDF8]/15 text-[#38BDF8]">
              <ArrowUpCircle className="w-4 h-4" />
            </span>
          </div>
          <div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
              {formatThroughputRate(stats?.uploadBytesPerSec || 0)}
            </p>
            <p className="text-xs font-mono tabular-nums text-[#38BDF8] mt-0.5">
              {formatMbps(stats?.uploadBytesPerSec || 0)}
            </p>
          </div>
          <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA3B2] font-mono tabular-nums">
            <span>Pic : {formatThroughputRate(stats?.peakUploadBytesPerSec || 0)}</span>
            <span>Total : {formatBytes(stats?.totalUploadBytes || 0)}</span>
          </div>
        </div>

        {/* Utilisateurs connectés */}
        <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#9AA3B2]">Utilisateurs connectés</span>
            <span className="p-2 rounded-xl bg-[#FB923C]/15 text-[#FB923C]">
              <Users className="w-4 h-4" />
            </span>
          </div>
          <div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
              {stats?.connectedUsersCount ?? 0}
            </p>
            <p className="text-xs text-[#FDBA74] mt-0.5 tabular-nums">
              {stats?.activeStreams ?? 0} flux média actif{(stats?.activeStreams ?? 0) > 1 ? 's' : ''}
            </p>
          </div>
          <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA3B2] font-mono tabular-nums">
            <span>Comptes inscrits : {stats?.totalRegisteredUsers ?? 0}</span>
            <span className="text-[#22C55E]">En direct</span>
          </div>
        </div>

        {/* Dernier redémarrage (en heure) */}
        <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#9AA3B2]">Dernier redémarrage (heure)</span>
            <span className="p-2 rounded-xl bg-[#FDE047]/15 text-[#FDE047]">
              <Clock className="w-4 h-4" />
            </span>
          </div>
          <div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#F4F5F7]">
              {formatUptimeHours(stats?.uptimeSeconds || 0)}
            </p>
            <p className="text-xs font-mono tabular-nums text-[#FDE047] mt-0.5">
              Redémarré à {formatRestartClockHour(stats?.startedAt || 0)}
            </p>
          </div>
          <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA3B2] font-mono tabular-nums">
            <span>Actif : {stats?.uptimeHours?.toFixed(2) ?? '0.00'} h</span>
            <button
              type="button"
              onClick={() => void fetchStats()}
              className="inline-flex items-center gap-1 text-[#FB923C] hover:text-[#FDBA74] cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Actualiser</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Bandwidth History & Connected Users List */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Live 30s Throughput Chart */}
        <div className="lg:col-span-3 rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Activity className="w-4 h-4 text-[#FB923C]" />
              <h2 className="text-sm sm:text-base font-semibold text-[#F4F5F7]">
                Activité réseau en temps réel (30 s)
              </h2>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-[#22C55E]">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#22C55E]" />
                Download
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#38BDF8]">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#38BDF8]" />
                Upload
              </span>
            </div>
          </div>

          <div className="h-44 rounded-xl bg-[#090B10] border border-white/[0.06] p-3 flex items-end gap-1">
            {Array.from({ length: 30 }).map((_, idx) => {
              const offset = samples.length - 30 + idx;
              const sample = offset >= 0 ? samples[offset] : null;
              const dlPct = sample
                ? Math.max(sample.downloadBytesPerSec > 0 ? 6 : 2, Math.round((sample.downloadBytesPerSec / maxSampleBps) * 100))
                : 2;
              const ulPct = sample
                ? Math.max(sample.uploadBytesPerSec > 0 ? 6 : 2, Math.round((sample.uploadBytesPerSec / maxSampleBps) * 100))
                : 2;
              return (
                <div
                  key={idx}
                  className="flex-1 h-full flex items-end justify-center gap-[2px]"
                  title={
                    sample
                      ? `DL: ${formatThroughputRate(sample.downloadBytesPerSec)} · UL: ${formatThroughputRate(sample.uploadBytesPerSec)}`
                      : 'En attente'
                  }
                >
                  <div
                    className="w-1/2 rounded-t bg-[#22C55E]/85 transition-all duration-300"
                    style={{ height: `${dlPct}%` }}
                  />
                  <div
                    className="w-1/2 rounded-t bg-[#38BDF8]/85 transition-all duration-300"
                    style={{ height: `${ulPct}%` }}
                  />
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-[#9AA3B2] font-mono tabular-nums">
            Échelle max : {formatThroughputRate(maxSampleBps)} · Mise à jour automatique toutes les 2 secondes
          </p>
        </div>

        {/* Connected Users Panel */}
        <div className="lg:col-span-2 rounded-2xl bg-[#11151E] border border-white/[0.08] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#FB923C]" />
              <h2 className="text-sm sm:text-base font-semibold text-[#F4F5F7]">
                Utilisateurs connectés ({stats?.connectedUsersCount ?? 0})
              </h2>
            </div>
            <span className="text-[11px] font-mono text-[#22C55E]">En ligne</span>
          </div>

          {!stats || stats.connectedUsers.length === 0 ? (
            <div className="rounded-xl bg-[#090B10] border border-white/[0.06] p-5 text-center text-xs text-[#9AA3B2]">
              Aucun utilisateur actif détecté pour le moment.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-60 overflow-y-auto playon-scroll pr-1">
              {stats.connectedUsers.map((user) => {
                const secAgo = Math.max(0, Math.floor((Date.now() - user.lastSeenAt) / 1000));
                return (
                  <div
                    key={user.userId}
                    className="rounded-xl bg-[#090B10] border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full playon-gradient-bg text-[#090B10] text-xs font-bold flex items-center justify-center shrink-0">
                        {(user.displayName || user.username || 'U').slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                            {user.displayName}
                          </p>
                          <span className="text-[10px] font-mono text-[#9AA3B2]">
                            @{user.username}
                          </span>
                          {user.role === 'admin' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FB923C]/15 text-[10px] font-semibold text-[#FDBA74]">
                              Admin
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#9AA3B2] truncate mt-0.5">
                          <DeviceIcon type={user.deviceType} />
                          <span className="truncate">{user.deviceName}</span>
                        </div>
                        {user.currentMediaTitle && (
                          <p className="inline-flex items-center gap-1 text-[11px] text-[#22C55E] truncate mt-0.5">
                            <Play className="w-2.5 h-2.5 fill-current shrink-0" />
                            <span className="truncate">{user.currentMediaTitle}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    <span className="text-[10px] font-mono tabular-nums text-[#9AA3B2] shrink-0">
                      {secAgo < 10 ? 'actif' : `${secAgo}s`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
