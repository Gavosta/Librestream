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

## Nouveautés v${RELEASE_VERSION} (appliquées à toutes les applications)
- **Vérification automatique des mises à jour GitHub** : icône de mise à jour dans l'en-tête (Web, Windows Host Admin, Windows Player, Mobile APK et Fire TV) qui interroge GitHub Releases dès l'ouverture.
- **Espace Utilisateur & Famille** : ajoutez et changez de profil famille (avec badge Enfant et compte distant optionnel) depuis l'avatar en haut à droite.
- **Carrousel « Continuer à écouter »** : affiché en haut de l'Accueil avec reprise exacte et synchronisation par profil sur tous vos appareils.
- **Lecteur plein écran immersif** : contrôles Reculer -10s / Pause-Play / Avancer +10s en bas de l'écran devenant transparents après 10 secondes.

## Paquets inclus dans cette release
1. **App 1 : Windows Hôte Admin uniquement** — \`LibreStream-Host-Admin.exe\` / \`LibreStream-Host-Admin-Setup-${RELEASE_VERSION}.exe\` (\`LibreStream-v${RELEASE_VERSION}-Windows-Host-Release.zip\`) : démarre et administre le serveur Windows (\`/?mode=host\`), installe FFmpeg pour transcodage CPU/GPU (H.265, H.264, MKV, AVI, Lossless FLAC, AAC, AC3, 720p/1080p/2K/4K), ouvre TCP 3000 et lance le tunnel HTTPS TLS 1.3 sans Tailscale ni WireGuard.
2. **App 2 : Windows Lecteur Distant** — \`LibreStream-Player.exe\` / \`LibreStream-Player-Setup-${RELEASE_VERSION}.exe\` (\`LibreStream-v${RELEASE_VERSION}-Windows-Client-Release.zip\`) : lecteur Windows installable pour regarder vos séries, films et musiques à distance (\`/?mode=client\`) via HTTPS sécurisé sans VPN, avec choix de résolution, profils famille et MÀJ auto.
3. **Mobile Android (.apk)** — \`LibreStream-v${RELEASE_VERSION}-Android-Mobile.apk\` & projet Gradle complet \`LibreStream-v${RELEASE_VERSION}-Android-Mobile-Release.zip\` : interface mobile type Plex, compatible Android 7.0–15, connexion HTTPS distante sans VPN et Espace Famille.
4. **Amazon Fire TV Stick & Android TV** — \`LibreStream-v${RELEASE_VERSION}-FireStick-TV.apk\` & \`LibreStream-v${RELEASE_VERSION}-FireStick-TV-Release.zip\` : interface 10 pieds \`/?mode=tv\`, bannière Leanback TV, navigation télécommande D-pad / Play-Pause et script ADB Windows sans fil.
5. **Google Cast CAF v3** — \`LibreStream-v${RELEASE_VERSION}-Google-Cast-Release.zip\` : récepteur CAF v3 hébergé sur \`/cast-receiver.html\` compatible HTTP 206 Byte-Range et tickets de lecture temporaires.
6. **Accès Externe Avancé (Sans VPN)** — \`LibreStream-v${RELEASE_VERSION}-External-Access-Release.zip\` : modèles \`cloudflared\` HTTPS et \`Caddyfile\` zéro-log.
`;

fs.writeFileSync(path.join(RELEASES_DIR, 'RELEASE-NOTES.md'), releaseNotes, 'utf8');
fs.writeFileSync(path.join(RELEASES_DIR, 'SHA256SUMS.txt'), `${shaLines.join('\n')}\n`, 'utf8');

console.log(`Generated ${TARGETS.length} release archives in ${RELEASES_DIR}`);
