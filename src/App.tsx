import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Download,
  Eye,
  Film,
  Folder,
  Home,
  Lock,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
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
import { AnnouncementBanner } from './components/AnnouncementBanner';
import { CastView, type CreateWatchPartyOptions } from './components/CastView';
import { CollectionDetailView } from './components/CollectionDetailView';
import { DownloadsView } from './components/DownloadsView';
import { EditMediaModal } from './components/EditMediaModal';
import { FamilySpaceModal } from './components/FamilySpaceModal';
import { isSeriesMediaItem, MediaDetailView } from './components/MediaDetailView';
import { MediaPosterCard, MediaShelvesView } from './components/MediaShelvesView';
import { PlayOnUpdateIcon, PlayOnWelcomeSplash, PlayOnWordmark } from './components/PlayOnBrand';
import { TvReceiverScreen } from './components/TvReceiverScreen';
import { UpdateModal } from './components/UpdateModal';
import { UploadModal } from './components/UploadModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import type {
  AuthState,
  CastSessionState,
  ClientPermissions,
  FamilyProfile,
  FavoriteEntry,
  LibraryNotification,
  MediaCategory,
  MediaItem,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
  UpdateStatus,
  WatchlistEntry,
  WatchPartyState,
  WatchProgressEntry,
} from './types/media';

import {
  clearAllWatchProgress,
  formatBytes,
  formatSeriesEpisodeLabel,
  getActiveProgressAccountId,
  getActiveProfileId,
  getClientDeviceMeta,
  getFastCoverUrl,
  getFavorites,
  getProgressMap,
  getSeriesEpisodesForItem,
  getWatchlist,
  isMediaInFavorites,
  isMediaInWatchlist,
  isSeriesItemWatched,
  isWatchEntryCompleted,
  mergeServerProgressMap,
  removeWatchedFromWatchlist,
  removeWatchProgress,
  saveFavorites,
  saveWatchlist,
  saveWatchProgress,
  setActiveProfileId as storeActiveProfileId,
  setActiveProgressAccountId,
} from './utils/format';
import { warmCoverUrls } from './utils/coverPreloader';
import { getContentFollowKey } from './utils/contentFollow';
import {
  dismissLibraryNotification,
  dispatchLocalNotificationsIfNeeded,
  ensurePushSubscription,
  getNotificationPermissionSnapshot,
  loadLibraryNotifications,
  markLibraryNotificationsRead,
  setContentFollow,
  triggerNotificationPermissionAction,
  type PushRegistrationResult,
} from './utils/pushNotifications';
import {
  downloadMediaToVault,
  listVaultMedia,
  removeVaultMedia,
  type VaultEntryMeta,
} from './utils/offlineVault';
import {
  buildMediaCollections,
  createRandomShuffleSeed,
  extractSeriesBaseName,
  findCollectionForMedia,
  getMediaFolderBreadcrumb,
  getPrimaryShelfGenre,
  getShelfShuffleSeed,
  groupCatalogSeriesForDisplay,
  isMovieReleasedWithinLastThreeWeeksCurrentYear,
  normalizeSeriesKey,
  seededShuffleArray,
  type LibraryShelf,
} from './utils/mediaOrganization';
import {
  compareSemverClient,
  getInstalledClientAppInfo,
} from './utils/clientVersion';

const LazyNetworkPrivacyView = lazy(async () => {
  const module = await import('./components/NetworkPrivacyView');
  return { default: module.NetworkPrivacyView };
});

function DeferredNetworkPrivacyView(props: ComponentProps<typeof LazyNetworkPrivacyView>) {
  return (
    <Suspense
      fallback={
        <div role="status" className="p-6 text-sm text-[#9AA3B2]">
          Chargement de l’administration…
        </div>
      }
    >
      <LazyNetworkPrivacyView {...props} />
    </Suspense>
  );
}

declare const __PLAYON_APP_VERSION__: string | undefined;

type AppTab = 'home' | 'discover' | 'cast' | 'network';
type FilterTab = 'Tous' | 'Films & Médias' | 'Favoris' | 'Hors-ligne (App)' | MediaCategory;
type AppLaunchMode = 'standard' | 'host' | 'client' | 'tv';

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

  const [authChecked, setAuthChecked] = useState(false);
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
  const clearAuthQueryParamsFromUrl = () => {
    try {
      if (typeof window === 'undefined' || !window.location.search) return;
      const params = new URLSearchParams(window.location.search);
      if (!params.has('invite') && !params.has('code')) return;
      params.delete('invite');
      params.delete('code');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history error
    }
  };
  const [authModalOpen, setAuthModalOpen] = useState(
    Boolean(initialInviteCode) && !authToken
  );
  const [isLocked, setIsLocked] = useState(false);

  const [catalog, setCatalog] = useState<MediaItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [privacy, setPrivacy] = useState<PrivacyConfig | null>(null);

  const homeSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<FilterTab>('Tous');
  const [selectedShelf, setSelectedShelf] = useState<LibraryShelf | null>(null);
  const [selectedYear, setSelectedYear] = useState<string>('Toutes');
  const [selectedActor, setSelectedActor] = useState<string>('Tous');
  const [selectedProvenance, setSelectedProvenance] = useState<string>('Toutes');
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const [launchShuffleSeed, setLaunchShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const [libraryShuffleSeed, setLibraryShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const catalogRevisionRef = useRef<number>(0);

  const focusHomeSearch = () => {
    setActiveTab('home');
    setDetailContext(null);
    setActiveCollectionId(null);
    setSelectedCategory('Tous');
    setSelectedShelf(null);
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
  const [playTrailerInitial, setPlayTrailerInitial] = useState(false);
  const [playStartFromBeginning, setPlayStartFromBeginning] = useState(false);
  const [detailContext, setDetailContext] = useState<{
    mediaId: string;
    seasonNumber?: number;
  } | null>(null);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [permissionNotice, setPermissionNotice] = useState('');
  const [libraryNotifications, setLibraryNotifications] = useState<LibraryNotification[]>([]);
  const [followedContentKeys, setFollowedContentKeys] = useState<Set<string>>(() => new Set());
  const [notificationError, setNotificationError] = useState('');
  const [notificationPromptState, setNotificationPromptState] = useState<PushRegistrationResult | null>(null);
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
  const initialAccountScope = (() => {
    try {
      const tok =
        typeof window !== 'undefined' ? window.localStorage.getItem('playon_auth_token') : null;
      return tok ? getActiveProgressAccountId() : 'household';
    } catch {
      return 'household';
    }
  })();
  const [familyProfiles, setFamilyProfiles] = useState<FamilyProfile[]>([]);
  const [activeProfileId, setActiveProfileIdState] = useState<string>(() =>
    getActiveProfileId(initialAccountScope)
  );
  const [progressMap, setProgressMap] = useState<Record<string, WatchProgressEntry>>(() =>
    getProgressMap(getActiveProfileId(initialAccountScope), initialAccountScope)
  );
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>(() =>
    getWatchlist(getActiveProfileId(initialAccountScope), initialAccountScope)
  );
  const [favorites, setFavorites] = useState<FavoriteEntry[]>(() =>
    getFavorites(getActiveProfileId(initialAccountScope), initialAccountScope)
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
      const res = await fetch(`/api/updates/check${force ? '?force=1' : ''}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        setUpdateStatus((await res.json()) as UpdateStatus);
      }
    } catch {
      // Ignore offline
    }
  };

  const refreshFamilyProfiles = async (
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const resolvedAccount = accountIdOverride ?? authState.user?.id;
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
          storeActiveProfileId(fallback, resolvedAccount);
          setActiveProfileIdState(fallback);
        }
      }
    } catch {
      // Ignore
    }
  };

  const refreshProgress = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const resolvedAccount = accountIdOverride ?? authState.user?.id;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/progress?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers, cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as { progress: Record<string, WatchProgressEntry> };
        const merged = mergeServerProgressMap(data.progress || {}, profileId, resolvedAccount);
        setProgressMap(merged);
        return;
      }
    } catch {
      // Fallback local
    }
    setProgressMap(getProgressMap(profileId, resolvedAccount));
  };

  const refreshWatchlist = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const resolvedAccount = accountIdOverride ?? authState.user?.id;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/watchlist?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers, cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as { watchlist?: WatchlistEntry[] };
        const serverList = Array.isArray(data.watchlist) ? data.watchlist : [];
        saveWatchlist(serverList, profileId, resolvedAccount);
        setWatchlist(serverList);
        return;
      }
    } catch {
      // Fallback local
    }
    setWatchlist(getWatchlist(profileId, resolvedAccount));
  };

  const refreshFavorites = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const resolvedAccount = accountIdOverride ?? authState.user?.id;
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/favorites?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers, cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as { favorites?: FavoriteEntry[] };
        const serverList = Array.isArray(data.favorites) ? data.favorites : [];
        saveFavorites(serverList, profileId, resolvedAccount);
        setFavorites(serverList);
        return;
      }
    } catch {
      // Fallback local
    }
    setFavorites(getFavorites(profileId, resolvedAccount));
  };

  const handleSelectProfile = async (profile: FamilyProfile) => {
    const resolvedAccount = authState.user?.id;
    storeActiveProfileId(profile.id, resolvedAccount);
    setActiveProfileIdState(profile.id);
    setLibraryShuffleSeed(createRandomShuffleSeed());
    setPartyUserName(profile.name);
    await Promise.all([
      refreshProgress(profile.id, undefined, resolvedAccount),
      refreshWatchlist(profile.id, undefined, resolvedAccount),
      refreshFavorites(profile.id, undefined, resolvedAccount),
    ]);
  };

  const handleClearWatchProgress = async (mediaId: string) => {
    removeWatchProgress(mediaId, activeProfileId, authState.user?.id);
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
    clearAllWatchProgress(activeProfileId, authState.user?.id);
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
    if (authState.requireAuthForMedia && !activeTok && !authState.user) {
      setCatalog([]);
      return [];
    }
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
    updatedCount: number;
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
        updatedCount?: number;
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
        updatedCount: data.updatedCount || 0,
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
      let forceUpdateCheck = false;
      try {
        forceUpdateCheck = window.sessionStorage.getItem('playon_force_update_check') === '1';
        if (forceUpdateCheck) {
          window.sessionStorage.removeItem('playon_force_update_check');
        }
      } catch {
        forceUpdateCheck = false;
      }
      const [meRes, netRes, privRes, authRes, updRes, verRes] = await Promise.all([
        fetch('/api/auth/me', { headers, cache: 'no-store' }),
        fetch('/api/network', { headers, cache: 'no-store' }),
        fetch('/api/privacy', { cache: 'no-store' }),
        fetch('/api/auth/status', { headers, cache: 'no-store' }),
        fetch(`/api/updates/check${forceUpdateCheck ? '?force=1' : ''}`, { cache: 'no-store' }),
        fetch('/api/catalog/version', { cache: 'no-store' }).catch(() => null),
      ]);
      if (verRes && verRes.ok) {
        const verJson = (await verRes.json()) as { version?: number; revision?: number };
        const nextVer = verJson.version ?? verJson.revision;
        if (typeof nextVer === 'number') {
          catalogRevisionRef.current = nextVer;
        }
      }

      let resolvedAuth: AuthState | null = null;
      let effectiveTok = activeTok;
      if (meRes.ok) {
        const meJson = (await meRes.json()) as AuthState;
        resolvedAuth = meJson;
        setAuthState(meJson);
        if (meJson.user) {
          setPartyUserName(meJson.user.displayName);
          setAuthModalOpen(false);
          clearAuthQueryParamsFromUrl();
          if (meJson.refreshedToken) {
            effectiveTok = meJson.refreshedToken;
            persistAuthToken(meJson.refreshedToken);
          }
        } else if (activeTok) {
          effectiveTok = null;
          persistAuthToken(null);
        }
      }
      setAuthChecked(true);

      const resolvedAccountId = resolvedAuth?.user?.id || 'household';
      setActiveProgressAccountId(resolvedAuth?.user?.id || null);

      if (netRes.ok) setNetwork((await netRes.json()) as NetworkStatus);
      if (privRes.ok) setPrivacy((await privRes.json()) as PrivacyConfig);
      if (authRes.ok) {
        const authJson = (await authRes.json()) as { locked: boolean; unlocked: boolean };
        setIsLocked(authJson.locked && !authJson.unlocked);
      }
      if (updRes.ok) {
        setUpdateStatus((await updRes.json()) as UpdateStatus);
      }

      const isBlockedForUserData = Boolean(resolvedAuth?.requireAuthForMedia && !resolvedAuth?.user);
      if (isBlockedForUserData) {
        setCatalog([]);
        setFamilyProfiles([]);
        setActiveProfileIdState('default');
        setProgressMap({});
        setWatchlist([]);
        setFavorites([]);
        return { profilesCount: 0 };
      }

      const currentProf = getActiveProfileId(resolvedAccountId);
      setActiveProfileIdState(currentProf);

      const effectiveHeaders: Record<string, string> = {};
      if (effectiveTok) effectiveHeaders.Authorization = `Bearer ${effectiveTok}`;

      const [mediaRes, famRes, progRes, wlRes, favRes] = await Promise.all([
        fetch('/api/media', { headers: effectiveHeaders, cache: 'no-store' }),
        fetch('/api/family/profiles', { headers: effectiveHeaders, cache: 'no-store' }),
        fetch(`/api/progress?profileId=${encodeURIComponent(currentProf)}`, { headers: effectiveHeaders, cache: 'no-store' }),
        fetch(`/api/watchlist?profileId=${encodeURIComponent(currentProf)}`, { headers: effectiveHeaders, cache: 'no-store' }),
        fetch(`/api/favorites?profileId=${encodeURIComponent(currentProf)}`, { headers: effectiveHeaders, cache: 'no-store' }),
      ]);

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

      let loadedProfilesCount = 0;
      let resolvedProfileId = currentProf;
      if (famRes.ok) {
        const famJson = (await famRes.json()) as { profiles: FamilyProfile[] };
        const profilesList = famJson.profiles || [];
        loadedProfilesCount = profilesList.length;
        setFamilyProfiles(profilesList);
        const resolvedProf = profilesList.some((p) => p.id === currentProf)
          ? currentProf
          : profilesList[0]?.id || 'default';
        resolvedProfileId = resolvedProf;
        if (resolvedProf !== currentProf) {
          storeActiveProfileId(resolvedProf, resolvedAccountId);
          setActiveProfileIdState(resolvedProf);
        }
      }

      if (resolvedProfileId !== currentProf) {
        await Promise.all([
          refreshProgress(resolvedProfileId, effectiveTok, resolvedAccountId),
          refreshWatchlist(resolvedProfileId, effectiveTok, resolvedAccountId),
          refreshFavorites(resolvedProfileId, effectiveTok, resolvedAccountId),
        ]);
      } else {
        if (progRes.ok) {
          const progJson = (await progRes.json()) as { progress: Record<string, WatchProgressEntry> };
          setProgressMap(mergeServerProgressMap(progJson.progress || {}, currentProf, resolvedAccountId));
        } else {
          setProgressMap(getProgressMap(currentProf, resolvedAccountId));
        }
        if (wlRes.ok) {
          const wlJson = (await wlRes.json()) as { watchlist?: WatchlistEntry[] };
          const serverList = Array.isArray(wlJson.watchlist) ? wlJson.watchlist : [];
          saveWatchlist(serverList, currentProf, resolvedAccountId);
          setWatchlist(serverList);
        } else {
          setWatchlist(getWatchlist(currentProf, resolvedAccountId));
        }
        if (favRes.ok) {
          const favJson = (await favRes.json()) as { favorites?: FavoriteEntry[] };
          const serverFavs = Array.isArray(favJson.favorites) ? favJson.favorites : [];
          saveFavorites(serverFavs, currentProf, resolvedAccountId);
          setFavorites(serverFavs);
        } else {
          setFavorites(getFavorites(currentProf, resolvedAccountId));
        }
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
    if (!authChecked) return;
    if (authState.requireAuthForMedia && !authState.user) {
      setLibraryNotifications([]);
      setFollowedContentKeys(new Set());
      setNotificationError('');
      setNotificationPromptState(null);
      return;
    }
    let active = true;
    loadLibraryNotifications(authToken, activeProfileId)
      .then((payload) => {
        if (!active) return;
        const nextNotifications = payload.notifications || [];
        const nextFollowed = payload.followedKeys || [];
        setLibraryNotifications(nextNotifications);
        setFollowedContentKeys(new Set(nextFollowed));
        setNotificationError('');
        void dispatchLocalNotificationsIfNeeded(activeProfileId, nextNotifications);
        if (nextFollowed.length > 0) {
          const snap = getNotificationPermissionSnapshot();
          setNotificationPromptState(!snap.osEnabled && snap.hint ? snap : null);
        } else {
          setNotificationPromptState(null);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setNotificationError(
          error instanceof Error ? error.message : 'Impossible de charger les notifications.'
        );
      });
    return () => {
      active = false;
    };
  }, [authChecked, authState.requireAuthForMedia, authState.user, authToken, activeProfileId]);

  useEffect(() => {
    const syncNativeOrBrowserPermission = () => {
      const snap = getNotificationPermissionSnapshot();
      setNotificationPromptState((prev) => {
        if (snap.osEnabled || !snap.hint) return null;
        return prev ? snap : prev;
      });
    };
    window.addEventListener('playon-native-notification-permission', syncNativeOrBrowserPermission);
    window.addEventListener('focus', syncNativeOrBrowserPermission);
    return () => {
      window.removeEventListener('playon-native-notification-permission', syncNativeOrBrowserPermission);
      window.removeEventListener('focus', syncNativeOrBrowserPermission);
    };
  }, []);

  useEffect(() => {
    const checkCatalogVersion = async () => {
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/catalog/version', { headers, cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: number; revision?: number };
        const nextVer = data.version ?? data.revision;
        if (
          typeof nextVer === 'number' &&
          nextVer > catalogRevisionRef.current
        ) {
          catalogRevisionRef.current = nextVer;
          if (authToken) {
            const meRes = await fetch('/api/auth/me', {
              headers: { Authorization: `Bearer ${authToken}` },
              cache: 'no-store',
            }).catch(() => null);
            if (meRes && meRes.ok) {
              const meJson = (await meRes.json()) as AuthState;
              setAuthState(meJson);
              if (meJson.user && meJson.refreshedToken) {
                persistAuthToken(meJson.refreshedToken);
              }
              if (!meJson.user) {
                persistAuthToken(null);
                setPlayingMedia(null);
                setPlayingTicket(null);
                setPlayingTicketLoading(false);
                if (meJson.requireAuthForMedia) {
                  setCatalog([]);
                  return;
                }
              }
            }
          }
          await refreshCatalog();
          if (!authState.requireAuthForMedia || authState.user) {
            loadLibraryNotifications(authToken, activeProfileId)
              .then((payload) => {
                const nextNotifications = payload.notifications || [];
                setLibraryNotifications(nextNotifications);
                setFollowedContentKeys(new Set(payload.followedKeys || []));
                void dispatchLocalNotificationsIfNeeded(activeProfileId, nextNotifications);
              })
              .catch(() => {});
          }
        }
      } catch {
        // Ignore offline polling error
      }
    };
    const timer = window.setInterval(checkCatalogVersion, 15_000);
    const onFocus = () => {
      checkCatalogVersion().catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [authToken, activeProfileId, authState.requireAuthForMedia, authState.user]);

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

  // Automatic browser self-update: detect new server/frontend versions and refresh cleanly without interrupting active playback
  const pendingBrowserUpdateKeyRef = useRef<string | null>(null);
  const initialServerStartedAtRef = useRef<number | null>(null);
  const initialModuleScriptRef = useRef<string | null>(
    typeof document !== 'undefined'
      ? document.querySelector('script[type="module"][src]')?.getAttribute('src') || null
      : null
  );

  const performSilentBrowserReload = async (targetKey: string) => {
    try {
      if (window.sessionStorage.getItem('playon_auto_reloaded_key') === targetKey) {
        return;
      }
      window.sessionStorage.setItem('playon_auto_reloaded_key', targetKey);
      window.sessionStorage.setItem('playon_force_update_check', '1');
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
    } catch {
      // Ignore storage/cache cleanup failures before reload
    }
    window.location.reload();
  };

  useEffect(() => {
    if (!playingMedia && pendingBrowserUpdateKeyRef.current) {
      const pendingKey = pendingBrowserUpdateKeyRef.current;
      pendingBrowserUpdateKeyRef.current = null;
      void performSilentBrowserReload(pendingKey);
    }
  }, [playingMedia]);

  useEffect(() => {
    const clientVer =
      typeof __PLAYON_APP_VERSION__ === 'string' ? __PLAYON_APP_VERSION__.trim() : '';
    let inFlight = false;
    let lastHtmlCheckAt = 0;

    const checkBrowserVersion = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await fetch(`/api/health?ts=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const health = (await res.json()) as { version?: string; startedAt?: number };

        if (typeof health.startedAt === 'number') {
          if (initialServerStartedAtRef.current === null) {
            initialServerStartedAtRef.current = health.startedAt;
          } else if (health.startedAt !== initialServerStartedAtRef.current) {
            initialServerStartedAtRef.current = health.startedAt;
            void refreshUpdates(true);
            void refreshCatalog();
          }
        }

        let updateKey: string | null = null;
        if (health.version && clientVer && health.version !== clientVer) {
          updateKey = `ver:${health.version}`;
        }

        // Also detect rebuilt frontend entry hash in production builds
        const now = Date.now();
        if (
          !updateKey &&
          import.meta.env.PROD &&
          initialModuleScriptRef.current &&
          now - lastHtmlCheckAt >= 55_000
        ) {
          lastHtmlCheckAt = now;
          const htmlRes = await fetch(`/index.html?ts=${now}`, { cache: 'no-store' }).catch(
            () => null
          );
          if (htmlRes && htmlRes.ok) {
            const htmlText = await htmlRes.text();
            const match = htmlText.match(/<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/i);
            const nextScript = match?.[1] || '';
            if (nextScript && nextScript !== initialModuleScriptRef.current) {
              updateKey = `bundle:${nextScript}`;
            }
          }
        }

        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
          if (reg) {
            void reg.update().catch(() => {});
            if (reg.waiting && !updateKey) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          }
        }

        if (updateKey) {
          if (playingMediaIdRef.current) {
            pendingBrowserUpdateKeyRef.current = updateKey;
          } else {
            await performSilentBrowserReload(updateKey);
          }
        }
      } catch {
        // Ignore transient offline errors
      } finally {
        inFlight = false;
      }
    };

    const initialDelay = window.setTimeout(() => {
      void checkBrowserVersion();
    }, 5_000);
    const intervalId = window.setInterval(() => {
      void checkBrowserVersion();
    }, 20_000);
    const onFocusCheck = () => {
      void checkBrowserVersion();
    };
    const onVisibilityCheck = () => {
      if (document.visibilityState === 'visible') {
        void checkBrowserVersion();
      }
    };
    window.addEventListener('focus', onFocusCheck);
    document.addEventListener('visibilitychange', onVisibilityCheck);

    return () => {
      window.clearTimeout(initialDelay);
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocusCheck);
      document.removeEventListener('visibilitychange', onVisibilityCheck);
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

  const openMediaPlayer = async (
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
    setPermissionNotice('');
    setPlayTrailerInitial(Boolean(opts.trailer));
    setPlayStartFromBeginning(Boolean(opts.startFromBeginning));
    setPlayingMedia(item);
    setPlayingTicket(null);
    setPlayingTicketLoading(Boolean(authToken));
    const ticket = await fetchStreamTicket(item.id);
    setPlayingTicket(ticket);
    setPlayingTicketLoading(false);
  };

  const openMediaDetail = (item: MediaItem, seasonNumber?: number) => {
    setActiveCollectionId(null);
    setDetailContext({
      mediaId: item.id,
      seasonNumber:
        seasonNumber ?? (isSeriesMediaItem(item) ? item.seasonNumber || 1 : undefined),
    });
    if (activeTab !== 'home') {
      setActiveTab('home');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStopPlayer = (stoppedMedia: MediaItem) => {
    if (watchParty) {
      leaveWatchParty();
    }
    setPlayingMedia(null);
    setPlayingTicket(null);
    setPlayingTicketLoading(false);
    setPlayTrailerInitial(false);
    setPlayStartFromBeginning(false);
    setActiveCollectionId(null);
    setDetailContext({
      mediaId: stoppedMedia.id,
      seasonNumber: isSeriesMediaItem(stoppedMedia) ? stoppedMedia.seasonNumber || 1 : undefined,
    });
    if (activeTab !== 'home') {
      setActiveTab('home');
    }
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
    setLibraryShuffleSeed(createRandomShuffleSeed());
    persistAuthToken(token);
    setActiveProgressAccountId(user.id);
    const nextProf = getActiveProfileId(user.id);
    setActiveProfileIdState(nextProf);
    setProgressMap(getProgressMap(nextProf, user.id));
    setWatchlist(getWatchlist(nextProf, user.id));
    setFavorites(getFavorites(nextProf, user.id));
    setAuthModalOpen(false);
    clearAuthQueryParamsFromUrl();
    setPartyUserName(user.displayName);
    const { profilesCount } = await loadInitialData(token);
    if (wasBlocked && profilesCount > 1) {
      setSplashOpen(true);
    }
  };

  const handleLogout = async () => {
    if (watchParty) {
      leaveWatchParty();
    }
    await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' }).catch(() => {});
    persistAuthToken(null);
    setActiveProgressAccountId(null);
    setActiveProfileIdState('default');
    setProgressMap({});
    setWatchlist([]);
    setFavorites([]);
    setFamilyProfiles([]);
    setPlayingMedia(null);
    setPlayingTicket(null);
    setPlayingTicketLoading(false);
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
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      fetch('/api/watch-party/leave', {
        method: 'POST',
        headers,
        keepalive: true,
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

  const provenanceOptions = useMemo(() => {
    if (!isAdmin) return [];
    const counts = new Map<string, number>();
    for (const item of allSearchableMedia) {
      const label = getProvenanceLabel(item);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allSearchableMedia, isAdmin]);

  const isSeriesLibraryView =
    selectedCategory === 'Séries' ||
    selectedShelf?.category === 'Séries' ||
    selectedShelf?.filterKind === 'recent-series' ||
    selectedShelf?.filterKind === 'recent-seasons';

  const filteredCatalog = useMemo(() => {
    const normalize = (value?: string | number | null) =>
      String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

    const tokens = normalize(searchQuery).trim().split(/\s+/).filter(Boolean);

    return allSearchableMedia.filter((item) => {
      const isSeries = isSeriesMediaItem(item);
      const catOk =
        selectedCategory === 'Tous' ||
        (selectedCategory === 'Favoris'
          ? isMediaInFavorites(favorites, item, isSeries)
          : selectedCategory === 'Hors-ligne (App)'
            ? vaultIdSet.has(item.id)
            : selectedCategory === 'Films & Médias'
              ? !isSeries
              : selectedCategory === 'Séries'
                ? isSeries
                : !isSeries && item.category === selectedCategory);
      if (!catOk) return false;
      if (selectedShelf) {
        if (
          selectedShelf.filterKind === 'recent-films' ||
          selectedShelf.filterKind === 'recent-series' ||
          selectedShelf.filterKind === 'recent-seasons' ||
          selectedShelf.filterKind === 'all-series'
        ) {
          if (!selectedShelf.itemIds?.includes(item.id)) return false;
        } else {
          const isSeries = isSeriesMediaItem(item);
          const itemCat = isSeries ? 'Séries' : item.category || 'Film';
          if (itemCat !== selectedShelf.category) return false;
          if (getPrimaryShelfGenre(item) !== selectedShelf.genre) return false;
        }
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
      if (
        isAdmin &&
        !isSeriesLibraryView &&
        selectedProvenance !== 'Toutes' &&
        getProvenanceLabel(item) !== selectedProvenance
      ) {
        return false;
      }
      if (tokens.length === 0) return true;
      const haystack = normalize(
        [
          item.title,
          item.subtitle,
          item.description,
          item.category,
          ...(isAdmin
            ? [
                getMediaFolderBreadcrumb(item),
                item.sourcePath,
                item.sourceLabel,
                getProvenanceLabel(item),
              ]
            : []),
          item.mediaKind,
          item.year,
          item.codec,
          item.resolution,
          item.filename,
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
    favorites,
    isAdmin,
    isSeriesLibraryView,
    searchQuery,
    selectedCategory,
    selectedShelf,
    selectedYear,
    selectedActor,
    selectedProvenance,
  ]);

  const filteredDisplayGroups = useMemo(() => {
    if (selectedShelf?.filterKind === 'recent-seasons' && !searchQuery.trim()) {
      const visibleIds = new Set(filteredCatalog.map((item) => item.id));
      const seasonGroups: Array<{
        item: MediaItem;
        isGroupedSeries: boolean;
        episodeCount: number;
        seasonCount: number;
        seasonNumber?: number;
      }> = [];
      for (const entry of selectedShelf.entries) {
        const sKey = normalizeSeriesKey(
          entry.item.seriesName || extractSeriesBaseName(entry.item)
        );
        const sNum = entry.seasonNumber || entry.item.seasonNumber || 1;
        const matchingVisible = filteredCatalog.some((ep) => {
          if (!visibleIds.has(ep.id)) return false;
          const epKey = normalizeSeriesKey(ep.seriesName || extractSeriesBaseName(ep));
          const epSeason =
            typeof ep.seasonNumber === 'number' && ep.seasonNumber > 0
              ? Math.trunc(ep.seasonNumber)
              : 1;
          return (sKey ? epKey === sKey : ep.id === entry.item.id) && epSeason === sNum;
        });
        if (!matchingVisible) continue;
        seasonGroups.push({
          item: entry.item,
          isGroupedSeries: true,
          episodeCount: entry.seasonEpisodeCount || 1,
          seasonCount: 1,
          seasonNumber: entry.seasonNumber,
        });
      }
      return seasonGroups;
    }

    const grouped = groupCatalogSeriesForDisplay(filteredCatalog, progressMap);
    if (selectedShelf && !searchQuery.trim()) {
      const orderById = new Map<string, number>();
      const orderBySeries = new Map<string, number>();
      const shelfYearBySeries = new Map<string, number>();
      selectedShelf.entries.forEach((entry, idx) => {
        orderById.set(entry.item.id, idx);
        const sKey = normalizeSeriesKey(
          entry.item.seriesName || extractSeriesBaseName(entry.item)
        );
        if (sKey && !orderBySeries.has(sKey)) {
          orderBySeries.set(sKey, idx);
          if (entry.item.year) shelfYearBySeries.set(sKey, entry.item.year);
        }
      });
      const ordered = [...grouped]
        .map((group) => {
          if (selectedShelf.filterKind !== 'recent-series' || !group.isGroupedSeries) {
            return group;
          }
          const sKey = normalizeSeriesKey(
            group.item.seriesName || extractSeriesBaseName(group.item)
          );
          const shelfYear = sKey ? shelfYearBySeries.get(sKey) : undefined;
          if (shelfYear && group.item.year !== shelfYear) {
            return { ...group, item: { ...group.item, year: shelfYear } };
          }
          return group;
        })
        .sort((a, b) => {
          const sKeyA = normalizeSeriesKey(
            a.item.seriesName || extractSeriesBaseName(a.item)
          );
          const sKeyB = normalizeSeriesKey(
            b.item.seriesName || extractSeriesBaseName(b.item)
          );
          const idxA =
            orderById.get(a.item.id) ??
            (sKeyA ? orderBySeries.get(sKeyA) : undefined) ??
            Number.MAX_SAFE_INTEGER;
          const idxB =
            orderById.get(b.item.id) ??
            (sKeyB ? orderBySeries.get(sKeyB) : undefined) ??
            Number.MAX_SAFE_INTEGER;
          if (idxA !== idxB) return idxA - idxB;
          return Date.parse(b.item.createdAt || '') - Date.parse(a.item.createdAt || '');
        });
      if (selectedShelf.filterKind === 'all-series') {
        return seededShuffleArray(
          ordered,
          getShelfShuffleSeed(libraryShuffleSeed, selectedShelf.id)
        );
      }
      return ordered;
    }
    if (selectedCategory === 'Séries' && !searchQuery.trim()) {
      const canonical = [...grouped].sort((a, b) =>
        (a.item.seriesName || a.item.title).localeCompare(
          b.item.seriesName || b.item.title,
          'fr',
          { sensitivity: 'base' }
        )
      );
      return seededShuffleArray(
        canonical,
        getShelfShuffleSeed(libraryShuffleSeed, 'category::series')
      );
    }
    return grouped;
  }, [
    filteredCatalog,
    libraryShuffleSeed,
    progressMap,
    searchQuery,
    selectedCategory,
    selectedShelf,
  ]);

  useEffect(() => {
    if (filteredDisplayGroups.length === 0) return;
    const urls = filteredDisplayGroups
      .map((group) => getFastCoverUrl(group.item.posterUrl || group.item.backdropUrl, 'thumb'))
      .filter(Boolean);
    if (urls.length > 0) {
      warmCoverUrls(urls, 48);
    }
  }, [filteredDisplayGroups]);

  const mediaCollections = useMemo(
    () => buildMediaCollections(catalog, progressMap),
    [catalog, progressMap]
  );

  const featuredItem = catalog[0] || null;
  const activeDetailMedia = useMemo(() => {
    if (!detailContext) return null;
    return (
      catalog.find((item) => item.id === detailContext.mediaId) ||
      vaultEntries.find((entry) => entry.mediaId === detailContext.mediaId)?.media ||
      null
    );
  }, [catalog, vaultEntries, detailContext]);
  const activeDetailCollection = useMemo(() => {
    if (!activeDetailMedia || isSeriesMediaItem(activeDetailMedia)) return null;
    return findCollectionForMedia(mediaCollections, activeDetailMedia);
  }, [activeDetailMedia, mediaCollections]);
  const activeCollection = useMemo(() => {
    if (!activeCollectionId) return null;
    return mediaCollections.find((c) => c.id === activeCollectionId) || null;
  }, [activeCollectionId, mediaCollections]);
  const installedClientInfo = getInstalledClientAppInfo({ appMode });
  const installedClientVersion = installedClientInfo.installedClientVersion;
  const hasAvailableUpdate = useMemo(() => {
    if (!updateStatus) return false;
    if (installedClientVersion) {
      return Boolean(
        updateStatus.latestVersion &&
          compareSemverClient(updateStatus.latestVersion, installedClientVersion) > 0
      );
    }
    return Boolean(updateStatus.hasUpdate);
  }, [updateStatus, installedClientVersion]);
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
          : 'Serveur créé par MB';

  const renderAppShell = () => {
  if (appMode === 'tv') {
    return (
      <>
        {isBlockedByAuthGate ? (
          <div className="min-h-[100dvh] bg-[#090B10] text-[#F4F5F7] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 flex items-center justify-center">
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
            progressMap={progressMap}
            watchlist={watchlist}
            updateStatus={updateStatus}
            activeAccountId={authState.user?.id}
            activeProfileId={activeProfileId}
            activeProfile={activeProfile}
            authToken={authToken}
            isAdmin={isAdmin}
            disableHistory={Boolean(privacy?.disableHistory)}
            shuffleSeed={launchShuffleSeed}
            onReshuffleFeatured={() => setLaunchShuffleSeed(createRandomShuffleSeed())}
            onOpenUpdates={() => setUpdateModalOpen(true)}
            onSwitchProfile={() => setSplashOpen(true)}
            onProgressUpdated={(entry) => {
              const nextMap = { ...progressMap, [entry.mediaId]: entry };
              setProgressMap(nextMap);
              const mediaItem = catalog.find((m) => m.id === entry.mediaId);
              if (
                entry.watched ||
                isWatchEntryCompleted(entry, mediaItem?.durationSec || entry.durationSec)
              ) {
                pruneCompletedFromWatchlist(entry.mediaId, nextMap);
              }
            }}
            onToggleWatched={handleToggleWatched}
            onToggleWatchlist={handleToggleWatchlist}
            onExitTvMode={() => {
              setAppMode('standard');
              if (window.location.search.includes('mode=tv')) {
                window.history.replaceState({}, '', '/');
              }
            }}
            renderAdminView={() => (
              <DeferredNetworkPrivacyView
                authState={authState}
                authChecked={authChecked}
                catalog={catalog}
                network={network}
                privacy={privacy}
                updateStatus={updateStatus}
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
        <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col pb-[env(safe-area-inset-bottom)]">
          <header className="bg-[#090B10]/90 border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
            <div className="w-full max-w-none pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4">
              <PlayOnWordmark size="sm" suffix="CONFIGURATION HÔTE" />
              <span className="text-xs font-mono text-[#FDBA74]">Étape obligatoire</span>
            </div>
          </header>
          <main className="flex-1 flex items-center justify-center pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] py-8">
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
      <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col pb-[env(safe-area-inset-bottom)]">
        <header className="sticky top-0 z-30 bg-[#090B10]/90 backdrop-blur-xl border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
          <div className="w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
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
                    : `PlayOn v${updateStatus?.currentVersion || '1.1.83'} à jour`
                }
                className={`relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  updateStatus?.hasUpdate
                    ? 'bg-[#FB923C]/15 border border-[#FB923C]/45 shadow-[0_0_18px_-3px_rgba(251,146,60,0.6)]'
                    : 'hover:bg-white/[0.06]'
                }`}
              >
                <PlayOnUpdateIcon
                  className="w-5 h-5"
                  highlighted={Boolean(updateStatus?.hasUpdate)}
                />
                {updateStatus?.hasUpdate && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full playon-gradient-bg" />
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

        <main className="flex-1 w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 py-5 sm:py-8 space-y-8 sm:space-y-10">
          <DeferredNetworkPrivacyView
            authState={authState}
            authChecked={authChecked}
            catalog={catalog}
            network={network}
            privacy={privacy}
            updateStatus={updateStatus}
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
            ).slice(0, 30);
            return (
              <>
                <section className="playon-surface rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-semibold text-[#F4F5F7] flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#FB923C]" />
                      <span>Films à l’affiche</span>
                    </h2>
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

                  {hostFeatured.length > 0 ? (
                    <div className="flex items-stretch gap-3.5 overflow-x-auto pb-1 playon-no-scrollbar">
                      {hostFeatured.map((m) => {
                        const mWatched = isWatchEntryCompleted(progressMap[m.id], m.durationSec);
                        return (
                          <div
                            key={`host-feat-${m.id}`}
                            className="w-28 sm:w-32 shrink-0 text-left space-y-1.5 group relative"
                          >
                            <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-[#171C28] border border-white/10 group-hover:border-[#FB923C]/60">
                              <button
                                type="button"
                                onClick={() => setEditingMedia(m)}
                                className="block w-full h-full cursor-pointer"
                              >
                                {m.posterUrl || m.backdropUrl ? (
                                  <img
                                    src={getFastCoverUrl(m.posterUrl || m.backdropUrl, 'thumb')}
                                    alt={m.title}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    decoding="async"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center p-2">
                                    <Film className="w-6 h-6 text-[#FB923C]" />
                                  </div>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleWatched(m, false);
                                }}
                                aria-label={
                                  mWatched
                                    ? `Vu : marquer ${m.title} comme non vu`
                                    : `Non vu : marquer ${m.title} comme vu`
                                }
                                title={
                                  mWatched
                                    ? 'Vu · cliquer pour marquer non vu'
                                    : 'Non vu · cliquer pour marquer comme vu'
                                }
                                className={`absolute top-1.5 right-1.5 z-20 w-7 h-7 rounded-full inline-flex items-center justify-center border-2 transition-transform active:scale-95 cursor-pointer ${
                                  mWatched
                                    ? 'bg-[#22C55E] border-white text-white shadow-[0_3px_12px_rgba(34,197,94,0.85)]'
                                    : 'bg-[#EF4444] border-white text-white shadow-[0_3px_12px_rgba(239,68,68,0.85)]'
                                }`}
                              >
                                {mWatched ? (
                                  <Check className="w-3.5 h-3.5 stroke-[3.25]" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5 stroke-[2.5]" />
                                )}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setEditingMedia(m)}
                              className="block w-full text-left cursor-pointer"
                            >
                              <p className="text-xs font-semibold text-[#F4F5F7] truncate group-hover:text-[#FB923C]">
                                {m.title}
                              </p>
                              <p className="text-[11px] text-[#9AA3B2] truncate tabular-nums">
                                {[m.category, m.year ? String(m.year) : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-[#9AA3B2]">
                      Aucun film sorti en {new Date().getFullYear()} au cours des 3 dernières semaines pour le moment.
                    </p>
                  )}
                </section>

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
                    <div className="flex items-center gap-2">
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
                    {catalog.map((item) => {
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#090B10]/65 hover:bg-[#171C28]/45 transition-colors"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-medium text-[#F4F5F7] truncate">{item.title}</p>
                            <p className="text-xs text-[#9AA3B2] truncate font-mono tabular-nums">
                              {[
                                item.category,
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
                </section>
              </>
            );
          })()}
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
          onToggleWatched={handleToggleWatched}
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
    <div className="min-h-[100dvh] overflow-x-clip bg-[#090B10] text-[#F4F5F7] flex flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
      {/* Top Bar: Modern 3-Zone PlayOn Cinema Header */}
      <header className="sticky top-0 z-30 bg-[#090B10]/90 backdrop-blur-xl border-b border-white/[0.06] pt-[env(safe-area-inset-top)]">
        <div className="w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 h-12 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-4 md:gap-6 lg:gap-8 min-w-0">
            <button
              type="button"
              onClick={() => {
                setDetailContext(null);
                setActiveCollectionId(null);
                setSelectedShelf(null);
                setSelectedCategory('Tous');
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
                  ...(clientPermissions.canSeeDiscover ? ([['discover', 'Apps']] as Array<[AppTab, string]>) : []),
                  ['network', 'Admin'],
                ] as Array<[AppTab, string]>
              ).map(([tab, label]) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      if (tab === 'home') {
                        setDetailContext(null);
                        setActiveCollectionId(null);
                        setSelectedShelf(null);
                        setSelectedCategory('Tous');
                      }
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

            <button
              type="button"
              onClick={() => setUpdateModalOpen(true)}
              aria-label="Mises à jour PlayOn"
              title={
                hasAvailableUpdate
                  ? `Nouvelle mise à jour disponible : v${updateStatus?.latestVersion || ''}`
                  : installedClientVersion
                    ? `PlayOn v${installedClientVersion} à jour`
                    : `PlayOn v${updateStatus?.currentVersion || '1.1.83'} à jour`
              }
              className={`relative min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                hasAvailableUpdate
                  ? 'bg-[#FB923C]/15 border border-[#FB923C]/45 shadow-[0_0_18px_-3px_rgba(251,146,60,0.6)]'
                  : 'hover:bg-white/[0.06]'
              }`}
            >
              <PlayOnUpdateIcon
                className="w-5 h-5"
                highlighted={hasAvailableUpdate}
              />
              {hasAvailableUpdate && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full playon-gradient-bg" />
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

      <main className="flex-1 w-full max-w-none pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 py-4 sm:py-6 md:py-8 space-y-6 sm:space-y-8">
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
            {activeTab === 'home' && activeCollection ? (
              <CollectionDetailView
                collection={activeCollection}
                progressMap={progressMap}
                watchlist={watchlist}
                favorites={favorites}
                disableHistory={effectiveDisableHistory}
                isAdmin={isAdmin}
                onBack={() => setActiveCollectionId(null)}
                onPlay={(item, opts) => openMediaPlayer(item, opts)}
                onSelectMedia={(item, seasonNum) => openMediaDetail(item, seasonNum)}
                onEditMedia={(item) => setEditingMedia(item)}
                onToggleWatched={handleToggleWatched}
                onToggleWatchlist={handleToggleWatchlist}
                onToggleFavorite={handleToggleFavorite}
              />
            ) : activeTab === 'home' && activeDetailMedia ? (
              <MediaDetailView
                media={activeDetailMedia}
                initialSeasonNumber={detailContext?.seasonNumber}
                catalog={catalog}
                vaultIdSet={vaultIdSet}
                downloadingIds={downloadingIds}
                progressMap={progressMap}
                watchlist={watchlist}
                favorites={favorites}
                disableHistory={effectiveDisableHistory}
                allowOfflineDownloads={effectiveAllowOffline}
                canCastTv={clientPermissions.canCastTv}
                isAdmin={isAdmin}
                collection={activeDetailCollection}
                onOpenCollection={(colId) => {
                  setDetailContext(null);
                  setActiveCollectionId(colId);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                onBack={() => setDetailContext(null)}
                onPlay={(item, opts) => openMediaPlayer(item, opts)}
                onSelectMedia={(item, seasonNum) => openMediaDetail(item, seasonNum)}
                onSaveToVault={handleSaveToVault}
                onRemoveFromVault={handleRemoveFromVault}
                onEditMedia={(item) => setEditingMedia(item)}
                onToggleWatched={handleToggleWatched}
                onToggleWatchlist={handleToggleWatchlist}
                onToggleFavorite={handleToggleFavorite}
                onOpenCast={
                  clientPermissions.canCastTv ? () => setActiveTab('cast') : undefined
                }
              />
            ) : activeTab === 'home' ? (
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
                    {/* Top Library Search Bar (All Media) + Unified Year / Actor Selectors (No category dropdown/tabs in Bibliotheque) */}
                    <section className="space-y-3 border-b border-white/[0.07] pb-3.5">
                      <div className="rounded-2xl bg-[#11151E] border border-white/[0.09] p-3 sm:p-3.5">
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
                              placeholder={
                                isAdmin
                                  ? 'Rechercher dans tous les médias (titre, film, série, acteur, année, dossier...)'
                                  : 'Rechercher dans tous les médias (titre, film, série, acteur, année...)'
                              }
                              aria-label="Rechercher dans tout le répertoire média"
                              className="w-full pl-10 pr-16 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs sm:text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]/75 transition-colors min-h-[42px]"
                            />
                            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                              {searchQuery.trim() && (
                                <span className="text-[11px] font-mono tabular-nums text-[#FDBA74]">
                                  {filteredDisplayGroups.length}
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

                          <div className="grid grid-cols-2 md:flex md:items-center gap-2 shrink-0">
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
                              Boolean(selectedShelf) ||
                              selectedCategory !== 'Tous' ||
                              selectedYear !== 'Toutes' ||
                              selectedActor !== 'Tous' ||
                              (isAdmin && !isSeriesLibraryView && selectedProvenance !== 'Toutes')) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setSelectedCategory('Tous');
                                  setSelectedShelf(null);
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
                    </section>

                    {(Boolean(searchQuery.trim()) ||
                      Boolean(selectedShelf) ||
                      selectedCategory !== 'Tous' ||
                      selectedYear !== 'Toutes' ||
                      selectedActor !== 'Tous' ||
                      (isAdmin && !isSeriesLibraryView && selectedProvenance !== 'Toutes')) ? (
                      <>
                        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.07] pb-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setSelectedCategory('Tous');
                                  setSelectedShelf(null);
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
                                {selectedShelf
                                  ? selectedShelf.title
                                  : selectedCategory !== 'Tous'
                                    ? selectedCategory
                                    : searchQuery.trim()
                                      ? 'Résultats de recherche'
                                      : 'Bibliothèque filtrée'}
                              </h2>
                            </div>
                          </div>

                          {isAdmin && !isSeriesLibraryView && provenanceOptions.length > 1 && (
                            <div className="flex flex-wrap items-center gap-2">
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
                            </div>
                          )}
                        </section>

                        {filteredDisplayGroups.length === 0 ? (
                          <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-10 text-center space-y-3">
                            <Film className="w-8 h-8 text-[#FB923C] mx-auto" />
                            <p className="text-base font-semibold text-[#F4F5F7]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Aucun média téléchargé dans le coffre hors-ligne'
                                : selectedCategory === 'Favoris'
                                  ? 'Aucun média dans votre dossier Favoris'
                                  : 'Aucun média trouvé pour cette recherche'}
                            </p>
                            <p className="text-xs text-[#9AA3B2]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Cliquez sur « Coffre App » pour enregistrer un média localement.'
                                : selectedCategory === 'Favoris'
                                  ? 'Survolez une pochette et cliquez sur l’icône cœur pour l’ajouter aux Favoris.'
                                  : 'Essayez un autre mot-clé (film, série, documentaire, musique) ou réinitialisez le filtre.'}
                            </p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[1800px]:grid-cols-8 gap-4 sm:gap-5">
                            {filteredDisplayGroups.map((group, idx) => {
                              const item = group.item;
                              const isGroupedSeries = group.isGroupedSeries;
                              const groupSeasonNumber =
                                'seasonNumber' in group && typeof group.seasonNumber === 'number'
                                  ? group.seasonNumber
                                  : undefined;
                              const matchedSeasonEntry =
                                selectedShelf?.filterKind === 'recent-seasons'
                                  ? selectedShelf.entries.find(
                                      (e) =>
                                        (e.item.id === item.id ||
                                          normalizeSeriesKey(
                                            e.item.seriesName || extractSeriesBaseName(e.item)
                                          ) ===
                                            normalizeSeriesKey(
                                              item.seriesName || extractSeriesBaseName(item)
                                            )) &&
                                        (!groupSeasonNumber || e.seasonNumber === groupSeasonNumber)
                                    )
                                  : undefined;
                              const inVault = vaultIdSet.has(item.id);
                              const dlProgress = downloadingIds[item.id];
                              const isWatched = isGroupedSeries
                                ? isSeriesItemWatched(catalog, item, progressMap)
                                : isWatchEntryCompleted(progressMap[item.id], item.durationSec);

                              return (
                                <div
                                  key={`lib-filtered-${isGroupedSeries ? `series-${item.seriesName || item.id}-${groupSeasonNumber || 'all'}` : item.id}`}
                                  className="flex flex-col space-y-1.5"
                                >
                                  <MediaPosterCard
                                    item={matchedSeasonEntry?.item || item}
                                    fluidWidth
                                    inVault={inVault}
                                    savedSec={
                                      effectiveDisableHistory ? 0 : progressMap[item.id]?.positionSec || 0
                                    }
                                    durationSec={progressMap[item.id]?.durationSec || 0}
                                    isWatched={isWatched}
                                    inWatchlist={isMediaInWatchlist(watchlist, item, isGroupedSeries)}
                                    isFavorite={isMediaInFavorites(favorites, item, isGroupedSeries)}
                                    priority={idx < 12}
                                    seriesGroup={isGroupedSeries ? group : undefined}
                                    seasonSpotlight={
                                      matchedSeasonEntry?.seasonNumber
                                        ? {
                                            seasonNumber: matchedSeasonEntry.seasonNumber,
                                            episodeCount:
                                              matchedSeasonEntry.seasonEpisodeCount ||
                                              group.episodeCount ||
                                              1,
                                          }
                                        : undefined
                                    }
                                    onClick={() =>
                                      openMediaDetail(
                                        matchedSeasonEntry?.item || item,
                                        matchedSeasonEntry?.seasonNumber
                                      )
                                    }
                                    onToggleWatched={() =>
                                      handleToggleWatched(item, isGroupedSeries)
                                    }
                                    onToggleWatchlist={() =>
                                      handleToggleWatchlist(item, isGroupedSeries)
                                    }
                                    onToggleFavorite={() =>
                                      handleToggleFavorite(item, isGroupedSeries)
                                    }
                                  />

                                  {!isGroupedSeries && (isAdmin || inVault || effectiveAllowOffline) && (
                                    <div className="flex items-center gap-1.5 px-0.5">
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
                                </div>
                              );
                            })}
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
                        watchlist={watchlist}
                        favorites={favorites}
                        followedContentKeys={followedContentKeys}
                        notifications={libraryNotifications}
                        notificationError={notificationError}
                        notificationBanner={notificationPromptState}
                        onToggleFollow={handleToggleContentFollow}
                        onMarkNotificationsRead={handleMarkNotificationsRead}
                        onDismissNotification={handleDismissNotification}
                        onNotificationAction={handleNotificationPermissionAction}
                        onDismissNotificationBanner={() => setNotificationPromptState(null)}
                        onOpenNotification={(mediaId) => {
                          const item = catalog.find((entry) => entry.id === mediaId);
                          if (item) openMediaDetail(item);
                        }}
                        onToggleWatched={handleToggleWatched}
                        onToggleWatchlist={handleToggleWatchlist}
                        onToggleFavorite={handleToggleFavorite}
                        activeProfileName={activeProfile?.name}
                        shuffleSeed={libraryShuffleSeed}
                        onReshuffleFeatured={() => setLaunchShuffleSeed(createRandomShuffleSeed())}
                        onPlay={(item, trailer) => openMediaPlayer(item, Boolean(trailer))}
                        onOpenDetail={(item, seasonNumber) => openMediaDetail(item, seasonNumber)}
                        onOpenFavoritesFolder={() => {
                          setDetailContext(null);
                          setActiveCollectionId(null);
                          setSelectedShelf(null);
                          setSelectedCategory('Favoris');
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onOpenShelf={(shelf) => {
                          setDetailContext(null);
                          setActiveCollectionId(null);
                          setSelectedCategory('Tous');
                          if (
                            shelf.category === 'Séries' ||
                            shelf.filterKind === 'recent-series' ||
                            shelf.filterKind === 'recent-seasons'
                          ) {
                            setSelectedProvenance('Toutes');
                          }
                          setSelectedShelf(shelf);
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onOpenCategory={(cat) => {
                          setDetailContext(null);
                          setActiveCollectionId(null);
                          setSelectedShelf(null);
                          setSelectedCategory(cat);
                          if (cat === 'Séries') setSelectedProvenance('Toutes');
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
            ) : null}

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
          <DeferredNetworkPrivacyView
            authState={authState}
            authChecked={authChecked}
            catalog={catalog}
            network={network}
            privacy={privacy}
            updateStatus={updateStatus}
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
        className="md:hidden fixed inset-x-0 bottom-0 z-30 bg-[#090B10]/95 backdrop-blur-xl border-t border-white/[0.08] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] min-h-[52px] pt-0.5 pb-[max(0.25rem,env(safe-area-inset-bottom))] flex items-center justify-around"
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
                  setActiveCollectionId(null);
                  setSelectedShelf(null);
                  setSelectedCategory('Tous');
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
        activeAccountId={authState.user?.id}
        activeProfileId={activeProfileId}
        onProgressUpdated={(entry) => {
          const nextMap = { ...progressMap, [entry.mediaId]: entry };
          setProgressMap(nextMap);
          const mediaItem = catalog.find((m) => m.id === entry.mediaId);
          if (
            entry.watched ||
            isWatchEntryCompleted(entry, mediaItem?.durationSec || entry.durationSec)
          ) {
            pruneCompletedFromWatchlist(entry.mediaId, nextMap);
          }
        }}
        watchParty={watchParty}
        watchPartyUserName={partyUserName}
        onClose={() => {
          if (watchParty) {
            leaveWatchParty();
          }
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
        onClose={() => setFamilyModalOpen(false)}
        onSelectProfile={handleSelectProfile}
        onProfilesChanged={() => refreshFamilyProfiles()}
        onOpenAuthModal={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        onPlayMedia={(item) => openMediaPlayer(item, false)}
        onToggleWatched={handleToggleWatched}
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

  const syncWatchlistItems = async (nextItems: WatchlistEntry[]) => {
    saveWatchlist(nextItems, activeProfileId, authState.user?.id);
    setWatchlist(nextItems);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch('/api/watchlist', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        profileId: activeProfileId,
        items: nextItems,
      }),
    }).catch(() => {});
  };

  const pruneCompletedFromWatchlist = (
    mediaId: string,
    nextProgressMap: Record<string, WatchProgressEntry>
  ) => {
    const mediaItem = catalog.find((m) => m.id === mediaId);
    const pruned = removeWatchedFromWatchlist(
      watchlist,
      mediaId,
      mediaItem,
      nextProgressMap,
      catalog
    );
    if (pruned.length !== watchlist.length) {
      void syncWatchlistItems(pruned);
    }
  };

  const handleToggleWatchlist = async (item: MediaItem, isSeriesGroup = false) => {
    const currentlyInWatchlist = isMediaInWatchlist(watchlist, item, isSeriesGroup);
    const seriesKey = (item.seriesName || '').trim().toLowerCase();
    const useSeriesKey = Boolean((isSeriesGroup || item.category === 'Séries') && seriesKey);

    let nextList: WatchlistEntry[];
    if (currentlyInWatchlist) {
      nextList = watchlist.filter((entry) => {
        const entryKey = (entry.seriesName || '').trim().toLowerCase();
        if (useSeriesKey) {
          return entryKey ? entryKey !== seriesKey : entry.mediaId !== item.id;
        }
        return !(!entryKey && entry.mediaId === item.id);
      });
    } else {
      const entry: WatchlistEntry = {
        mediaId: item.id,
        seriesName: useSeriesKey ? item.seriesName : undefined,
        addedAt: Date.now(),
        title: useSeriesKey ? item.seriesName || item.title : item.title,
        posterUrl: item.posterUrl || item.backdropUrl,
        category: item.category,
        mediaKind: item.mediaKind,
      };
      nextList = [entry, ...watchlist];
    }

    saveWatchlist(nextList, activeProfileId, authState.user?.id);
    setWatchlist(nextList);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    try {
      const res = await fetch('/api/watchlist', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          profileId: activeProfileId,
          mediaId: item.id,
          isSeriesGroup: useSeriesKey,
          seriesName: useSeriesKey ? item.seriesName : undefined,
          inWatchlist: !currentlyInWatchlist,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { watchlist?: WatchlistEntry[] };
        if (Array.isArray(data.watchlist)) {
          saveWatchlist(data.watchlist, activeProfileId, authState.user?.id);
          setWatchlist(data.watchlist);
        }
      }
    } catch {
      // Local optimistic copy remains saved
    }
  };

  const handleToggleFavorite = async (item: MediaItem, isSeriesGroup = false) => {
    const currentlyInFavorites = isMediaInFavorites(favorites, item, isSeriesGroup);
    const seriesKey = (item.seriesName || '').trim().toLowerCase();
    const useSeriesKey = Boolean((isSeriesGroup || item.category === 'Séries') && seriesKey);

    let nextList: FavoriteEntry[];
    if (currentlyInFavorites) {
      nextList = favorites.filter((entry) => {
        const entryKey = (entry.seriesName || '').trim().toLowerCase();
        if (useSeriesKey) {
          return entryKey ? entryKey !== seriesKey : entry.mediaId !== item.id;
        }
        return !(!entryKey && entry.mediaId === item.id);
      });
    } else {
      const entry: FavoriteEntry = {
        mediaId: item.id,
        seriesName: useSeriesKey ? item.seriesName : undefined,
        addedAt: Date.now(),
        title: useSeriesKey ? item.seriesName || item.title : item.title,
        posterUrl: item.posterUrl || item.backdropUrl,
        category: item.category,
        mediaKind: item.mediaKind,
      };
      nextList = [entry, ...favorites];
    }

    saveFavorites(nextList, activeProfileId, authState.user?.id);
    setFavorites(nextList);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    try {
      const res = await fetch('/api/favorites', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          profileId: activeProfileId,
          mediaId: item.id,
          isSeriesGroup: useSeriesKey,
          seriesName: useSeriesKey ? item.seriesName : undefined,
          inFavorites: !currentlyInFavorites,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { favorites?: FavoriteEntry[] };
        if (Array.isArray(data.favorites)) {
          saveFavorites(data.favorites, activeProfileId, authState.user?.id);
          setFavorites(data.favorites);
        }
      }
    } catch {
      // Local optimistic copy remains saved
    }
  };

  const handleToggleWatched = async (
    item: MediaItem,
    isSeriesGroup = false,
    explicitWatched?: boolean
  ) => {
    const targets = isSeriesGroup ? getSeriesEpisodesForItem(catalog, item) : [item];
    const currentlyWatched = isSeriesGroup
      ? isSeriesItemWatched(catalog, item, progressMap)
      : isWatchEntryCompleted(progressMap[item.id], item.durationSec);
    const watched = explicitWatched ?? !currentlyWatched;
    const updates: Record<string, WatchProgressEntry> = {};

    for (const target of targets) {
      const entry = saveWatchProgress(
        target.id,
        watched ? target.durationSec : 0,
        false,
        target.durationSec,
        activeProfileId,
        target,
        authState.user?.id,
        watched
      );
      if (entry) updates[target.id] = entry;
    }
    const nextProgressMap = { ...progressMap, ...updates };
    setProgressMap(nextProgressMap);

    if (watched) {
      pruneCompletedFromWatchlist(item.id, nextProgressMap);
    }

    if (effectiveDisableHistory) return;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const responses = await Promise.all(
      targets.map((target) =>
        fetch('/api/progress', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            profileId: activeProfileId,
            mediaId: target.id,
            positionSec: watched ? target.durationSec : 0,
            durationSec: target.durationSec,
            watched,
          }),
        })
      )
    );
    if (responses.some((response) => !response.ok)) {
      setPermissionNotice('Impossible de synchroniser le statut vu avec le serveur.');
    }
  };

  const handleToggleContentFollow = async (item: MediaItem) => {
  const followKey = getContentFollowKey(item);
  if (!followKey) return;
  const enabled = !followedContentKeys.has(followKey);
  try {
    const followedKeys = await setContentFollow(authToken, activeProfileId, followKey, enabled);
    setFollowedContentKeys(new Set(followedKeys));
    setNotificationError('');
    if (enabled) {
      const pushResult = await ensurePushSubscription(authToken, activeProfileId);
      setNotificationPromptState(!pushResult.osEnabled && pushResult.hint ? pushResult : null);
    } else if (followedKeys.length === 0) {
      setNotificationPromptState(null);
    }
  } catch (error) {
    setNotificationError(
      error instanceof Error ? error.message : 'Impossible de modifier le suivi des nouveautés.'
    );
  }
  };

  const handleNotificationPermissionAction = async () => {
  try {
    const result = await triggerNotificationPermissionAction(authToken, activeProfileId);
    setNotificationPromptState(!result.osEnabled && result.hint ? result : null);
  } catch {
    // Keep existing prompt state
  }
  };

  const handleMarkNotificationsRead = async () => {
  try {
    const notifications = await markLibraryNotificationsRead(authToken, activeProfileId);
    setLibraryNotifications(notifications);
    setNotificationError('');
  } catch (error) {
    setNotificationError(
      error instanceof Error ? error.message : 'Impossible de marquer les notifications comme lues.'
    );
  }
  };

  const handleDismissNotification = async (notificationId: string, mediaName?: string) => {
  const normalizedTarget = (mediaName || '').trim().toLowerCase();
  const previous = libraryNotifications;
  setLibraryNotifications((prev) =>
    prev.filter((item) => {
      if (item.id === notificationId) return false;
      if (normalizedTarget && (item.mediaName || '').trim().toLowerCase() === normalizedTarget) {
        return false;
      }
      return true;
    })
  );
  try {
    const notifications = await dismissLibraryNotification(
      authToken,
      activeProfileId,
      notificationId,
      mediaName
    );
    setLibraryNotifications(notifications);
    setNotificationError('');
  } catch (error) {
    setLibraryNotifications(previous);
    setNotificationError(
      error instanceof Error ? error.message : 'Impossible de retirer la notification.'
    );
  }
  };

  return (
    <>
      <AnnouncementBanner authToken={authToken} />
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
