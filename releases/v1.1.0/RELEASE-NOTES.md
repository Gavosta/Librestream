# LibreStream v1.1.0 — Release Multi-Plateformes

Serveur média open source auto-hébergé (hôte Windows) et lecteurs clients sans télémétrie ni traçage.

## Nouveautés v1.1.0 (appliquées à toutes les applications)
- **Vérification automatique des mises à jour GitHub** : icône de mise à jour dans l'en-tête (Web, Windows Host Admin, Windows Player, Mobile APK et Fire TV) qui interroge GitHub Releases dès l'ouverture.
- **Espace Utilisateur & Famille** : ajoutez et changez de profil famille (avec badge Enfant et compte distant optionnel) depuis l'avatar en haut à droite.
- **Carrousel « Continuer à écouter »** : affiché en haut de l'Accueil avec reprise exacte et synchronisation par profil sur tous vos appareils.
- **Lecteur plein écran immersif** : contrôles Reculer -10s / Pause-Play / Avancer +10s en bas de l'écran devenant transparents après 10 secondes.

## Paquets inclus dans cette release
1. **App 1 : Windows Hôte Admin uniquement** — `LibreStream-Host-Admin.exe` / `LibreStream-Host-Admin-Setup-1.1.0.exe` (`LibreStream-v1.1.0-Windows-Host-Release.zip`) : démarre et administre le serveur Windows (`/?mode=host`), installe FFmpeg pour transcodage CPU/GPU (H.265, H.264, MKV, AVI, Lossless FLAC, AAC, AC3, 720p/1080p/2K/4K), ouvre TCP 3000 et lance le tunnel HTTPS TLS 1.3 sans Tailscale ni WireGuard.
2. **App 2 : Windows Lecteur Distant** — `LibreStream-Player.exe` / `LibreStream-Player-Setup-1.1.0.exe` (`LibreStream-v1.1.0-Windows-Client-Release.zip`) : lecteur Windows installable pour regarder vos séries, films et musiques à distance (`/?mode=client`) via HTTPS sécurisé sans VPN, avec choix de résolution, profils famille et MÀJ auto.
3. **Mobile Android (.apk)** — `LibreStream-v1.1.0-Android-Mobile.apk` & projet Gradle complet `LibreStream-v1.1.0-Android-Mobile-Release.zip` : interface mobile type Plex, compatible Android 7.0–15, connexion HTTPS distante sans VPN et Espace Famille.
4. **Amazon Fire TV Stick & Android TV** — `LibreStream-v1.1.0-FireStick-TV.apk` & `LibreStream-v1.1.0-FireStick-TV-Release.zip` : interface 10 pieds `/?mode=tv`, bannière Leanback TV, navigation télécommande D-pad / Play-Pause et script ADB Windows sans fil.
5. **Google Cast CAF v3** — `LibreStream-v1.1.0-Google-Cast-Release.zip` : récepteur CAF v3 hébergé sur `/cast-receiver.html` compatible HTTP 206 Byte-Range et tickets de lecture temporaires.
6. **Accès Externe Avancé (Sans VPN)** — `LibreStream-v1.1.0-External-Access-Release.zip` : modèles `cloudflared` HTTPS et `Caddyfile` zéro-log.
