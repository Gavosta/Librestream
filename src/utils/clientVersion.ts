export interface NativeClientInfo {
  appVersion: string | null;
  platform: string | null;
  isNativeClient: boolean;
}

interface PlayOnNativeBridge {
  isSupported?: () => boolean;
  getAppVersion?: () => string;
  getPlatform?: () => string;
  openDownloadUrl?: (downloadUrl: string) => boolean;
  installUpdate?: (downloadUrl: string, version: string) => boolean;
}

type WindowWithPlayOnNative = Window & {
  PlayOnNative?: PlayOnNativeBridge;
};

const STORAGE_VER_KEY = 'playon_client_app_version';
const STORAGE_PLATFORM_KEY = 'playon_client_app_platform';

export function compareSemverStrings(a: string, b: string): number {
  const pa = (a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = (b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function getNativeClientInfo(): NativeClientInfo {
  if (typeof window === 'undefined') {
    return { appVersion: null, platform: null, isNativeClient: false };
  }

  // 1. Capture query hints passed by native desktop wrappers (e.g. PlayOn-Player.exe)
  try {
    const url = new URL(window.location.href);
    const qVer = (url.searchParams.get('clientVer') || '').trim().replace(/^v/i, '');
    const qPlat = (url.searchParams.get('clientPlatform') || '').trim().toLowerCase();
    let mutatedUrl = false;
    if (/^\d+\.\d+\.\d+$/.test(qVer)) {
      sessionStorage.setItem(STORAGE_VER_KEY, qVer);
      url.searchParams.delete('clientVer');
      mutatedUrl = true;
    }
    if (qPlat) {
      sessionStorage.setItem(STORAGE_PLATFORM_KEY, qPlat);
      url.searchParams.delete('clientPlatform');
      mutatedUrl = true;
    }
    if (mutatedUrl) {
      const nextSearch = url.searchParams.toString();
      const nextRelative = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
      window.history.replaceState({}, '', nextRelative);
    }
  } catch {
    // Ignore URL/sessionStorage failures
  }

  const nativeBridge = (window as WindowWithPlayOnNative).PlayOnNative;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const uaMatch = /PlayOn(?:Android|FireTV|Mac|Player)\/(\d+\.\d+\.\d+)/i.exec(ua);

  const bridgeVer = (nativeBridge?.getAppVersion?.() || '').trim().replace(/^v/i, '');
  let storedVer = '';
  let storedPlat = '';
  try {
    storedVer = (sessionStorage.getItem(STORAGE_VER_KEY) || '').trim().replace(/^v/i, '');
    storedPlat = (sessionStorage.getItem(STORAGE_PLATFORM_KEY) || '').trim().toLowerCase();
  } catch {
    // Ignore storage error
  }

  const appVersion =
    (/^\d+\.\d+\.\d+$/.test(bridgeVer) ? bridgeVer : '') ||
    (uaMatch?.[1] || '') ||
    (/^\d+\.\d+\.\d+$/.test(storedVer) ? storedVer : '') ||
    null;

  const bridgePlat = (nativeBridge?.getPlatform?.() || '').trim().toLowerCase();
  const uaPlat = /PlayOnFireTV/i.test(ua)
    ? 'firetv'
    : /PlayOnAndroid/i.test(ua)
      ? 'android'
      : /PlayOnMac/i.test(ua)
        ? 'macos'
        : /PlayOnPlayer/i.test(ua)
          ? 'windows-player'
          : '';

  const platform = bridgePlat || uaPlat || storedPlat || null;
  const isNativeClient = Boolean(nativeBridge?.isSupported?.() || appVersion);

  return { appVersion, platform, isNativeClient };
}
