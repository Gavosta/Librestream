import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderSync,
  Globe,
  KeyRound,
  ListMusic,
  Music2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import type { NetworkStatus } from '../types/media';
import { formatBytes, formatDuration } from '../utils/format';

interface StreamBridgeIntegrationPanelProps {
  authToken: string | null;
  network?: NetworkStatus | null;
  onSaveNetwork?: (patch: Partial<NetworkStatus>) => Promise<void>;
  onSwitchToNetworkTab?: () => void;
}

interface IntegrationStatus {
  configured: boolean;
  createdAt: number | null;
  externalUrl: string;
  externalMode?: NetworkStatus['externalMode'];
  lanUrls?: string[];
  allowMusicDownload: boolean;
  syncPlaylists: boolean;
  lastSyncedAt: number | null;
  musicTrackCount: number;
  sharedPlaylistCount: number;
}

interface StreamBridgeTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  sizeBytes?: number;
  genre: string;
  year?: number;
  posterUrl?: string;
  streamUrl: string;
}

interface StreamBridgePlaylist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Erreur HTTP ${response.status}`);
  return data;
}

export function StreamBridgeIntegrationPanel({
  authToken,
  network = null,
  onSaveNetwork,
  onSwitchToNetworkTab,
}: StreamBridgeIntegrationPanelProps) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [tracks, setTracks] = useState<StreamBridgeTrack[]>([]);
  const [playlists, setPlaylists] = useState<StreamBridgePlaylist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);

  const [extUrlInput, setExtUrlInput] = useState(network?.externalUrl || '');
  const [savingExtUrl, setSavingExtUrl] = useState(false);

  const [newToken, setNewToken] = useState('');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState('');

  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [newPlaylistDesc, setNewPlaylistDesc] = useState('');
  const [trackSearch, setTrackSearch] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importName, setImportName] = useState('');
  const [syncingPlaylists, setSyncingPlaylists] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (network?.externalUrl !== undefined) {
      setExtUrlInput(network.externalUrl || '');
    }
  }, [network?.externalUrl]);

  const loadAll = useCallback(async () => {
    if (!authToken) return;
    const headers = { Authorization: `Bearer ${authToken}` };
    const [statusRes, tracksRes, playlistsRes] = await Promise.all([
      fetch('/api/admin/integrations/streambridge', { headers, cache: 'no-store' }),
      fetch('/api/admin/integrations/streambridge/tracks', { headers, cache: 'no-store' }),
      fetch('/api/admin/integrations/streambridge/playlists', { headers, cache: 'no-store' }),
    ]);

    const statusData = await readJson<IntegrationStatus>(statusRes);
    const tracksData = await readJson<{ tracks: StreamBridgeTrack[] }>(tracksRes);
    const playlistsData = await readJson<{ playlists: StreamBridgePlaylist[] }>(playlistsRes);

    setStatus(statusData);
    if (statusData.externalUrl && !extUrlInput) {
      setExtUrlInput(statusData.externalUrl);
    }
    setTracks(tracksData.tracks || []);
    setPlaylists(playlistsData.playlists || []);
    setSelectedPlaylistId((prev) =>
      prev && (playlistsData.playlists || []).some((p) => p.id === prev)
        ? prev
        : playlistsData.playlists?.[0]?.id || null
    );
  }, [authToken]);

  useEffect(() => {
    void loadAll().catch((error: unknown) => {
      setErrorMsg(error instanceof Error ? error.message : 'Impossible de charger StreamBridge.');
    });
  }, [loadAll]);

  const copyText = async (key: string, value: string) => {
    if (!value) return;
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(''), 1800);
  };

  const effectiveExternalUrl = (status?.externalUrl || network?.externalUrl || '').trim();
  const isHttpsReady = effectiveExternalUrl.startsWith('https://');

  const handleSaveExternalUrl = async (e: FormEvent) => {
    e.preventDefault();
    if (!onSaveNetwork) return;
    const trimmed = extUrlInput.trim().replace(/\/+$/, '');
    if (trimmed && !trimmed.startsWith('https://')) {
      setErrorMsg('L’URL externe doit commencer par https:// pour la connexion hors réseau local.');
      return;
    }
    setSavingExtUrl(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await onSaveNetwork({
        externalUrl: trimmed,
        tlsEnabled: Boolean(trimmed),
        externalMode:
          trimmed.includes('trycloudflare.com')
            ? 'auto_tunnel'
            : trimmed.includes('.ts.net')
              ? 'tailscale'
              : network?.externalMode && network.externalMode !== 'none'
                ? network.externalMode
                : 'reverse_proxy',
      });
      await loadAll();
      setFeedback('Adresse HTTPS externe enregistrée.');
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Impossible d’enregistrer l’URL HTTPS.');
    } finally {
      setSavingExtUrl(false);
    }
  };

  const handleTestConnection = async () => {
    if (!authToken) return;
    setTestingConn(true);
    setTestResult(null);
    setErrorMsg('');
    try {
      const response = await fetch('/api/admin/integrations/streambridge/test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await readJson<{
        ok: boolean;
        reachable?: boolean;
        configured?: boolean;
        version?: string;
        error?: string;
      }>(response);
      if (data.ok) {
        setTestResult({
          ok: true,
          message: `HTTPS joignable depuis l’extérieur (PlayOn v${data.version || ''})${
            data.configured ? ' · Clé StreamBridge prête.' : ' · Générez maintenant la clé ci-dessous.'
          }`,
        });
      } else {
        setTestResult({
          ok: false,
          message: data.error || 'L’URL HTTPS n’est pas joignable depuis l’extérieur.',
        });
      }
    } catch (error) {
      setTestResult({
        ok: false,
        message: error instanceof Error ? error.message : 'Échec du test de connexion.',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const createKey = async () => {
    if (!authToken) return;
    if (
      status?.configured &&
      !window.confirm('La nouvelle clé désactivera celle utilisée actuellement par StreamBridge. Continuer ?')
    ) {
      return;
    }
    setBusy(true);
    setFeedback('');
    setErrorMsg('');
    setNewToken('');
    try {
      const response = await fetch('/api/admin/integrations/streambridge/key', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const result = await readJson<{ token: string }>(response);
      setNewToken(result.token);
      setFeedback('Clé créée. Copiez-la et collez-la dans StreamBridge avec votre URL HTTPS.');
      await loadAll();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Impossible de créer la clé.');
    } finally {
      setBusy(false);
    }
  };

  const revokeKey = async () => {
    if (!authToken || !window.confirm('Révoquer la clé désactivera immédiatement le pont StreamBridge. Continuer ?')) {
      return;
    }
    setBusy(true);
    setFeedback('');
    setErrorMsg('');
    try {
      const response = await fetch('/api/admin/integrations/streambridge/key', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      await readJson<{ revoked: boolean }>(response);
      setNewToken('');
      setFeedback('Clé révoquée.');
      await loadAll();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Impossible de révoquer la clé.');
    } finally {
      setBusy(false);
    }
  };

  const updateBridgeSetting = async (patch: {
    allowMusicDownload?: boolean;
    syncPlaylists?: boolean;
  }) => {
    if (!authToken) return;
    setErrorMsg('');
    setFeedback('');
    try {
      const response = await fetch('/api/admin/integrations/streambridge/settings', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(patch),
      });
      const data = await readJson<{ allowMusicDownload: boolean; syncPlaylists: boolean }>(response);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              allowMusicDownload: data.allowMusicDownload,
              syncPlaylists: data.syncPlaylists,
            }
          : prev
      );
      setFeedback('Autorisations StreamBridge enregistrées.');
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Impossible de modifier les autorisations.');
    }
  };

  const persistPlaylists = async (nextList: StreamBridgePlaylist[], message: string) => {
    if (!authToken) return;
    setSyncingPlaylists(true);
    setErrorMsg('');
    try {
      const response = await fetch('/api/admin/integrations/streambridge/playlists', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ playlists: nextList }),
      });
      const data = await readJson<{ playlists: StreamBridgePlaylist[]; lastSyncedAt: number }>(
        response
      );
      setPlaylists(data.playlists);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              sharedPlaylistCount: data.playlists.length,
              lastSyncedAt: data.lastSyncedAt,
            }
          : prev
      );
      setFeedback(message);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Impossible de synchroniser les playlists.');
    } finally {
      setSyncingPlaylists(false);
    }
  };

  const handleCreatePlaylist = async (e: FormEvent) => {
    e.preventDefault();
    const name = newPlaylistName.trim();
    if (!name) return;
    const now = Date.now();
    const id = `pl-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const nextPlaylist: StreamBridgePlaylist = {
      id,
      name,
      description: newPlaylistDesc.trim(),
      trackIds: [],
      createdAt: now,
      updatedAt: now,
    };
    const nextList = [nextPlaylist, ...playlists];
    setNewPlaylistName('');
    setNewPlaylistDesc('');
    setSelectedPlaylistId(id);
    await persistPlaylists(nextList, `Playlist « ${name} » créée et synchronisée.`);
  };

  const handleDeletePlaylist = async (playlist: StreamBridgePlaylist) => {
    if (!window.confirm(`Supprimer la playlist « ${playlist.name} » (sera aussi supprimée lors de la synchro) ?`)) {
      return;
    }
    const nextList = playlists.filter((p) => p.id !== playlist.id);
    if (selectedPlaylistId === playlist.id) {
      setSelectedPlaylistId(nextList[0]?.id || null);
    }
    await persistPlaylists(nextList, `Playlist « ${playlist.name} » supprimée et synchronisée.`);
  };

  const handleToggleTrackInPlaylist = async (playlistId: string, trackId: string) => {
    const target = playlists.find((p) => p.id === playlistId);
    if (!target) return;
    const exists = target.trackIds.includes(trackId);
    const nextTrackIds = exists
      ? target.trackIds.filter((id) => id !== trackId)
      : [...target.trackIds, trackId];
    const nextList = playlists.map((p) =>
      p.id === playlistId ? { ...p, trackIds: nextTrackIds, updatedAt: Date.now() } : p
    );
    await persistPlaylists(
      nextList,
      exists ? 'Morceau retiré de la playlist.' : 'Morceau ajouté à la playlist.'
    );
  };

  const handleExportPlaylists = async (format: 'json' | 'm3u8') => {
    if (!authToken) return;
    setErrorMsg('');
    try {
      const response = await fetch(
        `/api/admin/integrations/streambridge/playlists/export?format=${format}`,
        {
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      if (!response.ok) throw new Error(`Export impossible (HTTP ${response.status})`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `playon-streambridge-playlists.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setFeedback(`Playlists exportées (${format.toUpperCase()}).`);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Échec de l’export.');
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportText(text);
    if (!importName.trim()) {
      setImportName(file.name.replace(/\.(json|m3u8?|txt)$/i, ''));
    }
    setImportOpen(true);
    e.target.value = '';
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!authToken || !importText.trim()) return;
    setSyncingPlaylists(true);
    setErrorMsg('');
    try {
      const isM3u = importText.includes('#EXTM3U') || importText.includes('#EXTINF');
      const response = await fetch('/api/admin/integrations/streambridge/playlists/import', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          format: isM3u ? 'm3u8' : 'json',
          name: importName.trim() || undefined,
          content: importText,
        }),
      });
      const data = await readJson<{
        importedCount: number;
        playlists: StreamBridgePlaylist[];
        lastSyncedAt: number;
      }>(response);
      setPlaylists(data.playlists);
      setSelectedPlaylistId(data.playlists[0]?.id || null);
      setImportOpen(false);
      setImportText('');
      setImportName('');
      setFeedback(`${data.importedCount} playlist(s) importée(s) et synchronisée(s).`);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Échec de l’import.');
    } finally {
      setSyncingPlaylists(false);
    }
  };

  const handleDownloadTrack = async (track: StreamBridgeTrack) => {
    if (!authToken) return;
    try {
      const response = await fetch(`/api/media/${encodeURIComponent(track.id)}/stream?download=1`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(`Téléchargement impossible (HTTP ${response.status})`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${track.artist ? `${track.artist} - ` : ''}${track.title}.mp3`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Échec du téléchargement.');
    }
  };

  const trackMap = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) || null,
    [playlists, selectedPlaylistId]
  );

  const filteredTracks = useMemo(() => {
    const q = trackSearch.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q)
    );
  }, [tracks, trackSearch]);

  const modeLabel = (() => {
    const mode = status?.externalMode || network?.externalMode || 'none';
    if (mode === 'auto_tunnel') return 'Tunnel Cloudflare HTTPS';
    if (mode === 'tailscale') return 'Tailscale HTTPS';
    if (mode === 'reverse_proxy') return 'Reverse Proxy HTTPS';
    if (mode === 'wireguard') return 'WireGuard';
    return 'Non configuré';
  })();

  return (
    <div className="space-y-6">
      {/* 1. External Connection Info + Key */}
      <section className="rounded-2xl border border-[#FB923C]/25 bg-[#11151E] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-[#FB923C]/15 p-2.5 text-[#FDBA74] shrink-0">
              <Music2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Apps · Connexion PlayOn ↔ StreamBridge
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-[#9AA3B2]">
                Connectez StreamBridge hors réseau local en HTTPS pour streamer, mettre en cache la
                musique et synchroniser vos playlists (ajouts &amp; suppressions).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs text-[#D1D5DB] hover:text-white cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Actualiser</span>
          </button>
        </div>

        {/* External Connection Info */}
        <div className="rounded-xl border border-white/[0.08] bg-[#090B10] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#FB923C]" />
              <h3 className="text-sm font-semibold text-[#F4F5F7]">
                Informations de connexion externe (Hors réseau local)
              </h3>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                isHttpsReady
                  ? 'bg-[#22C55E]/15 text-[#86EFAC]'
                  : 'bg-[#FB923C]/15 text-[#FDBA74]'
              }`}
            >
              <Wifi className="h-3 w-3" />
              {modeLabel}
            </span>
          </div>

          <form onSubmit={(e) => void handleSaveExternalUrl(e)} className="space-y-2">
            <label htmlFor="sb-external-url" className="block text-xs text-[#9AA3B2]">
              Adresse HTTPS publique du serveur PlayOn (à copier dans StreamBridge)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="sb-external-url"
                type="url"
                value={extUrlInput}
                onChange={(e) => setExtUrlInput(e.target.value)}
                placeholder="https://mon-playon.trycloudflare.com"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#11151E] px-3.5 py-2 font-mono text-xs sm:text-sm text-[#F4F5F7] focus:border-[#FB923C] focus:outline-none"
              />
              <div className="flex flex-wrap gap-2">
                {onSaveNetwork && (
                  <button
                    type="submit"
                    disabled={savingExtUrl}
                    className="rounded-lg playon-btn-primary px-3.5 py-2 text-xs whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {savingExtUrl ? 'Enregistrement...' : 'Enregistrer HTTPS'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!effectiveExternalUrl}
                  onClick={() => void copyText('ext-url', effectiveExternalUrl)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#11151E] px-3 py-2 text-xs text-[#F4F5F7] hover:border-[#FB923C]/50 disabled:opacity-40 cursor-pointer"
                >
                  {copiedKey === 'ext-url' ? (
                    <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedKey === 'ext-url' ? 'Copiée' : 'Copier URL'}</span>
                </button>
                <button
                  type="button"
                  disabled={testingConn || !isHttpsReady}
                  onClick={() => void handleTestConnection()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#FB923C]/40 bg-[#FB923C]/10 px-3 py-2 text-xs font-medium text-[#FDBA74] hover:bg-[#FB923C]/20 disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                  <span>Tester HTTPS</span>
                </button>
              </div>
            </div>
          </form>

          {testResult && (
            <p
              className={`text-xs rounded-lg px-3 py-2 border ${
                testResult.ok
                  ? 'border-[#22C55E]/30 bg-[#22C55E]/10 text-[#86EFAC]'
                  : 'border-red-400/30 bg-red-400/10 text-red-200'
              }`}
            >
              {testResult.message}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-3 text-xs">
            <div className="rounded-lg border border-white/[0.06] bg-[#11151E] p-3">
              <p className="text-[#9AA3B2]">État du pont</p>
              <p
                className={`mt-1 inline-flex items-center gap-1.5 font-medium ${
                  status?.configured ? 'text-[#86EFAC]' : 'text-[#FDBA74]'
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                {status?.configured ? 'Clé active' : 'Clé non générée'}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#11151E] p-3">
              <p className="text-[#9AA3B2]">Musique exposée</p>
              <p className="mt-1 font-mono font-semibold text-[#F4F5F7]">
                {status?.musicTrackCount ?? tracks.length} morceau(x)
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#11151E] p-3">
              <p className="text-[#9AA3B2]">Playlists partagées</p>
              <p className="mt-1 font-mono font-semibold text-[#F4F5F7]">
                {status?.sharedPlaylistCount ?? playlists.length} playlist(s)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9AA3B2]">
            <span>
              CORS externe activé sur <code className="font-mono text-[#D1D5DB]">/api/integrations/streambridge/*</code> ·
              Tailscale standard (<code className="font-mono">*.ts.net</code>) requiert Tailscale Funnel pour l’accès public.
            </span>
            {onSwitchToNetworkTab && (
              <button
                type="button"
                onClick={onSwitchToNetworkTab}
                className="inline-flex items-center gap-1 text-[#FDBA74] hover:underline cursor-pointer shrink-0"
              >
                <ExternalLink className="h-3 w-3" />
                <span>Réglages Tunnel &amp; Réseau</span>
              </button>
            )}
          </div>
        </div>

        {/* Key Generation */}
        <div className="space-y-3">
          {newToken && (
            <div className="space-y-2 rounded-xl border border-[#FB923C]/40 bg-[#FB923C]/10 p-4">
              <label htmlFor="streambridge-key" className="text-xs font-semibold text-[#FDBA74]">
                Clé privée StreamBridge — copiez-la maintenant (affichée une seule fois)
              </label>
              <div className="flex gap-2">
                <input
                  id="streambridge-key"
                  type="text"
                  readOnly
                  value={newToken}
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 font-mono text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void copyText('sb-token', newToken)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FB923C] px-3 py-2 text-xs font-semibold text-[#090B10] cursor-pointer"
                >
                  {copiedKey === 'sb-token' ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  <span>{copiedKey === 'sb-token' ? 'Copiée' : 'Copier'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void createKey()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#FB923C] px-4 py-2.5 text-sm font-semibold text-[#090B10] hover:bg-[#FDBA74] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              {busy ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              {status?.configured ? 'Régénérer la clé' : 'Générer une clé'}
            </button>

            {status?.configured && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void revokeKey()}
                className="rounded-lg border border-red-400/30 px-4 py-2.5 text-sm font-medium text-red-200 hover:bg-red-400/10 disabled:opacity-50 cursor-pointer"
              >
                Révoquer la clé
              </button>
            )}
          </div>
        </div>

        {/* Permissions & Sync Options */}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#090B10] p-4 cursor-pointer">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#F4F5F7]">
                Autoriser téléchargement &amp; cache musique
              </p>
              <p className="text-xs text-[#9AA3B2]">
                Permet à StreamBridge de télécharger et mettre en cache les chansons hors-ligne en
                dehors du réseau local.
              </p>
            </div>
            <input
              type="checkbox"
              disabled={!status?.configured}
              checked={status?.allowMusicDownload !== false}
              onChange={(e) =>
                void updateBridgeSetting({ allowMusicDownload: e.target.checked })
              }
              className="mt-1 h-4 w-4 accent-[#FB923C] shrink-0"
            />
          </label>

          <label className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#090B10] p-4 cursor-pointer">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#F4F5F7]">
                Synchroniser les playlists (ajouts &amp; suppressions)
              </p>
              <p className="text-xs text-[#9AA3B2]">
                Synchronise automatiquement les ajouts, modifications et suppressions de playlists
                entre PlayOn et StreamBridge.
              </p>
            </div>
            <input
              type="checkbox"
              disabled={!status?.configured}
              checked={status?.syncPlaylists !== false}
              onChange={(e) => void updateBridgeSetting({ syncPlaylists: e.target.checked })}
              className="mt-1 h-4 w-4 accent-[#FB923C] shrink-0"
            />
          </label>
        </div>

        {feedback && (
          <p role="status" className="text-xs sm:text-sm text-[#86EFAC]">
            {feedback}
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="text-xs sm:text-sm text-red-300">
            {errorMsg}
          </p>
        )}
      </section>

      {/* 2. Playlists Sync + Export / Import */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#11151E] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ListMusic className="h-5 w-5 text-[#FB923C]" />
            <div>
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Playlists PlayOn ↔ StreamBridge
              </h3>
              <p className="text-xs text-[#9AA3B2]">
                {status?.lastSyncedAt
                  ? `Dernière synchro : ${new Date(status.lastSyncedAt).toLocaleString('fr-CA')}`
                  : 'Créez, importez, exportez et synchronisez vos playlists musicales.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.m3u,.m3u8,application/json,audio/x-mpegurl"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-[#FB923C]" />
              <span>Importer fichier</span>
            </button>
            <button
              type="button"
              onClick={() => setImportOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs font-medium text-[#D1D5DB] hover:text-white cursor-pointer"
            >
              <span>Coller JSON/M3U</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportPlaylists('json')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#FB923C]" />
              <span>Exporter JSON</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportPlaylists('m3u8')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#FB923C]" />
              <span>Exporter M3U8</span>
            </button>
            <button
              type="button"
              disabled={syncingPlaylists}
              onClick={() =>
                void persistPlaylists(playlists, 'Playlists synchronisées avec StreamBridge.')
              }
              className="inline-flex items-center gap-1.5 rounded-lg playon-btn-primary px-3.5 py-2 text-xs cursor-pointer disabled:opacity-50"
            >
              <FolderSync className={`h-3.5 w-3.5 ${syncingPlaylists ? 'animate-spin' : ''}`} />
              <span>Synchroniser</span>
            </button>
          </div>
        </div>

        {importOpen && (
          <form
            onSubmit={(e) => void handleImportSubmit(e)}
            className="rounded-xl border border-[#FB923C]/30 bg-[#090B10] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[#FDBA74]">
                Importer une playlist (JSON StreamBridge / PlayOn ou M3U / M3U8)
              </p>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="text-xs text-[#9AA3B2] hover:text-white cursor-pointer"
              >
                Fermer
              </button>
            </div>
            <input
              type="text"
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              placeholder="Nom de la playlist (optionnel pour JSON)"
              className="w-full rounded-lg border border-white/10 bg-[#11151E] px-3 py-2 text-xs text-[#F4F5F7]"
            />
            <textarea
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Collez ici le contenu JSON ou #EXTM3U..."
              className="w-full rounded-lg border border-white/10 bg-[#11151E] px-3 py-2 font-mono text-xs text-[#F4F5F7]"
            />
            <button
              type="submit"
              disabled={syncingPlaylists || !importText.trim()}
              className="rounded-lg playon-btn-primary px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
            >
              Importer et synchroniser
            </button>
          </form>
        )}

        <form onSubmit={(e) => void handleCreatePlaylist(e)} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input
            type="text"
            value={newPlaylistName}
            onChange={(e) => setNewPlaylistName(e.target.value)}
            placeholder="Nom de la nouvelle playlist..."
            className="rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs sm:text-sm text-[#F4F5F7] focus:border-[#FB923C] focus:outline-none"
          />
          <input
            type="text"
            value={newPlaylistDesc}
            onChange={(e) => setNewPlaylistDesc(e.target.value)}
            placeholder="Description (optionnel)"
            className="rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs sm:text-sm text-[#F4F5F7] focus:border-[#FB923C] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newPlaylistName.trim() || syncingPlaylists}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FB923C] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#FDBA74] disabled:opacity-40 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Créer playlist</span>
          </button>
        </form>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Playlists List */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
              Playlists ({playlists.length})
            </p>
            {playlists.length === 0 ? (
              <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-5 text-center text-xs text-[#9AA3B2]">
                Aucune playlist partagée pour le moment. Créez-en une ou importez un fichier JSON / M3U8.
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto playon-scroll pr-1">
                {playlists.map((pl) => {
                  const active = selectedPlaylistId === pl.id;
                  return (
                    <div
                      key={pl.id}
                      className={`rounded-xl border p-3 transition-colors ${
                        active
                          ? 'border-[#FB923C]/50 bg-[#FB923C]/10'
                          : 'border-white/[0.06] bg-[#090B10]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedPlaylistId(pl.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className="truncate text-sm font-semibold text-[#F4F5F7]">{pl.name}</p>
                          <p className="text-[11px] text-[#9AA3B2]">
                            {pl.trackIds.length} morceau(x)
                            {pl.description ? ` · ${pl.description}` : ''}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePlaylist(pl)}
                          title="Supprimer cette playlist"
                          className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {active && pl.trackIds.length > 0 && (
                        <div className="mt-2.5 border-t border-white/[0.08] pt-2 space-y-1">
                          {pl.trackIds.map((tid) => {
                            const tr = trackMap.get(tid);
                            return (
                              <div
                                key={tid}
                                className="flex items-center justify-between gap-2 text-xs text-[#D1D5DB]"
                              >
                                <span className="truncate">
                                  {tr ? `${tr.artist ? `${tr.artist} — ` : ''}${tr.title}` : tid}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleTrackInPlaylist(pl.id, tid)}
                                  className="text-[11px] text-red-300 hover:underline shrink-0 cursor-pointer"
                                >
                                  Retirer
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Music Library */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                Musique PlayOn ({filteredTracks.length})
              </p>
              <div className="relative w-48 sm:w-56">
                <Search className="h-3.5 w-3.5 text-[#9AA3B2] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={trackSearch}
                  onChange={(e) => setTrackSearch(e.target.value)}
                  placeholder="Filtrer musique..."
                  className="w-full rounded-lg border border-white/10 bg-[#090B10] pl-8 pr-2.5 py-1.5 text-xs text-[#F4F5F7] focus:border-[#FB923C] focus:outline-none"
                />
              </div>
            </div>

            {filteredTracks.length === 0 ? (
              <div className="rounded-xl border border-white/[0.06] bg-[#090B10] p-5 text-center text-xs text-[#9AA3B2]">
                Aucun morceau audio indexé dans la bibliothèque Musique de PlayOn.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-80 overflow-y-auto playon-scroll pr-1">
                {filteredTracks.slice(0, 80).map((track) => {
                  const inSelected = selectedPlaylist?.trackIds.includes(track.id) ?? false;
                  return (
                    <div
                      key={track.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#090B10] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[#F4F5F7]">{track.title}</p>
                        <p className="truncate text-[11px] text-[#9AA3B2]">
                          {track.artist || 'Artiste inconnu'}
                          {track.durationSec ? ` · ${formatDuration(track.durationSec)}` : ''}
                          {track.sizeBytes ? ` · ${formatBytes(track.sizeBytes)}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {selectedPlaylist && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleTrackInPlaylist(selectedPlaylist.id, track.id)
                            }
                            className={`rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                              inSelected
                                ? 'bg-[#22C55E]/15 text-[#86EFAC]'
                                : 'bg-[#171C28] text-[#FDBA74] hover:bg-[#FB923C]/20'
                            }`}
                          >
                            {inSelected ? 'Dans playlist' : '+ Playlist'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDownloadTrack(track)}
                          title="Télécharger ce morceau"
                          className="rounded-md bg-[#171C28] p-1.5 text-[#D1D5DB] hover:text-[#FB923C] cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
