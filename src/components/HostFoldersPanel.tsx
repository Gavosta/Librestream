import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUp, Check, Folder, FolderPlus, Pencil, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import type { HostFolderEntry, MediaCategory, PrivacyVisibility } from '../types/media';

interface HostFoldersPanelProps {
  authToken: string | null;
  onMediaIndexed: () => Promise<void>;
}

const CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];

export function HostFoldersPanel({ authToken, onMediaIndexed }: HostFoldersPanelProps) {
  const [folders, setFolders] = useState<HostFolderEntry[]>([]);
  const [pathInput, setPathInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [defaultCat, setDefaultCat] = useState<MediaCategory>('Film');
  const [visibility, setVisibility] = useState<PrivacyVisibility>('external');

  const [browserOpen, setBrowserOpen] = useState(false);
  const [browseDir, setBrowseDir] = useState('');
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [dirEntries, setDirEntries] = useState<Array<{ name: string; path: string }>>([]);

  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [addingFolder, setAddingFolder] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [bgSyncStatus, setBgSyncStatus] = useState<{ running: boolean; pendingCount: number }>({
    running: false,
    pendingCount: 0,
  });
  const [enrichingArtwork, setEnrichingArtwork] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editPath, setEditPath] = useState('');
  const [editCategory, setEditCategory] = useState<MediaCategory>('Film');
  const [editVisibility, setEditVisibility] = useState<PrivacyVisibility>('external');
  const [savingEdit, setSavingEdit] = useState(false);

  const loadFolders = async () => {
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/folders', { headers });
      if (res.ok) {
        const data = (await res.json()) as { folders: HostFolderEntry[] };
        setFolders(data.folders || []);
      }
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    loadFolders();
  }, [authToken]);

  useEffect(() => {
    let active = true;
    let wasRunning = false;
    const pollStatus = async () => {
      try {
        const res = await fetch('/api/host/sync/status');
        if (!res.ok || !active) return;
        const data = (await res.json()) as { running?: boolean; pendingCount?: number };
        const running = Boolean(data.running);
        const pendingCount = Number(data.pendingCount || 0);
        setBgSyncStatus({ running, pendingCount });
        if (wasRunning && !running) {
          await onMediaIndexed();
        }
        wasRunning = running;
      } catch {
        // Ignore polling errors
      }
    };
    pollStatus();
    const timer = window.setInterval(pollStatus, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [onMediaIndexed]);

  const browseHostDirectory = async (targetDir?: string) => {
    setError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const q = targetDir ? `?dir=${encodeURIComponent(targetDir)}` : '';
      const res = await fetch(`/api/host/browse${q}`, { headers });
      if (!res.ok) {
        setError('Impossible de parcourir ce dossier sur l’hôte.');
        return;
      }
      const data = (await res.json()) as {
        currentDir: string;
        parentDir: string | null;
        entries: Array<{ name: string; path: string }>;
      };
      setBrowseDir(data.currentDir);
      setParentDir(data.parentDir);
      setDirEntries(data.entries);
      setBrowserOpen(true);
    } catch {
      setError('Erreur lors du parcours des dossiers.');
    }
  };

  const handleAddFolder = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedPath = pathInput.trim();
    if (!trimmedPath) {
      setError('Veuillez saisir ou parcourir un chemin de dossier.');
      return;
    }
    setAddingFolder(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/host/folders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          path: trimmedPath,
          label: labelInput.trim(),
          defaultCategory: defaultCat,
          visibility,
        }),
      });
      const data = (await res.json()) as {
        folder?: HostFolderEntry;
        addedCount?: number;
        totalCount?: number;
        backgroundEnrichQueued?: number;
        error?: string;
      };
      if (!res.ok || !data.folder) {
        setError(data.error || 'Ajout impossible.');
        return;
      }
      setFolders((prev) => {
        const exists = prev.some((f) => f.id === data.folder!.id);
        return exists
          ? prev.map((f) => (f.id === data.folder!.id ? data.folder! : f))
          : [...prev, data.folder!];
      });
      setPathInput('');
      setLabelInput('');
      await onMediaIndexed();
      const queuedNote =
        data.backgroundEnrichQueued && data.backgroundEnrichQueued > 0
          ? ` (${data.backgroundEnrichQueued} fiche(s) en cours d’enrichissement en arrière-plan)`
          : '';
      setFeedback(
        typeof data.addedCount === 'number' && data.addedCount > 0
          ? `Dossier « ${data.folder.label} » enregistré et ${data.addedCount} média(s) publié(s) immédiatement${queuedNote}.`
          : `Dossier « ${data.folder.label} » enregistré${queuedNote}.`
      );
    } catch {
      setError('Erreur réseau.');
    } finally {
      setAddingFolder(false);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      // If user typed a folder path & label without clicking "Ajouter" first, save it automatically
      const pendingPath = pathInput.trim().replace(/^["']+|["']+$/g, '').trim();
      let autoAddedLabel = '';
      if (pendingPath) {
        const normalizedPending = pendingPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        const alreadySaved = folders.some(
          (f) => f.path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === normalizedPending
        );
        if (!alreadySaved) {
          const addRes = await fetch('/api/host/folders', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              path: pendingPath,
              label: labelInput.trim(),
              defaultCategory: defaultCat,
              visibility,
            }),
          });
          const addData = (await addRes.json().catch(() => ({}))) as {
            folder?: HostFolderEntry;
            error?: string;
          };
          if (!addRes.ok || !addData.folder) {
            setError(addData.error || 'Ajout du dossier saisi impossible.');
            return;
          }
          autoAddedLabel = addData.folder.label;
          setPathInput('');
          setLabelInput('');
        }
      }

      const res = await fetch('/api/host/sync', {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as {
        addedCount?: number;
        removedCount?: number;
        totalCount?: number;
        totalMedia?: number;
        backgroundEnrichQueued?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Synchronisation impossible.');
        return;
      }
      await loadFolders();
      await onMediaIndexed();
      const totalPublished = data.totalCount ?? data.totalMedia ?? 0;
      const queuedNote =
        data.backgroundEnrichQueued && data.backgroundEnrichQueued > 0
          ? ` · ${data.backgroundEnrichQueued} fiche(s) en cours d’enrichissement (jaquettes & durées)`
          : '';
      const prefix = autoAddedLabel ? `Dossier « ${autoAddedLabel} » ajouté et synchronisation terminée` : 'Synchronisation terminée';
      setFeedback(
        `${prefix} : ${data.addedCount || 0} ajout(s), ${data.removedCount || 0} retrait(s) · ${totalPublished} média(s) publiés${queuedNote}.`
      );
    } catch {
      setError('Erreur réseau lors de la synchronisation.');
    } finally {
      setSyncingAll(false);
    }
  };

  const handleAutoEnrichArtwork = async () => {
    setEnrichingArtwork(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/media/auto-enrich', {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as {
        checkedCount?: number;
        enrichedCount?: number;
        remainingMissingCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Recherche automatique de jaquettes impossible.');
        return;
      }
      await onMediaIndexed();
      const enriched = data.enrichedCount || 0;
      const missing = data.remainingMissingCount || 0;
      setFeedback(
        missing > 0
          ? `${enriched} cover/bannière(s) récupérée(s) automatiquement (titres des répertoires conservés). ${missing} média(s) sans correspondance modifiable(s) manuellement via l’icône crayon.`
          : `${enriched} cover/bannière(s) récupérée(s) automatiquement en conservant les titres des répertoires.`
      );
    } catch {
      setError('Erreur réseau lors de la récupération des covers et bannières.');
    } finally {
      setEnrichingArtwork(false);
    }
  };

  const handleScanFolder = async (folder: HostFolderEntry) => {
    setBusyId(folder.id);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/host/folders/${encodeURIComponent(folder.id)}/scan`, {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as { addedCount?: number; error?: string };
      if (!res.ok) {
        setError(data.error || 'Échec de l’indexation.');
        return;
      }
      await loadFolders();
      await onMediaIndexed();
      setFeedback(`${data.addedCount || 0} nouveau(x) média(s) indexé(s) sans modifier les originaux.`);
    } catch {
      setError('Erreur lors de l’indexation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteFolder = async (folderId: string) => {
    setError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/host/folders/${encodeURIComponent(folderId)}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        setFolders((prev) => prev.filter((f) => f.id !== folderId));
        if (editingFolderId === folderId) setEditingFolderId(null);
      }
    } catch {
      setError('Suppression impossible.');
    }
  };

  const startEditFolder = (folder: HostFolderEntry) => {
    setEditingFolderId(folder.id);
    setEditLabel(folder.label);
    setEditPath(folder.path);
    setEditCategory(folder.defaultCategory);
    setEditVisibility(folder.visibility);
    setError('');
    setFeedback('');
  };

  const handleSaveEditFolder = async (folderId: string) => {
    setSavingEdit(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/host/folders/${encodeURIComponent(folderId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          label: editLabel.trim(),
          path: editPath.trim(),
          defaultCategory: editCategory,
          visibility: editVisibility,
        }),
      });
      const data = (await res.json()) as { folder?: HostFolderEntry; error?: string };
      if (!res.ok || !data.folder) {
        setError(data.error || 'Modification du dossier impossible.');
        return;
      }
      setFolders((prev) => prev.map((f) => (f.id === folderId ? data.folder! : f)));
      setEditingFolderId(null);
      await onMediaIndexed();
      setFeedback('Dossier hôte mis à jour.');
    } catch {
      setError('Erreur réseau lors de la modification du dossier.');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-[#F4F5F7]">
            Sélecteur de dossiers — Serveur Hôte Windows
          </h2>
          <p className="text-xs text-[#9AA3B2]">
            Indexez vos dossiers locaux (<code className="font-mono">C:\Users\...\Videos</code>, <code className="font-mono">D:\Séries</code>, <code className="font-mono">E:\Musique</code>) sans déplacer ni modifier les fichiers de base.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncingAll}
            onClick={handleSyncAll}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${syncingAll ? 'animate-spin' : ''}`} />
            <span>
              {syncingAll ? 'Synchronisation...' : 'Synchroniser tout le catalogue'}
            </span>
          </button>

          <button
            type="button"
            disabled={enrichingArtwork}
            onClick={handleAutoEnrichArtwork}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
          >
            <Sparkles className={`w-4 h-4 ${enrichingArtwork ? 'animate-pulse' : ''}`} />
            <span>
              {enrichingArtwork ? 'Recherche covers...' : 'Auto-Cover & Bannière'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => browseHostDirectory()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
          >
            <Folder className="w-4 h-4 text-[#FB923C]" />
            <span>Parcourir l’hôte</span>
          </button>
        </div>
      </div>

      {browserOpen && (
        <div className="p-4 rounded-xl bg-[#090B10] border border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <code className="text-xs font-mono text-[#FDBA74] truncate">{browseDir}</code>
            <div className="flex items-center gap-2 shrink-0">
              {parentDir && (
                <button
                  type="button"
                  onClick={() => browseHostDirectory(parentDir)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#171C28] text-xs text-[#F4F5F7] cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  <span>Parent</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPathInput(browseDir);
                  setLabelInput(browseDir.split(/[\\/]/).filter(Boolean).pop() || 'Dossier hôte');
                  setBrowserOpen(false);
                }}
                className="px-3 py-1 rounded playon-btn-primary text-xs cursor-pointer"
              >
                Sélectionner ce dossier
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-44 overflow-y-auto playon-scroll">
            {dirEntries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                onClick={() => browseHostDirectory(entry.path)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#11151E] hover:bg-[#171C28] text-left text-xs text-[#D1D5DB] truncate cursor-pointer"
              >
                <Folder className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                <span className="truncate">{entry.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleAddFolder} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-5 space-y-1">
          <label htmlFor="win-folder-path" className="block text-xs text-[#9AA3B2]">
            Chemin du dossier Windows / Hôte
          </label>
          <input
            id="win-folder-path"
            type="text"
            required
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            placeholder="Ex. D:\Media\Films ou C:\Users\Nom\Videos"
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          />
        </div>
        <div className="md:col-span-3 space-y-1">
          <label htmlFor="win-folder-label" className="block text-xs text-[#9AA3B2]">
            Libellé
          </label>
          <input
            id="win-folder-label"
            type="text"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="Ex. Mes Films, Séries TV"
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          />
        </div>
        <div className="md:col-span-2 space-y-1">
          <label htmlFor="win-folder-cat" className="block text-xs text-[#9AA3B2]">
            Catégorie
          </label>
          <select
            id="win-folder-cat"
            value={defaultCat}
            onChange={(e) => setDefaultCat(e.target.value as MediaCategory)}
            className="w-full px-2.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={addingFolder}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
          >
            {addingFolder ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderPlus className="w-3.5 h-3.5" />
            )}
            <span>{addingFolder ? 'Enregistrement...' : 'Ajouter'}</span>
          </button>
        </div>
      </form>

      {bgSyncStatus.running && (
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#090B10] border border-[#FB923C]/30 text-xs text-[#FDBA74]">
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>
            Enrichissement en arrière-plan (jaquettes, bannières et durées) :{' '}
            <strong className="tabular-nums">{bgSyncStatus.pendingCount}</strong> média(s) restant(s)... Les vidéos sont déjà lisibles.
          </span>
        </div>
      )}
      {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
      {error && <p className="text-xs text-[#EF4444]">{error}</p>}

      {folders.length === 0 ? (
        <div className="px-4 py-6 rounded-xl bg-[#090B10]/50 border border-white/[0.06] text-center text-xs text-[#9AA3B2]">
          Aucun dossier hôte enregistré pour le moment. Saisissez un chemin ou cliquez sur « Parcourir l’hôte », choisissez un libellé et une catégorie, puis cliquez sur « Ajouter ».
        </div>
      ) : (
      <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden">
        {folders.map((folder) => {
          const isEditing = editingFolderId === folder.id;
          return (
            <div
              key={folder.id}
              className="px-4 py-3 bg-[#090B10]/60 space-y-3"
            >
              {isEditing ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                  <div className="md:col-span-4 space-y-1">
                    <label className="block text-[11px] text-[#9AA3B2]">Chemin</label>
                    <input
                      type="text"
                      value={editPath}
                      onChange={(e) => setEditPath(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <div className="md:col-span-3 space-y-1">
                    <label className="block text-[11px] text-[#9AA3B2]">Libellé</label>
                    <input
                      type="text"
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <label className="block text-[11px] text-[#9AA3B2]">Catégorie</label>
                    <select
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value as MediaCategory)}
                      className="w-full px-2 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-3 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={() => handleSaveEditFolder(folder.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Valider</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingFolderId(null)}
                      aria-label="Annuler la modification"
                      className="p-1.5 rounded-lg bg-[#171C28] text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-[#F4F5F7] truncate">{folder.label}</p>
                    <p className="text-xs font-mono text-[#9AA3B2] truncate">
                      {folder.path} · {folder.defaultCategory} ·{' '}
                      <span className={folder.existsOnHost ? 'text-[#22C55E]' : 'text-[#FDBA74]'}>
                        {folder.existsOnHost ? 'Dossier actif' : 'Chemin non trouvé sur cet hôte'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === folder.id}
                      onClick={() => handleScanFolder(folder)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyId === folder.id ? 'animate-spin' : ''}`} />
                      <span>Scanner</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditFolder(folder)}
                      aria-label={`Modifier ${folder.label}`}
                      title="Modifier le dossier"
                      className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFolder(folder.id)}
                      aria-label={`Retirer ${folder.label}`}
                      title="Retirer ce dossier"
                      className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}
