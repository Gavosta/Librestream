import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Globe,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import {
  ClientAccessControlModal,
  getRemainingAccessInfo,
} from './ClientAccessControlModal';
import type {
  AuthState,
  MediaItem,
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
  onUsersChanged?: () => void;
  onOpenUsersTab?: () => void;
}

export function UsersAndTunnelPanel({
  authState,
  authToken,
  network,
  privacy,
  onSavePrivacy,
  onTunnelUpdated,
  onOpenAuthModal,
  onUsersChanged,
  onOpenUsersTab,
}: UsersAndTunnelPanelProps) {
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [feedback, setFeedback] = useState('');

  const [tunnelTokenInput, setTunnelTokenInput] = useState('');
  const [showTokenInput, setShowTokenInput] = useState(false);
  const [catalogItems, setCatalogItems] = useState<MediaItem[]>([]);
  const [controllingUser, setControllingUser] = useState<PublicUser | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadTunnelAndUsers = async () => {
    try {
      const tRes = await fetch('/api/tunnel/status');
      if (tRes.ok) {
        setTunnel((await tRes.json()) as TunnelStatus);
      }
      if (!authState.hasAdmin || authState.user?.role === 'admin') {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const [uRes, mRes] = await Promise.all([
          fetch('/api/users', { headers }),
          fetch('/api/media', { headers }),
        ]);
        if (uRes.ok) {
          const data = (await uRes.json()) as { users: PublicUser[] };
          setUsers(data.users || []);
        }
        if (mRes.ok) {
          const mData = (await mRes.json()) as { items?: MediaItem[] };
          setCatalogItems(mData.items || []);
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
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/tunnel/start', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          token: tunnelTokenInput.trim() || undefined,
        }),
      });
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
      onUsersChanged?.();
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
      setConfirmDeleteId(null);
      setUsers((prev) => prev.filter((u) => u.id !== target.id));
      onUsersChanged?.();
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

  const [famName, setFamName] = useState('');
  const [famUser, setFamUser] = useState('');
  const [famPass, setFamPass] = useState('');
  const [famBusy, setFamBusy] = useState(false);

  const handleAddFamilyAccount = async (e: FormEvent) => {
    e.preventDefault();
    setFamBusy(true);
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/users/family', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          displayName: famName.trim() || famUser.trim(),
          username: famUser.trim().toLowerCase(),
          password: famPass,
        }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok) {
        setFeedback(data.error || 'Impossible de créer le compte membre.');
        return;
      }
      if (data.user) {
        setUsers((prev) => [...prev, data.user!]);
      }
      setFamName('');
      setFamUser('');
      setFamPass('');
      setFeedback('Compte client créé. Utilisez « Contrôler » pour ajuster ses accès.');
      onUsersChanged?.();
    } finally {
      setFamBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      {/* Automatic External Tunnel (Zero Tailscale / Zero WireGuard) */}
      <div className="order-2 lg:order-1 bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#FB923C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Accès distant HTTPS (Sans Tailscale / Sans VPN)
            </h2>
          </div>
          <span
            className={`text-xs font-medium ${
              tunnel?.running ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
            }`}
          >
            {tunnel?.running ? 'Tunnel TLS 1.3 actif' : 'Prêt'}
          </span>
        </div>

        <p className="text-xs text-[#9AA3B2] leading-relaxed">
          Lecture sécurisée hors de votre réseau local sans installer Tailscale ni WireGuard et sans ouvrir aucun port sur votre box. Le flux passe par un tunnel HTTPS TLS 1.3 chiffré + authentification scrypt/HMAC et tickets temporaires.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
          <div className="p-2.5 rounded-xl bg-[#090B10] border border-white/[0.06] text-[#D1D5DB]">
            <p className="font-semibold text-[#22C55E]">TLS 1.3 HTTPS</p>
            <p className="text-[#9AA3B2]">Chiffrement bout-en-bout</p>
          </div>
          <div className="p-2.5 rounded-xl bg-[#090B10] border border-white/[0.06] text-[#D1D5DB]">
            <p className="font-semibold text-[#FDBA74]">Zéro VPN client</p>
            <p className="text-[#9AA3B2]">PC &amp; Mobile APK directs</p>
          </div>
          <div className="p-2.5 rounded-xl bg-[#090B10] border border-white/[0.06] text-[#D1D5DB]">
            <p className="font-semibold text-[#F4F5F7]">Tickets 12h</p>
            <p className="text-[#9AA3B2]">Flux vidéo signés HMAC</p>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-2">
          <p className="text-xs text-[#9AA3B2]">
            Adresse HTTPS sécurisée à entrer dans <code className="font-mono text-[#F4F5F7]">PlayOn-Player.exe</code> ou l’APK Mobile :
          </p>
          <div className="flex items-center justify-between gap-2">
            <code className="text-xs font-mono text-[#FDBA74] truncate">{shareUrl}</code>
            <button
              type="button"
              onClick={copyShareLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] shrink-0 cursor-pointer"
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

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            {tunnel?.running ? (
              <button
                type="button"
                disabled={tunnelBusy}
                onClick={handleStopTunnel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#171C28] text-xs font-semibold text-[#EF4444] hover:bg-white/10 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Arrêter le tunnel</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={tunnelBusy}
                onClick={handleStartTunnel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {tunnelBusy ? 'Démarrage du tunnel...' : 'Démarrer le tunnel HTTPS'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowTokenInput((v) => !v)}
              className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              {showTokenInput ? 'Masquer token fixe' : 'Domaine fixe (Token optionnel)'}
            </button>
          </div>

          {showTokenInput && (
            <div className="space-y-1.5">
              <label htmlFor="tunnel-token" className="block text-[11px] text-[#9AA3B2]">
                Token Cloudflare Tunnel nommé (optionnel pour URL permanente)
              </label>
              <input
                id="tunnel-token"
                type="password"
                value={tunnelTokenInput}
                onChange={(e) => setTunnelTokenInput(e.target.value)}
                placeholder="Laissez vide pour un lien HTTPS instantané automatique"
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
          )}
        </div>

        {tunnel?.lastError && (
          <p className="text-xs text-[#9AA3B2]">{tunnel.lastError}</p>
        )}
      </div>

      {/* User Accounts & Self-Registration Controls */}
      <div className="order-1 lg:order-2 bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#FB923C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Gestion des utilisateurs &amp; Accès Média
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {onOpenUsersTab && (
              <button
                type="button"
                onClick={onOpenUsersTab}
                className="px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
              >
                Vue complète ({users.length})
              </button>
            )}
            {!authState.hasAdmin && (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="px-3.5 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer"
              >
                Créer mon compte Hôte
              </button>
            )}
          </div>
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
              className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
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
              className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
            />
          </label>
        </div>

        {feedback && <p className="text-xs text-[#FDBA74]">{feedback}</p>}

        <div className="space-y-2">
          <p className="text-xs font-medium text-[#9AA3B2]">
            Comptes enregistrés ({users.length})
          </p>
          {users.length === 0 ? (
            <p className="text-xs text-[#6B7280] p-3 rounded-xl bg-[#090B10] border border-white/[0.06]">
              Aucun compte créé pour le moment. Activez votre compte Hôte Admin puis partagez le lien à vos utilisateurs.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden">
              {users.map((u) => {
                const rem = u.role !== 'admin' ? getRemainingAccessInfo(u) : null;
                return (
                  <div
                    key={u.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-[#090B10]/60"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-medium text-[#F4F5F7] truncate">
                        {u.displayName}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#9AA3B2]">
                        <span>
                          @{u.username} · {u.role === 'admin' ? 'Hôte Admin' : 'Client'} ·{' '}
                        </span>
                        <span
                          className={
                            u.status === 'active' ? 'text-[#22C55E]' : 'text-[#EF4444]'
                          }
                        >
                          {u.status === 'active' ? 'Actif' : 'Suspendu'}
                        </span>
                        {u.role !== 'admin' && rem && u.accessExpiresAt && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                              rem.expired
                                ? 'bg-[#EF4444]/15 text-[#FCA5A5]'
                                : 'bg-[#FB923C]/15 text-[#FDBA74]'
                            }`}
                          >
                            {rem.label}
                          </span>
                        )}
                        {u.role !== 'admin' && Array.isArray(u.allowedCategories) && (
                          <span className="px-1.5 py-0.5 rounded bg-[#171C28] text-[10px] text-[#D1D5DB]">
                            {u.allowedCategories.length} cat.
                          </span>
                        )}
                        {u.role !== 'admin' && Array.isArray(u.allowedMediaIds) && (
                          <span className="px-1.5 py-0.5 rounded bg-[#171C28] text-[10px] text-[#D1D5DB]">
                            {u.allowedMediaIds.length} média(s)
                          </span>
                        )}
                        {u.role !== 'admin' && (() => {
                          const permValues = u.permissions ? Object.values(u.permissions) : [];
                          const restrictedCount = permValues.filter((v) => v === false).length;
                          if (u.permissions?.canWatchMedia === false) {
                            return (
                              <span className="px-1.5 py-0.5 rounded bg-[#EF4444]/15 text-[10px] text-[#FCA5A5]">
                                Lecture bloquée
                              </span>
                            );
                          }
                          if (restrictedCount > 0) {
                            return (
                              <span className="px-1.5 py-0.5 rounded bg-[#FB923C]/15 text-[10px] text-[#FDBA74]">
                                {restrictedCount} restr.
                              </span>
                            );
                          }
                          return null;
                        })()}
                      </div>
                    </div>

                    {u.role !== 'admin' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setControllingUser(u)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg playon-btn-primary text-[11px] cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Contrôler</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleUserStatus(u)}
                          title={u.status === 'active' ? 'Suspendre' : 'Réactiver'}
                          className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                        >
                          {u.status === 'active' ? (
                            <UserX className="w-4 h-4" />
                          ) : (
                            <UserCheck className="w-4 h-4" />
                          )}
                        </button>
                        {confirmDeleteId === u.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u)}
                              className="px-2 py-1 rounded bg-[#EF4444] text-white text-[10px] font-semibold cursor-pointer"
                            >
                              Confirmer
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-[#171C28] text-[10px] text-[#9AA3B2] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(u.id)}
                            title="Supprimer le compte"
                            className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Inline Family Account Creation (Admin) */}
        {(!authState.hasAdmin || authState.user?.role === 'admin') && (
          <form
            onSubmit={handleAddFamilyAccount}
            className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#FB923C]" />
              <p className="text-xs font-semibold text-[#F4F5F7]">
                Ajouter un membre de la famille (accès distant)
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={famName}
                onChange={(e) => setFamName(e.target.value)}
                placeholder="Prénom (ex. Sophie)"
                className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
              <input
                type="text"
                required
                minLength={3}
                maxLength={32}
                value={famUser}
                onChange={(e) => setFamUser(e.target.value)}
                placeholder="Identifiant"
                className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
              <input
                type="password"
                required
                minLength={6}
                value={famPass}
                onChange={(e) => setFamPass(e.target.value)}
                placeholder="Mot de passe (6+ car.)"
                className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
            <button
              type="submit"
              disabled={famBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{famBusy ? 'Création...' : 'Créer le compte membre'}</span>
            </button>
          </form>
        )}
      </div>

      <ClientAccessControlModal
        user={controllingUser}
        authToken={authToken}
        catalog={catalogItems}
        onClose={() => setControllingUser(null)}
        onUpdated={(updated) => {
          setControllingUser(updated);
          setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
        }}
        onDeleted={(deletedId) => {
          setUsers((prev) => prev.filter((u) => u.id !== deletedId));
        }}
      />
    </div>
  );
}
