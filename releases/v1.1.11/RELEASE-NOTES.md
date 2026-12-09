# PlayOn v1.1.11 — Détails de la mise à jour & Guide d'installation

## Détails de la mise à jour (v1.1.11)
- Mise à jour générale PlayOn v1.1.11 (serveur Hôte Windows, lecteur PC, Android Mobile et Fire TV).
- Amélioration des contrôles administrateur, de la recherche catalogue et de la stabilité de lecture.
- Conservation complète de vos médias, comptes, profils foyer et historiques lors de la mise à jour.

> **Aucune perte de données :** la mise à jour conserve automatiquement vos dossiers indexés, jaquettes, comptes clients, profils foyer et historiques de lecture.

---

## Fichiers disponibles dans cette version
- **PC Serveur Hôte (Windows)** : `PlayOn-Host-Admin-Setup-1.1.11.exe`
- **Lecteur PC Client (Windows)** : `PlayOn-Player-Setup-1.1.11.exe`
- **Apple iMac & MacBook (macOS Universal)** : `PlayOn-v1.1.11-macOS-Player.dmg`
- **Smartphone & Tablette Android** : `PlayOn-v1.1.11-Android-Mobile.apk`
- **Amazon Fire TV Stick / Android TV / Google TV** : `PlayOn-v1.1.11-FireStick-TV.apk`
- **Apple iPhone & iPad (iOS / iPadOS)** : Profil `.mobileconfig` en 1 clic & Safari PWA depuis votre serveur PlayOn

---

## Comment installer les applications selon votre appareil

### 1. PC Windows Principal — Serveur Hôte (`PlayOn-Host-Admin-Setup-1.1.11.exe`)
*À installer uniquement sur le PC qui stocke vos films, séries et musiques.*
1. Téléchargez et lancez `PlayOn-Host-Admin-Setup-1.1.11.exe` (si Windows SmartScreen s'affiche, cliquez sur **Informations complémentaires → Exécuter quand même**).
2. Suivez l'assistant d'installation : Node.js et FFmpeg sont inclus automatiquement.
3. Ouvrez **PlayOn Host Admin**, créez votre compte **Hôte Admin**, puis ajoutez vos dossiers médias dans **Admin → Dossiers**.
4. Pour partager hors de chez vous sans VPN, activez le **Tunnel HTTPS automatique** dans **Admin → Gestion des utilisateurs & Tunnel**.

### 2. PC Windows Distant — Lecteur Client (`PlayOn-Player-Setup-1.1.11.exe`)
*Pour regarder vos médias sur un autre ordinateur Windows à la maison ou à distance.*
1. Téléchargez et exécutez `PlayOn-Player-Setup-1.1.11.exe`.
2. Lancez **PlayOn Player** depuis le menu Démarrer ou le raccourci bureau.
3. Saisissez l'adresse du serveur Hôte (`http://IP-LOCALE:3000` sur le Wi-Fi/LAN, ou l'URL `https://...` à distance).
4. Connectez-vous avec votre identifiant client et mot de passe.

### 3. Apple iMac & MacBook (`PlayOn-v1.1.11-macOS-Player.dmg`)
*Application native macOS Universal (Apple Silicon M1–M4 & Intel) avec AirPlay et plein écran.*
1. Téléchargez et ouvrez `PlayOn-v1.1.11-macOS-Player.dmg`.
2. Glissez **PlayOn Player** dans votre dossier **Applications**.
3. Au premier lancement uniquement, faites **clic droit → Ouvrir** (ou **Réglages Système → Confidentialité et sécurité → Ouvrir quand même**).
4. Saisissez l'adresse LAN ou HTTPS du serveur PlayOn puis connectez-vous avec votre compte client.

### 4. Smartphone & Tablette Android (`PlayOn-v1.1.11-Android-Mobile.apk`)
1. Téléchargez `PlayOn-v1.1.11-Android-Mobile.apk` directement depuis votre téléphone Android.
2. Ouvrez le fichier `.apk` téléchargé et autorisez **Installer des applications inconnues** pour votre navigateur si Android le demande.
3. Validez l'installation puis ouvrez **PlayOn**.
4. Entrez l'adresse du serveur (LAN ou HTTPS externe) puis connectez-vous avec votre compte client.

### 5. Apple iPhone & iPad (iOS / iPadOS · Profil `.mobileconfig` & Safari PWA)
*Note importante : utilisez obligatoirement **Safari** sur votre iPhone ou iPad (Apple bloque l'installation des profils dans Chrome, Edge ou Firefox sur iOS).*

**Option A — Profil Apple pré-configuré (`.mobileconfig`) — Sans App Store ni câble :**
*Ce profil installe une icône PlayOn en plein écran sur votre écran d'accueil, déjà configurée avec l'adresse exacte de votre serveur.*
1. Ouvrez **Safari** sur votre iPhone ou iPad et accédez à votre serveur PlayOn (`http://IP-DU-SERVEUR:3000` sur le Wi-Fi de la maison, ou votre URL `https://...` à distance).
2. Connectez-vous avec votre compte PlayOn, puis ouvrez l'onglet **Applications**.
3. Descendez jusqu'à la carte **Apple iPhone & iPad** et appuyez sur **Profil iOS (.mobileconfig)**.
4. Quand iOS affiche *« Ce site web tente de télécharger un profil de configuration »*, touchez **Autoriser**, puis **Fermer**.
5. Ouvrez l'application **Réglages** de votre iPhone/iPad, puis touchez **Profil téléchargé** tout en haut *(ou allez dans **Réglages → Général → VPN et gestion de l'appareil → PlayOn**)*.
6. Touchez **Installer** en haut à droite, entrez votre code d'accès iPhone/iPad si demandé, confirmez **Installer**, puis touchez **OK**.
7. Revenez sur l'écran d'accueil : l'icône **PlayOn** s'ouvre en plein écran directement sur votre serveur *(si l'adresse du serveur change plus tard, supprimez l'ancien profil dans **Réglages → Général → VPN et gestion de l'appareil** et re-téléchargez-le)*.

**Option B — Ajout rapide Safari (sans passer par Réglages) :**
1. Ouvrez **Safari** sur votre iPhone ou iPad et affichez la page PlayOn de votre serveur.
2. Appuyez sur le bouton **Partager** (carré avec une flèche vers le haut) dans la barre Safari.
3. Faites défiler vers le bas, sélectionnez **Sur l'écran d'accueil**, puis appuyez sur **Ajouter**.

### 6. Amazon Fire TV Stick / Android TV / Google TV (`PlayOn-v1.1.11-FireStick-TV.apk`)
**Option A — Installation directe sur la TV (via Downloader) :**
1. Sur Fire TV, ouvrez **Paramètres → Ma Fire TV → Options pour les développeurs** et activez **Applications de sources inconnues** (ou pour **Downloader**).
2. Installez l'app gratuite **Downloader** depuis l'Appstore Amazon (ou Google Play sur Android TV).
3. Saisissez le lien direct vers `PlayOn-v1.1.11-FireStick-TV.apk`, téléchargez puis cliquez sur **Installer**.
4. Ouvrez PlayOn TV : saisissez l'adresse du serveur ou couplez votre écran avec le code à 6 chiffres.

**Option B — Sans installation (navigateur TV) :**
- Ouvrez **Amazon Silk** (Fire TV) ou votre navigateur TV et allez simplement sur `http://IP-DU-SERVEUR:3000/?mode=tv`.

### 7. Chromecast / Google Cast
- Aucune application à installer sur le Chromecast : ouvrez PlayOn sur Chrome, Edge ou Android Mobile, cliquez sur l'icône **Cast / TV** et sélectionnez votre téléviseur.
