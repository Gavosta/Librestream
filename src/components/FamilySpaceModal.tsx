import { useState, type FormEvent } from 'react';
import {
  Check,
  LogIn,
  LogOut,
  Plus,
  Server,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AuthState, FamilyProfile } from '../types/media';

const AVATAR_COLORS = ['#E5A93C', '#38BDF8', '#22C55E', '#EC4899', '#A855F7'];

interface FamilySpaceModalProps {
  open: boolean;
  authState: AuthState;
  authToken: string | null;
  profiles: FamilyProfile[];
  activeProfileId: string;
  isRemoteClientOnly?: boolean;
  onClose: () => void;
  onSelectProfile: (profile: FamilyProfile) => void;
  onProfilesChanged: () => Promise<void>;
  onOpenAuthModal: () => void;
  onOpenServerSwitcher?: () => void;
  onLogout: () => void;
}

export function FamilySpaceModal({
  open,
  authState,
  authToken,
  profiles,
  activeProfileId,
  isRemoteClientOnly = false,
  onClose,
  onSelectProfile,
  onProfilesChanged,
  onOpenAuthModal,
  onOpenServerSwitcher,
  onLogout,
}: FamilySpaceModalProps) {
  const [nameInput, setNameInput] = useState('');
  const [selectedColor, setSelectedColor] = useState(AVATAR_COLORS[1]);
  const [isKids, setIsKids] = useState(false);
  const [createRemoteLogin, setCreateRemoteLogin] = useState(false);
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  if (!open) return null;

  const isAdmin = !authState.hasAdmin || authState.user?.role === 'admin';

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    setBusy(true);
    setError('');
    setFeedback('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      if (createRemoteLogin && isAdmin) {
        const res = await fetch('/api/users/family', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            displayName: nameInput.trim(),
            username: usernameInput.trim().toLowerCase(),
            password: passwordInput,
            avatarColor: selectedColor,
            isKids,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setError(data.error || 'Impossible de créer le compte membre.');
          return;
        }
        setFeedback(`Membre "${nameInput.trim()}" ajouté avec accès distant.`);
      } else {
        const res = await fetch('/api/family/profiles', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: nameInput.trim(),
            avatarColor: selectedColor,
            isKids,
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) {
          setError(data.error || 'Impossible d’ajouter ce membre.');
          return;
        }
        setFeedback(`Profil famille "${nameInput.trim()}" ajouté.`);
      }

      setNameInput('');
      setUsernameInput('');
      setPasswordInput('');
      setIsKids(false);
      setCreateRemoteLogin(false);
      await onProfilesChanged();
    } catch {
      setError('Erreur réseau lors de l’ajout.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProfile = async (profile: FamilyProfile) => {
    setError('');
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`/api/family/profiles/${encodeURIComponent(profile.id)}`, {
      method: 'DELETE',
      headers,
    });
    if (res.ok) {
      await onProfilesChanged();
    } else {
      const data = (await res.json()) as { error?: string };
      setError(data.error || 'Impossible de supprimer ce profil.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Espace Utilisateur et Membres de la Famille"
    >
      <div className="w-full max-w-2xl bg-[#12161F] border border-white/10 rounded-2xl overflow-hidden my-auto shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#E5A93C]" />
            <div>
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Espace Utilisateur &amp; Famille
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Ajoutez des membres de votre famille pour séparer la progression « Continuer à écouter ».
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

        <div className="p-6 space-y-6">
          {/* Account Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#0B0D12] border border-white/[0.06]">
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
                    Connectez-vous pour synchroniser vos profils sur Windows, Mobile APK et TV.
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
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] text-xs font-medium text-[#F4F5F7] hover:text-[#E5A93C] cursor-pointer"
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
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181D29] text-xs font-medium text-[#EF4444] hover:bg-white/10 cursor-pointer"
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Connexion / Compte</span>
                </button>
              )}
            </div>
          </div>

          {/* Family Members Grid */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
              Qui regarde ? ({profiles.length})
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {profiles.map((profile) => {
                const isActive = profile.id === activeProfileId;
                const initial = profile.name.slice(0, 1).toUpperCase() || 'M';
                return (
                  <div
                    key={profile.id}
                    className={`relative group rounded-xl border p-3.5 flex items-center gap-3 transition-colors ${
                      isActive
                        ? 'bg-[#181D29] border-[#E5A93C]'
                        : 'bg-[#0B0D12] border-white/[0.08] hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProfile(profile);
                        onClose();
                      }}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <span
                        className="w-10 h-10 rounded-full text-[#0B0D12] font-bold text-sm flex items-center justify-center shrink-0"
                        style={{ backgroundColor: profile.avatarColor || '#E5A93C' }}
                      >
                        {initial}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#F4F5F7] truncate">
                          {profile.name}
                        </p>
                        <p className="text-[11px] text-[#9AA3B2] truncate">
                          {profile.isKids
                            ? 'Profil Enfant'
                            : profile.linkedUsername
                              ? `@${profile.linkedUsername}`
                              : 'Membre famille'}
                        </p>
                      </div>
                    </button>

                    {isActive ? (
                      <Check className="w-4 h-4 text-[#E5A93C] shrink-0" />
                    ) : (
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

          {/* Add Family Member Form */}
          <form
            onSubmit={handleAddMember}
            className="p-4 rounded-xl bg-[#0B0D12] border border-white/[0.08] space-y-4"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#E5A93C]" />
              <h3 className="text-sm font-semibold text-[#F4F5F7]">
                Ajouter un membre de la famille
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="fam-name" className="block text-xs text-[#9AA3B2]">
                  Prénom / Nom du membre
                </label>
                <input
                  id="fam-name"
                  type="text"
                  required
                  maxLength={40}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="ex. Sophie, Léo, Papa..."
                  className="w-full px-3 py-2 rounded-lg bg-[#12161F] border border-white/10 text-sm text-[#F4F5F7]"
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
                  className="accent-[#E5A93C] w-4 h-4"
                />
                <span>Profil Enfant</span>
              </label>

              {isAdmin && (
                <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createRemoteLogin}
                    onChange={(e) => setCreateRemoteLogin(e.target.checked)}
                    className="accent-[#E5A93C] w-4 h-4"
                  />
                  <span>
                    Créer aussi un identifiant &amp; mot de passe pour connexion distante (PC / Mobile APK)
                  </span>
                </label>
              )}
            </div>

            {createRemoteLogin && isAdmin && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={32}
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="Identifiant (ex. sophie)"
                  className="px-3 py-2 rounded-lg bg-[#12161F] border border-white/10 text-xs text-[#F4F5F7]"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Mot de passe (6+ car.)"
                  className="px-3 py-2 rounded-lg bg-[#12161F] border border-white/10 text-xs text-[#F4F5F7]"
                />
              </div>
            )}

            {error && <p className="text-xs text-[#EF4444]">{error}</p>}
            {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{busy ? 'Ajout en cours...' : 'Ajouter à la famille'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
