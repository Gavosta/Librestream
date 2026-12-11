import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Ban,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Dices,
  Eye,
  EyeOff,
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
  X,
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
  MediaCategory,
  MediaItem,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
} from '../types/media';
import {
  formatDateTimeFr,
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
  formatWatchHours,
  getFastCoverUrl,
} from '../utils/format';

const ALL_CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];

interface HostUsersApprovalPanelProps {
  mode: 'pending' | 'users';
  authState: AuthState;
  authToken: string | null;
  network: NetworkStatus | null;
  privacy: PrivacyConfig | null;
  onSavePrivacy?: (patch: Partial<PrivacyConfig>) => Promise<void>;
  onOpenAuthModal: () => void;
  onCountsChanged?: (counts: { pendingCount: number; usersCount: number; liveCount: number }) => void;
  onSwitchToUsersTab?: () => void;
  onSwitchToPendingTab?: () => void;
  onSwitchToNetworkTab?: () => void;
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
  onOpenAuthModal,
  onCountsChanged,
  onSwitchToUsersTab,
  onSwitchToPendingTab,
  onSwitchToNetworkTab,
}: HostUsersApprovalPanelProps) {
  const [serverInstanceId, setServerInstanceId] = useState(authState.serverInstanceId || '');
  const [serverName, setServerName] = useState(network?.serverName || 'PlayOn Windows Host');
  const [pendingInvites, setPendingInvites] = useState<HostInviteCode[]>([]);
  const [approvedInvites, setApprovedInvites] = useState<HostInviteCode[]>([]);
  const [pendingUsers, setPendingUsers] = useState<PublicUser[]>([]);
  const [usersOverview, setUsersOverview] = useState<AdminPlayOnUserOverview[]>([]);

  const [labelInput, setLabelInput] = useState('');
  const [expiresHours, setExpiresHours] = useState<string>('168');
  const [inviteAllCategories, setInviteAllCategories] = useState<boolean>(true);
  const [inviteAllowedCategories, setInviteAllowedCategories] = useState<MediaCategory[]>(ALL_CATEGORIES);
  const [inviteDurationMode, setInviteDurationMode] = useState<'unlimited' | 'days'>('unlimited');
  const [inviteAccessDays, setInviteAccessDays] = useState<string>('30');
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'clients' | 'active' | 'suspended' | 'live'>(
    'all'
  );
  const [expandedUserIds, setExpandedUserIds] = useState<Set<string>>(() => new Set());
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkCustomDays, setBulkCustomDays] = useState<string>('30');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [catalogItems, setCatalogItems] = useState<MediaItem[]>([]);
  const [controllingUser, setControllingUser] = useState<PublicUser | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [inlineCatEditUserId, setInlineCatEditUserId] = useState<string | null>(null);
  const [inlineCatDraft, setInlineCatDraft] = useState<MediaCategory[]>(ALL_CATEGORIES);
  const [inlineDaysDraftByUser, setInlineDaysDraftByUser] = useState<Record<string, string>>({});
  const [inlineSavingUserId, setInlineSavingUserId] = useState<string | null>(null);

  // In-memory session credential helper (never persisted in plaintext)
  const [sessionCredentials, setSessionCredentials] = useState<Record<string, string>>({});
  const [visibleSessionPwdIds, setVisibleSessionPwdIds] = useState<Set<string>>(() => new Set());
  const [passwordTargetUser, setPasswordTargetUser] = useState<PublicUser | null>(null);
  const [modalNewPassword, setModalNewPassword] = useState('');
  const [modalShowPassword, setModalShowPassword] = useState(true);
  const [savingModalPassword, setSavingModalPassword] = useState(false);

  // Dedicated Watch History Modal
  const [historyModalUserId, setHistoryModalUserId] = useState<string | null>(null);
  const [historyProfileFilter, setHistoryProfileFilter] = useState<string>('all');

  const [newClientName, setNewClientName] = useState('');
  const [newClientUser, setNewClientUser] = useState('');
  const [newClientPass, setNewClientPass] = useState('');
  const [newClientRole, setNewClientRole] = useState<'viewer' | 'admin'>('viewer');
  const [newClientAllCategories, setNewClientAllCategories] = useState<boolean>(true);
  const [newClientCategories, setNewClientCategories] = useState<MediaCategory[]>(ALL_CATEGORIES);
  const [newClientDurationMode, setNewClientDurationMode] = useState<'unlimited' | 'days'>('unlimited');
  const [newClientDays, setNewClientDays] = useState<string>('30');
  const [creatingClient, setCreatingClient] = useState(false);

  const isAdmin = !authState.hasAdmin || authState.user?.role === 'admin';
  const activeAdminCount = useMemo(
    () =>
      usersOverview.filter(
        (ov) => ov.user.role === 'admin' && ov.user.status === 'active'
      ).length,
    [usersOverview]
  );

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
        setLoadError('');
        nextUsersCount = list.length;
        nextLiveCount = list.reduce((sum, u) => sum + u.nowPlaying.length, 0);
        setExpandedUserIds((prev) => {
          if (prev.size > 0) return prev;
          return new Set(list.slice(0, 3).map((u) => u.user.id));
        });
      } else {
        const errJson = (await ovRes.json().catch(() => ({}))) as { error?: string };
        setLoadError(
          errJson.error ||
            `Impossible de charger la liste des utilisateurs (HTTP ${ovRes.status}).`
        );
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
      setLoadError('Erreur réseau lors du chargement des comptes utilisateurs.');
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
          accessDaysLimit:
            inviteDurationMode === 'days'
              ? Math.max(1, Math.min(3650, Math.round(Number(inviteAccessDays) || 1)))
              : null,
          allowedCategories: inviteAllCategories ? null : inviteAllowedCategories,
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
      const chosenPass = newClientPass;
      const parsedDays =
        newClientDurationMode === 'days'
          ? Math.max(1, Math.min(3650, Math.round(Number(newClientDays) || 1)))
          : null;
      const res = await fetch('/api/users/family', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          displayName: newClientName.trim() || newClientUser.trim(),
          username: newClientUser.trim().toLowerCase(),
          password: chosenPass,
          role: newClientRole,
          ownHouseholdOnly: true,
          accessDaysLimit: newClientRole === 'admin' ? null : parsedDays,
          allowedCategories:
            newClientRole === 'admin' || newClientAllCategories ? null : newClientCategories,
        }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de créer ce compte.');
        return;
      }
      setSessionCredentials((prev) => ({ ...prev, [data.user!.id]: chosenPass }));
      const createdWasAdmin = newClientRole === 'admin';
      setNewClientName('');
      setNewClientUser('');
      setNewClientPass('');
      setNewClientRole('viewer');
      setNewClientAllCategories(true);
      setNewClientCategories(ALL_CATEGORIES);
      setNewClientDurationMode('unlimited');
      setNewClientDays('30');
      setFeedback(
        createdWasAdmin
          ? `Administrateur ${data.user.displayName} (@${data.user.username}) ajouté et validé par le propriétaire.`
          : `Client ${data.user.displayName} (@${data.user.username}) créé avec ses restrictions.`
      );
      await loadAll();
    } catch {
      setError('Erreur réseau lors de la création du compte.');
    } finally {
      setCreatingClient(false);
    }
  };

  const handleQuickPatchUser = async (
    target: PublicUser,
    payload: Record<string, unknown>,
    successMsg: string
  ) => {
    setInlineSavingUserId(target.id);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(target.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de modifier les restrictions.');
        return;
      }
      setUsersOverview((prev) =>
        prev.map((ov) => (ov.user.id === data.user!.id ? { ...ov, user: data.user! } : ov))
      );
      setFeedback(successMsg);
    } catch {
      setError('Erreur réseau lors de la mise à jour des restrictions.');
    } finally {
      setInlineSavingUserId(null);
    }
  };

  const generateReadablePassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#';
    const arr = new Uint32Array(12);
    crypto.getRandomValues(arr);
    return Array.from(arr, (n) => chars[n % chars.length]).join('');
  };

  const handleSaveModalPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordTargetUser || modalNewPassword.length < 6) return;
    setSavingModalPassword(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/users/${encodeURIComponent(passwordTargetUser.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ newPassword: modalNewPassword }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Impossible de modifier le mot de passe.');
        return;
      }
      setSessionCredentials((prev) => ({ ...prev, [passwordTargetUser.id]: modalNewPassword }));
      setVisibleSessionPwdIds((prev) => new Set(prev).add(passwordTargetUser.id));
      setFeedback(
        `Mot de passe mis à jour pour @${passwordTargetUser.username}. L’ancienne session a été révoquée.`
      );
      setPasswordTargetUser(null);
      setModalNewPassword('');
      await loadAll();
    } catch {
      setError('Erreur réseau lors de la modification du mot de passe.');
    } finally {
      setSavingModalPassword(false);
    }
  };

  const handleBulkAction = async (
    action:
      | 'suspend'
      | 'activate'
      | 'block_playback'
      | 'allow_playback'
      | 'limit_days'
      | 'set_categories'
      | 'delete',
    days?: number,
    allowedCategories?: MediaCategory[] | null
  ) => {
    const ids = Array.from(selectedUserIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/users/bulk-action', {
        method: 'POST',
        headers,
        body: JSON.stringify({ userIds: ids, action, days, allowedCategories }),
      });
      const data = (await res.json()) as { ok?: boolean; affectedCount?: number; error?: string };
      if (!res.ok) {
        setError(data.error || 'Impossible d’appliquer l’action sur la sélection.');
        return;
      }
      const actionLabels: Record<typeof action, string> = {
        suspend: 'accès suspendu(s)',
        activate: 'compte(s) réactivé(s)',
        block_playback: 'lecture(s) bloquée(s)',
        allow_playback: 'lecture(s) autorisée(s)',
        limit_days: days ? `limité(s) à ${days} jour(s)` : 'durée passée à Indéfini',
        set_categories:
          allowedCategories === null
            ? 'toutes catégories autorisées (Oui)'
            : `catégories limitées (${allowedCategories?.length || 0})`,
        delete: 'supprimé(s) du serveur',
      };
      setFeedback(`${data.affectedCount || ids.length} client(s) : ${actionLabels[action]}.`);
      setSelectedUserIds(new Set());
      setConfirmBulkDelete(false);
      await loadAll();
    } catch {
      setError('Erreur réseau lors de l’action groupée.');
    } finally {
      setBulkBusy(false);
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

  const toggleSelectedUser = (userId: string) => {
    setSelectedUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const normalizeSearch = (val?: string | null) =>
    (val || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  const normalizedQuery = normalizeSearch(searchQuery).replace(/^@+/, '');
  const isSearching = normalizedQuery.length > 0;

  const filteredOverview = useMemo(() => {
    const q = normalizedQuery;
    return usersOverview.filter((ov) => {
      if (roleFilter === 'clients' && ov.user.role === 'admin') return false;
      if (roleFilter === 'active' && ov.user.status !== 'active') return false;
      if (roleFilter === 'suspended' && ov.user.status !== 'suspended') return false;
      if (roleFilter === 'live' && ov.nowPlaying.length === 0) return false;

      if (!q) return true;
      const matchUser =
        normalizeSearch(ov.user.displayName).includes(q) ||
        normalizeSearch(ov.user.username).includes(q) ||
        normalizeSearch(ov.user.id).includes(q) ||
        normalizeSearch(ov.inviteCode?.code || ov.user.inviteCode).includes(q) ||
        normalizeSearch(ov.inviteCode?.label).includes(q);
      const matchHousehold = (ov.householdProfiles || []).some(
        (p) =>
          normalizeSearch(p.name).includes(q) ||
          normalizeSearch(p.username).includes(q) ||
          normalizeSearch(p.linkedUsername).includes(q)
      );
      const matchDevices = (ov.devices || []).some(
        (d) =>
          normalizeSearch(d.deviceName).includes(q) ||
          normalizeSearch(d.osName).includes(q) ||
          normalizeSearch(d.ipAddress).includes(q) ||
          normalizeSearch(d.browserOrApp).includes(q)
      );
      const matchLive = (ov.nowPlaying || []).some(
        (np) =>
          normalizeSearch(np.mediaTitle).includes(q) ||
          normalizeSearch(np.profileName).includes(q)
      );
      const matchHistory = (ov.history || []).some(
        (h) =>
          normalizeSearch(h.entry?.title).includes(q) ||
          normalizeSearch(h.entry?.seriesName).includes(q) ||
          normalizeSearch(h.profileName).includes(q)
      );
      return matchUser || matchHousehold || matchDevices || matchLive || matchHistory;
    });
  }, [usersOverview, normalizedQuery, roleFilter]);

  useEffect(() => {
    if (!normalizedQuery || filteredOverview.length === 0) return;
    setExpandedUserIds((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const ov of filteredOverview) {
        if (!next.has(ov.user.id)) {
          next.add(ov.user.id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [normalizedQuery, filteredOverview]);

  const matchingPendingUsers = useMemo(() => {
    if (!normalizedQuery) return [];
    return pendingUsers.filter(
      (u) =>
        normalizeSearch(u.displayName).includes(normalizedQuery) ||
        normalizeSearch(u.username).includes(normalizedQuery)
    );
  }, [pendingUsers, normalizedQuery]);

  const matchingPendingInvites = useMemo(() => {
    if (!normalizedQuery) return [];
    return pendingInvites.filter(
      (inv) =>
        normalizeSearch(inv.code).includes(normalizedQuery) ||
        normalizeSearch(inv.label).includes(normalizedQuery)
    );
  }, [pendingInvites, normalizedQuery]);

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

          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs">
            <p className="text-[#9AA3B2]">
              Inscription par code unique :{' '}
              <strong className={privacy?.requireInviteCode ? 'text-[#22C55E]' : 'text-[#FDBA74]'}>
                {privacy?.requireInviteCode ? 'Obligatoire' : 'Optionnelle'}
              </strong>
            </p>
            {onSwitchToNetworkTab && (
              <button
                type="button"
                onClick={onSwitchToNetworkTab}
                className="text-xs font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap"
              >
                Régler dans Réseau &amp; Confidentialité →
              </button>
            )}
          </div>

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
                <option value="24">Code valide 24 h</option>
                <option value="168">Code valide 7 jours</option>
                <option value="720">Code valide 30 jours</option>
                <option value="0">Code sans expiration</option>
              </select>
            </div>

            <div className="pt-2 border-t border-white/[0.06] grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[#9AA3B2]">Toutes les catégories :</span>
                  <button
                    type="button"
                    onClick={() => setInviteAllCategories(true)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                      inviteAllCategories
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                    }`}
                  >
                    Oui
                  </button>
                  <button
                    type="button"
                    onClick={() => setInviteAllCategories(false)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                      !inviteAllCategories
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                    }`}
                  >
                    Non (Choisir)
                  </button>
                </div>
                {!inviteAllCategories && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ALL_CATEGORIES.map((cat) => {
                      const active = inviteAllowedCategories.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() =>
                            setInviteAllowedCategories((prev) =>
                              prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
                            )
                          }
                          className={`px-2 py-1 rounded-md text-[11px] border cursor-pointer ${
                            active
                              ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                              : 'bg-[#11151E] border-white/10 text-[#9AA3B2]'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[#9AA3B2]">Accès au serveur :</span>
                <button
                  type="button"
                  onClick={() => setInviteDurationMode('unlimited')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    inviteDurationMode === 'unlimited'
                      ? 'playon-btn-primary'
                      : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                  }`}
                >
                  Indéfini
                </button>
                <button
                  type="button"
                  onClick={() => setInviteDurationMode('days')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    inviteDurationMode === 'days'
                      ? 'playon-btn-primary'
                      : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                  }`}
                >
                  X jours
                </button>
                {inviteDurationMode === 'days' && (
                  <div className="inline-flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={inviteAccessDays}
                      onChange={(e) => setInviteAccessDays(e.target.value)}
                      className="w-20 px-2.5 py-1 rounded-md bg-[#11151E] border border-white/15 text-[11px] font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <span className="text-[11px] text-[#9AA3B2]">jours</span>
                  </div>
                )}
              </div>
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
                      <p className="text-[11px] text-[#9AA3B2] font-mono">
                        Relié à {inv.serverName} ({inv.serverInstanceId}) · Créé le{' '}
                        {formatHistoryTimestamp(Date.parse(inv.createdAt))}
                        {inv.expiresAt
                          ? ` · Code expire le ${formatHistoryTimestamp(Date.parse(inv.expiresAt))}`
                          : ' · Code permanent'}
                        {' · '}
                        {Array.isArray(inv.allowedCategories)
                          ? `Catégories : ${inv.allowedCategories.join(', ') || 'Aucune'}`
                          : 'Toutes catégories (Oui)'}
                        {' · '}
                        {inv.accessDaysLimit
                          ? `Accès serveur : ${inv.accessDaysLimit} j`
                          : 'Accès serveur : Indéfini'}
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
  const totalWatchSecondsAll = usersOverview.reduce(
    (sum, ov) => sum + (ov.totalWatchSeconds || 0),
    0
  );
  const totalClientsOnlyCount = usersOverview.filter((ov) => ov.user.role !== 'admin').length;
  const suspendedCount = usersOverview.filter((ov) => ov.user.status === 'suspended').length;
  const selectableFilteredClients = filteredOverview.filter((ov) => ov.user.role !== 'admin');
  const allFilteredSelected =
    selectableFilteredClients.length > 0 &&
    selectableFilteredClients.every((ov) => selectedUserIds.has(ov.user.id));

  const historyModalOverview = historyModalUserId
    ? usersOverview.find((ov) => ov.user.id === historyModalUserId) || null
    : null;

  return (
    <div className="space-y-6">
      {/* Top Overview KPIs + Search */}
      <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-[#FB923C]" />
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Clients reliés au serveur ({usersOverview.length})
              </h2>
            </div>
            <p className="text-xs text-[#9AA3B2] mt-0.5">
              {privacy?.requireAuthForMedia ? 'Accès protégé par compte' : 'Catalogue ouvert'}
              {' · '}
              {privacy?.requireInviteCode ? 'Code invitation requis' : privacy?.allowSelfRegistration ? 'Inscription libre' : 'Création admin uniquement'}
              {onSwitchToNetworkTab && (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={onSwitchToNetworkTab}
                    className="text-[#FB923C] hover:underline cursor-pointer"
                  >
                    Modifier la politique
                  </button>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSwitchToPendingTab && (
              <button
                type="button"
                onClick={onSwitchToPendingTab}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Invitations</span>
              </button>
            )}
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-px bg-white/[0.06] rounded-xl overflow-hidden border border-white/[0.07]">
          <div className="p-3 bg-[#090B10]">
            <p className="text-[11px] text-[#9AA3B2]">Clients reliés</p>
            <p className="text-lg font-bold tabular-nums text-[#F4F5F7]">{totalClientsOnlyCount}</p>
          </div>
          <div className="p-3 bg-[#090B10]">
            <p className="text-[11px] text-[#9AA3B2]">Membres foyers</p>
            <p className="text-lg font-bold tabular-nums text-[#FDBA74]">{totalHouseholdProfiles}</p>
          </div>
          <div className="p-3 bg-[#090B10]">
            <p className="text-[11px] text-[#9AA3B2]">Heures d’écoute</p>
            <p className="text-lg font-bold tabular-nums text-[#FB923C]">
              {formatWatchHours(totalWatchSecondsAll)}
            </p>
          </div>
          <div className="p-3 bg-[#090B10]">
            <p className="text-[11px] text-[#9AA3B2]">En direct</p>
            <p className="text-lg font-bold tabular-nums text-[#22C55E]">{totalLive}</p>
          </div>
          <div className="col-span-2 sm:col-span-1 p-3 bg-[#090B10]">
            <p className="text-[11px] text-[#9AA3B2]">Appareils</p>
            <p className="text-lg font-bold tabular-nums text-[#38BDF8]">{totalDevices}</p>
          </div>
        </div>

        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer par nom, identifiant, code unique (LS-...), membre du foyer ou appareil..."
              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-[#090B10] p-1 rounded-xl border border-white/[0.06] shrink-0">
            {(
              [
                ['all', `Tous (${usersOverview.length})`],
                ['clients', `Clients (${totalClientsOnlyCount})`],
                ['active', 'Actifs'],
                ['suspended', `Suspendus (${suspendedCount})`],
                ['live', `En direct (${totalLive})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRoleFilter(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  roleFilter === key
                    ? 'playon-btn-primary'
                    : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Inline Quick Create Client Account */}
        <form
          onSubmit={handleCreateClientAccount}
          className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#FB923C]" />
              <span>Ajouter un compte (Client ou Administrateur validé)</span>
            </p>
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setNewClientRole('viewer')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                  newClientRole === 'viewer'
                    ? 'playon-btn-primary'
                    : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                }`}
              >
                Compte Client
              </button>
              <button
                type="button"
                onClick={() => setNewClientRole('admin')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                  newClientRole === 'admin'
                    ? 'playon-btn-primary'
                    : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                }`}
              >
                Admin (propriétaire)
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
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
              <span>
                {creatingClient
                  ? 'Création...'
                  : newClientRole === 'admin'
                    ? 'Ajouter Admin'
                    : 'Créer le client'}
              </span>
            </button>
          </div>

          {newClientRole === 'admin' ? (
            <p className="pt-2 border-t border-white/[0.06] text-xs text-[#FDBA74] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                Ce compte sera validé comme Administrateur par le propriétaire du serveur avec accès complet.
              </span>
            </p>
          ) : (
            <div className="pt-2 border-t border-white/[0.06] flex flex-col lg:flex-row lg:items-start justify-between gap-3 text-xs">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[#9AA3B2]">Accès à toutes les catégories :</span>
                  <button
                    type="button"
                    onClick={() => setNewClientAllCategories(true)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                      newClientAllCategories
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                    }`}
                  >
                    Oui
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewClientAllCategories(false)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                      !newClientAllCategories
                        ? 'playon-btn-primary'
                        : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                    }`}
                  >
                    Non (Restreindre)
                  </button>
                </div>
                {!newClientAllCategories && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ALL_CATEGORIES.map((cat) => {
                      const checked = newClientCategories.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() =>
                            setNewClientCategories((prev) =>
                              prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
                            )
                          }
                          className={`px-2 py-1 rounded-md text-[11px] border cursor-pointer ${
                            checked
                              ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                              : 'bg-[#11151E] border-white/10 text-[#9AA3B2]'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[#9AA3B2]">Durée d’accès :</span>
                <button
                  type="button"
                  onClick={() => setNewClientDurationMode('unlimited')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    newClientDurationMode === 'unlimited'
                      ? 'playon-btn-primary'
                      : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                  }`}
                >
                  Indéfini
                </button>
                <button
                  type="button"
                  onClick={() => setNewClientDurationMode('days')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    newClientDurationMode === 'days'
                      ? 'playon-btn-primary'
                      : 'bg-[#11151E] border border-white/10 text-[#9AA3B2]'
                  }`}
                >
                  X jours
                </button>
                {newClientDurationMode === 'days' && (
                  <div className="inline-flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={newClientDays}
                      onChange={(e) => setNewClientDays(e.target.value)}
                      className="w-20 px-2.5 py-1 rounded-md bg-[#11151E] border border-white/15 text-[11px] font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <span className="text-[11px] text-[#9AA3B2]">jours</span>
                  </div>
                )}
              </div>
            </div>
          )}
          {error && <p className="text-xs text-[#EF4444]">{error}</p>}
          {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
        </form>

        {loadError && (
          <div className="p-3.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 flex flex-wrap items-center justify-between gap-3 text-xs text-[#FCA5A5]">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={loadAll}
              className="px-3 py-1 rounded-lg bg-[#171C28] border border-white/10 text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
            >
              Réessayer
            </button>
          </div>
        )}
      </div>

      {/* Bulk Action Bar for Selecting One or Multiple Clients */}
      {selectedUserIds.size > 0 && (
        <div className="sticky top-16 sm:top-20 z-20 p-4 rounded-2xl bg-[#171C28]/95 backdrop-blur-md border border-[#FB923C]/40 shadow-2xl flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="px-2.5 py-1 rounded-lg bg-[#FB923C]/20 text-[#FDBA74] text-xs font-bold tabular-nums">
              {selectedUserIds.size} client{selectedUserIds.size > 1 ? 's' : ''} sélectionné
              {selectedUserIds.size > 1 ? 's' : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedUserIds(new Set());
                setConfirmBulkDelete(false);
              }}
              className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              Tout désélectionner
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkAction('set_categories', undefined, null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#86EFAC] hover:border-[#22C55E]/50 cursor-pointer disabled:opacity-50"
            >
              <span>Toutes catégories : Oui</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() =>
                handleBulkAction('set_categories', undefined, ['Film', 'Séries', 'Animation'])
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer disabled:opacity-50"
            >
              <span>Vidéos seules</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkAction('set_categories', undefined, ['Musique', 'Podcast'])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer disabled:opacity-50"
            >
              <span>Audio seul</span>
            </button>
            <div className="inline-flex items-center gap-1 bg-[#090B10] border border-white/15 rounded-lg px-2 py-1">
              <CalendarClock className="w-3.5 h-3.5 text-[#FB923C]" />
              <input
                type="number"
                min={1}
                max={3650}
                value={bulkCustomDays}
                onChange={(e) => setBulkCustomDays(e.target.value)}
                aria-label="Nombre de jours d’accès"
                className="w-14 bg-transparent text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none"
              />
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() =>
                  handleBulkAction(
                    'limit_days',
                    Math.max(1, Math.min(3650, Math.round(Number(bulkCustomDays) || 1)))
                  )
                }
                className="px-2 py-0.5 rounded bg-[#171C28] text-[11px] font-medium text-[#FDBA74] hover:text-[#F4F5F7] cursor-pointer disabled:opacity-50"
              >
                Appliquer j
              </button>
            </div>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkAction('limit_days', 0)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#22C55E] hover:border-[#22C55E]/50 cursor-pointer disabled:opacity-50"
            >
              <span>Indéfini</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkAction('block_playback')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
            >
              <Ban className="w-3.5 h-3.5" />
              <span>Bloquer lecture</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkAction('allow_playback')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/15 text-xs font-medium text-[#22C55E] hover:border-[#22C55E]/50 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Autoriser lecture</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkAction('suspend')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FB923C]/15 border border-[#FB923C]/40 text-xs font-semibold text-[#FDBA74] hover:bg-[#FB923C]/25 cursor-pointer disabled:opacity-50"
            >
              <UserX className="w-3.5 h-3.5" />
              <span>Suspendre</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkAction('activate')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/40 text-xs font-semibold text-[#22C55E] hover:bg-[#22C55E]/25 cursor-pointer disabled:opacity-50"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Réactiver</span>
            </button>

            {confirmBulkDelete ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkAction('delete')}
                  className="px-3 py-1.5 rounded-lg bg-[#EF4444] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Confirmer la suppression
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setConfirmBulkDelete(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#090B10] text-xs text-[#9AA3B2] cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setConfirmBulkDelete(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/40 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Enlever</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Complete Server-Linked Clients Directory Table (Desktop) */}
      {filteredOverview.length > 0 && (
        <div className="hidden lg:block bg-[#11151E] border border-white/[0.08] rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4 bg-[#0D1017]">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-[#FB923C]" />
              <h3 className="text-sm font-semibold text-[#F4F5F7]">
                Liste complète des clients reliés au serveur ({filteredOverview.length})
              </h3>
            </div>
            {selectableFilteredClients.length > 0 && (
              <label className="inline-flex items-center gap-2 text-xs text-[#9AA3B2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={() => {
                    if (allFilteredSelected) {
                      setSelectedUserIds(new Set());
                    } else {
                      setSelectedUserIds(new Set(selectableFilteredClients.map((ov) => ov.user.id)));
                    }
                  }}
                  className="accent-[#FB923C] w-3.5 h-3.5"
                />
                <span>Tout sélectionner ({selectableFilteredClients.length} client(s))</span>
              </label>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] bg-[#090B10]/60 text-[11px] uppercase tracking-wider text-[#9AA3B2]">
                  <th className="py-3 pl-4 pr-2 w-8">
                    <span className="sr-only">Sélection</span>
                  </th>
                  <th className="py-3 px-2.5 xl:px-3">Nom &amp; Identifiant</th>
                  <th className="py-3 px-2.5 xl:px-3">Mot de passe</th>
                  <th className="py-3 px-2.5 xl:px-3">Invitation</th>
                  <th className="py-3 px-2.5 xl:px-3">Foyer &amp; Écoute</th>
                  <th className="py-3 px-2.5 xl:px-3">Restrictions (Cat. / Durée)</th>
                  <th className="py-3 px-2.5 xl:px-3">Historique</th>
                  <th className="py-3 pl-2.5 pr-4 text-right">Droits serveur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {filteredOverview.map((ov) => {
                  const {
                    user,
                    inviteCode,
                    householdProfiles,
                    history,
                    historyCount,
                    totalWatchSeconds,
                    nowPlaying,
                    devices,
                  } = ov;
                  const codeValue = inviteCode?.code || user.inviteCode;
                  const sessionPwd = sessionCredentials[user.id];
                  const pwdVisible = visibleSessionPwdIds.has(user.id);
                  const isSelected = selectedUserIds.has(user.id);
                  const isExpanded = expandedUserIds.has(user.id);
                  const rem = user.role !== 'admin' ? getRemainingAccessInfo(user) : null;
                  const playbackBlocked =
                    user.role !== 'admin' && user.permissions?.canWatchMedia === false;
                  const totalHist = historyCount ?? history.length;

                  return (
                    <Fragment key={user.id}>
                      <tr
                        className={`transition-colors ${
                          isSelected
                            ? 'bg-[#FB923C]/[0.06]'
                            : isExpanded
                              ? 'bg-[#171C28]/45'
                              : 'hover:bg-white/[0.02]'
                        }`}
                      >
                      <td className="py-3 pl-4 pr-2 align-middle">
                        {user.role !== 'admin' ? (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectedUser(user.id)}
                            aria-label={`Sélectionner ${user.displayName}`}
                            className="accent-[#FB923C] w-4 h-4 cursor-pointer"
                          />
                        ) : (
                          <span className="block w-4" />
                        )}
                      </td>

                      {/* 1. Nom + Création */}
                      <td className="py-3 px-2.5 xl:px-3 align-middle">
                        <div className="flex items-center gap-2.5 min-w-[165px]">
                          <div className="w-8 h-8 rounded-full playon-gradient-bg text-[#090B10] font-bold text-xs flex items-center justify-center shrink-0">
                            {user.displayName.slice(0, 1).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-[#F4F5F7] truncate">
                                {user.displayName}
                              </span>
                              <span
                                className={`text-[10px] font-semibold ${
                                  user.role === 'admin' ? 'text-[#FDBA74]' : 'text-[#38BDF8]'
                                }`}
                              >
                                · {user.role === 'admin' ? 'Admin' : 'Client'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[#9AA3B2]">
                              <span className="font-mono">@{user.username}</span>
                              <span
                                className={
                                  user.status === 'active'
                                    ? 'text-[#22C55E]'
                                    : 'text-[#EF4444] font-semibold'
                                }
                              >
                                · {user.status === 'active' ? 'Actif' : 'Suspendu'}
                              </span>
                              {playbackBlocked && (
                                <span className="text-[#FCA5A5]">· Lecture bloquée</span>
                              )}
                              {nowPlaying.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-[#22C55E] font-medium">
                                  · <Radio className="w-3 h-3" /> En direct
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-[#6B7280] tabular-nums">
                              Créé le {formatDateTimeFr(user.createdAt)}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* 2. Mot de passe */}
                      <td className="py-3 px-2.5 xl:px-3 align-middle">
                        <div className="flex items-center gap-1.5">
                          {sessionPwd ? (
                            <>
                              <code className="px-2 py-0.5 rounded bg-[#090B10] border border-[#22C55E]/30 font-mono text-[11px] text-[#86EFAC]">
                                {pwdVisible ? sessionPwd : '••••••••'}
                              </code>
                              <button
                                type="button"
                                onClick={() =>
                                  setVisibleSessionPwdIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(user.id)) next.delete(user.id);
                                    else next.add(user.id);
                                    return next;
                                  })
                                }
                                title={pwdVisible ? 'Masquer' : 'Afficher'}
                                className="p-1 rounded text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                              >
                                {pwdVisible ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyText(`pwd-${user.id}`, sessionPwd)}
                                title="Copier le mot de passe"
                                className="p-1 rounded text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                              >
                                {copiedId === `pwd-${user.id}` ? (
                                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </>
                          ) : (
                            <span
                              className="px-2 py-0.5 rounded bg-[#090B10] border border-white/10 font-mono text-[11px] text-[#9AA3B2]"
                              title="Protégé par hachage scrypt sur le serveur"
                            >
                              ••••••••
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setPasswordTargetUser(user);
                              setModalNewPassword('');
                              setModalShowPassword(true);
                            }}
                            className="px-2 py-1 rounded bg-[#171C28] border border-white/10 text-[11px] text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                          >
                            Modifier
                          </button>
                        </div>
                      </td>

                      {/* 3. Code invitation */}
                      <td className="py-3 px-2.5 xl:px-3 align-middle">
                        {codeValue ? (
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-[#090B10] border border-[#FB923C]/40 font-mono text-[11px] text-[#FDBA74] whitespace-nowrap">
                              {codeValue}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(`inv-${user.id}`, codeValue)}
                              title="Copier le code"
                              className="p-1 rounded text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                            >
                              {copiedId === `inv-${user.id}` ? (
                                <Check className="w-3 h-3 text-[#22C55E]" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#9AA3B2]">
                            {user.role === 'admin'
                              ? 'Hôte principal'
                              : user.approvedByHost
                                ? 'Créé par admin'
                                : 'Inscription libre'}
                          </span>
                        )}
                      </td>

                      {/* 4. Foyer & Heures d'écoute */}
                      <td className="py-3 px-2.5 xl:px-3 align-middle">
                        <div className="space-y-1">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(user.id)}
                            className="inline-flex items-center gap-1.5 text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                            title={householdProfiles.map((p) => p.name).join(', ') || 'Aucun profil'}
                          >
                            <Users className="w-3.5 h-3.5 text-[#FDBA74]" />
                            <span className="font-semibold tabular-nums">
                              {householdProfiles.length}
                            </span>
                            <span className="text-[#9AA3B2]">
                              membre{householdProfiles.length > 1 ? 's' : ''}
                            </span>
                          </button>
                          <div className="flex items-center gap-1.5 text-[11px] text-[#D1D5DB] tabular-nums whitespace-nowrap">
                            <Clock className="w-3 h-3 text-[#FB923C]" />
                            <span>{formatWatchHours(totalWatchSeconds)}</span>
                          </div>
                        </div>
                      </td>

                      {/* 5. Restrictions inline (Catégories Oui/Non + Durée Indéfini/X jours + ajustement) */}
                      <td className="py-3 px-2.5 xl:px-3 align-middle min-w-[235px]">
                        {user.role === 'admin' ? (
                          <span className="text-[11px] text-[#6B7280]">Accès total (Hôte)</span>
                        ) : (
                          <div className="space-y-1.5">
                            {/* Catégories Oui / Non */}
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-[#9AA3B2]">Cat. :</span>
                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                onClick={() => {
                                  setInlineCatEditUserId(null);
                                  void handleQuickPatchUser(
                                    user,
                                    { allowedCategories: null },
                                    `Toutes les catégories autorisées (Oui) pour @${user.username}.`
                                  );
                                }}
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                                  !Array.isArray(user.allowedCategories)
                                    ? 'bg-[#22C55E]/20 text-[#86EFAC] border border-[#22C55E]/40'
                                    : 'bg-[#090B10] text-[#9AA3B2] border border-white/10 hover:text-[#F4F5F7]'
                                }`}
                              >
                                Oui
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (inlineCatEditUserId === user.id) {
                                    setInlineCatEditUserId(null);
                                  } else {
                                    setInlineCatEditUserId(user.id);
                                    setInlineCatDraft(
                                      Array.isArray(user.allowedCategories)
                                        ? user.allowedCategories
                                        : ALL_CATEGORIES
                                    );
                                  }
                                }}
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                                  Array.isArray(user.allowedCategories)
                                    ? 'bg-[#FB923C]/20 text-[#FDBA74] border border-[#FB923C]/40'
                                    : 'bg-[#090B10] text-[#9AA3B2] border border-white/10 hover:text-[#F4F5F7]'
                                }`}
                              >
                                {Array.isArray(user.allowedCategories)
                                  ? `Non (${user.allowedCategories.length}/7)`
                                  : 'Non (Choisir)'}
                              </button>
                            </div>

                            {inlineCatEditUserId === user.id && (
                              <div className="p-2 rounded-lg bg-[#090B10] border border-[#FB923C]/35 space-y-1.5">
                                <div className="flex flex-wrap gap-1">
                                  {ALL_CATEGORIES.map((cat) => {
                                    const active = inlineCatDraft.includes(cat);
                                    return (
                                      <button
                                        key={cat}
                                        type="button"
                                        onClick={() =>
                                          setInlineCatDraft((prev) =>
                                            prev.includes(cat)
                                              ? prev.filter((c) => c !== cat)
                                              : [...prev, cat]
                                          )
                                        }
                                        className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer border ${
                                          active
                                            ? 'bg-[#FB923C]/20 border-[#FB923C]/50 text-[#FDBA74]'
                                            : 'bg-[#11151E] border-white/10 text-[#9AA3B2]'
                                        }`}
                                      >
                                        {cat}
                                      </button>
                                    );
                                  })}
                                </div>
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setInlineCatEditUserId(null)}
                                    className="px-2 py-0.5 text-[10px] text-[#9AA3B2] cursor-pointer"
                                  >
                                    Fermer
                                  </button>
                                  <button
                                    type="button"
                                    disabled={inlineSavingUserId === user.id}
                                    onClick={() => {
                                      setInlineCatEditUserId(null);
                                      void handleQuickPatchUser(
                                        user,
                                        { allowedCategories: inlineCatDraft },
                                        `Catégories restreintes (${inlineCatDraft.length}) pour @${user.username}.`
                                      );
                                    }}
                                    className="px-2 py-0.5 rounded playon-btn-primary text-[10px] cursor-pointer"
                                  >
                                    Appliquer
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Durée d'accès + ajustement rapide */}
                            <div className="flex flex-wrap items-center gap-1 text-[10px]">
                              <span
                                className={`font-mono tabular-nums font-semibold mr-0.5 ${
                                  !user.accessExpiresAt
                                    ? 'text-[#22C55E]'
                                    : rem?.expired
                                      ? 'text-[#FCA5A5]'
                                      : 'text-[#FDBA74]'
                                }`}
                              >
                                {!user.accessExpiresAt ? 'Indéfini' : rem?.label}
                              </span>
                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                title="Retirer 1 jour"
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { adjustDaysDelta: -1 },
                                    `Durée ajustée (-1 j) pour @${user.username}.`
                                  )
                                }
                                className="px-1.5 py-0.5 rounded bg-[#090B10] border border-white/10 font-mono text-[#D1D5DB] hover:border-[#FB923C] cursor-pointer"
                              >
                                -1j
                              </button>
                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                title="Ajouter 7 jours"
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { adjustDaysDelta: 7 },
                                    `Durée ajustée (+7 j) pour @${user.username}.`
                                  )
                                }
                                className="px-1.5 py-0.5 rounded bg-[#090B10] border border-white/10 font-mono text-[#D1D5DB] hover:border-[#FB923C] cursor-pointer"
                              >
                                +7j
                              </button>
                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                title="Ajouter 30 jours"
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { adjustDaysDelta: 30 },
                                    `Durée ajustée (+30 j) pour @${user.username}.`
                                  )
                                }
                                className="px-1.5 py-0.5 rounded bg-[#090B10] border border-white/10 font-mono text-[#D1D5DB] hover:border-[#FB923C] cursor-pointer"
                              >
                                +30j
                              </button>
                              {user.accessExpiresAt && (
                                <button
                                  type="button"
                                  disabled={inlineSavingUserId === user.id}
                                  title="Passer à Indéfini"
                                  onClick={() =>
                                    void handleQuickPatchUser(
                                      user,
                                      { accessDaysLimit: null },
                                      `Accès passé à Indéfini pour @${user.username}.`
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#86EFAC] hover:bg-[#22C55E]/25 cursor-pointer"
                                >
                                  ∞
                                </button>
                              )}
                              <span className="inline-flex items-center gap-0.5 bg-[#090B10] border border-white/10 rounded px-1">
                                <input
                                  type="number"
                                  min={1}
                                  max={3650}
                                  placeholder="X"
                                  value={inlineDaysDraftByUser[user.id] ?? ''}
                                  onChange={(e) =>
                                    setInlineDaysDraftByUser((prev) => ({
                                      ...prev,
                                      [user.id]: e.target.value,
                                    }))
                                  }
                                  aria-label={`Fixer X jours pour ${user.displayName}`}
                                  className="w-8 bg-transparent text-[10px] font-mono tabular-nums text-[#F4F5F7] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={
                                    inlineSavingUserId === user.id ||
                                    !(Number(inlineDaysDraftByUser[user.id]) > 0)
                                  }
                                  onClick={() => {
                                    const xDays = Math.max(
                                      1,
                                      Math.min(
                                        3650,
                                        Math.round(Number(inlineDaysDraftByUser[user.id]) || 1)
                                      )
                                    );
                                    void handleQuickPatchUser(
                                      user,
                                      { accessDaysLimit: xDays },
                                      `Accès fixé à ${xDays} jour(s) pour @${user.username}.`
                                    );
                                  }}
                                  className="text-[10px] text-[#FDBA74] hover:underline cursor-pointer disabled:opacity-40"
                                >
                                  j
                                </button>
                              </span>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* 6. Voir l'historique de visionnage */}
                      <td className="py-3 px-2.5 xl:px-3 align-middle">
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryProfileFilter('all');
                            setHistoryModalUserId(user.id);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-[11px] font-medium text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FDBA74] cursor-pointer whitespace-nowrap"
                        >
                          <History className="w-3.5 h-3.5 text-[#FB923C]" />
                          <span>Voir ({totalHist})</span>
                        </button>
                      </td>

                      {/* Actions droits serveur */}
                      <td className="py-3 pl-2.5 pr-4 align-middle text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(user.id)}
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? 'Masquer' : 'Afficher'} les détails de ${user.displayName}`}
                            title={
                              isExpanded
                                ? 'Masquer la fiche complète'
                                : 'Afficher la fiche complète du compte (foyer, appareils, historique)'
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                              isExpanded
                                ? 'bg-[#FB923C]/15 border-[#FB923C]/40 text-[#FDBA74]'
                                : 'bg-[#171C28] border-white/10 text-[#D1D5DB] hover:border-[#FB923C] hover:text-[#FDBA74]'
                            }`}
                          >
                            <span>Détails</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>

                          {user.role !== 'admin' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setControllingUser(user)}
                                title="Restreindre catégories, médias, durée ou permissions"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg playon-btn-primary text-[11px] cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                <span>Restreindre</span>
                              </button>
                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { role: 'admin' },
                                    `@${user.username} validé comme Administrateur par le propriétaire.`
                                  )
                                }
                                title="Valider ce compte comme Administrateur"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-[11px] text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                <span>Valider Admin</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleUserStatus(user)}
                                title={
                                  user.status === 'active'
                                    ? 'Suspendre l’accès au serveur'
                                    : 'Réactiver l’accès au serveur'
                                }
                                className={`p-1.5 rounded-lg cursor-pointer ${
                                  user.status === 'active'
                                    ? 'bg-[#171C28] text-[#9AA3B2] hover:text-[#FDBA74]'
                                    : 'bg-[#22C55E]/15 text-[#22C55E] hover:bg-[#22C55E]/25'
                                }`}
                              >
                                {user.status === 'active' ? (
                                  <UserX className="w-3.5 h-3.5" />
                                ) : (
                                  <UserCheck className="w-3.5 h-3.5" />
                                )}
                              </button>
                              {confirmDeleteUserId === user.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUser(user)}
                                    className="px-2 py-1 rounded bg-[#EF4444] text-white text-[10px] font-semibold cursor-pointer"
                                  >
                                    Enlever
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="px-2 py-1 rounded bg-[#171C28] text-[10px] text-[#9AA3B2] cursor-pointer"
                                  >
                                    Non
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(user.id)}
                                  title="Enlever ce client du serveur"
                                  className="p-1.5 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <span className="px-2 text-[11px] text-[#FDBA74]">Admin validé</span>
                              {activeAdminCount > 1 && user.id !== authState.user?.id && (
                                <button
                                  type="button"
                                  disabled={inlineSavingUserId === user.id}
                                  onClick={() =>
                                    void handleQuickPatchUser(
                                      user,
                                      { role: 'viewer' },
                                      `Droits Administrateur retirés pour @${user.username}.`
                                    )
                                  }
                                  className="px-2 py-1 rounded-lg bg-[#171C28] border border-white/10 text-[10px] text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer disabled:opacity-50"
                                >
                                  Retirer Admin
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr key={`exp-${user.id}`} className="bg-[#090B10]/70">
                        <td colSpan={8} className="p-4 space-y-4">
                          {/* Complete Account Summary Banner */}
                          <div className="p-3.5 rounded-xl bg-[#11151E] border border-white/[0.08] flex flex-wrap items-center justify-between gap-3 text-xs">
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[#9AA3B2]">
                              <span>
                                Compte : <strong className="text-[#F4F5F7]">{user.displayName}</strong>{' '}
                                <code className="font-mono text-[#FDBA74]">@{user.username}</code>
                              </span>
                              <span>
                                Statut :{' '}
                                <strong className={user.status === 'active' ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                                  {user.status === 'active' ? 'Actif' : 'Suspendu'}
                                </strong>
                              </span>
                              <span>
                                Accès :{' '}
                                <strong className={rem?.expired ? 'text-[#FCA5A5]' : 'text-[#F4F5F7]'}>
                                  {user.role === 'admin' ? 'Hôte principal illimité' : rem?.label || 'Accès illimité'}
                                </strong>
                              </span>
                              <span>
                                Catalogue :{' '}
                                <strong className="text-[#D1D5DB]">
                                  {Array.isArray(user.allowedCategories)
                                    ? `${user.allowedCategories.length} cat.`
                                    : 'Toutes catégories'}
                                  {Array.isArray(user.allowedMediaIds)
                                    ? ` · ${user.allowedMediaIds.length} média(s)`
                                    : ''}
                                </strong>
                              </span>
                              <span>
                                Écoute :{' '}
                                <strong className="text-[#FB923C]">
                                  {formatWatchHours(totalWatchSeconds)}
                                </strong>{' '}
                                ({totalHist} lecture{totalHist > 1 ? 's' : ''})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setHistoryProfileFilter('all');
                                setHistoryModalUserId(user.id);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-[11px] font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer shrink-0"
                            >
                              <History className="w-3.5 h-3.5" />
                              <span>Tout l’historique ({totalHist})</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                            {/* Foyer */}
                            <div className="p-3.5 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-2.5">
                              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#FDBA74] flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5" />
                                <span>Membres du foyer ({householdProfiles.length})</span>
                              </h4>
                              {householdProfiles.length === 0 ? (
                                <p className="text-xs text-[#6B7280]">Aucun profil créé.</p>
                              ) : (
                                <div className="space-y-1.5">
                                  {householdProfiles.map((prof) => (
                                    <div
                                      key={prof.id}
                                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/[0.05]"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span
                                          className="w-5 h-5 rounded-full text-[#090B10] text-[10px] font-bold flex items-center justify-center shrink-0"
                                          style={{ backgroundColor: prof.avatarColor || '#FB923C' }}
                                        >
                                          {prof.name.slice(0, 1).toUpperCase()}
                                        </span>
                                        <span className="text-xs font-medium text-[#F4F5F7] truncate">
                                          {prof.name}
                                        </span>
                                      </div>
                                      <span className="text-[10px] text-[#9AA3B2] shrink-0">
                                        {prof.isKids ? 'Enfant' : prof.hasPin ? 'NIP' : 'Standard'}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Lecture en direct */}
                            <div className="p-3.5 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-2.5">
                              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#22C55E] flex items-center gap-1.5">
                                <Radio className="w-3.5 h-3.5" />
                                <span>En direct ({nowPlaying.length})</span>
                              </h4>
                              {nowPlaying.length === 0 ? (
                                <p className="text-xs text-[#6B7280]">Aucune lecture active.</p>
                              ) : (
                                <div className="space-y-1.5">
                                  {nowPlaying.map((np) => (
                                    <div
                                      key={np.sessionKey}
                                      className="px-2.5 py-2 rounded-lg bg-[#090B10] border border-[#22C55E]/25 space-y-1"
                                    >
                                      <p className="text-xs font-medium text-[#F4F5F7] truncate">
                                        {np.mediaTitle}
                                      </p>
                                      <p className="text-[11px] text-[#9AA3B2] truncate">
                                        {np.profileName} · {np.deviceName} ·{' '}
                                        {formatDuration(np.positionSec)}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Appareils */}
                            <div className="p-3.5 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-2.5">
                              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8] flex items-center gap-1.5">
                                <Monitor className="w-3.5 h-3.5" />
                                <span>Appareils ({devices.length})</span>
                              </h4>
                              {devices.length === 0 ? (
                                <p className="text-xs text-[#6B7280]">Aucun appareil détecté.</p>
                              ) : (
                                <div className="space-y-1.5 max-h-40 overflow-y-auto playon-scroll pr-1">
                                  {devices.map((dev) => (
                                    <div
                                      key={dev.id}
                                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/[0.05]"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <DeviceIcon type={dev.deviceType} />
                                        <div className="min-w-0">
                                          <p className="text-xs font-medium text-[#F4F5F7] truncate">
                                            {dev.deviceName}
                                          </p>
                                          <p className="text-[10px] text-[#9AA3B2] truncate">
                                            {dev.osName} · {dev.ipAddress}
                                          </p>
                                        </div>
                                      </div>
                                      <span
                                        className={`text-[10px] font-medium shrink-0 ${
                                          dev.isOnline ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
                                        }`}
                                      >
                                        {dev.isOnline ? 'En ligne' : 'Hors ligne'}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Historique récent */}
                            <div className="p-3.5 rounded-xl bg-[#11151E] border border-white/[0.06] space-y-2.5">
                              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#F4F5F7] flex items-center gap-1.5">
                                <History className="w-3.5 h-3.5 text-[#FB923C]" />
                                <span>Dernières lectures ({history.length})</span>
                              </h4>
                              {history.length === 0 ? (
                                <p className="text-xs text-[#6B7280]">Aucun média lu pour ce compte.</p>
                              ) : (
                                <div className="space-y-1.5 max-h-40 overflow-y-auto playon-scroll pr-1">
                                  {history.slice(0, 6).map(({ profileId, profileName, entry }) => {
                                    const epLabel = formatSeriesEpisodeLabel(entry);
                                    return (
                                      <div
                                        key={`${profileId}-${entry.mediaId}`}
                                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-white/[0.05]"
                                      >
                                        <div className="min-w-0">
                                          <p className="text-xs font-medium text-[#F4F5F7] truncate">
                                            {entry.title || entry.mediaId}
                                            {epLabel ? ` · ${epLabel}` : ''}
                                          </p>
                                          <p className="text-[10px] text-[#9AA3B2] truncate">
                                            {profileName} · {formatHistoryTimestamp(entry.updatedAt)}
                                          </p>
                                        </div>
                                        <span className="text-[10px] font-mono tabular-nums text-[#FDBA74] shrink-0">
                                          {formatDuration(entry.positionSec)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Matching Pending Users or Invites when Searching */}
      {isSearching && (matchingPendingUsers.length > 0 || matchingPendingInvites.length > 0) && (
        <div className="bg-[#11151E] border border-[#FB923C]/35 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#FDBA74] flex items-center gap-2">
              <KeyRound className="w-4 h-4" />
              <span>Comptes ou invitations en attente correspondant à « {searchQuery} »</span>
            </p>
            {onSwitchToPendingTab && (
              <button
                type="button"
                onClick={onSwitchToPendingTab}
                className="text-xs text-[#FB923C] hover:underline cursor-pointer"
              >
                Gérer dans Invitations →
              </button>
            )}
          </div>
          <div className="space-y-2">
            {matchingPendingUsers.map((u) => (
              <div
                key={u.id}
                className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-[#F4F5F7]">{u.displayName}</span>{' '}
                  <span className="font-mono text-[#9AA3B2]">@{u.username}</span>{' '}
                  <span className="ml-1 px-2 py-0.5 rounded bg-[#FB923C]/15 text-[#FDBA74] text-[10px]">
                    En attente d’approbation
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleApprovePending(u.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#22C55E] text-[#090B10] font-semibold cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Approuver maintenant</span>
                </button>
              </div>
            ))}
            {matchingPendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-[#FDBA74]">{inv.code}</span> ·{' '}
                  <span className="text-[#F4F5F7]">{inv.label}</span>
                  <span className="ml-2 text-[#9AA3B2]">(code non encore utilisé par le client)</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* User Inspector Cards (Mobile & Tablet only — prevents desktop duplication) */}
      {filteredOverview.length === 0 ? (
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-8 text-center space-y-3">
          <Users className="w-8 h-8 text-[#9AA3B2] mx-auto" />
          <p className="text-sm font-medium text-[#F4F5F7]">
            {searchQuery.trim()
              ? `Aucun compte trouvé pour « ${searchQuery.trim()} ».`
              : 'Aucun utilisateur PlayOn correspondant.'}
          </p>
          <p className="text-xs text-[#9AA3B2] max-w-md mx-auto">
            {searchQuery.trim()
              ? 'Vérifiez l’orthographe, retirez les filtres actifs, ou ajoutez ce client ci-dessus s’il n’a pas encore de compte.'
              : 'Ajoutez un client ci-dessus ou créez un code unique dans l’onglet « Invitations ».'}
          </p>
          {(searchQuery.trim() || roleFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setRoleFilter('all');
              }}
              className="px-4 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
            >
              Afficher tous les comptes ({usersOverview.length})
            </button>
          )}
        </div>
      ) : (
        <div className="lg:hidden space-y-4">
          {filteredOverview.map((ov) => {
            const {
              user,
              inviteCode,
              householdProfiles,
              history,
              historyCount,
              totalWatchSeconds,
              nowPlaying,
              devices,
            } = ov;
            const expanded = expandedUserIds.has(user.id);
            const codeValue = inviteCode?.code || user.inviteCode;
            const sessionPwd = sessionCredentials[user.id];
            const pwdVisible = visibleSessionPwdIds.has(user.id);
            const isSelected = selectedUserIds.has(user.id);
            const totalHist = historyCount ?? history.length;

            return (
              <div
                key={user.id}
                className={`bg-[#11151E] border rounded-2xl overflow-hidden transition-colors ${
                  isSelected ? 'border-[#FB923C]/50' : 'border-white/[0.08]'
                }`}
              >
                {/* Card Header */}
                <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#11151E]">
                  <div className="flex items-start gap-3.5 min-w-0">
                    {user.role !== 'admin' && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectedUser(user.id)}
                        aria-label={`Sélectionner ${user.displayName}`}
                        className="accent-[#FB923C] w-4 h-4 mt-3 shrink-0 cursor-pointer"
                      />
                    )}
                    <div className="w-11 h-11 rounded-full playon-gradient-bg text-[#090B10] font-bold text-base flex items-center justify-center shrink-0">
                      {user.displayName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 space-y-1.5">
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

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-[#9AA3B2]">
                        <section className="rounded-xl bg-[#090B10]/70 border border-white/[0.06] p-3 space-y-2">
                          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#FDBA74]">
                            Compte et accès
                          </h3>
                          <div className="space-y-2">
                            <span className="block">
                              Créé le{' '}
                              <strong className="text-[#D1D5DB]">
                                {formatDateTimeFr(user.createdAt)}
                              </strong>
                            </span>
                            <span className="flex flex-wrap items-center gap-1.5">
                              Mot de passe :{' '}
                              {sessionPwd ? (
                                <span className="inline-flex items-center gap-1 font-mono text-[#86EFAC]">
                                  {pwdVisible ? sessionPwd : '••••••••'}
                                  <button
                                    type="button"
                                    aria-label={pwdVisible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                                    onClick={() =>
                                      setVisibleSessionPwdIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(user.id)) next.delete(user.id);
                                        else next.add(user.id);
                                        return next;
                                      })
                                    }
                                    className="text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                                  >
                                    {pwdVisible ? (
                                      <EyeOff className="w-3 h-3" />
                                    ) : (
                                      <Eye className="w-3 h-3" />
                                    )}
                                  </button>
                                </span>
                              ) : (
                                <strong className="text-[#D1D5DB] font-mono">•••••••• (scrypt)</strong>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setPasswordTargetUser(user);
                                  setModalNewPassword('');
                                  setModalShowPassword(true);
                                }}
                                className="text-[#FDBA74] hover:underline cursor-pointer"
                              >
                                Modifier
                              </button>
                            </span>
                            <span className="block">
                              Invitation :{' '}
                              <strong className="text-[#D1D5DB]">
                                {codeValue
                                  ? `${codeValue}${inviteCode?.label ? ` (${inviteCode.label})` : ''}`
                                  : user.role === 'admin'
                                    ? 'Hôte principal'
                                    : user.approvedByHost
                                      ? 'Créé par admin'
                                      : 'Inscription libre'}
                              </strong>
                            </span>
                          </div>
                        </section>

                        <section className="rounded-xl bg-[#090B10]/70 border border-white/[0.06] p-3 space-y-2">
                          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#FDBA74]">
                            Activité
                          </h3>
                          <div className="space-y-2">
                            <span className="block tabular-nums">
                              Foyer :{' '}
                              <strong className="text-[#D1D5DB]">
                                {householdProfiles.length} membre
                                {householdProfiles.length > 1 ? 's' : ''}
                              </strong>
                            </span>
                            <span className="block tabular-nums">
                              Écoute :{' '}
                              <strong className="text-[#FB923C]">
                                {formatWatchHours(totalWatchSeconds)}
                              </strong>
                            </span>
                            <span className="block tabular-nums">{totalHist} lecture(s)</span>
                            <span className="block tabular-nums">{devices.length} appareil(s)</span>
                          </div>
                        </section>
                      </div>

                      {user.role !== 'admin' && (
                        <div className="mt-2 p-2.5 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[#9AA3B2]">Toutes catégories :</span>
                            <button
                              type="button"
                              disabled={inlineSavingUserId === user.id}
                              onClick={() =>
                                void handleQuickPatchUser(
                                  user,
                                  { allowedCategories: null },
                                  `Toutes les catégories autorisées (Oui) pour @${user.username}.`
                                )
                              }
                              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                                !Array.isArray(user.allowedCategories)
                                  ? 'bg-[#22C55E]/20 text-[#86EFAC] border border-[#22C55E]/40'
                                  : 'bg-[#11151E] text-[#9AA3B2] border border-white/10'
                              }`}
                            >
                              Oui
                            </button>
                            <button
                              type="button"
                              onClick={() => setControllingUser(user)}
                              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                                Array.isArray(user.allowedCategories)
                                  ? 'bg-[#FB923C]/20 text-[#FDBA74] border border-[#FB923C]/40'
                                  : 'bg-[#11151E] text-[#9AA3B2] border border-white/10'
                              }`}
                            >
                              {Array.isArray(user.allowedCategories)
                                ? `Non (${user.allowedCategories.length}/7)`
                                : 'Non (Choisir)'}
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[#9AA3B2]">Durée :</span>
                            <span
                              className={`font-mono tabular-nums font-semibold ${
                                !user.accessExpiresAt ? 'text-[#22C55E]' : 'text-[#FDBA74]'
                              }`}
                            >
                              {!user.accessExpiresAt
                                ? 'Indéfini'
                                : getRemainingAccessInfo(user).label}
                            </span>
                            {[-1, 7, 30].map((delta) => (
                              <button
                                key={delta}
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { adjustDaysDelta: delta },
                                    `Durée ajustée (${delta > 0 ? `+${delta}` : delta} j) pour @${user.username}.`
                                  )
                                }
                                className="px-2 py-0.5 rounded bg-[#11151E] border border-white/10 font-mono text-[#D1D5DB] cursor-pointer"
                              >
                                {delta > 0 ? `+${delta}j` : `${delta}j`}
                              </button>
                            ))}
                            {user.accessExpiresAt && (
                              <button
                                type="button"
                                disabled={inlineSavingUserId === user.id}
                                onClick={() =>
                                  void handleQuickPatchUser(
                                    user,
                                    { accessDaysLimit: null },
                                    `Accès passé à Indéfini pour @${user.username}.`
                                  )
                                }
                                className="px-2 py-0.5 rounded bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#86EFAC] cursor-pointer"
                              >
                                Indéfini
                              </button>
                            )}
                          </div>
                        </div>
                      )}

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
                      onClick={() => {
                        setHistoryProfileFilter('all');
                        setHistoryModalUserId(user.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FDBA74] cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5 text-[#FB923C]" />
                      <span>Historique ({totalHist})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleExpanded(user.id)}
                      aria-expanded={expanded}
                      className="px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                    >
                      {expanded ? 'Masquer détails' : 'Foyer & appareils'}
                    </button>

                    {user.role !== 'admin' ? (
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
                          disabled={inlineSavingUserId === user.id}
                          onClick={() =>
                            void handleQuickPatchUser(
                              user,
                              { role: 'admin' },
                              `@${user.username} validé comme Administrateur par le propriétaire.`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Valider Admin</span>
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
                    ) : (
                      activeAdminCount > 1 &&
                      user.id !== authState.user?.id && (
                        <button
                          type="button"
                          disabled={inlineSavingUserId === user.id}
                          onClick={() =>
                            void handleQuickPatchUser(
                              user,
                              { role: 'viewer' },
                              `Droits Administrateur retirés pour @${user.username}.`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer disabled:opacity-50"
                        >
                          <span>Retirer Admin</span>
                        </button>
                      )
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
                                      src={getFastCoverUrl(np.posterUrl, 'thumb')}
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
                                      src={getFastCoverUrl(entry.posterUrl, 'thumb')}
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

      {/* Quick Password Reset / Generator Modal */}
      {passwordTargetUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Mot de passe de ${passwordTargetUser.displayName}`}
        >
          <form
            onSubmit={handleSaveModalPassword}
            className="w-full max-w-md bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#F4F5F7]">
                  Mot de passe · {passwordTargetUser.displayName}
                </h3>
                <p className="text-xs font-mono text-[#9AA3B2]">@{passwordTargetUser.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTargetUser(null)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#9AA3B2] leading-relaxed">
              Les mots de passe existants sont protégés par hachage <code className="font-mono">scrypt</code> et ne peuvent jamais être lus en clair. Définissez ou générez un nouveau mot de passe à transmettre au client.
            </p>

            <div className="space-y-2">
              <div className="relative">
                <input
                  type={modalShowPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  value={modalNewPassword}
                  onChange={(e) => setModalNewPassword(e.target.value)}
                  placeholder="Nouveau mot de passe (6+ caractères)"
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#090B10] border border-white/15 text-sm font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="button"
                  onClick={() => setModalShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                >
                  {modalShowPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setModalNewPassword(generateReadablePassword());
                  setModalShowPassword(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#FDBA74] hover:underline cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
                <span>Générer un mot de passe sécurisé</span>
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPasswordTargetUser(null)}
                className="px-4 py-2 rounded-lg text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingModalPassword || modalNewPassword.length < 6}
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                {savingModalPassword ? 'Enregistrement...' : 'Appliquer & Afficher'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Dedicated Client Watch History Modal */}
      {historyModalOverview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Historique de ${historyModalOverview.user.displayName}`}
        >
          <div className="w-full max-w-3xl max-h-[90dvh] bg-[#11151E] border border-white/10 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 bg-[#0D1017]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <History className="w-4 h-4 text-[#FB923C]" />
                  <h3 className="text-base font-semibold text-[#F4F5F7] truncate">
                    Historique de visionnage · {historyModalOverview.user.displayName}
                  </h3>
                </div>
                <p className="text-xs text-[#9AA3B2] mt-0.5">
                  @{historyModalOverview.user.username} ·{' '}
                  <strong className="text-[#FB923C]">
                    {formatWatchHours(historyModalOverview.totalWatchSeconds)}
                  </strong>{' '}
                  d’écoute cumulée · {historyModalOverview.householdProfiles.length} membre(s) dans
                  le foyer
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalUserId(null)}
                aria-label="Fermer"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {historyModalOverview.householdProfiles.length > 1 && (
              <div className="px-5 py-3 border-b border-white/[0.06] flex flex-wrap items-center gap-1.5 bg-[#090B10]/50">
                <button
                  type="button"
                  onClick={() => setHistoryProfileFilter('all')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                    historyProfileFilter === 'all'
                      ? 'playon-btn-primary'
                      : 'bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7]'
                  }`}
                >
                  Tous les membres ({historyModalOverview.history.length})
                </button>
                {historyModalOverview.householdProfiles.map((prof) => {
                  const count = historyModalOverview.history.filter(
                    (h) => h.profileId === prof.id
                  ).length;
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={() => setHistoryProfileFilter(prof.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                        historyProfileFilter === prof.id
                          ? 'playon-btn-primary'
                          : 'bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7]'
                      }`}
                    >
                      {prof.name} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex-1 overflow-y-auto playon-scroll p-5">
              {(() => {
                const items =
                  historyProfileFilter === 'all'
                    ? historyModalOverview.history
                    : historyModalOverview.history.filter(
                        (h) => h.profileId === historyProfileFilter
                      );
                if (items.length === 0) {
                  return (
                    <div className="py-12 text-center space-y-2">
                      <History className="w-8 h-8 text-[#6B7280] mx-auto" />
                      <p className="text-sm text-[#9AA3B2]">
                        Aucun historique de visionnage enregistré pour cette sélection.
                      </p>
                    </div>
                  );
                }
                return (
                  <div className="space-y-2.5">
                    {items.map(({ profileId, profileName, entry }) => {
                      const seriesLabel = formatSeriesEpisodeLabel(entry);
                      const pct =
                        entry.durationSec > 0
                          ? Math.min(100, Math.round((entry.positionSec / entry.durationSec) * 100))
                          : 0;
                      return (
                        <div
                          key={`${profileId}-${entry.mediaId}`}
                          className="flex items-center gap-3.5 p-3 rounded-xl bg-[#090B10] border border-white/[0.06]"
                        >
                          <div className="w-12 h-16 rounded-lg overflow-hidden bg-[#171C28] shrink-0 flex items-center justify-center">
                            {entry.posterUrl ? (
                              <img
                                src={getFastCoverUrl(entry.posterUrl, 'thumb')}
                                alt={entry.title || entry.mediaId}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : entry.mediaKind === 'audio' ? (
                              <Music className="w-5 h-5 text-[#FB923C]" />
                            ) : (
                              <Film className="w-5 h-5 text-[#9AA3B2]" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                                {entry.title || entry.mediaId}
                              </p>
                              {entry.durationSec > 0 && (
                                <span className="text-[11px] font-mono text-[#FDBA74] shrink-0">
                                  {pct}%
                                </span>
                              )}
                            </div>
                            {seriesLabel && (
                              <p className="text-xs font-medium text-[#FDBA74] truncate">
                                {seriesLabel}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#9AA3B2]">
                              <span>
                                Membre : <strong className="text-[#D1D5DB]">{profileName}</strong>
                              </span>
                              <span className="font-mono tabular-nums">
                                {formatDuration(entry.positionSec)}
                                {entry.durationSec > 0
                                  ? ` / ${formatDuration(entry.durationSec)}`
                                  : ''}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {formatDateTimeFr(entry.updatedAt)}
                              </span>
                            </div>
                            {entry.durationSec > 0 && (
                              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mt-1">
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
                );
              })()}
            </div>
          </div>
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
