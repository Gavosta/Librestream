import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownToLine,
  Bookmark,
  Cast,
  Compass,
  Download,
  Film,
  HardDrive,
  Home,
  LayoutGrid,
  Lock,
  LogOut,
  Music,
  Pencil,
  Play,
  Search,
  Server,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AuthGatePanel } from './components/AuthGatePanel';
import { CastView } from './components/CastView';
import { DownloadsView } from './components/DownloadsView';
import { EditMediaModal } from './components/EditMediaModal';
import { FamilySpaceModal } from './components/FamilySpaceModal';
import { MediaShelvesView } from './components/MediaShelvesView';
import { NetworkPrivacyView } from './components/NetworkPrivacyView';
import { TvReceiverScreen } from './components/TvReceiverScreen';
import { UpdateModal } from './components/UpdateModal';
import { UploadModal } from './components/UploadModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import type {
  AuthState,
  CastSessionState,
  FamilyProfile,
  MediaCategory,
  MediaItem,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
  UpdateStatus,
  WatchPartyState,
  WatchProgressEntry,
} from './types/media';
import {
  clearAllWatchProgress,
  formatBytes,
  formatDuration,
  formatSeriesEpisodeLabel,
  getActiveProfileId,
  getClientDeviceMeta,
  getProgressMap,
  mergeServerProgressMap,
  removeWatchProgress,
  setActiveProfileId as storeActiveProfileId,
} from './utils/format';
import {
  downloadMediaToVault,
  listVaultMedia,
  removeVaultMedia,
  type VaultEntryMeta,
} from './utils/offlineVault';

type AppTab = 'home' | 'library' | 'discover' | 'cast' | 'downloads' | 'network';
type FilterTab = 'Tous' | MediaCategory | 'Hors-ligne (App)';
type AppLaunchMode = 'standard' | 'host' | 'client' | 'tv';

const CATEGORY_TABS: FilterTab[] = [
  'Tous',
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
  'Hors-ligne (App)',
];

export default function App() {
  const initialParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const pathname =
    typeof window !== 'undefined' ? window.location.pathname.toLowerCase().replace(/\/+$/, '') : '';
  const rawMode = initialParams?.get('mode');
  const initialMode: AppLaunchMode =
    rawMode === 'tv'
      ? 'tv'
      : rawMode === 'host' || pathname === '/admin' || pathname === '/host'
        ? 'host'
        : rawMode === 'client'
          ? 'client'
          : 'standard';
  const initialPartyCode = initialParams?.get('party')?.trim().toUpperCase() || '';
  const initialInviteCode =
    initialParams?.get('invite')?.trim().toUpperCase() ||
    initialParams?.get('code')?.trim().toUpperCase() ||
    '';

  const [appMode, setAppMode] = useState<AppLaunchMode>(initialMode);
  const [activeTab, setActiveTab] = useState<AppTab>(
    initialMode === 'host' ? 'network' : 'home'
  );

  const [authState, setAuthState] = useState<AuthState>({
    hasAdmin: false,
    requireAuthForMedia: false,
    allowSelfRegistration: true,
    requireInviteCode: false,
    user: null,
  });
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(Boolean(initialInviteCode));
  const [isLocked, setIsLocked] = useState(false);

  const [catalog, setCatalog] = useState<MediaItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [privacy, setPrivacy] = useState<PrivacyConfig | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<FilterTab>('Tous');

  const [serverSwitcherOpen, setServerSwitcherOpen] = useState(false);
  const [remoteServerInput, setRemoteServerInput] = useState(
    typeof window !== 'undefined' ? window.location.origin : ''
  );

  const [playingMedia, setPlayingMedia] = useState<MediaItem | null>(null);
  const [playingTicket, setPlayingTicket] = useState<string | null>(null);
  const [playTrailerInitial, setPlayTrailerInitial] = useState(false);
  const [editingMedia, setEditingMedia] = useState<MediaItem | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  const [vaultEntries, setVaultEntries] = useState<VaultEntryMeta[]>([]);
  const [downloadingIds, setDownloadingIds] = useState<Record<string, number>>({});

  const [activeCastCode, setActiveCastCode] = useState('');
  const [pairedSession, setPairedSession] = useState<CastSessionState | null>(null);
  const castSourceRef = useRef<EventSource | null>(null);

  const [watchParty, setWatchParty] = useState<WatchPartyState | null>(null);
  const [partyUserName, setPartyUserName] = useState('Spectateur');
  const partySourceRef = useRef<EventSource | null>(null);

  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [familyModalTab, setFamilyModalTab] = useState<'profiles' | 'history'>('profiles');
  const [familyProfiles, setFamilyProfiles] = useState<FamilyProfile[]>([]);
  const [activeProfileId, setActiveProfileIdState] = useState<string>(() => getActiveProfileId());
  const [progressMap, setProgressMap] = useState<Record<string, WatchProgressEntry>>(() =>
    getProgressMap(getActiveProfileId())
  );

  const openFamilyModal = (tab: 'profiles' | 'history' = 'profiles') => {
    setFamilyModalTab(tab);
    setFamilyModalOpen(true);
  };

  const refreshVault = async () => {
    try {
      const items = await listVaultMedia();
      setVaultEntries(items);
    } catch {
      // Ignore
    }
  };

  const refreshUpdates = async (force = false) => {
    try {
      const res = await fetch(`/api/updates/check${force ? '?force=1' : ''}`);
      if (res.ok) {
        setUpdateStatus((await res.json()) as UpdateStatus);
      }
    } catch {
      // Ignore offline
    }
  };

  const refreshFamilyProfiles = async (tokenOverride?: string | null) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch('/api/family/profiles', { headers });
      if (res.ok) {
        const data = (await res.json()) as { profiles: FamilyProfile[] };
        const list = data.profiles || [];
        setFamilyProfiles(list);
        if (list.length > 0 && !list.some((p) => p.id === activeProfileId)) {
          const fallback = list[0].id;
          storeActiveProfileId(fallback);
          setActiveProfileIdState(fallback);
        }
      }
    } catch {
      // Ignore
    }
  };

  const refreshProgress = async (profileId = activeProfileId, tokenOverride?: string | null) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/progress?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers }
      );
      if (res.ok) {
        const data = (await res.json()) as { progress: Record<string, WatchProgressEntry> };
        const merged = mergeServerProgressMap(data.progress || {}, profileId);
        setProgressMap(merged);
        return;
      }
    } catch {
      // Fallback local
    }
    setProgressMap(getProgressMap(profileId));
  };

  const handleSelectProfile = async (profile: FamilyProfile) => {
    storeActiveProfileId(profile.id);
    setActiveProfileIdState(profile.id);
    setPartyUserName(profile.name);
    await refreshProgress(profile.id);
  };

  const handleClearWatchProgress = async (mediaId: string) => {
    removeWatchProgress(mediaId, activeProfileId);
    setProgressMap((prev) => {
      const next = { ...prev };
      delete next[mediaId];
      return next;
    });
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch(
      `/api/progress?profileId=${encodeURIComponent(activeProfileId)}&mediaId=${encodeURIComponent(mediaId)}`,
      { method: 'DELETE', headers }
    ).catch(() => {});
  };

  const handleClearAllWatchProgress = async () => {
    clearAllWatchProgress(activeProfileId);
    setProgressMap({});
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch(
      `/api/progress?profileId=${encodeURIComponent(activeProfileId)}`,
      { method: 'DELETE', headers }
    ).catch(() => {});
  };

  const refreshCatalog = async (tokenOverride?: string | null) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    const mediaRes = await fetch('/api/media', { headers });
    if (mediaRes.ok) {
      const mediaJson = (await mediaRes.json()) as { items: MediaItem[] };
      setCatalog(mediaJson.items || []);
      setCatalogError('');
      return mediaJson.items || [];
    }
    if (mediaRes.status === 401) {
      setCatalog([]);
    }
    return [];
  };

  const loadInitialData = async (tokenOverride?: string | null) => {
    setLoadingCatalog(true);
    setCatalogError('');
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;

    try {
      const currentProf = getActiveProfileId();
      const [meRes, mediaRes, netRes, privRes, authRes, updRes, famRes, progRes] = await Promise.all([
        fetch('/api/auth/me', { headers }),
        fetch('/api/media', { headers }),
        fetch('/api/network'),
        fetch('/api/privacy'),
        fetch('/api/auth/status', { headers }),
        fetch('/api/updates/check'),
        fetch('/api/family/profiles', { headers }),
        fetch(`/api/progress?profileId=${encodeURIComponent(currentProf)}`, { headers }),
      ]);

      if (meRes.ok) {
        const meJson = (await meRes.json()) as AuthState;
        setAuthState(meJson);
        if (meJson.user) {
          setPartyUserName(meJson.user.displayName);
        }
      }

      let loadedItems: MediaItem[] = [];
      if (mediaRes.ok) {
        const mediaJson = (await mediaRes.json()) as { items: MediaItem[] };
        loadedItems = mediaJson.items || [];
        setCatalog(loadedItems);
      } else if (mediaRes.status === 401) {
        setCatalog([]);
      } else {
        setCatalogError('Impossible de charger la bibliothèque locale.');
      }

      if (netRes.ok) setNetwork((await netRes.json()) as NetworkStatus);
      if (privRes.ok) setPrivacy((await privRes.json()) as PrivacyConfig);
      if (authRes.ok) {
        const authJson = (await authRes.json()) as { locked: boolean; unlocked: boolean };
        setIsLocked(authJson.locked && !authJson.unlocked);
      }
      if (updRes.ok) {
        setUpdateStatus((await updRes.json()) as UpdateStatus);
      }
      if (famRes.ok) {
        const famJson = (await famRes.json()) as { profiles: FamilyProfile[] };
        const profilesList = famJson.profiles || [];
        setFamilyProfiles(profilesList);
        const resolvedProf = profilesList.some((p) => p.id === currentProf)
          ? currentProf
          : profilesList[0]?.id || 'default';
        if (resolvedProf !== currentProf) {
          storeActiveProfileId(resolvedProf);
          setActiveProfileIdState(resolvedProf);
        }
      }
      if (progRes.ok) {
        const progJson = (await progRes.json()) as { progress: Record<string, WatchProgressEntry> };
        setProgressMap(mergeServerProgressMap(progJson.progress || {}, currentProf));
      } else {
        setProgressMap(getProgressMap(currentProf));
      }

      if (initialPartyCode && loadedItems.length > 0) {
        try {
          await joinWatchParty(initialPartyCode, 'Invité', loadedItems);
        } catch {
          // Ignore invalid invite code
        }
      }
    } catch {
      const offlineList = await listVaultMedia().catch(() => []);
      if (offlineList.length > 0) {
        setCatalog(offlineList.map((e) => e.media));
      } else {
        setCatalogError('Serveur local indisponible.');
      }
    } finally {
      setLoadingCatalog(false);
    }
  };

  useEffect(() => {
    refreshVault();
    loadInitialData();
    return () => {
      castSourceRef.current?.close();
      partySourceRef.current?.close();
    };
  }, []);

  const isHostAdminOnly = appMode === 'host';
  const isRemoteClientOnly = appMode === 'client';
  const isAdmin = !isRemoteClientOnly && (!authState.hasAdmin || authState.user?.role === 'admin');
  const isBlockedByAuthGate = authState.requireAuthForMedia && !authState.user;

  const vaultIdSet = useMemo(
    () => new Set(vaultEntries.map((entry) => entry.mediaId)),
    [vaultEntries]
  );

  const fetchStreamTicket = async (mediaId: string): Promise<string | null> => {
    if (!authToken) return null;
    try {
      const device = getClientDeviceMeta();
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/stream-ticket`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'x-device-id': device.deviceId,
          'x-device-name': device.deviceName,
        },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { ticket?: string };
      return data.ticket || null;
    } catch {
      return null;
    }
  };

  const openMediaPlayer = async (item: MediaItem, trailer = false) => {
    setPlayTrailerInitial(trailer);
    const ticket = await fetchStreamTicket(item.id);
    setPlayingTicket(ticket);
    setPlayingMedia(item);
  };

  const handleSaveToVault = async (item: MediaItem) => {
    setDownloadingIds((prev) => ({ ...prev, [item.id]: 0 }));
    try {
      const ticket = await fetchStreamTicket(item.id);
      await downloadMediaToVault(
        item,
        (pct) => setDownloadingIds((prev) => ({ ...prev, [item.id]: pct })),
        { authToken, streamTicket: ticket }
      );
      await refreshVault();
    } catch {
      // Ignore error
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleRemoveFromVault = async (mediaId: string) => {
    await removeVaultMedia(mediaId);
    await refreshVault();
  };

  const handleAuthenticated = async (user: PublicUser, token: string) => {
    setAuthToken(token);
    setAuthModalOpen(false);
    setPartyUserName(user.displayName);
    await loadInitialData(token);
  };

  const handleLogout = async () => {
    setAuthToken(null);
    setPlayingMedia(null);
    setPlayingTicket(null);
    await loadInitialData(null);
  };

  const joinCastSession = async (code: string) => {
    const res = await fetch(`/api/cast/session/${encodeURIComponent(code)}`);
    if (!res.ok) throw new Error('Session introuvable');
    const state = (await res.json()) as CastSessionState;
    setActiveCastCode(code);
    setPairedSession(state);

    castSourceRef.current?.close();
    const src = new EventSource(`/api/cast/events/${encodeURIComponent(code)}`);
    src.onmessage = (evt) => {
      try {
        setPairedSession(JSON.parse(evt.data) as CastSessionState);
      } catch {
        // Ignore
      }
    };
    castSourceRef.current = src;
  };

  const sendCastCommandToCode = async (
    code: string,
    action: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'stop',
    payload?: { mediaId?: string; positionSec?: number; volume?: number; muted?: boolean }
  ) => {
    if (code !== activeCastCode) {
      await joinCastSession(code);
    }
    const res = await fetch('/api/cast/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, action, ...payload }),
    });
    if (!res.ok) throw new Error('Échec de la commande Cast');
    const updated = (await res.json()) as CastSessionState;
    setPairedSession(updated);
  };

  const subscribeWatchParty = (
    roomCode: string,
    pid: string,
    itemsSource: MediaItem[] = catalog
  ) => {
    partySourceRef.current?.close();
    const src = new EventSource(
      `/api/watch-party/events/${encodeURIComponent(roomCode)}?participantId=${encodeURIComponent(pid)}`
    );
    src.onmessage = (evt) => {
      try {
        const nextState = JSON.parse(evt.data) as WatchPartyState;
        setWatchParty(nextState);
        if (nextState.mediaId) {
          const target = itemsSource.find((m) => m.id === nextState.mediaId);
          if (target) {
            setPlayingMedia((curr) => (curr?.id === target.id ? curr : target));
          }
        }
      } catch {
        // Ignore
      }
    };
    partySourceRef.current = src;
  };

  const createWatchParty = async (userName: string, mediaId: string) => {
    const res = await fetch('/api/watch-party/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userName, mediaId }),
    });
    if (!res.ok) throw new Error('Create failed');
    const data = (await res.json()) as { state: WatchPartyState; participantId: string };
    setPartyUserName(userName);
    setWatchParty(data.state);
    subscribeWatchParty(data.state.roomCode, data.participantId);
  };

  const joinWatchParty = async (
    roomCode: string,
    userName: string,
    itemsSource: MediaItem[] = catalog
  ) => {
    const res = await fetch('/api/watch-party/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomCode, userName }),
    });
    if (!res.ok) throw new Error('Join failed');
    const data = (await res.json()) as { state: WatchPartyState; participantId: string };
    setPartyUserName(userName);
    setWatchParty(data.state);
    subscribeWatchParty(data.state.roomCode, data.participantId, itemsSource);
    if (data.state.mediaId) {
      const target = itemsSource.find((m) => m.id === data.state.mediaId);
      if (target) await openMediaPlayer(target, false);
    }
  };

  const syncWatchParty = async (patch: {
    mediaId?: string;
    status?: 'playing' | 'paused';
    positionSec?: number;
    playbackRate?: number;
  }) => {
    if (!watchParty) return;
    await fetch('/api/watch-party/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomCode: watchParty.roomCode,
        updatedBy: partyUserName,
        ...patch,
      }),
    });
  };

  const sendPartyChat = async (text: string) => {
    if (!watchParty) return;
    await fetch('/api/watch-party/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomCode: watchParty.roomCode,
        author: partyUserName,
        text,
      }),
    });
  };

  const leaveWatchParty = () => {
    partySourceRef.current?.close();
    partySourceRef.current = null;
    setWatchParty(null);
  };

  const handleDeleteMedia = async (item: MediaItem) => {
    if (item.isSample) return;
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/media/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers,
      });
      if (res.status === 401) {
        setIsLocked(true);
        setAuthModalOpen(true);
        return;
      }
      if (res.ok) {
        setCatalog((prev) => prev.filter((entry) => entry.id !== item.id));
      }
    } catch {
      // Ignore
    }
  };

  const handleUnlockWithPin = async (pin: string): Promise<boolean> => {
    try {
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { unlocked: boolean; token?: string };
      if (data.unlocked && data.token) {
        setAuthToken(data.token);
        setIsLocked(false);
        await loadInitialData(data.token);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const handleSaveNetwork = async (patch: Partial<NetworkStatus>) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/network', {
      method: 'POST',
      headers,
      body: JSON.stringify(patch),
    });
    if (res.status === 401) {
      setIsLocked(true);
      throw new Error('Unauthorized');
    }
    if (!res.ok) throw new Error('Save failed');
    setNetwork((await res.json()) as NetworkStatus);
  };

  const handleSavePrivacy = async (patch: Partial<PrivacyConfig> & { newPin?: string }) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/privacy', {
      method: 'POST',
      headers,
      body: JSON.stringify(patch),
    });
    if (res.status === 401) {
      setIsLocked(true);
      throw new Error('Unauthorized');
    }
    if (!res.ok) throw new Error('Privacy save failed');
    const data = (await res.json()) as { privacy: PrivacyConfig; token?: string };
    setPrivacy(data.privacy);
    setAuthState((prev) => ({
      ...prev,
      requireAuthForMedia: data.privacy.requireAuthForMedia,
      allowSelfRegistration: data.privacy.allowSelfRegistration,
      requireInviteCode: data.privacy.requireInviteCode,
    }));
    if (data.token) {
      setAuthToken(data.token);
      setIsLocked(false);
    }
  };

  const handleConnectRemoteServer = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = remoteServerInput.trim().replace(/\/$/, '');
    if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) return;
    window.location.href = `${cleaned}/?mode=client`;
  };

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sourceList =
      selectedCategory === 'Hors-ligne (App)'
        ? vaultEntries.map((entry) => entry.media)
        : catalog;

    return sourceList.filter((item) => {
      const catOk =
        selectedCategory === 'Tous' ||
        selectedCategory === 'Hors-ligne (App)' ||
        item.category === selectedCategory;
      if (!catOk) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.codec.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.seriesName || '').toLowerCase().includes(q) ||
        (item.artistName || '').toLowerCase().includes(q)
      );
    });
  }, [catalog, vaultEntries, searchQuery, selectedCategory]);

  const featuredItem = catalog[0] || null;
  const activeProfile =
    familyProfiles.find((p) => p.id === activeProfileId) || familyProfiles[0] || null;
  const userInitial = (activeProfile?.name || authState.user?.displayName || 'L')
    .slice(0, 1)
    .toUpperCase();
  const userAvatarColor = activeProfile?.avatarColor || '#E5A93C';

  if (appMode === 'tv') {
    return (
      <>
        <TvReceiverScreen
          catalog={catalog}
          updateStatus={updateStatus}
          activeProfileId={activeProfileId}
          authToken={authToken}
          disableHistory={Boolean(privacy?.disableHistory)}
          onOpenUpdates={() => setUpdateModalOpen(true)}
          onProgressUpdated={(entry) =>
            setProgressMap((prev) => ({ ...prev, [entry.mediaId]: entry }))
          }
          onExitTvMode={() => {
            setAppMode('standard');
            if (window.location.search.includes('mode=tv')) {
              window.history.replaceState({}, '', '/');
            }
          }}
        />
        <UpdateModal
          open={updateModalOpen}
          updateStatus={updateStatus}
          onClose={() => setUpdateModalOpen(false)}
          onRefreshCheck={() => refreshUpdates(true)}
        />
      </>
    );
  }

  // Dedicated Mode 1: Host Server Admin Console (?mode=host -> LibreStream-Host-Admin.exe)
  if (isHostAdminOnly) {
    return (
      <div className="min-h-screen bg-[#0B0D12] text-[#F4F5F7] flex flex-col">
        <header className="sticky top-0 z-30 bg-[#0B0D12]/95 backdrop-blur-md border-b border-white/[0.08]">
          <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="font-display text-lg font-bold tracking-tight text-[#F4F5F7]">
                Libre<span className="text-[#E5A93C]">Stream</span>
              </span>
              <span className="px-2.5 py-0.5 rounded bg-[#E5A93C]/15 border border-[#E5A93C]/30 text-[11px] font-mono text-[#E5A93C]">
                HOST ADMIN
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="hidden sm:inline text-xs font-mono text-[#9AA3B2]">
                Flux actifs : {network?.activeStreams ?? 0}
              </span>
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                aria-label="Mises à jour LibreStream"
                title={
                  updateStatus?.hasUpdate
                    ? `Nouvelle mise à jour disponible : v${updateStatus.latestVersion}`
                    : `LibreStream v${updateStatus?.currentVersion || '1.1.0'} à jour`
                }
                className={`relative p-2 rounded-lg transition-colors cursor-pointer ${
                  updateStatus?.hasUpdate
                    ? 'text-[#E5A93C] bg-[#E5A93C]/15'
                    : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10'
                }`}
              >
                {updateStatus?.hasUpdate ? (
                  <Sparkles className="w-5 h-5" />
                ) : (
                  <ArrowDownToLine className="w-5 h-5" />
                )}
                {updateStatus?.hasUpdate && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#E5A93C] animate-pulse" />
                )}
              </button>
              <a
                href="/api/downloads/windows-server"
                download
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#E5A93C] hover:text-[#E5A93C] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Pack Host (.exe)</span>
              </a>
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importer média</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAppMode('standard');
                  setActiveTab('home');
                  window.history.replaceState({}, '', '/');
                }}
                className="px-3 py-2 rounded-lg bg-[#181D29] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer"
              >
                Vue Complète
              </button>
              <button
                type="button"
                onClick={() => openFamilyModal('profiles')}
                title={`Espace Famille · ${activeProfile?.name || 'Profil'}`}
                className="w-8 h-8 rounded-full text-[#0B0D12] text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer"
                style={{ backgroundColor: userAvatarColor }}
              >
                {userInitial}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 space-y-10">
          <NetworkPrivacyView
            authState={authState}
            network={network}
            privacy={privacy}
            authToken={authToken}
            isLocked={isLocked}
            onUnlockWithPin={handleUnlockWithPin}
            onSaveNetwork={handleSaveNetwork}
            onSavePrivacy={handleSavePrivacy}
            onMediaIndexed={async () => {
              await refreshCatalog();
            }}
            onTunnelUpdated={() => loadInitialData()}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={handleLogout}
          />

          {/* Host Admin Catalog Index Table */}
          <section className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-[#F4F5F7]">
                  Catalogue hébergé ({catalog.length})
                </h2>
                <p className="text-xs text-[#9AA3B2]">
                  Renommez vos fiches, changez les couvertures ou contrôlez l’accès réseau sans modifier les fichiers sources.
                </p>
              </div>
              <button
                type="button"
                onClick={() => refreshCatalog()}
                className="px-3 py-1.5 rounded-lg bg-[#181D29] text-xs text-[#F4F5F7] hover:text-[#E5A93C] cursor-pointer"
              >
                Actualiser
              </button>
            </div>

            <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-lg overflow-hidden">
              {catalog.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#0B0D12]/60"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-[#F4F5F7] truncate">{item.title}</p>
                    <p className="text-xs text-[#9AA3B2] truncate font-mono">
                      {item.category} · {item.resolution} · {item.codec} · {formatBytes(item.sizeBytes)} ·{' '}
                      {item.visibility}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingMedia(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#181D29] text-xs text-[#F4F5F7] hover:text-[#E5A93C] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Modifier</span>
                    </button>
                    {!item.isSample && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMedia(item)}
                        className="p-1.5 rounded text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                        aria-label={`Supprimer ${item.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </main>

        <EditMediaModal
          media={editingMedia}
          catalog={catalog}
          authToken={authToken}
          onClose={() => setEditingMedia(null)}
          onSaved={(updated) => {
            setCatalog((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            setEditingMedia(updated);
          }}
        />
        <UploadModal
          open={uploadOpen}
          authToken={authToken}
          onClose={() => setUploadOpen(false)}
          onUploaded={(item) => setCatalog((prev) => [item, ...prev])}
        />
        {authModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="relative w-full max-w-md">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Fermer"
                className="absolute right-4 top-12 p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
              <AuthGatePanel
                hasAdmin={authState.hasAdmin}
                allowSelfRegistration={authState.allowSelfRegistration}
                requireInviteCode={authState.requireInviteCode}
                initialInviteCode={initialInviteCode}
                serverName={network?.serverName || 'LibreStream'}
                onAuthenticated={handleAuthenticated}
              />
            </div>
          </div>
        )}
        <FamilySpaceModal
          open={familyModalOpen}
          initialTab={familyModalTab}
          authState={authState}
          authToken={authToken}
          profiles={familyProfiles}
          activeProfileId={activeProfileId}
          catalog={catalog}
          progressMap={progressMap}
          disableHistory={Boolean(privacy?.disableHistory)}
          onClose={() => setFamilyModalOpen(false)}
          onSelectProfile={handleSelectProfile}
          onProfilesChanged={() => refreshFamilyProfiles()}
          onOpenAuthModal={() => setAuthModalOpen(true)}
          onLogout={handleLogout}
          onPlayMedia={(item) => openMediaPlayer(item, false)}
          onClearProgress={handleClearWatchProgress}
          onClearAllProgress={handleClearAllWatchProgress}
        />
        <UpdateModal
          open={updateModalOpen}
          updateStatus={updateStatus}
          onClose={() => setUpdateModalOpen(false)}
          onRefreshCheck={() => refreshUpdates(true)}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#F4F5F7] flex flex-col pb-20 md:pb-0">
      {/* Top Bar: Plex-inspired dark cinema header on mobile/client + clean nav on desktop */}
      <header className="sticky top-0 z-30 bg-[#0B0D12]/95 backdrop-blur-md border-b border-white/[0.06]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="font-display text-xl font-bold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Libre<span className="text-[#E5A93C]">Stream</span>
            </button>

            <nav
              aria-label="Navigation principale"
              className="hidden md:flex items-center gap-6 text-sm font-medium"
            >
              {(
                [
                  ['home', 'Accueil'],
                  ['library', 'Bibliothèques'],
                  ['discover', 'Découvrir'],
                  ['cast', 'Diffusion TV'],
                  ...(!isRemoteClientOnly
                    ? ([
                        ['downloads', 'Apps .EXE & APK'],
                        ['network', 'Hôte Admin'],
                      ] as Array<[AppTab, string]>)
                    : []),
                ] as Array<[AppTab, string]>
              ).map(([tab, label]) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                      active
                        ? 'text-[#F4F5F7] border-[#E5A93C]'
                        : 'text-[#9AA3B2] border-transparent hover:text-[#F4F5F7]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right Action Icons (Search, Cast, Offline Vault/Bookmark, Avatar / Upload) */}
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => !v);
                setActiveTab('library');
              }}
              aria-label="Rechercher"
              className="p-2 rounded-lg text-[#F4F5F7] hover:bg-white/10 transition-colors cursor-pointer"
            >
              <Search className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('cast')}
              aria-label="Diffuser sur TV"
              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                activeTab === 'cast'
                  ? 'text-[#E5A93C] bg-[#181D29]'
                  : 'text-[#F4F5F7] hover:bg-white/10'
              }`}
            >
              <Cast className="w-5 h-5" />
            </button>

            {(privacy?.allowOfflineDownloads || vaultEntries.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('Hors-ligne (App)');
                  setActiveTab('library');
                }}
                aria-label="Coffre hors-ligne"
                title={`Coffre hors-ligne (${vaultEntries.length})`}
                className="p-2 rounded-lg text-[#F4F5F7] hover:bg-white/10 transition-colors cursor-pointer relative"
              >
                <Bookmark className="w-5 h-5" />
                {vaultEntries.length > 0 && (
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#E5A93C]" />
                )}
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importer</span>
              </button>
            )}

            {!isRemoteClientOnly && (
              <button
                type="button"
                onClick={() => setActiveTab('network')}
                aria-label="Hôte Admin"
                title="Console Hôte Admin (/?mode=host)"
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  activeTab === 'network'
                    ? 'text-[#E5A93C] bg-[#181D29]'
                    : 'text-[#F4F5F7] hover:bg-white/10'
                }`}
              >
                <HardDrive className="w-5 h-5" />
              </button>
            )}

            {isRemoteClientOnly && (
              <button
                type="button"
                onClick={() => setServerSwitcherOpen(true)}
                title="Changer de serveur distant"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#E5A93C] hover:bg-white/10 cursor-pointer"
              >
                <Server className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setUpdateModalOpen(true)}
              aria-label="Mises à jour LibreStream"
              title={
                updateStatus?.hasUpdate
                  ? `Nouvelle mise à jour disponible : v${updateStatus.latestVersion}`
                  : `LibreStream v${updateStatus?.currentVersion || '1.1.0'} à jour`
              }
              className={`relative p-2 rounded-lg transition-colors cursor-pointer ${
                updateStatus?.hasUpdate
                  ? 'text-[#E5A93C] bg-[#E5A93C]/15'
                  : 'text-[#F4F5F7] hover:bg-white/10'
              }`}
            >
              {updateStatus?.hasUpdate ? (
                <Sparkles className="w-5 h-5" />
              ) : (
                <ArrowDownToLine className="w-5 h-5" />
              )}
              {updateStatus?.hasUpdate && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#E5A93C] animate-pulse" />
              )}
            </button>

            <button
              type="button"
              onClick={() => openFamilyModal('profiles')}
              aria-label={activeProfile?.name || authState.user?.displayName || 'Espace Famille'}
              title={`Espace Famille · ${activeProfile?.name || 'Profil'}`}
              className="w-8 h-8 rounded-full text-[#0B0D12] text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer ring-2 ring-white/15 hover:ring-[#E5A93C] transition-all"
              style={{ backgroundColor: userAvatarColor }}
            >
              {userInitial}
            </button>
          </div>
        </div>

        {searchOpen && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher un film, série, album, codec (H.265, FLAC, AC3)..."
                className="w-full pl-10 pr-4 py-2 rounded-lg bg-[#12161F] border border-white/15 text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#E5A93C]"
              />
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 md:py-8 space-y-8">
        {isBlockedByAuthGate &&
        (activeTab === 'home' ||
          activeTab === 'library' ||
          activeTab === 'discover' ||
          activeTab === 'cast') ? (
          <AuthGatePanel
            hasAdmin={authState.hasAdmin}
            allowSelfRegistration={authState.allowSelfRegistration}
            requireInviteCode={authState.requireInviteCode}
            initialInviteCode={initialInviteCode}
            serverName={network?.serverName || 'LibreStream'}
            onAuthenticated={handleAuthenticated}
          />
        ) : (
          <>
            {activeTab === 'home' && (
              <>
                {!authState.hasAdmin && !isRemoteClientOnly && (
                  <div className="rounded-xl bg-[#12161F] border border-[#E5A93C]/35 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Activez votre compte Hôte pour ouvrir l’inscription à vos utilisateurs
                      </p>
                      <p className="text-xs text-[#9AA3B2]">
                        Une fois activé, vos clients Windows (.exe) et Mobile (.apk) se connectent avec leur compte personnel.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Configurer l’accès compte
                    </button>
                  </div>
                )}

                {loadingCatalog ? (
                  <div className="space-y-6">
                    {[1, 2].map((row) => (
                      <div key={row} className="space-y-3">
                        <div className="h-5 w-56 bg-[#181D29] rounded animate-pulse" />
                        <div className="flex gap-3.5 overflow-hidden">
                          {[1, 2, 3, 4].map((card) => (
                            <div
                              key={card}
                              className="w-36 aspect-[2/3] rounded-lg bg-[#12161F] animate-pulse shrink-0"
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : catalogError ? (
                  <div className="rounded-xl bg-[#12161F] border border-white/[0.08] p-8 text-center space-y-3">
                    <p className="text-sm text-[#EF4444]">{catalogError}</p>
                    <button
                      type="button"
                      onClick={() => loadInitialData()}
                      className="px-4 py-2 rounded-lg bg-[#181D29] text-xs font-medium text-[#F4F5F7] cursor-pointer"
                    >
                      Réessayer
                    </button>
                  </div>
                ) : (
                  <MediaShelvesView
                    catalog={catalog}
                    serverName={network?.serverName || 'LIBRESTREAM-HOST'}
                    vaultIdSet={vaultIdSet}
                    disableHistory={Boolean(privacy?.disableHistory)}
                    progressMap={progressMap}
                    activeProfileName={activeProfile?.name}
                    onPlay={(item) => openMediaPlayer(item, false)}
                    onOpenCategory={(cat) => {
                      setSelectedCategory(cat);
                      setActiveTab('library');
                    }}
                    onClearProgress={handleClearWatchProgress}
                    onOpenHistory={() => openFamilyModal('history')}
                  />
                )}
              </>
            )}

            {activeTab === 'discover' && (
              <div className="space-y-8">
                {featuredItem && (
                  <section className="relative rounded-xl overflow-hidden border border-white/[0.08] bg-[#12161F]">
                    <div className="aspect-[16/9] md:aspect-[21/9] w-full relative">
                      {featuredItem.posterUrl ? (
                        <img
                          src={featuredItem.posterUrl}
                          alt={featuredItem.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-[#181D29] to-[#0B0D12]" />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D12] via-[#0B0D12]/60 to-transparent" />

                      <div className="absolute inset-x-0 bottom-0 p-6 md:p-10 max-w-2xl space-y-3">
                        <p className="text-xs text-[#D1D5DB]">
                          {featuredItem.category} · {featuredItem.year} · {featuredItem.resolution} ·{' '}
                          {featuredItem.codec}
                        </p>
                        <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F4F5F7] text-balance">
                          {featuredItem.title}
                        </h1>
                        <p className="text-sm text-[#D1D5DB] line-clamp-2 leading-relaxed">
                          {featuredItem.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 pt-2">
                          <button
                            type="button"
                            onClick={() => openMediaPlayer(featuredItem, false)}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-sm font-semibold hover:bg-[#F0B952] transition-colors cursor-pointer"
                          >
                            <Play className="w-4 h-4 fill-current" />
                            <span>Lire maintenant</span>
                          </button>
                          {featuredItem.trailerUrl && (
                            <button
                              type="button"
                              onClick={() => openMediaPlayer(featuredItem, true)}
                              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#12161F]/90 border border-white/15 text-sm font-medium text-[#F4F5F7] hover:bg-[#181D29] transition-colors cursor-pointer"
                            >
                              <Film className="w-4 h-4 text-[#E5A93C]" />
                              <span>Bande-annonce</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveTab('cast')}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#12161F]/90 border border-white/15 text-sm font-medium text-[#F4F5F7] hover:bg-[#181D29] transition-colors cursor-pointer"
                          >
                            <Cast className="w-4 h-4 text-[#E5A93C]" />
                            <span>TV / Simultané</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                {!isRemoteClientOnly && <DownloadsView network={network} />}
              </div>
            )}

            {activeTab === 'library' && (
              <>
                <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-[#12161F] border border-white/[0.08] overflow-x-auto">
                    {CATEGORY_TABS.filter(
                      (cat) =>
                        cat !== 'Hors-ligne (App)' ||
                        Boolean(privacy?.allowOfflineDownloads) ||
                        vaultEntries.length > 0
                    ).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(cat)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          selectedCategory === cat
                            ? 'bg-[#E5A93C] text-[#0B0D12] font-semibold'
                            : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                        }`}
                      >
                        {cat}
                        {cat === 'Hors-ligne (App)' && vaultEntries.length > 0
                          ? ` (${vaultEntries.length})`
                          : ''}
                      </button>
                    ))}
                  </div>

                  <div className="relative w-full lg:w-72 shrink-0">
                    <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Rechercher un titre, série, artiste..."
                      aria-label="Rechercher un média"
                      className="w-full pl-10 pr-4 py-2 rounded-lg bg-[#12161F] border border-white/[0.08] text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#E5A93C]"
                    />
                  </div>
                </section>

                {filteredCatalog.length === 0 ? (
                  <div className="rounded-xl bg-[#12161F] border border-white/[0.08] p-10 text-center space-y-3">
                    <Film className="w-8 h-8 text-[#9AA3B2] mx-auto" />
                    <p className="text-base font-semibold text-[#F4F5F7]">
                      {selectedCategory === 'Hors-ligne (App)'
                        ? 'Aucun média téléchargé dans le coffre hors-ligne'
                        : 'Aucun média disponible pour ce filtre'}
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      {selectedCategory === 'Hors-ligne (App)'
                        ? 'Cliquez sur « Coffre App » pour chiffrer un média localement.'
                        : 'Modifiez votre recherche ou importez un dossier.'}
                    </p>
                  </div>
                ) : (
                  <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {filteredCatalog.map((item) => {
                      const savedSec = privacy?.disableHistory
                        ? 0
                        : progressMap[item.id]?.positionSec || 0;
                      const progressPct =
                        item.durationSec > 0 && savedSec > 0
                          ? Math.min(100, Math.round((savedSec / item.durationSec) * 100))
                          : 0;
                      const inVault = vaultIdSet.has(item.id);
                      const dlProgress = downloadingIds[item.id];

                      return (
                        <article
                          key={item.id}
                          className="group bg-[#12161F] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5"
                        >
                          <div>
                            <button
                              type="button"
                              onClick={() => openMediaPlayer(item, false)}
                              className="relative aspect-video w-full bg-[#181D29] overflow-hidden block text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                            >
                              {item.posterUrl ? (
                                <img
                                  src={item.posterUrl}
                                  alt={item.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                                />
                              ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#181D29] to-[#0B0D12] px-4">
                                  {item.mediaKind === 'audio' ? (
                                    <Music className="w-8 h-8 text-[#E5A93C]" />
                                  ) : (
                                    <Film className="w-8 h-8 text-[#E5A93C]" />
                                  )}
                                  <span className="text-xs text-[#9AA3B2] truncate max-w-full">
                                    {item.filename}
                                  </span>
                                </div>
                              )}
                              <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-3">
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F4F5F7]">
                                  <Play className="w-3.5 h-3.5 fill-current text-[#E5A93C]" />
                                  <span>Lire dans LibreStream</span>
                                </span>
                              </div>
                              {progressPct > 0 && (
                                <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                                  <div
                                    className="h-full bg-[#E5A93C]"
                                    style={{ width: `${progressPct}%` }}
                                  />
                                </div>
                              )}
                            </button>

                            <div className="p-4 space-y-1.5">
                              <p className="text-xs text-[#9AA3B2] tabular-nums truncate">
                                {item.category} · {item.year} · {item.codec} ·{' '}
                                {formatDuration(item.durationSec)} · {formatBytes(item.sizeBytes)}
                              </p>
                              <h2 className="text-base font-semibold text-[#F4F5F7] truncate">
                                {item.title}
                              </h2>
                              {formatSeriesEpisodeLabel(item) && (
                                <p className="text-xs font-medium text-[#E5A93C] truncate">
                                  {formatSeriesEpisodeLabel(item)}
                                </p>
                              )}
                              <p className="text-xs text-[#9AA3B2] line-clamp-2 leading-relaxed">
                                {item.description || item.subtitle}
                              </p>
                            </div>
                          </div>

                          <div className="px-4 py-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => openMediaPlayer(item, false)}
                                className="text-xs font-semibold text-[#E5A93C] hover:text-[#F0B952] cursor-pointer"
                              >
                                Lire
                              </button>
                              {item.trailerUrl && (
                                <button
                                  type="button"
                                  onClick={() => openMediaPlayer(item, true)}
                                  className="text-xs text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer"
                                >
                                  Bande-annonce
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {inVault ? (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFromVault(item.id)}
                                  title="Supprimer du coffre hors-ligne"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181D29] text-xs text-[#22C55E] hover:text-[#EF4444] cursor-pointer"
                                >
                                  <Lock className="w-3 h-3" />
                                  <span>Hors-ligne</span>
                                </button>
                              ) : privacy?.allowOfflineDownloads ? (
                                <button
                                  type="button"
                                  disabled={dlProgress !== undefined}
                                  onClick={() => handleSaveToVault(item)}
                                  title="Télécharger chiffré (lisible uniquement dans l'app)"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181D29] text-xs text-[#D1D5DB] hover:text-[#E5A93C] cursor-pointer disabled:opacity-50"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>
                                    {dlProgress !== undefined ? `${dlProgress}%` : 'Coffre App'}
                                  </span>
                                </button>
                              ) : null}

                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setEditingMedia(item)}
                                  aria-label={`Modifier ${item.title}`}
                                  title="Modifier nom, catégorie, cover art, bande-annonce"
                                  className="p-1.5 rounded text-[#9AA3B2] hover:text-[#E5A93C] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {isAdmin && !item.isSample && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMedia(item)}
                                  aria-label={`Retirer ${item.title}`}
                                  className="p-1.5 rounded text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </section>
                )}
              </>
            )}

            {activeTab === 'cast' && (
              <CastView
                catalog={catalog}
                network={network}
                pairedSession={pairedSession}
                activeCastCode={activeCastCode}
                watchParty={watchParty}
                onJoinSession={joinCastSession}
                onSendCommand={(action, payload) =>
                  sendCastCommandToCode(activeCastCode, action, payload)
                }
                onOpenTvMode={() => setAppMode('tv')}
                onCreateWatchParty={createWatchParty}
                onJoinWatchParty={joinWatchParty}
                onOpenMedia={(item) => openMediaPlayer(item, false)}
              />
            )}
          </>
        )}

        {activeTab === 'downloads' && !isRemoteClientOnly && <DownloadsView network={network} />}

        {activeTab === 'network' && !isRemoteClientOnly && (
          <NetworkPrivacyView
            authState={authState}
            network={network}
            privacy={privacy}
            authToken={authToken}
            isLocked={isLocked}
            onUnlockWithPin={handleUnlockWithPin}
            onSaveNetwork={handleSaveNetwork}
            onSavePrivacy={handleSavePrivacy}
            onMediaIndexed={async () => {
              await refreshCatalog();
            }}
            onTunnelUpdated={() => loadInitialData()}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={handleLogout}
          />
        )}
      </main>

      {/* Bottom Tab Bar on Mobile (and Remote Client), matching Plex screenshot */}
      <nav
        aria-label="Navigation mobile inférieure"
        className="md:hidden fixed inset-x-0 bottom-0 z-30 bg-[#0B0D12]/95 backdrop-blur-md border-t border-white/[0.08] px-4 py-2 flex items-center justify-around"
      >
        <button
          type="button"
          onClick={() => setActiveTab('home')}
          className="flex flex-col items-center gap-1 cursor-pointer"
        >
          <span
            className={`px-4 py-1 rounded-full transition-colors ${
              activeTab === 'home' ? 'bg-[#1C212E] text-[#E5A93C]' : 'text-[#9AA3B2]'
            }`}
          >
            <Home className="w-5 h-5" />
          </span>
          <span
            className={`text-[11px] font-medium ${
              activeTab === 'home' ? 'text-[#E5A93C]' : 'text-[#9AA3B2]'
            }`}
          >
            Accueil
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('library')}
          className="flex flex-col items-center gap-1 cursor-pointer"
        >
          <span
            className={`px-4 py-1 rounded-full transition-colors ${
              activeTab === 'library' ? 'bg-[#1C212E] text-[#E5A93C]' : 'text-[#9AA3B2]'
            }`}
          >
            <LayoutGrid className="w-5 h-5" />
          </span>
          <span
            className={`text-[11px] font-medium ${
              activeTab === 'library' ? 'text-[#E5A93C]' : 'text-[#9AA3B2]'
            }`}
          >
            Bibliothèques
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('discover')}
          className="flex flex-col items-center gap-1 cursor-pointer"
        >
          <span
            className={`px-4 py-1 rounded-full transition-colors ${
              activeTab === 'discover' ? 'bg-[#1C212E] text-[#E5A93C]' : 'text-[#9AA3B2]'
            }`}
          >
            <Compass className="w-5 h-5" />
          </span>
          <span
            className={`text-[11px] font-medium ${
              activeTab === 'discover' ? 'text-[#E5A93C]' : 'text-[#9AA3B2]'
            }`}
          >
            Découvrir
          </span>
        </button>

        {!isRemoteClientOnly && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('downloads')}
              className="flex flex-col items-center gap-1 cursor-pointer"
            >
              <span
                className={`px-3 py-1 rounded-full transition-colors ${
                  activeTab === 'downloads' ? 'bg-[#1C212E] text-[#E5A93C]' : 'text-[#9AA3B2]'
                }`}
              >
                <Download className="w-5 h-5" />
              </span>
              <span
                className={`text-[11px] font-medium ${
                  activeTab === 'downloads' ? 'text-[#E5A93C]' : 'text-[#9AA3B2]'
                }`}
              >
                Apps .EXE
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('network')}
              className="flex flex-col items-center gap-1 cursor-pointer"
            >
              <span
                className={`px-3 py-1 rounded-full transition-colors ${
                  activeTab === 'network' ? 'bg-[#1C212E] text-[#E5A93C]' : 'text-[#9AA3B2]'
                }`}
              >
                <Shield className="w-5 h-5" />
              </span>
              <span
                className={`text-[11px] font-medium ${
                  activeTab === 'network' ? 'text-[#E5A93C]' : 'text-[#9AA3B2]'
                }`}
              >
                Admin
              </span>
            </button>
          </>
        )}
      </nav>

      <footer className="hidden md:block border-t border-white/[0.08] py-6 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#9AA3B2]">
          <p>
            LibreStream · Serveur média open source auto-hébergé, transcodage CPU/GPU, zéro télémétrie.
          </p>
          <div className="flex items-center gap-5">
            {authState.user && (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 hover:text-[#F4F5F7] transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Déconnexion</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setAppMode('tv')}
              className="hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Mode TV
            </button>
            {!isRemoteClientOnly && (
              <button
                type="button"
                onClick={() => setActiveTab('downloads')}
                className="hover:text-[#F4F5F7] transition-colors cursor-pointer"
              >
                2 Apps Windows (.exe) &amp; APK Mobile
              </button>
            )}
          </div>
        </div>
      </footer>

      {serverSwitcherOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Serveur distant"
        >
          <form
            onSubmit={handleConnectRemoteServer}
            className="w-full max-w-md bg-[#12161F] border border-white/10 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Connexion au serveur distant
              </h3>
              <button
                type="button"
                onClick={() => setServerSwitcherOpen(false)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#9AA3B2]">
              Entrez l’adresse LAN (<code className="font-mono">http://192.168.x.x:3000</code>) ou l’URL HTTPS du serveur Hôte Windows.
            </p>
            <input
              type="url"
              required
              value={remoteServerInput}
              onChange={(e) => setRemoteServerInput(e.target.value)}
              placeholder="https://mon-serveur.trycloudflare.com"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B0D12] border border-white/15 text-sm font-mono text-[#F4F5F7]"
            />
            {authState.user && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06] text-xs">
                <span className="text-[#9AA3B2] truncate">
                  Connecté : <strong className="text-[#F4F5F7]">{authState.user.displayName}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setServerSwitcherOpen(false);
                    handleLogout();
                  }}
                  className="inline-flex items-center gap-1 text-[#EF4444] hover:underline cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Déconnexion</span>
                </button>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setServerSwitcherOpen(false)}
                className="px-4 py-2 rounded-lg text-xs text-[#9AA3B2] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold cursor-pointer"
              >
                Connecter
              </button>
            </div>
          </form>
        </div>
      )}

      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Connexion ou création de compte"
        >
          <div className="relative w-full max-w-md">
            <button
              type="button"
              onClick={() => setAuthModalOpen(false)}
              aria-label="Fermer"
              className="absolute right-4 top-12 p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <AuthGatePanel
              hasAdmin={authState.hasAdmin}
              allowSelfRegistration={authState.allowSelfRegistration}
              requireInviteCode={authState.requireInviteCode}
              initialInviteCode={initialInviteCode}
              serverName={network?.serverName || 'LibreStream'}
              onAuthenticated={handleAuthenticated}
            />
          </div>
        </div>
      )}

      <VideoPlayerModal
        media={playingMedia}
        initialTrailerMode={playTrailerInitial}
        disableHistory={Boolean(privacy?.disableHistory)}
        isDownloadedOffline={Boolean(playingMedia && vaultIdSet.has(playingMedia.id))}
        allowOfflineDownloads={Boolean(privacy?.allowOfflineDownloads)}
        authToken={authToken}
        streamTicket={playingTicket}
        activeProfileId={activeProfileId}
        onProgressUpdated={(entry) =>
          setProgressMap((prev) => ({ ...prev, [entry.mediaId]: entry }))
        }
        watchParty={watchParty}
        watchPartyUserName={partyUserName}
        onClose={() => {
          setPlayingMedia(null);
          setPlayingTicket(null);
          setPlayTrailerInitial(false);
        }}
        onCastToCode={(code, media) =>
          sendCastCommandToCode(code, 'load', { mediaId: media.id })
        }
        activeCastCode={activeCastCode}
        onVaultChanged={refreshVault}
        onCreateWatchParty={createWatchParty}
        onJoinWatchParty={joinWatchParty}
        onSyncWatchParty={syncWatchParty}
        onSendPartyChat={sendPartyChat}
        onLeaveWatchParty={leaveWatchParty}
      />

      <EditMediaModal
        media={editingMedia}
        catalog={catalog}
        authToken={authToken}
        onClose={() => setEditingMedia(null)}
        onSaved={(updated) => {
          setCatalog((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item))
          );
          setEditingMedia(updated);
        }}
      />

      <UploadModal
        open={uploadOpen}
        authToken={authToken}
        onClose={() => setUploadOpen(false)}
        onUploaded={(item) => setCatalog((prev) => [item, ...prev])}
      />

      <FamilySpaceModal
        open={familyModalOpen}
        initialTab={familyModalTab}
        authState={authState}
        authToken={authToken}
        profiles={familyProfiles}
        activeProfileId={activeProfileId}
        catalog={catalog}
        progressMap={progressMap}
        disableHistory={Boolean(privacy?.disableHistory)}
        isRemoteClientOnly={isRemoteClientOnly}
        onClose={() => setFamilyModalOpen(false)}
        onSelectProfile={handleSelectProfile}
        onProfilesChanged={() => refreshFamilyProfiles()}
        onOpenAuthModal={() => setAuthModalOpen(true)}
        onOpenServerSwitcher={() => setServerSwitcherOpen(true)}
        onLogout={handleLogout}
        onPlayMedia={(item) => openMediaPlayer(item, false)}
        onClearProgress={handleClearWatchProgress}
        onClearAllProgress={handleClearAllWatchProgress}
      />

      <UpdateModal
        open={updateModalOpen}
        updateStatus={updateStatus}
        onClose={() => setUpdateModalOpen(false)}
        onRefreshCheck={() => refreshUpdates(true)}
        onOpenDownloads={!isRemoteClientOnly ? () => setActiveTab('downloads') : undefined}
      />
    </div>
  );
}
