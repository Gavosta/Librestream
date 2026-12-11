export function compareSemverClient(a: string, b: string): number {
  const pa = String(a || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export interface PlayOnNativeBridgeInfo {
  isSupported?: () => boolean;
  getAppVersion?: () => string;
  getPlatform?: () => string;
  openDownloadUrl?: (downloadUrl: string) => boolean;
  installUpdate?: (downloadUrl: string, version: string) => boolean;
}

export interface InstalledClientAppInfo {
  installedClientVersion: string | null;
  isNativeApkBridge: boolean;
  isWindowsPlayerClient: boolean;
  isTvClient: boolean;
}

const PLAYER_VERSION_SESSION_KEY = 'playon_player_client_version';

export function capturePlayerClientVersionFromUrl(): { poV: string; pcv: string } {
  if (typeof window === 'undefined') return { poV: '', pcv: '' };
  try {
    const url = new URL(window.location.href);
    const poV = (url.searchParams.get('_po_v') || '').trim();
    const pcv = (url.searchParams.get('_pcv') || '').trim();
    if (/^\d+\.\d+\.\d+$/.test(pcv)) {
      window.sessionStorage.setItem(PLAYER_VERSION_SESSION_KEY, pcv);
    }
    if (url.searchParams.has('_po_v') || url.searchParams.has('_pcv')) {
      url.searchParams.delete('_po_v');
      url.searchParams.delete('_pcv');
      const cleanedSearch = url.searchParams.toString();
      const nextUrl = `${url.pathname}${cleanedSearch ? `?${cleanedSearch}` : ''}${url.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
    return { poV, pcv };
  } catch {
    return { poV: '', pcv: '' };
  }
}

export function getInstalledClientAppInfo(opts?: {
  appMode?: 'standard' | 'host' | 'client' | 'tv';
}): InstalledClientAppInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      installedClientVersion: null,
      isNativeApkBridge: false,
      isWindowsPlayerClient: false,
      isTvClient: false,
    };
  }

  const nativeBridge = (window as Window & { PlayOnNative?: PlayOnNativeBridgeInfo }).PlayOnNative;
  const isNativeApkBridge = Boolean(nativeBridge?.isSupported?.());
  const ua = navigator.userAgent || '';
  const uaApkMatch = /PlayOn(?:Android|FireTV|Mac|IOS)\/(\d+\.\d+\.\d+)/i.exec(ua);
  const nativeBridgeVer = (nativeBridge?.getAppVersion?.() || '').trim();
  const apkVersion =
    (/^\d+\.\d+\.\d+$/.test(nativeBridgeVer) ? nativeBridgeVer : '') ||
    uaApkMatch?.[1] ||
    '';
  const isTvClient =
    opts?.appMode === 'tv' || /PlayOnFireTV|AFT[A-Z0-9]+|Silk/i.test(ua);

  if (apkVersion) {
    return {
      installedClientVersion: apkVersion,
      isNativeApkBridge,
      isWindowsPlayerClient: false,
      isTvClient,
    };
  }

  let storedPcv = '';
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('_pcv') || '';
    const candidate = fromQuery || window.sessionStorage.getItem(PLAYER_VERSION_SESSION_KEY) || '';
    if (/^\d+\.\d+\.\d+$/.test(candidate.trim())) {
      storedPcv = candidate.trim();
    }
  } catch {
    // Ignore storage read errors
  }

  const isHostMode = opts?.appMode === 'host';
  const isWindowsDesktop = /Windows/i.test(ua);
  const isWindowsPlayerClient = Boolean(storedPcv && !isHostMode && isWindowsDesktop);

  return {
    installedClientVersion: isWindowsPlayerClient ? storedPcv : null,
    isNativeApkBridge,
    isWindowsPlayerClient,
    isTvClient,
  };
}
