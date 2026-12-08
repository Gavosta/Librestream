# LibreStream v1.0.0 — Release Multi-Plateformes

Serveur média open source auto-hébergé (hôte Windows) et lecteurs clients sans télémétrie ni traçage.

## Paquets inclus dans cette release
1. **Windows Hôte (Serveur)** — `LibreStream-v1.0.0-Windows-Host-Release.zip` (et `LibreStream-Host-Setup-1.0.0.exe` via GitHub Actions) : démarre le serveur média Windows, ouvre le pare-feu réseau privé TCP 3000 et lance le tunnel HTTPS externe automatique (`cloudflared`).
2. **Windows Client Bureau** — `LibreStream-v1.0.0-Windows-Client-Release.zip` (et `LibreStream-Client-Setup-1.0.0.exe`) : application fenêtrée avec bascule automatique Localhost / LAN / Tunnel HTTPS et coffre hors-ligne chiffré.
3. **Mobile Android** — `LibreStream-v1.0.0-Android-Mobile.apk` & projet Gradle complet `LibreStream-v1.0.0-Android-Mobile-Release.zip` : compatible Android 7.0–15, LAN HTTP + HTTPS externe, coffre hors-ligne chiffré et saisie d’adresse serveur intégrée.
4. **Amazon Fire TV Stick & Android TV** — `LibreStream-v1.0.0-FireStick-TV.apk` & `LibreStream-v1.0.0-FireStick-TV-Release.zip` : interface 10 pieds `/?mode=tv`, bannière Leanback TV, navigation télécommande D-pad / Play-Pause et script ADB Windows sans fil.
5. **Google Cast CAF v3** — `LibreStream-v1.0.0-Google-Cast-Release.zip` : récepteur CAF v3 hébergé sur `/cast-receiver.html` compatible HTTP 206 Byte-Range et tickets de lecture temporaires.
6. **Accès Externe Avancé** — `LibreStream-v1.0.0-External-Access-Release.zip` : modèles `cloudflared`, `Caddyfile` zéro-log et `WireGuard`.
