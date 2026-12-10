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
import { compareSemverStrings, getNativeClientInfo } from '../utils/clientVersion';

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

const compareSemverClient = compareSemverStrings;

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
    'windows-host' | 'windows-player' | 'macos' | 'android' | 'ios' | 'firetv'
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
      return;
    }
    setChecking(true);
    Promise.resolve(onRefreshCheck())
      .catch(() => {})
      .finally(() => setChecking(false));
  }, [open]);

  if (!open) return null;

  const nativeBridge =
    typeof window !== 'undefined' ? (window as WindowWithPlayOnNative).PlayOnNative : undefined;
  const isNativeApkBridge = Boolean(nativeBridge?.isSupported?.());
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const nativeClientInfo = getNativeClientInfo();
  const isHostApp = appMode === 'host';
  const nativeAppVersion = isHostApp ? null : nativeClientInfo.appVersion;

  const isTvDevice = appMode === 'tv' || /PlayOnFireTV|AFT[A-Z0-9]+|Silk/i.test(ua);
  const isAndroidDevice = /Android/i.test(ua);
  const isMacDesktop = /Macintosh|Mac OS X/i.test(ua) && !/iPhone|iPad|iPod/i.test(ua);
  const isWindowsDesktop = /Windows/i.test(ua);
  const isLocalHostMachine =
    typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(window.location.hostname);
  const isHostServerTarget =
    isHostApp || (isWindowsDesktop && appMode !== 'client' && (isAdmin || isLocalHostMachine));

  const serverVersion = updateStatus?.currentVersion || '1.1.38';
  const latestVersion = updateStatus?.latestVersion || serverVersion;
  const currentVersion = nativeAppVersion || serverVersion;
  const clientAppHasUpdate = Boolean(
    nativeAppVersion && compareSemverClient(latestVersion, nativeAppVersion) > 0
  );
  const serverHasUpdate = Boolean(updateStatus?.hasUpdate);
  const hasUpdate = nativeAppVersion ? clientAppHasUpdate : serverHasUpdate;
  const hostNeedsUpdateOnly = Boolean(nativeAppVersion && !clientAppHasUpdate && serverHasUpdate);
  const assets = updateStatus?.assets || [];

  const pickPlatformAsset = (assetList: UpdateAssetInfo[] = assets): UpdateAssetInfo | null => {
    if (assetList.length === 0) return null;
    if (isNativeApkBridge || isAndroidDevice) {
      if (isTvDevice) {
        return (
          assetList.find((a) => /firestick.*\.apk$/i.test(a.name)) ||
          assetList.find((a) => /tv.*\.apk$/i.test(a.name)) ||
          assetList.find((a) => /\.apk$/i.test(a.name)) ||
          null
        );
      }
      return (
        assetList.find((a) => /android-mobile\.apk$/i.test(a.name)) ||
        assetList.find((a) => /\.apk$/i.test(a.name) && !/firestick/i.test(a.name)) ||
        assetList.find((a) => /\.apk$/i.test(a.name)) ||
        null
      );
    }
    if (isMacDesktop) {
      return (
        assetList.find((a) => /macos.*\.dmg$/i.test(a.name)) ||
        assetList.find((a) => /\.dmg$/i.test(a.name)) ||
        null
      );
    }
    if (isHostServerTarget) {
      return (
        assetList.find((a) => /host-admin-setup.*\.exe$/i.test(a.name)) ||
        assetList.find((a) => /host.*\.exe$/i.test(a.name)) ||
        null
      );
    }
    if (isWindowsDesktop) {
      return (
        assetList.find((a) => /player-setup.*\.exe$/i.test(a.name)) ||
        assetList.find((a) => /player.*\.exe$/i.test(a.name)) ||
        null
      );
    }
    return null;
  };

  const buildSafeDownloadHref = (asset: UpdateAssetInfo) =>
    isNativeApkBridge
      ? asset.downloadUrl
      : `/api/updates/download-asset?name=${encodeURIComponent(asset.name)}`;

  const targetAsset = pickPlatformAsset(assets);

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
      'Fermeture automatique de l’application Hôte, installation et redémarrage du serveur (vos données sont intactes)...'
    );

    const startedAt = Date.now();
    // Wait briefly so the old process stops cleanly before probing health
    await new Promise((resolve) => setTimeout(resolve, 2500));

    while (Date.now() - startedAt < 120_000) {
      try {
        const probeCtrl = new AbortController();
        const probeTimer = setTimeout(() => probeCtrl.abort(), 4500);
        try {
          const res = await fetch(`/api/health?ts=${Date.now()}`, {
            cache: 'no-store',
            signal: probeCtrl.signal,
          });
          if (res.ok) {
            const health = (await res.json()) as { version?: string };
            const elapsed = Date.now() - startedAt;
            if (!health.version || health.version === latestVersion || elapsed > 35_000) {
              setApplyPhase('done');
              setApplyMessage(
                `Mise à jour v${health.version || latestVersion} installée. Rechargement de PlayOn...`
              );
              await purgeClientCaches();
              setTimeout(() => {
                window.location.reload();
              }, 500);
              return;
            }
          }
        } finally {
          clearTimeout(probeTimer);
        }
      } catch {
        // Server still restarting during Inno Setup update
      }
      await new Promise((resolve) => setTimeout(resolve, 1400));
    }

    const isQuickTunnel =
      typeof window !== 'undefined' &&
      window.location.hostname.toLowerCase().endsWith('.trycloudflare.com');
    setApplying(false);
    setApplyPhase('done');
    setApplyMessage(
      isQuickTunnel
        ? 'Installation déclenchée sur le PC Hôte. Comme le tunnel Cloudflare temporaire redémarre avec le serveur, vérifiez la nouvelle adresse HTTPS dans PlayOn Host Admin si la page ne se recharge pas.'
        : 'Installation terminée. Cliquez sur « Vérifier » ou rechargez la page si nécessaire.'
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

  const parseJsonSafe = async <T,>(res: Response): Promise<T | null> => {
    try {
      const raw = await res.text();
      if (!raw || !raw.trim()) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };

  const isServerReachable = async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const res = await fetch(`/api/health?ts=${Date.now()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (res.ok) return true;
      } catch {
        // Retry once after brief pause
      } finally {
        clearTimeout(timer);
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
    return false;
  };

  const triggerAssetDownload = (asset: UpdateAssetInfo) => {
    const href = buildSafeDownloadHref(asset);
    const link = document.createElement('a');
    link.href = href;
    link.download = asset.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleApplyDirectUpdate = async () => {
    setApplying(true);
    setApplyPhase('downloading');
    setApplyProgress(5);
    setApplyMessage('Vérification de la dernière version disponible sur GitHub...');

    let liveStatus: UpdateStatus | null = updateStatus;
    try {
      const checkCtrl = new AbortController();
      const checkTimer = setTimeout(() => checkCtrl.abort(), 10000);
      try {
        const checkRes = await fetch('/api/updates/check?force=1', {
          cache: 'no-store',
          signal: checkCtrl.signal,
        });
        if (checkRes.ok) {
          const parsedCheck = await parseJsonSafe<UpdateStatus>(checkRes);
          if (parsedCheck) liveStatus = parsedCheck;
        }
      } finally {
        clearTimeout(checkTimer);
      }
    } catch {
      // Continue with existing status if check failed
    }

    const liveLatestVersion = liveStatus?.latestVersion || latestVersion;
    const liveClientApkHasUpdate = Boolean(
      nativeAppVersion && compareSemverClient(liveLatestVersion, nativeAppVersion) > 0
    );
    const liveServerHasUpdate = Boolean(liveStatus?.hasUpdate);
    const liveHasUpdate = nativeAppVersion ? liveClientApkHasUpdate : liveServerHasUpdate;
    const liveAssets = liveStatus?.assets || assets;
    const liveTargetAsset = pickPlatformAsset(liveAssets) || targetAsset;

    setApplyProgress(12);
    setApplyMessage(
      `Préparation de la mise à jour v${liveLatestVersion} (vos données restent intactes)...`
    );

    // 1. Native Android / Amazon Fire TV APK updater
    if (isNativeApkBridge) {
      if (nativeAppVersion && !liveClientApkHasUpdate) {
        if (liveServerHasUpdate && isAdmin) {
          setApplyProgress(25);
          setApplyMessage(
            `Application déjà en v${nativeAppVersion}. Lancement de la mise à jour silencieuse du serveur Hôte vers v${liveLatestVersion}...`
          );
          try {
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (authToken) headers.Authorization = `Bearer ${authToken}`;
            const applyRes = await fetch('/api/updates/apply', {
              method: 'POST',
              headers,
              cache: 'no-store',
              body: JSON.stringify({ force: true, targetVersion: liveLatestVersion }),
            });
            const body = await parseJsonSafe<UpdateApplyStatusResponse & { error?: string }>(applyRes);
            if (!applyRes.ok) {
              setApplying(false);
              setApplyPhase('error');
              setApplyProgress(0);
              setApplyMessage(
                body?.error ||
                  body?.message ||
                  `Impossible de lancer la mise à jour du serveur Hôte (HTTP ${applyRes.status}).`
              );
              return;
            }
            if (body?.state === 'manual' || body?.state === 'up_to_date') {
              setApplying(false);
              setApplyPhase('done');
              setApplyProgress(100);
              setApplyMessage(body.message);
              return;
            }
            if (body) {
              setApplyProgress(body.progress || 25);
              setApplyMessage(body.message || `Téléchargement Host v${liveLatestVersion}...`);
              for (let pollIdx = 0; pollIdx < 160; pollIdx++) {
                await new Promise((resolve) => setTimeout(resolve, 900));
                try {
                  const stHeaders: Record<string, string> = {};
                  if (authToken) stHeaders.Authorization = `Bearer ${authToken}`;
                  const stRes = await fetch('/api/updates/apply/status', {
                    headers: stHeaders,
                    cache: 'no-store',
                  });
                  if (!stRes.ok) {
                    if (stRes.status === 401 || stRes.status === 403) {
                      setApplying(false);
                      setApplyPhase('error');
                      setApplyMessage('Session administrateur requise.');
                      return;
                    }
                    await waitForServerRestartAndReload();
                    return;
                  }
                  const st = await parseJsonSafe<UpdateApplyStatusResponse>(stRes);
                  if (!st) {
                    await waitForServerRestartAndReload();
                    return;
                  }
                  setApplyProgress(st.progress || 50);
                  setApplyMessage(st.message || 'Mise à jour du serveur Hôte en cours...');
                  if (st.state === 'installing') {
                    await waitForServerRestartAndReload();
                    return;
                  }
                  if (st.state === 'error') {
                    setApplying(false);
                    setApplyPhase('error');
                    setApplyMessage(st.message || 'Échec de la mise à jour du serveur Hôte.');
                    return;
                  }
                  if (st.state === 'up_to_date') {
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
            }
          } catch {
            setApplying(false);
            setApplyPhase('error');
            setApplyMessage('Erreur réseau lors de la mise à jour du serveur Hôte.');
            return;
          }
        }
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          liveServerHasUpdate
            ? `Votre application est déjà à jour (v${nativeAppVersion}). Le serveur Hôte est en v${serverVersion} : mettez à jour PlayOn Host Admin sur le PC serveur.`
            : `Votre application Android est déjà à jour (v${nativeAppVersion}).`
        );
        return;
      }
      if (!liveTargetAsset?.downloadUrl) {
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(
          `Aucun fichier APK trouvé pour v${liveLatestVersion}. Vérifiez les mises à jour dans quelques instants.`
        );
        return;
      }
      if (nativeBridge?.openDownloadUrl) {
        const opened = nativeBridge.openDownloadUrl(liveTargetAsset.downloadUrl);
        if (opened) {
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement de ${liveTargetAsset.name} ouvert dans le navigateur Android. Ouvrez le fichier téléchargé pour installer v${liveLatestVersion} (données conservées). Si Play Protect affiche un avertissement hors Play Store, touchez « Installer quand même ».`
          );
          return;
        }
      }
      if (nativeBridge?.installUpdate) {
        const started = nativeBridge.installUpdate(liveTargetAsset.downloadUrl, liveLatestVersion);
        if (started) {
          return;
        }
      }
      setApplying(false);
      setApplyPhase('error');
      setApplyMessage('Impossible de démarrer le téléchargement APK. Utilisez le lien direct ci-dessous.');
      return;
    }

    // 2. Host Windows / Admin Server direct silent installer via backend
    if (isHostServerTarget) {
      if (!isAdmin) {
        if (liveTargetAsset) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement de ${liveTargetAsset.name} lancé (mise à jour sur place de PlayOn Host Admin). Ouvrez-le pour installer v${liveLatestVersion}, ou connectez-vous en Admin pour l’installation silencieuse.`
          );
        } else {
          setApplying(false);
          setApplyPhase('error');
          setApplyMessage(
            'Connectez-vous en tant qu’administrateur Hôte pour lancer l’installation automatique de PlayOn Host Admin.'
          );
        }
        return;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      let applyRes: Response | null = null;
      let initial: UpdateApplyStatusResponse | null = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 35000);
        try {
          const candidateRes = await fetch('/api/updates/apply', {
            method: 'POST',
            headers,
            cache: 'no-store',
            signal: ctrl.signal,
            body: JSON.stringify({
              force: liveHasUpdate,
              targetVersion: liveLatestVersion,
              targetAssetName: liveTargetAsset?.name,
            }),
          });
          applyRes = candidateRes;
          if (candidateRes.status === 401 || candidateRes.status === 403) {
            break;
          }
          initial = await parseJsonSafe<UpdateApplyStatusResponse>(candidateRes);
          if (initial || (candidateRes.status < 500 && candidateRes.status !== 404)) {
            break;
          }
        } catch {
          applyRes = null;
          initial = null;
          // Check whether attempt already kicked off background download on the host
          try {
            const stHeaders: Record<string, string> = {};
            if (authToken) stHeaders.Authorization = `Bearer ${authToken}`;
            const stProbe = await fetch('/api/updates/apply/status', {
              headers: stHeaders,
              cache: 'no-store',
            });
            if (stProbe.ok) {
              const stJson = await parseJsonSafe<UpdateApplyStatusResponse>(stProbe);
              if (stJson && (stJson.state === 'downloading' || stJson.state === 'installing')) {
                applyRes = stProbe;
                initial = stJson;
                break;
              }
            }
          } catch {
            // Ignore status recovery probe error
          }
        } finally {
          clearTimeout(timer);
        }
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 800));
        }
      }

      if (applyRes && (applyRes.status === 401 || applyRes.status === 403)) {
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(
          'Connectez-vous en tant qu’administrateur Hôte pour appliquer la mise à jour serveur.'
        );
        return;
      }

      if (!applyRes || !initial) {
        const reachable = await isServerReachable();
        if (reachable && liveTargetAsset?.downloadUrl) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement direct de ${liveTargetAsset.name} lancé (serveur connecté). Exécutez-le pour installer v${liveLatestVersion} automatiquement (fermeture du serveur incluse, sans perte de données).`
          );
          return;
        }
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(
          reachable
            ? `Impossible de démarrer l’installation automatique (HTTP ${applyRes?.status || 'invalide'}). Utilisez le lien de téléchargement direct ci-dessous.`
            : 'Le serveur hôte est momentanément injoignable. Vérifiez qu’il est démarré ou utilisez le téléchargement direct ci-dessous.'
        );
        return;
      }

      setApplyProgress(initial.progress || 15);
      setApplyMessage(initial.message || 'Téléchargement en cours...');

      if (initial.state === 'manual') {
        if (liveTargetAsset?.downloadUrl && (isWindowsDesktop || isMacDesktop || isAndroidDevice)) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement de ${liveTargetAsset.name} lancé. Ouvrez le fichier téléchargé pour mettre à jour PlayOn v${liveLatestVersion} sans perte de données.`
          );
          return;
        }
        const reloaded = await applyPwaInAppRefresh();
        if (!reloaded) {
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            initial.message || `PlayOn v${currentVersion} est synchronisé.`
          );
        }
        return;
      }

      if (initial.state === 'up_to_date') {
        const reloaded = await applyPwaInAppRefresh();
        if (!reloaded) {
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            initial.message || `PlayOn Host Admin v${currentVersion} est à jour. Aucune donnée modifiée.`
          );
        }
        return;
      }

      if (!applyRes.ok || initial.state === 'error') {
        if (liveTargetAsset?.downloadUrl && applyRes.status >= 500) {
          triggerAssetDownload(liveTargetAsset);
          setApplying(false);
          setApplyPhase('done');
          setApplyProgress(100);
          setApplyMessage(
            `Téléchargement direct de ${liveTargetAsset.name} lancé pour installer v${liveLatestVersion}.`
          );
          return;
        }
        setApplying(false);
        setApplyPhase('error');
        setApplyMessage(initial.message || 'Échec du téléchargement de la mise à jour.');
        return;
      }

      // Poll /api/updates/apply/status resiliently until installing or server restarts
      let consecutiveFailures = 0;
      let lastKnownProgress = initial.progress || 15;
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, 900));
        const pollCtrl = new AbortController();
        const pollTimer = setTimeout(() => pollCtrl.abort(), 8000);
        try {
          const pollHeaders: Record<string, string> = {};
          if (authToken) pollHeaders.Authorization = `Bearer ${authToken}`;
          const statusRes = await fetch('/api/updates/apply/status', {
            headers: pollHeaders,
            cache: 'no-store',
            signal: pollCtrl.signal,
          });
          if (statusRes.status === 401 || statusRes.status === 403) {
            setApplying(false);
            setApplyPhase('error');
            setApplyMessage('Session administrateur expirée ou requise.');
            return;
          }
          const statusJson = statusRes.ok
            ? await parseJsonSafe<UpdateApplyStatusResponse>(statusRes)
            : null;
          if (!statusRes.ok || !statusJson) {
            consecutiveFailures += 1;
            const stillUp = lastKnownProgress < 85 ? await isServerReachable() : false;
            if (!stillUp && (lastKnownProgress >= 85 || consecutiveFailures >= 4)) {
              await waitForServerRestartAndReload();
              return;
            }
            if (consecutiveFailures >= 8) {
              setApplying(false);
              setApplyPhase('error');
              setApplyMessage(
                'Suivi de mise à jour interrompu. Utilisez le lien de téléchargement direct ci-dessous.'
              );
              return;
            }
            continue;
          }

          consecutiveFailures = 0;
          lastKnownProgress = statusJson.progress || lastKnownProgress;
          setApplyProgress(statusJson.progress || 50);
          setApplyMessage(statusJson.message || 'Mise à jour en cours...');

          if (statusJson.state === 'installing') {
            await waitForServerRestartAndReload();
            return;
          }
          if (statusJson.state === 'error') {
            setApplying(false);
            setApplyPhase('error');
            setApplyMessage(statusJson.message || 'Échec de l’installation de la mise à jour.');
            return;
          }
          if (statusJson.state === 'up_to_date') {
            setApplying(false);
            setApplyPhase('done');
            setApplyProgress(100);
            onRefreshCheck().catch(() => {});
            return;
          }
        } catch {
          consecutiveFailures += 1;
          const stillUp = lastKnownProgress < 85 ? await isServerReachable() : false;
          if (!stillUp && (lastKnownProgress >= 85 || consecutiveFailures >= 4)) {
            await waitForServerRestartAndReload();
            return;
          }
          if (consecutiveFailures >= 8) {
            setApplying(false);
            setApplyPhase('error');
            setApplyMessage(
              'Le serveur n’a pas répondu pendant le suivi. Utilisez le téléchargement direct ci-dessous.'
            );
            return;
          }
        } finally {
          clearTimeout(pollTimer);
        }
      }
    }

    // 3. Web / PWA, Android browser, macOS & Windows Player Client: same-origin download + instructions
    try {
      const shouldDownloadBinary = Boolean(
        liveTargetAsset?.downloadUrl &&
          ((isWindowsDesktop && liveHasUpdate) || (isMacDesktop && liveHasUpdate) || (isAndroidDevice && liveHasUpdate))
      );
      if (shouldDownloadBinary && liveTargetAsset) {
        setApplyProgress(85);
        setApplyMessage(
          `Téléchargement de ${liveTargetAsset.name} en cours...`
        );
        const link = document.createElement('a');
        link.href = buildSafeDownloadHref(liveTargetAsset);
        link.download = liveTargetAsset.name;
        document.body.appendChild(link);
        link.click();
        link.remove();

        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          isWindowsDesktop
            ? `Téléchargement de ${liveTargetAsset.name} lancé. Si Edge demande « Voulez-vous quand même le conserver ? », cliquez sur « Conserver » → « Afficher plus » → « Conserver quand même », puis lancez le fichier (fermeture et redémarrage automatiques, aucune perte de données). Astuce : la mise à jour depuis l’icône PlayOn dans la barre des tâches contourne cet avertissement.`
            : `Téléchargement de ${liveTargetAsset.name} lancé. Ouvrez le fichier téléchargé pour mettre à jour PlayOn v${liveLatestVersion} sans créer de doublon ni perdre vos données.`
        );
        return;
      }

      if (nativeAppVersion && !liveHasUpdate && liveServerHasUpdate && isAdmin) {
        // Windows Player or Mac desktop already up-to-date while host is behind: allow remote host update
        try {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (authToken) headers.Authorization = `Bearer ${authToken}`;
          const applyRes = await fetch('/api/updates/apply', {
            method: 'POST',
            headers,
            cache: 'no-store',
            body: JSON.stringify({ force: true, targetVersion: liveLatestVersion }),
          });
          if (applyRes.ok) {
            await waitForServerRestartAndReload();
            return;
          }
        } catch {
          // Fall through to status summary
        }
      }

      await purgeClientCaches();
      const swReloaded = await applyPwaInAppRefresh();
      if (!swReloaded) {
        setApplying(false);
        setApplyPhase('done');
        setApplyProgress(100);
        setApplyMessage(
          liveHasUpdate
            ? `Nouvelle version v${liveLatestVersion} disponible ci-dessous.`
            : `PlayOn v${currentVersion} est déjà à jour et synchronisé avec vos données existantes.`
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Mises à jour directes PlayOn"
    >
      <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto playon-scroll bg-[#11151E] border border-white/10 rounded-2xl my-auto shadow-2xl">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            {hasUpdate ? (
              <Sparkles className="w-5 h-5 text-[#FB923C]" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-[#22C55E]" />
            )}
            <div>
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                {hasUpdate
                  ? `Mise à jour v${latestVersion} prête`
                  : hostNeedsUpdateOnly
                    ? `App à jour · Serveur v${serverVersion}`
                    : 'Mises à jour PlayOn'}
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
                  hasUpdate || hostNeedsUpdateOnly ? 'text-[#FB923C]' : 'text-[#22C55E]'
                }`}
              >
                v{latestVersion}
              </p>
            </div>
          </div>

          {hostNeedsUpdateOnly && (
            <div className="p-3.5 rounded-xl bg-[#FB923C]/10 border border-[#FB923C]/35 text-xs text-[#FDBA74] leading-relaxed">
              Votre application est déjà en <strong className="text-[#F4F5F7]">v{nativeAppVersion}</strong>. Seul le serveur Hôte Windows est encore en <strong className="text-[#F4F5F7]">v{serverVersion}</strong>{isAdmin ? ' : cliquez sur « Mettre à jour le serveur » ci-dessous pour le mettre à jour.' : ' : mettez à jour PlayOn Host Admin sur le PC serveur.'}
            </div>
          )}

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
                    href={buildSafeDownloadHref(targetAsset)}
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
                      ['macos', 'Apple Mac'],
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
                      <li>Téléchargez et lancez PlayOn-Host-Admin-Setup.exe (uniquement sur le PC serveur).</li>
                      <li>L’installateur ferme automatiquement PlayOn dans la barre des tâches, met à jour Node.js/FFmpeg et conserve toutes vos données sans action manuelle.</li>
                      <li>Connectez-vous en Hôte Admin puis vérifiez vos dossiers et clients dans Admin.</li>
                    </>
                  )}
                  {guideDevice === 'windows-player' && (
                    <>
                      <li>Astuce recommandée : clic droit sur l’icône PlayOn dans la barre des tâches Windows → « Installer M.A.J » (mise à jour silencieuse avec fermeture, vidage du cache et redémarrage automatique).</li>
                      <li>Sinon, si vous passez par Edge et voyez « Voulez-vous quand même le conserver ? », cliquez sur « Conserver » → « Afficher plus » → « Conserver quand même ».</li>
                      <li>Acceptez SmartScreen si demandé (« Informations complémentaires → Exécuter »). L’adresse serveur est déjà mémorisée.</li>
                    </>
                  )}
                  {guideDevice === 'macos' && (
                    <>
                      <li>Téléchargez et ouvrez PlayOn-macOS-Player.dmg puis glissez PlayOn Player dans Applications.</li>
                      <li>Au premier lancement, faites clic droit → Ouvrir (ou Réglages Système → Confidentialité et sécurité).</li>
                      <li>Entrez l’adresse LAN ou HTTPS de votre serveur PlayOn et connectez-vous.</li>
                    </>
                  )}
                  {guideDevice === 'android' && (
                    <>
                      <li>Téléchargez PlayOn-Android-Mobile.apk sur votre appareil Android.</li>
                      <li>Ouvrez l’APK, autorisez votre navigateur à installer des applications si demandé, et si Google Play Protect affiche un avis hors Play Store, touchez « Installer quand même ».</li>
                      <li>Ouvrez PlayOn, indiquez l’URL du serveur et connectez-vous.</li>
                    </>
                  )}
                  {guideDevice === 'ios' && (
                    <>
                      <li>Option A (Safari obligatoire) : ouvrez votre serveur PlayOn dans Safari → onglet Applications → Apple iPhone &amp; iPad → Profil iOS (.mobileconfig) → Autoriser → Fermer.</li>
                      <li>Ouvrez Réglages → Profil téléchargé en haut (ou Général → VPN et gestion de l’appareil → PlayOn) → Installer → code iPhone/iPad → Installer → OK.</li>
                      <li>Option B (sans Réglages) : dans Safari, appuyez sur Partager → « Sur l’écran d’accueil » → Ajouter.</li>
                    </>
                  )}
                  {guideDevice === 'firetv' && (
                    <>
                      <li>Activez « Applications de sources inconnues » dans Paramètres → Ma Fire TV → Options développeurs.</li>
                      <li>Téléchargez PlayOn-FireStick-TV.apk via l’app Downloader (ou ouvrez /?mode=tv dans Silk) puis validez l’installation.</li>
                      <li>Installez et couplez votre écran TV avec le code à 6 chiffres ou votre compte.</li>
                    </>
                  )}
                </ol>
              </div>
            )}
          </div>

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
                      : hostNeedsUpdateOnly && isAdmin
                        ? `Mettre à jour le serveur → v${latestVersion}`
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
