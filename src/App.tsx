import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cast,
  Download,
  Film,
  Lock,
  LogOut,
  Music,
  Pencil,
  Play,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AuthGatePanel } from './components/AuthGatePanel';
import { CastView } from './components/CastView';
import { DownloadsView } from './components/DownloadsView';
import { EditMediaModal } from './components/EditMediaModal';
import { NetworkPrivacyView } from './components/NetworkPrivacyView';
import { TvReceiverScreen } from './components/TvReceiverScreen';
import { UploadModal } from './components/UploadModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import type {
  AuthState,
  CastSessionState,
  MediaCategory,
  MediaItem,
  NetworkStatus,
  PrivacyConfig,
  PublicUser,
  WatchPartyState,
} from './types/media';
import { formatBytes, formatDuration, getSavedProgress } from './utils/format';
import {
  downloadMediaToVault,
  listVaultMedia,
  removeVaultMedia,
  type VaultEntryMeta,
} from './utils/offlineVault';

type AppTab = 'library' | 'cast' | 'downloads' | 'network';
type FilterTab = 'Tous' | MediaCategory | 'Hors-ligne (App)';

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
  const initialTvMode = initialParams?.get('mode') === 'tv';
  const initialPartyCode = initialParams?.get('party')?.trim().toUpperCase() || '';

  const [tvMode, setTvMode] = useState<boolean>(initialTvMode);
  const [activeTab, setActiveTab] = useState<AppTab>('library');

  const [authState, setAuthState] = useState<AuthState>({
    hasAdmin: false,
    requireAuthForMedia: false,
    allowSelfRegistration: true,
    user: null,
  });
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [isLocked, setIsLocked] = useState(false);

  const [catalog, setCatalog] = useState<MediaItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [privacy, setPrivacy] = useState<PrivacyConfig | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<FilterTab>('Tous');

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

  const refreshVault = async () => {
    try {
      const items = await listVaultMedia();
      setVaultEntries(items);
    } catch {
      // Ignore
    }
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
      const [meRes, mediaRes, netRes, privRes, authRes] = await Promise.all([
        fetch('/api/auth/me', { headers }),
        fetch('/api/media', { headers }),
        fetch('/api/network'),
        fetch('/api/privacy'),
        fetch('/api/auth/status', { headers }),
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

  const isAdmin = !authState.hasAdmin || authState.user?.role === 'admin';
  const isBlockedByAuthGate = authState.requireAuthForMedia && !authState.user;

  const vaultIdSet = useMemo(
    () => new Set(vaultEntries.map((entry) => entry.mediaId)),
    [vaultEntries]
  );

  const fetchStreamTicket = async (mediaId: string): Promise<string | null> => {
    if (!authToken) return null;
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/stream-ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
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
    }));
    if (data.token) {
      setAuthToken(data.token);
      setIsLocked(false);
    }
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

  if (tvMode) {
    return (
      <TvReceiverScreen
        catalog={catalog}
        onExitTvMode={() => {
          setTvMode(false);
          if (window.location.search.includes('mode=tv')) {
            window.history.replaceState({}, '', '/');
          }
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#F4F5F7] flex flex-col">
      {/* Top Bar Contract: Zone 1 Brand — Zone 2 4 Nav Links — Zone 3 1 Primary Action */}
      <header className="sticky top-0 z-30 bg-[#0B0D12]/90 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('library')}
            className="font-display text-lg font-bold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0 cursor-pointer"
          >
            LibreStream
          </button>

          <nav
            aria-label="Navigation principale"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {(
              [
                ['library', 'Bibliothèque'],
                ['cast', 'Diffusion TV'],
                ['downloads', 'Applications'],
                ['network', 'Hôte Windows & Comptes'],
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

          {isBlockedByAuthGate ? (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Connexion</span>
            </button>
          ) : isAdmin ? (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Importer un média</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#181D29] border border-white/15 text-[#F4F5F7] text-xs font-semibold hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Déconnexion</span>
            </button>
          )}
        </div>

        <nav
          aria-label="Navigation mobile"
          className="md:hidden flex items-center gap-4 px-6 pb-2.5 overflow-x-auto text-xs font-medium border-t border-white/[0.05]"
        >
          {(
            [
              ['library', 'Bibliothèque'],
              ['cast', 'Diffusion TV'],
              ['downloads', 'Applications'],
              ['network', 'Hôte Windows & Comptes'],
            ] as Array<[AppTab, string]>
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`pt-2 pb-1 whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === tab
                  ? 'text-[#F4F5F7] border-[#E5A93C]'
                  : 'text-[#9AA3B2] border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 md:py-10 space-y-10">
        {/* If Auth Gate is active and user is not logged in, show Sign-Up / Login Gate on Library & Cast */}
        {isBlockedByAuthGate && (activeTab === 'library' || activeTab === 'cast') ? (
          <AuthGatePanel
            hasAdmin={authState.hasAdmin}
            allowSelfRegistration={authState.allowSelfRegistration}
            serverName={network?.serverName || 'LibreStream'}
            onAuthenticated={handleAuthenticated}
          />
        ) : (
          <>
            {activeTab === 'library' && (
              <>
                {!authState.hasAdmin && (
                  <div className="rounded-xl bg-[#12161F] border border-[#E5A93C]/35 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-[#F4F5F7]">
                        Activez votre compte Hôte pour ouvrir l’inscription à vos utilisateurs
                      </p>
                      <p className="text-xs text-[#9AA3B2]">
                        Une fois activé, toute personne ayant votre lien pourra créer son identifiant et mot de passe pour accéder à vos médias.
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

                {featuredItem && !searchQuery && selectedCategory === 'Tous' && (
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

                <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-[#12161F] border border-white/[0.08] overflow-x-auto">
                    {CATEGORY_TABS.map((cat) => (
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

                {loadingCatalog ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="rounded-xl bg-[#12161F] border border-white/[0.08] overflow-hidden animate-pulse"
                      >
                        <div className="aspect-video bg-[#181D29]" />
                        <div className="p-4 space-y-2">
                          <div className="h-4 w-2/3 bg-[#181D29] rounded" />
                          <div className="h-3 w-1/2 bg-[#181D29] rounded" />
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
                ) : filteredCatalog.length === 0 ? (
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
                      const savedSec = privacy?.disableHistory ? 0 : getSavedProgress(item.id);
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
                                {item.category} · {item.year} ·{' '}
                                {item.seriesName
                                  ? `${item.seriesName}${item.seasonNumber ? ` S${item.seasonNumber}` : ''}${item.episodeNumber ? `E${item.episodeNumber}` : ''} · `
                                  : ''}
                                {formatDuration(item.durationSec)} · {formatBytes(item.sizeBytes)}
                              </p>
                              <h2 className="text-base font-semibold text-[#F4F5F7] truncate">
                                {item.title}
                              </h2>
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
                              ) : (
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
                              )}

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
                onOpenTvMode={() => setTvMode(true)}
                onCreateWatchParty={createWatchParty}
                onJoinWatchParty={joinWatchParty}
                onOpenMedia={(item) => openMediaPlayer(item, false)}
              />
            )}
          </>
        )}

        {activeTab === 'downloads' && <DownloadsView network={network} />}

        {activeTab === 'network' && (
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

      <footer className="border-t border-white/[0.08] py-6 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#9AA3B2]">
          <p>
            LibreStream · Serveur média Windows open source auto-hébergé, sans télémétrie ni traçage.
          </p>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setTvMode(true)}
              className="hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Mode Récepteur TV (Firestick / Cast)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('downloads')}
              className="hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Serveur Windows &amp; APK
            </button>
          </div>
        </div>
      </footer>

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
        authToken={authToken}
        streamTicket={playingTicket}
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
    </div>
  );
}
