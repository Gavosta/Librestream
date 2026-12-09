import { useEffect, useState } from 'react';
import {
  Apple,
  Cast,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  MonitorDown,
  Server,
  SlidersHorizontal,
  Smartphone,
  Tablet,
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

const CLIENT_APP_SPECS: AppInstallSpec[] = [
  {
    target: 'windows',
    title: 'Windows Player',
    badge: 'PC Client Distant',
    platformMeta: 'Windows 10 / 11 · Setup .exe (Client uniquement)',
    installerName: 'PlayOn-Player-Setup.exe',
    summary:
      'Lecteur Windows léger pour un autre PC distant (sans serveur) via HTTPS sécurisé avec vos profils famille.',
    details: [
      'À installer sur vos PC clients distants (/?mode=client) — pour le PC serveur utilisez PlayOn Host Admin',
      'Reprise de lecture, coffre hors-ligne chiffré et MÀJ auto',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Windows-Client.ps1',
    assetMatcher: /player-setup.*\.exe$/i,
    icon: Laptop,
  },
  {
    target: 'apple-macos',
    title: 'Apple Mac (iMac & MacBook)',
    badge: 'macOS Universal',
    platformMeta: 'macOS 12+ · Apple Silicon & Intel · .dmg',
    installerName: 'PlayOn-macOS-Player.dmg',
    summary:
      'Application macOS native WebKit sombre pour iMac et MacBook avec support AirPlay, Picture-in-Picture et connexion LAN/HTTPS.',
    details: [
      'Compatible M1 / M2 / M3 / M4 & Mac Intel avec icône Dock PlayOn',
      'Clic droit → Ouvrir au premier lancement (ou script local Install-PlayOn-Mac.command)',
    ],
    commandHint: 'chmod +x ./Install-PlayOn-Mac.command && ./Install-PlayOn-Mac.command',
    assetMatcher: /macos.*\.dmg$/i,
    icon: Apple,
  },
  {
    target: 'apple-ios',
    title: 'Apple iPhone & iPad',
    badge: 'iOS / iPadOS',
    platformMeta: 'iPhone & iPad · Profil .mobileconfig & Safari PWA',
    installerName: 'PlayOn-iPhone-iPad.mobileconfig',
    summary:
      'Installe PlayOn en plein écran sur l’écran d’accueil de votre iPhone ou iPad en 1 clic via profil Apple pré-configuré (sans App Store).',
    details: [
      'Ouvrez PlayOn dans Safari → Applications → Profil iOS (.mobileconfig) → Autoriser',
      'Puis Réglages → Profil téléchargé (ou Général → VPN et gestion de l’appareil) → Installer',
    ],
    commandHint: 'Safari obligatoire → Autoriser → Réglages → Profil téléchargé → Installer',
    assetMatcher: /^$/i,
    icon: Tablet,
  },
  {
    target: 'android-apk',
    title: 'Android Mobile',
    badge: 'Smartphone & Tablette',
    platformMeta: 'Android 7.0 – 15 · APK signé',
    installerName: 'PlayOn-Android-Mobile.apk',
    summary:
      'Application mobile Android prête à installer (ou PWA en 1 clic sur Chrome Android) avec connexion LAN/HTTPS automatique.',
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
  const [expandedTarget, setExpandedTarget] = useState<ClientTarget | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [releaseMap, setReleaseMap] = useState<Partial<Record<ClientTarget, ReleaseArtifactInfo>>>({});
  const [githubStatus, setGithubStatus] = useState<UpdateStatus | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [showIosGuide, setShowIosGuide] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const endpointMode: 'external' | 'lan' = network?.externalUrl ? 'external' : 'lan';
  const selectedUrl =
    network?.externalUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '') ||
    network?.lanUrls[0] ||
    '';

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

  const buildIosMobileConfigHref = () => {
    const params = new URLSearchParams({
      endpoint: endpointMode,
      origin: window.location.origin,
    });
    return `/api/downloads/apple-ios/mobileconfig?${params.toString()}`;
  };

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    });
  };

  const renderPrimaryAction = (spec: AppInstallSpec) => {
    if (spec.target === 'apple-ios') {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={buildIosMobileConfigHref()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Profil iOS (.mobileconfig)</span>
          </a>
          <button
            type="button"
            onClick={() => setShowIosGuide(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Guide Safari PWA</span>
          </button>
          <a
            href={buildLocalPackHref('apple-ios')}
            download
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            title="Télécharger l'archive contenant le profil .mobileconfig et le projet SwiftUI Xcode"
          >
            <span>Pack Xcode (.zip)</span>
          </a>
        </div>
      );
    }

    const ghAsset = findGithubAsset(spec);
    if (ghAsset) {
      const extLabel = ghAsset.name.endsWith('.apk')
        ? '.APK'
        : ghAsset.name.endsWith('.dmg')
          ? '.DMG'
          : '.EXE';
      return (
        <a
          href={`/api/updates/download-asset?name=${encodeURIComponent(ghAsset.name)}`}
          download={ghAsset.name}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>
            Télécharger {extLabel} ({formatBytes(ghAsset.size)})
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

    const releaseExtLabel =
      spec.target === 'apple-macos' ? 'Release GitHub (.dmg)' : 'Release GitHub (.exe / .apk)';

    return (
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={githubStatus?.githubReleaseUrl || 'https://github.com/Gavosta/PlayOn/releases'}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>{releaseExtLabel}</span>
        </a>
        <a
          href={buildLocalPackHref(spec.target)}
          download
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
          title="Télécharger l'assistant local pré-configuré avec l'URL de ce serveur"
        >
          <span>Assistant local</span>
        </a>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <section className="space-y-1 max-w-2xl">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F4F5F7]">
          Applications &amp; Installateurs
        </h1>
        <p className="text-xs sm:text-sm text-[#9AA3B2]">
          Installez PlayOn sur Windows, Apple (iMac, MacBook, iPhone, iPad), Android ou téléviseur.
        </p>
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

      {/* Admin-only Host Server Windows updater/installer banner */}
      {isAdmin && (() => {
        const hostGhAsset = (githubStatus?.assets || []).find((a) =>
          /host-admin-setup.*\.exe$/i.test(a.name)
        );
        return (
          <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-xl bg-[#171C28] border border-white/[0.06] text-[#FB923C] shrink-0">
                <Server className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[#F4F5F7]">
                  Serveur Hôte Windows · PlayOn Host Admin (Admin uniquement)
                </h2>
                <p className="text-xs text-[#9AA3B2]">
                  Installe ou met à jour PlayOn Host Admin sur le PC principal qui héberge vos médias (remplace la version précédente sans doublon et conserve vos données).
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hostGhAsset ? (
                <a
                  href={`/api/updates/download-asset?name=${encodeURIComponent(hostGhAsset.name)}`}
                  download={hostGhAsset.name}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span>Télécharger Host .EXE ({formatBytes(hostGhAsset.size)})</span>
                </a>
              ) : (
                <a
                  href={buildLocalPackHref('windows-server')}
                  download
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg playon-btn-primary text-xs whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span>Pack Serveur Hôte (.zip)</span>
                </a>
              )}
            </div>
          </section>
        );
      })()}

      {/* Client Player Apps */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#9AA3B2]">
            Lecteurs Clients (Pour regarder &amp; écouter)
          </h2>
          <span className="text-xs text-[#9AA3B2]">{CLIENT_APP_SPECS.length} plateformes</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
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
          <div className="w-full max-w-md bg-[#11151E] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl">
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

            <div className="space-y-3 text-xs sm:text-sm text-[#9AA3B2]">
              <div className="p-3 rounded-xl bg-[#090B10] border border-[#FB923C]/25 space-y-2">
                <p className="font-semibold text-[#FDBA74]">
                  Option A — Profil iOS (.mobileconfig, dans Safari uniquement)
                </p>
                <ol className="space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Ouvrez cette page dans <strong className="text-[#F4F5F7]">Safari</strong> (pas Chrome/Firefox), puis touchez{' '}
                    <a
                      href={buildIosMobileConfigHref()}
                      className="text-[#FB923C] underline font-medium"
                    >
                      Télécharger le profil .mobileconfig
                    </a>
                    .
                  </li>
                  <li>
                    Touchez <strong className="text-[#F4F5F7]">Autoriser</strong>, puis <strong className="text-[#F4F5F7]">Fermer</strong>.
                  </li>
                  <li>
                    Ouvrez l’app <strong className="text-[#F4F5F7]">Réglages</strong> de votre iPhone/iPad → touchez{' '}
                    <strong className="text-[#F4F5F7]">Profil téléchargé</strong> en haut (ou{' '}
                    <strong className="text-[#F4F5F7]">Général → VPN et gestion de l’appareil → PlayOn</strong>).
                  </li>
                  <li>
                    Touchez <strong className="text-[#F4F5F7]">Installer</strong>, entrez votre code iPhone/iPad si demandé, confirmez{' '}
                    <strong className="text-[#F4F5F7]">Installer</strong> puis <strong className="text-[#F4F5F7]">OK</strong>.
                  </li>
                </ol>
              </div>

              <div className="p-3 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5">
                <p className="font-semibold text-[#F4F5F7]">Option B — Ajout rapide Safari (sans Réglages)</p>
                <ol className="space-y-1 list-decimal list-inside leading-relaxed">
                  <li>Dans <strong className="text-[#F4F5F7]">Safari</strong>, appuyez sur le bouton <strong className="text-[#F4F5F7]">Partager</strong> (carré avec flèche vers le haut).</li>
                  <li>Faites défiler vers le bas puis touchez <strong className="text-[#F4F5F7]">Sur l’écran d’accueil</strong> → <strong className="text-[#F4F5F7]">Ajouter</strong>.</li>
                  <li>Lancez l’icône PlayOn ajoutée pour l’utiliser en plein écran.</li>
                </ol>
              </div>
            </div>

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
