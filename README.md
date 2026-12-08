# LibreStream v1.0.0 — Serveur Média Open Source & Streaming Privé

LibreStream est une plateforme de streaming et d’hébergement média auto-hébergée sous Windows, conçue pour respecter la vie privée (zéro télémétrie, zéro compte tiers, coffre hors-ligne chiffré AES-256-GCM).

## Releases Multi-Plateformes (`v1.0.0`)

Les paquets sont disponibles dans [`/releases/v1.0.0`](./releases/v1.0.0) et automatiquement compilés & publiés dans l’onglet **Releases** de GitHub à chaque import/push via [`.github/workflows/release.yml`](./.github/workflows/release.yml) :

| Plateforme | Artefacts GitHub Release | Compatibilité |
| :--- | :--- | :--- |
| **Serveur Hôte Windows** | `LibreStream-Host-Setup-1.0.0.exe` · `LibreStream-v1.0.0-Windows-Host-Release.zip` | Windows 10/11 · Node.js 22+ · Tunnel HTTPS automatique (`cloudflared`) |
| **Client Bureau Windows** | `LibreStream-Client-Setup-1.0.0.exe` · `LibreStream-v1.0.0-Windows-Client-Release.zip` | Windows 10/11 (Edge/Chrome/Brave `--app` & PWA) |
| **Mobile Android** | `LibreStream-v1.0.0-Android-Mobile.apk` · `LibreStream-v1.0.0-Android-Mobile-Release.zip` | Android 7.0–15 (API 24–35) · iOS Safari PWA |
| **Amazon Fire TV Stick** | `LibreStream-v1.0.0-FireStick-TV.apk` · `LibreStream-v1.0.0-FireStick-TV-Release.zip` | Fire OS 6/7/8 · Android TV · Télécommande D-pad `/?mode=tv` |
| **Google Cast** | `LibreStream-v1.0.0-Google-Cast-Release.zip` · route `/cast-receiver.html` | Chromecast HD/4K/Ultra · Google TV · Nest Hub (CAF v3) |
| **Accès Externe Avancé** | `LibreStream-v1.0.0-External-Access-Release.zip` | Cloudflared YAML · Caddy Zero-Log · WireGuard |

## Démarrage rapide (Hôte Windows)

```bash
npm install
npm run build
npm start
```

Pour générer manuellement les archives ZIP de release dans `releases/v1.0.0/` :

```bash
npm run release:build
```
