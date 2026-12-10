import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  Bookmark,
  Check,
  Download,
  Film,
  Folder,
  Home,
  Layers,
  Lock,
  LogOut,
  Music,
  Pencil,
  Play,
  Plus,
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
import { CastView, type CreateWatchPartyOptions } from './components/CastView';
import { CollectionDetailView, SagaPosterArt } from './components/CollectionDetailView';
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
  UserPlayerPreferences,
  WatchlistEntry,
  WatchPartyState,
  WatchProgressEntry,
} from './types/media';
import {
  clearAllWatchProgress,
  formatBytes,
  formatSeriesEpisodeLabel,
  getActiveProfileId,
  getActiveProgressAccountId,
  getClientDeviceMeta,
  getFastCoverUrl,
  getPlayerPreferences,
  getProgressMap,
  getSeriesEpisodesForItem,
  getUnsyncedLocalProgressEntries,
  getWatchlist,
  isMediaInWatchlist,
  isPlaybackAtCredits,
  isSeriesItemWatched,
  isWatchEntryCompleted,
  mergeServerPlayerPreferences,
  mergeServerProgressMap,
  normalizeSeriesLookupKey,
  pruneProgressMapToValidMedia,
  removeWatchProgress,
  removeWatchedFromWatchlist,
  resetPlayerPreferencesLocal,
  savePlayerPreferences,
  saveWatchlist,
  saveWatchProgress,
  setActiveProfileId as storeActiveProfileId,
  setActiveProgressAccountId,
} from './utils/format';
import {
  downloadMediaToVault,
  listVaultMedia,
  removeVaultMedia,
  type VaultEntryMeta,
} from './utils/offlineVault';
import {
  buildMediaCollections,
  createRandomShuffleSeed,
  findCollectionForMedia,
  getCurrentYearFeaturedSeriesGroups,
  getMediaFolderBreadcrumb,
  getMediaGenre,
  groupCatalogSeriesForDisplay,
  isCurrentYearFeaturedMovie,
  isCurrentYearFeaturedSeriesItem,
  seededShuffleArray,
  type DisplayMediaGroup,
  type MediaCollectionGroup,
} from './utils/mediaOrganization';

type AppTab = 'home' | 'discover' | 'cast' | 'network';
type FilterTab =
  | 'Tous'
  | 'À visionner'
  | 'Films à l’affiche'
  | 'Séries à l’affiche'
  | 'Sagas & Suites'
  | MediaCategory
  | 'Hors-ligne (App)';
type AppLaunchMode = 'standard' | 'host' | 'client' | 'tv';

const CATEGORY_TABS: FilterTab[] = [
  'Tous',
  'À visionner',
  'Films à l’affiche',
  'Séries à l’affiche',
  'Film',
  'Sagas & Suites',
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
    rawMode === 'tv' || pathname === '/tv'
      ? 'tv'
      : rawMode === 'host' || pathname === '/admin' || pathname === '/host'
        ? 'host'
        : rawMode === 'client' ||
            pathname === '/web' ||
            pathname === '/client' ||
            pathname === '/watch'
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
  const [selectedProvenance, setSelectedProvenance] = useState<string>('Toutes');
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const [visibleGridLimit, setVisibleGridLimit] = useState(60);
  const [hostCatalogLimit, setHostCatalogLimit] = useState(50);
  const [hostCatalogSearch, setHostCatalogSearch] = useState('');
  const [launchShuffleSeed, setLaunchShuffleSeed] = useState<number>(() =>
    createRandomShuffleSeed()
  );
  const catalogRevisionRef = useRef<number>(0);
  const catalogSyncedRef = useRef<boolean>(false);

  const focusHomeSearch = () => {
    setActiveTab('home');
    setDetailContext(null);
    setSelectedCollectionId(null);
    setSelectedCategory('Tous');
    setSelectedGenre('Tous');
    window.setTimeout(() => {
      homeSearchInputRef.current?.focus();
      homeSearchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
  };

  const [playingMedia, setPlayingMedia] = useState<MediaItem | null>(null);
  const [playingTicket, setPlayingTicket] = useState<string | null>(null);
  const [playingTicketLoading, setPlayingTicketLoading] = useState(false);
  const playRequestNonceRef = useRef<number>(0);
  const streamTicketCacheRef = useRef<Map<string, { ticket: string; expiresAt: number }>>(new Map());
  const [playTrailerInitial, setPlayTrailerInitial] = useState(false);
  const [playStartFromBeginning, setPlayStartFromBeginning] = useState(false);
  const [detailContext, setDetailContext] = useState<{
    mediaId: string;
    seasonNumber?: number;
  } | null>(null);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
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
  const progressMapRef = useRef<Record<string, WatchProgressEntry>>(progressMap);
  progressMapRef.current = progressMap;
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>(() =>
    getWatchlist(getActiveProfileId())
  );
  const watchlistRef = useRef<WatchlistEntry[]>(watchlist);
  watchlistRef.current = watchlist;
  const [playerPreferences, setPlayerPreferences] = useState<UserPlayerPreferences | null>(() =>
    getPlayerPreferences(getActiveProfileId())
  );
  const playerPrefsSyncTimerRef = useRef<number | null>(null);
  const pendingPlayerPrefsPatchRef = useRef<Partial<UserPlayerPreferences>>({});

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
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/updates/check${force ? '?force=1' : ''}`, {
        headers,
        cache: 'no-store',
      });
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

  const pushPendingLocalProgress = async (
    serverProgress: Record<string, WatchProgressEntry>,
    profileId: string,
    accountId: string,
    tokenOverride?: string | null,
    validMediaIds?: Set<string>
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const pending = getUnsyncedLocalProgressEntries(
      serverProgress,
      profileId,
      accountId,
      validMediaIds
    );
    if (pending.length === 0) return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    await Promise.all(
      pending.slice(0, 25).map((entry) =>
        fetch('/api/progress', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            profileId,
            mediaId: entry.mediaId,
            positionSec: Math.floor(entry.positionSec || 0),
            durationSec: Math.floor(entry.durationSec || 0),
            ...(typeof entry.watched === 'boolean' ? { watched: entry.watched } : {}),
          }),
        }).catch(() => null)
      )
    );
  };

  const refreshWatchlist = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const acctId = accountIdOverride || authState.user?.id || getActiveProgressAccountId();
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/watchlist?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers }
      );
      if (res.ok) {
        const data = (await res.json()) as { items?: WatchlistEntry[] };
        const serverItems = Array.isArray(data.items) ? data.items : [];
        saveWatchlist(serverItems, profileId, acctId);
        setWatchlist(serverItems);
        return;
      }
    } catch {
      // Fallback local
    }
    setWatchlist(getWatchlist(profileId, acctId));
  };

  const refreshProgress = async (
    profileId = activeProfileId,
    tokenOverride?: string | null,
    accountIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const acctId = accountIdOverride || authState.user?.id || getActiveProgressAccountId();
    const headers: Record<string, string> = {};
    if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
    try {
      const res = await fetch(
        `/api/progress?profileId=${encodeURIComponent(profileId || 'default')}`,
        { headers }
      );
      if (res.ok) {
        const data = (await res.json()) as { progress: Record<string, WatchProgressEntry> };
        const serverProgress = data.progress || {};
        const validIds = catalogSyncedRef.current
          ? new Set(catalogRef.current.map((m) => m.id))
          : undefined;
        const merged = mergeServerProgressMap(serverProgress, profileId, acctId, validIds);
        progressMapRef.current = merged;
        setProgressMap(merged);
        void pushPendingLocalProgress(serverProgress, profileId, acctId, activeTok, validIds);
        return;
      }
    } catch {
      // Fallback local
    }
    setProgressMap(getProgressMap(profileId, acctId));
  };

  const pushPlayerPreferencesPatch = useCallback(
    async (
      patch: Partial<UserPlayerPreferences> | { reset: true },
      profileId = activeProfileId,
      tokenOverride?: string | null
    ) => {
      const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
      try {
        const res = await fetch('/api/preferences/player', {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            profileId: profileId || 'default',
            ...patch,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { preferences?: UserPlayerPreferences | null };
          const acctId = authState.user?.id || getActiveProgressAccountId();
          if (data.preferences) {
            savePlayerPreferences(data.preferences, profileId, acctId);
            setPlayerPreferences(data.preferences);
          } else if ('reset' in patch && patch.reset) {
            resetPlayerPreferencesLocal(profileId, acctId);
            setPlayerPreferences(null);
          }
        }
      } catch {
        // Offline / retry later
      }
    },
    [activeProfileId, authState.user?.id, authToken]
  );

  const refreshPlayerPreferences = useCallback(
    async (
      profileId = activeProfileId,
      tokenOverride?: string | null,
      accountIdOverride?: string
    ) => {
      const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
      const acctId = accountIdOverride || authState.user?.id || getActiveProgressAccountId();
      const headers: Record<string, string> = {};
      if (activeTok) headers.Authorization = `Bearer ${activeTok}`;
      try {
        const res = await fetch(
          `/api/preferences/player?profileId=${encodeURIComponent(profileId || 'default')}`,
          { headers }
        );
        if (res.ok) {
          const data = (await res.json()) as { preferences?: UserPlayerPreferences | null };
          const { merged, localIsNewer } = mergeServerPlayerPreferences(
            data.preferences,
            profileId,
            acctId
          );
          setPlayerPreferences(merged);
          if (localIsNewer && merged) {
            void pushPlayerPreferencesPatch(merged, profileId, activeTok);
          }
          return;
        }
      } catch {
        // Fallback local
      }
      setPlayerPreferences(getPlayerPreferences(profileId, acctId));
    },
    [activeProfileId, authState.user?.id, authToken, pushPlayerPreferencesPatch]
  );

  const handleUpdatePlayerPreferences = useCallback(
    (patch: Partial<UserPlayerPreferences>, immediate = true) => {
      const acctId = authState.user?.id || getActiveProgressAccountId();
      const saved = savePlayerPreferences(patch, activeProfileId, acctId);
      setPlayerPreferences(saved);

      pendingPlayerPrefsPatchRef.current = {
        ...pendingPlayerPrefsPatchRef.current,
        ...patch,
        audioTrackByMediaId:
          patch.audioTrackByMediaId || pendingPlayerPrefsPatchRef.current.audioTrackByMediaId
            ? {
                ...(pendingPlayerPrefsPatchRef.current.audioTrackByMediaId || {}),
                ...(patch.audioTrackByMediaId || {}),
              }
            : undefined,
        audioTrackBySeries:
          patch.audioTrackBySeries || pendingPlayerPrefsPatchRef.current.audioTrackBySeries
            ? {
                ...(pendingPlayerPrefsPatchRef.current.audioTrackBySeries || {}),
                ...(patch.audioTrackBySeries || {}),
              }
            : undefined,
      };

      if (playerPrefsSyncTimerRef.current !== null) {
        window.clearTimeout(playerPrefsSyncTimerRef.current);
        playerPrefsSyncTimerRef.current = null;
      }

      if (immediate) {
        const flushPatch = pendingPlayerPrefsPatchRef.current;
        pendingPlayerPrefsPatchRef.current = {};
        void pushPlayerPreferencesPatch(flushPatch, activeProfileId, authToken);
      } else {
        playerPrefsSyncTimerRef.current = window.setTimeout(() => {
          playerPrefsSyncTimerRef.current = null;
          const flushPatch = pendingPlayerPrefsPatchRef.current;
          pendingPlayerPrefsPatchRef.current = {};
          void pushPlayerPreferencesPatch(flushPatch, activeProfileId, authToken);
        }, 350);
      }
    },
    [activeProfileId, authState.user?.id, authToken, pushPlayerPreferencesPatch]
  );

  const handleResetPlayerPreferences = useCallback(() => {
    const acctId = authState.user?.id || getActiveProgressAccountId();
    if (playerPrefsSyncTimerRef.current !== null) {
      window.clearTimeout(playerPrefsSyncTimerRef.current);
      playerPrefsSyncTimerRef.current = null;
    }
    pendingPlayerPrefsPatchRef.current = {};
    resetPlayerPreferencesLocal(activeProfileId, acctId);
    setPlayerPreferences(null);
    void pushPlayerPreferencesPatch({ reset: true }, activeProfileId, authToken);
  }, [activeProfileId, authState.user?.id, authToken, pushPlayerPreferencesPatch]);

  const handleSelectProfile = async (profile: FamilyProfile) => {
    const acctId = authState.user?.id || getActiveProgressAccountId();
    storeActiveProfileId(profile.id, acctId);
    setActiveProfileIdState(profile.id);
    setPartyUserName(profile.name);
    streamTicketCacheRef.current.clear();
    await Promise.all([
      refreshProgress(profile.id, authToken, acctId),
      refreshWatchlist(profile.id, authToken, acctId),
      refreshPlayerPreferences(profile.id, authToken, acctId),
      refreshCatalog(authToken, profile.id),
    ]);
  };

  const handleClearWatchProgress = async (mediaId: string) => {
    if (authState.user?.role !== 'admin') return;
    const acctId = authState.user?.id || getActiveProgressAccountId();
    removeWatchProgress(mediaId, activeProfileId, acctId);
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
    if (authState.user?.role !== 'admin') return;
    const acctId = authState.user?.id || getActiveProgressAccountId();
    clearAllWatchProgress(activeProfileId, acctId);
    setProgressMap({});
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch(
      `/api/progress?profileId=${encodeURIComponent(activeProfileId)}`,
      { method: 'DELETE', headers }
    ).catch(() => {});
  };

  const refreshCatalog = async (
    tokenOverride?: string | null,
    profileIdOverride?: string
  ) => {
    const activeTok = tokenOverride !== undefined ? tokenOverride : authToken;
    const profId = profileIdOverride || activeProfileId || 'default';
    const headers: Record<string, string> = {
      'x-profile-id': profId,
    };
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
      const items = mediaJson.items || [];
      catalogSyncedRef.current = true;
      setCatalog(items);
      setCatalogError('');
      const validIds = new Set(items.map((m) => m.id));
      const acctId = authState.user?.id || getActiveProgressAccountId();
      const pruned = pruneProgressMapToValidMedia(progressMapRef.current, validIds, profId, acctId);
      if (pruned.changed) {
        progressMapRef.current = pruned.nextMap;
        setProgressMap(pruned.nextMap);
      }
      return items;
    }
    if (mediaRes.status === 401) {
      catalogSyncedRef.current = false;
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
    const baseHeaders: Record<string, string> = {};
    if (activeTok) baseHeaders.Authorization = `Bearer ${activeTok}`;

    try {
      const [meRes, famRes, netRes, privRes, authRes, updRes, verRes] = await Promise.all([
        fetch('/api/auth/me', { headers: baseHeaders }),
        fetch('/api/family/profiles', { headers: baseHeaders }),
        fetch('/api/network', { headers: baseHeaders }),
        fetch('/api/privacy'),
        fetch('/api/auth/status', { headers: baseHeaders }),
        fetch('/api/updates/check', { headers: baseHeaders, cache: 'no-store' }),
        fetch('/api/catalog/version').catch(() => null),
      ]);
      if (verRes && verRes.ok) {
        const verJson = (await verRes.json()) as { version?: number; revision?: number };
        const nextVer = verJson.version ?? verJson.revision;
        if (typeof nextVer === 'number') {
          catalogRevisionRef.current = nextVer;
        }
      }

      let resolvedAccountId = 'household';
      if (meRes.ok) {
        const meJson = (await meRes.json()) as AuthState;
        setAuthState(meJson);
        resolvedAccountId = setActiveProgressAccountId(meJson.user?.id || 'household');
        if (meJson.user) {
          setPartyUserName(meJson.user.displayName);
        } else if (activeTok) {
          persistAuthToken(null);
        }
      } else {
        resolvedAccountId = setActiveProgressAccountId('household');
      }

      let loadedProfilesCount = 0;
      let resolvedProf = getActiveProfileId(resolvedAccountId);
      if (famRes.ok) {
        const famJson = (await famRes.json()) as { profiles: FamilyProfile[] };
        const profilesList = famJson.profiles || [];
        loadedProfilesCount = profilesList.length;
        setFamilyProfiles(profilesList);
        resolvedProf = profilesList.some((p) => p.id === resolvedProf)
          ? resolvedProf
          : profilesList[0]?.id || 'default';
      }
      storeActiveProfileId(resolvedProf, resolvedAccountId);
      setActiveProfileIdState(resolvedProf);

      const scopedMediaHeaders: Record<string, string> = {
        ...baseHeaders,
        'x-profile-id': resolvedProf,
      };
      const [mediaRes, progRes, wlRes, prefsRes] = await Promise.all([
        fetch('/api/media', { headers: scopedMediaHeaders }),
        fetch(`/api/progress?profileId=${encodeURIComponent(resolvedProf)}`, {
          headers: baseHeaders,
        }),
        fetch(`/api/watchlist?profileId=${encodeURIComponent(resolvedProf)}`, {
          headers: baseHeaders,
        }),
        fetch(`/api/preferences/player?profileId=${encodeURIComponent(resolvedProf)}`, {
          headers: baseHeaders,
        }).catch(() => null),
      ]);

      let loadedItems: MediaItem[] = [];
      let validMediaIds: Set<string> | undefined;
      if (mediaRes.ok) {
        const mediaJson = (await mediaRes.json()) as { items: MediaItem[] };
        loadedItems = mediaJson.items || [];
        catalogSyncedRef.current = true;
        validMediaIds = new Set(loadedItems.map((m) => m.id));
        setCatalog(loadedItems);
      } else if (mediaRes.status === 401) {
        catalogSyncedRef.current = false;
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
      if (progRes.ok) {
        const progJson = (await progRes.json()) as { progress: Record<string, WatchProgressEntry> };
        const serverProgress = progJson.progress || {};
        const syncedProgress = mergeServerProgressMap(
          serverProgress,
          resolvedProf,
          resolvedAccountId,
          validMediaIds
        );
        progressMapRef.current = syncedProgress;
        setProgressMap(syncedProgress);
        void pushPendingLocalProgress(
          serverProgress,
          resolvedProf,
          resolvedAccountId,
          activeTok,
          validMediaIds
        );
      } else {
        const fallbackLocal = getProgressMap(resolvedProf, resolvedAccountId);
        if (validMediaIds) {
          const pruned = pruneProgressMapToValidMedia(
            fallbackLocal,
            validMediaIds,
            resolvedProf,
            resolvedAccountId
          );
          progressMapRef.current = pruned.nextMap;
          setProgressMap(pruned.nextMap);
        } else {
          progressMapRef.current = fallbackLocal;
          setProgressMap(fallbackLocal);
        }
      }
      if (wlRes.ok) {
        const wlJson = (await wlRes.json()) as { items?: WatchlistEntry[] };
        const serverWl = Array.isArray(wlJson.items) ? wlJson.items : [];
        saveWatchlist(serverWl, resolvedProf, resolvedAccountId);
        setWatchlist(serverWl);
      } else {
        setWatchlist(getWatchlist(resolvedProf, resolvedAccountId));
      }
      if (prefsRes && prefsRes.ok) {
        const prefsJson = (await prefsRes.json()) as { preferences?: UserPlayerPreferences | null };
        const { merged, localIsNewer } = mergeServerPlayerPreferences(
          prefsJson.preferences,
          resolvedProf,
          resolvedAccountId
        );
        setPlayerPreferences(merged);
        if (localIsNewer && merged) {
          void pushPlayerPreferencesPatch(merged, resolvedProf, activeTok);
        }
      } else {
        setPlayerPreferences(getPlayerPreferences(resolvedProf, resolvedAccountId));
      }

      if (initialPartyCode && loadedItems.length > 0) {
        try {
          await joinWatchParty(initialPartyCode, 'Invité', loadedItems);
        } catch {
          // Ignore invalid invite code
        }
      }

      // Automatic background host synchronization at every app launch
      void fetch('/api/catalog/auto-sync', {
        method: 'POST',
        headers: baseHeaders,
      })
        .then(async (syncRes) => {
          if (!syncRes.ok) return;
          const syncData = (await syncRes.json()) as {
            addedCount?: number;
            removedCount?: number;
            version?: number;
          };
          if (typeof syncData.version === 'number') {
            catalogRevisionRef.current = syncData.version;
          }
          if ((syncData.addedCount || 0) > 0 || (syncData.removedCount || 0) > 0) {
            await refreshCatalog(activeTok, resolvedProf);
          }
        })
        .catch(() => {});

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
      refreshPlayerPreferences(activeProfileId, authToken).catch(() => {});
      if (authToken) {
        refreshProgress(activeProfileId, authToken).catch(() => {});
        refreshWatchlist(activeProfileId, authToken).catch(() => {});
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key && ev.key.startsWith('playon_player_prefs_v1_')) {
        const acctId = authState.user?.id || getActiveProgressAccountId();
        setPlayerPreferences(getPlayerPreferences(activeProfileId, acctId));
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('storage', onStorage);
    };
  }, [authToken, activeProfileId, authState.user?.id, refreshPlayerPreferences]);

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

  useEffect(() => {
    const win = window as Window & {
      __playonCloseActivePlayer?: () => boolean;
      __playonIsMiniPlayerActive?: () => boolean;
      __playonHandleTvBack?: () => boolean;
      __playonHandleBack?: () => boolean;
    };
    win.__playonHandleBack = () => {
      if (win.__playonCloseActivePlayer && win.__playonCloseActivePlayer()) {
        return true;
      }
      if (playingMedia && !(win.__playonIsMiniPlayerActive && win.__playonIsMiniPlayerActive())) {
        playRequestNonceRef.current += 1;
        setPlayingMedia(null);
        setPlayingTicket(null);
        setPlayingTicketLoading(false);
        return true;
      }
      if (updateModalOpen) {
        setUpdateModalOpen(false);
        return true;
      }
      if (win.__playonHandleTvBack && win.__playonHandleTvBack()) {
        return true;
      }
      if (editingMedia) {
        setEditingMedia(null);
        return true;
      }
      if (uploadOpen) {
        setUploadOpen(false);
        return true;
      }
      if (updateModalOpen) {
        setUpdateModalOpen(false);
        return true;
      }
      if (familyModalOpen) {
        setFamilyModalOpen(false);
        return true;
      }
      if (authModalOpen) {
        setAuthModalOpen(false);
        return true;
      }
      if (detailContext) {
        setDetailContext(null);
        return true;
      }
      if (selectedCollectionId) {
        setSelectedCollectionId(null);
        return true;
      }
      if (activeTab !== 'home') {
        setActiveTab('home');
        return true;
      }
      return false;
    };
    return () => {
      delete win.__playonHandleBack;
    };
  }, [
    playingMedia,
    editingMedia,
    uploadOpen,
    updateModalOpen,
    familyModalOpen,
    authModalOpen,
    detailContext,
    selectedCollectionId,
    activeTab,
  ]);

  const isHostAdminOnly = appMode === 'host';
  const isRemoteClientOnly = appMode === 'client';
  const isAdmin = Boolean(
    authState.user && authState.user.role === 'admin' && authState.user.id !== 'pin-admin'
  );
  const isBlockedByAuthGate = !loadingCatalog && !authState.user;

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

  const activeProfile =
    familyProfiles.find((p) => p.id === activeProfileId) || familyProfiles[0] || null;
  const canManageFamilyProfiles =
    clientPermissions.canManageProfiles &&
    !authState.user?.parentUserId &&
    !(activeProfile?.isKids && !isAdmin);

  const effectiveAllowedCategories = useMemo<Set<MediaCategory> | null>(() => {
    const userCats =
      !isAdmin && Array.isArray(authState.user?.allowedCategories)
        ? authState.user!.allowedCategories!
        : null;
    const profileCats = Array.isArray(activeProfile?.allowedCategories)
      ? activeProfile!.allowedCategories!
      : null;
    if (!userCats && !profileCats) return null;
    if (userCats && profileCats) {
      return new Set(userCats.filter((c) => profileCats.includes(c)));
    }
    return new Set(userCats || profileCats || []);
  }, [isAdmin, authState.user, activeProfile]);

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

  const fetchStreamTicket = useCallback(
    async (mediaId: string): Promise<string | null> => {
      if (!authToken) return null;
      const cacheKey = `${activeProfileId || 'default'}:${mediaId}`;
      const cached = streamTicketCacheRef.current.get(cacheKey);
      if (cached && cached.expiresAt > Date.now() + 30_000) {
        return cached.ticket;
      }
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
            'x-profile-id': activeProfileId || 'default',
          },
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { ticket?: string; expiresInSec?: number };
        if (data.ticket) {
          const ttlMs = Math.max(60_000, Math.min(3_600_000, (data.expiresInSec || 1800) * 1000));
          streamTicketCacheRef.current.set(cacheKey, {
            ticket: data.ticket,
            expiresAt: Date.now() + ttlMs,
          });
          return data.ticket;
        }
        return null;
      } catch {
        return null;
      } finally {
        if (timeoutId !== null) window.clearTimeout(timeoutId);
      }
    },
    [authToken, activeProfileId]
  );

  const prefetchStreamTicket = useCallback(
    (mediaId: string) => {
      if (!authToken || !mediaId) return;
      void fetchStreamTicket(mediaId);
    },
    [authToken, fetchStreamTicket]
  );

  const openMediaPlayer = (
    item: MediaItem,
    trailerOrOpts: boolean | { trailer?: boolean; startFromBeginning?: boolean } = false
  ) => {
    if (!authState.user) {
      setAuthModalOpen(true);
      setPermissionNotice(
        'Connexion obligatoire au compte principal du foyer avant d’accéder au service de streaming.'
      );
      return;
    }
    if (!clientPermissions.canWatchMedia) {
      setPermissionNotice(
        'La lecture média est désactivée pour votre compte par l’administrateur.'
      );
      return;
    }
    const opts =
      typeof trailerOrOpts === 'boolean' ? { trailer: trailerOrOpts } : trailerOrOpts;
    const nonce = ++playRequestNonceRef.current;
    const cached = streamTicketCacheRef.current.get(item.id);
    const validCached =
      cached && cached.expiresAt > Date.now() + 30_000 ? cached.ticket : null;
    const needsTicketFetch = Boolean(authToken && !validCached);

    setPermissionNotice('');
    setPlayTrailerInitial(Boolean(opts.trailer));
    setPlayStartFromBeginning(Boolean(opts.startFromBeginning));
    setPlayingTicket(validCached);
    setPlayingTicketLoading(needsTicketFetch);
    setPlayingMedia(item);

    if (needsTicketFetch) {
      fetchStreamTicket(item.id)
        .then((ticket) => {
          if (playRequestNonceRef.current !== nonce) return;
          if (ticket) setPlayingTicket(ticket);
        })
        .finally(() => {
          if (playRequestNonceRef.current !== nonce) return;
          setPlayingTicketLoading(false);
        });
    }
  };

  const openMediaDetail = (item: MediaItem, seasonNumber?: number) => {
    prefetchStreamTicket(item.id);
    setDetailContext({
      mediaId: item.id,
      seasonNumber:
        seasonNumber ?? (isSeriesMediaItem(item) ? item.seasonNumber || 1 : undefined),
    });
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCollectionDetail = (collectionId: string) => {
    setDetailContext(null);
    setSelectedCollectionId(collectionId);
    setSelectedCategory('Sagas & Suites');
    setSelectedGenre('Tous');
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStopPlayer = (stoppedMedia: MediaItem) => {
    playRequestNonceRef.current += 1;
    setPlayingMedia(null);
    setPlayingTicket(null);
    setPlayingTicketLoading(false);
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

  const handlePlayerProgressUpdated = useCallback(
    (entry: WatchProgressEntry) => {
      const acctId = authState.user?.id || getActiveProgressAccountId();
      const nextProgressMap = { ...progressMapRef.current, [entry.mediaId]: entry };
      progressMapRef.current = nextProgressMap;
      setProgressMap(nextProgressMap);

      const matchedItem = catalogRef.current.find((m) => m.id === entry.mediaId);
      if (isWatchEntryCompleted(entry, matchedItem?.durationSec)) {
        const nextWl = removeWatchedFromWatchlist(
          watchlistRef.current,
          entry.mediaId,
          matchedItem,
          nextProgressMap,
          catalogRef.current
        );
        if (nextWl.length !== watchlistRef.current.length) {
          watchlistRef.current = nextWl;
          saveWatchlist(nextWl, activeProfileId, acctId);
          setWatchlist(nextWl);
        }
      }
    },
    [activeProfileId, authState.user?.id]
  );

  const handleToggleWatched = useCallback(
    async (item: MediaItem, isSeriesGroup = false, explicitWatched?: boolean) => {
      const acctId = authState.user?.id || getActiveProgressAccountId();
      const currentProgress = progressMapRef.current;
      const targets =
        isSeriesGroup && item.seriesName?.trim()
          ? getSeriesEpisodesForItem(catalogRef.current, item)
          : [item];

      const currentlyWatched =
        isSeriesGroup && targets.length > 1
          ? targets.every((ep) => isWatchEntryCompleted(currentProgress[ep.id], ep.durationSec))
          : isWatchEntryCompleted(currentProgress[item.id], item.durationSec);

      const targetWatched =
        typeof explicitWatched === 'boolean' ? explicitWatched : !currentlyWatched;

      const nextProgress = { ...currentProgress };
      const updates: Array<{
        mediaId: string;
        positionSec: number;
        durationSec: number;
        watched: boolean;
      }> = [];

      for (const ep of targets) {
        const prev = nextProgress[ep.id];
        const dur = ep.durationSec || prev?.durationSec || 0;
        const prevPos = prev?.positionSec || 0;
        const nextPos = targetWatched
          ? prevPos
          : isPlaybackAtCredits(prevPos, dur)
            ? 0
            : prevPos;
        const saved = saveWatchProgress(
          ep.id,
          nextPos,
          effectiveDisableHistory,
          dur,
          activeProfileId,
          ep,
          acctId,
          targetWatched
        );
        if (saved) {
          nextProgress[ep.id] = saved;
        } else {
          nextProgress[ep.id] = {
            ...prev,
            mediaId: ep.id,
            positionSec: nextPos,
            durationSec: dur,
            updatedAt: Date.now(),
            watched: targetWatched,
          };
        }
        updates.push({
          mediaId: ep.id,
          positionSec: Math.floor(nextPos),
          durationSec: Math.floor(dur),
          watched: targetWatched,
        });
      }

      progressMapRef.current = nextProgress;
      setProgressMap(nextProgress);

      if (targetWatched) {
        let nextWl = watchlistRef.current;
        for (const ep of targets) {
          nextWl = removeWatchedFromWatchlist(
            nextWl,
            ep.id,
            ep,
            nextProgress,
            catalogRef.current
          );
        }
        if (nextWl.length !== watchlistRef.current.length) {
          watchlistRef.current = nextWl;
          saveWatchlist(nextWl, activeProfileId, acctId);
          setWatchlist(nextWl);
        }
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      await Promise.all(
        updates.map((u) =>
          fetch('/api/progress', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              profileId: activeProfileId,
              mediaId: u.mediaId,
              positionSec: u.positionSec,
              durationSec: u.durationSec,
              watched: u.watched,
            }),
          }).catch(() => null)
        )
      );
    },
    [activeProfileId, authState.user?.id, authToken, effectiveDisableHistory]
  );

  const handleToggleWatchlist = useCallback(
    async (item: MediaItem, isSeriesGroup = false) => {
      const acctId = authState.user?.id || getActiveProgressAccountId();
      const isSeriesTarget = Boolean(
        (isSeriesGroup || item.category === 'Séries') && item.seriesName?.trim()
      );
      const seriesName = isSeriesTarget ? item.seriesName!.trim() : undefined;
      const seriesKey = normalizeSeriesLookupKey(seriesName);
      const currentList = watchlistRef.current;
      const alreadyInList = isMediaInWatchlist(currentList, item, isSeriesTarget);

      let nextList: WatchlistEntry[];
      if (alreadyInList) {
        nextList = currentList.filter((entry) => {
          const entryKey = normalizeSeriesLookupKey(entry.seriesName);
          if (seriesKey && entryKey === seriesKey) return false;
          if (!seriesKey && !entryKey && entry.mediaId === item.id) return false;
          return true;
        });
      } else {
        const filtered = currentList.filter((entry) => {
          const entryKey = normalizeSeriesLookupKey(entry.seriesName);
          if (seriesKey && entryKey === seriesKey) return false;
          if (!seriesKey && !entryKey && entry.mediaId === item.id) return false;
          return true;
        });
        const newEntry: WatchlistEntry = {
          mediaId: item.id,
          ...(seriesName ? { seriesName } : {}),
          addedAt: Date.now(),
          title: seriesName || item.title,
          posterUrl: item.posterUrl,
          category: item.category,
          mediaKind: item.mediaKind,
        };
        nextList = [newEntry, ...filtered];
      }

      watchlistRef.current = nextList;
      saveWatchlist(nextList, activeProfileId, acctId);
      setWatchlist(nextList);

      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      try {
        if (alreadyInList) {
          const params = new URLSearchParams({
            profileId: activeProfileId || 'default',
            mediaId: item.id,
          });
          if (seriesName) params.set('seriesName', seriesName);
          const res = await fetch(`/api/watchlist?${params.toString()}`, {
            method: 'DELETE',
            headers,
          });
          if (res.ok) {
            const data = (await res.json()) as { items?: WatchlistEntry[] };
            if (Array.isArray(data.items)) {
              watchlistRef.current = data.items;
              saveWatchlist(data.items, activeProfileId, acctId);
              setWatchlist(data.items);
            }
          }
        } else {
          const res = await fetch('/api/watchlist', {
            method: 'POST',
            headers: {
              ...headers,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              profileId: activeProfileId || 'default',
              mediaId: item.id,
              seriesName,
              isSeries: isSeriesTarget,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { items?: WatchlistEntry[] };
            if (Array.isArray(data.items)) {
              watchlistRef.current = data.items;
              saveWatchlist(data.items, activeProfileId, acctId);
              setWatchlist(data.items);
            }
          }
        }
      } catch {
        // Offline fallback kept locally
      }
    },
    [activeProfileId, authState.user?.id, authToken]
  );

  const handleAuthenticated = async (user: PublicUser, token: string) => {
    const wasBlocked = authState.requireAuthForMedia && !authState.user;
    streamTicketCacheRef.current.clear();
    setActiveProgressAccountId(user.id);
    persistAuthToken(token);
    setAuthModalOpen(false);
    setPartyUserName(user.displayName);
    const { profilesCount } = await loadInitialData(token);
    if (wasBlocked && profilesCount > 1) {
      setSplashOpen(true);
    }
  };

  const handleLogout = async () => {
    streamTicketCacheRef.current.clear();
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network error
    }
    setActiveProgressAccountId('household');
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
        void refreshCatalog();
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
      if (effectiveAllowedCategories && !effectiveAllowedCategories.has(item.category)) continue;
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
    for (const entry of vaultEntries) {
      if (effectiveAllowedCategories && !effectiveAllowedCategories.has(entry.media.category)) continue;
      if (!seen.has(entry.media.id)) {
        seen.add(entry.media.id);
        merged.push(entry.media);
      }
    }
    return merged;
  }, [catalog, vaultEntries, effectiveAllowedCategories]);

  const provenanceOptions = useMemo(() => {
    if (!isAdmin) return [];
    const counts = new Map<string, number>();
    for (const item of allSearchableMedia) {
      const label = getProvenanceLabel(item);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allSearchableMedia, isAdmin]);

  const collections = useMemo<MediaCollectionGroup[]>(
    () => buildMediaCollections(allSearchableMedia, progressMap),
    [allSearchableMedia, progressMap]
  );

  const activeCollection = useMemo<MediaCollectionGroup | null>(() => {
    if (!selectedCollectionId) return null;
    return collections.find((col) => col.id === selectedCollectionId) || null;
  }, [collections, selectedCollectionId]);

  const featuredMoviesCount = useMemo(
    () => allSearchableMedia.filter((item) => isCurrentYearFeaturedMovie(item)).length,
    [allSearchableMedia]
  );

  const featuredSeriesCount = useMemo(
    () => getCurrentYearFeaturedSeriesGroups(allSearchableMedia, progressMap).length,
    [allSearchableMedia, progressMap]
  );

  const categoryCounts = useMemo(() => {
    const map = new Map<FilterTab, number>();
    map.set('Tous', allSearchableMedia.length);
    map.set('À visionner', watchlist.length);
    map.set('Films à l’affiche', featuredMoviesCount);
    map.set('Séries à l’affiche', featuredSeriesCount);
    map.set('Sagas & Suites', collections.length);
    for (const item of allSearchableMedia) {
      map.set(item.category, (map.get(item.category) || 0) + 1);
    }
    map.set('Hors-ligne (App)', vaultEntries.length);
    return map;
  }, [
    allSearchableMedia,
    collections.length,
    featuredMoviesCount,
    featuredSeriesCount,
    vaultEntries.length,
    watchlist.length,
  ]);

  const visibleCategoryTabs = useMemo(() => {
    const coreCategories = new Set<FilterTab>([
      'Tous',
      'Film',
      'Sagas & Suites',
      'Séries',
      'Musique',
      'Documentaire',
    ]);
    return CATEGORY_TABS.filter((cat) => {
      if (cat === 'À visionner') {
        return watchlist.length > 0 || selectedCategory === 'À visionner';
      }
      if (cat === 'Films à l’affiche') {
        const canSeeFilms = !effectiveAllowedCategories || effectiveAllowedCategories.has('Film');
        return (
          canSeeFilms &&
          ((categoryCounts.get('Films à l’affiche') || 0) > 0 ||
            selectedCategory === 'Films à l’affiche')
        );
      }
      if (cat === 'Séries à l’affiche') {
        const canSeeSeries =
          !effectiveAllowedCategories || effectiveAllowedCategories.has('Séries');
        return (
          canSeeSeries &&
          ((categoryCounts.get('Séries à l’affiche') || 0) > 0 ||
            selectedCategory === 'Séries à l’affiche')
        );
      }
      if (cat === 'Sagas & Suites') {
        const canSeeMovies =
          !effectiveAllowedCategories ||
          effectiveAllowedCategories.has('Film') ||
          effectiveAllowedCategories.has('Animation') ||
          effectiveAllowedCategories.has('Documentaire');
        return canSeeMovies;
      }
      if (cat === 'Hors-ligne (App)') {
        return effectiveAllowOffline || (clientPermissions.canDownloadOffline && vaultEntries.length > 0);
      }
      if (cat !== 'Tous' && effectiveAllowedCategories && !effectiveAllowedCategories.has(cat)) {
        return false;
      }
      return coreCategories.has(cat) || (categoryCounts.get(cat) || 0) > 0 || selectedCategory === cat;
    });
  }, [
    categoryCounts,
    collections.length,
    effectiveAllowOffline,
    effectiveAllowedCategories,
    clientPermissions.canDownloadOffline,
    selectedCategory,
    vaultEntries.length,
    watchlist.length,
  ]);

  useEffect(() => {
    if (
      selectedCategory !== 'Tous' &&
      selectedCategory !== 'À visionner' &&
      selectedCategory !== 'Films à l’affiche' &&
      selectedCategory !== 'Séries à l’affiche' &&
      selectedCategory !== 'Sagas & Suites' &&
      selectedCategory !== 'Hors-ligne (App)' &&
      effectiveAllowedCategories &&
      !effectiveAllowedCategories.has(selectedCategory)
    ) {
      setSelectedCategory('Tous');
    }
  }, [selectedCategory, effectiveAllowedCategories]);

  useEffect(() => {
    if (!catalogSyncedRef.current) return;
    const validIds = new Set(catalog.map((m) => m.id));
    const acctId = authState.user?.id || getActiveProgressAccountId();
    const pruned = pruneProgressMapToValidMedia(
      progressMapRef.current,
      validIds,
      activeProfileId,
      acctId
    );
    if (pruned.changed) {
      progressMapRef.current = pruned.nextMap;
      setProgressMap(pruned.nextMap);
    }
  }, [catalog, activeProfileId, authState.user?.id]);

  useEffect(() => {
    if (!isAdmin && selectedProvenance !== 'Toutes') {
      setSelectedProvenance('Toutes');
    }
  }, [isAdmin, selectedProvenance]);

  const normalizeSearchText = (value?: string | number | null) =>
    String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const searchIndexMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of allSearchableMedia) {
      const itemGenre = getMediaGenre(item);
      const itemActors = getMediaActors(item);
      map.set(
        item.id,
        normalizeSearchText(
          [
            item.title,
            item.subtitle,
            item.description,
            item.category,
            itemGenre,
            isAdmin ? getMediaFolderBreadcrumb(item) : '',
            item.mediaKind,
            item.year,
            item.codec,
            item.resolution,
            isAdmin ? item.filename : '',
            isAdmin ? item.sourcePath : '',
            isAdmin ? item.sourceLabel : '',
            isAdmin ? getProvenanceLabel(item) : '',
            item.seriesName,
            item.artistName,
            ...itemActors,
            formatSeriesEpisodeLabel(item),
          ].join(' ')
        )
      );
    }
    return map;
  }, [allSearchableMedia, isAdmin]);

  const filteredCatalog = useMemo(() => {
    if (selectedCategory === 'Sagas & Suites') return [];
    const tokens = normalizeSearchText(searchQuery).trim().split(/\s+/).filter(Boolean);
    const wlMediaIds = new Set(
      watchlist
        .filter((w) => !normalizeSeriesLookupKey(w.seriesName))
        .map((w) => w.mediaId)
    );
    const wlSeriesKeys = new Set(
      watchlist
        .map((w) => normalizeSeriesLookupKey(w.seriesName))
        .filter(Boolean)
    );

    return allSearchableMedia.filter((item) => {
      const itemSeriesKey = normalizeSeriesLookupKey(item.seriesName);
      const catOk =
        selectedCategory === 'Tous' ||
        (selectedCategory === 'Films à l’affiche'
          ? isCurrentYearFeaturedMovie(item)
          : selectedCategory === 'Séries à l’affiche'
            ? isCurrentYearFeaturedSeriesItem(item, allSearchableMedia)
            : selectedCategory === 'À visionner'
              ? itemSeriesKey
                ? wlSeriesKeys.has(itemSeriesKey) || wlMediaIds.has(item.id)
                : wlMediaIds.has(item.id)
              : selectedCategory === 'Hors-ligne (App)'
                ? vaultIdSet.has(item.id)
                : item.category === selectedCategory);
      if (!catOk) return false;
      const itemGenre = getMediaGenre(item);
      if (selectedGenre !== 'Tous' && itemGenre.toLowerCase() !== selectedGenre.toLowerCase()) {
        return false;
      }
      if (
        isAdmin &&
        selectedProvenance !== 'Toutes' &&
        getProvenanceLabel(item) !== selectedProvenance
      ) {
        return false;
      }
      if (tokens.length === 0) return true;
      const haystack = searchIndexMap.get(item.id) || '';
      return tokens.every((token) => haystack.includes(token));
    });
  }, [
    allSearchableMedia,
    searchIndexMap,
    vaultIdSet,
    watchlist,
    searchQuery,
    selectedCategory,
    selectedGenre,
    selectedProvenance,
    isAdmin,
  ]);

  const filteredCollections = useMemo(() => {
    const tokens = normalizeSearchText(searchQuery).trim().split(/\s+/).filter(Boolean);
    return collections.filter((col) => {
      if (
        selectedGenre !== 'Tous' &&
        !col.genres.some((g) => g.toLowerCase() === selectedGenre.toLowerCase())
      ) {
        return false;
      }
      if (
        isAdmin &&
        selectedProvenance !== 'Toutes' &&
        !col.movies.some((m) => getProvenanceLabel(m) === selectedProvenance)
      ) {
        return false;
      }
      if (tokens.length === 0) return true;
      const colText = normalizeSearchText(
        [
          col.title,
          col.yearRangeLabel,
          ...col.genres,
          ...col.movies.map((m) => `${m.title} ${m.year || ''}`),
          ...col.seriesGroups.map((s) => s.seriesName),
          ...col.albums.map((a) => `${a.title} ${a.artistName || ''}`),
        ].join(' ')
      );
      return tokens.every((t) => colText.includes(t));
    });
  }, [collections, searchQuery, selectedGenre, selectedProvenance, isAdmin]);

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
  }, [searchQuery, selectedCategory, selectedGenre, selectedProvenance]);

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
                canClaimOwnerAdmin={Boolean(authState.canClaimOwnerAdmin)}
                allowSelfRegistration={authState.allowSelfRegistration}
                requireInviteCode={authState.requireInviteCode}
                initialInviteCode={initialInviteCode}
                serverName={network?.serverName || 'PlayOn'}
                network={network}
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
            playerPreferences={playerPreferences}
            onUpdatePlayerPreferences={handleUpdatePlayerPreferences}
            shuffleSeed={launchShuffleSeed}
            onReshuffleFeatured={() => setLaunchShuffleSeed(createRandomShuffleSeed())}
            onOpenUpdates={() => setUpdateModalOpen(true)}
            onSwitchProfile={() => setSplashOpen(true)}
            onProgressUpdated={handlePlayerProgressUpdated}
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
                canClaimOwnerAdmin={Boolean(authState.canClaimOwnerAdmin)}
                allowSelfRegistration={false}
                forceClaimOnly={true}
                serverName={network?.serverName || 'PlayOn'}
                network={network}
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
                    : `PlayOn v${updateStatus?.currentVersion || '1.1.37'} à jour`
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
            const hostEligibleFeatured = catalog.filter((m) => isCurrentYearFeaturedMovie(m));
            const hostFeatured = seededShuffleArray(
              hostEligibleFeatured,
              launchShuffleSeed
            ).slice(0, 30);
            const hostEligibleFeaturedSeries = getCurrentYearFeaturedSeriesGroups(
              catalog,
              progressMap
            );
            const hostFeaturedSeries = seededShuffleArray(
              hostEligibleFeaturedSeries,
              (launchShuffleSeed ^ 0x9e3779b9) >>> 0
            ).slice(0, 30);
            const qHost = hostCatalogSearch.trim().toLowerCase();
            const hostFilteredCatalog = qHost
              ? catalog.filter(
                  (m) =>
                    m.title.toLowerCase().includes(qHost) ||
                    m.filename.toLowerCase().includes(qHost) ||
                    (m.genre || '').toLowerCase().includes(qHost) ||
                    (m.description || '').toLowerCase().includes(qHost) ||
                    String(m.year || '').includes(qHost) ||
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
                            {hostEligibleFeatured.length > 30 ? ` / ${hostEligibleFeatured.length}` : ''}
                          </span>
                        </h2>
                        <p className="text-xs text-[#9AA3B2]">
                          Mélange automatique à chaque lancement ({new Date().getFullYear()} · max 30)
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
                                  src={getFastCoverUrl(m.posterUrl || m.backdropUrl, 'thumb')}
                                  alt={m.title}
                                  loading="lazy"
                                  decoding="async"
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

                {hostFeaturedSeries.length > 0 && (
                  <section className="playon-surface rounded-2xl p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-semibold text-[#F4F5F7] flex items-center gap-2">
                          <Tv className="w-4 h-4 text-[#FB923C]" />
                          <span>Séries à l’affiche</span>
                          <span className="text-xs font-mono text-[#FDBA74] tabular-nums">
                            {hostFeaturedSeries.length}
                            {hostEligibleFeaturedSeries.length > 30
                              ? ` / ${hostEligibleFeaturedSeries.length}`
                              : ''}
                          </span>
                        </h2>
                        <p className="text-xs text-[#9AA3B2]">
                          Séries de l’année en cours ({new Date().getFullYear()} · max 30 aléatoires)
                        </p>
                      </div>
                      {hostEligibleFeaturedSeries.length > 1 && (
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
                      {hostFeaturedSeries.map((group) => {
                        const m = group.item;
                        const genre = getMediaGenre(m);
                        const title = m.seriesName || m.title;
                        return (
                          <button
                            key={`host-feat-series-${m.id}`}
                            type="button"
                            onClick={() => setEditingMedia(m)}
                            className="w-28 sm:w-32 shrink-0 text-left space-y-1.5 group cursor-pointer"
                          >
                            <div className="aspect-[2/3] rounded-xl overflow-hidden bg-[#171C28] border border-white/10 group-hover:border-[#FB923C]/60">
                              {m.posterUrl || m.backdropUrl ? (
                                <img
                                  src={getFastCoverUrl(m.posterUrl || m.backdropUrl, 'thumb')}
                                  alt={title}
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center p-2">
                                  <Tv className="w-6 h-6 text-[#FB923C]" />
                                </div>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-[#F4F5F7] truncate group-hover:text-[#FB923C]">
                              {title}
                            </p>
                            <p className="text-[11px] text-[#9AA3B2] truncate tabular-nums">
                              {[
                                genre || 'Série',
                                m.year ? String(m.year) : '',
                                group.seasonCount > 0 ? `S${group.seasonCount}` : '',
                              ]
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
                      const coverSrc = item.posterUrl || item.backdropUrl;
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#090B10]/65 hover:bg-[#171C28]/45 transition-colors"
                        >
                          <div className="flex items-center gap-3.5 min-w-0 flex-1">
                            <div className="w-11 aspect-[2/3] rounded-lg overflow-hidden bg-[#171C28] border border-white/10 shrink-0 flex items-center justify-center">
                              {coverSrc ? (
                                <img
                                  src={getFastCoverUrl(coverSrc, 'thumb')}
                                  alt={item.title}
                                  referrerPolicy="no-referrer"
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover"
                                />
                              ) : item.mediaKind === 'audio' ? (
                                <Music className="w-4 h-4 text-[#FB923C]" />
                              ) : (
                                <Film className="w-4 h-4 text-[#FB923C]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1 space-y-0.5">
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
                              {item.description && (
                                <p className="text-xs text-[#6B7280] line-clamp-1">
                                  {item.description}
                                </p>
                              )}
                            </div>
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
          canChangeTranscode={clientPermissions.canChangeTranscode}
          authToken={authToken}
          streamTicket={playingTicket}
          ticketLoading={playingTicketLoading}
          activeProfileId={activeProfileId}
          playerPreferences={playerPreferences}
          onUpdatePlayerPreferences={handleUpdatePlayerPreferences}
          onResetPlayerPreferences={handleResetPlayerPreferences}
          onProgressUpdated={handlePlayerProgressUpdated}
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
                canClaimOwnerAdmin={Boolean(authState.canClaimOwnerAdmin)}
                allowSelfRegistration={authState.allowSelfRegistration}
                requireInviteCode={authState.requireInviteCode}
                initialInviteCode={initialInviteCode}
                serverName={network?.serverName || 'PlayOn'}
                network={network}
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
          disableHistory={effectiveDisableHistory}
          canManageProfiles={canManageFamilyProfiles}
          clientIp={authState.clientIp}
          onClose={() => setFamilyModalOpen(false)}
          onSelectProfile={handleSelectProfile}
          onProfilesChanged={() => refreshFamilyProfiles()}
          onOpenAuthModal={() => setAuthModalOpen(true)}
          onLogout={handleLogout}
          onPlayMedia={(item) => openMediaPlayer(item, false)}
          onClearProgress={isAdmin ? handleClearWatchProgress : undefined}
          onClearAllProgress={isAdmin ? handleClearAllWatchProgress : undefined}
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
                  : `PlayOn v${updateStatus?.currentVersion || '1.1.37'} à jour`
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
          activeTab === 'cast') ? (
          <AuthGatePanel
            hasAdmin={authState.hasAdmin}
            canClaimOwnerAdmin={Boolean(authState.canClaimOwnerAdmin)}
            allowSelfRegistration={authState.allowSelfRegistration}
            requireInviteCode={authState.requireInviteCode}
            initialInviteCode={initialInviteCode}
            serverName={network?.serverName || 'PlayOn'}
            network={network}
            onAuthenticated={handleAuthenticated}
          />
        ) : (
          <>
            {activeTab === 'home' && (
              <>
                {!authState.hasAdmin && Boolean(authState.canClaimOwnerAdmin) && !isRemoteClientOnly && (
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
                    {/* Top Library Search Bar (All Media) */}
                    <section className="space-y-3 border-b border-white/[0.07] pb-3.5">
                      <div className="rounded-2xl bg-[#11151E] border border-white/[0.09] p-3 sm:p-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                          <div className="relative flex-1 min-w-0">
                            <Search className="w-4 h-4 text-[#FB923C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              ref={homeSearchInputRef}
                              type="search"
                              value={searchQuery}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setDetailContext(null);
                                setSelectedCollectionId(null);
                                if (!searchQuery.trim() && nextVal.trim() && selectedCategory === 'Hors-ligne (App)') {
                                  setSelectedCategory('Tous');
                                }
                                setSearchQuery(nextVal);
                              }}
                              placeholder={
                                isAdmin
                                  ? 'Rechercher dans tous les médias (titre, film, série, genre, année, dossier...)'
                                  : 'Rechercher dans tous les médias (titre, film, série, genre, année...)'
                              }
                              aria-label="Rechercher dans tout le répertoire média"
                              className="w-full pl-10 pr-16 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.09] text-xs sm:text-sm text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]/75 transition-colors min-h-[42px]"
                            />
                            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                              {searchQuery.trim() && (
                                <span className="text-[11px] font-mono tabular-nums text-[#FDBA74]">
                                  {selectedCategory === 'Sagas & Suites'
                                    ? filteredCollections.length
                                    : filteredCatalog.length}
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

                          {(Boolean(searchQuery.trim()) ||
                            selectedCategory !== 'Tous' ||
                            selectedGenre !== 'Tous' ||
                            selectedProvenance !== 'Toutes' ||
                            Boolean(selectedCollectionId)) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSearchQuery('');
                                setSelectedCollectionId(null);
                                setSelectedCategory('Tous');
                                setSelectedGenre('Tous');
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
                                setSelectedCollectionId(null);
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
                    </section>

                    {activeDetailMedia ? (
                      <MediaDetailView
                        media={activeDetailMedia}
                        initialSeasonNumber={detailContext?.seasonNumber}
                        catalog={catalog}
                        vaultIdSet={vaultIdSet}
                        downloadingIds={downloadingIds}
                        progressMap={progressMap}
                        watchlist={watchlist}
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
                        collection={findCollectionForMedia(collections, activeDetailMedia)}
                        onOpenCollection={(collectionId) => openCollectionDetail(collectionId)}
                        onOpenCast={
                          clientPermissions.canCastTv ? () => setActiveTab('cast') : undefined
                        }
                        onPrefetchMedia={prefetchStreamTicket}
                        onToggleWatched={handleToggleWatched}
                        onToggleWatchlist={handleToggleWatchlist}
                      />
                    ) : activeCollection ? (
                      <CollectionDetailView
                        collection={activeCollection}
                        progressMap={progressMap}
                        watchlist={watchlist}
                        disableHistory={effectiveDisableHistory}
                        isAdmin={isAdmin}
                        onBack={() => setSelectedCollectionId(null)}
                        onPlay={(item, opts) => openMediaPlayer(item, opts)}
                        onSelectMedia={(item, seasonNum) => openMediaDetail(item, seasonNum)}
                        onEditMedia={(item) => setEditingMedia(item)}
                        onToggleWatched={handleToggleWatched}
                        onToggleWatchlist={handleToggleWatchlist}
                      />
                    ) : (Boolean(searchQuery.trim()) ||
                      selectedCategory !== 'Tous' ||
                      selectedGenre !== 'Tous' ||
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
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {isAdmin && provenanceOptions.length > 1 && (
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
                          </div>
                        </section>

                        {selectedCategory === 'Sagas & Suites' ? (
                          filteredCollections.length === 0 ? (
                            <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-10 text-center space-y-3">
                              <Layers className="w-8 h-8 text-[#FB923C] mx-auto" />
                              <p className="text-base font-semibold text-[#F4F5F7]">
                                Aucune saga ou suite détectée pour ce filtre
                              </p>
                              <p className="text-xs text-[#9AA3B2]">
                                Les films appartenant à une même saga (ex. Star Trek, John Wick, Matrix) sont automatiquement regroupés ici dès que 2 volets ou plus sont indexés, tout en restant 1 par 1 dans Film et leurs dossiers source.
                              </p>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                              {filteredCollections.map((col) => (
                                <article key={col.id} className="group/card relative flex flex-col space-y-2">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedCollectionId(col.id)}
                                    aria-label={`Ouvrir la saga ${col.title}`}
                                    className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/60 transition-colors shadow-md cursor-pointer"
                                  >
                                    <SagaPosterArt collection={col} size="card" />

                                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                                      <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center shadow-xl">
                                        <Play className="w-5 h-5 fill-current ml-0.5" />
                                      </span>
                                    </div>

                                    <span className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[#090B10]/85 border border-white/15 text-[10px] font-bold font-mono tabular-nums text-[#FDBA74] backdrop-blur-sm">
                                      {col.movies.length}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => setSelectedCollectionId(col.id)}
                                    className="w-full text-left px-0.5 cursor-pointer focus-visible:outline-none"
                                  >
                                    <h3 className="text-xs sm:text-sm font-semibold text-[#F4F5F7] line-clamp-2 leading-snug group-hover/card:text-[#FB923C] transition-colors">
                                      {col.title}
                                    </h3>
                                    <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate mt-0.5">
                                      {[
                                        `${col.movies.length} films`,
                                        col.yearRangeLabel,
                                        col.seriesGroups.length > 0
                                          ? `${col.seriesGroups.length} série${col.seriesGroups.length > 1 ? 's' : ''}`
                                          : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                  </button>
                                </article>
                              ))}
                            </div>
                          )
                        ) : displayedGridEntries.length === 0 ? (
                          <div className="rounded-2xl bg-[#11151E] border border-white/[0.08] p-10 text-center space-y-3">
                            <Film className="w-8 h-8 text-[#FB923C] mx-auto" />
                            <p className="text-base font-semibold text-[#F4F5F7]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Aucun média téléchargé dans le coffre hors-ligne'
                                : selectedCategory === 'À visionner'
                                  ? 'Votre liste À visionner prochainement est vide'
                                  : 'Aucun média trouvé pour cette recherche ou catégorie'}
                            </p>
                            <p className="text-xs text-[#9AA3B2]">
                              {selectedCategory === 'Hors-ligne (App)'
                                ? 'Cliquez sur « Coffre App » pour enregistrer un média localement.'
                                : selectedCategory === 'À visionner'
                                  ? 'Cliquez sur le petit + dans le coin d’une pochette pour ajouter un film ou une série à visionner prochainement.'
                                  : 'Essayez un autre mot-clé (film, série, documentaire, musique, dossier) ou réinitialisez le filtre.'}
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-6">
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                            {displayedGridEntries.slice(0, visibleGridLimit).map((group, idx) => {
                              const item = group.item;
                              const isGrouped = group.isGroupedSeries;
                              const entry = progressMap[item.id];
                              const savedSec = effectiveDisableHistory
                                ? 0
                                : entry?.positionSec || 0;
                              const itemDur = item.durationSec || entry?.durationSec || 0;
                              const progressPct =
                                !isGrouped && itemDur > 0 && savedSec > 0
                                  ? Math.min(100, Math.round((savedSec / itemDur) * 100))
                                  : 0;
                              const inVault = vaultIdSet.has(item.id);
                              const isWatched = isGrouped
                                ? isSeriesItemWatched(catalog, item, progressMap)
                                : isWatchEntryCompleted(entry, item.durationSec);
                              const inWatchlist = isMediaInWatchlist(watchlist, item, isGrouped);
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
                                <article key={item.id} className="group/card relative flex flex-col space-y-2">
                                  <div className="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-[#151923] border border-white/[0.08] group-hover/card:border-[#FB923C]/55 transition-colors shadow-md">
                                    <button
                                      type="button"
                                      onClick={() => openMediaDetail(item)}
                                      className="block w-full h-full text-left cursor-pointer focus-visible:outline-none"
                                      aria-label={`Ouvrir ${displayTitle}`}
                                    >
                                      {coverSrc ? (
                                        <img
                                          src={getFastCoverUrl(coverSrc, 'thumb')}
                                          alt={displayTitle}
                                          referrerPolicy="no-referrer"
                                          loading={idx < 12 ? 'eager' : 'lazy'}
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

                                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover/card:opacity-100 transition-opacity flex items-center justify-center">
                                        <span className="w-11 h-11 rounded-full playon-btn-primary flex items-center justify-center">
                                          <Play className="w-5 h-5 fill-current ml-0.5" />
                                        </span>
                                      </div>

                                      {progressPct > 0 && !isWatched && (
                                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                                          <div className="h-full w-full bg-white/20">
                                            <div
                                              className="h-full playon-gradient-bar"
                                              style={{ width: `${Math.max(4, progressPct)}%` }}
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </button>

                                    {/* Top-left corner: À visionner prochainement (+) */}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleToggleWatchlist(item, isGrouped);
                                      }}
                                      aria-label={
                                        inWatchlist
                                          ? `Retirer ${displayTitle} de À visionner prochainement`
                                          : `Ajouter ${displayTitle} à visionner prochainement`
                                      }
                                      title={
                                        inWatchlist
                                          ? 'Dans À visionner prochainement (cliquer pour retirer)'
                                          : 'Ajouter à visionner prochainement'
                                      }
                                      className={`absolute top-2 left-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all cursor-pointer ${
                                        inWatchlist
                                          ? 'bg-[#FB923C] border-[#FDE047]/60 text-[#090B10] shadow-md opacity-100'
                                          : 'bg-[#090B10]/75 border-white/20 text-[#F4F5F7] hover:border-[#FB923C] hover:text-[#FB923C] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100'
                                      }`}
                                    >
                                      {inWatchlist ? (
                                        <Bookmark className="w-3.5 h-3.5 fill-current" />
                                      ) : (
                                        <Plus className="w-4 h-4 stroke-[2.5]" />
                                      )}
                                    </button>

                                    {/* Top-right corner: Vu / Non vu (✓) */}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleToggleWatched(item, isGrouped);
                                      }}
                                      aria-label={
                                        isWatched
                                          ? `Retirer le statut vu pour ${displayTitle}`
                                          : `Marquer ${displayTitle} comme vu`
                                      }
                                      title={
                                        isWatched
                                          ? 'Vu · cliquer pour retirer le vu'
                                          : 'Marquer comme vu'
                                      }
                                      className={`absolute top-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md border transition-all cursor-pointer ${
                                        isWatched
                                          ? 'playon-gradient-bg border-white/30 text-[#090B10] shadow-md opacity-100'
                                          : 'bg-[#090B10]/75 border-white/20 text-[#F4F5F7]/85 hover:border-[#22C55E] hover:text-[#22C55E] opacity-85 sm:opacity-0 sm:group-hover/card:opacity-100 focus-visible:opacity-100'
                                      }`}
                                    >
                                      <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                                    </button>

                                    {inVault && (
                                      <div
                                        className="pointer-events-none absolute bottom-2.5 right-2 z-10 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm border bg-[#22C55E]/90 border-[#22C55E] text-[#090B10]"
                                        title="Disponible hors-ligne"
                                      >
                                        <Lock className="w-3 h-3" />
                                      </div>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => openMediaDetail(item)}
                                    className="w-full text-left px-0.5 cursor-pointer focus-visible:outline-none"
                                  >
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
                        watchlist={watchlist}
                        activeProfileName={activeProfile?.name}
                        isAdmin={isAdmin}
                        shuffleSeed={launchShuffleSeed}
                        collections={collections}
                        onReshuffleFeatured={() => setLaunchShuffleSeed(createRandomShuffleSeed())}
                        onPlay={(item, trailer) => openMediaPlayer(item, Boolean(trailer))}
                        onOpenDetail={(item) => openMediaDetail(item)}
                        onOpenCollection={(collectionId) => openCollectionDetail(collectionId)}
                        onOpenSagasCategory={() => {
                          setDetailContext(null);
                          setSelectedCollectionId(null);
                          setSelectedCategory('Sagas & Suites');
                          setSelectedGenre('Tous');
                          setSelectedProvenance('Toutes');
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onOpenFeaturedMovies={() => {
                          setDetailContext(null);
                          setSelectedCollectionId(null);
                          setSelectedCategory('Films à l’affiche');
                          setSelectedGenre('Tous');
                          setSelectedProvenance('Toutes');
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        onOpenFeaturedSeries={() => {
                          setDetailContext(null);
                          setSelectedCollectionId(null);
                          setSelectedCategory('Séries à l’affiche');
                          setSelectedGenre('Tous');
                          setSelectedProvenance('Toutes');
                          setActiveTab('home');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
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
                        onClearProgress={isAdmin ? handleClearWatchProgress : undefined}
                        onOpenHistory={
                          effectiveDisableHistory ? undefined : () => openFamilyModal('history')
                        }
                        onToggleWatched={handleToggleWatched}
                        onToggleWatchlist={handleToggleWatchlist}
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
              canClaimOwnerAdmin={Boolean(authState.canClaimOwnerAdmin)}
              allowSelfRegistration={authState.allowSelfRegistration}
              requireInviteCode={authState.requireInviteCode}
              initialInviteCode={initialInviteCode}
              serverName={network?.serverName || 'PlayOn'}
              network={network}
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
        canChangeTranscode={clientPermissions.canChangeTranscode}
        authToken={authToken}
        streamTicket={playingTicket}
        ticketLoading={playingTicketLoading}
        activeProfileId={activeProfileId}
        playerPreferences={playerPreferences}
        onUpdatePlayerPreferences={handleUpdatePlayerPreferences}
        onResetPlayerPreferences={handleResetPlayerPreferences}
        onProgressUpdated={handlePlayerProgressUpdated}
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
        onUploaded={(item) => {
          setCatalog((prev) => [item, ...prev.filter((entry) => entry.id !== item.id)]);
          void refreshCatalog();
        }}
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
        canManageProfiles={canManageFamilyProfiles}
        clientIp={authState.clientIp}
        onClose={() => setFamilyModalOpen(false)}
        onSelectProfile={handleSelectProfile}
        onProfilesChanged={() => refreshFamilyProfiles()}
        onOpenAuthModal={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        onPlayMedia={(item) => openMediaPlayer(item, false)}
        onClearProgress={isAdmin ? handleClearWatchProgress : undefined}
        onClearAllProgress={isAdmin ? handleClearAllWatchProgress : undefined}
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
        canManageProfiles={canManageFamilyProfiles && appMode !== 'tv'}
        onSelectProfile={handleSelectProfile}
        onComplete={() => setSplashOpen(false)}
        onOpenManageProfiles={() => openFamilyModal('profiles')}
      />
      {renderAppShell()}
    </>
  );
}
