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
  Smartphone,
  Tv,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { ClientTarget, NetworkStatus, ReleaseArtifactInfo } from '../types/media';
import { formatBytes } from '../utils/format';

interface DownloadsViewProps {
  network: NetworkStatus | null;
}

interface PackageCardSpec {
  target: ClientTarget;
  title: string;
  platformMeta: string;
  summary: string;
  contents: string[];
  commandHint: string;
  icon: typeof Laptop;
}

const PACKAGE_SPECS: PackageCardSpec[] = [
  {
    target: 'windows-server',
    title: 'App Windows #1 : LibreStream-Host-Admin (.exe)',
    platformMeta: 'Windows 10 / 11 · Uniquement pour Hôte & Administration Serveur',
    summary:
      'Application Windows dédiée exclusivement au PC hôte : démarre le serveur média, active le tunnel HTTPS sécurisé (TLS 1.3 sans Tailscale/WireGuard), gère vos dossiers, le transcodage CPU/GPU et les comptes.',
    contents: [
      'LibreStreamHostAdmin.cs + Build-Host-Admin-Exe.bat (compile LibreStream-Host-Admin.exe)',
      'LibreStream-Host-Setup.iss (génère LibreStream-Host-Admin-Setup-1.1.0.exe)',
      'Install-Windows-Host.bat (installe Node.js + FFmpeg + cloudflared + pare-feu TCP 3000)',
      'Interface admin isolée /?mode=host + MÀJ auto GitHub + SHA256SUMS.txt',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Windows-Host.ps1',
    icon: HardDrive,
  },
  {
    target: 'windows',
    title: 'App Windows #2 : LibreStream-Player (.exe)',
    platformMeta: 'Windows 10 / 11 · Lecteur Distant Séries, Films & Musique',
    summary:
      'Application installable sur n’importe quel PC Windows pour écouter vos séries, films et musiques à distance via HTTPS sécurisé (sans VPN), avec profils Famille, reprise Continuer à écouter et MÀJ auto.',
    contents: [
      'LibreStreamPlayer.cs + Build-Player-Exe.bat (compile LibreStream-Player.exe)',
      'LibreStream-Client-Setup.iss (génère LibreStream-Player-Setup-1.1.0.exe)',
      'Install-Windows-Client.bat (raccourcis Bureau + Menu Démarrer sans droits Admin)',
      'Lanceur lecteur distant /?mode=client + vérificateur MÀJ GitHub + SHA256SUMS.txt',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Windows-Client.ps1',
    icon: Laptop,
  },
  {
    target: 'android-apk',
    title: 'App Mobile : LibreStream Android (.apk)',
    platformMeta: 'Android 7.0 – 15 (API 24–35) · Lecteur Distant Mobile + PWA iOS',
    summary:
      'Application mobile Android APK prête à compiler via Gradle ou GitHub Actions : carousels Films/Séries/Musique (/?mode=client), connexion HTTPS sécurisée sans VPN, coffre hors-ligne et Cast.',
    contents: [
      'Projet Gradle complet (settings.gradle.kts, build.gradle.kts, wrapper)',
      'MainActivity.kt (connexion HTTPS distante /?mode=client, plein écran, upload)',
      '.github/workflows/build-android-release.yml & Build-And-Install-Android.ps1',
      'network_security_config.xml & SHA256SUMS.txt',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Build-And-Install-Android.ps1',
    icon: Smartphone,
  },
  {
    target: 'firestick',
    title: 'Release Amazon Fire TV Stick & Android TV',
    platformMeta: 'Fire OS 6 / 7 / 8 · APK Leanback + Sideload ADB Windows',
    summary:
      'Release TV dédiée avec bannière Leanback 320×180, navigation télécommande D-pad, touches Play/Pause/Avance rapide et assistant PowerShell Windows pour installer sans fil via ADB.',
    contents: [
      'TvMainActivity.kt + bannière Android TV (tv_banner.xml)',
      'network_security_config.xml compatible IP locale 192.168.x.x',
      'Install-Firestick-Windows.ps1 (télécharge ADB & pousse sur le Firestick)',
      '.github/workflows/build-firetv-release.yml & SHA256SUMS.txt',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Install-Firestick-Windows.ps1',
    icon: Tv,
  },
  {
    target: 'google-cast',
    title: 'Release Récepteur Google Cast CAF v3',
    platformMeta: 'Chromecast HD / 4K / Ultra · Google TV · Nest Hub',
    summary:
      'Récepteur CAF v3 déjà hébergé en direct par votre serveur (/cast-receiver.html) et prêt à être packagé avec support HTTP 206 Byte-Range, tickets temporaires et outil de vérification Windows.',
    contents: [
      'cast-receiver.html (CAF v3 zéro-télémétrie, thème ambre)',
      'cast-sender-config.json (MIME vidéo/audio & en-têtes CORS)',
      'Verify-Cast-Compatibility.ps1 (test HTTP 206 & connectivité)',
      'RELEASE-NOTES.md & SHA256SUMS.txt',
    ],
    commandHint: 'powershell -ExecutionPolicy Bypass -File .\\Verify-Cast-Compatibility.ps1',
    icon: Cast,
  },
  {
    target: 'docker-server',
    title: 'Release Accès Externe Avancé',
    platformMeta: 'Cloudflared YAML · Caddy Zero-Log · WireGuard',
    summary:
      'Pour les déploiements sur nom de domaine personnel ou VPN privé : configurations Caddy sans journaux d’accès, cloudflared YAML et WireGuard prêtes à l’emploi.',
    contents: [
      'cloudflared-config.yml & Caddyfile (logs désactivés)',
      'wireguard-remote.conf (tunnel chiffré privé)',
      'server-config.json & SHA256SUMS.txt',
    ],
    commandHint: 'caddy run --config Caddyfile',
    icon: Server,
  },
];

export function DownloadsView({ network }: DownloadsViewProps) {
  const [endpointMode, setEndpointMode] = useState<'localhost' | 'lan' | 'external'>('lan');
  const [expandedTarget, setExpandedTarget] = useState<ClientTarget | null>('windows-server');
  const [releaseMap, setReleaseMap] = useState<Partial<Record<ClientTarget, ReleaseArtifactInfo>>>({});
  const [releaseVersion, setReleaseVersion] = useState('1.1.0');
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
    fetch(`/api/releases?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: string; releases?: ReleaseArtifactInfo[] } | null) => {
        if (!active || !data?.releases) return;
        if (data.version) setReleaseVersion(data.version);
        const nextMap: Partial<Record<ClientTarget, ReleaseArtifactInfo>> = {};
        for (const rel of data.releases) {
          nextMap[rel.target] = rel;
        }
        setReleaseMap(nextMap);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [endpointMode, network?.externalUrl]);

  const buildDownloadHref = (target: ClientTarget) => {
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

  return (
    <div className="space-y-8">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-mono text-[#E5A93C]">
            Release v{releaseVersion} · Checksums SHA-256 vérifiés
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-[#F4F5F7]">
            Releases &amp; Installateurs Multi-Plateformes
          </h1>
          <p className="text-sm text-[#9AA3B2] leading-relaxed">
            Chaque release est générée sur mesure avec l’adresse de votre serveur Windows et des scripts d’installation compatibles Mobile, Windows, Amazon Fire TV Stick et Google Cast.
          </p>
        </div>

        <div className="bg-[#12161F] border border-white/[0.08] rounded-xl p-3 space-y-2 shrink-0">
          <p className="text-xs text-[#9AA3B2]">Adresse intégrée dans les releases :</p>
          <div className="flex flex-wrap items-center gap-1 bg-[#0B0D12] p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setEndpointMode('localhost')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                endpointMode === 'localhost'
                  ? 'bg-[#E5A93C] text-[#0B0D12]'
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
                  ? 'bg-[#E5A93C] text-[#0B0D12]'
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
                  ? 'bg-[#E5A93C] text-[#0B0D12]'
                  : 'text-[#9AA3B2] hover:text-[#F4F5F7]'
              }`}
            >
              Accès externe
            </button>
          </div>
          <p className="text-xs font-mono text-[#E5A93C] truncate max-w-xs">{selectedUrl}</p>
        </div>
      </section>

      {/* Direct 1-click PWA App Install for Mobile & Windows browsers */}
      {!isInstalled && (
        <section className="bg-[#12161F] border border-[#E5A93C]/25 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#F4F5F7] flex items-center gap-2">
              <MonitorDown className="w-4 h-4 text-[#E5A93C]" />
              <span>Installation instantanée sur cet appareil (Windows / Android / iOS)</span>
            </h2>
            <p className="text-xs text-[#9AA3B2]">
              Installe LibreStream comme application autonome sans compilation, avec coffre hors-ligne chiffré et icône sur votre écran d’accueil.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {isInstallable ? (
              <button
                type="button"
                onClick={() => {
                  install().catch(() => {});
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Installer l’application</span>
              </button>
            ) : isIOS ? (
              <button
                type="button"
                onClick={() => setShowIosGuide(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] transition-colors cursor-pointer"
              >
                <Smartphone className="w-4 h-4" />
                <span>Installer sur iPhone / iPad</span>
              </button>
            ) : (
              <span className="text-xs text-[#9AA3B2]">
                Utilisez Chrome ou Edge pour l’installation directe, ou téléchargez une archive ci-dessous.
              </span>
            )}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {PACKAGE_SPECS.map((spec) => {
          const Icon = spec.icon;
          const isExpanded = expandedTarget === spec.target;
          const rel = releaseMap[spec.target];
          const firestickTvUrl = `${selectedUrl}/?mode=tv`;

          return (
            <article
              key={spec.target}
              className="bg-[#12161F] border border-white/[0.08] rounded-xl p-6 flex flex-col justify-between gap-5"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs text-[#9AA3B2]">
                      v{rel?.version || releaseVersion} · {spec.platformMeta}
                    </p>
                    <h2 className="text-lg font-semibold text-[#F4F5F7]">{spec.title}</h2>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#181D29] text-[#E5A93C] shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                </div>

                <p className="text-sm text-[#9AA3B2] leading-relaxed">{spec.summary}</p>

                {rel && (
                  <div className="text-xs text-[#D1D5DB] flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{rel.installFormat}</span>
                    <span className="text-[#9AA3B2]">·</span>
                    <span className="font-mono">{formatBytes(rel.sizeBytes)}</span>
                    <span className="text-[#9AA3B2]">·</span>
                    <button
                      type="button"
                      onClick={() => copyText(`sha-${spec.target}`, rel.sha256)}
                      className="inline-flex items-center gap-1 font-mono text-[#9AA3B2] hover:text-[#E5A93C] cursor-pointer"
                      title={`SHA-256 : ${rel.sha256}`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" />
                      <span>
                        {copiedKey === `sha-${spec.target}`
                          ? 'SHA-256 copié'
                          : `SHA-256 ${rel.sha256.slice(0, 10)}…`}
                      </span>
                    </button>
                  </div>
                )}

                {isExpanded && (
                  <div className="pt-3 border-t border-white/[0.08] space-y-3">
                    {rel && (
                      <div className="space-y-1 text-xs text-[#9AA3B2]">
                        <p className="text-[#F4F5F7] font-medium">
                          Prérequis : {rel.minRequirements}
                        </p>
                        {rel.compatibilityNotes.map((note) => (
                          <p key={note}>· {note}</p>
                        ))}
                      </div>
                    )}

                    <ul className="space-y-1 text-xs text-[#D1D5DB]">
                      {spec.contents.map((line) => (
                        <li key={line}>· {line}</li>
                      ))}
                    </ul>

                    {spec.target === 'firestick' && (
                      <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#0B0D12] border border-white/[0.06] text-xs">
                        <span className="text-[#9AA3B2] truncate">
                          URL Amazon Silk / Downloader :{' '}
                          <span className="font-mono text-[#F4F5F7]">{firestickTvUrl}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText('firestick-url', firestickTvUrl)}
                          className="inline-flex items-center gap-1 text-[#E5A93C] shrink-0 cursor-pointer"
                        >
                          {copiedKey === 'firestick-url' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedKey === 'firestick-url' ? 'Copié' : 'Copier'}</span>
                        </button>
                      </div>
                    )}

                    {spec.target === 'google-cast' && (
                      <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#0B0D12] border border-white/[0.06] text-xs">
                        <span className="text-[#9AA3B2] truncate">
                          Récepteur CAF v3 actif :{' '}
                          <span className="font-mono text-[#F4F5F7]">/cast-receiver.html</span>
                        </span>
                        <a
                          href="/cast-receiver.html"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#E5A93C] hover:underline shrink-0"
                        >
                          <span>Tester</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}

                    <div className="p-3 rounded-lg bg-[#0B0D12] border border-white/[0.06] overflow-x-auto">
                      <code className="text-xs font-mono text-[#E5A93C] whitespace-nowrap">
                        {spec.commandHint}
                      </code>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setExpandedTarget(isExpanded ? null : spec.target)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer"
                >
                  <span>
                    {isExpanded ? 'Masquer compatibilité & contenu' : 'Compatibilité & contenu'}
                  </span>
                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>

                <a
                  href={buildDownloadHref(spec.target)}
                  download
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-xs font-semibold hover:bg-[#F0B952] transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span>Télécharger Release v{rel?.version || releaseVersion}</span>
                </a>
              </div>
            </article>
          );
        })}
      </div>

      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Installer sur iPhone ou iPad"
        >
          <div className="w-full max-w-sm bg-[#12161F] border border-white/10 rounded-xl p-6 space-y-4">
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
              <li>Validez pour lancer LibreStream en plein écran.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2.5 rounded-lg bg-[#E5A93C] text-[#0B0D12] text-sm font-semibold cursor-pointer"
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
