import { useState } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { UpdateStatus } from '../types/media';
import { formatBytes } from '../utils/format';

interface UpdateModalProps {
  open: boolean;
  updateStatus: UpdateStatus | null;
  onClose: () => void;
  onRefreshCheck: () => Promise<void>;
  onOpenDownloads?: () => void;
}

export function UpdateModal({
  open,
  updateStatus,
  onClose,
  onRefreshCheck,
  onOpenDownloads,
}: UpdateModalProps) {
  const [checking, setChecking] = useState(false);

  if (!open) return null;

  const handleForceCheck = async () => {
    setChecking(true);
    try {
      await onRefreshCheck();
    } finally {
      setChecking(false);
    }
  };

  const hasUpdate = Boolean(updateStatus?.hasUpdate);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Mises à jour GitHub PlayOn"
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
                {hasUpdate ? 'Nouvelle mise à jour disponible' : 'Mises à jour PlayOn'}
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Vérification automatique à l’ouverture sur GitHub Releases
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

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <p className="text-xs text-[#9AA3B2]">Version installée</p>
              <p className="text-base font-mono font-semibold tabular-nums text-[#F4F5F7]">
                v{updateStatus?.currentVersion || '1.1.1'}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06]">
              <p className="text-xs text-[#9AA3B2]">Dernière Release GitHub</p>
              <p
                className={`text-base font-mono font-semibold tabular-nums ${
                  hasUpdate ? 'text-[#FB923C]' : 'text-[#22C55E]'
                }`}
              >
                v{updateStatus?.latestVersion || updateStatus?.currentVersion || '1.1.1'}
              </p>
            </div>
          </div>

          {updateStatus?.releaseNotes && (
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5 max-h-40 overflow-y-auto playon-scroll">
              <p className="text-xs font-semibold text-[#F4F5F7]">{updateStatus.releaseName}</p>
              <p className="text-xs text-[#9AA3B2] whitespace-pre-line leading-relaxed">
                {updateStatus.releaseNotes}
              </p>
            </div>
          )}

          {updateStatus?.assets && updateStatus.assets.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#9AA3B2]">
                Installateurs disponibles sur GitHub (.exe, .apk) :
              </p>
              <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden max-h-56 overflow-y-auto playon-scroll">
                {updateStatus.assets.map((asset) => {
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
                    <a
                      key={asset.name}
                      href={asset.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#090B10]/60 hover:bg-[#171C28] text-xs transition-colors"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-[#171C28] text-[10px] font-medium text-[#FDBA74] shrink-0">
                          {roleTag}
                        </span>
                        <span className="font-mono text-[#F4F5F7] truncate">{asset.name}</span>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-[#FB923C] shrink-0 tabular-nums">
                        <span className="text-[#9AA3B2]">{formatBytes(asset.size)}</span>
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                      </span>
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              disabled={checking}
              onClick={handleForceCheck}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Vérification...' : 'Vérifier maintenant'}</span>
            </button>

            <div className="flex items-center gap-2">
              {onOpenDownloads && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDownloads();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FB923C] cursor-pointer"
                >
                  Paquets locaux
                </button>
              )}

              <a
                href={
                  updateStatus?.githubReleaseUrl || 'https://github.com/Gavosta/PlayOn/releases'
                }
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl playon-btn-primary text-xs"
              >
                <span>Télécharger sur GitHub</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
