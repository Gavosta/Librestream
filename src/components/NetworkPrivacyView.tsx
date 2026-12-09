import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Globe,
  KeyRound,
  LogOut,
  Radio,
  Server,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { HostFoldersPanel } from './HostFoldersPanel';
import { HostUsersApprovalPanel } from './HostUsersApprovalPanel';
import { TranscodePanel } from './TranscodePanel';
import { UsersAndTunnelPanel } from './UsersAndTunnelPanel';
import type { AuthState, NetworkStatus, PrivacyConfig } from '../types/media';
import { clearAllWatchProgress } from '../utils/format';

interface NetworkPrivacyViewProps {
  authState: AuthState;
  network: NetworkStatus | null;
  privacy: PrivacyConfig | null;
  authToken: string | null;
  isLocked: boolean;
  onUnlockWithPin: (pin: string) => Promise<boolean>;
  onSaveNetwork: (patch: Partial<NetworkStatus>) => Promise<void>;
  onSavePrivacy: (patch: Partial<PrivacyConfig> & { newPin?: string }) => Promise<void>;
  onMediaIndexed: () => Promise<void>;
  onTunnelUpdated: () => Promise<void>;
  onOpenAuthModal: () => void;
  onLogout: () => void;
}

export function NetworkPrivacyView({
  authState,
  network,
  privacy,
  authToken,
  isLocked,
  onUnlockWithPin,
  onSaveNetwork,
  onSavePrivacy,
  onMediaIndexed,
  onTunnelUpdated,
  onOpenAuthModal,
  onLogout,
}: NetworkPrivacyViewProps) {
  const [serverName, setServerName] = useState(
    network?.serverName || 'PlayOn Windows Host'
  );
  const [externalUrl, setExternalUrl] = useState(network?.externalUrl || '');
  const [externalMode, setExternalMode] = useState<NetworkStatus['externalMode']>(
    network?.externalMode || 'auto_tunnel'
  );
  const [tlsEnabled, setTlsEnabled] = useState(Boolean(network?.tlsEnabled));
  const [savingNet, setSavingNet] = useState(false);

  useEffect(() => {
    if (!network) return;
    setServerName(network.serverName || 'PlayOn Windows Host');
    setExternalUrl(network.externalUrl || '');
    setExternalMode(network.externalMode || 'auto_tunnel');
    setTlsEnabled(Boolean(network.tlsEnabled));
  }, [network]);
  const [netFeedback, setNetFeedback] = useState('');

  const [newPinInput, setNewPinInput] = useState('');
  const [unlockPinInput, setUnlockPinInput] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [privacyFeedback, setPrivacyFeedback] = useState('');
  const [copiedUrl, setCopiedUrl] = useState('');
  const [hostTab, setHostTab] = useState<'server' | 'pending' | 'users'>('server');
  const [hostCounts, setHostCounts] = useState<{
    pendingCount: number;
    usersCount: number;
    liveCount: number;
  }>({ pendingCount: 0, usersCount: 0, liveCount: 0 });

  useEffect(() => {
    const canFetch = !authState.hasAdmin || authState.user?.role === 'admin';
    if (!canFetch) return;
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    Promise.all([
      fetch('/api/invites', { headers }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/admin/users-overview', { headers }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([inv, ov]) => {
        const pendingCount =
          (inv?.pendingInvites?.length || 0) + (inv?.pendingUsers?.length || 0);
        const usersList = (ov?.users || []) as Array<{ nowPlaying?: unknown[] }>;
        const liveCount = usersList.reduce(
          (sum, u) => sum + (u.nowPlaying?.length || 0),
          0
        );
        setHostCounts({
          pendingCount,
          usersCount: usersList.length,
          liveCount,
        });
      })
      .catch(() => {});
  }, [authState.hasAdmin, authState.user?.role, authToken]);

  const copyText = (value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedUrl(value);
    setTimeout(() => setCopiedUrl(''), 1800);
  };

  const handleNetworkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSavingNet(true);
    setNetFeedback('');
    try {
      await onSaveNetwork({
        serverName,
        externalUrl,
        externalMode,
        tlsEnabled,
      });
      setNetFeedback('Configuration du serveur hôte enregistrée.');
    } catch {
      setNetFeedback('Connexion administrateur requise pour enregistrer.');
    } finally {
      setSavingNet(false);
    }
  };

  const handleSetPin = async (e: FormEvent) => {
    e.preventDefault();
    if (newPinInput.trim().length < 4) {
      setPrivacyFeedback('Le code PIN doit contenir au moins 4 caractères.');
      return;
    }
    try {
      await onSavePrivacy({ newPin: newPinInput.trim(), pinEnabled: true });
      setNewPinInput('');
      setPrivacyFeedback('Code PIN serveur haché et activé.');
    } catch {
      setPrivacyFeedback('Connectez-vous en tant qu’administrateur pour modifier le PIN.');
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    const ok = await onUnlockWithPin(unlockPinInput);
    if (ok) {
      setUnlockPinInput('');
    } else {
      setUnlockError('Code PIN incorrect.');
    }
  };

  const handlePurgeHistory = () => {
    clearAllWatchProgress();
    setPrivacyFeedback('Historique local de progression effacé.');
  };

  const isAdmin = !authState.hasAdmin || authState.user?.role === 'admin';

  return (
    <div className="space-y-8">
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-3xl font-bold tracking-tight text-[#F4F5F7]">
            Hôte Windows, Comptes &amp; Accès Externe
          </h1>
          <p className="text-sm text-[#9AA3B2] leading-relaxed">
            Activez le tunnel HTTPS automatique, laissez vos proches créer leur compte et gérez vos dossiers Windows sans modifier vos fichiers originaux.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {authState.user ? (
            <div className="flex items-center gap-3 px-4 py-2 rounded-xl bg-[#11151E] border border-white/10">
              <div className="text-xs">
                <p className="font-semibold text-[#F4F5F7]">{authState.user.displayName}</p>
                <p className="text-[#9AA3B2]">
                  {authState.user.role === 'admin' ? 'Hôte Administrateur' : 'Compte Spectateur'}
                </p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="Se déconnecter"
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
            >
              Se connecter / Créer un compte
            </button>
          )}
        </div>
      </section>

      {isLocked && !authState.user && (
        <div className="bg-[#171C28] border border-[#FB923C]/40 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#F4F5F7]">
              Session administrateur requise pour modifier le serveur
            </p>
            <p className="text-xs text-[#9AA3B2]">
              Connectez-vous avec votre compte Hôte Admin ou votre code PIN serveur.
            </p>
            {unlockError && <p className="text-xs text-[#EF4444]">{unlockError}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
            >
              Connexion Compte
            </button>
            {privacy?.hasPinConfigured && (
              <form onSubmit={handleUnlock} className="flex items-center gap-2">
                <input
                  type="password"
                  value={unlockPinInput}
                  onChange={(e) => setUnlockPinInput(e.target.value)}
                  placeholder="Ou code PIN"
                  className="w-32 px-3 py-2 rounded-lg bg-[#090B10] border border-white/15 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="submit"
                  aria-label="Déverrouiller avec PIN"
                  className="p-2 rounded-lg bg-[#090B10] border border-white/15 text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                >
                  <Unlock className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {isAdmin && (
        <>
          {/* Windows Host Admin Sub-Tabs */}
          <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-[#11151E] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setHostTab('server')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                hostTab === 'server'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04]'
              }`}
            >
              <Server className="w-4 h-4" />
              <span>Serveur, Tunnel &amp; Dossiers</span>
            </button>

            <button
              type="button"
              onClick={() => setHostTab('pending')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                hostTab === 'pending'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04]'
              }`}
            >
              <KeyRound className="w-4 h-4" />
              <span>Utilisateurs à approuver</span>
              <span
                className={`px-1.5 py-0.5 rounded font-mono tabular-nums text-[10px] ${
                  hostTab === 'pending'
                    ? 'bg-[#090B10]/20 text-[#090B10]'
                    : 'bg-[#171C28] text-[#FDBA74]'
                }`}
              >
                {hostCounts.pendingCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setHostTab('users')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                hostTab === 'users'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/[0.04]'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Utilisateurs PlayOn</span>
              <span
                className={`px-1.5 py-0.5 rounded font-mono tabular-nums text-[10px] ${
                  hostTab === 'users'
                    ? 'bg-[#090B10]/20 text-[#090B10]'
                    : 'bg-[#171C28] text-[#38BDF8]'
                }`}
              >
                {hostCounts.usersCount}
              </span>
              {hostCounts.liveCount > 0 && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#22C55E]/20 text-[#22C55E] text-[10px] font-semibold tabular-nums">
                  <Radio className="w-3 h-3" />
                  {hostCounts.liveCount}
                </span>
              )}
            </button>
          </div>

          {hostTab === 'pending' && (
            <HostUsersApprovalPanel
              mode="pending"
              authState={authState}
              authToken={authToken}
              network={network}
              privacy={privacy}
              onSavePrivacy={onSavePrivacy}
              onOpenAuthModal={onOpenAuthModal}
              onCountsChanged={setHostCounts}
              onSwitchToUsersTab={() => setHostTab('users')}
            />
          )}

          {hostTab === 'users' && (
            <HostUsersApprovalPanel
              mode="users"
              authState={authState}
              authToken={authToken}
              network={network}
              privacy={privacy}
              onSavePrivacy={onSavePrivacy}
              onOpenAuthModal={onOpenAuthModal}
              onCountsChanged={setHostCounts}
              onSwitchToUsersTab={() => setHostTab('users')}
            />
          )}

          {hostTab === 'server' && (
            <>
              <UsersAndTunnelPanel
                authState={authState}
                authToken={authToken}
                network={network}
                privacy={privacy}
                onSavePrivacy={onSavePrivacy}
                onTunnelUpdated={onTunnelUpdated}
                onOpenAuthModal={onOpenAuthModal}
              />

              <TranscodePanel authToken={authToken} />

              <HostFoldersPanel authToken={authToken} onMediaIndexed={onMediaIndexed} />
            </>
          )}
        </>
      )}

      {(!isAdmin || hostTab === 'server') && (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#FB923C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Adresses Localhost, LAN &amp; Extérieur
            </h2>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <div className="min-w-0">
                <p className="text-xs text-[#9AA3B2]">Localhost (Hôte Windows)</p>
                <p className="text-sm font-mono tabular-nums text-[#F4F5F7] truncate">
                  {network?.localhostUrl || 'http://localhost:3000'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyText(network?.localhostUrl || 'http://localhost:3000')}
                className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                aria-label="Copier l'URL localhost"
              >
                {copiedUrl === (network?.localhostUrl || 'http://localhost:3000') ? (
                  <Check className="w-4 h-4 text-[#22C55E]" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>

            {(network?.lanUrls.length ? network.lanUrls : [window.location.origin]).map((url) => (
              <div
                key={url}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]"
              >
                <div className="min-w-0">
                  <p className="text-xs text-[#9AA3B2]">Réseau local (APK / Fire TV / Cast)</p>
                  <p className="text-sm font-mono tabular-nums text-[#F4F5F7] truncate">{url}</p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(url)}
                  className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer"
                  aria-label="Copier l'adresse réseau local"
                >
                  {copiedUrl === url ? (
                    <Check className="w-4 h-4 text-[#22C55E]" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            ))}
          </div>

          {isAdmin && (
            <form onSubmit={handleNetworkSubmit} className="pt-4 border-t border-white/[0.08] space-y-4">
              <h3 className="text-sm font-semibold text-[#F4F5F7]">Configuration manuelle (optionnelle)</h3>

              <div className="space-y-1.5">
                <label htmlFor="srv-name" className="block text-xs text-[#9AA3B2]">
                  Nom d’identification du serveur Windows
                </label>
                <input
                  id="srv-name"
                  type="text"
                  value={serverName}
                  onChange={(e) => setServerName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ext-mode" className="block text-xs text-[#9AA3B2]">
                  Mode d’accès externe
                </label>
                <select
                  id="ext-mode"
                  value={externalMode}
                  onChange={(e) =>
                    setExternalMode(e.target.value as NetworkStatus['externalMode'])
                  }
                  className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                >
                  <option value="auto_tunnel">
                    Tunnel HTTPS Automatique (Sans Tailscale / Sans WireGuard)
                  </option>
                  <option value="reverse_proxy">Reverse Proxy HTTPS (Caddy / Nginx)</option>
                  <option value="none">Réseau local uniquement</option>
                  <option value="wireguard">Optionnel : VPN WireGuard manuel</option>
                  <option value="tailscale">Optionnel : Réseau maillé Tailscale</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ext-url" className="block text-xs text-[#9AA3B2]">
                  URL externe personnalisée
                </label>
                <input
                  id="ext-url"
                  type="url"
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  placeholder="https://stream.exemple.org"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-[#D1D5DB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={tlsEnabled}
                  onChange={(e) => setTlsEnabled(e.target.checked)}
                  className="accent-[#FB923C] w-4 h-4"
                />
                <span>Certificat TLS / HTTPS actif</span>
              </label>

              {netFeedback && <p className="text-xs text-[#FDBA74]">{netFeedback}</p>}

              <button
                type="submit"
                disabled={savingNet}
                className="px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                {savingNet ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </form>
          )}
        </div>

        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#22C55E]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Protection de la vie privée
            </h2>
          </div>

          <div className="divide-y divide-white/[0.06]">
            <label className="flex items-start justify-between gap-4 py-3.5 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#F4F5F7]">Politique Zéro Télémétrie</p>
                <p className="text-xs text-[#9AA3B2]">
                  En-tête <code className="font-mono">Referrer-Policy: no-referrer</code>, aucun traceur ni cookie tiers.
                </p>
              </div>
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={Boolean(privacy?.zeroTelemetry)}
                onChange={(e) => onSavePrivacy({ zeroTelemetry: e.target.checked })}
                className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
              />
            </label>

            <label className="flex items-start justify-between gap-4 py-3.5 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#F4F5F7]">
                  Mode Éphémère (Sans historique de lecture)
                </p>
                <p className="text-xs text-[#9AA3B2]">
                  Désactive la sauvegarde locale du timecode de reprise.
                </p>
              </div>
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={Boolean(privacy?.disableHistory)}
                onChange={(e) => onSavePrivacy({ disableHistory: e.target.checked })}
                className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
              />
            </label>

            <label className="flex items-start justify-between gap-4 py-3.5 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#F4F5F7]">
                  Autoriser le téléchargement hors-ligne (Coffre App)
                </p>
                <p className="text-xs text-[#9AA3B2]">
                  Désactivé par défaut : les films et séries démarrent immédiatement en streaming direct sans aucun téléchargement préalable.
                </p>
              </div>
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={Boolean(privacy?.allowOfflineDownloads)}
                onChange={(e) => onSavePrivacy({ allowOfflineDownloads: e.target.checked })}
                className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
              />
            </label>
          </div>

          {isAdmin && (
            <div className="pt-4 border-t border-white/[0.08] space-y-4">
              <form onSubmit={handleSetPin} className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  minLength={4}
                  value={newPinInput}
                  onChange={(e) => setNewPinInput(e.target.value)}
                  placeholder="PIN secours serveur (4+ car.)"
                  className="flex-1 min-w-[180px] px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
                >
                  Définir PIN
                </button>
              </form>
            </div>
          )}

          <div className="pt-2">
            <button
              type="button"
              onClick={handlePurgeHistory}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#171C28] text-xs font-medium text-[#D1D5DB] hover:text-[#EF4444] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Effacer l’historique de lecture local</span>
            </button>
            {privacyFeedback && <p className="text-xs text-[#22C55E] mt-2">{privacyFeedback}</p>}
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
