import { useEffect, useState, type FormEvent } from 'react';
import { Film, Globe, Image as ImageIcon, Search, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { MediaCategory, MediaItem, PrivacyVisibility } from '../types/media';
import { getFastCoverUrl } from '../utils/format';

interface EditMediaModalProps {
  media: MediaItem | null;
  catalog: MediaItem[];
  authToken: string | null;
  onClose: () => void;
  onSaved: (updated: MediaItem) => void;
}

interface MetadataCandidate {
  id: string;
  source: string;
  title: string;
  year?: number;
  releaseDate?: string;
  category?: MediaCategory;
  genre?: string;
  collectionName?: string;
  description?: string;
  posterUrl?: string;
  backdropUrl?: string;
  seriesName?: string;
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

export function EditMediaModal({
  media,
  catalog,
  authToken,
  onClose,
  onSaved,
}: EditMediaModalProps) {
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<MediaCategory>('Film');
  const [genre, setGenre] = useState('');
  const [year, setYear] = useState(2026);
  const [durationMinutes, setDurationMinutes] = useState('');
  const [releaseDate, setReleaseDate] = useState('');
  const [visibility, setVisibility] = useState<PrivacyVisibility>('external');
  const [seriesName, setSeriesName] = useState('');
  const [collectionName, setCollectionName] = useState('');
  const [seasonNumber, setSeasonNumber] = useState('');
  const [episodeNumber, setEpisodeNumber] = useState('');
  const [artistName, setArtistName] = useState('');
  const [actorsText, setActorsText] = useState('');
  const [trailerMediaId, setTrailerMediaId] = useState('');

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupSource, setLookupSource] = useState<
    'auto' | 'tmdb' | 'imdb' | 'itunes' | 'tvmaze' | 'anilist' | 'deezer' | 'wikipedia'
  >('auto');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [applyingCandidateId, setApplyingCandidateId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<MetadataCandidate[]>([]);
  const [lookupSearched, setLookupSearched] = useState(false);

  const [saving, setSaving] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingBackdrop, setUploadingBackdrop] = useState(false);
  const [uploadingTrailer, setUploadingTrailer] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!media) return;
    setTitle(media.title);
    setSubtitle(media.subtitle);
    setDescription(media.description);
    setCategory(media.category);
    setGenre(media.genre || '');
    setYear(media.year);
    setDurationMinutes(media.durationSec > 0 ? String(Math.round(media.durationSec / 60)) : '');
    setReleaseDate(media.releaseDate || '');
    setVisibility(media.visibility);
    setSeriesName(media.seriesName || '');
    setCollectionName(media.collectionName || '');
    setSeasonNumber(media.seasonNumber ? String(media.seasonNumber) : '');
    setEpisodeNumber(media.episodeNumber ? String(media.episodeNumber) : '');
    setArtistName(media.artistName || '');
    setActorsText(media.actors?.join(', ') || '');
    setTrailerMediaId(media.trailerMediaId || '');
    setLookupQuery(media.seriesName || media.title);
    setCandidates([]);
    setLookupSearched(false);
    setFeedback('');
    setError('');
  }, [media]);

  if (!media) return null;

  const handleLookupMetadata = async () => {
    const q = lookupQuery.trim() || title.trim();
    if (!q) return;
    setLookupBusy(true);
    setError('');
    setLookupSearched(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const params = new URLSearchParams({
        q,
        category,
        year: String(year || ''),
        source: lookupSource,
      });
      const res = await fetch(`/api/metadata/search?${params.toString()}`, { headers });
      const data = (await res.json()) as {
        results?: MetadataCandidate[];
        candidates?: MetadataCandidate[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Recherche TMDB / IMDb / iTunes indisponible.');
        setCandidates([]);
        return;
      }
      setCandidates(data.results || data.candidates || []);
    } catch {
      setError('Impossible de contacter les bases TMDB / IMDb / iTunes / TVMaze.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleApplyCandidate = async (candidate: MetadataCandidate) => {
    setApplyingCandidateId(candidate.id);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(`/api/media/${encodeURIComponent(media.id)}/enrich`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ candidate, preserveTitle: false }),
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Impossible d’appliquer cette fiche.');
        return;
      }
      onSaved(data.item);
      setTitle(data.item.title);
      setYear(data.item.year);
      setDurationMinutes(
        data.item.durationSec > 0 ? String(Math.round(data.item.durationSec / 60)) : ''
      );
      setReleaseDate(data.item.releaseDate || '');
      setCategory(data.item.category);
      setGenre(data.item.genre || '');
      setCollectionName(data.item.collectionName || '');
      setDescription(data.item.description);
      setSeriesName(data.item.seriesName || '');
      setActorsText(data.item.actors?.join(', ') || '');
      setFeedback(`Jaquette, bannière et métadonnées importées depuis ${candidate.source}.`);
    } catch {
      setError('Erreur réseau lors de l’application de la fiche.');
    } finally {
      setApplyingCandidateId(null);
    }
  };

  const handleSaveMetadata = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`/api/media/${encodeURIComponent(media.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          title,
          subtitle,
          description,
          category,
          genre: genre.trim(),
          year: Number(year),
          durationSec: durationMinutes.trim() ? Number(durationMinutes) * 60 : 0,
          releaseDate: releaseDate.trim(),
          visibility,
          seriesName,
          collectionName: collectionName.trim(),
          seasonNumber: seasonNumber ? Number(seasonNumber) : null,
          episodeNumber: episodeNumber ? Number(episodeNumber) : null,
          artistName,
          actors: actorsText
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean),
          trailerMediaId,
        }),
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Impossible d’enregistrer les modifications.');
        return;
      }
      onSaved(data.item);
      onClose();
    } catch {
      setError('Erreur réseau lors de la mise à jour.');
    } finally {
      setSaving(false);
    }
  };

  const handleCoverUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingCover(true);
    setError('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Cover-Filename': encodeURIComponent(file.name),
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`/api/media/${encodeURIComponent(media.id)}/cover`, {
        method: 'POST',
        headers,
        body: file,
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Échec de l’import de la jaquette.');
        return;
      }
      onSaved(data.item);
      setFeedback('Cover art mis à jour (fichier média d’origine intact).');
    } catch {
      setError('Erreur lors de l’envoi de l’image.');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleBackdropUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingBackdrop(true);
    setError('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Backdrop-Filename': encodeURIComponent(file.name),
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`/api/media/${encodeURIComponent(media.id)}/backdrop`, {
        method: 'POST',
        headers,
        body: file,
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Échec de l’import de la bannière.');
        return;
      }
      onSaved(data.item);
      setFeedback('Bannière 16:9 mise à jour (fichier média d’origine intact).');
    } catch {
      setError('Erreur lors de l’envoi de la bannière.');
    } finally {
      setUploadingBackdrop(false);
    }
  };

  const handleTrailerUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingTrailer(true);
    setError('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Trailer-Filename': encodeURIComponent(file.name),
      };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`/api/media/${encodeURIComponent(media.id)}/trailer`, {
        method: 'POST',
        headers,
        body: file,
      });
      const data = (await res.json()) as { item?: MediaItem; error?: string };
      if (!res.ok || !data.item) {
        setError(data.error || 'Échec de l’import de la bande-annonce.');
        return;
      }
      onSaved(data.item);
      setFeedback('Bande-annonce associée sans toucher au fichier source.');
    } catch {
      setError('Erreur lors de l’envoi de la bande-annonce.');
    } finally {
      setUploadingTrailer(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Modifier les informations de ${media.title}`}
    >
      <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto playon-scroll bg-[#11151E] border border-white/10 rounded-2xl my-auto shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
          <div>
            <h2 className="text-lg font-semibold text-[#F4F5F7]">Modifier la fiche média</h2>
            <p className="text-xs text-[#9AA3B2] flex items-center gap-1.5 mt-0.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E]" />
              <span>Édition non destructive : le fichier source sur le serveur reste intact.</span>
            </p>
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

        <form
          onSubmit={handleSaveMetadata}
          className="p-6 space-y-5 max-h-[82vh] overflow-y-auto playon-scroll"
        >
          {/* Bases publiques ouvertes sans clé + TMDB optionnel */}
          <div className="p-4 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#F4F5F7] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#FB923C]" />
                <span>
                  Récupération Cover Art &amp; Infos (IMDb, TVMaze, iTunes, AniList, Deezer, Wikipedia)
                </span>
              </p>
              {media.metadataSource && (
                <span className="text-[11px] font-mono text-[#22C55E]">
                  Source : {media.metadataSource}
                </span>
              )}
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <div className="relative flex-1 min-w-[170px]">
                <Search className="w-3.5 h-3.5 text-[#9AA3B2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                  placeholder="Titre du film, série ou documentaire..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <select
                value={lookupSource}
                onChange={(e) =>
                  setLookupSource(
                    e.target.value as
                      | 'auto'
                      | 'tmdb'
                      | 'imdb'
                      | 'itunes'
                      | 'tvmaze'
                      | 'anilist'
                      | 'deezer'
                      | 'wikipedia'
                  )
                }
                aria-label="Base de métadonnées"
                className="px-2.5 py-2 rounded-lg bg-[#11151E] border border-white/10 text-xs text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
              >
                <option value="auto">Toutes les bases</option>
                <option value="imdb">IMDb (ouvert)</option>
                <option value="tvmaze">TVMaze (ouvert)</option>
                <option value="itunes">iTunes (ouvert)</option>
                <option value="anilist">AniList (ouvert)</option>
                <option value="deezer">Deezer (ouvert)</option>
                <option value="wikipedia">Wikipedia / Wikidata (ouvert)</option>
                <option value="tmdb">TMDB (clé perso)</option>
              </select>
              <button
                type="button"
                disabled={lookupBusy}
                onClick={handleLookupMetadata}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{lookupBusy ? 'Recherche...' : 'Rechercher'}</span>
              </button>
            </div>

            {candidates.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto playon-scroll pt-1">
                {candidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    disabled={applyingCandidateId !== null}
                    onClick={() => handleApplyCandidate(cand)}
                    className="flex items-start gap-2.5 p-2 rounded-xl bg-[#11151E] border border-white/10 hover:border-[#FB923C] text-left transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <div className="w-11 h-16 rounded-md bg-[#171C28] overflow-hidden shrink-0 flex items-center justify-center">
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
                      {cand.description && (
                        <p className="text-[11px] text-[#9AA3B2] line-clamp-2 leading-snug">
                          {cand.description}
                        </p>
                      )}
                      <span className="inline-block text-[10px] font-semibold text-[#22C55E] pt-0.5">
                        {applyingCandidateId === cand.id ? 'Application...' : 'Appliquer'}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {lookupSearched && !lookupBusy && candidates.length === 0 && (
              <p className="text-xs text-[#9AA3B2]">
                Aucun résultat trouvé sur TMDB / IMDb / iTunes / TVMaze pour « {lookupQuery} ». Vous pouvez saisir les informations et importer vos images manuellement ci-dessous.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-title" className="block text-xs font-medium text-[#9AA3B2]">
                Titre
              </label>
              <input
                id="edit-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="edit-year" className="block text-xs font-medium text-[#9AA3B2]">
                Année
              </label>
              <input
                id="edit-year"
                type="number"
                min={1900}
                max={2100}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-duration" className="block text-xs font-medium text-[#9AA3B2]">
                Durée (minutes)
              </label>
              <input
                id="edit-duration"
                type="number"
                min={0}
                max={43200}
                step={1}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                placeholder="Ex. 101"
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
              <p className="text-[10px] text-[#7C8798]">Laissez vide pour redétecter la durée.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-category" className="block text-xs font-medium text-[#9AA3B2]">
                Catégorie
              </label>
              <select
                id="edit-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as MediaCategory)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="edit-release-date" className="block text-xs font-medium text-[#9AA3B2]">
                Date de sortie (optionnel)
              </label>
              <input
                id="edit-release-date"
                type="date"
                value={releaseDate}
                onChange={(e) => setReleaseDate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-vis" className="block text-xs font-medium text-[#9AA3B2]">
              Accès réseau
            </label>
            <select
              id="edit-vis"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PrivacyVisibility)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            >
              <option value="localhost">Localhost uniquement</option>
              <option value="lan">Réseau local (LAN / TV)</option>
              <option value="external">Local + Accès externe</option>
            </select>
          </div>

          {category === 'Séries' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg bg-[#090B10]/70 border border-white/[0.06]">
              <div className="space-y-1">
                <label htmlFor="edit-series" className="block text-xs text-[#9AA3B2]">
                  Nom de la série
                </label>
                <input
                  id="edit-series"
                  type="text"
                  value={seriesName}
                  onChange={(e) => setSeriesName(e.target.value)}
                  placeholder="Ex. Chroniques"
                  className="w-full px-3 py-1.5 rounded bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="edit-season" className="block text-xs text-[#9AA3B2]">
                  Saison
                </label>
                <input
                  id="edit-season"
                  type="number"
                  min={1}
                  value={seasonNumber}
                  onChange={(e) => setSeasonNumber(e.target.value)}
                  className="w-full px-3 py-1.5 rounded bg-[#090B10] border border-white/10 text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="edit-ep" className="block text-xs text-[#9AA3B2]">
                  Épisode
                </label>
                <input
                  id="edit-ep"
                  type="number"
                  min={1}
                  value={episodeNumber}
                  onChange={(e) => setEpisodeNumber(e.target.value)}
                  className="w-full px-3 py-1.5 rounded bg-[#090B10] border border-white/10 text-xs font-mono tabular-nums text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
                />
              </div>
            </div>
          )}

          {(category === 'Musique' || category === 'Podcast') && (
            <div className="space-y-1.5">
              <label htmlFor="edit-artist" className="block text-xs font-medium text-[#9AA3B2]">
                Artiste / Auteur
              </label>
              <input
                id="edit-artist"
                type="text"
                value={artistName}
                onChange={(e) => setArtistName(e.target.value)}
                placeholder="Nom de l'artiste ou du studio"
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="edit-actors" className="block text-xs font-medium text-[#9AA3B2]">
              Acteurs / Distribution (séparés par des virgules)
            </label>
            <input
              id="edit-actors"
              type="text"
              value={actorsText}
              onChange={(e) => setActorsText(e.target.value)}
              placeholder="ex. Leonardo DiCaprio, Marion Cotillard, Tom Hardy"
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="edit-collection" className="block text-xs font-medium text-[#9AA3B2]">
                Collection / Saga (regroupement optionnel)
              </label>
              <input
                id="edit-collection"
                type="text"
                value={collectionName}
                onChange={(e) => setCollectionName(e.target.value)}
                placeholder="ex. Star Trek Universe, John Wick"
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="edit-sub" className="block text-xs font-medium text-[#9AA3B2]">
                Sous-titre / Mention courte
              </label>
              <input
                id="edit-sub"
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-desc" className="block text-xs font-medium text-[#9AA3B2]">
              Description / Synopsis
            </label>
            <textarea
              id="edit-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-sm text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
            />
          </div>

          {/* Cover Art, Banner & Trailer Controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-white/[0.08]">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#9AA3B2]">Cover Art (Affiche)</p>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-16 rounded bg-[#090B10] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                    {media.posterUrl ? (
                      <img
                        src={getFastCoverUrl(media.posterUrl, 'thumb')}
                        alt={media.title}
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-[#6B7280]" />
                    )}
                  </div>
                  <label className="px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => handleCoverUpload(e.target.files?.[0] || null)}
                    />
                    {uploadingCover ? 'Envoi...' : 'Importer cover art'}
                  </label>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#9AA3B2]">Bannière (16:9)</p>
                <div className="flex items-center gap-3">
                  <div className="w-24 h-14 rounded bg-[#090B10] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                    {media.backdropUrl || media.posterUrl ? (
                      <img
                        src={getFastCoverUrl(media.backdropUrl || media.posterUrl, 'thumb')}
                        alt={media.title}
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-[#6B7280]" />
                    )}
                  </div>
                  <label className="px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer">
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => handleBackdropUpload(e.target.files?.[0] || null)}
                    />
                    {uploadingBackdrop ? 'Envoi...' : 'Importer bannière'}
                  </label>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#9AA3B2]">Bande-annonce (Trailer)</p>
              <div className="flex flex-col gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#F4F5F7] hover:border-[#FB923C] cursor-pointer w-fit">
                  <Film className="w-3.5 h-3.5 text-[#FB923C]" />
                  <input
                    type="file"
                    accept=".mp4,.webm,.mov,.m4v,video/*"
                    className="sr-only"
                    onChange={(e) => handleTrailerUpload(e.target.files?.[0] || null)}
                  />
                  <span>
                    {uploadingTrailer ? 'Import vidéo...' : 'Importer un fichier bande-annonce'}
                  </span>
                </label>

                <select
                  value={trailerMediaId}
                  onChange={(e) => setTrailerMediaId(e.target.value)}
                  aria-label="Ou lier un média existant comme bande-annonce"
                  className="w-full px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#D1D5DB] focus:outline-none focus:border-[#FB923C]"
                >
                  <option value="">— Ou choisir un clip de la bibliothèque —</option>
                  {catalog
                    .filter((item) => item.id !== media.id && item.mediaKind === 'video')
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          </div>

          {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
          {error && <p className="text-xs text-[#EF4444]">{error}</p>}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg playon-btn-primary text-sm cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Enregistrement...' : 'Enregistrer les métadonnées'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
