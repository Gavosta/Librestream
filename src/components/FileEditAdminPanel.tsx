import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  FileEdit,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Music,
  Pencil,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { MediaCategory, MediaItem, PrivacyVisibility } from '../types/media';
import { formatBytes } from '../utils/format';

interface DirectoryOption {
  path: string;
  label: string;
  kind: 'uploads' | 'host-folder';
  folderId?: string;
}

interface DirectoryTreeResponse {
  currentDir: string;
  parentDir: string | null;
  isRoot: boolean;
  roots: DirectoryOption[];
  subdirectories: Array<{
    name: string;
    path: string;
    mediaCount: number;
    childFolderCount: number;
  }>;
  mediaItems: MediaItem[];
}

interface MetadataCandidate {
  id: string;
  source: string;
  title: string;
  year?: number;
  category?: MediaCategory;
  description?: string;
  posterUrl?: string;
  backdropUrl?: string;
  seriesName?: string;
  actors?: string[];
}

interface FileEditAdminPanelProps {
  catalog: MediaItem[];
  authToken: string | null;
  onMediaUpdated: (updated: MediaItem) => void;
  onMediaDeleted?: (deletedId: string) => void;
  onCatalogRefresh?: () => Promise<void>;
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

function splitPathDirAndName(fullPath: string): { dir: string; name: string } {
  const normalized = fullPath.trim();
  const lastSlash = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (lastSlash < 0) {
    return { dir: '', name: normalized };
  }
  const dir = normalized.slice(0, lastSlash) || '/';
  const name = normalized.slice(lastSlash + 1);
  return { dir, name };
}

export function FileEditAdminPanel({
  catalog,
  authToken,
  onMediaUpdated,
  onMediaDeleted,
  onCatalogRefresh,
}: FileEditAdminPanelProps) {
  const [panelMode, setPanelMode] = useState<'files' | 'directories'>('files');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MediaCategory>('all');
  const [selectedId, setSelectedId] = useState<string>(() => catalog[0]?.id || '');

  const [directories, setDirectories] = useState<DirectoryOption[]>([]);
  const [uploadsDir, setUploadsDir] = useState('');

  // Form fields for the selected original media item
  const [filename, setFilename] = useState('');
  const [directory, setDirectory] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<MediaCategory>('Film');
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [visibility, setVisibility] = useState<PrivacyVisibility>('external');
  const [seriesName, setSeriesName] = useState('');
  const [seasonNumber, setSeasonNumber] = useState('');
  const [episodeNumber, setEpisodeNumber] = useState('');
  const [artistName, setArtistName] = useState('');
  const [actorsText, setActorsText] = useState('');
  const [posterUrl, setPosterUrl] = useState('');
  const [backdropUrl, setBackdropUrl] = useState('');

  // Directory browser state (for file move target)
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browseDir, setBrowseDir] = useState('');
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [dirEntries, setDirEntries] = useState<Array<{ name: string; path: string }>>([]);
  const [quickSubfolderName, setQuickSubfolderName] = useState('');

  // Dedicated Directory Manager state
  const [dirTree, setDirTree] = useState<DirectoryTreeResponse | null>(null);
  const [dirTreeLoading, setDirTreeLoading] = useState(false);
  const [newDirName, setNewDirName] = useState('');
  const [renamingDirPath, setRenamingDirPath] = useState<string | null>(null);
  const [renameDirInput, setRenameDirInput] = useState('');
  const [movingDirPath, setMovingDirPath] = useState<string | null>(null);
  const [moveTargetParent, setMoveTargetParent] = useState('');
  const [confirmDeleteDirPath, setConfirmDeleteDirPath] = useState<string | null>(null);
  const [dirDeleteRequiresRecursive, setDirDeleteRequiresRecursive] = useState(false);
  const [dirActionBusy, setDirActionBusy] = useState(false);
  const [dirFeedback, setDirFeedback] = useState('');
  const [dirError, setDirError] = useState('');

  // File delete confirmation state
  const [deleteFileConfirmOpen, setDeleteFileConfirmOpen] = useState(false);
  const [deletingFile, setDeletingFile] = useState(false);

  // Online cover & metadata lookup
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [candidates, setCandidates] = useState<MetadataCandidate[]>([]);
  const [applyingCandidateId, setApplyingCandidateId] = useState<string | null>(null);

  // Action states
  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingBackdrop, setUploadingBackdrop] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const loadDirectories = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/file-directories', { headers });
      if (!res.ok) return;
      const data = (await res.json()) as {
        uploadsDir?: string;
        directories?: DirectoryOption[];
      };
      setUploadsDir(data.uploadsDir || '');
      setDirectories(data.directories || []);
    } catch {
      // Ignore directory preload error
    }
  }, [authToken]);

  useEffect(() => {
    loadDirectories();
  }, [loadDirectories]);

  const loadDirectoryTree = useCallback(
    async (targetDir?: string) => {
      setDirTreeLoading(true);
      setDirError('');
      try {
        const headers: Record<string, string> = {};
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const qs = targetDir ? `?dir=${encodeURIComponent(targetDir)}` : '';
        const res = await fetch(`/api/admin/directories/list${qs}`, { headers });
        const data = (await res.json()) as DirectoryTreeResponse & { error?: string };
        if (!res.ok) {
          setDirError(data.error || 'Impossible de charger les répertoires médias.');
          return;
        }
        setDirTree(data);
        setConfirmDeleteDirPath(null);
        setDirDeleteRequiresRecursive(false);
      } catch {
        setDirError('Erreur réseau lors du chargement des répertoires.');
      } finally {
        setDirTreeLoading(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    if (panelMode === 'directories') {
      loadDirectoryTree(dirTree?.currentDir);
    }
  }, [panelMode]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.filename.toLowerCase().includes(q) ||
        (item.sourcePath || '').toLowerCase().includes(q) ||
        (item.seriesName || '').toLowerCase().includes(q) ||
        (item.artistName || '').toLowerCase().includes(q) ||
        (item.actors || []).some((a) => a.toLowerCase().includes(q)) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [catalog, searchQuery, categoryFilter]);

  useEffect(() => {
    if (catalog.length === 0) {
      setSelectedId('');
      return;
    }
    if (!selectedId || !catalog.some((m) => m.id === selectedId)) {
      setSelectedId(catalog[0].id);
    }
  }, [catalog, selectedId]);

  const selectedMedia = useMemo(
    () => catalog.find((m) => m.id === selectedId) || null,
    [catalog, selectedId]
  );

  const prevSelectedIdRef = useRef<string>('');

  const populateFormFromMedia = useCallback(
    (item: MediaItem) => {
      const rawSource = item.sourcePath || item.filename;
      const split = splitPathDirAndName(rawSource);
      setFilename(split.name || item.filename);
      setDirectory(item.sourcePath ? split.dir : item.isSample ? '' : uploadsDir || split.dir);
      setTitle(item.title);
      setSubtitle(item.subtitle || '');
      setDescription(item.description || '');
      setCategory(item.category);
      setYear(item.year || new Date().getFullYear());
      setVisibility(item.visibility || 'external');
      setSeriesName(item.seriesName || '');
      setSeasonNumber(item.seasonNumber ? String(item.seasonNumber) : '');
      setEpisodeNumber(item.episodeNumber ? String(item.episodeNumber) : '');
      setArtistName(item.artistName || '');
      setActorsText(Array.isArray(item.actors) ? item.actors.join(', ') : '');
      setPosterUrl(item.posterUrl || '');
      setBackdropUrl(item.backdropUrl || '');
      setLookupQuery(item.seriesName || item.title);
      setCandidates([]);
      setLookupSearched(false);
      setBrowserOpen(false);
      setDeleteFileConfirmOpen(false);
    },
    [uploadsDir]
  );

  useEffect(() => {
    if (!selectedMedia) return;
    const changedSelection = prevSelectedIdRef.current !== selectedMedia.id;
    prevSelectedIdRef.current = selectedMedia.id;
    populateFormFromMedia(selectedMedia);
    if (changedSelection) {
      setFeedback('');
      setError('');
    }
  }, [selectedMedia, populateFormFromMedia]);

  const isLocalEditableFile = Boolean(
    selectedMedia && !selectedMedia.isSample && selectedMedia.originType !== 'url'
  );

  const browseDirectory = async (targetDir?: string) => {
    setError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const q = targetDir ? `?dir=${encodeURIComponent(targetDir)}` : '';
      const res = await fetch(`/api/host/browse${q}`, { headers });
      if (!res.ok) {
        setError('Impossible de parcourir ce répertoire sur le serveur.');
        return;
      }
      const data = (await res.json()) as {
        currentDir: string;
        parentDir: string | null;
        entries: Array<{ name: string; path: string }>;
      };
      setBrowseDir(data.currentDir);
      setParentDir(data.parentDir);
      setDirEntries(data.entries || []);
      setBrowserOpen(true);
    } catch {
      setError('Erreur réseau lors de la lecture des répertoires.');
    }
  };

  const handleQuickCreateSubfolder = async () => {
    const trimmed = quickSubfolderName.trim();
    if (!trimmed || !browseDir) return;
    setError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/directories', {
        method: 'POST',
        headers,
        body: JSON.stringify({ parentDir: browseDir, name: trimmed }),
      });
      const data = (await res.json()) as { directory?: string; error?: string };
      if (!res.ok || !data.directory) {
        setError(data.error || 'Création du sous-dossier impossible.');
        return;
      }
      setQuickSubfolderName('');
      setDirectory(data.directory);
      await loadDirectories();
      await browseDirectory(browseDir);
      setFeedback(`Sous-dossier « ${trimmed} » créé et sélectionné comme destination.`);
    } catch {
      setError('Erreur réseau lors de la création du dossier.');
    }
  };

  const handleDeleteSelectedMedia = async (deleteDiskFile: boolean) => {
    if (!selectedMedia || selectedMedia.isSample) return;
    setDeletingFile(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const qs = deleteDiskFile ? '?deleteFile=1' : '';
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}${qs}`, {
        method: 'DELETE',
        headers,
      });
      const data = (await res.json()) as { deletedId?: string; fileDeleted?: boolean; error?: string };
      if (!res.ok || !data.deletedId) {
        setError(data.error || 'Suppression du média impossible.');
        return;
      }
      setDeleteFileConfirmOpen(false);
      onMediaDeleted?.(data.deletedId);
      if (onCatalogRefresh) await onCatalogRefresh();
      await loadDirectories();
      setFeedback(
        data.fileDeleted
          ? 'Média supprimé du catalogue et fichier effacé du disque.'
          : 'Média retiré du catalogue.'
      );
    } catch {
      setError('Erreur réseau lors de la suppression.');
    } finally {
      setDeletingFile(false);
    }
  };

  const handleCreateDirectoryInTree = async (e: FormEvent) => {
    e.preventDefault();
    if (!dirTree || !newDirName.trim()) return;
    setDirActionBusy(true);
    setDirError('');
    setDirFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/directories', {
        method: 'POST',
        headers,
        body: JSON.stringify({ parentDir: dirTree.currentDir, name: newDirName.trim() }),
      });
      const data = (await res.json()) as { directory?: string; name?: string; error?: string };
      if (!res.ok || !data.directory) {
        setDirError(data.error || 'Création du répertoire impossible.');
        return;
      }
      setNewDirName('');
      await loadDirectories();
      await loadDirectoryTree(dirTree.currentDir);
      setDirFeedback(`Répertoire « ${data.name} » créé.`);
    } catch {
      setDirError('Erreur réseau lors de la création.');
    } finally {
      setDirActionBusy(false);
    }
  };

  const handleRenameDirectoryInTree = async (sourceDir: string) => {
    if (!renameDirInput.trim()) return;
    setDirActionBusy(true);
    setDirError('');
    setDirFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/directories', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ sourceDir, newName: renameDirInput.trim() }),
      });
      const data = (await res.json()) as { directory?: string; updatedCount?: number; error?: string };
      if (!res.ok || !data.directory) {
        setDirError(data.error || 'Renommage impossible.');
        return;
      }
      setRenamingDirPath(null);
      await loadDirectories();
      if (onCatalogRefresh) await onCatalogRefresh();
      await loadDirectoryTree(dirTree?.currentDir);
      setDirFeedback(
        `Répertoire renommé${data.updatedCount ? ` (${data.updatedCount} média(s) mis à jour)` : ''}.`
      );
    } catch {
      setDirError('Erreur réseau lors du renommage.');
    } finally {
      setDirActionBusy(false);
    }
  };

  const handleMoveDirectoryInTree = async (sourceDir: string) => {
    if (!moveTargetParent) return;
    setDirActionBusy(true);
    setDirError('');
    setDirFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/directories', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ sourceDir, targetParentDir: moveTargetParent }),
      });
      const data = (await res.json()) as { directory?: string; updatedCount?: number; error?: string };
      if (!res.ok || !data.directory) {
        setDirError(data.error || 'Déplacement du répertoire impossible.');
        return;
      }
      setMovingDirPath(null);
      await loadDirectories();
      if (onCatalogRefresh) await onCatalogRefresh();
      await loadDirectoryTree(dirTree?.currentDir);
      setDirFeedback(
        `Répertoire déplacé${data.updatedCount ? ` (${data.updatedCount} média(s) synchronisés)` : ''}.`
      );
    } catch {
      setDirError('Erreur réseau lors du déplacement.');
    } finally {
      setDirActionBusy(false);
    }
  };

  const handleDeleteDirectoryInTree = async (targetDir: string, deleteContents: boolean) => {
    setDirActionBusy(true);
    setDirError('');
    setDirFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/admin/directories', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ dir: targetDir, deleteContents }),
      });
      const data = (await res.json()) as {
        deletedDir?: string;
        removedMediaCount?: number;
        requiresRecursive?: boolean;
        error?: string;
      };
      if (res.status === 409 && data.requiresRecursive) {
        setDirDeleteRequiresRecursive(true);
        setDirError(data.error || 'Ce répertoire n’est pas vide.');
        return;
      }
      if (!res.ok) {
        setDirError(data.error || 'Suppression du répertoire impossible.');
        return;
      }
      setConfirmDeleteDirPath(null);
      setDirDeleteRequiresRecursive(false);
      await loadDirectories();
      if (onCatalogRefresh) await onCatalogRefresh();
      await loadDirectoryTree(dirTree?.currentDir);
      setDirFeedback(
        `Répertoire supprimé${data.removedMediaCount ? ` (${data.removedMediaCount} entrée(s) retirées du catalogue)` : ''}.`
      );
    } catch {
      setDirError('Erreur réseau lors de la suppression.');
    } finally {
      setDirActionBusy(false);
    }
  };

  const handleSaveChanges = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedMedia) return;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const parsedActors = actorsText
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);

      const payload: Record<string, unknown> = {
        title: title.trim(),
        subtitle: subtitle.trim(),
        description: description.trim(),
        category,
        year: Number(year),
        visibility,
        posterUrl: posterUrl.trim(),
        backdropUrl: backdropUrl.trim(),
        seriesName: category === 'Séries' ? seriesName.trim() : '',
        seasonNumber:
          category === 'Séries' && seasonNumber.trim() ? Number(seasonNumber) : null,
        episodeNumber:
          category === 'Séries' && episodeNumber.trim() ? Number(episodeNumber) : null,
        artistName:
          category === 'Musique' || category === 'Podcast' ? artistName.trim() : '',
        actors: parsedActors,
      };

      if (isLocalEditableFile) {
        if (filename.trim()) payload.filename = filename.trim();
        if (directory.trim()) payload.directory = directory.trim();
      }

      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        item?: MediaItem;
        moved?: boolean;
        currentDirectory?: string;
        error?: string;
      };
      if (!res.ok || !data.item) {
        setError(data.error || 'Impossible d’enregistrer les modifications sur le fichier.');
        return;
      }

      onMediaUpdated(data.item);
      await loadDirectories();
      if (onCatalogRefresh) await onCatalogRefresh();

      setFeedback(
        data.moved
          ? 'Fichier original renommé / déplacé sur le disque et fiche mise à jour (aucune copie créée).'
          : 'Modifications enregistrées directement sur l’entrée originale (aucune copie créée).'
      );
    } catch {
      setError('Erreur réseau lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  const handleCoverUpload = async (file: File | null) => {
    if (!file || !selectedMedia) return;
    setUploadingCover(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Cover-Filename': encodeURIComponent(file.name),
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}/cover`, {
        method: 'POST',
        headers,
        body: file,
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Échec de l’import du cover art.');
        return;
      }
      setPosterUrl(data.item.posterUrl);
      onMediaUpdated(data.item);
      setFeedback('Cover art appliqué directement sur la fiche originale (ancien fichier remplacé).');
    } catch {
      setError('Erreur réseau lors de l’envoi du cover art.');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleBackdropUpload = async (file: File | null) => {
    if (!file || !selectedMedia) return;
    setUploadingBackdrop(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Backdrop-Filename': encodeURIComponent(file.name),
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}/backdrop`, {
        method: 'POST',
        headers,
        body: file,
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Échec de l’import de la bannière.');
        return;
      }
      setBackdropUrl(data.item.backdropUrl || '');
      onMediaUpdated(data.item);
      setFeedback('Bannière mise à jour sur la fiche originale.');
    } catch {
      setError('Erreur réseau lors de l’envoi de la bannière.');
    } finally {
      setUploadingBackdrop(false);
    }
  };

  const handleLookupMetadata = async () => {
    const q = lookupQuery.trim() || title.trim();
    if (!q) return;
    setLookupBusy(true);
    setLookupSearched(true);
    setError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const params = new URLSearchParams({
        q,
        category,
        year: String(year || ''),
      });
      const res = await fetch(`/api/metadata/search?${params.toString()}`, { headers });
      const data = (await res.json()) as {
        results?: MetadataCandidate[];
        candidates?: MetadataCandidate[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Recherche cover art indisponible.');
        setCandidates([]);
        return;
      }
      setCandidates(data.results || data.candidates || []);
    } catch {
      setError('Impossible de contacter les bases IMDb / TVMaze / iTunes.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleApplyCandidate = async (candidate: MetadataCandidate) => {
    if (!selectedMedia) return;
    setApplyingCandidateId(candidate.id);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}/enrich`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ candidate, preserveTitle: false }),
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Impossible d’appliquer cette fiche.');
        return;
      }
      onMediaUpdated(data.item);
      setTitle(data.item.title);
      setCategory(data.item.category);
      setYear(data.item.year);
      setDescription(data.item.description);
      setSeriesName(data.item.seriesName || '');
      setActorsText(Array.isArray(data.item.actors) ? data.item.actors.join(', ') : '');
      setPosterUrl(data.item.posterUrl || '');
      setBackdropUrl(data.item.backdropUrl || '');
      setFeedback(`Cover art et description appliqués depuis ${candidate.source} sans créer de copie.`);
    } catch {
      setError('Erreur réseau lors de l’application de la fiche.');
    } finally {
      setApplyingCandidateId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Mode Switcher: Files vs Directories */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#11151E] border border-white/[0.08] rounded-2xl p-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPanelMode('files')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              panelMode === 'files'
                ? 'playon-btn-primary'
                : 'bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <FileEdit className="w-4 h-4" />
            <span>Fichiers médias ({catalog.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setPanelMode('directories')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              panelMode === 'directories'
                ? 'playon-btn-primary'
                : 'bg-[#090B10] border border-white/10 text-[#9AA3B2] hover:text-[#F4F5F7]'
            }`}
          >
            <FolderOpen className="w-4 h-4" />
            <span>Répertoires médias ({directories.length})</span>
          </button>
        </div>
        <p className="text-xs text-[#9AA3B2]">
          Modification, édition, déplacement et suppression directement sur le serveur.
        </p>
      </div>

      {panelMode === 'directories' ? (
        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-[#F4F5F7]">
                Gestion des répertoires médias
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Créez, renommez, déplacez ou supprimez des sous-répertoires. Les chemins du catalogue sont synchronisés automatiquement.
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadDirectoryTree(dirTree?.currentDir)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${dirTreeLoading ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
          </div>

          {/* Root switcher */}
          {dirTree && (
            <div className="flex flex-wrap items-center gap-2">
              {dirTree.roots.map((root) => {
                const isCurrentRoot = dirTree.currentDir.toLowerCase() === root.path.toLowerCase();
                return (
                  <button
                    key={root.path}
                    type="button"
                    onClick={() => loadDirectoryTree(root.path)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                      isCurrentRoot
                        ? 'playon-btn-primary'
                        : 'bg-[#090B10] border border-white/10 text-[#D1D5DB] hover:border-[#FB923C]/60'
                    }`}
                  >
                    <Folder className="w-3.5 h-3.5" />
                    <span>{root.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Current directory path + Parent button + Create New Subfolder */}
          {dirTree && (
            <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-[#FB923C] shrink-0" />
                  <code className="text-xs font-mono text-[#FDBA74] break-all">
                    {dirTree.currentDir}
                  </code>
                </div>
                {dirTree.parentDir && (
                  <button
                    type="button"
                    onClick={() => loadDirectoryTree(dirTree.parentDir!)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer shrink-0"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                    <span>Dossier parent</span>
                  </button>
                )}
              </div>

              <form onSubmit={handleCreateDirectoryInTree} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input
                  type="text"
                  value={newDirName}
                  onChange={(e) => setNewDirName(e.target.value)}
                  placeholder="Nom du nouveau sous-répertoire (ex. Films 4K, Saison 1)..."
                  className="flex-1 min-w-[200px] min-h-[40px] px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
                <button
                  type="submit"
                  disabled={dirActionBusy || !newDirName.trim()}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Créer répertoire</span>
                </button>
              </form>
            </div>
          )}

          {dirFeedback && (
            <p className="px-3.5 py-2.5 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#22C55E]">
              {dirFeedback}
            </p>
          )}
          {dirError && (
            <p className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#EF4444]">
              {dirError}
            </p>
          )}

          {/* Subdirectories List */}
          {dirTree && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                Sous-répertoires ({dirTree.subdirectories.length})
              </h3>
              {dirTree.subdirectories.length === 0 ? (
                <p className="text-xs text-[#6B7280] px-3 py-4 rounded-xl bg-[#090B10]/60 border border-white/[0.06]">
                  Aucun sous-répertoire dans cet emplacement.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden bg-[#090B10]/50">
                  {dirTree.subdirectories.map((sub) => {
                    const isRenaming = renamingDirPath === sub.path;
                    const isMoving = movingDirPath === sub.path;
                    const isConfirmingDelete = confirmDeleteDirPath === sub.path;
                    return (
                      <div key={sub.path} className="p-3.5 space-y-2.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <button
                            type="button"
                            onClick={() => loadDirectoryTree(sub.path)}
                            className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
                          >
                            <Folder className="w-4 h-4 text-[#FB923C] shrink-0" />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-[#F4F5F7] group-hover:text-[#FDBA74] truncate">
                                {sub.name}
                              </p>
                              <p className="text-[11px] font-mono text-[#9AA3B2] tabular-nums">
                                {sub.mediaCount} média(s) · {sub.childFolderCount} sous-dossier(s)
                              </p>
                            </div>
                          </button>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => loadDirectoryTree(sub.path)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer"
                            >
                              Ouvrir
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingDirPath(isRenaming ? null : sub.path);
                                setRenameDirInput(sub.name);
                                setMovingDirPath(null);
                                setConfirmDeleteDirPath(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#D1D5DB] hover:text-[#FDBA74] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Renommer</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMovingDirPath(isMoving ? null : sub.path);
                                setMoveTargetParent(directories[0]?.path || uploadsDir);
                                setRenamingDirPath(null);
                                setConfirmDeleteDirPath(null);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#D1D5DB] hover:text-[#FDBA74] cursor-pointer"
                            >
                              Déplacer
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteDirPath(isConfirmingDelete ? null : sub.path);
                                setDirDeleteRequiresRecursive(false);
                                setRenamingDirPath(null);
                                setMovingDirPath(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#EF4444] hover:bg-[#EF4444]/15 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Supprimer</span>
                            </button>
                          </div>
                        </div>

                        {isRenaming && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={renameDirInput}
                              onChange={(e) => setRenameDirInput(e.target.value)}
                              className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                            />
                            <button
                              type="button"
                              disabled={dirActionBusy}
                              onClick={() => handleRenameDirectoryInTree(sub.path)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Enregistrer</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingDirPath(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#9AA3B2] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </div>
                        )}

                        {isMoving && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <select
                              value={moveTargetParent}
                              onChange={(e) => setMoveTargetParent(e.target.value)}
                              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                            >
                              {directories
                                .filter((d) => d.path !== sub.path)
                                .map((d) => (
                                  <option key={d.path} value={d.path}>
                                    {d.label}
                                  </option>
                                ))}
                            </select>
                            <button
                              type="button"
                              disabled={dirActionBusy}
                              onClick={() => handleMoveDirectoryInTree(sub.path)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Déplacer ici</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setMovingDirPath(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#9AA3B2] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </div>
                        )}

                        {isConfirmingDelete && (
                          <div className="p-3 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-[#FCA5A5] flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {dirDeleteRequiresRecursive
                                  ? `Le dossier « ${sub.name} » contient des fichiers. Supprimer le dossier et tout son contenu ?`
                                  : `Confirmer la suppression du répertoire « ${sub.name} » ?`}
                              </span>
                            </p>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={dirActionBusy}
                                onClick={() =>
                                  handleDeleteDirectoryInTree(sub.path, dirDeleteRequiresRecursive)
                                }
                                className="px-3 py-1.5 rounded-lg bg-[#EF4444] text-xs font-semibold text-white hover:bg-[#DC2626] cursor-pointer"
                              >
                                {dirDeleteRequiresRecursive ? 'Tout supprimer' : 'Supprimer'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteDirPath(null);
                                  setDirDeleteRequiresRecursive(false);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#D1D5DB] cursor-pointer"
                              >
                                Annuler
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Media files inside current directory */}
              <div className="pt-2 space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9AA3B2]">
                  Fichiers médias dans ce répertoire ({dirTree.mediaItems.length})
                </h3>
                {dirTree.mediaItems.length === 0 ? (
                  <p className="text-xs text-[#6B7280] px-3 py-4 rounded-xl bg-[#090B10]/60 border border-white/[0.06]">
                    Aucun fichier média directement dans ce dossier.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl overflow-hidden bg-[#090B10]/50">
                    {dirTree.mediaItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#F4F5F7] truncate">{item.title}</p>
                          <p className="text-[11px] font-mono text-[#9AA3B2] truncate">
                            {item.filename} · {item.category} · {formatBytes(item.sizeBytes)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(item.id);
                            setPanelMode('files');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer shrink-0"
                        >
                          <FileEdit className="w-3.5 h-3.5" />
                          <span>Éditer / Déplacer / Supprimer</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Server Media Explorer */}
      <aside className="lg:col-span-4 bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileEdit className="w-4 h-4 text-[#FB923C]" />
            <h2 className="text-base font-semibold text-[#F4F5F7]">Fichiers du serveur</h2>
          </div>
          <span className="font-mono tabular-nums text-xs text-[#9AA3B2]">
            {filteredCatalog.length} / {catalog.length}
          </span>
        </div>

        <div className="space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher nom, titre, dossier..."
              aria-label="Rechercher un fichier sur le serveur"
              className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | MediaCategory)}
            aria-label="Filtrer par catégorie"
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
          >
            <option value="all">Toutes les catégories ({catalog.length})</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        {filteredCatalog.length === 0 ? (
          <div className="py-10 px-4 text-center border border-white/[0.06] rounded-xl bg-[#090B10]/60 space-y-1.5">
            <p className="text-sm font-medium text-[#F4F5F7]">Aucun fichier correspondant</p>
            <p className="text-xs text-[#9AA3B2]">
              {catalog.length === 0
                ? 'Importez un média ou indexez un dossier hôte pour commencer.'
                : 'Modifiez votre recherche ou le filtre de catégorie.'}
            </p>
          </div>
        ) : (
          <div className="max-h-[580px] overflow-y-auto playon-scroll divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl bg-[#090B10]/50">
            {filteredCatalog.map((item) => {
              const active = item.id === selectedId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`w-full min-h-[56px] flex items-center gap-3 px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#171C28] text-[#F4F5F7]'
                      : 'hover:bg-[#171C28]/50 text-[#D1D5DB]'
                  }`}
                >
                  <div className="w-9 h-12 rounded-md bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                    {item.posterUrl ? (
                      <img
                        src={item.posterUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : item.mediaKind === 'audio' ? (
                      <Music className="w-4 h-4 text-[#FB923C]" />
                    ) : (
                      <Film className="w-4 h-4 text-[#9AA3B2]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p
                      className={`text-xs font-semibold truncate ${
                        active ? 'text-[#FDBA74]' : 'text-[#F4F5F7]'
                      }`}
                    >
                      {item.title}
                    </p>
                    <p className="text-[11px] font-mono text-[#9AA3B2] truncate">
                      {item.filename}
                    </p>
                    <p className="text-[11px] text-[#6B7280] tabular-nums truncate">
                      {item.category} · {formatBytes(item.sizeBytes)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Right Column: In-Place Original File Editor */}
      <section className="lg:col-span-8 bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-6">
        {!selectedMedia ? (
          <div className="py-16 text-center space-y-2">
            <FileEdit className="w-8 h-8 text-[#9AA3B2] mx-auto" />
            <p className="text-base font-semibold text-[#F4F5F7]">
              Sélectionnez un média à modifier
            </p>
            <p className="text-xs text-[#9AA3B2]">
              Toutes les modifications s’appliquent directement sur le fichier et la fiche d’origine, sans créer de copie.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSaveChanges} className="space-y-6">
            {/* Header & Admin Guarantee */}
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-white/[0.08]">
              <div className="space-y-1 min-w-0">
                <h2 className="text-lg font-semibold text-[#F4F5F7] truncate">
                  Fichier edit — {selectedMedia.title}
                </h2>
                <p className="text-xs text-[#22C55E] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Édition directe sur le fichier original (aucune copie créée · réservé Administrateur)
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => populateFormFromMedia(selectedMedia)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Réinitialiser</span>
              </button>
            </div>

            {/* Original Path Readout */}
            <div className="px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#9AA3B2]">Emplacement actuel sur le serveur :</span>
              <code className="font-mono text-[#D1D5DB] break-all">
                {selectedMedia.sourcePath ||
                  (uploadsDir && !selectedMedia.isSample
                    ? `${uploadsDir}/${selectedMedia.filename}`
                    : selectedMedia.filename)}
              </code>
            </div>

            {/* Section 1: File Name & Server Directory (Real In-Place Disk Move/Rename) */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-[#F4F5F7]">
                Fichier sur disque &amp; Répertoire
              </h3>

              {!isLocalEditableFile && (
                <p className="text-xs text-[#FDBA74] bg-[#090B10] border border-[#FB923C]/30 rounded-xl px-3.5 py-2.5">
                  {selectedMedia.isSample
                    ? 'Média de démonstration intégré : le titre, la catégorie, le cover art et la description sont modifiables, mais le fichier sample intégré reste fixe.'
                    : 'Média lié par URL externe : le titre, la catégorie, le cover art et la description sont modifiables directement.'}
                </p>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="fe-filename" className="block text-xs font-medium text-[#9AA3B2]">
                    Nom du fichier (sur le disque)
                  </label>
                  <input
                    id="fe-filename"
                    type="text"
                    disabled={!isLocalEditableFile}
                    value={filename}
                    onChange={(e) => setFilename(e.target.value)}
                    placeholder="MonFilm (2024).mp4"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] disabled:opacity-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="fe-dir-preset" className="block text-xs font-medium text-[#9AA3B2]">
                    Répertoire enregistré
                  </label>
                  <select
                    id="fe-dir-preset"
                    disabled={!isLocalEditableFile}
                    value={directories.some((d) => d.path === directory) ? directory : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        setDirectory(e.target.value);
                      }
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C] disabled:opacity-50"
                  >
                    {directories.map((dirOpt) => (
                      <option key={dirOpt.path} value={dirOpt.path}>
                        {dirOpt.label}
                      </option>
                    ))}
                    {!directories.some((d) => d.path === directory) && directory && (
                      <option value="__custom__">Répertoire actuel / personnalisé</option>
                    )}
                  </select>
                </div>
              </div>

              {isLocalEditableFile && (
                <div className="space-y-2">
                  <label htmlFor="fe-dir-input" className="block text-xs font-medium text-[#9AA3B2]">
                    Chemin complet du répertoire cible (déplace l’original sans copie, crée le sous-dossier si besoin)
                  </label>
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <input
                      id="fe-dir-input"
                      type="text"
                      value={directory}
                      onChange={(e) => setDirectory(e.target.value)}
                      placeholder="D:\Media\Films"
                      className="flex-1 min-w-[220px] min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <button
                      type="button"
                      onClick={() => browseDirectory(directory || undefined)}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FolderOpen className="w-4 h-4 text-[#FB923C]" />
                      <span>Parcourir</span>
                    </button>
                  </div>

                  {browserOpen && (
                    <div className="p-3.5 rounded-xl bg-[#090B10] border border-white/10 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <code className="text-xs font-mono text-[#FDBA74] truncate">{browseDir}</code>
                        <div className="flex items-center gap-2 shrink-0">
                          {parentDir && (
                            <button
                              type="button"
                              onClick={() => browseDirectory(parentDir)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#171C28] text-xs text-[#F4F5F7] cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                              <span>Parent</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setDirectory(browseDir);
                              setBrowserOpen(false);
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg playon-btn-primary text-xs cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Choisir ce répertoire</span>
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                        <input
                          type="text"
                          value={quickSubfolderName}
                          onChange={(e) => setQuickSubfolderName(e.target.value)}
                          placeholder="Créer un sous-dossier ici..."
                          className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                        />
                        <button
                          type="button"
                          disabled={!quickSubfolderName.trim()}
                          onClick={handleQuickCreateSubfolder}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>Créer</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-40 overflow-y-auto playon-scroll">
                        {dirEntries.map((entry) => (
                          <button
                            key={entry.path}
                            type="button"
                            onClick={() => browseDirectory(entry.path)}
                            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#11151E] hover:bg-[#171C28] text-left text-xs text-[#D1D5DB] truncate cursor-pointer"
                          >
                            <Folder className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                            <span className="truncate">{entry.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Section 2: Title, Category, Series/Artist, Description */}
            <div className="pt-4 border-t border-white/[0.08] space-y-4">
              <h3 className="text-sm font-semibold text-[#F4F5F7]">
                Titre, Catégorie &amp; Description
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2 space-y-1.5">
                  <label htmlFor="fe-title" className="block text-xs font-medium text-[#9AA3B2]">
                    Titre du film, série ou média
                  </label>
                  <input
                    id="fe-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="fe-year" className="block text-xs font-medium text-[#9AA3B2]">
                    Année
                  </label>
                  <input
                    id="fe-year"
                    type="number"
                    min={1900}
                    max={2100}
                    value={year}
                    onChange={(e) => setYear(Number(e.target.value))}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="fe-category" className="block text-xs font-medium text-[#9AA3B2]">
                    Catégorie
                  </label>
                  <select
                    id="fe-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as MediaCategory)}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="fe-visibility" className="block text-xs font-medium text-[#9AA3B2]">
                    Accès réseau
                  </label>
                  <select
                    id="fe-visibility"
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as PrivacyVisibility)}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  >
                    <option value="localhost">Localhost uniquement</option>
                    <option value="lan">Réseau local (LAN / TV)</option>
                    <option value="external">Local + Accès externe</option>
                  </select>
                </div>
              </div>

              {category === 'Séries' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#090B10]/70 border border-white/[0.06]">
                  <div className="space-y-1">
                    <label htmlFor="fe-series" className="block text-xs text-[#9AA3B2]">
                      Nom de la série
                    </label>
                    <input
                      id="fe-series"
                      type="text"
                      value={seriesName}
                      onChange={(e) => setSeriesName(e.target.value)}
                      placeholder="Ex. Chroniques"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="fe-season" className="block text-xs text-[#9AA3B2]">
                      Saison
                    </label>
                    <input
                      id="fe-season"
                      type="number"
                      min={1}
                      value={seasonNumber}
                      onChange={(e) => setSeasonNumber(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/10 text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="fe-episode" className="block text-xs text-[#9AA3B2]">
                      Épisode
                    </label>
                    <input
                      id="fe-episode"
                      type="number"
                      min={1}
                      value={episodeNumber}
                      onChange={(e) => setEpisodeNumber(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/10 text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>
              )}

              {(category === 'Musique' || category === 'Podcast') && (
                <div className="space-y-1.5">
                  <label htmlFor="fe-artist" className="block text-xs font-medium text-[#9AA3B2]">
                    Artiste / Auteur
                  </label>
                  <input
                    id="fe-artist"
                    type="text"
                    value={artistName}
                    onChange={(e) => setArtistName(e.target.value)}
                    placeholder="Nom de l’artiste ou du studio"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="fe-subtitle" className="block text-xs font-medium text-[#9AA3B2]">
                  Sous-titre / Mention courte
                </label>
                <input
                  id="fe-subtitle"
                  type="text"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="fe-actors" className="block text-xs font-medium text-[#9AA3B2]">
                  Acteurs / Distribution (séparés par des virgules)
                </label>
                <input
                  id="fe-actors"
                  type="text"
                  value={actorsText}
                  onChange={(e) => setActorsText(e.target.value)}
                  placeholder="Ex. Keanu Reeves, Carrie-Anne Moss"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="fe-description" className="block text-xs font-medium text-[#9AA3B2]">
                  Description du film ou de la série
                </label>
                <textarea
                  id="fe-description"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Synopsis ou résumé du média..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
            </div>

            {/* Section 3: Cover Art & Bannière + Recherche IMDb/TVMaze */}
            <div className="pt-4 border-t border-white/[0.08] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#F4F5F7]">
                  Cover Art &amp; Bannière
                </h3>
                <span className="text-xs text-[#9AA3B2]">
                  Remplace l’image associée sur la fiche d’origine
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Cover Art Upload + URL */}
                <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
                  <p className="text-xs font-medium text-[#D1D5DB]">Cover Art (Affiche)</p>
                  <div className="flex items-center gap-3.5">
                    <div className="w-16 h-24 rounded-lg bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                      {posterUrl ? (
                        <img
                          src={posterUrl}
                          alt={title || selectedMedia.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImageIcon className="w-5 h-5 text-[#6B7280]" />
                      )}
                    </div>
                    <div className="flex flex-col gap-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                          <input
                            type="file"
                            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                            className="sr-only"
                            onChange={(e) => handleCoverUpload(e.target.files?.[0] || null)}
                          />
                          {uploadingCover ? 'Envoi...' : 'Importer cover art'}
                        </label>
                        {posterUrl && (
                          <button
                            type="button"
                            onClick={() => setPosterUrl('')}
                            className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                            title="Retirer le cover art"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Retirer</span>
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={posterUrl}
                        onChange={(e) => setPosterUrl(e.target.value)}
                        placeholder="URL ou chemin /api/covers/..."
                        aria-label="URL du Cover Art"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-[11px] font-mono text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                  </div>
                </div>

                {/* 16:9 Bannière Upload + URL */}
                <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
                  <p className="text-xs font-medium text-[#D1D5DB]">Bannière (16:9)</p>
                  <div className="flex items-center gap-3.5">
                    <div className="w-24 h-14 rounded-lg bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                      {backdropUrl || posterUrl ? (
                        <img
                          src={backdropUrl || posterUrl}
                          alt={title || selectedMedia.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImageIcon className="w-5 h-5 text-[#6B7280]" />
                      )}
                    </div>
                    <div className="flex flex-col gap-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                          <input
                            type="file"
                            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                            className="sr-only"
                            onChange={(e) => handleBackdropUpload(e.target.files?.[0] || null)}
                          />
                          {uploadingBackdrop ? 'Envoi...' : 'Importer bannière'}
                        </label>
                        {backdropUrl && (
                          <button
                            type="button"
                            onClick={() => setBackdropUrl('')}
                            className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                            title="Retirer la bannière"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Retirer</span>
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={backdropUrl}
                        onChange={(e) => setBackdropUrl(e.target.value)}
                        placeholder="URL ou chemin bannière..."
                        aria-label="URL de la bannière"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-[11px] font-mono text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* IMDb / TVMaze / iTunes Lookup */}
              <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
                <p className="text-xs font-medium text-[#D1D5DB] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-[#FB923C]" />
                  <span>Assistant Cover Art &amp; Description (IMDb, TVMaze, iTunes)</span>
                </p>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <input
                    type="text"
                    value={lookupQuery}
                    onChange={(e) => setLookupQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleLookupMetadata();
                      }
                    }}
                    placeholder="Titre à rechercher pour le cover art et synopsis..."
                    className="flex-1 min-w-[200px] min-h-[40px] px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                  <button
                    type="button"
                    disabled={lookupBusy}
                    onClick={handleLookupMetadata}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{lookupBusy ? 'Recherche...' : 'Rechercher cover & infos'}</span>
                  </button>
                </div>

                {candidates.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-48 overflow-y-auto playon-scroll pt-1">
                    {candidates.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        disabled={applyingCandidateId !== null}
                        onClick={() => handleApplyCandidate(cand)}
                        className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#11151E] border border-white/10 hover:border-[#FB923C] text-left transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <div className="w-10 h-14 rounded bg-[#171C28] overflow-hidden shrink-0 flex items-center justify-center">
                          {cand.posterUrl ? (
                            <img
                              src={cand.posterUrl}
                              alt={cand.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <ImageIcon className="w-4 h-4 text-[#6B7280]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs font-semibold text-[#F4F5F7] truncate">{cand.title}</p>
                          <p className="text-[11px] font-mono text-[#FDBA74] truncate">
                            {cand.source}
                            {cand.year ? ` · ${cand.year}` : ''}
                            {cand.category ? ` · ${cand.category}` : ''}
                          </p>
                          <span className="inline-block text-[11px] font-medium text-[#22C55E]">
                            {applyingCandidateId === cand.id ? 'Application...' : 'Appliquer'}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {lookupSearched && !lookupBusy && candidates.length === 0 && (
                  <p className="text-xs text-[#9AA3B2]">
                    Aucun résultat trouvé pour « {lookupQuery} ».
                  </p>
                )}
              </div>
            </div>

            {feedback && (
              <p className="px-3.5 py-2.5 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#22C55E]">
                {feedback}
              </p>
            )}
            {error && (
              <p className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#EF4444]">
                {error}
              </p>
            )}

            {deleteFileConfirmOpen && selectedMedia && !selectedMedia.isSample && (
              <div className="p-4 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xs text-[#FCA5A5] leading-relaxed">
                    Choisissez comment supprimer <strong>{selectedMedia.title}</strong> :
                  </p>
                  <button
                    type="button"
                    onClick={() => setDeleteFileConfirmOpen(false)}
                    aria-label="Fermer la confirmation"
                    className="p-1 text-[#FCA5A5] hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={deletingFile}
                    onClick={() => handleDeleteSelectedMedia(false)}
                    className="px-3.5 py-2 rounded-lg bg-[#171C28] border border-white/15 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
                  >
                    Retirer du catalogue uniquement
                  </button>
                  {isLocalEditableFile && (
                    <button
                      type="button"
                      disabled={deletingFile}
                      onClick={() => handleDeleteSelectedMedia(true)}
                      className="px-3.5 py-2 rounded-lg bg-[#EF4444] text-xs font-semibold text-white hover:bg-[#DC2626] cursor-pointer disabled:opacity-50"
                    >
                      {deletingFile ? 'Suppression...' : 'Supprimer du catalogue et du disque'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDeleteFileConfirmOpen(false)}
                    className="px-3 py-2 rounded-lg text-xs text-[#D1D5DB] hover:text-white cursor-pointer"
                  >
                    Annuler
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
              {!selectedMedia.isSample ? (
                <button
                  type="button"
                  onClick={() => setDeleteFileConfirmOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#171C28] border border-[#EF4444]/35 text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/15 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Supprimer ce média</span>
                </button>
              ) : (
                <span className="text-xs text-[#6B7280]">Média de démonstration intégré</span>
              )}
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer disabled:opacity-50"
              >
                {saving
                  ? 'Application sur le fichier original...'
                  : 'Enregistrer sur le fichier original'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
      )}
    </div>
  );
}
