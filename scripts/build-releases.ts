import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildPackageDetails, RELEASE_VERSION } from '../server/packages.ts';
import type { ClientTarget } from '../src/types/media.ts';

const ROOT_DIR = process.cwd();
const RELEASES_DIR = path.resolve(ROOT_DIR, 'releases', `v${RELEASE_VERSION}`);
const EXTRACT_DIR = path.resolve(ROOT_DIR, 'build', 'release-sources');
const shouldExtractSources = process.argv.includes('--extract-sources');

const TARGETS: ClientTarget[] = [
  'windows-server',
  'windows',
  'android-apk',
  'firestick',
  'google-cast',
  'docker-server',
];

fs.mkdirSync(RELEASES_DIR, { recursive: true });
if (shouldExtractSources) {
  fs.mkdirSync(EXTRACT_DIR, { recursive: true });
}

const shaLines: string[] = [];

for (const target of TARGETS) {
  const pkg = buildPackageDetails({
    target,
    serverUrl: 'http://localhost:3000',
    lanUrl: 'http://localhost:3000',
    externalUrl: '',
    serverName: 'LibreStream',
    hostFolders: [],
  });

  const zipDest = path.join(RELEASES_DIR, pkg.filename);
  fs.writeFileSync(zipDest, pkg.buffer);
  const digest = crypto.createHash('sha256').update(pkg.buffer).digest('hex');
  shaLines.push(`${digest}  ${pkg.filename}`);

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
  }
}

const releaseNotes = `# LibreStream v${RELEASE_VERSION} — Release Multi-Plateformes

Serveur média open source auto-hébergé (hôte Windows) et lecteurs clients sans télémétrie ni traçage.

## Paquets inclus dans cette release
1. **Windows Hôte (Serveur)** — \`LibreStream-v${RELEASE_VERSION}-Windows-Host-Release.zip\` (et \`LibreStream-Host-Setup-${RELEASE_VERSION}.exe\` via GitHub Actions) : démarre le serveur média Windows, ouvre le pare-feu réseau privé TCP 3000 et lance le tunnel HTTPS externe automatique (\`cloudflared\`).
2. **Windows Client Bureau** — \`LibreStream-v${RELEASE_VERSION}-Windows-Client-Release.zip\` (et \`LibreStream-Client-Setup-${RELEASE_VERSION}.exe\`) : application fenêtrée avec bascule automatique Localhost / LAN / Tunnel HTTPS et coffre hors-ligne chiffré.
3. **Mobile Android** — \`LibreStream-v${RELEASE_VERSION}-Android-Mobile.apk\` & projet Gradle complet \`LibreStream-v${RELEASE_VERSION}-Android-Mobile-Release.zip\` : compatible Android 7.0–15, LAN HTTP + HTTPS externe, coffre hors-ligne chiffré et saisie d’adresse serveur intégrée.
4. **Amazon Fire TV Stick & Android TV** — \`LibreStream-v${RELEASE_VERSION}-FireStick-TV.apk\` & \`LibreStream-v${RELEASE_VERSION}-FireStick-TV-Release.zip\` : interface 10 pieds \`/?mode=tv\`, bannière Leanback TV, navigation télécommande D-pad / Play-Pause et script ADB Windows sans fil.
5. **Google Cast CAF v3** — \`LibreStream-v${RELEASE_VERSION}-Google-Cast-Release.zip\` : récepteur CAF v3 hébergé sur \`/cast-receiver.html\` compatible HTTP 206 Byte-Range et tickets de lecture temporaires.
6. **Accès Externe Avancé** — \`LibreStream-v${RELEASE_VERSION}-External-Access-Release.zip\` : modèles \`cloudflared\`, \`Caddyfile\` zéro-log et \`WireGuard\`.
`;

fs.writeFileSync(path.join(RELEASES_DIR, 'RELEASE-NOTES.md'), releaseNotes, 'utf8');
fs.writeFileSync(path.join(RELEASES_DIR, 'SHA256SUMS.txt'), `${shaLines.join('\n')}\n`, 'utf8');

console.log(`Generated ${TARGETS.length} release archives in ${RELEASES_DIR}`);
