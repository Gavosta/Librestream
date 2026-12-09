import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Clock,
  Film,
  History,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Music,
  Pencil,
  Play,
  Plus,
  Server,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AuthState, FamilyProfile, MediaItem, WatchProgressEntry } from '../types/media';
import {
  formatDuration,
  formatHistoryTimestamp,
  formatSeriesEpisodeLabel,
} from '../utils/format';

const AVATAR_COLORS = ['#FB923C', '#38BDF8', '#22C55E', '#FB7185', '#A855F7'];

interface FamilySpaceModalProps {
  open: boolean;
  initialTab?: 'profiles' | 'history';
  authState: AuthState;
  authToken: string | null;
  profiles: FamilyProfile[];
  activeProfileId: string;
  catalog: MediaItem[];
  progressMap: Record<string, WatchProgressEntry>;
  disableHistory?: boolean;
  canManageProfiles?: boolean;
  isRemoteClientOnly?: boolean;
  onClose: () => void;
  onSelectProfile: (profile: FamilyProfile) => void;
  onProfilesChanged: () => Promise<void>;
  onOpenAuthModal: () => void;
  onOpenServerSwitcher?: () => void;
  onLogout: () => void;
  onPlayMedia?: (item: MediaItem) => void;
  onClearProgress?: (mediaId: string) => void;
  onClearAllProgress?: () => void;
}

export function FamilySpaceModal({
  open,
  initialTab = 'profiles',
  authState,
  authToken,
  profiles,
  activeProfileId,
  catalog,
  progressMap,
  disableHistory = false,
  canManageProfiles = true,
  isRemoteClientOnly = false,
  onClose,
  onSelectProfile,
  onProfilesChanged,
  onOpenAuthModal,
  onOpenServerSwitcher,
  onLogout,
  onPlayMedia,
  onClearProgress,
  onClearAllProgress,
}: FamilySpaceModalProps) {
  const [tab, setTab] = useState<'profiles' | 'history'>(
    disableHistory ? 'profiles' : initialTab
  );
  const [unlockedIds, setUnlockedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (open) {
      setTab(disableHistory ? 'profiles' : initialTab);
    }
  }, [open, initialTab, disableHistory]);

  // Add Member / Self-service Profile creation state
  const [nameInput, setNameInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [selectedColor, setSelectedColor] = useState(AVATAR_COLORS[1]);
  const [isKids, setIsKids] = useState(false);
  const [createRemoteLogin, setCreateRemoteLogin] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // PIN Prompt when switching to or deleting a protected profile
  const [pinTarget, setPinTarget] = useState<{
    mode: 'switch' | 'delete';
    profile: FamilyProfile;
  } | null>(null);
  const [pinCheckInput, setPinCheckInput] = useState('');
  const [pinCheckError, setPinCheckError] = useState('');
  const [pinCheckBusy, setPinCheckBusy] = useState(false);

  // Edit active profile / NIP state
  const [editingActive, setEditingActive] = useState(false);
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editColor, setEditColor] = useState(AVATAR_COLORS[0]);
  const [editCurrentPin, setEditCurrentPin] = useState('');
  const [editNewPin, setEditNewPin] = useState('');
  const [editRemovePin, setEditRemovePin] = useState(false);
  const [editBusy, setEditBusy] = useState(false);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) || profiles[0] || null;

  const historyRows = useMemo(() => {
    const catalogMap = new Map(catalog.map((item) => [item.id, item]));
    return Object.values(progressMap)
      .filter((entry) => entry && entry.positionSec >= 1)
      .map((entry) => {
        const mediaItem = catalogMap.get(entry.mediaId);
        const title = mediaItem?.title || entry.title || 'Média écouté';
        const posterUrl = mediaItem?.posterUrl || entry.posterUrl || '';
        const category = mediaItem?.category || entry.category || 'Média';
        const mediaKind = mediaItem?.mediaKind || entry.mediaKind || 'video';
        const seriesName = mediaItem?.seriesName ?? entry.seriesName;
        const seasonNumber = mediaItem?.seasonNumber ?? entry.seasonNumber;
        const episodeNumber = mediaItem?.episodeNumber ?? entry.episodeNumber;
        const artistName = mediaItem?.artistName ?? entry.artistName;
        const durationSec = mediaItem?.durationSec || entry.durationSec || 0;
        const seriesLabel = formatSeriesEpisodeLabel({
          seriesName,
          seasonNumber,
          episodeNumber,
        });
        const pct =
          durationSec > 0
            ? Math.min(100, Math.max(2, Math.round((entry.positionSec / durationSec) * 100)))
            : 0;
        const isCompleted = durationSec > 0 && entry.positionSec / durationSec >= 0.95;

        return {
          entry,
          mediaItem,
          title,
          posterUrl,
          category,
          mediaKind,
          seriesLabel,
          artistName,
          durationSec,
          pct,
          isCompleted,
        };
      })
      .sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));
  }, [catalog, progressMap]);

  if (!open) return null;

  const isAdmin = !authState.hasAdmin || authState.user?.role === 'admin';
  const canCreateRemoteLogin = isAdmin || authState.allowSelfRegistration;

  const startEditActive = () => {
    if (!activeProfile) return;
    setEditName(activeProfile.name);
    setEditUsername(activeProfile.username || activeProfile.linkedUsername || '');
    setEditColor(activeProfile.avatarColor || AVATAR_COLORS[0]);
    setEditCurrentPin('');
    setEditNewPin('');
    setEditRemovePin(false);
    setError('');
    setFeedback('');
    setEditingActive((v) => !v);
  };

  const handleSaveActiveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProfile) return;
    setEditBusy(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/family/profiles/${encodeURIComponent(activeProfile.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: editName.trim(),
          username: editUsername.trim().toLowerCase(),
          avatarColor: editColor,
          currentPin: editCurrentPin.trim() || undefined,
          newPin: !editRemovePin && editNewPin.trim() ? editNewPin.trim() : undefined,
          removePin: editRemovePin,
        }),
      });
      const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
      if (!res.ok) {
        setError(data.error || 'Impossible de mettre à jour le profil.');
        return;
      }
      setEditingActive(false);
      setFeedback('Profil et code NIP mis à jour.');
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de la mise à jour.');
    } finally {
      setEditBusy(false);
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    setBusy(true);
    setError('');
    setFeedback('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const cleanUsername = usernameInput.trim().toLowerCase();
      const cleanPin = pinInput.trim();

      if (createRemoteLogin && isAdmin) {
        const res = await fetch('/api/users/family', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            displayName: nameInput.trim(),
            username: cleanUsername,
            password: passwordInput,
            avatarColor: selectedColor,
            isKids,
            pin: cleanPin || undefined,
          }),
        });
        const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
        if (!res.ok) {
          setError(data.error || 'Impossible de créer le profil membre.');
          return;
        }
        if (data.profile) {
          setUnlockedIds((prev) => new Set(prev).add(data.profile!.id));
          onSelectProfile(data.profile);
        }
        setFeedback(`Profil "${nameInput.trim()}" créé avec accès distant.`);
      } else {
        const res = await fetch('/api/family/profiles', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: nameInput.trim(),
            username: cleanUsername || undefined,
            avatarColor: selectedColor,
            isKids,
            pin: cleanPin || undefined,
            createAccount: createRemoteLogin && Boolean(passwordInput),
            password: createRemoteLogin ? passwordInput : undefined,
          }),
        });
        const data = (await res.json()) as { profile?: FamilyProfile; error?: string };
        if (!res.ok) {
          setError(data.error || 'Impossible de créer ce profil.');
          return;
        }
        if (data.profile) {
          setUnlockedIds((prev) => new Set(prev).add(data.profile!.id));
          onSelectProfile(data.profile);
        }
        setFeedback(`Profil "${nameInput.trim()}" ajouté au foyer.`);
      }

      setNameInput('');
      setUsernameInput('');
      setPinInput('');
      setPasswordInput('');
      setIsKids(false);
      setCreateRemoteLogin(false);
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de la création du profil.');
    } finally {
      setBusy(false);
    }
  };

  const handleClickProfile = (profile: FamilyProfile) => {
    if (profile.hasPin && profile.id !== activeProfileId && !unlockedIds.has(profile.id)) {
      setPinTarget({ mode: 'switch', profile });
      setPinCheckInput('');
      setPinCheckError('');
      return;
    }
    onSelectProfile(profile);
    onClose();
  };

  const handleDeleteProfile = async (profile: FamilyProfile, suppliedPin?: string) => {
    setError('');
    if (profile.hasPin && !isAdmin && !suppliedPin) {
      setPinTarget({ mode: 'delete', profile });
      setPinCheckInput('');
      setPinCheckError('');
      return;
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/family/profiles/${encodeURIComponent(profile.id)}`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ pin: suppliedPin || undefined }),
    });
    if (res.ok) {
      setPinTarget(null);
      await onProfilesChanged();
    } else {
      const data = (await res.json()) as { error?: string };
      if (pinTarget) {
        setPinCheckError(data.error || 'Code NIP incorrect.');
      } else {
        setError(data.error || 'Impossible de supprimer ce profil.');
      }
    }
  };

  const handleSubmitPinPrompt = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinTarget) return;
    setPinCheckBusy(true);
    setPinCheckError('');

    try {
      if (pinTarget.mode === 'delete') {
        await handleDeleteProfile(pinTarget.profile, pinCheckInput.trim());
        return;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(
        `/api/family/profiles/${encodeURIComponent(pinTarget.profile.id)}/verify-pin`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ pin: pinCheckInput.trim() }),
        }
      );
      const data = (await res.json()) as { verified?: boolean; error?: string };
      if (!res.ok || !data.verified) {
        setPinCheckError(data.error || 'Code NIP incorrect.');
        return;
      }
      setUnlockedIds((prev) => new Set(prev).add(pinTarget.profile.id));
      const target = pinTarget.profile;
      setPinTarget(null);
      setPinCheckInput('');
      onSelectProfile(target);
      onClose();
    } catch {
      setPinCheckError('Impossible de vérifier le NIP.');
    } finally {
      setPinCheckBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Espace Profils, Foyer et Historique des écoutes"
    >
      <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto playon-scroll bg-[#11151E] border border-white/10 rounded-2xl my-auto shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#FB923C]" />
            <div>
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Mon Profil, Foyer &amp; Historique
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Créez votre profil, ajoutez les membres du même foyer avec NIP optionnel et consultez vos écoutes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-navigation tabs */}
        <div className="px-6 pt-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#090B10] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setTab('profiles')}
              className={`flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                tab === 'profiles'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Profils &amp; Foyer ({profiles.length})</span>
            </button>
            {!disableHistory && (
              <button
                type="button"
                onClick={() => setTab('history')}
                className={`flex-1 inline-flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  tab === 'history'
                    ? 'playon-btn-primary'
                    : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Historique des écoutes ({historyRows.length})</span>
              </button>
            )}
          </div>
        </div>

        {tab === 'profiles' ? (
          <div className="p-6 space-y-6">
            {/* Account Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <div className="space-y-0.5">
                {authState.user ? (
                  <>
                    <p className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                      <Shield className="w-4 h-4 text-[#22C55E]" />
                      <span>{authState.user.displayName}</span>
                      <span className="text-xs font-mono text-[#9AA3B2]">
                        (@{authState.user.username})
                      </span>
                    </p>
                    <p className="text-xs text-[#9AA3B2]">
                      {authState.user.role === 'admin'
                        ? 'Compte Hôte Administrateur · Accès complet'
                        : 'Compte Membre / Spectateur'}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-[#F4F5F7]">Espace Foyer Local</p>
                    <p className="text-xs text-[#9AA3B2]">
                      Créez votre profil ou connectez-vous pour synchroniser vos écoutes sur PC, Mobile APK et TV.
                    </p>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isRemoteClientOnly && onOpenServerSwitcher && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenServerSwitcher();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5" />
                    <span>Changer serveur</span>
                  </button>
                )}

                {authState.user ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onLogout();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs font-medium text-[#EF4444] hover:bg-white/10 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Déconnexion</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAuthModal();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Connexion / Compte</span>
                  </button>
                )}
              </div>
            </div>

            {/* PIN Verification Prompt */}
            {pinTarget && (
              <form
                onSubmit={handleSubmitPinPrompt}
                className="p-4 rounded-xl bg-[#171C28] border border-[#FB923C]/50 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F5F7]">
                    <KeyRound className="w-4 h-4 text-[#FB923C]" />
                    <span>
                      {pinTarget.mode === 'delete'
                        ? `Confirmer la suppression de ${pinTarget.profile.name}`
                        : `Code NIP requis pour ${pinTarget.profile.name}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPinTarget(null)}
                    className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Annuler
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    inputMode="numeric"
                    autoFocus
                    required
                    value={pinCheckInput}
                    onChange={(e) => setPinCheckInput(e.target.value)}
                    placeholder="Entrez le code NIP..."
                    className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-[#090B10] border border-white/15 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <button
                    type="submit"
                    disabled={pinCheckBusy}
                    className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                  >
                    {pinCheckBusy
                      ? 'Vérification...'
                      : pinTarget.mode === 'delete'
                        ? 'Supprimer'
                        : 'Déverrouiller'}
                  </button>
                </div>
                {pinCheckError && <p className="text-xs text-[#EF4444]">{pinCheckError}</p>}
              </form>
            )}

            {/* Family Members Grid */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                  Membres du même foyer ({profiles.length})
                </h3>
                {activeProfile && canManageProfiles && (
                  <button
                    type="button"
                    onClick={startEditActive}
                    className="inline-flex items-center gap-1.5 text-xs text-[#FDBA74] hover:text-[#FB923C] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{editingActive ? 'Fermer l’édition' : `Modifier ${activeProfile.name} / NIP`}</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {profiles.map((profile) => {
                  const isActive = profile.id === activeProfileId;
                  const initial = profile.name.slice(0, 1).toUpperCase() || 'M';
                  const handle = profile.username || profile.linkedUsername;
                  return (
                    <div
                      key={profile.id}
                      className={`relative group rounded-xl border p-3.5 flex items-center gap-3 transition-colors ${
                        isActive
                          ? 'bg-[#171C28] border-[#FB923C]'
                          : 'bg-[#090B10] border-white/[0.08] hover:border-white/25'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleClickProfile(profile)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <span
                          className="w-10 h-10 rounded-full text-[#090B10] font-bold text-sm flex items-center justify-center shrink-0 relative"
                          style={{ backgroundColor: profile.avatarColor || '#FB923C' }}
                        >
                          {initial}
                          {profile.hasPin && (
                            <span
                              title="Profil protégé par NIP"
                              className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#090B10] border border-white/20 flex items-center justify-center text-[#FB923C]"
                            >
                              <Lock className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                            {profile.name}
                          </p>
                          <p className="text-[11px] text-[#9AA3B2] truncate">
                            {handle ? `@${handle}` : 'Membre foyer'}
                            {profile.isKids ? ' · Enfant' : ''}
                          </p>
                        </div>
                      </button>

                      {isActive ? (
                        <Check className="w-4 h-4 text-[#FB923C] shrink-0" />
                      ) : (
                        canManageProfiles &&
                        profiles.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteProfile(profile)}
                            aria-label={`Supprimer ${profile.name}`}
                            className="p-1.5 rounded text-[#6B7280] hover:text-[#EF4444] opacity-80 group-hover:opacity-100 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Active Profile Edit / NIP Settings */}
            {canManageProfiles && editingActive && activeProfile && (
              <form
                onSubmit={handleSaveActiveEdit}
                className="p-4 rounded-xl bg-[#090B10] border border-[#FB923C]/35 space-y-3"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
                  <KeyRound className="w-4 h-4 text-[#FB923C]" />
                  <span>Modifier le profil actif ({activeProfile.name}) &amp; NIP</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="edit-prof-name" className="block text-[11px] text-[#9AA3B2]">
                      Prénom / Nom affiché
                    </label>
                    <input
                      id="edit-prof-name"
                      type="text"
                      required
                      maxLength={40}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="edit-prof-user" className="block text-[11px] text-[#9AA3B2]">
                      Nom d’utilisateur (@identifiant)
                    </label>
                    <input
                      id="edit-prof-user"
                      type="text"
                      maxLength={32}
                      value={editUsername}
                      onChange={(e) => setEditUsername(e.target.value)}
                      placeholder="ex. sophie.foyer"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activeProfile.hasPin && !isAdmin && (
                    <div className="space-y-1">
                      <label htmlFor="edit-cur-pin" className="block text-[11px] text-[#9AA3B2]">
                        NIP actuel requis
                      </label>
                      <input
                        id="edit-cur-pin"
                        type="password"
                        inputMode="numeric"
                        required
                        value={editCurrentPin}
                        onChange={(e) => setEditCurrentPin(e.target.value)}
                        placeholder="NIP actuel"
                        className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <label htmlFor="edit-new-pin" className="block text-[11px] text-[#9AA3B2]">
                      {activeProfile.hasPin ? 'Nouveau NIP (optionnel)' : 'Définir un NIP (4+ car., optionnel)'}
                    </label>
                    <input
                      id="edit-new-pin"
                      type="password"
                      inputMode="numeric"
                      disabled={editRemovePin}
                      maxLength={12}
                      value={editNewPin}
                      onChange={(e) => setEditNewPin(e.target.value)}
                      placeholder="Laissez vide pour conserver"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] disabled:opacity-40 focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>

                {activeProfile.hasPin && (
                  <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editRemovePin}
                      onChange={(e) => setEditRemovePin(e.target.checked)}
                      className="accent-[#FB923C] w-4 h-4"
                    />
                    <span>Retirer le code NIP de ce profil</span>
                  </label>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingActive(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={editBusy}
                    className="px-4 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                  >
                    {editBusy ? 'Enregistrement...' : 'Enregistrer'}
                  </button>
                </div>
              </form>
            )}

            {/* Self-service Profile & Household Member Creation Form */}
            {canManageProfiles ? (
              <form
                onSubmit={handleAddMember}
                className="p-4 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-4"
              >
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#FB923C]" />
                  <h3 className="text-sm font-semibold text-[#F4F5F7]">
                    Créer mon profil ou ajouter un membre du même foyer
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="fam-name" className="block text-xs text-[#9AA3B2]">
                      Prénom / Nom affiché
                    </label>
                    <input
                      id="fam-name"
                      type="text"
                      required
                      maxLength={40}
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="ex. Sophie, Léo, Papa..."
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="fam-username" className="block text-xs text-[#9AA3B2]">
                      Nom d’utilisateur choisi (@identifiant)
                    </label>
                    <input
                      id="fam-username"
                      type="text"
                      maxLength={32}
                      value={usernameInput}
                      onChange={(e) => setUsernameInput(e.target.value)}
                      placeholder="ex. sophie.foyer"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="fam-pin" className="block text-xs text-[#9AA3B2]">
                      Code NIP (si désiré · 4 à 12 caractères)
                    </label>
                    <input
                      id="fam-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={12}
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      placeholder="Optionnel (ex. 1234)"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>

                  <div className="space-y-1">
                    <span className="block text-xs text-[#9AA3B2]">Couleur d’avatar</span>
                    <div className="flex items-center gap-2 pt-1.5">
                      {AVATAR_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setSelectedColor(hex)}
                          aria-label={`Couleur ${hex}`}
                          className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                            selectedColor === hex ? 'ring-2 ring-white scale-110' : 'opacity-75'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isKids}
                      onChange={(e) => setIsKids(e.target.checked)}
                      className="accent-[#FB923C] w-4 h-4"
                    />
                    <span>Profil Enfant</span>
                  </label>

                  {canCreateRemoteLogin && (
                    <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={createRemoteLogin}
                        onChange={(e) => setCreateRemoteLogin(e.target.checked)}
                        className="accent-[#FB923C] w-4 h-4"
                      />
                      <span>
                        Ajouter aussi un mot de passe pour connexion distante (PC / Mobile APK)
                      </span>
                    </label>
                  )}
                </div>

                {createRemoteLogin && canCreateRemoteLogin && (
                  <div className="pt-1">
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Mot de passe de connexion distante (6+ car.)"
                      className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                )}

                {error && <p className="text-xs text-[#EF4444]">{error}</p>}
                {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{busy ? 'Création en cours...' : 'Créer le profil / Ajouter au foyer'}</span>
                </button>
              </form>
            ) : (
              <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] text-xs text-[#9AA3B2]">
                La création et la modification des profils foyer sont limitées par l’administrateur pour ce compte.
              </div>
            )}
          </div>
        ) : (
          /* Listening & Watching History Tab */
          <div className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#FB923C]" />
                  <span>
                    Historique de {activeProfile?.name || 'ce profil'}
                  </span>
                </h3>
                <p className="text-xs text-[#9AA3B2]">
                  Titres lus, pochettes (cover art), séries, saisons et épisodes pour ce profil.
                </p>
              </div>

              {historyRows.length > 0 && onClearAllProgress && (
                <button
                  type="button"
                  onClick={onClearAllProgress}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Effacer tout l’historique</span>
                </button>
              )}
            </div>

            {disableHistory && (
              <div className="p-3.5 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#9AA3B2]">
                Le mode éphémère (sans historique) est activé dans la configuration serveur.
              </div>
            )}

            {historyRows.length === 0 ? (
              <div className="p-10 rounded-xl bg-[#090B10] border border-white/[0.06] text-center space-y-2">
                <History className="w-8 h-8 text-[#6B7280] mx-auto" />
                <p className="text-sm font-semibold text-[#F4F5F7]">
                  Aucune écoute enregistrée pour ce profil
                </p>
                <p className="text-xs text-[#9AA3B2]">
                  Lancez un film, une série ou une piste audio pour retrouver ici son titre, sa pochette et l’épisode suivi.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[55vh] overflow-y-auto playon-scroll pr-1">
                {historyRows.map(
                  ({
                    entry,
                    mediaItem,
                    title,
                    posterUrl,
                    category,
                    mediaKind,
                    seriesLabel,
                    artistName,
                    durationSec,
                    pct,
                    isCompleted,
                  }) => (
                    <div
                      key={entry.mediaId}
                      className="flex items-center gap-3.5 p-3 rounded-xl bg-[#090B10] border border-white/[0.08] hover:border-white/20 transition-colors"
                    >
                      {/* Cover Art Thumbnail */}
                      <button
                        type="button"
                        disabled={!mediaItem || !onPlayMedia}
                        onClick={() => {
                          if (mediaItem && onPlayMedia) {
                            onPlayMedia(mediaItem);
                            onClose();
                          }
                        }}
                        className="relative w-12 h-[72px] sm:w-14 sm:h-[84px] rounded-lg overflow-hidden bg-[#171C28] border border-white/10 shrink-0 group cursor-pointer disabled:cursor-default"
                      >
                        {(mediaItem?.posterUrl || posterUrl || mediaItem?.backdropUrl) ? (
                          <img
                            src={mediaItem?.posterUrl || posterUrl || mediaItem?.backdropUrl}
                            alt={title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#171C28] to-[#090B10]">
                            {mediaKind === 'audio' ? (
                              <Music className="w-5 h-5 text-[#FB923C]" />
                            ) : (
                              <Film className="w-5 h-5 text-[#FB923C]" />
                            )}
                          </div>
                        )}
                        {mediaItem && onPlayMedia && (
                          <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <Play className="w-5 h-5 text-[#FDBA74] fill-current" />
                          </span>
                        )}
                        {pct > 0 && (
                          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/60">
                            <div className="h-full w-full bg-white/20">
                              <div
                                className="h-full playon-gradient-bar"
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </button>

                      {/* Title, Series + Season/Episode, Timestamp */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-[#F4F5F7] truncate">{title}</p>
                          {isCompleted && (
                            <span className="px-1.5 py-0.5 rounded bg-[#22C55E]/15 text-[10px] font-medium text-[#22C55E] shrink-0">
                              Terminé
                            </span>
                          )}
                        </div>

                        {seriesLabel ? (
                          <p className="text-xs font-medium text-[#FDBA74] truncate">
                            {seriesLabel}
                          </p>
                        ) : (
                          <p className="text-xs text-[#9AA3B2] truncate">
                            {category}
                            {artistName ? ` · ${artistName}` : ''}
                          </p>
                        )}

                        <p className="text-[11px] font-mono text-[#9AA3B2] tabular-nums truncate">
                          {formatDuration(entry.positionSec)}
                          {durationSec > 0 ? ` / ${formatDuration(durationSec)}` : ''}
                          {entry.updatedAt ? ` · ${formatHistoryTimestamp(entry.updatedAt)}` : ''}
                        </p>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        {mediaItem && onPlayMedia && (
                          <button
                            type="button"
                            onClick={() => {
                              onPlayMedia(mediaItem);
                              onClose();
                            }}
                            title="Reprendre la lecture"
                            className="p-2 rounded-lg bg-[#171C28] text-[#FDBA74] hover:bg-[#FB923C] hover:text-[#090B10] transition-colors cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                          </button>
                        )}
                        {onClearProgress && (
                          <button
                            type="button"
                            onClick={() => onClearProgress(entry.mediaId)}
                            title="Retirer de l’historique"
                            aria-label={`Retirer ${title} de l’historique`}
                            className="p-2 rounded-lg text-[#6B7280] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
