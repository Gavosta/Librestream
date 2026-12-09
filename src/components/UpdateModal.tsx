import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { UpdateAssetInfo, UpdateStatus } from '../types/media';
import { formatBytes } from '../utils/format';

interface PlayOnNativeUpdaterBridge {
  isSupported?: () => boolean;
  getAppVersion?: () => string;
  getPlatform?: () => string;
  openDownloadUrl?: (downloadUrl: string) => boolean;
  installUpdate?: (downloadUrl: string, version: string) => boolean;
}

type WindowWithPlayOnNative = Window & {
  PlayOnNative?: PlayOnNativeUpdaterBridge;
};

interface UpdateApplyStatusResponse {
  state: 'idle' | 'downloading' | 'installing' | 'up_to_date' | 'manual' | 'error';
  progress: number;
  message: string;
  version: string;
}

function compareSemverClient(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

interface UpdateModalProps {
  open: boolean;
  updateStatus: UpdateStatus | null;
  isAdmin?: boolean;
  authToken?: string | null;
  appMode?: 'standard' | 'host' | 'client' | 'tv';
  onClose: () => void;
  onRefreshCheck: () => Promise<void>;
  onOpenDownloads?: () => void;
}

export function UpdateModal({
  open,
  updateStatus,
  isAdmin = false,
  authToken = null,
  appMode = 'standard',
  onClose,
  onRefreshCheck,
  onOpenDownloads,
}: UpdateModalProps) {
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyPhase, setApplyPhase] = useState<
    'idle' | 'downloading' | 'installing' | 'reloading' | 'done' | 'error'
  >('idle');
  const [applyProgress, setApplyProgress] = useState(0);
  const [applyMessage, setApplyMessage] = useState('');
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [guideDevice, setGuideDevice] = useState<
    'windows-host' | 'windows-player' | 'android' | 'ios' | 'firetv'
  >('windows-player');

  useEffect(() => {
    const onNativeProgress = (event: Event) => {
      const custom = event as CustomEvent<{
        status?: string;
        progress?: number;
        message?: string;
      }>;
      const detail = custom.detail || {};
      const st = detail.status || 'downloading';
      if (typeof detail.progress === 'number') {
        setApplyProgress(Math.max(0, Math.min(100, detail.progress)));
      }
      if (detail.message) {
        setApplyMessage(detail.message);
      }
      if (st === 'error') {
        setApplying(false);
        setApplyPhase('error');
      } else if (st === 'external' || st === 'done') {
        setApplying(false);
        setApplyPhase('done');
      } else if (st === 'installing' || st === 'permission') {
        setApplying(false);
        setApplyPhase('installing');
      } else {
        setApplying(true);
        setApplyPhase('downloading');
      }
    };

    window.addEventListener('playon-native-update-progress', onNativeProgress);
    return () => {
      window.removeEventListener('playon-native-update-progress', onNativeProgress);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setApplyPhase('idle');
      setApplyProgress(0);
      setApplyMessage('');
      setApplying(false);
    }
  }, [open]);

  if (!open) return null;

  const nativeBridge =
    typeof window !== 'undefined' ? (window as WindowWithPlayOnNative).PlayOnNative : undefined;
  const isNativeApkBridge = Boolean(nativeBridge?.isSupported?.());
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const uaApkVersionMatch = /PlayOn(?:Android|FireTV)\/(\d+\.\d+\.\d+)/i.exec(ua);
  const nativeAppVersion =
    (nativeBridge?.getAppVersion?.() || uaApkVersionMatch?.[1] || '').trim() || null;

  const isTvDevice = appMode === 'tv' || /PlayOnFireTV|AFT[A-Z0-9]+|Silk/i.test(ua);
  const isAndroidDevice = /Android/i.test(ua);
  const isHostApp = appMode === 'host';
  const isWindowsDesktop = /Windows/i.test(ua);

  const serverVersion = updateStatus?.currentVersion || '1.1.10';
  const latestVersion = updateStatus?.latestVersion || serverVersion;
  const currentVersion = nativeAppVersion || serverVersion;
  const clientApkHasUpdate = Boolean(
    nativeAppVersion && compareSemverClient(latestVersion, nativeAppVersion) > 0
  );
  const serverHasUpdate = Boolean(updateStatus?.hasUpdate);
  const hasUpdate = isNativeApkBridge ? clientApkHasUpdate || serverHasUpdate : serverHasUpdate;
  const assets = updateStatus?.assets || [];

  const pickPlatformAsset = (): UpdateAssetInfo | null => {
    if (assets.length === 0) return null;
    if (isNativeApkBridge || isAndroidDevice) {
      if (isTvDevice) {
        return (
          assets.find((a) => /firestick.*\.apk$/i.test(a.name)) ||
          assets.find((a) => /tv.*\.apk$/i.test(a.name)) ||
          assets.find((a) => /\.apk$/i.test(a.name)) ||
          null
        );
      }
      return (
        assets.find((a) => /android-mobile\.apk$/i.test(a.name)) ||
        assets.find((a) => /\.apk$/i.test(a.name) && !/firestick/i.test(a.name)) ||
        assets.find((a) => /\.apk$/i.test(a.name)) ||
        null
      );
    }
    if (isHostApp || (isAdmin && appMode !== 'client' && isWindowsDesktop)) {
      return (
        assets.find((a) => /host-admin-setup.*\.exe$/i.test(a.name)) ||
        assets.find((a) => /host.*\.exe$/i.test(a.name)) ||
        null
      );
    }
    if (isWindowsDesktop) {
      return (
        assets.find((a) => /player-setup.*\.exe$/i.test(a.name)) ||
        assets.find((a) => /player.*\.exe$/i.test(a.name)) ||
        null
      );
    }
    return null;
  };

  const targetAsset = pickPlatformAsset();

  const handleForceCheck = async () => {
    setChecking(true);
    try {
      await onRefreshCheck();
    } finally {
      setChecking(false);
    }
  };

  const waitForServerRestartAndReload = async () => {
    setApplyPhase('reloading');
    setApplyProgress(100);
    setApplyMessage(
      'Finalisation de l’installation et redémarrage automatique du serveur (vos données sont intactes)...'
    );

    const startedAt = Date.now();
    // Wait briefly so the old process stops cleanly before probing health
    await new Promise((resolve) => setTimeout(resolve, 2500));

    while (Date.now() - startedAt < 55_000) {
      try {
        const res = await fetch(`/api/health?ts=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const health = (await res.json()) as { version?: string };
          const elapsed = Date.now() - startedAt;
          if (!health.version || health.version === latestVersion || elapsed > 30_000) {
            setApplyPhase('done');
            setApplyMessage(`Mise à jour v${health.version || latestVersion} installée. Rechargement de PlayOn...`);
            await purgeClientCaches();
            setTimeout(() => {
              window.location.reload();
            }, 500);
            return;
          }
        }
      } catch {
        // Server still restarting during Inno Setup update
      }
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }

    setApplying(false);
    setApplyPhase('done');
    setApplyMessage(
      'Installation terminée. Cliquez sur « Vérifier maintenant » ou rechargez la page si nécessaire.'
    );
  };

  const purgeClientCaches = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
    } catch {
      // Ignore
    }
  };

  const applyPwaInAppRefresh = async (): Promise<boolean> => {
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update().catch(() => {});
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            await new Promise((resolve) => setTimeout(resolve, 400));
            await purgeClientCaches();
            window.location.reload();
            return true;
          }
        }
      }
      return false;
    } catch {
      return false;
    }
  };

  const handleApplyDirectUpdate = async () => {
    setApplying(true);
    setApplyPhase('downloading');
    setApplyProgress(8);
    setApplyMessage(
      `Préparation de la mise à jour directe v${latestVersion} sans quitter l’application...`
    );

    // 1. Native Android / Amazon Fire TV APK updater
    if (isNativeApkBridge) {
      if (nativeAppVersion && !clientApkHasUpdate && serverHasUpdate) {
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          `Votre application Android est déjà à jour (v${nativeAppVersion}). Mettez à jour le serveur Hôte Windows (v${latestVersion}) depuis le PC serveur.`
        );
        return;
      }
      if (!targetAsset?.downloadUrl) {
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(
          `Aucun fichier APK trouvé pour v${latestVersion}. Vérifiez les mises à jour dans quelques instants.`
        );
        return;
      }
      if (nativeBridge?.openDownloadUrl) {
        const opened = nativeBridge.openDownloadUrl(targetAsset.downloadUrl);
        if (opened) {
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement de ${targetAsset.name} lancé dans votre navigateur Android. Ouvrez le fichier téléchargé pour installer v${latestVersion} (données conservées).`
          );
          return;
        }
      }
      const started = nativeBridge?.installUpdate?.(targetAsset.downloadUrl, latestVersion);
      if (!started) {
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage('Impossible de démarrer le téléchargement APK. Utilisez le lien direct ci-dessous.');
      }
      return;
    }

    // 2. Host Windows / Admin Server direct silent installer via backend
    if (isHostApp || (isAdmin && appMode !== 'client' && isWindowsDesktop)) {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch('/api/updates/apply', {
          method: 'POST',
          headers,
          body: JSON.stringify({ force: false }),
        });

        if (res.status === 401 || res.status === 403) {
          setApplying(false);
          setApplyPhase('error');
          setApplyMessage(
            'Connectez-vous en tant qu’administrateur Hôte pour appliquer la mise à jour serveur.'
          );
          return;
        }

        const initial = (await res.json()) as UpdateApplyStatusResponse;
        setApplyProgress(initial.progress || 10);
        setApplyMessage(initial.message || 'Téléchargement en cours...');

        if (initial.state === 'up_to_date' || initial.state === 'manual') {
          const reloaded = await applyPwaInAppRefresh();
          if (!reloaded) {
            setApplying(false);
            setApplyPhase('done');
            setApplyProgress(100);
            setApplyMessage(
              initial.message || `PlayOn v${currentVersion} est à jour. Aucune donnée modifiée.`
            );
          }
          return;
        }

        if (!res.ok || initial.state === 'error') {
          setApplying(false);
          setApplyPhase('error');
          setApplyMessage(initial.message || 'Échec du téléchargement de la mise à jour.');
          return;
        }

        // Poll /api/updates/apply/status until installing or server shuts down
        while (true) {
          await new Promise((resolve) => setTimeout(resolve, 750));
          try {
            const pollHeaders: Record<string, string> = {};
            if (authToken) pollHeaders.Authorization = `Bearer ${authToken}`;
            const statusRes = await fetch('/api/updates/apply/status', {
              headers: pollHeaders,
              cache: 'no-store',
            });
            if (!statusRes.ok) {
              await waitForServerRestartAndReload();
              return;
            }
            const statusJson = (await statusRes.json()) as UpdateApplyStatusResponse;
            setApplyProgress(statusJson.progress || 50);
            setApplyMessage(statusJson.message || 'Mise à jour en cours...');

            if (statusJson.state === 'installing') {
              await waitForServerRestartAndReload();
              return;
            }
            if (statusJson.state === 'error') {
              setApplying(false);
              setApplyPhase('error');
              return;
            }
            if (statusJson.state === 'up_to_date') {
              setApplying(false);
              setApplyPhase('done');
              setApplyProgress(100);
              return;
            }
          } catch {
            await waitForServerRestartAndReload();
            return;
          }
        }
      } catch {
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage('Connexion perdue lors du lancement de la mise à jour.');
      }
      return;
    }

    // 3. Web / PWA, Android browser & Desktop Client: download platform binary if update exists + refresh Service Worker
    try {
      const shouldDownloadBinary = Boolean(
        targetAsset?.downloadUrl && (isWindowsDesktop || (isAndroidDevice && hasUpdate))
      );
      if (shouldDownloadBinary && targetAsset) {
        setApplyProgress(75);
        setApplyMessage(
          `Téléchargement direct de ${targetAsset.name} (vos progressions serveur restent intactes)...`
        );
        const link = document.createElement('a');
        link.href = targetAsset.downloadUrl;
        link.download = targetAsset.name;
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
      }

      const swReloaded = await applyPwaInAppRefresh();
      if (!swReloaded) {
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          shouldDownloadBinary && targetAsset
            ? `Téléchargement de ${targetAsset.name} lancé. Ouvrez le fichier téléchargé pour installer v${latestVersion} sans perte de données.`
            : 'Interface Web/PWA vérifiée et synchronisée avec vos données existantes.'
        );
      }
    } catch {
      setApplying(false);
      setApplyPhase('error');
      setApplyMessage('Impossible d’appliquer la mise à jour locale.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Mises à jour directes PlayOn"
    >
      <div className="w-full max-w-lg bg-[#11151E] border border-white/10 rounded-2xl overflow-hidden my-auto shadow-2xl">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            {hasUpdate ? (
              <Sparkles className="w-5 h-5 text-[#FB923C]" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-[#22C55E]" />
            )}
            <div>
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                {hasUpdate ? `Mise à jour v${latestVersion} prête` : 'Mises à jour PlayOn'}
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Mise à jour directe dans l’application, sans ouvrir de navigateur externe
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] hover:bg-white/10 cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <p className="text-xs text-[#9AA3B2]">
                {nativeAppVersion ? 'Application installée' : 'Version installée'}
              </p>
              <p className="text-base font-mono font-semibold tabular-nums text-[#F4F5F7]">
                v{currentVersion}
              </p>
              {nativeAppVersion && nativeAppVersion !== serverVersion && (
                <p className="text-[11px] font-mono text-[#9AA3B2] mt-0.5">
                  Serveur : v{serverVersion}
                </p>
              )}
            </div>
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <p className="text-xs text-[#9AA3B2]">Dernière version</p>
              <p
                className={`text-base font-mono font-semibold tabular-nums ${
                  hasUpdate ? 'text-[#FB923C]' : 'text-[#22C55E]'
                }`}
              >
                v{latestVersion}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#090B10] border border-[#22C55E]/25">
            <ShieldCheck className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
            <p className="text-xs text-[#D1D5DB] leading-relaxed">
              <strong className="text-[#F4F5F7]">Aucune perte de données :</strong> vos films, séries, comptes, réglages et positions de lecture sont conservés automatiquement pendant et après l’installation.
            </p>
          </div>

          {applyPhase !== 'idle' && (
            <div
              className={`p-3.5 rounded-xl border space-y-2 ${
                applyPhase === 'error'
                  ? 'bg-[#EF4444]/10 border-[#EF4444]/35'
                  : 'bg-[#090B10] border-[#FB923C]/35'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#F4F5F7] flex items-center gap-2">
                  {(applying || applyPhase === 'reloading') && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FB923C]" />
                  )}
                  <span>{applyMessage || 'Mise à jour en cours...'}</span>
                </span>
                <span className="font-mono tabular-nums text-[#FDBA74] shrink-0">
                  {applyProgress}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    applyPhase === 'error' ? 'bg-[#EF4444]' : 'playon-gradient-bar'
                  }`}
                  style={{ width: `${applyProgress}%` }}
                />
              </div>
              {targetAsset?.downloadUrl && (applyPhase === 'error' || applyPhase === 'installing' || (isNativeApkBridge && applyPhase === 'done')) && (
                <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                  <a
                    href={targetAsset.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={targetAsset.name}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#FB923C] hover:underline"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>Télécharger directement {targetAsset.name}</span>
                  </a>
                </div>
              )}
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5 max-h-40 overflow-y-auto playon-scroll">
            <p className="text-xs font-semibold text-[#F4F5F7]">
              Détails de la mise à jour · {updateStatus?.releaseName || `PlayOn v${latestVersion}`}
            </p>
            <p className="text-xs text-[#9AA3B2] whitespace-pre-line leading-relaxed">
              {updateStatus?.releaseNotes ||
                'Cette mise à jour inclut les dernières améliorations du serveur Hôte et des lecteurs clients tout en conservant vos médias, comptes et historiques.'}
            </p>
          </div>

          <div className="rounded-xl bg-[#090B10] border border-white/[0.06] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowInstallGuide((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[#FDBA74] hover:bg-white/[0.02] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5" />
                <span>Comment installer selon votre appareil</span>
              </span>
              {showInstallGuide ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {showInstallGuide && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-white/[0.06] space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['windows-player', 'Windows Player'],
                      ['windows-host', 'Windows Hôte'],
                      ['android', 'Android'],
                      ['ios', 'iPhone / iPad'],
                      ['firetv', 'Fire TV / TV'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setGuideDevice(id)}
                      className={`px-2 py-1 rounded-md text-[11px] cursor-pointer ${
                        guideDevice === id
                          ? 'playon-btn-primary'
                          : 'bg-[#11151E] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <ol className="text-xs text-[#D1D5DB] space-y-1 list-decimal list-inside leading-relaxed">
                  {guideDevice === 'windows-host' && (
                    <>
                      <li>Téléchargez PlayOn-Host-Admin-Setup.exe (uniquement sur le PC serveur).</li>
                      <li>Exécutez l’installateur (.exe) : Node.js, FFmpeg et vos données existantes sont gérés automatiquement.</li>
                      <li>Connectez-vous en Hôte Admin puis vérifiez vos dossiers et clients dans Admin.</li>
                    </>
                  )}
                  {guideDevice === 'windows-player' && (
                    <>
                      <li>Téléchargez et lancez PlayOn-Player-Setup.exe sur votre PC Windows client.</li>
                      <li>Acceptez SmartScreen si demandé (« Informations complémentaires → Exécuter »).</li>
                      <li>Entrez l’adresse LAN ou HTTPS du serveur et connectez-vous.</li>
                    </>
                  )}
                  {guideDevice === 'android' && (
                    <>
                      <li>Téléchargez PlayOn-Android-Mobile.apk sur votre appareil Android.</li>
                      <li>Ouvrez l’APK et autorisez « Installer des applications inconnues » si demandé.</li>
                      <li>Ouvrez PlayOn, indiquez l’URL du serveur et connectez-vous.</li>
                    </>
                  )}
                  {guideDevice === 'ios' && (
                    <>
                      <li>Ouvrez l’adresse du serveur PlayOn dans Safari sur iPhone ou iPad.</li>
                      <li>Appuyez sur Partager puis choisissez « Sur l’écran d’accueil ».</li>
                      <li>Lancez l’icône PlayOn ajoutée pour l’utiliser en plein écran.</li>
                    </>
                  )}
                  {guideDevice === 'firetv' && (
                    <>
                      <li>Activez « Applications de sources inconnues » dans Paramètres → Ma Fire TV → Options développeurs.</li>
                      <li>Téléchargez PlayOn-FireStick-TV.apk via l’app Downloader (ou ouvrez /?mode=tv dans Silk).</li>
                      <li>Installez et couplez votre écran TV avec le code à 6 chiffres ou votre compte.</li>
                    </>
                  )}
                </ol>
              </div>
            )}
          </div>

          {assets.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#9AA3B2]">
                Paquets détectés pour v{latestVersion} :
              </p>
              <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden max-h-44 overflow-y-auto playon-scroll">
                {assets.map((asset) => {
                  const isTarget = targetAsset?.name === asset.name;
                  const roleTag = /host-admin/i.test(asset.name)
                    ? 'Hôte Windows'
                    : /player/i.test(asset.name)
                      ? 'Lecteur Windows'
                      : /android-mobile/i.test(asset.name)
                        ? 'Android Mobile'
                        : /firestick/i.test(asset.name)
                          ? 'Fire TV / Android TV'
                          : /sha256/i.test(asset.name)
                            ? 'Empreintes'
                            : 'Fichier';
                  return (
                    <div
                      key={asset.name}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${
                        isTarget ? 'bg-[#FB923C]/10' : 'bg-[#090B10]/60'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-[#171C28] text-[10px] font-medium text-[#FDBA74] shrink-0">
                          {roleTag}
                        </span>
                        <span className="font-mono text-[#F4F5F7] truncate">{asset.name}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 tabular-nums">
                        <span className="text-[#9AA3B2]">{formatBytes(asset.size)}</span>
                        <a
                          href={asset.downloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={asset.name}
                          title={`Télécharger directement ${asset.name}`}
                          className="p-1 rounded text-[#FB923C] hover:bg-white/10"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              disabled={checking || applying}
              onClick={handleForceCheck}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Vérification...' : 'Vérifier'}</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenDownloads && (
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => {
                    onClose();
                    onOpenDownloads();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer disabled:opacity-50"
                >
                  Paquets
                </button>
              )}

              <button
                type="button"
                disabled={applying}
                onClick={handleApplyDirectUpdate}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
              >
                {applying ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {applying
                    ? 'Installation en cours...'
                    : hasUpdate
                      ? `Installer v${latestVersion} dans l’app`
                      : 'Vérifier et appliquer M.A.J'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
