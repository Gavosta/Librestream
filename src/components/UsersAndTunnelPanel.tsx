import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Play,
  Square,
  Trash2,
  UserCheck,
  Users,
  UserX,
} from 'lucide-react';
import type {
  AuthState,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
  TunnelStatus,
} from '../types/media';

interface UsersAndTunnelPanelProps {
  authState: AuthState;
  authToken: string | null;
  network: NetworkStatus | null;
  privacy: PrivacyConfig | null;
  onSavePrivacy: (patch: Partial<PrivacyConfig>) => Promise<void>;
  onTunnelUpdated: () => Promise<void>;
  onOpenAuthModal: () => void;
}

export function UsersAndTunnelPanel({
  authState,
  authToken,
  network,
  privacy,
  onSavePrivacy,
  onTunnelUpdated,
  onOpenAuthModal,
}: UsersAndTunnelPanelProps) {
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [feedback, setFeedback] = useState('');

  const loadTunnelAndUsers = async () => {
    try {
      const tRes = await fetch('/api/tunnel/status');
      if (tRes.ok) {
        setTunnel((await tRes.json()) as TunnelStatus);
      }
      if (!authState.hasAdmin || authState.user?.role === 'admin') {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const uRes = await fetch('/api/users', { headers });
        if (uRes.ok) {
          const data = (await uRes.json()) as { users: PublicUser[] };
          setUsers(data.users || []);
        }
      }
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    loadTunnelAndUsers();
  }, [authState.hasAdmin, authState.user?.id, authToken]);

  const handleStartTunnel = async () => {
    setTunnelBusy(true);
    setFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/tunnel/start', { method: 'POST', headers });
      if (res.ok) {
        const next = (await res.json()) as TunnelStatus;
        setTunnel(next);
        await onTunnelUpdated();
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleStopTunnel = async () => {
    setTunnelBusy(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/tunnel/stop', { method: 'POST', headers });
      if (res.ok) {
        setTunnel((await res.json()) as TunnelStatus);
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleToggleUserStatus = async (target: PublicUser) => {
    const nextStatus = target.status === 'active' ? 'suspended' : 'active';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/users/${encodeURIComponent(target.id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, status: nextStatus } : u))
      );
    }
  };

  const handleDeleteUser = async (target: PublicUser) => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/users/${encodeURIComponent(target.id)}`, {
      method: 'DELETE',
      headers,
    });
    if (res.ok) {
      setUsers((prev) => prev.filter((u) => u.id !== target.id));
    }
  };

  const shareUrl =
    tunnel?.publicUrl ||
    network?.externalUrl ||
    window.location.origin;

  const copyShareLink = () => {
    navigator.clipboard?.writeText(shareUrl).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      {/* Automatic External Tunnel */}
      <div className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#E5A93C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Accès externe automatique (Zéro config box)
            </h2>
          </div>
          <span
            className={`text-xs font-medium ${
              tunnel?.running ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
            }`}
          >
            {tunnel?.running ? 'Tunnel actif' : 'Prêt'}
          </span>
        </div>

        <p className="text-xs text-[#9AA3B2] leading-relaxed">
          Sur votre PC Windows, <code className="font-mono text-[#F4F5F7]">Start-LibreStream-Server.bat</code> installe et lance automatiquement <code className="font-mono text-[#F4F5F7]">cloudflared</code> pour générer un lien HTTPS public sans ouvrir aucun port sur votre routeur.
        </p>

        <div className="p-3.5 rounded-lg bg-[#0B0D12] border border-white/[0.06] space-y-2">
          <p className="text-xs text-[#9AA3B2]">
            Lien d’invitation à partager à vos utilisateurs (ils créent leur compte à l’ouverture) :
          </p>
          <div className="flex items-center justify-between gap-2">
            <code className="text-xs font-mono text-[#E5A93C] truncate">{shareUrl}</code>
            <button
              type="button"
              onClick={copyShareLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#181D29] text-xs font-medium text-[#F4F5F7] hover:text-[#E5A93C] shrink-0 cursor-pointer"
            >
              {copiedInvite ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span>Copié</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copier le lien</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {tunnel?.running ? (
            <button
              type="button"
              disabled={tunnelBusy}
              onClick={handleStopTunnel}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#181D29] text-xs font-semibold text-[#EF4444] hover:bg-white/10 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Arrêter le tunnel</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={tunnelBusy}
              onClick={handleStartTunnel}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>
                {tunnelBusy ? 'Démarrage du tunnel...' : 'Démarrer le tunnel automatique'}
              </span>
            </button>
          )}
        </div>

        {tunnel?.lastError && (
          <p className="text-xs text-[#9AA3B2]">{tunnel.lastError}</p>
        )}
      </div>

      {/* User Accounts & Self-Registration Controls */}
      <div className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#E5A93C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Comptes Utilisateurs &amp; Accès Média
            </h2>
          </div>

          {!authState.hasAdmin && (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-3.5 py-1.5 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer"
            >
              Créer mon compte Hôte
            </button>
          )}
        </div>

        <div className="divide-y divide-white/[0.06]">
          <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#F4F5F7]">
                Exiger un compte pour voir mes médias
              </p>
              <p className="text-xs text-[#9AA3B2]">
                Les visiteurs extérieurs arrivent sur l’écran de connexion / inscription avant d’accéder au catalogue.
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(privacy?.requireAuthForMedia)}
              onChange={(e) => {
                if (!authState.hasAdmin && e.target.checked) {
                  setFeedback('Créez d’abord votre compte Hôte Admin pour activer ce verrou.');
                  onOpenAuthModal();
                  return;
                }
                onSavePrivacy({ requireAuthForMedia: e.target.checked });
              }}
              className="accent-[#E5A93C] w-4 h-4 mt-1 shrink-0"
            />
          </label>

          <label className="flex items-start justify-between gap-4 py-3 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#F4F5F7]">
                Autoriser la création de compte libre
              </p>
              <p className="text-xs text-[#9AA3B2]">
                Permet à vos proches de créer eux-mêmes leur identifiant et mot de passe pour accéder à vos médias.
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(privacy?.allowSelfRegistration)}
              onChange={(e) => onSavePrivacy({ allowSelfRegistration: e.target.checked })}
              className="accent-[#E5A93C] w-4 h-4 mt-1 shrink-0"
            />
          </label>
        </div>

        {feedback && <p className="text-xs text-[#E5A93C]">{feedback}</p>}

        <div className="space-y-2">
          <p className="text-xs font-medium text-[#9AA3B2]">
            Comptes enregistrés ({users.length})
          </p>
          {users.length === 0 ? (
            <p className="text-xs text-[#6B7280] p-3 rounded-lg bg-[#0B0D12] border border-white/[0.06]">
              Aucun compte créé pour le moment. Activez votre compte Hôte Admin puis partagez le lien à vos utilisateurs.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-lg overflow-hidden">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#0B0D12]/60"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F4F5F7] truncate">
                      {u.displayName}
                    </p>
                    <p className="text-xs text-[#9AA3B2] truncate">
                      @{u.username} · {u.role === 'admin' ? 'Hôte Admin' : 'Spectateur'} ·{' '}
                      <span
                        className={
                          u.status === 'active' ? 'text-[#22C55E]' : 'text-[#EF4444]'
                        }
                      >
                        {u.status === 'active' ? 'Actif' : 'Suspendu'}
                      </span>
                    </p>
                  </div>

                  {u.role !== 'admin' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleUserStatus(u)}
                        title={u.status === 'active' ? 'Suspendre' : 'Réactiver'}
                        className="p-1.5 rounded text-[#9AA3B2] hover:text-[#E5A93C] cursor-pointer"
                      >
                        {u.status === 'active' ? (
                          <UserX className="w-4 h-4" />
                        ) : (
                          <UserCheck className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteUser(u)}
                        title="Supprimer le compte"
                        className="p-1.5 rounded text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
