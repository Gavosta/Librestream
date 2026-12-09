# PlayOn v1.1.0 — Serveur Média & Streaming Privé

PlayOn est une plateforme de streaming et d’hébergement média auto-hébergée sous Windows, conçue pour respecter la vie privée (zéro télémétrie, coffre hors-ligne chiffré AES-256-GCM).

## Applications & Releases (`v1.1.0`)

Les installateurs directs sont compilés & publiés dans l’onglet **Releases** de GitHub via [`.github/workflows/release.yml`](./.github/workflows/release.yml) :

| Plateforme | Installateur GitHub Release | Compatibilité |
| :--- | :--- | :--- |
| **Serveur Hôte Windows** | `PlayOn-Host-Admin-Setup-1.1.0.exe` | Windows 10/11 · Node.js 22+ · Tunnel HTTPS automatique (`cloudflared`) |
| **Lecteur Bureau Windows** | `PlayOn-Player-Setup-1.1.0.exe` | Windows 10/11 · Lecteur distant `/?mode=client` |
| **Mobile Android** | `PlayOn-v1.1.0-Android-Mobile.apk` | Android 7.0–15 (API 24–35) · iOS Safari PWA |
| **Amazon Fire TV Stick** | `PlayOn-v1.1.0-FireStick-TV.apk` | Fire OS 6/7/8 · Android TV · Télécommande D-pad `/?mode=tv` |

## Démarrage rapide (Hôte Windows)

```bash
npm install
npm run build
npm start
```
