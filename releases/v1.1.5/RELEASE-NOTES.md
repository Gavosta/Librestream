# PlayOn v1.1.5 — Détails de la mise à jour & Guide d'installation

## Détails de la mise à jour (v1.1.5)
- Mise à jour générale PlayOn v1.1.5 (serveur Hôte Windows, lecteur PC, Android Mobile et Fire TV).
- Amélioration des contrôles administrateur, de la recherche catalogue et de la stabilité de lecture.
- Conservation complète de vos médias, comptes, profils foyer et historiques lors de la mise à jour.

> **Aucune perte de données :** la mise à jour conserve automatiquement vos dossiers indexés, jaquettes, comptes clients, profils foyer et historiques de lecture.

---

## Fichiers disponibles dans cette version
- **PC Serveur Hôte (Windows)** : `PlayOn-Host-Admin-Setup-1.1.5.exe`
- **Lecteur PC Client (Windows)** : `PlayOn-Player-Setup-1.1.5.exe`
- **Smartphone & Tablette Android** : `PlayOn-v1.1.5-Android-Mobile.apk`
- **Amazon Fire TV Stick / Android TV / Google TV** : `PlayOn-v1.1.5-FireStick-TV.apk`

---

## Comment installer les applications selon votre appareil

### 1. PC Windows Principal — Serveur Hôte (`PlayOn-Host-Admin-Setup-1.1.5.exe`)
*À installer uniquement sur le PC qui stocke vos films, séries et musiques.*
1. Téléchargez et lancez `PlayOn-Host-Admin-Setup-1.1.5.exe` (si Windows SmartScreen s'affiche, cliquez sur **Informations complémentaires → Exécuter quand même**).
2. Suivez l'assistant d'installation : Node.js et FFmpeg sont inclus automatiquement.
3. Ouvrez **PlayOn Host Admin**, créez votre compte **Hôte Admin**, puis ajoutez vos dossiers médias dans **Admin → Dossiers**.
4. Pour partager hors de chez vous sans VPN, activez le **Tunnel HTTPS automatique** dans **Admin → Gestion des utilisateurs & Tunnel**.

### 2. PC Windows Distant — Lecteur Client (`PlayOn-Player-Setup-1.1.5.exe`)
*Pour regarder vos médias sur un autre ordinateur Windows à la maison ou à distance.*
1. Téléchargez et exécutez `PlayOn-Player-Setup-1.1.5.exe`.
2. Lancez **PlayOn Player** depuis le menu Démarrer ou le raccourci bureau.
3. Saisissez l'adresse du serveur Hôte (`http://IP-LOCALE:3000` sur le Wi-Fi/LAN, ou l'URL `https://...` à distance).
4. Connectez-vous avec votre identifiant client et mot de passe.

### 3. Smartphone & Tablette Android (`PlayOn-v1.1.5-Android-Mobile.apk`)
1. Téléchargez `PlayOn-v1.1.5-Android-Mobile.apk` directement depuis votre téléphone Android.
2. Ouvrez le fichier `.apk` téléchargé et autorisez **Installer des applications inconnues** pour votre navigateur si Android le demande.
3. Validez l'installation puis ouvrez **PlayOn**.
4. Entrez l'adresse du serveur (LAN ou HTTPS externe) puis connectez-vous avec votre compte client.

### 4. iPhone & iPad (iOS / iPadOS · Web App PWA)
1. Ouvrez **Safari** sur votre iPhone ou iPad et accédez à l'adresse du serveur PlayOn.
2. Appuyez sur le bouton **Partager** (carré avec une flèche vers le haut) dans la barre Safari.
3. Sélectionnez **Sur l'écran d'accueil** puis **Ajouter**.
4. Lancez PlayOn depuis votre écran d'accueil pour profiter de l'application en plein écran.

### 5. Amazon Fire TV Stick / Android TV / Google TV (`PlayOn-v1.1.5-FireStick-TV.apk`)
**Option A — Installation directe sur la TV (via Downloader) :**
1. Sur Fire TV, ouvrez **Paramètres → Ma Fire TV → Options pour les développeurs** et activez **Applications de sources inconnues** (ou pour **Downloader**).
2. Installez l'app gratuite **Downloader** depuis l'Appstore Amazon (ou Google Play sur Android TV).
3. Saisissez le lien direct vers `PlayOn-v1.1.5-FireStick-TV.apk`, téléchargez puis cliquez sur **Installer**.
4. Ouvrez PlayOn TV : saisissez l'adresse du serveur ou couplez votre écran avec le code à 6 chiffres.

**Option B — Sans installation (navigateur TV) :**
- Ouvrez **Amazon Silk** (Fire TV) ou votre navigateur TV et allez simplement sur `http://IP-DU-SERVEUR:3000/?mode=tv`.

### 6. Chromecast / Google Cast
- Aucune application à installer sur le Chromecast : ouvrez PlayOn sur Chrome, Edge ou Android Mobile, cliquez sur l'icône **Cast / TV** et sélectionnez votre téléviseur.
