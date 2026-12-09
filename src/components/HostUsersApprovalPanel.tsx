import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Clock,
  Copy,
  Film,
  History,
  KeyRound,
  Laptop,
  Link2,
  Lock,
  Monitor,
  Music,
  Radio,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Tv,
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
  AdminPlayOnUserOverview,
  AuthState,
  DeviceType,
  HostInviteCode,
  MediaItem,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
} from '../types/media';
import {
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
} from '../utils/format';

interface HostUsersApprovalPanelProps {
  mode: 'pending' | 'users';
  authState: AuthState;
  authToken: string | null;
  network: NetworkStatus | null;
  privacy: PrivacyConfig | null;
  onSavePrivacy: (patch: Partial<PrivacyConfig>) => Promise<void>;
  onOpenAuthModal: () => void;
  onCountsChanged?: (counts: { pendingCount: number; usersCount: number; liveCount: number }) => void;
  onSwitchToUsersTab?: () => void;
  onSwitchToPendingTab?: () => void;
}

function DeviceIcon({ type }: { type: DeviceType }) {
  switch (type) {
    case 'android':
    case 'ios':
      return <Smartphone className="w-4 h-4 text-[#38BDF8]" />;
    case 'firestick':
    case 'tv':
      return <Tv className="w-4 h-4 text-[#FB923C]" />;
    case 'windows':
    case 'macos':
    case 'linux':
      return <Laptop className="w-4 h-4 text-[#22C55E]" />;
    default:
      return <Monitor className="w-4 h-4 text-[#9AA3B2]" />;
  }
}

export function HostUsersApprovalPanel({
  mode,
  authState,
  authToken,
  network,
  privacy,
  onSavePrivacy,
  onOpenAuthModal,
  onCountsChanged,
  onSwitchToUsersTab,
  onSwitchToPendingTab,
}: HostUsersApprovalPanelProps) {
  const [serverInstanceId, setServerInstanceId] = useState(authState.serverInstanceId || '');
  const [serverName, setServerName] = useState(network?.serverName || 'PlayOn Windows Host');
  const [pendingInvites, setPendingInvites] = useState<HostInviteCode[]>([]);
  const [approvedInvites, setApprovedInvites] = useState<HostInviteCode[]>([]);
  const [pendingUsers, setPendingUsers] = useState<PublicUser[]>([]);
  const [usersOverview, setUsersOverview] = useState<AdminPlayOnUserOverview[]>([]);

  const [labelInput, setLabelInput] = useState('');
  const [expiresHours, setExpiresHours] = useState<string>('168');
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedUserIds, setExpandedUserIds] = useState<Set<string>>(() => new Set());
  const [catalogItems, setCatalogItems] = useState<MediaItem[]>([]);
  const [controllingUser, setControllingUser] = useState<PublicUser | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  const [newClientName, setNewClientName] = useState('');
  const [newClientUser, setNewClientUser] = useState('');
  const [newClientPass, setNewClientPass] = useState('');
  const [creatingClient, setCreatingClient] = useState(false);

  const isAdmin = !authState.hasAdmin || authState.user?.role === 'admin';

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const [invRes, ovRes, mediaRes] = await Promise.all([
        fetch('/api/invites', { headers }),
        fetch('/api/admin/users-overview', { headers }),
        fetch('/api/media', { headers }),
      ]);

      let nextPendingCount = 0;
      let nextUsersCount = 0;
      let nextLiveCount = 0;

      if (invRes.ok) {
        const invJson = (await invRes.json()) as {
          serverInstanceId: string;
          serverName: string;
          pendingInvites: HostInviteCode[];
          approvedInvites: HostInviteCode[];
          pendingUsers: PublicUser[];
        };
        setServerInstanceId(invJson.serverInstanceId || '');
        setServerName(invJson.serverName || 'PlayOn Windows Host');
        setPendingInvites(invJson.pendingInvites || []);
        setApprovedInvites(invJson.approvedInvites || []);
        setPendingUsers(invJson.pendingUsers || []);
        nextPendingCount =
          (invJson.pendingInvites?.length || 0) + (invJson.pendingUsers?.length || 0);
      }

      if (ovRes.ok) {
        const ovJson = (await ovRes.json()) as {
          serverInstanceId: string;
          serverName: string;
          users: AdminPlayOnUserOverview[];
        };
        const list = ovJson.users || [];
        setUsersOverview(list);
        nextUsersCount = list.length;
        nextLiveCount = list.reduce((sum, u) => sum + u.nowPlaying.length, 0);
        setExpandedUserIds((prev) => {
          if (prev.size > 0) return prev;
          return new Set(list.slice(0, 3).map((u) => u.user.id));
        });
      }

      if (mediaRes.ok) {
        const mediaJson = (await mediaRes.json()) as { items?: MediaItem[] };
        setCatalogItems(mediaJson.items || []);
      }

      onCountsChanged?.({
        pendingCount: nextPendingCount,
        usersCount: nextUsersCount,
        liveCount: nextLiveCount,
      });
    } catch {
      // Ignore transient refresh failure
    } finally {
      setLoading(false);
    }
  }, [isAdmin, authToken, onCountsChanged]);

  useEffect(() => {
    loadAll();
    const timer = window.setInterval(() => {
      loadAll();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  const shareBaseUrl =
    network?.externalUrl ||
    network?.lanUrls?.[0] ||
    (typeof window !== 'undefined' ? window.location.origin : '');

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(''), 1800);
  };

  const handleCreateCode = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/invites', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          label: labelInput.trim() || 'Invité foyer',
          expiresInHours: Number(expiresHours) || 0,
        }),
      });
      const data = (await res.json()) as { invite?: HostInviteCode; error?: string };
      if (!res.ok || !data.invite) {
        setError(data.error || 'Impossible de générer le code unique.');
        return;
      }
      setLabelInput('');
      setFeedback(
        `Code unique ${data.invite.code} généré et relié à votre serveur (${data.invite.serverInstanceId}).`
      );
      await loadAll();
    } catch {
      setError('Erreur réseau lors de la création du code.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeCode = async (id: string) => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/invites/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    if (res.ok) {
      await loadAll();
    }
  };

  const handleApprovePending = async (id: string) => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/invites/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers,
    });
    if (res.ok) {
      setFeedback('Utilisateur approuvé et transféré vers Utilisateurs PlayOn.');
      await loadAll();
      onSwitchToUsersTab?.();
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
      await loadAll();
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
      setConfirmDeleteUserId(null);
      await loadAll();
    }
  };

  const handleCreateClientAccount = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingClient(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/users/family', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          displayName: newClientName.trim() || newClientUser.trim(),
          username: newClientUser.trim().toLowerCase(),
          password: newClientPass,
        }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de créer ce compte client.');
        return;
      }
      setNewClientName('');
      setNewClientUser('');
      setNewClientPass('');
      setFeedback(
        `Client ${data.user.displayName} créé. Cliquez sur « Contrôler » pour limiter ses jours, catégories ou médias.`
      );
      await loadAll();
    } catch {
      setError('Erreur réseau lors de la création du client.');
    } finally {
      setCreatingClient(false);
    }
  };

  const toggleExpanded = (userId: string) => {
    setExpandedUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const filteredOverview = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return usersOverview;
    return usersOverview.filter((ov) => {
      const matchUser =
        ov.user.displayName.toLowerCase().includes(q) ||
        ov.user.username.toLowerCase().includes(q) ||
        (ov.inviteCode?.code || ov.user.inviteCode || '').toLowerCase().includes(q) ||
        (ov.inviteCode?.label || '').toLowerCase().includes(q);
      const matchHousehold = ov.householdProfiles.some(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.username || '').toLowerCase().includes(q)
      );
      const matchDevices = ov.devices.some((d) => d.deviceName.toLowerCase().includes(q));
      return matchUser || matchHousehold || matchDevices;
    });
  }, [usersOverview, searchQuery]);

  if (!isAdmin) {
    return (
      <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 text-center space-y-3">
        <Lock className="w-6 h-6 text-[#FB923C] mx-auto" />
        <p className="text-sm font-medium text-[#F4F5F7]">
          Connexion Hôte Administrateur requise pour gérer les codes uniques et utilisateurs.
        </p>
        <button
          type="button"
          onClick={onOpenAuthModal}
          className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
        >
          Se connecter en tant qu’Hôte
        </button>
      </div>
    );
  }

  if (mode === 'pending') {
    return (
      <div className="space-y-6">
        {/* Server Binding Summary & Create Unique Code */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-[#FB923C]" />
                <h2 className="text-lg font-semibold text-[#F4F5F7]">
                  Utilisateurs à approuver · Codes uniques serveur
                </h2>
              </div>
              <p className="text-xs text-[#9AA3B2]">
                Générez un code unique relié à votre serveur Windows. Dès qu’un utilisateur utilise ce code, son compte est approuvé et transféré automatiquement dans l’onglet <strong className="text-[#F4F5F7]">Utilisateurs PlayOn</strong>.
              </p>
            </div>

            <div className="px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs shrink-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[#22C55E] font-medium">
                <Server className="w-3.5 h-3.5" />
                <span>{serverName}</span>
              </div>
              <p className="font-mono text-[11px] text-[#9AA3B2]">
                ID Serveur : {serverInstanceId || 'local'}
              </p>
            </div>
          </div>

          <label className="flex items-start justify-between gap-4 p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#F4F5F7]">
                Exiger un code unique du serveur pour toute nouvelle inscription
              </p>
              <p className="text-xs text-[#9AA3B2]">
                Seuls les proches disposant d’un code unique généré ci-dessous peuvent créer un compte et accéder aux médias.
              </p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(privacy?.requireInviteCode)}
              onChange={(e) => {
                if (!authState.hasAdmin && e.target.checked) {
                  onOpenAuthModal();
                  return;
                }
                onSavePrivacy({
                  requireInviteCode: e.target.checked,
                  ...(e.target.checked ? { requireAuthForMedia: true } : {}),
                });
              }}
              className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
            />
          </label>

          <form
            onSubmit={handleCreateCode}
            className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3"
          >
            <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#FB923C]" />
              <span>Créer un code unique relié à mon serveur</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                maxLength={64}
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="Nom / Foyer invité (ex. Famille Julie)"
                className="sm:col-span-2 px-3.5 py-2.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
              <select
                value={expiresHours}
                onChange={(e) => setExpiresHours(e.target.value)}
                className="px-3 py-2.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              >
                <option value="24">Expire dans 24 h</option>
                <option value="168">Expire dans 7 jours</option>
                <option value="720">Expire dans 30 jours</option>
                <option value="0">Sans expiration</option>
              </select>
            </div>

            {error && <p className="text-xs text-[#EF4444]">{error}</p>}
            {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}

            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{creating ? 'Génération...' : 'Générer un code unique'}</span>
            </button>
          </form>
        </div>

        {/* Pending Unique Codes List */}
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Codes uniques en attente d’utilisation ({pendingInvites.length})
              </h3>
              <p className="text-xs text-[#9AA3B2]">
                Partagez le code ou le lien d’invitation. Dès utilisation, il est transféré dans <strong className="text-[#F4F5F7]">Utilisateurs PlayOn</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
          </div>

          {pendingInvites.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#090B10] border border-white/[0.06] text-center space-y-2">
              <p className="text-sm text-[#9AA3B2]">
                Aucun code en attente pour le moment.
              </p>
              {approvedInvites.length > 0 && (
                <button
                  type="button"
                  onClick={onSwitchToUsersTab}
                  className="text-xs font-medium text-[#FDBA74] hover:underline cursor-pointer"
                >
                  Voir les {approvedInvites.length} utilisateur(s) transféré(s) dans Utilisateurs PlayOn →
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden">
              {pendingInvites.map((inv) => {
                const inviteUrl = `${shareBaseUrl.replace(/\/$/, '')}/?invite=${encodeURIComponent(
                  inv.code
                )}&mode=client`;
                return (
                  <div
                    key={inv.id}
                    className="p-4 bg-[#090B10]/60 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="px-3 py-1 rounded-lg bg-[#FB923C]/15 border border-[#FB923C]/40 font-mono text-sm font-bold tracking-wider text-[#FDBA74]">
                          {inv.code}
                        </span>
                        <span className="text-sm font-medium text-[#F4F5F7]">{inv.label}</span>
                        <span className="px-2 py-0.5 rounded bg-[#171C28] text-[11px] text-[#FDBA74]">
                          En attente d’activation
                        </span>
                      </div>
                      <p className="text-[11px] text-[#9AA3B2] font-mono truncate">
                        Relié à {inv.serverName} ({inv.serverInstanceId}) · Créé le{' '}
                        {formatHistoryTimestamp(Date.parse(inv.createdAt))}
                        {inv.expiresAt
                          ? ` · Expire le ${formatHistoryTimestamp(Date.parse(inv.expiresAt))}`
                          : ' · Sans expiration'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyText(`code-${inv.id}`, inv.code)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                      >
                        {copiedId === `code-${inv.id}` ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                            <span>Code copié</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copier code</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => copyText(`link-${inv.id}`, inviteUrl)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                      >
                        {copiedId === `link-${inv.id}` ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                            <span>Lien copié</span>
                          </>
                        ) : (
                          <>
                            <Link2 className="w-3.5 h-3.5" />
                            <span>Lien d’invitation</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRevokeCode(inv.id)}
                        title="Révoquer ce code"
                        className="p-2 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {pendingUsers.length > 0 && (
            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <h4 className="text-sm font-semibold text-[#F4F5F7]">
                Demandes en attente d’approbation ({pendingUsers.length})
              </h4>
              <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden">
                {pendingUsers.map((u) => (
                  <div
                    key={u.id}
                    className="p-3.5 bg-[#090B10]/60 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-[#F4F5F7]">{u.displayName}</p>
                      <p className="text-xs text-[#9AA3B2]">@{u.username}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleApprovePending(u.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#22C55E] text-[#090B10] text-xs font-semibold hover:bg-[#34D399] cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Approuver &amp; Transférer</span>
                      </button>
                      {confirmDeleteUserId === u.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#EF4444] text-white text-xs font-semibold cursor-pointer"
                          >
                            Confirmer
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteUserId(null)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#9AA3B2] cursor-pointer"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteUserId(u.id)}
                          title="Refuser / Effacer ce compte"
                          className="p-2 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // mode === 'users' -> Onglet "Utilisateurs PlayOn"
  const totalHouseholdProfiles = usersOverview.reduce(
    (sum, ov) => sum + ov.householdProfiles.length,
    0
  );
  const totalLive = usersOverview.reduce((sum, ov) => sum + ov.nowPlaying.length, 0);
  const totalDevices = usersOverview.reduce((sum, ov) => sum + ov.devices.length, 0);

  return (
    <div className="space-y-6">
      {/* Top Overview KPIs + Search */}
      <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Gestion des utilisateurs ({usersOverview.length})
              </h2>
            </div>
            <p className="text-xs text-[#9AA3B2]">
              Créez des comptes clients, contrôlez leurs accès (suspension, limite de jours, catégories, médias autorisés, mot de passe, suppression) et suivez leur activité en direct.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSwitchToPendingTab && (
              <button
                type="button"
                onClick={onSwitchToPendingTab}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Codes d’invitation</span>
              </button>
            )}
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#090B10] border border-white/[0.06] cursor-pointer">
            <div>
              <p className="text-xs font-medium text-[#F4F5F7]">Exiger un compte</p>
              <p className="text-[11px] text-[#9AA3B2]">Bloque l’accès média sans connexion</p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(privacy?.requireAuthForMedia)}
              onChange={(e) => {
                if (!authState.hasAdmin && e.target.checked) {
                  onOpenAuthModal();
                  return;
                }
                onSavePrivacy({ requireAuthForMedia: e.target.checked });
              }}
              className="accent-[#FB923C] w-4 h-4 mt-0.5 shrink-0"
            />
          </label>

          <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#090B10] border border-white/[0.06] cursor-pointer">
            <div>
              <p className="text-xs font-medium text-[#F4F5F7]">Inscription libre</p>
              <p className="text-[11px] text-[#9AA3B2]">Autoriser la création de compte</p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(privacy?.allowSelfRegistration)}
              onChange={(e) => onSavePrivacy({ allowSelfRegistration: e.target.checked })}
              className="accent-[#FB923C] w-4 h-4 mt-0.5 shrink-0"
            />
          </label>

          <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#090B10] border border-white/[0.06] cursor-pointer">
            <div>
              <p className="text-xs font-medium text-[#F4F5F7]">Code unique requis</p>
              <p className="text-[11px] text-[#9AA3B2]">Invitation obligatoire pour s’inscrire</p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(privacy?.requireInviteCode)}
              onChange={(e) => {
                if (!authState.hasAdmin && e.target.checked) {
                  onOpenAuthModal();
                  return;
                }
                onSavePrivacy({
                  requireInviteCode: e.target.checked,
                  ...(e.target.checked ? { requireAuthForMedia: true } : {}),
                });
              }}
              className="accent-[#FB923C] w-4 h-4 mt-0.5 shrink-0"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <p className="text-[11px] text-[#9AA3B2]">Utilisateurs approuvés</p>
            <p className="text-lg font-bold tabular-nums text-[#F4F5F7]">{usersOverview.length}</p>
          </div>
          <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <p className="text-[11px] text-[#9AA3B2]">Membres des foyers</p>
            <p className="text-lg font-bold tabular-nums text-[#FDBA74]">{totalHouseholdProfiles}</p>
          </div>
          <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <p className="text-[11px] text-[#9AA3B2]">En train d’écouter</p>
            <p className="text-lg font-bold tabular-nums text-[#22C55E]">{totalLive}</p>
          </div>
          <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <p className="text-[11px] text-[#9AA3B2]">Appareils détectés</p>
            <p className="text-lg font-bold tabular-nums text-[#38BDF8]">{totalDevices}</p>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filtrer par utilisateur, code unique (LS-...), membre du foyer ou appareil..."
            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
          />
        </div>

        {/* Inline Quick Create Client Account */}
        <form
          onSubmit={handleCreateClientAccount}
          className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3"
        >
          <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#FB923C]" />
            <span>Ajouter un client directement</span>
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              required
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              placeholder="Nom / Prénom (ex. Sophie)"
              className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
            <input
              type="text"
              required
              minLength={3}
              maxLength={32}
              value={newClientUser}
              onChange={(e) => setNewClientUser(e.target.value)}
              placeholder="Identifiant"
              className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
            <input
              type="password"
              required
              minLength={6}
              value={newClientPass}
              onChange={(e) => setNewClientPass(e.target.value)}
              placeholder="Mot de passe (6+ car.)"
              className="px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
            <button
              type="submit"
              disabled={creatingClient}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{creatingClient ? 'Création...' : 'Créer le client'}</span>
            </button>
          </div>
          {error && <p className="text-xs text-[#EF4444]">{error}</p>}
          {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
        </form>
      </div>

      {/* User Inspector Cards */}
      {filteredOverview.length === 0 ? (
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-8 text-center space-y-2">
          <Users className="w-8 h-8 text-[#9AA3B2] mx-auto" />
          <p className="text-sm font-medium text-[#F4F5F7]">
            Aucun utilisateur PlayOn correspondant.
          </p>
          <p className="text-xs text-[#9AA3B2]">
            Ajoutez un client ci-dessus ou créez un code unique dans l’onglet « Utilisateurs à approuver ».
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOverview.map((ov) => {
            const { user, inviteCode, householdProfiles, history, nowPlaying, devices } = ov;
            const expanded = expandedUserIds.has(user.id);
            const codeValue = inviteCode?.code || user.inviteCode;

            return (
              <div
                key={user.id}
                className="bg-[#11151E] border border-white/[0.08] rounded-2xl overflow-hidden"
              >
                {/* Card Header */}
                <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#11151E]">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-full playon-gradient-bg text-[#090B10] font-bold text-base flex items-center justify-center shrink-0">
                      {user.displayName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-base font-semibold text-[#F4F5F7] truncate">
                          {user.displayName}
                        </p>
                        <span className="text-xs font-mono text-[#9AA3B2]">@{user.username}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            user.role === 'admin'
                              ? 'bg-[#FB923C]/20 text-[#FDBA74]'
                              : 'bg-[#38BDF8]/15 text-[#38BDF8]'
                          }`}
                        >
                          {user.role === 'admin' ? 'Hôte Admin' : 'Utilisateur PlayOn'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            user.status === 'active'
                              ? 'bg-[#22C55E]/15 text-[#22C55E]'
                              : 'bg-[#EF4444]/15 text-[#EF4444]'
                          }`}
                        >
                          {user.status === 'active' ? 'Actif' : 'Suspendu'}
                        </span>
                        {user.role !== 'admin' && (() => {
                          const rem = getRemainingAccessInfo(user);
                          const permValues = user.permissions
                            ? Object.values(user.permissions)
                            : [];
                          const restrictedCount = permValues.filter((v) => v === false).length;
                          const playbackBlocked = user.permissions?.canWatchMedia === false;
                          return (
                            <>
                              {user.accessExpiresAt && (
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                                    rem.expired
                                      ? 'bg-[#EF4444]/15 text-[#FCA5A5]'
                                      : 'bg-[#FB923C]/15 text-[#FDBA74]'
                                  }`}
                                >
                                  {rem.label}
                                </span>
                              )}
                              {Array.isArray(user.allowedCategories) && (
                                <span className="px-2 py-0.5 rounded bg-[#171C28] border border-white/10 text-[10px] text-[#D1D5DB]">
                                  {user.allowedCategories.length} cat.
                                </span>
                              )}
                              {Array.isArray(user.allowedMediaIds) && (
                                <span className="px-2 py-0.5 rounded bg-[#171C28] border border-white/10 text-[10px] text-[#D1D5DB]">
                                  {user.allowedMediaIds.length} média(s)
                                </span>
                              )}
                              {playbackBlocked ? (
                                <span className="px-2 py-0.5 rounded bg-[#EF4444]/15 border border-[#EF4444]/30 text-[10px] font-medium text-[#FCA5A5]">
                                  Lecture bloquée
                                </span>
                              ) : restrictedCount > 0 ? (
                                <span className="px-2 py-0.5 rounded bg-[#FB923C]/15 border border-[#FB923C]/30 text-[10px] text-[#FDBA74]">
                                  {restrictedCount} restriction{restrictedCount > 1 ? 's' : ''}
                                </span>
                              ) : null}
                            </>
                          );
                        })()}
                        {codeValue && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#090B10] border border-[#FB923C]/40 font-mono text-[11px] text-[#FDBA74]">
                            <KeyRound className="w-3 h-3" />
                            <span>{codeValue}</span>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#9AA3B2]">
                        {inviteCode && (
                          <span>
                            Invitation : <strong className="text-[#D1D5DB]">{inviteCode.label}</strong>
                            {inviteCode.redeemedAt
                              ? ` · Activé le ${formatHistoryTimestamp(Date.parse(inviteCode.redeemedAt))}`
                              : ''}
                          </span>
                        )}
                        <span className="tabular-nums">{householdProfiles.length} profil(s) foyer</span>
                        <span className="tabular-nums">{history.length} écoute(s)</span>
                        <span className="tabular-nums">{devices.length} appareil(s)</span>
                      </div>

                      {nowPlaying.length > 0 && (
                        <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#22C55E] mt-1">
                          <Radio className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            En train d’écouter :{' '}
                            <strong>{nowPlaying[0].mediaTitle}</strong> ({nowPlaying[0].profileName}{' '}
                            · {nowPlaying[0].deviceName})
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleExpanded(user.id)}
                      className="px-3.5 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                    >
                      {expanded ? 'Masquer les détails' : 'Voir foyer, historique & appareils'}
                    </button>

                    {user.role !== 'admin' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setControllingUser(user)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Contrôler</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleUserStatus(user)}
                          title={user.status === 'active' ? 'Suspendre' : 'Réactiver'}
                          className="p-2 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                        >
                          {user.status === 'active' ? (
                            <UserX className="w-4 h-4" />
                          ) : (
                            <UserCheck className="w-4 h-4" />
                          )}
                        </button>
                        {confirmDeleteUserId === user.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(user)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#EF4444] text-white text-xs font-semibold cursor-pointer"
                            >
                              Confirmer
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUserId(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#9AA3B2] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteUserId(user.id)}
                            title="Supprimer l’utilisateur"
                            className="p-2 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Expanded 4-panel Admin Inspector */}
                {expanded && (
                  <div className="border-t border-white/[0.08] bg-[#090B10]/60 p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* 1. Noms des utilisateurs du foyer */}
                    <div className="p-4 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#FDBA74] flex items-center gap-2">
                          <Users className="w-3.5 h-3.5" />
                          <span>Noms des utilisateurs du foyer ({householdProfiles.length})</span>
                        </h3>
                        {codeValue && (
                          <span className="font-mono text-[10px] text-[#9AA3B2]">
                            Code : {codeValue}
                          </span>
                        )}
                      </div>

                      {householdProfiles.length === 0 ? (
                        <p className="text-xs text-[#6B7280]">Aucun profil de foyer créé.</p>
                      ) : (
                        <div className="space-y-2">
                          {householdProfiles.map((prof) => (
                            <div
                              key={prof.id}
                              className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#090B10] border border-white/[0.06]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className="w-7 h-7 rounded-full text-[#090B10] text-xs font-bold flex items-center justify-center shrink-0"
                                  style={{ backgroundColor: prof.avatarColor || '#FB923C' }}
                                >
                                  {prof.name.slice(0, 1).toUpperCase()}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                                    {prof.name}
                                  </p>
                                  <p className="text-[11px] font-mono text-[#9AA3B2] truncate">
                                    @{prof.username || prof.linkedUsername || 'profil'}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {prof.isKids && (
                                  <span className="px-2 py-0.5 rounded bg-[#38BDF8]/15 text-[10px] font-semibold text-[#38BDF8]">
                                    Enfant
                                  </span>
                                )}
                                {prof.hasPin && (
                                  <span
                                    title="Protégé par NIP"
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5 text-[10px] text-[#FDBA74]"
                                  >
                                    <Lock className="w-2.5 h-2.5" />
                                    <span>NIP</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 2. En train d'écouter / regarder */}
                    <div className="p-4 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#22C55E] flex items-center gap-2">
                        <Radio className="w-3.5 h-3.5" />
                        <span>En train d’écouter / regarder ({nowPlaying.length})</span>
                      </h3>

                      {nowPlaying.length === 0 ? (
                        <p className="text-xs text-[#6B7280] py-2">
                          Aucune lecture active en ce moment pour ce compte.
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {nowPlaying.map((np) => {
                            const epLabel = formatSeriesEpisodeLabel(np);
                            const pct =
                              np.durationSec > 0
                                ? Math.min(100, Math.round((np.positionSec / np.durationSec) * 100))
                                : 0;
                            return (
                              <div
                                key={np.sessionKey}
                                className="flex items-center gap-3 p-2.5 rounded-lg bg-[#090B10] border border-[#22C55E]/25"
                              >
                                <div className="w-12 h-14 rounded overflow-hidden bg-[#171C28] shrink-0 flex items-center justify-center">
                                  {np.posterUrl ? (
                                    <img
                                      src={np.posterUrl}
                                      alt={np.mediaTitle}
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : np.mediaKind === 'audio' ? (
                                    <Music className="w-4 h-4 text-[#FB923C]" />
                                  ) : (
                                    <Film className="w-4 h-4 text-[#9AA3B2]" />
                                  )}
                                </div>
                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                                      {np.mediaTitle}
                                    </p>
                                    <span
                                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                                        np.status === 'playing'
                                          ? 'bg-[#22C55E]/15 text-[#22C55E]'
                                          : 'bg-[#FB923C]/15 text-[#FDBA74]'
                                      }`}
                                    >
                                      {np.status === 'playing' ? 'Lecture' : 'Pause'}
                                    </span>
                                  </div>
                                  {epLabel && (
                                    <p className="text-[11px] text-[#FDBA74] truncate">{epLabel}</p>
                                  )}
                                  <p className="text-[11px] text-[#9AA3B2] truncate">
                                    Profil : <strong className="text-[#D1D5DB]">{np.profileName}</strong> · Appareil : {np.deviceName}
                                  </p>
                                  <div className="flex items-center gap-2">
                                    <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
                                      <div
                                        className="h-full bg-[#22C55E]"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                    <span className="text-[10px] font-mono tabular-nums text-[#9AA3B2] shrink-0">
                                      {formatDuration(np.positionSec)}
                                      {np.durationSec > 0 ? ` / ${formatDuration(np.durationSec)}` : ''}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 3. Historique des écoutes (avec cover art, titre, série/saison/épisode) */}
                    <div className="p-4 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#F4F5F7] flex items-center gap-2">
                        <History className="w-3.5 h-3.5 text-[#FB923C]" />
                        <span>Historique des écoutes ({history.length})</span>
                      </h3>

                      {history.length === 0 ? (
                        <p className="text-xs text-[#6B7280] py-2">
                          Aucun média lu pour ce foyer pour l’instant.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-64 overflow-y-auto playon-scroll pr-1">
                          {history.map(({ profileId, profileName, entry }) => {
                            const seriesLabel = formatSeriesEpisodeLabel(entry);
                            const pct =
                              entry.durationSec > 0
                                ? Math.min(100, Math.round((entry.positionSec / entry.durationSec) * 100))
                                : 0;
                            return (
                              <div
                                key={`${profileId}-${entry.mediaId}`}
                                className="flex items-center gap-3 p-2.5 rounded-lg bg-[#090B10] border border-white/[0.06]"
                              >
                                <div className="w-11 h-14 rounded overflow-hidden bg-[#171C28] shrink-0 flex items-center justify-center">
                                  {entry.posterUrl ? (
                                    <img
                                      src={entry.posterUrl}
                                      alt={entry.title || entry.mediaId}
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : entry.mediaKind === 'audio' ? (
                                    <Music className="w-4 h-4 text-[#FB923C]" />
                                  ) : (
                                    <Film className="w-4 h-4 text-[#9AA3B2]" />
                                  )}
                                </div>

                                <div className="flex-1 min-w-0 space-y-0.5">
                                  <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                                    {entry.title || entry.mediaId}
                                  </p>
                                  {seriesLabel && (
                                    <p className="text-[11px] font-medium text-[#FDBA74] truncate">
                                      {seriesLabel}
                                    </p>
                                  )}
                                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#9AA3B2]">
                                    <span>Par {profileName}</span>
                                    <span className="font-mono tabular-nums">
                                      {formatDuration(entry.positionSec)}
                                      {entry.durationSec > 0
                                        ? ` / ${formatDuration(entry.durationSec)}`
                                        : ''}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="w-2.5 h-2.5" />
                                      {formatHistoryTimestamp(entry.updatedAt)}
                                    </span>
                                  </div>
                                  {entry.durationSec > 0 && (
                                    <div className="h-1 rounded-full bg-white/10 overflow-hidden mt-1">
                                      <div
                                        className="h-full playon-gradient-bar"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 4. Appareils connectés / utilisés */}
                    <div className="p-4 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8] flex items-center gap-2">
                        <Monitor className="w-3.5 h-3.5" />
                        <span>Appareils ({devices.length})</span>
                      </h3>

                      {devices.length === 0 ? (
                        <p className="text-xs text-[#6B7280] py-2">
                          Aucun appareil enregistré pour cet utilisateur.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-64 overflow-y-auto playon-scroll pr-1">
                          {devices.map((dev) => (
                            <div
                              key={dev.id}
                              className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-[#090B10] border border-white/[0.06]"
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <div className="p-2 rounded-lg bg-[#171C28] shrink-0 mt-0.5">
                                  <DeviceIcon type={dev.deviceType} />
                                </div>
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                                    {dev.deviceName}
                                  </p>
                                  <p className="text-[11px] text-[#9AA3B2] truncate">
                                    {dev.osName} · {dev.browserOrApp} · IP {dev.ipAddress}
                                  </p>
                                  {dev.lastMediaTitle && (
                                    <p className="text-[11px] text-[#D1D5DB] truncate">
                                      Dernier média : {dev.lastMediaTitle}
                                    </p>
                                  )}
                                  <p className="text-[10px] text-[#6B7280]">
                                    Vu le {formatHistoryTimestamp(Date.parse(dev.lastSeenAt))}
                                  </p>
                                </div>
                              </div>

                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                                  dev.isOnline
                                    ? 'bg-[#22C55E]/15 text-[#22C55E]'
                                    : 'bg-white/5 text-[#9AA3B2]'
                                }`}
                              >
                                {dev.isOnline ? 'En ligne' : 'Hors ligne'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ClientAccessControlModal
        user={controllingUser}
        authToken={authToken}
        catalog={catalogItems}
        onClose={() => setControllingUser(null)}
        onUpdated={(updated) => {
          setControllingUser(updated);
          setUsersOverview((prev) =>
            prev.map((ov) => (ov.user.id === updated.id ? { ...ov, user: updated } : ov))
          );
          void loadAll();
        }}
        onDeleted={(deletedId) => {
          setUsersOverview((prev) => prev.filter((ov) => ov.user.id !== deletedId));
          void loadAll();
        }}
      />
    </div>
  );
}
