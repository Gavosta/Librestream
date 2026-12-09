import { useEffect, useState } from 'react';
import {
  Cast,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  HardDrive,
  Laptop,
  MonitorDown,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Tv,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type {
  ClientTarget,
  NetworkStatus,
  ReleaseArtifactInfo,
  UpdateAssetInfo,
  UpdateStatus,
} from '../types/media';
import { formatBytes } from '../utils/format';

interface DownloadsViewProps {
  network: NetworkStatus | null;
  isAdmin?: boolean;
  authToken?: string | null;
}

interface AppInstallSpec {
  target: ClientTarget;
  title: string;
  badge: string;
  platformMeta: string;
  installerName: string;
  summary: string;
  details: string[];
  commandHint: string;
  assetMatcher: RegExp;
  icon: typeof Laptop;
}

const HOST_APP_SPEC: AppInstallSpec = {
  target: 'windows-server',
  title: 'PlayOn Host Admin',
  badge: 'Serveur Principal',
  platformMeta: 'Windows 10 / 11 · Installateur .exe',
  installerName: 'PlayOn-Host-Admin-Setup.exe',
  summary:
    'À installer uniquement sur le PC Windows qui contient vos films, séries et musiques. Démarre le serveur, gère vos dossiers, les codes d’accès uniques, le transcodage CPU/GPU et le tunnel HTTPS automatique.',
  details: [
    'Console d’administration dédiée (/?mode=host) + contrôle des utilisateurs et appareils',
    'Installe automatiquement Node.js, FFmpeg (H.265, MKV, FLAC) et le pare-feu TCP 3000',
    'Tunnel HTTPS TLS 1.3 automatique sans ouvrir de port routeur ni VPN',
  ],
  commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Windows-Host.ps1',
  assetMatcher: /host-admin-setup.*\.exe$/i,
  icon: HardDrive,
};

const CLIENT_APP_SPECS: AppInstallSpec[] = [
  {
    target: 'windows',
    title: 'Windows Player',
    badge: 'PC Distant',
    platformMeta: 'Windows 10 / 11 · Setup .exe',
    installerName: 'PlayOn-Player-Setup.exe',
    summary:
      'Lecteur Windows léger pour regarder vos films, séries et musiques à distance via HTTPS sécurisé avec vos profils famille.',
    details: [
      'Interface lecteur dédiée (/?mode=client) sans réglages serveur',
      'Reprise de lecture, coffre hors-ligne chiffré et MÀJ auto',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Windows-Client.ps1',
    assetMatcher: /player-setup.*\.exe$/i,
    icon: Laptop,
  },
  {
    target: 'android-apk',
    title: 'Android Mobile',
    badge: 'Smartphone & Tablette',
    platformMeta: 'Android 7.0 – 15 · APK signé',
    installerName: 'PlayOn-Android-Mobile.apk',
    summary:
      'Application mobile Android prête à installer (ou PWA en 1 clic sur Chrome Android et Safari iOS) avec connexion LAN/HTTPS automatique.',
    details: [
      'Carrousels Films, Séries, Musique et téléchargement hors-ligne chiffré',
      'Bascule automatique entre réseau local Wi-Fi et tunnel HTTPS distant',
    ],
    commandHint: 'adb install -r PlayOn-Android-Mobile.apk',
    assetMatcher: /android-mobile\.apk$/i,
    icon: Smartphone,
  },
  {
    target: 'firestick',
    title: 'Fire TV & Android TV',
    badge: 'Télévision',
    platformMeta: 'Fire OS 6–8 · Android / Google TV · APK',
    installerName: 'PlayOn-FireStick-TV.apk',
    summary:
      'Interface TV 10 pieds pilotable à la télécommande (D-pad, Play/Pause, Avance rapide) avec bannière Leanback.',
    details: [
      'Compatible Fire TV Stick Lite, 4K, Cube, Android TV et Google TV',
      'Ouverture possible sans APK directement via Amazon Silk sur /?mode=tv',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Firestick-Windows.ps1',
    assetMatcher: /firestick-tv\.apk$/i,
    icon: Tv,
  },
];

const ADVANCED_MODULE_SPECS: AppInstallSpec[] = [
  {
    target: 'google-cast',
    title: 'Récepteur Google Cast CAF v3',
    badge: 'Intégré au serveur',
    platformMeta: 'Chromecast HD/4K · Google TV · Nest Hub',
    installerName: '/cast-receiver.html',
    summary:
      'Déjà intégré et servi directement par votre serveur PlayOn sur /cast-receiver.html avec support HTTP 206 Byte-Range.',
    details: [
      'Aucune installation requise sur Chromecast : diffusez depuis l’icône Cast',
      'Inclut le script Verify-Cast-Compatibility.ps1 si besoin de diagnostic',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Verify-Cast-Compatibility.ps1',
    assetMatcher: /^$/i,
    icon: Cast,
  },
  {
    target: 'docker-server',
    title: 'Reverse Proxy & Domaine personnel',
    badge: 'Optionnel',
    platformMeta: 'Caddy Zero-Log · Cloudflared YAML · WireGuard',
    installerName: 'Caddyfile & cloudflared-config.yml',
    summary:
      'Modèles de configuration prêts à l’emploi si vous préférez exposer PlayOn derrière votre propre nom de domaine ou VPN.',
    details: [
      'En-têtes stricts zéro-log (Referrer-Policy: no-referrer)',
      'Inutile si vous utilisez le tunnel HTTPS intégré au serveur Hôte',
    ],
    commandHint: 'caddy run --config Caddyfile',
    assetMatcher: /^$/i,
    icon: Server,
  },
];

export function DownloadsView({ network, isAdmin = false, authToken = null }: DownloadsViewProps) {
  const [endpointMode, setEndpointMode] = useState<'localhost' | 'lan' | 'external'>('lan');
  const [expandedTarget, setExpandedTarget] = useState<ClientTarget | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [releaseMap, setReleaseMap] = useState<Partial<Record<ClientTarget, ReleaseArtifactInfo>>>({});
  const [releaseVersion, setReleaseVersion] = useState('1.1.5');
  const [githubStatus, setGithubStatus] = useState<UpdateStatus | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [showIosGuide, setShowIosGuide] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const selectedUrl =
    endpointMode === 'localhost'
      ? network?.localhostUrl || 'http://localhost:3000'
      : endpointMode === 'external' && network?.externalUrl
        ? network.externalUrl
        : network?.lanUrls[0] || window.location.origin;

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      endpoint: endpointMode,
      origin: window.location.origin,
    });
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    Promise.all([
      fetch(`/api/releases?${params.toString()}`, { headers }).then((r) =>
        r.ok ? r.json() : null
      ),
      fetch('/api/updates/check').then((r) => (r.ok ? r.json() : null)),
    ])
      .then(
        ([relData, updData]: [
          { version?: string; releases?: ReleaseArtifactInfo[] } | null,
          UpdateStatus | null,
        ]) => {
          if (!active) return;
          if (relData?.version) setReleaseVersion(relData.version);
          if (relData?.releases) {
            const nextMap: Partial<Record<ClientTarget, ReleaseArtifactInfo>> = {};
            for (const rel of relData.releases) {
              nextMap[rel.target] = rel;
            }
            setReleaseMap(nextMap);
          }
          if (updData) {
            setGithubStatus(updData);
          }
        }
      )
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [endpointMode, network?.externalUrl, authToken, isAdmin]);

  const findGithubAsset = (spec: AppInstallSpec): UpdateAssetInfo | null => {
    const assets = githubStatus?.assets || [];
    return (
      assets.find((a) => /^PlayOn-/i.test(a.name) && spec.assetMatcher.test(a.name)) ||
      assets.find((a) => spec.assetMatcher.test(a.name)) ||
      null
    );
  };

  const buildLocalPackHref = (target: ClientTarget) => {
    const params = new URLSearchParams({
      endpoint: endpointMode,
      origin: window.location.origin,
    });
    return `/api/downloads/${target}?${params.toString()}`;
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    });
  };

  const renderPrimaryAction = (spec: AppInstallSpec) => {
    const ghAsset = findGithubAsset(spec);
    if (ghAsset) {
      return (
        <a
          href={ghAsset.downloadUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>
            Télécharger {ghAsset.name.endsWith('.apk') ? '.APK' : '.EXE'} ({formatBytes(ghAsset.size)})
          </span>
        </a>
      );
    }

    if (spec.target === 'google-cast') {
      return (
        <a
          href="/cast-receiver.html"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#171C28] border border-white/10 text-[#F4F5F7] text-xs font-semibold hover:border-[#FB923C] hover:text-[#FDBA74] transition-colors whitespace-nowrap shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>Ouvrir le récepteur Cast</span>
        </a>
      );
    }

    if (spec.target === 'docker-server') {
      return (
        <button
          type="button"
          onClick={async () => {
            const headers: Record<string, string> = {};
            if (authToken) headers.Authorization = `Bearer ${authToken}`;
            const res = await fetch(buildLocalPackHref(spec.target), { headers });
            if (!res.ok) return;
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'PlayOn-Reverse-Proxy-Config.zip';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#171C28] border border-white/10 text-[#F4F5F7] text-xs font-semibold hover:border-[#FB923C] hover:text-[#FDBA74] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Télécharger les modèles</span>
        </button>
      );
    }

    return (
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={githubStatus?.githubReleaseUrl || 'https://github.com/Gavosta/PlayOn/releases'}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>Release GitHub (.exe / .apk)</span>
        </a>
        <a
          href={buildLocalPackHref(spec.target)}
          download
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
          title="Télécharger l'assistant PowerShell / Gradle pré-configuré avec l'URL de ce serveur"
        >
          <span>Assistant local</span>
        </a>
      </div>
    );
  };

  const HostIcon = HOST_APP_SPEC.icon;
  const hostRel = releaseMap[HOST_APP_SPEC.target];
  const hostExpanded = expandedTarget === HOST_APP_SPEC.target;
  const hostGhAsset = findGithubAsset(HOST_APP_SPEC);

  return (
    <div className="space-y-8">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-mono text-[#FDBA74] tabular-nums">
            PlayOn v{releaseVersion} · 1 Hôte Windows + 3 Lecteurs Clients (.exe / .apk)
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-[#F4F5F7]">
            Applications &amp; Installateurs
          </h1>
          <p className="text-sm text-[#9AA3B2] leading-relaxed">
            Installez <strong className="text-[#F4F5F7]">Host Admin</strong> sur le PC qui héberge vos fichiers, puis installez le lecteur adapté sur chaque appareil (Windows, Android ou Fire TV).
          </p>
        </div>

        <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-3.5 space-y-2 shrink-0">
          <p className="text-xs text-[#9AA3B2]">Adresse serveur pour vos clients :</p>
          <div className="flex flex-wrap items-center gap-1 bg-[#090B10] p-1 rounded-lg border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setEndpointMode('localhost')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                endpointMode === 'localhost'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              Localhost
            </button>
            <button
              type="button"
              onClick={() => setEndpointMode('lan')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                endpointMode === 'lan'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              Réseau local (LAN)
            </button>
            <button
              type="button"
              onClick={() => setEndpointMode('external')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                endpointMode === 'external'
                  ? 'playon-btn-primary'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              Accès externe
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 max-w-xs">
            <p className="text-xs font-mono text-[#FDBA74] truncate">{selectedUrl}</p>
            <button
              type="button"
              onClick={() => copyText('selected-url', selectedUrl)}
              className="text-xs text-[#9AA3B2] hover:text-[#F4F5F7] shrink-0 cursor-pointer"
              title="Copier l'adresse"
            >
              {copiedKey === 'selected-url' ? (
                <Check className="w-3.5 h-3.5 text-[#22C55E]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Instant 1-click Web App / PWA Install */}
      {!isInstalled && (
        <section className="relative overflow-hidden bg-[#11151E] border border-[#FB923C]/30 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-20 -left-16 w-72 h-56 rounded-full opacity-35 blur-3xl"
            style={{
              background:
                'radial-gradient(circle, rgba(251,146,60,0.38) 0%, rgba(251,113,133,0.16) 55%, transparent 75%)',
            }}
          />
          <div className="relative flex items-start gap-3.5">
            <img
              src="/playon-icon.png"
              alt="PlayOn"
              className="w-11 h-11 rounded-xl border border-white/15 shrink-0 object-cover shadow-lg shadow-orange-500/15"
            />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                <MonitorDown className="w-4 h-4 text-[#FB923C]" />
                <span>Installation rapide sur écran d’accueil (Mobile, iOS &amp; PC · PWA)</span>
              </h2>
              <p className="text-xs text-[#9AA3B2]">
                Ajoute PlayOn et son icône directement sur votre écran d’accueil Chrome, Edge ou Safari iOS avec écran d’accueil animé et coffre hors-ligne chiffré.
              </p>
            </div>
          </div>

          <div className="relative flex flex-wrap items-center gap-3 shrink-0">
            {isInstallable ? (
              <button
                type="button"
                onClick={() => {
                  install().catch(() => {});
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Installer l’application</span>
              </button>
            ) : isIOS ? (
              <button
                type="button"
                onClick={() => setShowIosGuide(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs cursor-pointer"
              >
                <Smartphone className="w-4 h-4" />
                <span>Installer sur iPhone / iPad</span>
              </button>
            ) : (
              <span className="text-xs text-[#9AA3B2]">
                Utilisez Chrome/Edge ou choisissez un installateur ci-dessous.
              </span>
            )}
          </div>
        </section>
      )}

      {/* Section 1: Host Server Application (Single dedicated Windows app) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#9AA3B2]">
            1. Serveur Hôte (PC Windows principal)
          </h2>
          <span className="text-xs text-[#9AA3B2]">1 seule application serveur</span>
        </div>

        <article className="relative overflow-hidden bg-[#11151E] border border-[#FB923C]/30 rounded-2xl p-6 space-y-4">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full opacity-25 blur-3xl"
            style={{
              background:
                'radial-gradient(circle, rgba(253,224,71,0.3) 0%, rgba(251,146,60,0.18) 45%, transparent 72%)',
            }}
          />
          <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-start gap-4">
              <div className="p-3 rounded-xl bg-[#171C28] border border-white/[0.06] text-[#FB923C] shrink-0">
                <HostIcon className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-semibold text-[#F4F5F7]">{HOST_APP_SPEC.title}</h3>
                  <span className="px-2 py-0.5 rounded bg-[#FB923C]/15 text-[#FDBA74] text-[11px] font-mono">
                    {HOST_APP_SPEC.badge}
                  </span>
                </div>
                <p className="text-xs font-mono text-[#9AA3B2]">
                  {HOST_APP_SPEC.platformMeta} · {hostGhAsset?.name || HOST_APP_SPEC.installerName}
                </p>
                <p className="text-sm text-[#9AA3B2] max-w-3xl leading-relaxed">
                  {HOST_APP_SPEC.summary}
                </p>
              </div>
            </div>

            <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
              {renderPrimaryAction(HOST_APP_SPEC)}
              {hostGhAsset && (
                <a
                  href={buildLocalPackHref(HOST_APP_SPEC.target)}
                  download
                  className="text-[11px] text-[#9AA3B2] hover:text-[#FDBA74] underline"
                >
                  Télécharger les scripts locaux pré-configurés
                </a>
              )}
            </div>
          </div>

          <div className="relative pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setExpandedTarget(hostExpanded ? null : HOST_APP_SPEC.target)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
            >
              <span>{hostExpanded ? 'Masquer les détails' : 'Prérequis & contenu'}</span>
              {hostExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {hostRel && (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#9AA3B2]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" />
                <span>{hostRel.minRequirements}</span>
              </span>
            )}
          </div>

          {hostExpanded && (
            <div className="relative pt-2 space-y-3 text-xs text-[#D1D5DB]">
              <ul className="space-y-1">
                {HOST_APP_SPEC.details.map((line) => (
                  <li key={line}>· {line}</li>
                ))}
              </ul>
              <div className="p-3 rounded-lg bg-[#090B10] border border-white/[0.06] overflow-x-auto">
                <code className="font-mono text-[#FDBA74] whitespace-nowrap">
                  {HOST_APP_SPEC.commandHint}
                </code>
              </div>
            </div>
          )}
        </article>
      </section>

      {/* Section 2: Client Player Apps (3 clean platform apps) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#9AA3B2]">
            2. Lecteurs Clients (Pour regarder &amp; écouter)
          </h2>
          <span className="text-xs text-[#9AA3B2]">3 applications selon votre écran</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {CLIENT_APP_SPECS.map((spec) => {
            const Icon = spec.icon;
            const isExpanded = expandedTarget === spec.target;
            const rel = releaseMap[spec.target];
            const ghAsset = findGithubAsset(spec);
            const firestickTvUrl = `${selectedUrl}/?mode=tv`;

            return (
              <article
                key={spec.target}
                className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-white/15 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <span className="inline-block text-[11px] font-mono text-[#FDBA74]">
                        {spec.badge}
                      </span>
                      <h3 className="text-base font-semibold text-[#F4F5F7]">{spec.title}</h3>
                      <p className="text-xs text-[#9AA3B2]">{spec.platformMeta}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#171C28] border border-white/[0.06] text-[#FB923C] shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                  </div>

                  <p className="text-xs text-[#9AA3B2] leading-relaxed">{spec.summary}</p>

                  <p className="text-[11px] font-mono text-[#D1D5DB] truncate">
                    {ghAsset?.name || spec.installerName}
                  </p>

                  {spec.target === 'firestick' && (
                    <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#090B10] border border-white/[0.06] text-[11px]">
                      <span className="text-[#9AA3B2] truncate font-mono">{firestickTvUrl}</span>
                      <button
                        type="button"
                        onClick={() => copyText('firestick-url', firestickTvUrl)}
                        className="inline-flex items-center gap-1 text-[#FDBA74] shrink-0 cursor-pointer"
                      >
                        {copiedKey === 'firestick-url' ? (
                          <Check className="w-3 h-3 text-[#22C55E]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedKey === 'firestick-url' ? 'Copié' : 'URL TV'}</span>
                      </button>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="pt-3 border-t border-white/[0.08] space-y-2.5 text-xs">
                      {rel && (
                        <p className="text-[#9AA3B2]">Prérequis : {rel.minRequirements}</p>
                      )}
                      <ul className="space-y-1 text-[#D1D5DB]">
                        {spec.details.map((line) => (
                          <li key={line}>· {line}</li>
                        ))}
                      </ul>
                      <div className="p-2.5 rounded-lg bg-[#090B10] border border-white/[0.06] overflow-x-auto">
                        <code className="text-[11px] font-mono text-[#FDBA74] whitespace-nowrap">
                          {spec.commandHint}
                        </code>
                      </div>
                      {ghAsset && (
                        <a
                          href={buildLocalPackHref(spec.target)}
                          download
                          className="inline-block text-[11px] text-[#9AA3B2] hover:text-[#FDBA74] underline"
                        >
                          Assistant script local / projet source
                        </a>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedTarget(isExpanded ? null : spec.target)}
                    className="inline-flex items-center gap-1 text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    <span>{isExpanded ? 'Moins' : 'Détails'}</span>
                    {isExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {renderPrimaryAction(spec)}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Section 3: Collapsible Advanced Built-in Server Modules */}
      <section className="bg-[#11151E]/80 border border-white/[0.07] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-[#9AA3B2]" />
            <span className="text-xs font-medium text-[#D1D5DB]">
              {isAdmin
                ? 'Modules intégrés & options avancées (Google Cast CAF v3, Reverse Proxy Caddy/Cloudflared)'
                : 'Module intégré (Google Cast CAF v3)'}
            </span>
          </div>
          {showAdvanced ? (
            <ChevronUp className="w-4 h-4 text-[#9AA3B2]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#9AA3B2]" />
          )}
        </button>

        {showAdvanced && (
          <div className="px-5 pb-5 pt-2 border-t border-white/[0.06] grid grid-cols-1 md:grid-cols-2 gap-4">
            {ADVANCED_MODULE_SPECS.filter(
              (spec) => isAdmin || spec.target !== 'docker-server'
            ).map((spec) => {
              const Icon = spec.icon;
              return (
                <div
                  key={spec.target}
                  className="bg-[#090B10] border border-white/[0.06] rounded-xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
                        <Icon className="w-4 h-4 text-[#FB923C]" />
                        <span>{spec.title}</span>
                      </h4>
                      <span className="text-[11px] font-mono text-[#9AA3B2]">{spec.badge}</span>
                    </div>
                    <p className="text-xs text-[#9AA3B2] leading-relaxed">{spec.summary}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
                    <span className="text-[11px] font-mono text-[#9AA3B2] truncate">
                      {spec.installerName}
                    </span>
                    {renderPrimaryAction(spec)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Installer sur iPhone ou iPad"
        >
          <div className="w-full max-w-sm bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F4F5F7]">
                Installer sur iPhone / iPad
              </h3>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1.5 rounded-lg text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="text-sm text-[#9AA3B2] space-y-2 list-decimal list-inside">
              <li>Appuyez sur le bouton Partager dans la barre Safari.</li>
              <li>Faites défiler puis sélectionnez « Sur l’écran d’accueil ».</li>
              <li>Validez pour lancer PlayOn en plein écran.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2.5 rounded-xl playon-btn-primary text-sm cursor-pointer"
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
