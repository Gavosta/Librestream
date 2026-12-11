import {useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import './index.css';

import {
  capturePlayerClientVersionFromUrl,
} from './utils/clientVersion';

declare const __PLAYON_APP_VERSION__: string | undefined;

async function purgeServiceWorkersAndCaches() {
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
    // Ignore cache clear failures
  }
}

let appMounted = false;
let reloadInProgress = false;
let controllerChangedDuringBoot = false;

function reloadOnce() {
  if (reloadInProgress) return;
  reloadInProgress = true;
  window.location.reload();
}

async function checkLocalUpgradeBeforeMount(): Promise<boolean> {
  try {
    const { poV } = capturePlayerClientVersionFromUrl();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (appMounted) {
          reloadOnce();
        } else {
          controllerChangedDuringBoot = true;
        }
      });
    }

    const clientVer = typeof __PLAYON_APP_VERSION__ === 'string' ? __PLAYON_APP_VERSION__ : '';
    const prevClientVer = window.localStorage.getItem('playon_last_client_ver') || '';
    const prevPoV = window.localStorage.getItem('playon_last_po_v') || '';

    const nativeUpgraded = Boolean(poV && prevPoV !== poV);
    const bundleUpgraded = Boolean(clientVer && prevClientVer && prevClientVer !== clientVer);

    if (clientVer) {
      window.localStorage.setItem('playon_last_client_ver', clientVer);
    }
    if (poV) {
      window.localStorage.setItem('playon_last_po_v', poV);
    }

    if (nativeUpgraded || bundleUpgraded) {
      window.sessionStorage.setItem('playon_force_update_check', '1');
      await purgeServiceWorkersAndCaches();
      if (nativeUpgraded && poV) {
        const nativeMarker = `playon_reloaded_pov_${poV}`;
        if (!window.sessionStorage.getItem(nativeMarker)) {
          window.sessionStorage.setItem(nativeMarker, '1');
          return true;
        }
      }
    }

    return false;
  } catch {
    return false;
  }
}

async function syncServerBundleVersionInBackground(): Promise<void> {
  try {
    const clientVer = typeof __PLAYON_APP_VERSION__ === 'string' ? __PLAYON_APP_VERSION__ : '';
    if (!clientVer) return;

    const healthController = new AbortController();
    const healthTimeout = window.setTimeout(() => healthController.abort(), 2500);
    let res: Response;
    try {
      res = await fetch(`/api/health?ts=${Date.now()}`, {
        cache: 'no-store',
        signal: healthController.signal,
      });
    } finally {
      window.clearTimeout(healthTimeout);
    }
    if (!res.ok) return;
    const data = (await res.json()) as { version?: string };
    if (!data.version || data.version === clientVer) return;

    const markerKey = `playon_reloaded_for_${data.version}`;
    if (sessionStorage.getItem(markerKey)) return;
    sessionStorage.setItem(markerKey, '1');
    sessionStorage.setItem('playon_force_update_check', '1');

    await purgeServiceWorkersAndCaches();
    reloadOnce();
  } catch {
    // Ignore offline/network errors
  }
}

function BootedRoot() {
  useEffect(() => {
    (window as Window & { __playonBooted?: boolean }).__playonBooted = true;
  }, []);

  return (
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (import.meta.env.DEV) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister().catch(() => false))))
      .catch(() => {});
    return;
  }
  if (!import.meta.env.PROD) return;
  window.addEventListener('load', () => {
    void (async () => {
      try {
        const probe = await fetch('/sw.js', { method: 'HEAD', cache: 'no-store' });
        if (!probe.ok || probe.redirected) return;
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        void reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void reg.update().catch(() => {});
          }
        });
      } catch {
        // Ignore ServiceWorker errors behind redirected proxies
      }
    })();
  });
}

async function bootApp() {
  const shouldReload = await checkLocalUpgradeBeforeMount();
  if (shouldReload || controllerChangedDuringBoot) {
    reloadOnce();
    return;
  }

  setupServiceWorker();
  createRoot(document.getElementById('root')!).render(<BootedRoot />);
  appMounted = true;
  if (controllerChangedDuringBoot) {
    reloadOnce();
    return;
  }
  void syncServerBundleVersionInBackground();
}

void bootApp();


