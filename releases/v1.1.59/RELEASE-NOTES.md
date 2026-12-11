# PlayOn v1.1.59 — Détails de la mise à jour & Guide d'installation

## Détails de la mise à jour (v1.1.59)
### Synchronisation répertoires ultra-rapide, lecture instantanée & organisation (v1.1.59)
- **Ajout & sauvegarde immédiate des répertoires hôtes** : ajout de dossier non bloquant (< 500 ms), normalisation des guillemets copiés-collés, persistance fiable et conservation de l’onglet actif dans l’administration.
- **Indexation en 2 phases** : affichage immédiat des médias scannés dans le catalogue sans attendre l’enrichissement IMDb/TVMaze et les jaquettes, qui tournent en arrière-plan sans jamais bloquer la lecture.
- **Lancement instantané sur « Lire maintenant »** : ouverture immédiate du lecteur (avec délai max de 3 s sur le ticket réseau) et lecteur intégré directement disponible depuis la console Host Admin.
- **Affichage clair par Dossiers & Séries regroupées** : chaque répertoire ajouté avec son Libellé apparaît en étagère dédiée et dans le filtre **Dossier**, les séries sont regroupées en une seule fiche par série, les sous-catégories respectent le choix de l’utilisateur, et les sections vides sont masquées.
- **Transferts, téléversements & streaming optimisés** : envoi disque en streaming multi-Go avec barre de progression en temps réel (`%` et `Mo/s`), cache mémoire des catalogues/jaquettes et tampons de diffusion portés à 1 Mo (plages de 16 Mo).

### Lecture vidéo & audio réparée (correctif complet « rien ne joue », écran noir & sans son)
- **Suppression de l’interruption prématurée des flux (`videoWidth === 0`)** : les lecteurs Web, Mobile et TV ne coupent plus le flux pendant l’initialisation `loadedmetadata`/`loadeddata`/`playing` des MP4 fragmentés.
- **Préchargement & balise audio dédiée** : passage à `preload="auto"`, utilisation d’une véritable balise `<audio>` pour les pistes musicales, et vérification des trames/son décodés uniquement après 4 s de lecture active (sans faux positifs sur les vidéos sans piste audio).
- **Serveur de streaming & secours CPU fiable (`?safe=1`)** : réponses `HEAD` alignées sur le `Content-Type` transcodé, CORS activé pour Google Cast CAF, détection directe de `bin/ffmpeg.exe` dans le serveur compilé, `-analyzeduration 5M -probesize 5M` non bloquant, et bascule directe vers le profil universel `H.264 8-bit + AAC 48 kHz` sur le bouton **Passer en 720p**.

### Android & Google Play Protect + Mises à jour multi-appareils
- **Conformité Google Play Protect (`PlayOn-v1.1.59-Android-Mobile.apk` & `PlayOn-v1.1.59-FireStick-TV.apk`)** : suppression complète de la permission `REQUEST_INSTALL_PACKAGES`, du `ContentProvider` APK interne et du téléchargeur/installateur APK embarqué qui déclenchaient l’alerte *« Appli nuisible bloquée »*. Les mises à jour délèguent proprement le téléchargement au navigateur système et le workflow GitHub rafraîchit le cache du keystore de signature à chaque release.
- **Windows Serveur Hôte & Lecteur Client (.exe)** : libération propre du mutex et fermeture ordonnée de `node.exe`, `cloudflared.exe`, `ffmpeg.exe` et `ffprobe.exe` avant lancement différé de l’installateur Inno Setup, avec secours sur le relais serveur local en cas d’échec GitHub.
- **Apple macOS (`PlayOn-v1.1.59-macOS-Player.dmg`)** : pont natif `window.PlayOnNative` + téléchargement natif `URLSession` avec barre de progression et ouverture automatique du `.dmg` dans le dossier Téléchargements.
- **Interface Web / Modale de mise à jour** : distinction claire entre la version de l’application installée et la version du serveur hôte, sans faux blocage.

### Historique technique des modifications
- fix(release): add resilient FFmpeg download fallback
- feat: update PlayOn branding and player controls
- feat: add announcements and StreamBridge integration
- feat: improve library shelves and PWA notifications

> **Note Android / Google Play Protect :** comme l’APK est distribué directement hors Google Play Store, si Android affiche un avertissement standard pour application hors Play Store lors de l’installation manuelle, touchez **« Installer quand même »**.
>
> **Aucune perte de données :** la mise à jour conserve automatiquement vos dossiers indexés, jaquettes, comptes clients, profils foyer et historiques de lecture.

---

## Fichiers disponibles dans cette version
- **PC Serveur Hôte (Windows)** : `PlayOn-Host-Admin-Setup-1.1.59.exe`
- **Lecteur PC Client (Windows)** : `PlayOn-Player-Setup-1.1.59.exe`
- **Apple iMac & MacBook (macOS Universal)** : `PlayOn-v1.1.59-macOS-Player.dmg`
- **Smartphone & Tablette Android** : `PlayOn-v1.1.59-Android-Mobile.apk`
- **Amazon Fire TV Stick / Android TV / Google TV** : `PlayOn-v1.1.59-FireStick-TV.apk`
- **Apple iPhone & iPad (iOS / iPadOS)** : Profil `.mobileconfig` en 1 clic & Safari PWA depuis votre serveur PlayOn

---

## Comment installer les applications selon votre appareil

### 1. PC Windows Principal — Serveur Hôte (`PlayOn-Host-Admin-Setup-1.1.59.exe`)
*À installer uniquement sur le PC qui stocke vos films, séries et musiques.*
1. Téléchargez et lancez `PlayOn-Host-Admin-Setup-1.1.59.exe` (si Windows SmartScreen s'affiche, cliquez sur **Informations complémentaires → Exécuter quand même**).
2. Suivez l'assistant d'installation : Node.js et FFmpeg sont inclus automatiquement.
3. Ouvrez **PlayOn Host Admin**, créez votre compte **Hôte Admin**, puis ajoutez vos dossiers médias dans **Admin → Dossiers**.
4. Pour partager hors de chez vous sans VPN, activez le **Tunnel HTTPS automatique** dans **Admin → Gestion des utilisateurs & Tunnel**.

### 2. PC Windows Distant — Lecteur Client (`PlayOn-Player-Setup-1.1.59.exe`)
*Pour regarder vos médias sur un autre ordinateur Windows à la maison ou à distance.*
1. Téléchargez et exécutez `PlayOn-Player-Setup-1.1.59.exe`.
2. Lancez **PlayOn Player** depuis le menu Démarrer ou le raccourci bureau.
3. Saisissez l'adresse du serveur Hôte (`http://IP-LOCALE:3000` sur le Wi-Fi/LAN, ou l'URL `https://...` à distance).
4. Connectez-vous avec votre identifiant client et mot de passe.

### 3. Apple iMac & MacBook (`PlayOn-v1.1.59-macOS-Player.dmg`)
*Application native macOS Universal (Apple Silicon M1–M4 & Intel) avec AirPlay et plein écran.*
1. Téléchargez et ouvrez `PlayOn-v1.1.59-macOS-Player.dmg`.
2. Glissez **PlayOn Player** dans votre dossier **Applications**.
3. Au premier lancement uniquement, faites **clic droit → Ouvrir** (ou **Réglages Système → Confidentialité et sécurité → Ouvrir quand même**).
4. Saisissez l'adresse LAN ou HTTPS du serveur PlayOn puis connectez-vous avec votre compte client.

### 4. Smartphone & Tablette Android (`PlayOn-v1.1.59-Android-Mobile.apk`)
1. Téléchargez `PlayOn-v1.1.59-Android-Mobile.apk` directement depuis votre téléphone Android.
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

### 6. Amazon Fire TV Stick / Android TV / Google TV (`PlayOn-v1.1.59-FireStick-TV.apk`)
**Option A — Installation directe sur la TV (via Downloader) :**
1. Sur Fire TV, ouvrez **Paramètres → Ma Fire TV → Options pour les développeurs** et activez **Applications de sources inconnues** (ou pour **Downloader**).
2. Installez l'app gratuite **Downloader** depuis l'Appstore Amazon (ou Google Play sur Android TV).
3. Saisissez le lien direct vers `PlayOn-v1.1.59-FireStick-TV.apk`, téléchargez puis cliquez sur **Installer**.
4. Ouvrez PlayOn TV : saisissez l'adresse du serveur ou couplez votre écran avec le code à 6 chiffres.

**Option B — Sans installation (navigateur TV) :**
- Ouvrez **Amazon Silk** (Fire TV) ou votre navigateur TV et allez simplement sur `http://IP-DU-SERVEUR:3000/?mode=tv`.

### 7. Chromecast / Google Cast
- Aucune application à installer sur le Chromecast : ouvrez PlayOn sur Chrome, Edge ou Android Mobile, cliquez sur l'icône **Cast / TV** et sélectionnez votre téléviseur.
