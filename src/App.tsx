import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  Bookmark,
  Check,
  Download,
  Film,
  Folder,
  Home,
  Lock,
  LogOut,
  Music,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Server,
  Shield,
  Shuffle,
  Smartphone,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { AuthGatePanel } from './components/AuthGatePanel';
import { CastView, type CreateWatchPartyOptions } from './components/CastView';
import { DownloadsView } from './components/DownloadsView';
import { EditMediaModal } from './components/EditMediaModal';
import { FamilySpaceModal } from './components/FamilySpaceModal';
import { isSeriesMediaItem, MediaDetailView } from './components/MediaDetailView';
import { MediaShelvesView } from './components/MediaShelvesView';
import { NetworkPrivacyView } from './components/NetworkPrivacyView';
import { PlayOnWelcomeSplash, PlayOnWordmark } from './components/PlayOnBrand';
import { TvReceiverScreen } from './components/TvReceiverScreen';
import { UpdateModal } from './components/UpdateModal';
import { UploadModal } from './components/UploadModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import type {
  AuthState,
  CastSessionState,
  ClientPermissions,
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
import {
  createRandomShuffleSeed,
  getMediaFolderBreadcrumb,
  getMediaGenre,
  groupCatalogSeriesForDisplay,
  isMovieReleasedWithinLastThreeWeeksCurrentYear,
  seededShuffleArray,
  type DisplayMediaGroup,
} from './utils/mediaOrganization';

type AppTab = 'home' | 'discover' | 'cast' | 'network';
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
  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem('playon_auth_token') : null;
    } catch {
      return null;
    }
  });
  const persistAuthToken = (tok: string | null) => {
    setAuthToken(tok);
    try {
      if (typeof window !== 'undefined') {
        if (tok) window.localStorage.setItem('playon_auth_token', tok);
        else window.localStorage.removeItem('playon_auth_token');
      }
    } catch {
      // Ignore storage error
    }
  };
  const [authModalOpen, setAuthModalOpen] = useState(Boolean(initialInviteCode));
  const [isLocked, setIsLocked] = useState(false);

  const [catalog, setCatalog] = useState<MediaItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [privacy, setPrivacy] = useState<PrivacyConfig | null>(null);

  const homeSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<FilterTab>('Tous');
  const [selectedGenre, setSelectedGenre] = useState<string>('Tous');
  const [selectedYear, setSelectedYear] = useState<string>('Toutes');
  const [selectedActor, setSelectedActor] = useState<string>('Tous');
  const [selectedProvenance, setSelectedProvenance] = useState<string>('Toutes');
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const [visibleGridLimit, setVisibleGridLimit] = useState(60);
  const [hostCatalogLimit, setHostCatalogLimit] = useState(50);
  const [hostCatalogSearch, setHostCatalogSearch] = useState('');
  const [launchShuffleSeed, setLaunchShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const catalogRevisionRef = useRef<number>(0);

  const focusHomeSearch = () => {
    setActiveTab('home');
    setDetailContext(null);
    setSelectedCategory('Tous');
    setSelectedGenre('Tous');
    window.setTimeout(() => {
      homeSearchInputRef.current?.focus();
      homeSearchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
  };

  const [serverSwitcherOpen, setServerSwitcherOpen] = useState(false);
  const [remoteServerInput, setRemoteServerInput] = useState(
    typeof window !== 'undefined' ? window.location.origin : ''
  );

  const [playingMedia, setPlayingMedia] = useState<MediaItem | null>(null);
  const [playingTicket, setPlayingTicket] = useState<string | null>(null);
  const [playingTicketLoading, setPlayingTicketLoading] = useState(false);
  const playRequestNonceRef = useRef<number>(0);
  const [playTrailerInitial, setPlayTrailerInitial] = useState(false);
  const [playStartFromBeginning, setPlayStartFromBeginning] = useState(false);
  const [detailContext, setDetailContext] = useState<{
    mediaId: string;
    seasonNumber?: number;
  } | null>(null);
  const [permissionNotice, setPermissionNotice] = useState('');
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
  const partyParticipantIdRef = useRef<string>('');
  const catalogRef = useRef<MediaItem[]>([]);
  catalogRef.current = catalog;
  const playingMediaIdRef = useRef<string | null>(null);
  playingMediaIdRef.current = playingMedia?.id || null;

  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [familyModalTab, setFamilyModalTab] = useState<'profiles' | 'history'>('profiles');
  const [splashOpen, setSplashOpen] = useState(true);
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
    const [mediaRes, verRes] = await Promise.all([
      fetch('/api/media', { headers }),
      fetch('/api/catalog/version').catch(() => null),
    ]);
    if (verRes && verRes.ok) {
      const verJson = (await verRes.json()) as { version?: number; revision?: number };
      const nextVer = verJson.version ?? verJson.revision;
      if (typeof nextVer === 'number') {
        catalogRevisionRef.current = nextVer;
      }
    }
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

  const handleSyncCatalog = async (): Promise<{
    addedCount: number;
    removedCount: number;
    totalMedia: number;
  } | null> => {
    setIsSyncingCatalog(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        addedCount?: number;
        removedCount?: number;
        totalCount?: number;
        totalMedia?: number;
        version?: number;
        revision?: number;
      };
      const nextVer = data.version ?? data.revision;
      if (typeof nextVer === 'number') {
        catalogRevisionRef.current = nextVer;
      }
      const items = await refreshCatalog();
      return {
        addedCount: data.addedCount || 0,
        removedCount: data.removedCount || 0,
        totalMedia: data.totalCount ?? data.totalMedia ?? items.length,
      };
    } catch {
      return null;
    } finally {
      setIsSyncingCatalog(false);
    }
  };

  const loadInitialData = async (tokenOverride?: string | null) => {
    setLoadingCatalog(true);
    setCatalogError('');
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;

    try {
      const currentProf = getActiveProfileId();
      const [meRes, mediaRes, netRes, privRes, authRes, updRes, famRes, progRes, verRes] = await Promise.all([
        fetch('/api/auth/me', { headers }),
        fetch('/api/media', { headers }),
        fetch('/api/network', { headers }),
        fetch('/api/privacy'),
        fetch('/api/auth/status', { headers }),
        fetch('/api/updates/check'),
        fetch('/api/family/profiles', { headers }),
        fetch(`/api/progress?profileId=${encodeURIComponent(currentProf)}`, { headers }),
        fetch('/api/catalog/version').catch(() => null),
      ]);
      if (verRes && verRes.ok) {
        const verJson = (await verRes.json()) as { version?: number; revision?: number };
        const nextVer = verJson.version ?? verJson.revision;
        if (typeof nextVer === 'number') {
          catalogRevisionRef.current = nextVer;
        }
      }

      if (meRes.ok) {
        const meJson = (await meRes.json()) as AuthState;
        setAuthState(meJson);
        if (meJson.user) {
          setPartyUserName(meJson.user.displayName);
        } else if (activeTok) {
          persistAuthToken(null);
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
      let loadedProfilesCount = 0;
      if (famRes.ok) {
        const famJson = (await famRes.json()) as { profiles: FamilyProfile[] };
        const profilesList = famJson.profiles || [];
        loadedProfilesCount = profilesList.length;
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
      return { profilesCount: loadedProfilesCount };
    } catch {
      const offlineList = await listVaultMedia().catch(() => []);
      if (offlineList.length > 0) {
        setCatalog(offlineList.map((e) => e.media));
      } else {
        setCatalogError('Serveur local indisponible.');
      }
      return { profilesCount: 0 };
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

  useEffect(() => {
    let active = true;
    let timerId: number | null = null;
    let wasBackgroundRunning = false;

    const scheduleNext = (delayMs: number) => {
      if (!active) return;
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        checkCatalogVersion().catch(() => {});
      }, delayMs);
    };

    const checkCatalogVersion = async () => {
      let nextDelay = 15_000;
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/catalog/version', { headers });
        if (!res.ok) {
          scheduleNext(nextDelay);
          return;
        }
        const data = (await res.json()) as {
          version?: number;
          revision?: number;
          backgroundSyncRunning?: boolean;
        };
        const bgRunning = Boolean(data.backgroundSyncRunning);
        if (bgRunning) nextDelay = 4_000;
        const nextVer = data.version ?? data.revision;
        const revChanged = typeof nextVer === 'number' && nextVer > catalogRevisionRef.current;
        const bgFinished = wasBackgroundRunning && !bgRunning;
        wasBackgroundRunning = bgRunning;

        if (revChanged || bgFinished) {
          if (typeof nextVer === 'number') {
            catalogRevisionRef.current = nextVer;
          }
          if (authToken) {
            const meRes = await fetch('/api/auth/me', {
              headers: { Authorization: `Bearer ${authToken}` },
            }).catch(() => null);
            if (meRes && meRes.ok) {
              const meJson = (await meRes.json()) as AuthState;
              setAuthState(meJson);
              if (!meJson.user) {
                persistAuthToken(null);
                setPlayingMedia(null);
                setPlayingTicket(null);
                setPlayingTicketLoading(false);
                if (meJson.requireAuthForMedia) {
                  setCatalog([]);
                  scheduleNext(nextDelay);
                  return;
                }
              }
            }
          }
          await refreshCatalog();
        }
      } catch {
        // Ignore offline polling error
      }
      scheduleNext(nextDelay);
    };

    scheduleNext(15_000);
    const onFocus = () => {
      checkCatalogVersion().catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener('focus', onFocus);
    };
  }, [authToken]);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusHomeSearch();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  useEffect(() => {
    let lastHiddenAt = 0;
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        setLaunchShuffleSeed(createRandomShuffleSeed());
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAt = Date.now();
      } else if (document.visibilityState === 'visible' && lastHiddenAt > 0) {
        if (Date.now() - lastHiddenAt >= 15_000) {
          setLaunchShuffleSeed(createRandomShuffleSeed());
        }
        lastHiddenAt = 0;
      }
    };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const isHostAdminOnly = appMode === 'host';
  const isRemoteClientOnly = appMode === 'client';
  const isAdmin = Boolean(
    authState.user && authState.user.role === 'admin' && authState.user.id !== 'pin-admin'
  );
  const isBlockedByAuthGate = authState.requireAuthForMedia && !authState.user;

  const clientPermissions = useMemo<ClientPermissions>(() => {
    const u = authState.user;
    if (!u || isAdmin) {
      return {
        canWatchMedia: true,
        canDownloadOffline: true,
        canCastTv: true,
        canUseWatchParty: true,
        canManageProfiles: true,
        canChangeTranscode: true,
        canViewHistory: true,
        canSeeDiscover: true,
      };
    }
    const p = u.permissions;
    return {
      canWatchMedia: p?.canWatchMedia !== false,
      canDownloadOffline: p?.canDownloadOffline !== false,
      canCastTv: p?.canCastTv !== false,
      canUseWatchParty: p?.canUseWatchParty !== false,
      canManageProfiles: p?.canManageProfiles !== false,
      canChangeTranscode: p?.canChangeTranscode !== false,
      canViewHistory: p?.canViewHistory !== false,
      canSeeDiscover: p?.canSeeDiscover !== false,
    };
  }, [authState.user, isAdmin]);

  const effectiveAllowOffline =
    Boolean(privacy?.allowOfflineDownloads) && clientPermissions.canDownloadOffline;
  const effectiveDisableHistory =
    Boolean(privacy?.disableHistory) || !clientPermissions.canViewHistory;

  useEffect(() => {
    if (activeTab === 'discover' && !clientPermissions.canSeeDiscover) {
      setActiveTab('home');
    } else if (activeTab === 'cast' && !clientPermissions.canCastTv) {
      setActiveTab('home');
    }
  }, [activeTab, clientPermissions.canSeeDiscover, clientPermissions.canCastTv]);

  const vaultIdSet = useMemo(
    () => new Set(vaultEntries.map((entry) => entry.mediaId)),
    [vaultEntries]
  );

  const fetchStreamTicket = async (mediaId: string): Promise<string | null> => {
    if (!authToken) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? window.setTimeout(() => controller.abort(), 3000) : null;
    try {
      const device = getClientDeviceMeta();
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/stream-ticket`, {
        method: 'POST',
        signal: controller?.signal,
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
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }
  };

  const openMediaPlayer = (
    item: MediaItem,
    trailerOrOpts: boolean | { trailer?: boolean; startFromBeginning?: boolean } = false
  ) => {
    if (!clientPermissions.canWatchMedia) {
      setPermissionNotice(
        'La lecture média est désactivée pour votre compte par l’administrateur.'
      );
      return;
    }
    const opts =
      typeof trailerOrOpts === 'boolean' ? { trailer: trailerOrOpts } : trailerOrOpts;
    const nonce = ++playRequestNonceRef.current;
    setPermissionNotice('');
    setPlayTrailerInitial(Boolean(opts.trailer));
    setPlayStartFromBeginning(Boolean(opts.startFromBeginning));
    setPlayingTicket(null);
    setPlayingMedia(item);
    if (!authToken) {
      setPlayingTicketLoading(false);
      return;
    }
    setPlayingTicketLoading(true);
    fetchStreamTicket(item.id)
      .then((ticket) => {
        if (playRequestNonceRef.current !== nonce) return;
        setPlayingTicket(ticket);
      })
      .finally(() => {
        if (playRequestNonceRef.current !== nonce) return;
        setPlayingTicketLoading(false);
      });
  };

  const openMediaDetail = (item: MediaItem, seasonNumber?: number) => {
    setDetailContext({
      mediaId: item.id,
      seasonNumber:
        seasonNumber ?? (isSeriesMediaItem(item) ? item.seasonNumber || 1 : undefined),
    });
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStopPlayer = (stoppedMedia: MediaItem) => {
    setPlayingMedia(null);
    setPlayingTicket(null);
    setPlayTrailerInitial(false);
    setPlayStartFromBeginning(false);
    setDetailContext({
      mediaId: stoppedMedia.id,
      seasonNumber: isSeriesMediaItem(stoppedMedia) ? stoppedMedia.seasonNumber || 1 : undefined,
    });
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
    const wasBlocked = authState.requireAuthForMedia && !authState.user;
    persistAuthToken(token);
    setAuthModalOpen(false);
    setPartyUserName(user.displayName);
    const { profilesCount } = await loadInitialData(token);
    if (wasBlocked && profilesCount > 1) {
      setSplashOpen(true);
    }
  };

  const handleLogout = async () => {
    persistAuthToken(null);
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
    itemsSource: MediaItem[] = catalogRef.current
  ) => {
    partySourceRef.current?.close();
    partyParticipantIdRef.current = pid;
    const src = new EventSource(
      `/api/watch-party/events/${encodeURIComponent(roomCode)}?participantId=${encodeURIComponent(pid)}`
    );
    src.onmessage = (evt) => {
      try {
        const nextState = JSON.parse(evt.data) as WatchPartyState;
        setWatchParty(nextState);
        if (nextState.mediaId) {
          const list = catalogRef.current.length > 0 ? catalogRef.current : itemsSource;
          const target = list.find((m) => m.id === nextState.mediaId);
          if (target && playingMediaIdRef.current && playingMediaIdRef.current !== target.id) {
            playingMediaIdRef.current = target.id;
            fetchStreamTicket(target.id)
              .then((ticket) => {
                if (ticket !== null) setPlayingTicket(ticket);
              })
              .catch(() => {});
            setPlayStartFromBeginning(true);
            setPlayingMedia(target);
          }
        }
      } catch {
        // Ignore
      }
    };
    partySourceRef.current = src;
  };

  const createWatchParty = async (options: CreateWatchPartyOptions) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/watch-party/create', {
      method: 'POST',
      headers,
      body: JSON.stringify(options),
    });
    const data = (await res.json().catch(() => ({}))) as {
      state?: WatchPartyState;
      participantId?: string;
      error?: string;
    };
    if (!res.ok || !data.state || !data.participantId) {
      throw new Error(data.error || 'Impossible de créer le salon.');
    }
    setPartyUserName(options.userName);
    setWatchParty(data.state);
    subscribeWatchParty(data.state.roomCode, data.participantId);
  };

  const joinWatchParty = async (
    roomCode: string,
    userName: string,
    itemsSource: MediaItem[] = catalogRef.current
  ) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/watch-party/join', {
      method: 'POST',
      headers,
      body: JSON.stringify({ roomCode, userName }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      state?: WatchPartyState;
      participantId?: string;
      error?: string;
    };
    if (!res.ok || !data.state || !data.participantId) {
      throw new Error(data.error || 'Salon introuvable.');
    }
    setPartyUserName(userName);
    setWatchParty(data.state);
    subscribeWatchParty(data.state.roomCode, data.participantId, itemsSource);
    const joinedMediaId = data.state.mediaId;
    if (joinedMediaId) {
      const list = itemsSource.length > 0 ? itemsSource : catalogRef.current;
      const target = list.find((m) => m.id === joinedMediaId);
      if (target) await openMediaPlayer(target, false);
    }
  };

  const syncWatchParty = async (patch: {
    mediaId?: string;
    autoPlayNextEpisode?: boolean;
    status?: 'playing' | 'paused';
    positionSec?: number;
  }) => {
    if (!watchParty) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch('/api/watch-party/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        roomCode: watchParty.roomCode,
        updatedBy: partyUserName,
        ...patch,
      }),
    });
  };

  const sendPartyChat = async (text: string) => {
    if (!watchParty) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch('/api/watch-party/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        roomCode: watchParty.roomCode,
        author: partyUserName,
        text,
      }),
    });
  };

  const leaveWatchParty = () => {
    const activeCode = watchParty?.roomCode;
    const pid = partyParticipantIdRef.current;
    partySourceRef.current?.close();
    partySourceRef.current = null;
    partyParticipantIdRef.current = '';
    setWatchParty(null);
    if (activeCode) {
      fetch('/api/watch-party/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode: activeCode, participantId: pid }),
      }).catch(() => {});
    }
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
        persistAuthToken(data.token);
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
      persistAuthToken(data.token);
      setIsLocked(false);
    }
  };

  const handleConnectRemoteServer = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = remoteServerInput.trim().replace(/\/$/, '');
    if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) return;
    window.location.href = `${cleaned}/?mode=client`;
  };

  const getProvenanceLabel = (item: MediaItem) =>
    item.sourceLabel ||
    (item.originType === 'upload' ? 'Import manuel' : 'Dossier hôte');

  const getMediaActors = (item: MediaItem): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushActor = (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(cleaned);
    };
    if (Array.isArray(item.actors)) {
      for (const actor of item.actors) {
        pushActor(actor);
      }
    }
    if (out.length === 0 && item.description) {
      const match = /(?:^|·\s*)Avec\s+([^·.\n]+)/i.exec(item.description);
      if (match?.[1]) {
        for (const actor of match[1].split(',')) {
          pushActor(actor);
        }
      }
    }
    return out;
  };

  const allSearchableMedia = useMemo(() => {
    const seen = new Set<string>();
    const merged: MediaItem[] = [];
    for (const item of catalog) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
    for (const entry of vaultEntries) {
      if (!seen.has(entry.media.id)) {
        seen.add(entry.media.id);
        merged.push(entry.media);
      }
    }
    return merged;
  }, [catalog, vaultEntries]);

  const yearOptions = useMemo(() => {
    const years = new Set<string>();
    for (const item of allSearchableMedia) {
      if (Number.isFinite(item.year) && item.year > 1900) {
        years.add(String(item.year));
      }
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [allSearchableMedia]);

  const actorOptions = useMemo(() => {
    const actorsMap = new Map<string, string>();
    for (const item of allSearchableMedia) {
      for (const actor of getMediaActors(item)) {
        const key = actor.toLowerCase();
        if (!actorsMap.has(key)) actorsMap.set(key, actor);
      }
    }
    return Array.from(actorsMap.values()).sort((a, b) =>
      a.localeCompare(b, 'fr', { sensitivity: 'base' })
    );
  }, [allSearchableMedia]);

  const genreOptions = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of allSearchableMedia) {
      if (
        selectedCategory !== 'Tous' &&
        selectedCategory !== 'Hors-ligne (App)' &&
        item.category !== selectedCategory
      ) {
        continue;
      }
      const genre = getMediaGenre(item);
      if (!genre) continue;
      const key = genre.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { label: genre, count: 1 });
      }
    }
    return Array.from(counts.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' });
    });
  }, [allSearchableMedia, selectedCategory]);

  const provenanceOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allSearchableMedia) {
      const label = getProvenanceLabel(item);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allSearchableMedia]);

  const categoryCounts = useMemo(() => {
    const map = new Map<FilterTab, number>();
    map.set('Tous', allSearchableMedia.length);
    for (const item of allSearchableMedia) {
      map.set(item.category, (map.get(item.category) || 0) + 1);
    }
    map.set('Hors-ligne (App)', vaultEntries.length);
    return map;
  }, [allSearchableMedia, vaultEntries.length]);

  const visibleCategoryTabs = useMemo(() => {
    const coreCategories = new Set<FilterTab>(['Tous', 'Film', 'Séries', 'Musique', 'Documentaire']);
    return CATEGORY_TABS.filter((cat) => {
      if (cat === 'Hors-ligne (App)') {
        return effectiveAllowOffline || (clientPermissions.canDownloadOffline && vaultEntries.length > 0);
      }
      return coreCategories.has(cat) || (categoryCounts.get(cat) || 0) > 0 || selectedCategory === cat;
    });
  }, [
    categoryCounts,
    effectiveAllowOffline,
    clientPermissions.canDownloadOffline,
    selectedCategory,
    vaultEntries.length,
  ]);

  const filteredCatalog = useMemo(() => {
    const normalize = (value?: string | number | null) =>
      String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

    const tokens = normalize(searchQuery).trim().split(/\s+/).filter(Boolean);

    return allSearchableMedia.filter((item) => {
      const catOk =
        selectedCategory === 'Tous' ||
        (selectedCategory === 'Hors-ligne (App)'
          ? vaultIdSet.has(item.id)
          : item.category === selectedCategory);
      if (!catOk) return false;
      const itemGenre = getMediaGenre(item);
      if (selectedGenre !== 'Tous' && itemGenre.toLowerCase() !== selectedGenre.toLowerCase()) {
        return false;
      }
      if (selectedYear !== 'Toutes' && String(item.year || '') !== selectedYear) {
        return false;
      }
      const itemActors = getMediaActors(item);
      if (
        selectedActor !== 'Tous' &&
        !itemActors.some((actor) => actor.toLowerCase() === selectedActor.toLowerCase())
      ) {
        return false;
      }
      if (selectedProvenance !== 'Toutes' && getProvenanceLabel(item) !== selectedProvenance) {
        return false;
      }
      if (tokens.length === 0) return true;
      const haystack = normalize(
        [
          item.title,
          item.subtitle,
          item.description,
          item.category,
          itemGenre,
          getMediaFolderBreadcrumb(item),
          item.mediaKind,
          item.year,
          item.codec,
          item.resolution,
          item.filename,
          item.sourcePath,
          item.sourceLabel,
          getProvenanceLabel(item),
          item.seriesName,
          item.artistName,
          ...itemActors,
          formatSeriesEpisodeLabel(item),
        ].join(' ')
      );
      return tokens.every((token) => haystack.includes(token));
    });
  }, [
    allSearchableMedia,
    vaultIdSet,
    searchQuery,
    selectedCategory,
    selectedGenre,
    selectedYear,
    selectedActor,
    selectedProvenance,
  ]);

  const displayedGridEntries = useMemo<DisplayMediaGroup[]>(() => {
    if (searchQuery.trim()) {
      return filteredCatalog.map((item) => ({
        item,
        isGroupedSeries: false,
        episodeCount: 1,
        seasonCount: item.seasonNumber ? 1 : 0,
      }));
    }
    return groupCatalogSeriesForDisplay(filteredCatalog, progressMap);
  }, [filteredCatalog, progressMap, searchQuery]);

  useEffect(() => {
    setVisibleGridLimit(60);
  }, [searchQuery, selectedCategory, selectedGenre, selectedYear, selectedActor, selectedProvenance]);

  const featuredItem = catalog[0] || null;
  const activeDetailMedia = useMemo(() => {
    if (!detailContext) return null;
    return (
      catalog.find((item) => item.id === detailContext.mediaId) ||
      vaultEntries.find((entry) => entry.mediaId === detailContext.mediaId)?.media ||
      null
    );
  }, [catalog, vaultEntries, detailContext]);
  const hasAvailableUpdate = useMemo(() => {
    if (!updateStatus) return false;
    if (updateStatus.hasUpdate) return true;
    if (typeof navigator === 'undefined') return false;
    const nativeMatch = /PlayOn(?:Android|FireTV)\/(\d+\.\d+\.\d+)/i.exec(navigator.userAgent || '');
    if (!nativeMatch) return false;
    const cur = nativeMatch[1].split('.').map((n) => parseInt(n, 10) || 0);
    const lat = (updateStatus.latestVersion || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      if ((lat[i] || 0) > (cur[i] || 0)) return true;
      if ((lat[i] || 0) < (cur[i] || 0)) return false;
    }
    return false;
  }, [updateStatus]);
  const activeProfile =
    familyProfiles.find((p) => p.id === activeProfileId) || familyProfiles[0] || null;
  const userInitial = (
    activeProfile?.username ||
    activeProfile?.linkedUsername ||
    activeProfile?.name ||
    authState.user?.displayName ||
    'P'
  )
    .slice(0, 1)
    .toUpperCase();
  const userAvatarColor = activeProfile?.avatarColor || '#FB923C';
  const needsHostSetup = isHostAdminOnly && !loadingCatalog && !authState.hasAdmin;
  const splashSubtitle =
    appMode === 'tv'
      ? 'Interface TV · Fire TV & Android TV'
      : needsHostSetup
        ? 'Initialisation Hôte Windows'
        : isHostAdminOnly
          ? 'Serveur Hôte Windows'
          : 'Streaming privé · Windows · Mobile · TV';

  const renderAppShell = () => {
  if (appMode === 'tv') {
    return (
      <>
        {isBlockedByAuthGate ? (
          <div className="min-h-screen bg-[#090B10] text-[#F4F5F7] px-6 py-10 flex items-center justify-center">
            <div className="w-full max-w-md space-y-4">
              <AuthGatePanel
                hasAdmin={authState.hasAdmin}
                allowSelfRegistration={authState.allowSelfRegistration}
                requireInviteCode={authState.requireInviteCode}
                initialInviteCode={initialInviteCode}
                serverName={network?.serverName || 'PlayOn'}
                onAuthenticated={handleAuthenticated}
              />
            </div>
          </div>
        ) : (
          <TvReceiverScreen
            catalog={catalog}
            updateStatus={updateStatus}
            activeProfileId={activeProfileId}
            activeProfile={activeProfile}
            authToken={authToken}
            disableHistory={Boolean(privacy?.disableHistory)}
            shuffleSeed={launchShuffleSeed}
            onReshuffleFeatured={() => setLaunchShuffleSeed(createRandomShuffleSeed())}
            onOpenUpdates={() => setUpdateModalOpen(true)}
            onSwitchProfile={() => setSplashOpen(true)}
            onProgressUpdated={(entry) =>
              setProgressMap((prev) => ({ ...prev, [entry.mediaId]: entry }))
            }
            onExitTvMode={() => {
              setAppMode('standard');
              if (window.location.search.includes('mode=tv')) {
                window.history.replaceState({}, '', '/');
              }
            }}
            renderAdminView={() => (
              <NetworkPrivacyView
                authState={authState}
                catalog={catalog}
                network={network}
                privacy={privacy}
                authToken={authToken}
                isLocked={isLocked}
                isHostAdminOnly={false}
                isRemoteClientOnly={false}
                isSyncingCatalog={isSyncingCatalog}
                onSyncCatalog={handleSyncCatalog}
                onAuthenticated={handleAuthenticated}
                onUnlockWithPin={handleUnlockWithPin}
                onSaveNetwork={handleSaveNetwork}
                onSavePrivacy={handleSavePrivacy}
                onMediaIndexed={async () => {
                  await refreshCatalog();
                }}
                onMediaUpdated={(updated) => {
                  setCatalog((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
                }}
                onMediaDeleted={(deletedId) => {
                  setCatalog((prev) => prev.filter((item) => item.id !== deletedId));
                }}
                onTunnelUpdated={async () => {
                  await loadInitialData();
                }}
                onOpenAuthModal={() => setAuthModalOpen(true)}
                onLogout={handleLogout}
              />
            )}
          />
        )}
        <UpdateModal
          open={updateModalOpen}
          updateStatus={updateStatus}
          isAdmin={isAdmin}
          authToken={authToken}
          appMode={appMode}
          onClose={() => setUpdateModalOpen(false)}
          onRefreshCheck={() => refreshUpdates(true)}
        />
      </>
    );
  }

  // Dedicated Mode 1: Host Server Admin Console (?mode=host -> PlayOn-Host-Admin.exe)
  if (isHostAdminOnly) {
    // Mandatory Admin Account creation on first host launch
    if (!loadingCatalog && !authState.hasAdmin) {
      return (
        <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col">
          <header className="bg-[#090B10]/90 border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4">
              <PlayOnWordmark size="sm" suffix="CONFIGURATION HÔTE" />
              <span className="text-xs font-mono text-[#FDBA74]">Étape obligatoire</span>
            </div>
          </header>
          <main className="flex-1 flex items-center justify-center px-4 py-8">
            <div className="w-full max-w-md">
              <AuthGatePanel
                hasAdmin={false}
                allowSelfRegistration={false}
                forceClaimOnly={true}
                serverName={network?.serverName || 'PlayOn Windows Host'}
                onAuthenticated={handleAuthenticated}
              />
            </div>
          </main>
        </div>
      );
    }

    return (
      <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col">
        <header className="sticky top-0 z-30 bg-[#090B10]/90 backdrop-blur-xl border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
            <PlayOnWordmark size="sm" suffix="HOST ADMIN" />

            <div className="flex items-center gap-1.5 sm:gap-3">
              <span className="hidden sm:inline text-xs font-mono tabular-nums text-[#9AA3B2]">
                Flux actifs : {network?.activeStreams ?? 0}
              </span>
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                aria-label="Mises à jour PlayOn"
                title={
                  updateStatus?.hasUpdate
                    ? `Nouvelle mise à jour disponible : v${updateStatus.latestVersion}`
                    : `PlayOn v${updateStatus?.currentVersion || '1.1.24'} à jour`
                }
                className={`relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  updateStatus?.hasUpdate
                    ? 'text-[#FDBA74] bg-[#FB923C]/15 border border-[#FB923C]/35'
                    : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.06]'
                }`}
              >
                {updateStatus?.hasUpdate ? (
                  <Sparkles className="w-4 h-4" />
                ) : (
                  <ArrowDownToLine className="w-4 h-4" />
                )}
                {updateStatus?.hasUpdate && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full playon-gradient-bg" />
                )}
              </button>
              {isAdmin && (
                <a
                  href="/api/downloads/windows-server"
                  download
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Pack Host (.exe)</span>
                </a>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Importer média</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAppMode('standard');
                  setActiveTab('home');
                  window.history.replaceState({}, '', '/');
                }}
                className="px-3 py-2 rounded-xl bg-[#11151E] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Vue Complète
              </button>
              <button
                type="button"
                onClick={() => openFamilyModal('profiles')}
                title={`Espace Famille · ${activeProfile?.name || 'Profil'}`}
                className="w-9 h-9 rounded-full text-[#090B10] text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer ring-2 ring-white/15 hover:ring-[#FB923C] transition-all"
                style={{ backgroundColor: userAvatarColor }}
              >
                {userInitial}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 space-y-10">
          {permissionNotice && (
            <div className="rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#FCA5A5]">
              <span>{permissionNotice}</span>
              <button
                type="button"
                onClick={() => setPermissionNotice('')}
                aria-label="Fermer"
                className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <NetworkPrivacyView
            authState={authState}
            catalog={catalog}
            network={network}
            privacy={privacy}
            authToken={authToken}
            isLocked={isLocked}
            isHostAdminOnly={true}
            isRemoteClientOnly={false}
            isSyncingCatalog={isSyncingCatalog}
            onSyncCatalog={handleSyncCatalog}
            onAuthenticated={handleAuthenticated}
            onUnlockWithPin={handleUnlockWithPin}
            onSaveNetwork={handleSaveNetwork}
            onSavePrivacy={handleSavePrivacy}
            onMediaIndexed={async () => {
              await refreshCatalog();
            }}
            onMediaUpdated={(updated) => {
              setCatalog((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            }}
            onMediaDeleted={(deletedId) => {
              setCatalog((prev) => prev.filter((item) => item.id !== deletedId));
            }}
            onTunnelUpdated={async () => {
                  await loadInitialData();
                }}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={handleLogout}
          />

          {/* Host Admin Featured Preview & Catalog Index Table */}
          {isAdmin && (() => {
            const hostEligibleFeatured = catalog.filter((m) =>
              isMovieReleasedWithinLastThreeWeeksCurrentYear(m)
            );
            const hostFeatured = seededShuffleArray(
              hostEligibleFeatured,
              launchShuffleSeed
            ).slice(0, 20);
            const qHost = hostCatalogSearch.trim().toLowerCase();
            const hostFilteredCatalog = qHost
              ? catalog.filter(
                  (m) =>
                    m.title.toLowerCase().includes(qHost) ||
                    m.filename.toLowerCase().includes(qHost) ||
                    (m.sourceLabel || '').toLowerCase().includes(qHost) ||
                    (m.seriesName || '').toLowerCase().includes(qHost)
                )
              : catalog;
            const hostVisibleCatalog = hostFilteredCatalog.slice(0, hostCatalogLimit);
            return (
              <>
                {hostFeatured.length > 0 && (
                  <section className="playon-surface rounded-2xl p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-semibold text-[#F4F5F7] flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-[#FB923C]" />
                          <span>Films à l’affiche</span>
                          <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                            {hostFeatured.length}
                            {hostEligibleFeatured.length > 20 ? ` / ${hostEligibleFeatured.length}` : ''}
                          </span>
                        </h2>
                        <p className="text-xs text-[#9AA3B2]">
                          Mélange automatique à chaque lancement ({new Date().getFullYear()} · 3 dernières semaines · max 20)
                        </p>
                      </div>
                      {hostEligibleFeatured.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLaunchShuffleSeed(createRandomShuffleSeed())}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer"
                        >
                          <Shuffle className="w-3.5 h-3.5 text-[#FB923C]" />
                          <span>Mélanger</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-stretch gap-3.5 overflow-x-auto pb-1 playon-no-scrollbar">
                      {hostFeatured.map((m) => {
                        const genre = getMediaGenre(m);
                        return (
                          <button
                            key={`host-feat-${m.id}`}
                            type="button"
                            onClick={() => setEditingMedia(m)}
                            className="w-28 sm:w-32 shrink-0 text-left space-y-1.5 group cursor-pointer"
                          >
                            <div className="aspect-[2/3] rounded-xl overflow-hidden bg-[#171C28] border border-white/10 group-hover:border-[#FB923C]/60">
                              {m.posterUrl || m.backdropUrl ? (
                                <img
                                  src={m.posterUrl || m.backdropUrl}
                                  alt={m.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center p-2">
                                  <Film className="w-6 h-6 text-[#FB923C]" />
                                </div>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-[#F4F5F7] truncate group-hover:text-[#FB923C]">
                              {m.title}
                            </p>
                            <p className="text-[11px] text-[#9AA3B2] truncate tabular-nums">
                              {[genre || m.category, m.year ? String(m.year) : '']
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="playon-surface rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-semibold text-[#F4F5F7]">
                        Catalogue hébergé ({catalog.length})
                      </h2>
                      <p className="text-xs text-[#9AA3B2]">
                        Renommez vos fiches, recherchez Cover Art &amp; Bannière (IMDb) ou synchronisez vos dossiers Windows.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="search"
                        value={hostCatalogSearch}
                        onChange={(e) => {
                          setHostCatalogSearch(e.target.value);
                          setHostCatalogLimit(50);
                        }}
                        placeholder="Filtrer..."
                        className="w-40 sm:w-52 px-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
                      />
                      <button
                        type="button"
                        disabled={isSyncingCatalog}
                        onClick={() => handleSyncCatalog()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCatalog ? 'animate-spin' : ''}`} />
                        <span>{isSyncingCatalog ? 'Synchronisation...' : 'Synchroniser'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => refreshCatalog()}
                        className="px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C]/50 hover:text-[#FDBA74] transition-colors cursor-pointer"
                      >
                        Actualiser
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-white/[0.06] border border-white/[0.07] rounded-xl overflow-hidden">
                    {hostVisibleCatalog.map((item) => {
                      const genre = getMediaGenre(item);
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#090B10]/65 hover:bg-[#171C28]/45 transition-colors"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-medium text-[#F4F5F7] truncate">{item.title}</p>
                            <p className="text-xs text-[#9AA3B2] truncate font-mono tabular-nums">
                              {[
                                item.sourceLabel,
                                item.category,
                                genre,
                                item.year ? String(item.year) : '',
                                item.resolution,
                                item.codec,
                                formatBytes(item.sizeBytes),
                                item.visibility,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openMediaPlayer(item, false)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#FDBA74] hover:text-[#FB923C] cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              <span>Lire</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMedia(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Modifier</span>
                            </button>
                            {!item.isSample && (
                              <button
                                type="button"
                                onClick={() => handleDeleteMedia(item)}
                                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                                aria-label={`Supprimer ${item.title}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {hostFilteredCatalog.length > hostVisibleCatalog.length && (
                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() => setHostCatalogLimit((n) => n + 50)}
                        className="px-4 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/50 cursor-pointer"
                      >
                        Afficher plus ({hostFilteredCatalog.length - hostVisibleCatalog.length} restant(s))
                      </button>
                    </div>
                  )}
                </section>
              </>
            );
          })()}
        </main>

        <VideoPlayerModal
          media={playingMedia}
          catalog={catalog}
          initialTrailerMode={playTrailerInitial}
          startFromBeginning={playStartFromBeginning}
          disableHistory={effectiveDisableHistory}
          isDownloadedOffline={Boolean(playingMedia && vaultIdSet.has(playingMedia.id))}
          allowOfflineDownloads={effectiveAllowOffline}
          canCastTv={clientPermissions.canCastTv}
          canUseWatchParty={clientPermissions.canUseWatchParty}
          authToken={authToken}
          streamTicket={playingTicket}
          ticketLoading={playingTicketLoading}
          activeProfileId={activeProfileId}
          onProgressUpdated={(entry) =>
            setProgressMap((prev) => ({ ...prev, [entry.mediaId]: entry }))
          }
          watchParty={watchParty}
          watchPartyUserName={partyUserName}
          onClose={() => {
            playRequestNonceRef.current += 1;
            setPlayingMedia(null);
            setPlayingTicket(null);
            setPlayingTicketLoading(false);
            setPlayTrailerInitial(false);
            setPlayStartFromBeginning(false);
          }}
          onStop={handleStopPlayer}
          onSwitchMedia={(next) => openMediaPlayer(next, { startFromBeginning: true })}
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
                serverName={network?.serverName || 'PlayOn'}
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
          isAdmin={isAdmin}
          authToken={authToken}
          appMode={appMode}
          onClose={() => setUpdateModalOpen(false)}
          onRefreshCheck={() => refreshUpdates(true)}
        />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
      {/* Top Bar: Modern 3-Zone PlayOn Cinema Header */}
      <header className="sticky top-0 z-30 bg-[#090B10]/90 backdrop-blur-xl border-b border-white/[0.06] pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-12 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-4 md:gap-6 lg:gap-8 min-w-0">
            <button
              type="button"
              onClick={() => {
                setDetailContext(null);
                setActiveTab('home');
              }}
              className="whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="PlayOn Accueil"
            >
              <PlayOnWordmark />
            </button>

            <nav
              aria-label="Navigation principale"
              className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium"
            >
              {(
                [
                  ['home', 'Bibliothèque'],
                  ...(clientPermissions.canCastTv ? ([['cast', 'Diffusion TV']] as Array<[AppTab, string]>) : []),
                  ...(clientPermissions.canSeeDiscover ? ([['discover', 'Applications']] as Array<[AppTab, string]>) : []),
                  ['network', 'Admin'],
                ] as Array<[AppTab, string]>
              ).map(([tab, label]) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      if (tab === 'home') setDetailContext(null);
                      setActiveTab(tab);
                    }}
                    className={`relative py-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-[#F4F5F7] font-semibold'
                        : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                    }`}
                  >
                    <span>{label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 -bottom-[1px] h-[2px] rounded-full playon-gradient-bar"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right Action Cluster */}
          <div className="flex items-center gap-0.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={focusHomeSearch}
              aria-label="Rechercher (Ctrl+K)"
              title="Rechercher (Ctrl+K)"
              className={`min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                activeTab === 'home' && searchQuery.trim()
                  ? 'text-[#FB923C] bg-[#171C28]'
                  : 'text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/[0.06]'
              }`}
            >
              <Search className="w-[18px] h-[18px]" />
            </button>

            {(effectiveAllowOffline || (clientPermissions.canDownloadOffline && vaultEntries.length > 0)) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('Hors-ligne (App)');
                  setActiveTab('home');
                }}
                aria-label="Coffre hors-ligne"
                title={`Coffre hors-ligne (${vaultEntries.length})`}
                className="relative min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <Bookmark className="w-[18px] h-[18px]" />
                {vaultEntries.length > 0 && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full playon-gradient-bg" />
                )}
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importer</span>
              </button>
            )}

            {isRemoteClientOnly && (
              <button
                type="button"
                onClick={() => setServerSwitcherOpen(true)}
                title="Changer de serveur distant"
                className="min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-[#9AA3B2] hover:text-[#FB923C] hover:bg-white/[0.06] cursor-pointer"
              >
                <Server className="w-[18px] h-[18px]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setUpdateModalOpen(true)}
              aria-label="Mises à jour PlayOn"
              title={
                hasAvailableUpdate
                  ? `Nouvelle mise à jour disponible : v${updateStatus?.latestVersion || ''}`
                  : `PlayOn v${updateStatus?.currentVersion || '1.1.24'} à jour`
              }
              className={`relative min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                hasAvailableUpdate
                  ? 'text-[#FDBA74] bg-[#FB923C]/15'
                  : 'text-[#D1D5DB] hover:text-[#F4F5F7] hover:bg-white/[0.06]'
              }`}
            >
              {hasAvailableUpdate ? (
                <Sparkles className="w-[18px] h-[18px]" />
              ) : (
                <ArrowDownToLine className="w-[18px] h-[18px]" />
              )}
              {hasAvailableUpdate && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full playon-gradient-bg" />
              )}
            </button>

            <button
              type="button"
              onClick={() => openFamilyModal('profiles')}
              aria-label={activeProfile?.name || authState.user?.displayName || 'Espace Famille'}
              title={`Espace Famille · ${activeProfile?.name || 'Profil'}`}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full text-[#090B10] text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer ring-2 ring-white/15 hover:ring-[#FB923C] transition-all ml-1"
              style={{ backgroundColor: userAvatarColor }}
            >
              {userInitial}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 md:py-8 space-y-8">
        {permissionNotice && (
          <div className="rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#FCA5A5]">
            <span>{permissionNotice}</span>
            <button
              type="button"
              onClick={() => setPermissionNotice('')}
              aria-label="Fermer"
              className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {isBlockedByAuthGate &&
        (activeTab === 'home' ||
          activeTab === 'discover' ||
          activeTab === 'cast') ? (
          <AuthGatePanel
            hasAdmin={authState.hasAdmin}
            allowSelfRegistration={authState.allowSelfRegistration}
            requireInviteCode={authState.requireInviteCode}
            initialInviteCode={initialInviteCode}
            serverName={network?.serverName || 'PlayOn'}
            onAuthenticated={handleAuthenticated}
          />
        ) : (
          <>
            {activeTab === 'home' && (
              <>
                {!authState.hasAdmin && !isRemoteClientOnly && (
                  <div className="rounded-2xl bg-[#11151E] border border-[#FB923C]/35 px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
                      className="px-4 py-2 rounded-xl playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Configurer l’accès compte
                    </button>
                  </div>
                )}

                {loadingCatalog ? (
                  <div className="space-y-6">
                    <div className="aspect-[16/10] sm:aspect-[21/9] max-h-[400px] w-full rounded-2xl bg-[#11151E] animate-pulse" />
                    {[1, 2].map((row) => (
                      <div key={row} className="space-y-3">
                        <div className="h-5 w-52 bg-[#171C28] rounded animate-pulse" />
                        <div className="flex gap-3.5 overflow-hidden">
                          {[1, 2, 3, 4, 5].map((card) => (
                            <div
                              key={card}
                              className="w-36 aspect-[2/3] rounded-xl bg-[#11151E] animate-pulse shrink-0"
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : catalogError ? (
                  <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-8 text-center space-y-3">
                    <p className="text-sm text-[#EF4444]">{catalogError}</p>
                    <button
                      type="button"
                      onClick={() => loadInitialData()}
                      className="px-4 py-2 rounded-xl bg-[#171C28] hover:bg-white/[0.1] text-xs font-medium text-[#F4F5F7] transition-colors cursor-pointer"
                    >
                      Réessayer
                    </button>
                  </div>
                ) : (
                  <div className="space-y-6 sm:space-y-7">
                    {/* Top Library Search Bar (All Media) + Category / Year / Actor Selectors */}
                    <section className="space-y-3 border-b border-white/[0.07] pb-3.5">
                      <div className="rounded-2xl bg-[#11151E] border border-white/[0.09] p-3 sm:p-3.5 space-y-2.5">
                        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
                          <div className="relative flex-1 min-w-0">
                            <Search className="w-4 h-4 text-[#FB923C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              ref={homeSearchInputRef}
                              type="search"
                              value={searchQuery}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setDetailContext(null);
                                if (!searchQuery.trim() && nextVal.trim() && selectedCategory === 'Hors-ligne (App)') {
                                  setSelectedCategory('Tous');
                                }
                                setSearchQuery(nextVal);
                              }}
                              placeholder="Rechercher dans tous les médias (titre, film, série, acteur, année, dossier...)"
                              aria-label="Rechercher dans tout le répertoire média"
                              className="w-full pl-10 pr-16 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs sm:text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]/75 transition-colors min-h-[42px]"
                            />
                            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                              {searchQuery.trim() && (
                                <span className="text-[11px] font-mono tabular-nums text-[#FDBA74]">
                                  {filteredCatalog.length}
                                </span>
                              )}
                              {searchQuery && (
                                <button
                                  type="button"
                                  onClick={() => setSearchQuery('')}
                                  aria-label="Effacer la recherche"
                                  className="p-1 rounded-md text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 md:flex md:flex-wrap md:items-center gap-2 shrink-0">
                            <select
                              aria-label="Filtrer par catégorie"
                              value={selectedCategory}
                              onChange={(e) => {
                                setDetailContext(null);
                                setSelectedCategory(e.target.value as FilterTab);
                              }}
                              className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]/75 cursor-pointer min-h-[42px]"
                            >
                              <option value="Tous">Catégorie : Toutes</option>
                              {visibleCategoryTabs
                                .filter((cat) => cat !== 'Tous')
                                .map((cat) => (
                                  <option key={cat} value={cat}>
                                    {cat}
                                  </option>
                                ))}
                            </select>

                            {provenanceOptions.length > 0 && (
                              <select
                                aria-label="Filtrer par dossier"
                                value={selectedProvenance}
                                onChange={(e) => {
                                  setDetailContext(null);
                                  setSelectedProvenance(e.target.value);
                                }}
                                className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]/75 cursor-pointer min-h-[42px] md:max-w-[180px]"
                              >
                                <option value="Toutes">Dossier : Tous</option>
                                {provenanceOptions.map(([provLabel, count]) => (
                                  <option key={provLabel} value={provLabel}>
                                    {provLabel} ({count})
                                  </option>
                                ))}
                              </select>
                            )}

                            {genreOptions.length > 0 && (
                              <select
                                aria-label="Filtrer par genre ou répertoire"
                                value={selectedGenre}
                                onChange={(e) => {
                                  setDetailContext(null);
                                  setSelectedGenre(e.target.value);
                                }}
                                className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]/75 cursor-pointer min-h-[42px] md:max-w-[175px]"
                              >
                                <option value="Tous">Genre : Tous</option>
                                {genreOptions.map((g) => (
                                  <option key={g.label} value={g.label}>
                                    {g.label} ({g.count})
                                  </option>
                                ))}
                              </select>
                            )}

                            <select
                              aria-label="Filtrer par année"
                              value={selectedYear}
                              onChange={(e) => {
                                setDetailContext(null);
                                setSelectedYear(e.target.value);
                              }}
                              className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]/75 cursor-pointer min-h-[42px]"
                            >
                              <option value="Toutes">Année : Toutes</option>
                              {yearOptions.map((yr) => (
                                <option key={yr} value={yr}>
                                  {yr}
                                </option>
                              ))}
                            </select>

                            <select
                              aria-label="Filtrer par acteur"
                              value={selectedActor}
                              onChange={(e) => {
                                setDetailContext(null);
                                setSelectedActor(e.target.value);
                              }}
                              className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]/75 cursor-pointer min-h-[42px] md:max-w-[180px]"
                            >
                              <option value="Tous">
                                {actorOptions.length > 0 ? 'Acteur : Tous' : 'Acteur : Aucun indexé'}
                              </option>
                              {actorOptions.map((actor) => (
                                <option key={actor} value={actor}>
                                  {actor}
                                </option>
                              ))}
                            </select>

                            {(Boolean(searchQuery.trim()) ||
                              selectedCategory !== 'Tous' ||
                              selectedGenre !== 'Tous' ||
                              selectedYear !== 'Toutes' ||
                              selectedActor !== 'Tous' ||
                              selectedProvenance !== 'Toutes') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setSelectedCategory('Tous');
                                  setSelectedGenre('Tous');
                                  setSelectedYear('Toutes');
                                  setSelectedActor('Tous');
                                  setSelectedProvenance('Toutes');
                                }}
                                title="Réinitialiser les filtres"
                                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C]/50 whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
                              >
                                <ArrowLeft className="w-3.5 h-3.5" />
                                <span>Tout voir</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 overflow-x-auto playon-no-scrollbar -mx-1 px-1">
                        {visibleCategoryTabs.map((cat) => {
                          const count = categoryCounts.get(cat) || 0;
                          const active = !activeDetailMedia && selectedCategory === cat;
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => {
                                setDetailContext(null);
                                setSelectedCategory(cat);
                                setSelectedGenre('Tous');
                              }}
                              className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[38px] flex items-center gap-1.5 ${
                                active
                                  ? 'bg-[#171C28] text-[#FB923C] font-semibold'
                                  : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04]'
                              }`}
                            >
                              <span>{cat}</span>
                              {cat !== 'Tous' && count > 0 && (
                                <span className="font-mono tabular-nums text-[10px] opacity-75">
                                  {count}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {genreOptions.length > 0 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar -mx-1 px-1 pt-0.5">
                          <span className="text-[11px] font-medium text-[#9AA3B2] shrink-0 mr-1">
                            Genres :
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setDetailContext(null);
                              setSelectedGenre('Tous');
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              selectedGenre === 'Tous'
                                ? 'bg-[#171C28] text-[#F4F5F7] font-semibold'
                                : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04]'
                            }`}
                          >
                            Tous
                          </button>
                          {genreOptions.map((g) => {
                            const active =
                              !activeDetailMedia &&
                              selectedGenre.toLowerCase() === g.label.toLowerCase();
                            return (
                              <button
                                key={`subgenre-${g.label}`}
                                type="button"
                                onClick={() => {
                                  setDetailContext(null);
                                  setSelectedGenre(active ? 'Tous' : g.label);
                                }}
                                className={`px-2.5 py-1 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                                  active
                                    ? 'playon-btn-primary font-semibold'
                                    : 'bg-[#090B10] border border-white/[0.07] text-[#D1D5DB] hover:border-[#FB923C]/50 hover:text-[#FDBA74]'
                                }`}
                              >
                                <span>{g.label}</span>
                                <span className="font-mono tabular-nums text-[10px] opacity-75">
                                  {g.count}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    {activeDetailMedia ? (
                      <MediaDetailView
                        media={activeDetailMedia}
                        initialSeasonNumber={detailContext?.seasonNumber}
                        catalog={catalog}
                        vaultIdSet={vaultIdSet}
                        downloadingIds={downloadingIds}
                        progressMap={progressMap}
                        disableHistory={effectiveDisableHistory}
                        allowOfflineDownloads={effectiveAllowOffline}
                        canCastTv={clientPermissions.canCastTv}
                        isAdmin={isAdmin}
                        onBack={() => setDetailContext(null)}
                        onPlay={(item, opts) => openMediaPlayer(item, opts)}
                        onSelectMedia={(item, seasonNum) => openMediaDetail(item, seasonNum)}
                        onSaveToVault={handleSaveToVault}
                        onRemoveFromVault={handleRemoveFromVault}
                        onEditMedia={(item) => setEditingMedia(item)}
                        onOpenCast={
                          clientPermissions.canCastTv ? () => setActiveTab('cast') : undefined
                        }
                      />
                    ) : (Boolean(searchQuery.trim()) ||
                      selectedCategory !== 'Tous' ||
                      selectedGenre !== 'Tous' ||
                      selectedYear !== 'Toutes' ||
                      selectedActor !== 'Tous' ||
                      selectedProvenance !== 'Toutes') ? (
                      <>
                        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.07] pb-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setSelectedCategory('Tous');
                                  setSelectedGenre('Tous');
                                  setSelectedYear('Toutes');
                                  setSelectedActor('Tous');
                                  setSelectedProvenance('Toutes');
                                }}
                                aria-label="Retour à l'accueil"
                                className="sm:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#11151E] border border-white/10 text-[#FDBA74] cursor-pointer"
                              >
                                <ArrowLeft className="w-4 h-4" />
                              </button>
                              <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-[#F4F5F7]">
                                {selectedGenre !== 'Tous' && selectedCategory !== 'Tous'
                                  ? `${selectedCategory} · ${selectedGenre}`
                                  : selectedGenre !== 'Tous'
                                    ? selectedGenre
                                    : selectedCategory !== 'Tous'
                                      ? selectedCategory
                                      : searchQuery.trim()
                                        ? 'Résultats de recherche'
                                        : 'Bibliothèque filtrée'}
                              </h2>
                            </div>
                            <p className="text-[11px] font-mono tracking-wider text-[#9AA3B2] tabular-nums">
                              {(network?.serverName || 'PLAYON-HOST').toUpperCase().slice(0, 28)} ·{' '}
                              {filteredCatalog.length} média{filteredCatalog.length > 1 ? 's' : ''}
                              {selectedGenre !== 'Tous' ? ` · Genre ${selectedGenre}` : ''}
                              {selectedYear !== 'Toutes' ? ` · ${selectedYear}` : ''}
                              {selectedActor !== 'Tous' ? ` · ${selectedActor}` : ''}
                              {searchQuery.trim() ? ` · « ${searchQuery.trim()} »` : ''}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {provenanceOptions.length > 1 && (
                              <div className="flex items-center gap-1.5 overflow-x-auto playon-no-scrollbar">
                                <span className="text-xs text-[#9AA3B2] shrink-0 flex items-center gap-1">
                                  <Folder className="w-3.5 h-3.5 text-[#FB923C]" />
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setSelectedProvenance('Toutes')}
                                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                    selectedProvenance === 'Toutes'
                                      ? 'playon-btn-primary'
                                      : 'bg-[#11151E] border border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7]'
                                  }`}
                                >
                                  Tous dossiers
                                </button>
                                {provenanceOptions.map(([provLabel]) => (
                                  <button
                                    key={provLabel}
                                    type="button"
                                    onClick={() => setSelectedProvenance(provLabel)}
                                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                      selectedProvenance === provLabel
                                        ? 'playon-btn-primary'
                                        : 'bg-[#11151E] border border-white/[0.08] text-[#9AA3B2] hover:text-[#F4F5F7]'
                                    }`}
                                  >
                                    {provLabel}
                                  </button>
                                ))}
                              </div>
                            )}

                            {isAdmin && (
                              <button
                                type="button"
                                disabled={isSyncingCatalog}
                                onClick={() => handleSyncCatalog()}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C]/50 cursor-pointer disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${isSyncingCatalog ? 'animate-spin' : ''}`}
                                />
                                <span>{isSyncingCatalog ? 'Synchro...' : 'Synchroniser'}</span>
                              </button>
                            )}
                          </div>
                        </section>

                        {displayedGridEntries.length === 0 ? (
                          <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-10 text-center space-y-3">
                            <Film className="w-8 h-8 text-[#FB923C] mx-auto" />
                            <p className="text-base font-semibold text-[#F4F5F7]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Aucun média téléchargé dans le coffre hors-ligne'
                                : 'Aucun média trouvé pour cette recherche ou catégorie'}
                            </p>
                            <p className="text-xs text-[#9AA3B2]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Cliquez sur « Coffre App » pour enregistrer un média localement.'
                                : 'Essayez un autre mot-clé (film, série, documentaire, musique, dossier) ou réinitialisez le filtre.'}
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-6">
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                            {displayedGridEntries.slice(0, visibleGridLimit).map((group) => {
                              const item = group.item;
                              const isGrouped = group.isGroupedSeries;
                              const savedSec = effectiveDisableHistory
                                ? 0
                                : progressMap[item.id]?.positionSec || 0;
                              const progressPct =
                                !isGrouped && item.durationSec > 0 && savedSec > 0
                                  ? Math.min(100, Math.round((savedSec / item.durationSec) * 100))
                                  : 0;
                              const inVault = vaultIdSet.has(item.id);
                              const isWatched =
                                !isGrouped &&
                                !inVault &&
                                item.durationSec > 0 &&
                                savedSec / item.durationSec > 0.85;
                              const dlProgress = downloadingIds[item.id];
                              const coverSrc = item.posterUrl || item.backdropUrl;
                              const episodeLabel = isGrouped ? '' : formatSeriesEpisodeLabel(item);
                              const displayTitle = isGrouped
                                ? item.seriesName || item.title
                                : item.title;
                              const resolutionTag =
                                item.resolution && item.resolution !== 'Source locale'
                                  ? item.resolution.replace(/^\d+×\d+\s*/, '').replace(/[()]/g, '') ||
                                    item.codec
                                  : '';

                              return (
                                <article key={item.id} className="group/card flex flex-col space-y-2">
                                  <button
                                    type="button"
                                    onClick={() => openMediaDetail(item)}
                                    className="w-full text-left space-y-2 cursor-pointer focus-visible:outline-none"
                                  >
                                    <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                                      {coverSrc ? (
                                        <img
                                          src={coverSrc}
                                          alt={displayTitle}
                                          referrerPolicy="no-referrer"
                                          loading="lazy"
                                          decoding="async"
                                          className="w-full h-full object-cover group-hover/card:scale-105 transition-transform duration-200"
                                        />
                                      ) : (
                                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-gradient-to-br from-[#1B2232] to-[#090B10]">
                                          {item.mediaKind === 'audio' ? (
                                            <Music className="w-8 h-8 text-[#FB923C]" />
                                          ) : (
                                            <Film className="w-8 h-8 text-[#FB923C]" />
                                          )}
                                          <span className="text-[11px] text-[#9AA3B2] text-center line-clamp-2">
                                            {displayTitle}
                                          </span>
                                        </div>
                                      )}

                                      {(inVault || isWatched) && (
                                        <div
                                          className={`absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border ${
                                            inVault
                                              ? 'bg-[#22C55E]/90 border-[#22C55E] text-[#090B10]'
                                              : 'playon-gradient-bg border-white/25 text-[#090B10]'
                                          }`}
                                          title={inVault ? 'Disponible hors-ligne' : 'Déjà visionné'}
                                        >
                                          {inVault ? (
                                            <Lock className="w-3 h-3" />
                                          ) : (
                                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                          )}
                                        </div>
                                      )}

                                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                                        <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                                          <Play className="w-5 h-5 fill-current ml-0.5" />
                                        </span>
                                      </div>

                                      {progressPct > 0 && (
                                        <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                                          <div className="h-full w-full bg-white/20">
                                            <div
                                              className="h-full playon-gradient-bar"
                                              style={{ width: `${Math.max(4, progressPct)}%` }}
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </div>

                                    <div className="px-0.5">
                                      <h3 className="text-xs sm:text-sm font-semibold text-[#F4F5F7] line-clamp-2 leading-snug group-hover/card:text-[#FB923C] transition-colors">
                                        {displayTitle}
                                      </h3>
                                      <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate mt-0.5">
                                        {isGrouped
                                          ? [
                                              getMediaGenre(item) || item.category,
                                              group.seasonCount > 1
                                                ? `${group.seasonCount} saisons`
                                                : group.seasonCount === 1
                                                  ? '1 saison'
                                                  : '',
                                              group.episodeCount > 1
                                                ? `${group.episodeCount} ép.`
                                                : '',
                                            ]
                                              .filter(Boolean)
                                              .join(' · ')
                                          : episodeLabel ||
                                            [
                                              getMediaGenre(item) || item.category,
                                              item.year ? String(item.year) : '',
                                              resolutionTag,
                                            ]
                                              .filter(Boolean)
                                              .join(' · ')}
                                      </p>
                                    </div>
                                  </button>

                                  {(isAdmin || inVault || effectiveAllowOffline) && (
                                    <div className="flex items-center gap-1.5 px-0.5 pt-0.5">
                                      {inVault ? (
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveFromVault(item.id)}
                                          title="Supprimer du coffre hors-ligne"
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#171C28] text-[10px] text-[#22C55E] hover:text-[#EF4444] cursor-pointer"
                                        >
                                          <Lock className="w-2.5 h-2.5" />
                                          <span>Hors-ligne</span>
                                        </button>
                                      ) : effectiveAllowOffline ? (
                                        <button
                                          type="button"
                                          disabled={dlProgress !== undefined}
                                          onClick={() => handleSaveToVault(item)}
                                          title="Télécharger chiffré dans l'app"
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#171C28] text-[10px] text-[#9AA3B2] hover:text-[#FB923C] cursor-pointer disabled:opacity-50"
                                        >
                                          <Download className="w-2.5 h-2.5" />
                                          <span>
                                            {dlProgress !== undefined ? `${dlProgress}%` : 'Coffre'}
                                          </span>
                                        </button>
                                      ) : null}

                                      {isAdmin && (
                                        <button
                                          type="button"
                                          onClick={() => setEditingMedia(item)}
                                          aria-label={`Modifier ${item.title}`}
                                          title="Modifier titre, cover art, bannière"
                                          className="p-1 rounded-md text-[#9AA3B2] hover:text-[#FB923C] cursor-pointer"
                                        >
                                          <Pencil className="w-3 h-3" />
                                        </button>
                                      )}

                                      {isAdmin && !item.isSample && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteMedia(item)}
                                          aria-label={`Retirer ${item.title}`}
                                          className="p-1 rounded-md text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </article>
                              );
                            })}
                          </div>

                          {displayedGridEntries.length > visibleGridLimit && (
                            <div className="flex justify-center pt-2">
                              <button
                                type="button"
                                onClick={() => setVisibleGridLimit((n) => n + 60)}
                                className="px-5 py-2.5 rounded-xl bg-[#11151E] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C]/50 cursor-pointer"
                              >
                                Afficher plus ({displayedGridEntries.length - visibleGridLimit} restant(s))
                              </button>
                            </div>
                          )}
                          </div>
                        )}
                      </>
                    ) : (
                      <MediaShelvesView
                        catalog={catalog}
                        serverName={network?.serverName || 'PLAYON-HOST'}
                        vaultIdSet={vaultIdSet}
                        disableHistory={effectiveDisableHistory}
                        progressMap={progressMap}
                        activeProfileName={activeProfile?.name}
                        shuffleSeed={launchShuffleSeed}
                        onReshuffleFeatured={() => setLaunchShuffleSeed(createRandomShuffleSeed())}
                        onPlay={(item, trailer) => openMediaPlayer(item, Boolean(trailer))}
                        onOpenDetail={(item) => openMediaDetail(item)}
                        onOpenCategory={(cat) => {
                          setDetailContext(null);
                          setSelectedCategory(cat);
                          setSelectedGenre('Tous');
                          setSelectedProvenance('Toutes');
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onOpenGenre={(genre, cat) => {
                          setDetailContext(null);
                          setSelectedCategory(cat || 'Tous');
                          setSelectedGenre(genre);
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onOpenProvenance={(provLabel) => {
                          setDetailContext(null);
                          setSelectedCategory('Tous');
                          setSelectedGenre('Tous');
                          setSelectedProvenance(provLabel);
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onOpenCast={clientPermissions.canCastTv ? () => setActiveTab('cast') : undefined}
                        onClearProgress={handleClearWatchProgress}
                        onOpenHistory={
                          effectiveDisableHistory ? undefined : () => openFamilyModal('history')
                        }
                      />
                    )}
                  </div>
                )}
              </>
            )}

            {activeTab === 'discover' && (
              <DownloadsView network={network} isAdmin={isAdmin} authToken={authToken} />
            )}

            {activeTab === 'cast' && (
              <CastView
                catalog={catalog}
                network={network}
                pairedSession={pairedSession}
                activeCastCode={activeCastCode}
                watchParty={watchParty}
                defaultUserName={authState.user?.displayName || 'Hôte'}
                onJoinSession={joinCastSession}
                onSendCommand={(action, payload) =>
                  sendCastCommandToCode(activeCastCode, action, payload)
                }
                onOpenTvMode={() => setAppMode('tv')}
                onCreateWatchParty={createWatchParty}
                onJoinWatchParty={joinWatchParty}
                onLeaveWatchParty={leaveWatchParty}
                onOpenMedia={(item) => openMediaPlayer(item, false)}
              />
            )}
          </>
        )}

        {activeTab === 'network' && (
          <NetworkPrivacyView
            authState={authState}
            catalog={catalog}
            network={network}
            privacy={privacy}
            authToken={authToken}
            isLocked={isLocked}
            isHostAdminOnly={isHostAdminOnly}
            isRemoteClientOnly={isRemoteClientOnly}
            isSyncingCatalog={isSyncingCatalog}
            onSyncCatalog={handleSyncCatalog}
            onAuthenticated={handleAuthenticated}
            onUnlockWithPin={handleUnlockWithPin}
            onSaveNetwork={handleSaveNetwork}
            onSavePrivacy={handleSavePrivacy}
            onMediaIndexed={async () => {
              await refreshCatalog();
            }}
            onMediaUpdated={(updated) => {
              setCatalog((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            }}
            onMediaDeleted={(deletedId) => {
              setCatalog((prev) => prev.filter((item) => item.id !== deletedId));
            }}
            onTunnelUpdated={async () => {
                  await loadInitialData();
                }}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={handleLogout}
          />
        )}
      </main>

      {/* Bottom Tab Bar on Mobile (Compact thumb-zone navigation) */}
      <nav
        aria-label="Navigation mobile inférieure"
        className="md:hidden fixed inset-x-0 bottom-0 z-30 bg-[#090B10]/95 backdrop-blur-xl border-t border-white/[0.08] px-2 min-h-[52px] py-0.5 pb-[env(safe-area-inset-bottom)] flex items-center justify-around"
      >
        {(
          [
            ['home', 'Bibliothèque', Home],
            ...(clientPermissions.canCastTv
              ? ([['cast', 'TV', Tv]] as Array<[AppTab, string, typeof Home]>)
              : []),
            ...(clientPermissions.canSeeDiscover
              ? ([['discover', 'Apps', Smartphone]] as Array<[AppTab, string, typeof Home]>)
              : []),
            ['network', 'Admin', Shield],
          ] as Array<[AppTab, string, typeof Home]>
        ).map(([tab, label, Icon]) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => {
                if (tab === 'home') {
                  setDetailContext(null);
                }
                setActiveTab(tab);
              }}
              className={`relative flex flex-col items-center justify-center flex-1 min-h-[44px] px-1 transition-colors cursor-pointer ${
                active ? 'text-[#FB923C]' : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 w-7 h-[2px] rounded-full playon-gradient-bar"
                />
              )}
              <Icon className="w-[19px] h-[19px]" />
              <span className="text-[10px] font-medium tracking-tight mt-0.5 truncate max-w-full">
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      <footer className="hidden md:block border-t border-white/[0.08] py-6 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#9AA3B2]">
          <p>
            PlayOn · Serveur média privé auto-hébergé, transcodage CPU/GPU, zéro télémétrie.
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
            className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl"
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
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/15 focus:outline-none focus:border-[#FB923C] text-sm font-mono text-[#F4F5F7]"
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
                className="px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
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
          <div className="relative w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl">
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
              serverName={network?.serverName || 'PlayOn'}
              onAuthenticated={handleAuthenticated}
            />
          </div>
        </div>
      )}

      <VideoPlayerModal
        media={playingMedia}
        catalog={catalog}
        initialTrailerMode={playTrailerInitial}
        startFromBeginning={playStartFromBeginning}
        disableHistory={effectiveDisableHistory}
        isDownloadedOffline={Boolean(playingMedia && vaultIdSet.has(playingMedia.id))}
        allowOfflineDownloads={effectiveAllowOffline}
        canCastTv={clientPermissions.canCastTv}
        canUseWatchParty={clientPermissions.canUseWatchParty}
        authToken={authToken}
        streamTicket={playingTicket}
        ticketLoading={playingTicketLoading}
        activeProfileId={activeProfileId}
        onProgressUpdated={(entry) =>
          setProgressMap((prev) => ({ ...prev, [entry.mediaId]: entry }))
        }
        watchParty={watchParty}
        watchPartyUserName={partyUserName}
        onClose={() => {
          playRequestNonceRef.current += 1;
          setPlayingMedia(null);
          setPlayingTicket(null);
          setPlayingTicketLoading(false);
          setPlayTrailerInitial(false);
          setPlayStartFromBeginning(false);
        }}
        onStop={handleStopPlayer}
        onSwitchMedia={(next) => openMediaPlayer(next, { startFromBeginning: true })}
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
        disableHistory={effectiveDisableHistory}
        canManageProfiles={clientPermissions.canManageProfiles}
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
        isAdmin={isAdmin}
        authToken={authToken}
        appMode={appMode}
        onClose={() => setUpdateModalOpen(false)}
        onRefreshCheck={() => refreshUpdates(true)}
      />
    </div>
  );
  };

  return (
    <>
      <PlayOnWelcomeSplash
        open={splashOpen}
        ready={!loadingCatalog}
        subtitle={splashSubtitle}
        profiles={familyProfiles}
        activeProfileId={activeProfileId}
        authToken={authToken}
        showProfilePicker={!needsHostSetup && !isBlockedByAuthGate}
        canManageProfiles={clientPermissions.canManageProfiles && appMode !== 'tv'}
        onSelectProfile={handleSelectProfile}
        onComplete={() => setSplashOpen(false)}
        onOpenManageProfiles={() => openFamilyModal('profiles')}
      />
      {renderAppShell()}
    </>
  );
}
