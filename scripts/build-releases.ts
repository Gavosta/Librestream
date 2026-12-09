import fs from 'node:fs';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { buildPackageDetails, RELEASE_VERSION } from '../server/packages.ts';
import type { ClientTarget } from '../src/types/media.ts';

const ROOT_DIR = process.cwd();
const RELEASES_DIR = path.resolve(ROOT_DIR, 'releases', `v${RELEASE_VERSION}`);
const EXTRACT_DIR = path.resolve(ROOT_DIR, 'build', 'release-sources');
const shouldExtractSources = process.argv.includes('--extract-sources');
const writeZips = process.argv.includes('--with-zips') && !process.argv.includes('--no-zips');

const SOURCE_TARGETS: ClientTarget[] = [
  'windows-server',
  'windows',
  'android-apk',
  'firestick',
];

fs.mkdirSync(RELEASES_DIR, { recursive: true });
if (shouldExtractSources) {
  fs.mkdirSync(EXTRACT_DIR, { recursive: true });
}

// Clean up legacy .zip archives from the releases directory unless --with-zips is explicitly set
if (!writeZips) {
  for (const existing of fs.readdirSync(RELEASES_DIR)) {
    if (existing.toLowerCase().endsWith('.zip')) {
      fs.unlinkSync(path.join(RELEASES_DIR, existing));
    }
  }
}

for (const target of SOURCE_TARGETS) {
  const pkg = buildPackageDetails({
    target,
    serverUrl: 'http://localhost:3000',
    lanUrl: 'http://localhost:3000',
    externalUrl: '',
    serverName: 'PlayOn',
    hostFolders: [],
  });

  if (writeZips) {
    fs.writeFileSync(path.join(RELEASES_DIR, pkg.filename), pkg.buffer);
  }

  if (shouldExtractSources) {
    const targetExtractRoot = path.join(EXTRACT_DIR, target);
    fs.mkdirSync(targetExtractRoot, { recursive: true });
    for (const entry of pkg.entries) {
      // Strip the top-level rootFolder prefix so gradlew / iscc run directly inside targetExtractRoot
      const rel = entry.name.startsWith(`${pkg.rootFolder}/`)
        ? entry.name.slice(pkg.rootFolder.length + 1)
        : entry.name;
      const outPath = path.resolve(targetExtractRoot, rel);
      if (!outPath.startsWith(targetExtractRoot + path.sep)) continue;
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, entry.content, 'utf8');
    }

    const publicDir = path.resolve(ROOT_DIR, 'public');
    const faviconSrc = path.join(publicDir, 'favicon.ico');
    const appIconSrc = path.join(publicDir, 'pwa-512x512.png');
    const tvBannerSrc = path.join(publicDir, 'playon-tv-banner.png');

    if ((target === 'windows-server' || target === 'windows') && fs.existsSync(faviconSrc)) {
      fs.copyFileSync(faviconSrc, path.join(targetExtractRoot, 'playon.ico'));
    }

    if (target === 'windows-server') {
      await esbuild({
        entryPoints: [path.resolve(ROOT_DIR, 'server.ts')],
        bundle: true,
        platform: 'node',
        format: 'esm',
        external: ['vite'],
        banner: {
          js: 'import { createRequire } from "module"; const require = createRequire(import.meta.url);',
        },
        outfile: path.join(targetExtractRoot, 'server.mjs'),
      });
    }

    if ((target === 'android-apk' || target === 'firestick') && fs.existsSync(appIconSrc)) {
      const nodpiDir = path.join(targetExtractRoot, 'app', 'src', 'main', 'res', 'drawable-nodpi');
      fs.mkdirSync(nodpiDir, { recursive: true });
      fs.copyFileSync(appIconSrc, path.join(nodpiDir, 'ic_launcher_foreground.png'));
      const xmlIcon = path.join(
        targetExtractRoot,
        'app',
        'src',
        'main',
        'res',
        'drawable',
        'ic_launcher_foreground.xml'
      );
      if (fs.existsSync(xmlIcon)) fs.unlinkSync(xmlIcon);
    }

    if (target === 'firestick' && fs.existsSync(tvBannerSrc)) {
      const nodpiDir = path.join(targetExtractRoot, 'app', 'src', 'main', 'res', 'drawable-nodpi');
      fs.mkdirSync(nodpiDir, { recursive: true });
      fs.copyFileSync(tvBannerSrc, path.join(nodpiDir, 'tv_banner.png'));
      const xmlBanner = path.join(
        targetExtractRoot,
        'app',
        'src',
        'main',
        'res',
        'drawable',
        'tv_banner.xml'
      );
      if (fs.existsSync(xmlBanner)) fs.unlinkSync(xmlBanner);
    }
  }
}

const releaseNotes = `# PlayOn v${RELEASE_VERSION} — Serveur Hôte & Lecteurs Clients

Serveur média open source auto-hébergé (Windows) et lecteurs multi-plateformes sans télémétrie ni VPN.

## 1. Serveur Hôte (sur le PC Windows principal)
- **Windows Hôte Admin** : \`PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe\`
  Démarre et administre votre serveur (\`/?mode=host\`), indexe vos dossiers, gère les profils et codes d'accès uniques, le transcodage CPU/GPU et le tunnel HTTPS TLS 1.3 automatique.

## 2. Lecteurs Clients (pour regarder & écouter)
- **Windows Player** : \`PlayOn-Player-Setup-${RELEASE_VERSION}.exe\` — Lecteur distant Windows (\`/?mode=client\`).
- **Android Mobile** : \`PlayOn-v${RELEASE_VERSION}-Android-Mobile.apk\` — Application Android (compatible LAN & HTTPS distant).
- **Amazon Fire TV & Android TV** : \`PlayOn-v${RELEASE_VERSION}-FireStick-TV.apk\` — Interface TV 10 pieds (\`/?mode=tv\`) avec télécommande D-pad.

> Les fonctions **Google Cast CAF v3** (\`/cast-receiver.html\`) et **Web / PWA** (Chrome, Edge, Safari iOS) sont déjà intégrées directement dans le serveur Hôte sans application supplémentaire.
`;

fs.writeFileSync(path.join(RELEASES_DIR, 'RELEASE-NOTES.md'), releaseNotes, 'utf8');

if (!writeZips) {
  const placeholderSums = [
    '# Les empreintes SHA-256 finales sont calculées automatiquement lors de la publication GitHub Actions des installateurs .exe et .apk.',
  ];
  fs.writeFileSync(path.join(RELEASES_DIR, 'SHA256SUMS.txt'), `${placeholderSums.join('\n')}\n`, 'utf8');
}

console.log(`Prepared clean release notes & sources (no .zip) in ${RELEASES_DIR}`);
