import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  FolderSync,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { UpdateStatus } from '../types/media';

interface HostRemoteUpdateCardProps {
  authToken: string | null;
  onUpdated?: () => Promise<void> | void;
}

interface ApplyStatusPayload {
  state: 'idle' | 'downloading' | 'installing' | 'up_to_date' | 'manual' | 'error';
  progress: number;
  message: string;
  version: string;
}

export function HostRemoteUpdateCard({ authToken, onUpdated }: HostRemoteUpdateCardProps) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [phase, setPhase] = useState<
    'idle' | 'downloading' | 'uploading' | 'installing' | 'reloading' | 'done' | 'error' | 'manual'
  >('idle');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const checkUpdates = useCallback(
    async (force = false) => {
      setChecking(true);
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch(`/api/updates/check${force ? '?force=1' : ''}`, {
          headers,
          cache: 'no-store',
        });
        if (res.ok && mountedRef.current) {
          const data = (await res.json()) as UpdateStatus;
          setStatus(data);
        }
      } catch {
        // Ignore transient network errors
      } finally {
        if (mountedRef.current) setChecking(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    void checkUpdates(false);
  }, [checkUpdates]);

  const waitForHostRestart = useCallback(
    async (targetVersionLabel: string) => {
      if (!mountedRef.current) return;
      setPhase('reloading');
      setProgress(100);
      setMessage(
        'Remplacement des fichiers dans le même dossier et redémarrage du serveur Windows Host...'
      );

      const startedAt = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 2500));

      while (mountedRef.current && Date.now() - startedAt < 60_000) {
        try {
          const res = await fetch(`/api/health?ts=${Date.now()}`, { cache: 'no-store' });
          if (res.ok) {
            const health = (await res.json()) as { version?: string };
            setPhase('done');
            setMessage(
              `Mise à jour ${health.version ? `v${health.version}` : targetVersionLabel} appliquée avec succès dans le dossier d’origine.`
            );
            await checkUpdates(true);
            await onUpdated?.();
            setTimeout(() => {
              window.location.reload();
            }, 900);
            return;
          }
        } catch {
          // Host restarting during in-place file replacement
        }
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }

      if (mountedRef.current) {
        setPhase('done');
        setMessage(
          'Installation déclenchée sur Windows Host. Rechargez la page dans quelques secondes si nécessaire.'
        );
      }
    },
    [checkUpdates, onUpdated]
  );

  const handleApplyRemoteRelease = async (forceOverwrite: boolean) => {
    setPhase('downloading');
    setProgress(10);
    setMessage('Connexion au serveur Host pour lancer la mise à jour à distance...');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch('/api/updates/apply', {
        method: 'POST',
        headers,
        body: JSON.stringify({ force: forceOverwrite }),
      });

      const payload = (await res.json().catch(() => ({}))) as ApplyStatusPayload & {
        error?: string;
      };

      if (!res.ok) {
        setPhase('error');
        setProgress(0);
        setMessage(payload.error || payload.message || 'Impossible de lancer la mise à jour.');
        return;
      }

      if (payload.state === 'up_to_date') {
        setPhase('done');
        setProgress(100);
        setMessage(payload.message);
        return;
      }

      if (payload.state === 'manual') {
        setPhase('manual');
        setProgress(100);
        setMessage(payload.message);
        return;
      }

      setProgress(payload.progress || 20);
      setMessage(payload.message || 'Téléchargement du paquet Host sur Windows...');

      const pollStart = Date.now();
      while (mountedRef.current && Date.now() - pollStart < 180_000) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        try {
          const stHeaders: Record<string, string> = {};
          if (authToken) stHeaders.Authorization = `Bearer ${authToken}`;
          const stRes = await fetch('/api/updates/apply/status', {
            headers: stHeaders,
            cache: 'no-store',
          });
          if (!stRes.ok) {
            await waitForHostRestart(status?.latestVersion || '');
            return;
          }
          const st = (await stRes.json()) as ApplyStatusPayload;
          if (!mountedRef.current) return;
          setProgress(st.progress || 0);
          setMessage(st.message || '');
          if (st.state === 'installing') {
            setPhase('installing');
            await waitForHostRestart(st.version || status?.latestVersion || '');
            return;
          }
          if (st.state === 'error') {
            setPhase('error');
            return;
          }
          if (st.state === 'manual') {
            setPhase('manual');
            return;
          }
          if (st.state === 'up_to_date') {
            setPhase('done');
            return;
          }
        } catch {
          await waitForHostRestart(status?.latestVersion || '');
          return;
        }
      }
    } catch {
      setPhase('error');
      setProgress(0);
      setMessage('Erreur réseau lors du déclenchement de la mise à jour à distance.');
    }
  };

  const handleUploadPackage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.exe') && !lower.endsWith('.zip')) {
      setPhase('error');
      setMessage('Sélectionnez un paquet Windows valide (.exe ou .zip).');
      return;
    }

    setPhase('uploading');
    setProgress(2);
    setMessage(`Envoi de « ${file.name} » vers le serveur Host...`);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/updates/apply-upload?filename=${encodeURIComponent(file.name)}`);
    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
    }
    xhr.setRequestHeader('x-update-filename', file.name);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    xhr.upload.onprogress = (ev) => {
      if (!mountedRef.current || !ev.lengthComputable || ev.total <= 0) return;
      const pct = Math.max(2, Math.min(95, Math.round((ev.loaded / ev.total) * 95)));
      setProgress(pct);
      setMessage(`Transfert du paquet vers Windows Host (${pct}%)...`);
    };

    xhr.onload = () => {
      if (!mountedRef.current) return;
      let parsed: { message?: string; error?: string } = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as { message?: string; error?: string };
      } catch {
        // Ignore parse error
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        setPhase('installing');
        setProgress(100);
        setMessage(
          parsed.message ||
            'Paquet reçu. Remplacement des anciens fichiers et redémarrage du Host...'
        );
        void waitForHostRestart(file.name);
      } else {
        setPhase('error');
        setProgress(0);
        setMessage(parsed.error || `Échec de l’envoi du paquet (HTTP ${xhr.status}).`);
      }
    };

    xhr.onerror = () => {
      if (!mountedRef.current) return;
      setPhase('error');
      setProgress(0);
      setMessage('Erreur réseau pendant le transfert du paquet de mise à jour.');
    };

    xhr.send(file);
  };

  const isBusy =
    phase === 'downloading' ||
    phase === 'uploading' ||
    phase === 'installing' ||
    phase === 'reloading';
  const hasUpdate = Boolean(status?.hasUpdate);

  return (
    <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <span className="p-2.5 rounded-xl bg-[#FB923C]/15 text-[#FB923C] shrink-0">
            <FolderSync className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-[#F4F5F7]">
              Mise à jour à distance de l’application Host
            </h2>
            <p className="text-xs text-[#9AA3B2] mt-1">
              Supprime l’ancienne version et installe/écrase les nouveaux fichiers dans le même dossier Windows, tout en conservant vos médias, dossiers, comptes et <code className="font-mono">.env</code>.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={checking || isBusy}
          onClick={() => void checkUpdates(true)}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C]/60 cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          <span>Vérifier</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
          <p className="text-[11px] text-[#9AA3B2]">Version installée (Host)</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-[#F4F5F7] mt-0.5">
            v{status?.currentVersion || '—'}
          </p>
        </div>

        <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
          <p className="text-[11px] text-[#9AA3B2]">Dernière version disponible</p>
          <p
            className={`text-sm font-semibold font-mono tabular-nums mt-0.5 ${
              hasUpdate ? 'text-[#22C55E]' : 'text-[#F4F5F7]'
            }`}
          >
            v{status?.latestVersion || '—'}
            {hasUpdate ? ' · Nouvelle version' : ' · À jour'}
          </p>
        </div>

        <div className="rounded-xl bg-[#090B10] border border-white/[0.06] px-3.5 py-2.5">
          <p className="text-[11px] text-[#9AA3B2]">Dossier cible (écrasement sur place)</p>
          <p className="text-xs font-mono text-[#FDBA74] truncate mt-0.5" title={status?.hostAppDir || ''}>
            {status?.hostAppDir || 'Dossier courant du serveur Host'}
          </p>
        </div>
      </div>

      {phase !== 'idle' && (
        <div
          className={`rounded-xl border p-4 space-y-2.5 ${
            phase === 'error'
              ? 'bg-[#EF4444]/10 border-[#EF4444]/30'
              : phase === 'done'
                ? 'bg-[#22C55E]/10 border-[#22C55E]/30'
                : 'bg-[#090B10] border-white/[0.08]'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#F4F5F7] min-w-0">
              {isBusy && <Loader2 className="w-4 h-4 text-[#FB923C] animate-spin shrink-0" />}
              {phase === 'done' && (
                <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
              )}
              <span className="truncate sm:whitespace-normal">{message}</span>
            </div>
            {isBusy && (
              <span className="text-xs font-mono tabular-nums text-[#FDBA74] shrink-0">
                {progress}%
              </span>
            )}
          </div>
          {isBusy && (
            <div className="w-full h-2 rounded-md bg-[#11151E] overflow-hidden">
              <div
                className="h-full playon-gradient-bar transition-all duration-300"
                style={{ width: `${Math.max(4, Math.min(100, progress))}%` }}
              />
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void handleApplyRemoteRelease(!hasUpdate)}
          className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl playon-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          <ArrowDownToLine className="w-4 h-4" />
          <span>
            {hasUpdate
              ? `Mettre à jour le Host à distance (v${status?.latestVersion})`
              : `Réappliquer / Écraser la version (v${status?.latestVersion || status?.currentVersion || ''})`}
          </span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".exe,.zip"
          onChange={handleUploadPackage}
          className="hidden"
        />
        <button
          type="button"
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-xs font-semibold text-[#F4F5F7] hover:border-[#FB923C]/60 cursor-pointer disabled:opacity-50"
        >
          <Upload className="w-4 h-4 text-[#FB923C]" />
          <span>Envoyer un paquet (.exe / .zip)</span>
        </button>
      </div>
    </div>
  );
}
