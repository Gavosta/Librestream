import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUp,
  Check,
  Film,
  Folder,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Loader2,
  Music,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { HostFolderEntry, MediaCategory, MediaItem } from '../types/media';
import { formatBytes, getFastCoverUrl } from '../utils/format';
import { getMediaGenre } from '../utils/mediaOrganization';

interface MediaEditPanelProps {
  catalog: MediaItem[];
  authToken: string | null;
  onMediaIndexed: () => Promise<void>;
  onMediaUpdated: (updated: MediaItem) => void;
  onMediaDeleted?: (deletedId: string) => void;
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

interface DraftFields {
  title: string;
  year: string;
  genre: string;
  category: MediaCategory;
  seriesName: string;
  collectionName: string;
  description: string;
  posterUrl: string;
  backdropUrl: string;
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

const COMMON_GENRES = [
  'Action',
  'Animation',
  'Aventure',
  'Comédie',
  'Crime',
  'Documentaire',
  'Drame',
  'Fantastique',
  'Guerre',
  'Histoire',
  'Horreur',
  'Musique',
  'Mystère',
  'Romance',
  'Science-Fiction',
  'Thriller',
  'Western',
];

function extractDraft(item: MediaItem): DraftFields {
  return {
    title: item.title || '',
    year: item.year ? String(item.year) : '',
    genre: getMediaGenre(item),
    category: item.category,
    seriesName: item.seriesName || '',
    collectionName: item.collectionName || '',
    description: item.description || '',
    posterUrl: item.posterUrl || '',
    backdropUrl: item.backdropUrl || '',
  };
}

function getBasenameFromPath(rawPath: string): string {
  const normalized = rawPath.trim();
  const idx = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function draftsEqual(a: DraftFields, b: DraftFields): boolean {
  return (
    a.title.trim() === b.title.trim() &&
    a.year.trim() === b.year.trim() &&
    a.genre.trim() === b.genre.trim() &&
    a.category === b.category &&
    a.seriesName.trim() === b.seriesName.trim() &&
    a.collectionName.trim() === b.collectionName.trim() &&
    a.description.trim() === b.description.trim() &&
    a.posterUrl.trim() === b.posterUrl.trim() &&
    a.backdropUrl.trim() === b.backdropUrl.trim()
  );
}

export function MediaEditPanel({
  catalog,
  authToken,
  onMediaIndexed,
  onMediaUpdated,
  onMediaDeleted,
}: MediaEditPanelProps) {
  // Windows Libraries compact state
  const [folders, setFolders] = useState<HostFolderEntry[]>([]);
  const [addDrawerOpen, setAddDrawerOpen] = useState(false);
  const [pathInput, setPathInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [defaultCat, setDefaultCat] = useState<MediaCategory>('Film');
  const [addingFolder, setAddingFolder] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browseDir, setBrowseDir] = useState('');
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [dirEntries, setDirEntries] = useState<Array<{ name: string; path: string }>>([]);
  const [busyFolderId, setBusyFolderId] = useState<string | null>(null);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editPath, setEditPath] = useState('');
  const [editCategory, setEditCategory] = useState<MediaCategory>('Film');
  const [savingFolderEdit, setSavingFolderEdit] = useState(false);
  const [enrichingArtwork, setEnrichingArtwork] = useState(false);
  const [folderFeedback, setFolderFeedback] = useState('');
  const [folderError, setFolderError] = useState('');
  const [bgSyncStatus, setBgSyncStatus] = useState<{ running: boolean; pendingCount: number }>({
    running: false,
    pendingCount: 0,
  });

  // Media Edit selection & search
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MediaCategory>('all');
  const [selectedId, setSelectedId] = useState<string>(() => catalog[0]?.id || '');

  // Editable draft fields
  const [draft, setDraft] = useState<DraftFields>({
    title: '',
    year: '',
    genre: '',
    category: 'Film',
    seriesName: '',
    collectionName: '',
    description: '',
    posterUrl: '',
    backdropUrl: '',
  });
  const [filename, setFilename] = useState('');
  const [lastSavedFilename, setLastSavedFilename] = useState('');

  // Auto-save & upload states
  const [saveStatus, setSaveStatus] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>(
    'idle'
  );
  const [saveMessage, setSaveMessage] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingBackdrop, setUploadingBackdrop] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingMedia, setDeletingMedia] = useState(false);

  // IMDb / TVMaze / iTunes lookup
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [candidates, setCandidates] = useState<MetadataCandidate[]>([]);
  const [applyingCandidateId, setApplyingCandidateId] = useState<string | null>(null);

  // Refs for race-free debounced auto-save
  const draftRef = useRef<DraftFields>(draft);
  draftRef.current = draft;
  const selectedIdRef = useRef<string>(selectedId);
  selectedIdRef.current = selectedId;
  const savedSnapshotRef = useRef<DraftFields | null>(null);
  const isDirtyRef = useRef(false);
  const autoSaveTimerRef = useRef<number | null>(null);
  const saveSeqRef = useRef(0);
  const prevSelectedIdRef = useRef<string>('');

  const loadFolders = useCallback(async () => {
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
  }, [authToken]);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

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
    void pollStatus();
    const timer = window.setInterval(pollStatus, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [onMediaIndexed]);

  const browseHostDirectory = async (targetDir?: string) => {
    setFolderError('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const q = targetDir ? `?dir=${encodeURIComponent(targetDir)}` : '';
      const res = await fetch(`/api/host/browse${q}`, { headers });
      if (!res.ok) {
        setFolderError('Impossible de parcourir ce dossier sur l’hôte.');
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
      setFolderError('Erreur lors du parcours des dossiers.');
    }
  };

  const handleAddFolder = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedPath = pathInput.trim();
    if (!trimmedPath) {
      setFolderError('Veuillez saisir ou parcourir un chemin de dossier.');
      return;
    }
    setAddingFolder(true);
    setFolderError('');
    setFolderFeedback('');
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
          visibility: 'external',
        }),
      });
      const data = (await res.json()) as {
        folder?: HostFolderEntry;
        addedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.folder) {
        setFolderError(data.error || 'Ajout impossible.');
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
      setBrowserOpen(false);
      setAddDrawerOpen(false);
      await onMediaIndexed();
      setFolderFeedback(
        typeof data.addedCount === 'number' && data.addedCount > 0
          ? `Bibliothèque « ${data.folder.label} » ajoutée (${data.addedCount} média(s) indexé(s)).`
          : `Bibliothèque « ${data.folder.label} » ajoutée.`
      );
    } catch {
      setFolderError('Erreur réseau lors de l’ajout.');
    } finally {
      setAddingFolder(false);
    }
  };

  const handleScanFolder = async (folder: HostFolderEntry) => {
    setBusyFolderId(folder.id);
    setFolderError('');
    setFolderFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/host/folders/${encodeURIComponent(folder.id)}/scan`, {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as { addedCount?: number; error?: string };
      if (!res.ok) {
        setFolderError(data.error || 'Échec de l’analyse du dossier.');
        return;
      }
      await loadFolders();
      await onMediaIndexed();
      setFolderFeedback(
        `Dossier « ${folder.label} » analysé : ${data.addedCount || 0} nouveau(x) média(s).`
      );
    } catch {
      setFolderError('Erreur réseau lors de l’analyse.');
    } finally {
      setBusyFolderId(null);
    }
  };

  const handleSaveEditFolder = async (folderId: string) => {
    setSavingFolderEdit(true);
    setFolderError('');
    setFolderFeedback('');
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
        }),
      });
      const data = (await res.json()) as { folder?: HostFolderEntry; error?: string };
      if (!res.ok || !data.folder) {
        setFolderError(data.error || 'Modification du dossier impossible.');
        return;
      }
      setFolders((prev) => prev.map((f) => (f.id === folderId ? data.folder! : f)));
      setEditingFolderId(null);
      await onMediaIndexed();
      setFolderFeedback('Bibliothèque mise à jour.');
    } catch {
      setFolderError('Erreur réseau lors de la modification.');
    } finally {
      setSavingFolderEdit(false);
    }
  };

  const handleDeleteFolder = async (folderId: string) => {
    setFolderError('');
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
        await onMediaIndexed();
      }
    } catch {
      setFolderError('Suppression impossible.');
    }
  };

  const handleAutoEnrichArtwork = async () => {
    setEnrichingArtwork(true);
    setFolderError('');
    setFolderFeedback('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/media/auto-enrich', {
        method: 'POST',
        headers,
      });
      const data = (await res.json()) as {
        enrichedCount?: number;
        remainingMissingCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setFolderError(data.error || 'Recherche automatique de covers impossible.');
        return;
      }
      await onMediaIndexed();
      setFolderFeedback(
        `${data.enrichedCount || 0} cover/bannière(s) récupérée(s) automatiquement.`
      );
    } catch {
      setFolderError('Erreur réseau lors de la recherche de covers.');
    } finally {
      setEnrichingArtwork(false);
    }
  };

  // Pre-compute search index for instant filtering inside Media Edit
  const catalogSearchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of catalog) {
      map.set(
        item.id,
        [
          item.title,
          item.filename,
          getMediaGenre(item),
          item.year,
          item.category,
          item.seriesName,
          item.sourcePath,
          item.sourceLabel,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
      );
    }
    return map;
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (catalogSearchIndex.get(item.id) || '').includes(q);
    });
  }, [catalog, catalogSearchIndex, searchQuery, categoryFilter]);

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

  // Sync form when switching media or when catalog refreshes (if not currently dirty)
  useEffect(() => {
    if (!selectedMedia) return;
    const selectionChanged = prevSelectedIdRef.current !== selectedMedia.id;
    if (!selectionChanged && isDirtyRef.current) return;

    prevSelectedIdRef.current = selectedMedia.id;
    const nextDraft = extractDraft(selectedMedia);
    setDraft(nextDraft);
    draftRef.current = nextDraft;
    savedSnapshotRef.current = nextDraft;
    isDirtyRef.current = false;

    const diskName = getBasenameFromPath(selectedMedia.sourcePath || selectedMedia.filename);
    setFilename(diskName || selectedMedia.filename);
    setLastSavedFilename(diskName || selectedMedia.filename);

    if (selectionChanged) {
      setSaveStatus('idle');
      setSaveMessage('');
      setDeleteConfirmOpen(false);
      setLookupOpen(false);
      setLookupQuery(selectedMedia.seriesName || selectedMedia.title);
      setCandidates([]);
      setLookupSearched(false);
    }
  }, [selectedMedia]);

  const persistDraftForId = useCallback(
    async (targetId: string, fields: DraftFields, diskFilenameOverride?: string) => {
      const targetItem = catalog.find((m) => m.id === targetId);
      if (!targetItem) return;

      const trimmedTitle = fields.title.trim() || targetItem.title;
      const parsedYear = Number(fields.year);
      const validYear =
        Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100
          ? Math.round(parsedYear)
          : targetItem.year;

      const payload: Record<string, unknown> = {
        title: trimmedTitle,
        description: fields.description.trim(),
        category: fields.category,
        genre: fields.genre.trim(),
        year: validYear,
        posterUrl: fields.posterUrl.trim(),
        backdropUrl: fields.backdropUrl.trim(),
        seriesName:
          fields.category === 'Séries' || fields.category === 'Animation'
            ? fields.seriesName.trim()
            : '',
        collectionName: fields.collectionName.trim(),
      };

      if (
        diskFilenameOverride !== undefined &&
        diskFilenameOverride.trim() &&
        !targetItem.isSample &&
        targetItem.originType !== 'url'
      ) {
        payload.filename = diskFilenameOverride.trim();
      }

      const seq = ++saveSeqRef.current;
      setSaveStatus('saving');
      setSaveMessage('');

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch(`/api/media/${encodeURIComponent(targetId)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as {
          item?: MediaItem;
          moved?: boolean;
          error?: string;
        };

        if (!res.ok || !data.item) {
          if (seq === saveSeqRef.current) {
            setSaveStatus('error');
            setSaveMessage(data.error || 'Échec de la sauvegarde automatique.');
          }
          return;
        }

        const updated = data.item;
        onMediaUpdated(updated);

        if (selectedIdRef.current === targetId && seq === saveSeqRef.current) {
          const updatedDraft = extractDraft(updated);
          savedSnapshotRef.current = updatedDraft;
          const noNewerTyping = draftsEqual(draftRef.current, fields);
          if (noNewerTyping) {
            isDirtyRef.current = false;
            setSaveStatus('saved');
          }
          const updatedBasename = getBasenameFromPath(updated.sourcePath || updated.filename);
          setFilename(updatedBasename || updated.filename);
          setLastSavedFilename(updatedBasename || updated.filename);
          setSaveMessage(
            data.moved
              ? 'Fichier original renommé et fiche enregistrée sur la source Windows (aucun doublon).'
              : 'Enregistré automatiquement sur la source Windows (aucun doublon).'
          );
        }
      } catch {
        if (seq === saveSeqRef.current) {
          setSaveStatus('error');
          setSaveMessage('Erreur réseau lors de la sauvegarde automatique.');
        }
      }
    },
    [authToken, catalog, onMediaUpdated]
  );

  const flushAutoSave = useCallback(
    async (explicitFilename?: string) => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      const targetId = selectedIdRef.current;
      if (!targetId) return;
      const snapshot = savedSnapshotRef.current;
      const currentDraft = draftRef.current;
      const hasDraftChanges = !snapshot || !draftsEqual(currentDraft, snapshot);
      const hasFilenameChange =
        explicitFilename !== undefined &&
        explicitFilename.trim() !== '' &&
        explicitFilename.trim() !== lastSavedFilename;

      if (!hasDraftChanges && !hasFilenameChange) {
        isDirtyRef.current = false;
        return;
      }
      await persistDraftForId(
        targetId,
        currentDraft,
        hasFilenameChange ? explicitFilename : undefined
      );
    },
    [lastSavedFilename, persistDraftForId]
  );

  // Flush pending changes on unmount
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, []);

  const updateDraftField = <K extends keyof DraftFields>(field: K, value: DraftFields[K]) => {
    isDirtyRef.current = true;
    const nextDraft = { ...draftRef.current, [field]: value };
    draftRef.current = nextDraft;
    setDraft(nextDraft);
    setSaveStatus('pending');

    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void flushAutoSave();
    }, 550);
  };

  const handleSelectMedia = async (nextId: string) => {
    if (nextId === selectedId) return;
    if (isDirtyRef.current) {
      await flushAutoSave();
    }
    setSelectedId(nextId);
  };

  const handleCoverUpload = async (file: File | null) => {
    if (!file || !selectedMedia) return;
    setUploadingCover(true);
    setSaveMessage('');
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
        setSaveStatus('error');
        setSaveMessage(data.error || 'Échec de l’import du cover art.');
        return;
      }
      const nextPoster = data.item.posterUrl;
      const nextDraft = { ...draftRef.current, posterUrl: nextPoster };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      if (savedSnapshotRef.current) {
        savedSnapshotRef.current = { ...savedSnapshotRef.current, posterUrl: nextPoster };
      }
      onMediaUpdated(data.item);
      setSaveStatus('saved');
      setSaveMessage('Cover art enregistré sur la source Windows (ancien fichier remplacé).');
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de l’envoi du cover art.');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleBackdropUpload = async (file: File | null) => {
    if (!file || !selectedMedia) return;
    setUploadingBackdrop(true);
    setSaveMessage('');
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
        setSaveStatus('error');
        setSaveMessage(data.error || 'Échec de l’import de la bannière.');
        return;
      }
      const nextBackdrop = data.item.backdropUrl || '';
      const nextDraft = { ...draftRef.current, backdropUrl: nextBackdrop };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      if (savedSnapshotRef.current) {
        savedSnapshotRef.current = { ...savedSnapshotRef.current, backdropUrl: nextBackdrop };
      }
      onMediaUpdated(data.item);
      setSaveStatus('saved');
      setSaveMessage('Bannière enregistrée sur la source Windows.');
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de l’envoi de la bannière.');
    } finally {
      setUploadingBackdrop(false);
    }
  };

  const handleLookupMetadata = async () => {
    const q = lookupQuery.trim() || draft.title.trim();
    if (!q) return;
    setLookupBusy(true);
    setLookupSearched(true);
    setSaveMessage('');
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const params = new URLSearchParams({
        q,
        category: draft.category,
        year: draft.year || '',
      });
      const res = await fetch(`/api/metadata/search?${params.toString()}`, { headers });
      const data = (await res.json()) as {
        results?: MetadataCandidate[];
        candidates?: MetadataCandidate[];
        error?: string;
      };
      if (!res.ok) {
        setSaveStatus('error');
        setSaveMessage(data.error || 'Recherche cover art indisponible.');
        setCandidates([]);
        return;
      }
      setCandidates(data.results || data.candidates || []);
    } catch {
      setSaveStatus('error');
      setSaveMessage('Impossible de contacter les bases IMDb / TVMaze / iTunes.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleApplyCandidate = async (candidate: MetadataCandidate) => {
    if (!selectedMedia) return;
    setApplyingCandidateId(candidate.id);
    setSaveMessage('');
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
        setSaveStatus('error');
        setSaveMessage(data.error || 'Impossible d’appliquer cette fiche.');
        return;
      }
      const nextDraft = extractDraft(data.item);
      draftRef.current = nextDraft;
      savedSnapshotRef.current = nextDraft;
      isDirtyRef.current = false;
      setDraft(nextDraft);
      onMediaUpdated(data.item);
      setSaveStatus('saved');
      setSaveMessage(
        `Cover art, titre et description appliqués depuis ${candidate.source} sur la source Windows.`
      );
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de l’application de la fiche.');
    } finally {
      setApplyingCandidateId(null);
    }
  };

  const handleDeleteSelectedMedia = async (deleteDiskFile: boolean) => {
    if (!selectedMedia || selectedMedia.isSample) return;
    setDeletingMedia(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const qs = deleteDiskFile ? '?deleteFile=1' : '';
      const res = await fetch(`/api/media/${encodeURIComponent(selectedMedia.id)}${qs}`, {
        method: 'DELETE',
        headers,
      });
      const data = (await res.json()) as { deletedId?: string; error?: string };
      if (!res.ok || !data.deletedId) {
        setSaveStatus('error');
        setSaveMessage(data.error || 'Suppression impossible.');
        return;
      }
      setDeleteConfirmOpen(false);
      onMediaDeleted?.(data.deletedId);
      await onMediaIndexed();
    } catch {
      setSaveStatus('error');
      setSaveMessage('Erreur réseau lors de la suppression.');
    } finally {
      setDeletingMedia(false);
    }
  };

  const isLocalEditableFile = Boolean(
    selectedMedia && !selectedMedia.isSample && selectedMedia.originType !== 'url'
  );

  return (
    <div className="space-y-6">
      {/* Compact Windows Libraries Bar (No 'Sélecteur de dossiers — Serveur Hôte Windows', no duplicate 'Synchroniser tout' button) */}
      <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-semibold text-[#F4F5F7]">
              Bibliothèques Windows
            </h2>
            <p className="text-xs text-[#9AA3B2]">
              Vos dossiers locaux indexés directement sans déplacer ni dupliquer les originaux.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAddDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              <span>Ajouter une bibliothèque</span>
            </button>

            <button
              type="button"
              disabled={enrichingArtwork}
              onClick={handleAutoEnrichArtwork}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#FDBA74] hover:border-[#FB923C] cursor-pointer disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 ${enrichingArtwork ? 'animate-pulse' : ''}`} />
              <span>{enrichingArtwork ? 'Recherche covers...' : 'Auto-Cover & Bannière'}</span>
            </button>
          </div>
        </div>

        {addDrawerOpen && (
          <div className="p-4 rounded-xl bg-[#090B10] border border-white/10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F4F5F7]">
                Ajouter un dossier Windows / Hôte
              </p>
              <button
                type="button"
                onClick={() => browseHostDirectory()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer"
              >
                <Folder className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>Parcourir l’hôte</span>
              </button>
            </div>

            {browserOpen && (
              <div className="p-3 rounded-xl bg-[#11151E] border border-white/10 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                        setLabelInput(
                          browseDir.split(/[\\/]/).filter(Boolean).pop() || 'Bibliothèque'
                        );
                        setBrowserOpen(false);
                      }}
                      className="px-3 py-1 rounded playon-btn-primary text-xs cursor-pointer"
                    >
                      Choisir ce dossier
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-40 overflow-y-auto playon-scroll">
                  {dirEntries.map((entry) => (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => browseHostDirectory(entry.path)}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#090B10] hover:bg-[#171C28] text-left text-xs text-[#D1D5DB] truncate cursor-pointer"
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
                <label htmlFor="lib-win-path" className="block text-xs text-[#9AA3B2]">
                  Chemin du dossier
                </label>
                <input
                  id="lib-win-path"
                  type="text"
                  required
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  placeholder="Ex. D:\Films ou C:\Users\Nom\Videos"
                  className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="md:col-span-3 space-y-1">
                <label htmlFor="lib-win-label" className="block text-xs text-[#9AA3B2]">
                  Libellé
                </label>
                <input
                  id="lib-win-label"
                  type="text"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="Ex. Films 4K"
                  className="w-full px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="md:col-span-2 space-y-1">
                <label htmlFor="lib-win-cat" className="block text-xs text-[#9AA3B2]">
                  Catégorie
                </label>
                <select
                  id="lib-win-cat"
                  value={defaultCat}
                  onChange={(e) => setDefaultCat(e.target.value as MediaCategory)}
                  className="w-full px-2.5 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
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
                  <Check className="w-3.5 h-3.5" />
                  <span>{addingFolder ? 'Ajout...' : 'Ajouter'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {bgSyncStatus.running && (
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#090B10] border border-[#FB923C]/30 text-xs text-[#FDBA74]">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>
              Enrichissement en arrière-plan :{' '}
              <strong className="tabular-nums">{bgSyncStatus.pendingCount}</strong> média(s) restant(s)...
            </span>
          </div>
        )}

        {folderFeedback && <p className="text-xs text-[#22C55E]">{folderFeedback}</p>}
        {folderError && <p className="text-xs text-[#EF4444]">{folderError}</p>}

        {folders.length === 0 ? (
          <div className="px-4 py-5 rounded-xl bg-[#090B10]/50 border border-white/[0.06] text-center text-xs text-[#9AA3B2]">
            Aucune bibliothèque configurée. Cliquez sur « Ajouter une bibliothèque » pour indexer un dossier Windows.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl overflow-hidden">
            {folders.map((folder) => {
              const isEditing = editingFolderId === folder.id;
              return (
                <div key={folder.id} className="px-4 py-3 bg-[#090B10]/60 space-y-2.5">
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
                          disabled={savingFolderEdit}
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
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium text-[#F4F5F7] truncate">
                          {folder.label}
                        </p>
                        <p className="text-xs font-mono text-[#9AA3B2] truncate">
                          {folder.path} · {folder.defaultCategory} ·{' '}
                          <span
                            className={folder.existsOnHost ? 'text-[#22C55E]' : 'text-[#FDBA74]'}
                          >
                            {folder.existsOnHost ? 'Actif' : 'Chemin non trouvé'}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyFolderId === folder.id}
                          onClick={() => handleScanFolder(folder)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              busyFolderId === folder.id ? 'animate-spin' : ''
                            }`}
                          />
                          <span>Scanner</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFolderId(folder.id);
                            setEditLabel(folder.label);
                            setEditPath(folder.path);
                            setEditCategory(folder.defaultCategory);
                          }}
                          aria-label={`Modifier ${folder.label}`}
                          className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#FDBA74] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFolder(folder.id)}
                          aria-label={`Retirer ${folder.label}`}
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
      </section>

      {/* Media Edit Section (Direct Windows Source Edit + Auto-Save, Zero Duplicates) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List */}
        <aside className="lg:col-span-4 bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#F4F5F7]">Media Edit</h2>
            <span className="font-mono tabular-nums text-xs text-[#9AA3B2]">
              {filteredCatalog.length} / {catalog.length}
            </span>
          </div>

          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher titre, genre, année..."
                aria-label="Rechercher un média à éditer"
                className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#FB923C]"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | MediaCategory)}
              aria-label="Filtrer par catégorie dans Media Edit"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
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
              <p className="text-sm font-medium text-[#F4F5F7]">Aucun média trouvé</p>
              <p className="text-xs text-[#9AA3B2]">
                Ajoutez une bibliothèque Windows ci-dessus ou importez un fichier.
              </p>
            </div>
          ) : (
            <div className="max-h-[600px] overflow-y-auto playon-scroll divide-y divide-white/[0.06] border border-white/[0.06] rounded-xl bg-[#090B10]/50">
              {filteredCatalog.map((item) => {
                const active = item.id === selectedId;
                const genre = getMediaGenre(item);
                const coverSrc = item.posterUrl || item.backdropUrl;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleSelectMedia(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#171C28] text-[#F4F5F7]'
                        : 'hover:bg-[#171C28]/50 text-[#D1D5DB]'
                    }`}
                  >
                    <div className="w-10 aspect-[2/3] rounded-md bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                      {coverSrc ? (
                        <img
                          src={getFastCoverUrl(coverSrc, 'thumb')}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          decoding="async"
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
                      <p className="text-[11px] text-[#9AA3B2] tabular-nums truncate">
                        {[genre || item.category, item.year ? String(item.year) : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <p className="text-[11px] font-mono text-[#6B7280] truncate">
                        {item.filename}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right Editor */}
        <div className="lg:col-span-8 bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-6">
          {!selectedMedia ? (
            <div className="py-16 text-center space-y-2">
              <Film className="w-8 h-8 text-[#9AA3B2] mx-auto" />
              <p className="text-base font-semibold text-[#F4F5F7]">
                Sélectionnez un média à modifier
              </p>
              <p className="text-xs text-[#9AA3B2]">
                Modifiez le titre, le cover art, la description, l’année et le genre directement à la source Windows sans créer de doublon.
              </p>
            </div>
          ) : (
            <>
              {/* Header + Live Auto-Save Status */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
                <div className="space-y-1 min-w-0 flex-1">
                  <h3 className="text-lg font-semibold text-[#F4F5F7] truncate">
                    {draft.title || selectedMedia.title}
                  </h3>
                  <p className="text-xs text-[#22C55E] flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Modification directe sur le fichier d’origine · Sauvegarde automatique sans doublon
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-xs">
                  {saveStatus === 'saving' || saveStatus === 'pending' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#171C28] border border-[#FB923C]/35 text-[#FDBA74]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {saveStatus === 'saving' ? 'Enregistrement...' : 'Modification...'}
                      </span>
                    </span>
                  ) : saveStatus === 'saved' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#4ADE80]">
                      <Check className="w-3.5 h-3.5" />
                      <span>Enregistré</span>
                    </span>
                  ) : saveStatus === 'error' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#FCA5A5]">
                      <span>Erreur</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-[#9AA3B2]">
                      <span>Auto-save actif</span>
                    </span>
                  )}
                </div>
              </div>

              {saveMessage && (
                <p
                  className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                    saveStatus === 'error'
                      ? 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
                      : 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#4ADE80]'
                  }`}
                >
                  {saveMessage}
                </p>
              )}

              {/* Cover Art & Bannière + Online Lookup */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Cover Art */}
                  <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#F4F5F7]">Cover Art (Affiche)</p>
                      <button
                        type="button"
                        onClick={() => setLookupOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FB923C] hover:text-[#FDBA74] cursor-pointer"
                      >
                        <Globe className="w-3 h-3" />
                        <span>{lookupOpen ? 'Masquer recherche' : 'Rechercher en ligne'}</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-3.5">
                      <div className="w-16 aspect-[2/3] rounded-lg bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                        {draft.posterUrl ? (
                          <img
                            src={getFastCoverUrl(draft.posterUrl, 'thumb')}
                            alt={draft.title || selectedMedia.title}
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-[#6B7280]" />
                        )}
                      </div>
                      <div className="flex flex-col gap-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center justify-center min-h-[38px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                            <input
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                              className="sr-only"
                              onChange={(e) => void handleCoverUpload(e.target.files?.[0] || null)}
                            />
                            {uploadingCover ? 'Envoi...' : 'Importer image'}
                          </label>
                          {draft.posterUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                updateDraftField('posterUrl', '');
                                void flushAutoSave();
                              }}
                              className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Retirer</span>
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          value={draft.posterUrl}
                          onChange={(e) => updateDraftField('posterUrl', e.target.value)}
                          onBlur={() => void flushAutoSave()}
                          placeholder="URL du cover art..."
                          aria-label="URL du Cover Art"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-[11px] font-mono text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Bannière 16:9 */}
                  <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-3">
                    <p className="text-xs font-semibold text-[#F4F5F7]">Bannière (16:9 · Optionnel)</p>
                    <div className="flex items-center gap-3.5">
                      <div className="w-24 aspect-video rounded-lg bg-[#11151E] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                        {draft.backdropUrl || draft.posterUrl ? (
                          <img
                            src={getFastCoverUrl(draft.backdropUrl || draft.posterUrl, 'thumb')}
                            alt={draft.title || selectedMedia.title}
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-[#6B7280]" />
                        )}
                      </div>
                      <div className="flex flex-col gap-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center justify-center min-h-[38px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                            <input
                              type="file"
                              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                              className="sr-only"
                              onChange={(e) =>
                                void handleBackdropUpload(e.target.files?.[0] || null)
                              }
                            />
                            {uploadingBackdrop ? 'Envoi...' : 'Importer bannière'}
                          </label>
                          {draft.backdropUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                updateDraftField('backdropUrl', '');
                                void flushAutoSave();
                              }}
                              className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs text-[#9AA3B2] hover:text-[#EF4444] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Retirer</span>
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          value={draft.backdropUrl}
                          onChange={(e) => updateDraftField('backdropUrl', e.target.value)}
                          onBlur={() => void flushAutoSave()}
                          placeholder="URL de la bannière..."
                          aria-label="URL de la bannière"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#11151E] border border-white/10 text-[11px] font-mono text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {lookupOpen && (
                  <div className="p-4 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-3">
                    <p className="text-xs font-medium text-[#F4F5F7] flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[#FB923C]" />
                      <span>Assistant Cover Art &amp; Infos (IMDb, TVMaze, iTunes)</span>
                    </p>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input
                        type="text"
                        value={lookupQuery}
                        onChange={(e) => setLookupQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleLookupMetadata();
                          }
                        }}
                        placeholder="Titre à rechercher..."
                        className="flex-1 min-w-[200px] min-h-[40px] px-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                      />
                      <button
                        type="button"
                        disabled={lookupBusy}
                        onClick={() => void handleLookupMetadata()}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{lookupBusy ? 'Recherche...' : 'Rechercher'}</span>
                      </button>
                    </div>

                    {candidates.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-48 overflow-y-auto playon-scroll pt-1">
                        {candidates.map((cand) => (
                          <button
                            key={cand.id}
                            type="button"
                            disabled={applyingCandidateId !== null}
                            onClick={() => void handleApplyCandidate(cand)}
                            className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#11151E] border border-white/10 hover:border-[#FB923C] text-left transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <div className="w-10 aspect-[2/3] rounded bg-[#171C28] overflow-hidden shrink-0 flex items-center justify-center">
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
                              <p className="text-xs font-semibold text-[#F4F5F7] truncate">
                                {cand.title}
                              </p>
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
                )}
              </div>

              {/* Core Metadata Fields: Titre, Année, Genre, Catégorie, Description */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  <div className="md:col-span-8 space-y-1.5">
                    <label htmlFor="me-title" className="block text-xs font-medium text-[#9AA3B2]">
                      Titre
                    </label>
                    <input
                      id="me-title"
                      type="text"
                      value={draft.title}
                      onChange={(e) => updateDraftField('title', e.target.value)}
                      onBlur={() => void flushAutoSave()}
                      placeholder="Titre du film, série ou média..."
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>

                  <div className="md:col-span-4 space-y-1.5">
                    <label htmlFor="me-year" className="block text-xs font-medium text-[#9AA3B2]">
                      Année
                    </label>
                    <input
                      id="me-year"
                      type="number"
                      min={1900}
                      max={2100}
                      value={draft.year}
                      onChange={(e) => updateDraftField('year', e.target.value)}
                      onBlur={() => void flushAutoSave()}
                      placeholder="2026"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="me-genre" className="block text-xs font-medium text-[#9AA3B2]">
                      Genre
                    </label>
                    <input
                      id="me-genre"
                      type="text"
                      list="playon-genre-suggestions"
                      value={draft.genre}
                      onChange={(e) => updateDraftField('genre', e.target.value)}
                      onBlur={() => void flushAutoSave()}
                      placeholder="Ex. Action, Science-Fiction, Thriller..."
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                    <datalist id="playon-genre-suggestions">
                      {COMMON_GENRES.map((g) => (
                        <option key={g} value={g} />
                      ))}
                    </datalist>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="me-category" className="block text-xs font-medium text-[#9AA3B2]">
                      Catégorie
                    </label>
                    <select
                      id="me-category"
                      value={draft.category}
                      onChange={(e) => {
                        updateDraftField('category', e.target.value as MediaCategory);
                        void flushAutoSave();
                      }}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {(draft.category === 'Séries' || draft.category === 'Animation') && (
                  <div className="space-y-1.5">
                    <label htmlFor="me-series" className="block text-xs font-medium text-[#9AA3B2]">
                      Nom de la série
                    </label>
                    <input
                      id="me-series"
                      type="text"
                      value={draft.seriesName}
                      onChange={(e) => updateDraftField('seriesName', e.target.value)}
                      onBlur={() => void flushAutoSave()}
                      placeholder="Nom de la série (regroupe les épisodes automatiquement)"
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="me-collection" className="block text-xs font-medium text-[#9AA3B2]">
                    Collection / Saga (regroupe les suites automatiquement ou sur mesure)
                  </label>
                  <input
                    id="me-collection"
                    type="text"
                    value={draft.collectionName}
                    onChange={(e) => updateDraftField('collectionName', e.target.value)}
                    onBlur={() => void flushAutoSave()}
                    placeholder="Ex. Star Trek Universe, John Wick, Fast & Furious..."
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="me-description" className="block text-xs font-medium text-[#9AA3B2]">
                    Description
                  </label>
                  <textarea
                    id="me-description"
                    rows={4}
                    value={draft.description}
                    onChange={(e) => updateDraftField('description', e.target.value)}
                    onBlur={() => void flushAutoSave()}
                    placeholder="Synopsis ou résumé du média..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                  />
                </div>
              </div>

              {/* Original Windows Source File Box (In-place rename without duplicates) */}
              <div className="pt-4 border-t border-white/[0.08] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#9AA3B2]">
                    Source Windows d’origine ({formatBytes(selectedMedia.sizeBytes)}) :
                  </span>
                  <code className="font-mono text-[#D1D5DB] break-all">
                    {selectedMedia.sourcePath || selectedMedia.filename}
                  </code>
                </div>

                {isLocalEditableFile && (
                  <div className="flex flex-wrap sm:flex-nowrap items-end gap-2">
                    <div className="flex-1 min-w-[200px] space-y-1">
                      <label htmlFor="me-filename" className="block text-[11px] text-[#9AA3B2]">
                        Nom du fichier d’origine sur le disque (renommage sans doublon)
                      </label>
                      <input
                        id="me-filename"
                        type="text"
                        value={filename}
                        onChange={(e) => setFilename(e.target.value)}
                        onBlur={() => {
                          if (filename.trim() && filename.trim() !== lastSavedFilename) {
                            void flushAutoSave(filename.trim());
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (filename.trim() && filename.trim() !== lastSavedFilename) {
                              void flushAutoSave(filename.trim());
                            }
                          }
                        }}
                        className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-[#090B10] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                      />
                    </div>
                    {filename.trim() !== lastSavedFilename && (
                      <button
                        type="button"
                        onClick={() => void flushAutoSave(filename.trim())}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl playon-btn-primary text-xs cursor-pointer shrink-0"
                      >
                        Renommer le fichier
                      </button>
                    )}
                  </div>
                )}

                {!selectedMedia.isSample && (
                  <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                    {!deleteConfirmOpen ? (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#171C28] border border-[#EF4444]/30 text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/15 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Supprimer ce média</span>
                      </button>
                    ) : (
                      <div className="w-full p-3.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-[#FCA5A5]">
                          Supprimer <strong>{selectedMedia.title}</strong> ?
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={deletingMedia}
                            onClick={() => void handleDeleteSelectedMedia(false)}
                            className="px-3 py-1.5 rounded-lg bg-[#171C28] border border-white/15 text-xs text-[#F4F5F7] cursor-pointer disabled:opacity-50"
                          >
                            Catalogue seul
                          </button>
                          {isLocalEditableFile && (
                            <button
                              type="button"
                              disabled={deletingMedia}
                              onClick={() => void handleDeleteSelectedMedia(true)}
                              className="px-3 py-1.5 rounded-lg bg-[#EF4444] text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                            >
                              Catalogue + disque
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmOpen(false)}
                            className="px-2.5 py-1.5 rounded-lg text-xs text-[#D1D5DB] cursor-pointer"
                          >
                            Annuler
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
