import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import {getNativeClientInfo} from './utils/clientVersion.ts';
import './index.css';

declare const __PLAYON_APP_VERSION__: string | undefined;

async function purgeServiceWorkersAndHttpCaches() {
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
  }
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
  }
}

async function syncClientVersionWithServer() {
  try {
    // Persist native client version hints early before route params change
    getNativeClientInfo();

    if ('serviceWorker' in navigator) {
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });
    }

    const clientVer = typeof __PLAYON_APP_VERSION__ === 'string' ? __PLAYON_APP_VERSION__ : '';
    if (!clientVer) return;

    // Purge stale caches once when the installed bundle version advances
    try {
      const prevUiVer = localStorage.getItem('playon_last_ui_ver');
      if (prevUiVer !== clientVer) {
        localStorage.setItem('playon_last_ui_ver', clientVer);
        if (prevUiVer) {
          await purgeServiceWorkersAndHttpCaches();
        }
      }
    } catch {
      // Ignore storage error
    }

    const res = await fetch(`/api/health?ts=${Date.now()}`, {cache: 'no-store'});
    if (!res.ok) return;
    const data = (await res.json()) as {version?: string};
    if (!data.version || data.version === clientVer) return;

    const markerKey = `playon_reloaded_for_${data.version}`;
    if (sessionStorage.getItem(markerKey)) return;
    sessionStorage.setItem(markerKey, '1');

    await purgeServiceWorkersAndHttpCaches();
    window.location.reload();
  } catch {
    // Ignore offline/network errors
  }
}

void syncClientVersionWithServer();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
