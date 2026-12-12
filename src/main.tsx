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

async function syncClientVersionWithServer() {
  try {
    const { poV } = capturePlayerClientVersionFromUrl();

    if ('serviceWorker' in navigator) {
      const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);
      const bootStartedAt = Date.now();
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadControllerAtBoot || Date.now() - bootStartedAt < 8000 || reloading) return;
        reloading = true;
        window.location.reload();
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
          window.location.reload();
          return;
        }
      }
    }

    if (!clientVer) return;

    const res = await fetch(`/api/health?ts=${Date.now()}`, {cache: 'no-store'});
    if (!res.ok) return;
    const data = (await res.json()) as {version?: string};
    if (!data.version || data.version === clientVer) return;

    const markerKey = `playon_reloaded_for_${data.version}`;
    if (sessionStorage.getItem(markerKey)) return;
    sessionStorage.setItem(markerKey, '1');
    sessionStorage.setItem('playon_force_update_check', '1');

    await purgeServiceWorkersAndCaches();
    window.location.reload();
  } catch {
    // Ignore offline/network errors
  }
}

void syncClientVersionWithServer();

function BootedRoot() {
  useEffect(() => {
    (window as Window & { __playonBooted?: boolean }).__playonBooted = true;
    try {
      sessionStorage.removeItem('playon_boot_retry_at');
    } catch {
      // Ignore storage failures
    }
  }, []);

  return (
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(<BootedRoot />);


