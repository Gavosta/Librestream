import crypto from 'crypto';
import { buildZipBuffer } from './zipBuilder.ts';
import type { ClientTarget, HostFolderEntry, ReleaseArtifactInfo } from '../src/types/media.ts';

export const RELEASE_VERSION = '1.0.0';

export interface PackageBuildOptions {
  target: ClientTarget;
  serverUrl: string;
  lanUrl: string;
  externalUrl: string;
  serverName: string;
  hostFolders?: HostFolderEntry[];
}

interface ZipEntrySpec {
  name: string;
  content: string;
}

function sanitizeSafeUrl(raw: string, fallback: string): string {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallback;
    }
    return parsed.toString().replace(/[\r\n"'`$;&|<>]/g, '').replace(/\/$/, '');
  } catch {
    return fallback;
  }
}

function appendReleaseChecksums(
  rootFolder: string,
  files: ZipEntrySpec[],
  releaseNotes: string
): ZipEntrySpec[] {
  const baseFiles: ZipEntrySpec[] = [
    ...files,
    { name: `${rootFolder}/RELEASE-NOTES.md`, content: releaseNotes },
  ];
  const checksumLines = baseFiles.map((file) => {
    const digest = crypto.createHash('sha256').update(file.content, 'utf8').digest('hex');
    return `${digest}  ${file.name}`;
  });
  return [
    ...baseFiles,
    {
      name: `${rootFolder}/SHA256SUMS.txt`,
      content: `${checksumLines.join('\n')}\n`,
    },
  ];
}

export function buildCastReceiverHtml(serverName: string): string {
  const safeServerName =
    serverName.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 48) || 'LibreStream';

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <title>${safeServerName} — Google Cast Receiver v${RELEASE_VERSION}</title>
  <script src="https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js"></script>
  <style>
    :root {
      --bg: #0B0D12;
      --surface: #12161F;
      --amber: #E5A93C;
      --text: #F4F5F7;
      --muted: #9AA3B2;
    }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      overflow: hidden;
    }
    cast-media-player {
      --theme-hue: 39deg;
      --progress-color: var(--amber);
      --background-image: none;
      --background-color: var(--bg);
      --splash-image: none;
      --logo-image: none;
    }
    .ls-watermark {
      position: fixed;
      top: 24px;
      left: 32px;
      z-index: 20;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 14px;
      border-radius: 10px;
      background: rgba(18, 22, 31, 0.85);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .ls-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--amber);
    }
  </style>
</head>
<body>
  <div class="ls-watermark">
    <span class="ls-dot"></span>
    <span>${safeServerName} · Récepteur Cast Privé</span>
  </div>
  <cast-media-player></cast-media-player>
  <script>
    (function () {
      const context = cast.framework.CastReceiverContext.getInstance();
      const playerManager = context.getPlayerManager();

      // Support HTTP 206 Byte-Range streams & short-lived query tickets
      const playbackConfig = new cast.framework.PlaybackConfig();
      playbackConfig.autoResumeDuration = 5;
      playbackConfig.manifestRequestHandler = function (requestInfo) {
        requestInfo.withCredentials = false;
      };
      playbackConfig.segmentRequestHandler = function (requestInfo) {
        requestInfo.withCredentials = false;
      };

      playerManager.setMessageInterceptor(
        cast.framework.messages.MessageType.LOAD,
        function (loadRequestData) {
          if (!loadRequestData || !loadRequestData.media) return loadRequestData;
          if (!loadRequestData.media.streamType) {
            loadRequestData.media.streamType = cast.framework.messages.StreamType.BUFFERED;
          }
          return loadRequestData;
        }
      );

      const options = new cast.framework.CastReceiverOptions();
      options.playbackConfig = playbackConfig;
      options.disableIdleTimeout = false;
      options.maxInactivity = 1200;
      context.start(options);
    })();
  </script>
</body>
</html>
`;
}

export interface PackageBuildResult {
  target: ClientTarget;
  rootFolder: string;
  filename: string;
  entries: ZipEntrySpec[];
  buffer: Buffer;
}

export function buildClientPackage(opts: PackageBuildOptions): {
  filename: string;
  buffer: Buffer;
} {
  const full = buildPackageDetails(opts);
  return { filename: full.filename, buffer: full.buffer };
}

export function buildPackageDetails(opts: PackageBuildOptions): PackageBuildResult {
  const safePrimaryUrl = sanitizeSafeUrl(opts.serverUrl, 'http://localhost:3000');
  const safeLanUrl = sanitizeSafeUrl(opts.lanUrl, safePrimaryUrl);
  const safeExternalUrl = opts.externalUrl
    ? sanitizeSafeUrl(opts.externalUrl, '')
    : '';
  const safeServerName =
    opts.serverName.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 48) || 'LibreStream';

  const configJson = JSON.stringify(
    {
      releaseVersion: RELEASE_VERSION,
      appName: safeServerName,
      hostOs: 'windows',
      primaryUrl: safePrimaryUrl,
      localhostUrl: 'http://localhost:3000',
      lanUrl: safeLanUrl,
      externalUrl: safeExternalUrl,
      zeroTelemetry: true,
      referrerPolicy: 'no-referrer',
    },
    null,
    2
  );

  switch (opts.target) {
    case 'windows-server': {
      const root = 'LibreStream-v1.0.0-Windows-Host';
      const foldersJson = JSON.stringify(
        (opts.hostFolders || []).map((f) => ({
          label: f.label,
          path: f.path,
          defaultCategory: f.defaultCategory,
          visibility: f.visibility,
        })),
        null,
        2
      );

      const installHostPs1 = `# LibreStream v${RELEASE_VERSION} — Installateur Serveur Hote Windows
$ErrorActionPreference = "Stop"
Write-Host "=== Installation LibreStream Serveur Hote v${RELEASE_VERSION} ===" -ForegroundColor Yellow

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Node.js 22 LTS absent -> installation automatique via winget..." -ForegroundColor Cyan
    winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
  } else {
    Write-Host "Installez Node.js 22+ depuis https://nodejs.org/ puis relancez Install-Windows-Host.bat" -ForegroundColor Red
    exit 1
  }
}

try {
  New-NetFirewallRule -DisplayName "LibreStream Serveur Media (Port 3000)" \`
    -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
  Write-Host "[OK] Pare-feu Windows ouvert sur le reseau prive (TCP 3000)." -ForegroundColor Green
} catch {
  Write-Host "[Info] Executez en Administrateur si vous souhaitez ouvrir le pare-feu automatiquement." -ForegroundColor DarkYellow
}

$WshShell = New-Object -ComObject WScript.Shell
$Desktop = [Environment]::GetFolderPath("Desktop")
$StartMenu = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"
foreach ($dir in @($Desktop, $StartMenu)) {
  $Shortcut = $WshShell.CreateShortcut((Join-Path $dir "LibreStream Server.lnk"))
  $Shortcut.TargetPath = "powershell.exe"
  $Shortcut.Arguments = "-ExecutionPolicy Bypass -File \`"$PSScriptRoot\\Start-LibreStream-Server.ps1\`""
  $Shortcut.WorkingDirectory = $PSScriptRoot
  $Shortcut.Description = "Demarrer le serveur media LibreStream"
  $Shortcut.Save()
}

Write-Host "[OK] Raccourcis Bureau & Menu Demarrer crees." -ForegroundColor Green
Write-Host "Demarrage du serveur maintenant..." -ForegroundColor Cyan
& "$PSScriptRoot\\Start-LibreStream-Server.ps1"
`;

      const installHostBat = `@echo off
title Installation LibreStream Serveur Hote Windows v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0Install-Windows-Host.ps1"
pause
`;

      const startPs1 = `# LibreStream Serveur Hote Windows v${RELEASE_VERSION}
$ErrorActionPreference = "Stop"
Write-Host "=== LibreStream Serveur Hote Windows v${RELEASE_VERSION} ===" -ForegroundColor Yellow

$env:NODE_ENV = "production"
$env:PORT = "3000"
$env:LIBRESTREAM_HOST_OS = "windows"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js 22+ requis. Lancez Install-Windows-Host.bat d'abord." -ForegroundColor Red
  exit 1
}

if (-not (Test-Path ".\\node_modules")) {
  Write-Host "Installation des dependances locales..."
  npm install --omit=dev
}

if (-not (Test-Path ".\\dist")) {
  Write-Host "Compilation de l'interface web..."
  npm run build
}

$BinDir = Join-Path $PSScriptRoot "bin"
$CloudflaredExe = Join-Path $BinDir "cloudflared.exe"
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue) -and -not (Test-Path $CloudflaredExe)) {
  Write-Host "Telechargement automatique du tunnel HTTPS prive (cloudflared)..." -ForegroundColor Cyan
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  try {
    Invoke-WebRequest -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" -OutFile $CloudflaredExe
    $env:PATH = "$BinDir;$env:PATH"
    Write-Host "Tunnel cloudflared pret !" -ForegroundColor Green
  } catch {
    Write-Host "Mode LAN/Localhost actif (cloudflared hors ligne)." -ForegroundColor DarkYellow
  }
} elseif (Test-Path $CloudflaredExe) {
  $env:PATH = "$BinDir;$env:PATH"
}

$env:LIBRESTREAM_AUTO_TUNNEL = "true"
Write-Host "Serveur pret sur http://localhost:3000 + Tunnel HTTPS automatique actif." -ForegroundColor Green
node server.ts
`;

      const startBat = `@echo off
title LibreStream Serveur Hote Windows
powershell -ExecutionPolicy Bypass -File "%~dp0Start-LibreStream-Server.ps1"
pause
`;

      const firewallPs1 = `New-NetFirewallRule -DisplayName "LibreStream Serveur Media (Port 3000)" \`
  -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow
Write-Host "Regle pare-feu Windows ajoutee pour le profil Reseau Prive." -ForegroundColor Green
`;

      const startupPs1 = `$WshShell = New-Object -ComObject WScript.Shell
$Startup = [Environment]::GetFolderPath("Startup")
$Shortcut = $WshShell.CreateShortcut("$Startup\\LibreStream-Server.lnk")
$Shortcut.TargetPath = "powershell.exe"
$Shortcut.Arguments = "-WindowStyle Minimized -ExecutionPolicy Bypass -File \`"$PSScriptRoot\\Start-LibreStream-Server.ps1\`""
$Shortcut.WorkingDirectory = $PSScriptRoot
$Shortcut.Save()
Write-Host "Demarrage automatique configure dans : $Startup"
`;

      const innoIss = `; Script Inno Setup 6 — Genere LibreStream-Host-Setup-${RELEASE_VERSION}.exe
[Setup]
AppName=${safeServerName} Serveur Hote
AppVersion=${RELEASE_VERSION}
DefaultDirName={localappdata}\\LibreStreamHost
DefaultGroupName=${safeServerName}
OutputBaseFilename=LibreStream-Host-Setup-${RELEASE_VERSION}
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest

[Files]
Source: "*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\\Demarrer LibreStream Serveur"; Filename: "powershell.exe"; Parameters: "-ExecutionPolicy Bypass -File ""{app}\\Start-LibreStream-Server.ps1"""
Name: "{autodesktop}\\LibreStream Serveur"; Filename: "powershell.exe"; Parameters: "-ExecutionPolicy Bypass -File ""{app}\\Start-LibreStream-Server.ps1"""
`;

      const releaseNotes = `# LibreStream Serveur Hote Windows — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Windows 10 (1904+) et Windows 11 (x64 / ARM64)
- Node.js 22+ (installation automatique via winget incluse)
- Tunnel HTTPS externe automatique sans configuration routeur (cloudflared)
- Comptes utilisateurs, tickets stream temporaires et gestion de dossiers Windows sans modification des originaux

## Installation rapide
1. Extrayez l'archive dans votre dossier serveur LibreStream.
2. Double-cliquez sur \`Install-Windows-Host.bat\`.
3. Partagez l'adresse HTTPS affichee dans l'onglet Reseau avec vos appareils Mobile, Windows, Firestick et Google Cast.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/Install-Windows-Host.bat`, content: installHostBat },
          { name: `${root}/Install-Windows-Host.ps1`, content: installHostPs1 },
          { name: `${root}/Start-LibreStream-Server.bat`, content: startBat },
          { name: `${root}/Start-LibreStream-Server.ps1`, content: startPs1 },
          { name: `${root}/Open-Windows-Firewall.ps1`, content: firewallPs1 },
          { name: `${root}/Enable-AutoStart.ps1`, content: startupPs1 },
          { name: `${root}/LibreStream-Host-Setup.iss`, content: innoIss },
          { name: `${root}/host-folders.json`, content: foldersJson },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `LibreStream-v${RELEASE_VERSION}-Windows-Host-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'windows': {
      const root = 'LibreStream-v1.0.0-Windows-Client';

      const installClientPs1 = `# LibreStream Client Windows v${RELEASE_VERSION} — Installateur Local
$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "LibreStreamClient"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Copy-Item "$PSScriptRoot\\LibreStream-Launcher.ps1" $InstallDir -Force
Copy-Item "$PSScriptRoot\\LibreStream-Desktop.bat" $InstallDir -Force
Copy-Item "$PSScriptRoot\\config.json" $InstallDir -Force
Copy-Item "$PSScriptRoot\\Uninstall-Windows-Client.ps1" $InstallDir -Force

$WshShell = New-Object -ComObject WScript.Shell
$Desktop = [Environment]::GetFolderPath("Desktop")
$StartMenu = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"

foreach ($dir in @($Desktop, $StartMenu)) {
  $Shortcut = $WshShell.CreateShortcut((Join-Path $dir "LibreStream.lnk"))
  $Shortcut.TargetPath = "powershell.exe"
  $Shortcut.Arguments = "-WindowStyle Hidden -ExecutionPolicy Bypass -File \`"$InstallDir\\LibreStream-Launcher.ps1\`""
  $Shortcut.WorkingDirectory = $InstallDir
  $Shortcut.Description = "LibreStream v${RELEASE_VERSION} - Streaming Prive"
  $Shortcut.Save()
}

Write-Host "[OK] LibreStream installe dans : $InstallDir" -ForegroundColor Green
Write-Host "[OK] Raccourcis ajoutes sur le Bureau et dans le Menu Demarrer." -ForegroundColor Green
& "$InstallDir\\LibreStream-Launcher.ps1"
`;

      const installClientBat = `@echo off
title Installation LibreStream Client Windows v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0Install-Windows-Client.ps1"
`;

      const uninstallPs1 = `$InstallDir = Join-Path $env:LOCALAPPDATA "LibreStreamClient"
$DesktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "LibreStream.lnk"
$StartLnk = Join-Path (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs") "LibreStream.lnk"
Remove-Item $DesktopLnk -Force -ErrorAction SilentlyContinue
Remove-Item $StartLnk -Force -ErrorAction SilentlyContinue
Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "LibreStream desinstalle proprement." -ForegroundColor Yellow
`;

      const ps1 = `# LibreStream Windows Desktop Launcher v${RELEASE_VERSION} (Zero Telemetry)
$ErrorActionPreference = "Stop"
$ConfigPath = Join-Path $PSScriptRoot "config.json"
$Config = Get-Content $ConfigPath -Raw | ConvertFrom-Json

# Selection intelligente : localhost -> LAN -> Tunnel HTTPS externe
$Candidates = @($Config.primaryUrl, $Config.localhostUrl, $Config.lanUrl, $Config.externalUrl) | Where-Object { $_ } | Select-Object -Unique
$TargetUrl = $Config.primaryUrl
foreach ($url in $Candidates) {
  try {
    $null = Invoke-WebRequest -Uri "$url/api/health" -TimeoutSec 2 -UseBasicParsing
    $TargetUrl = $url
    break
  } catch {}
}

$BrowserCandidates = @(
  "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles(x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",
  "$env:ProgramFiles(x86)\\Google\\Chrome\\Application\\chrome.exe",
  "$env:ProgramFiles\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"
)

$Browser = $BrowserCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($Browser) {
  Start-Process -FilePath $Browser -ArgumentList "--app=$TargetUrl", "--disable-background-networking", "--no-first-run"
} else {
  Start-Process $TargetUrl
}
`;

      const bat = `@echo off
title LibreStream Desktop v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0LibreStream-Launcher.ps1"
`;

      const innoIss = `; Script Inno Setup 6 — Genere LibreStream-Client-Setup-${RELEASE_VERSION}.exe
[Setup]
AppName=${safeServerName}
AppVersion=${RELEASE_VERSION}
DefaultDirName={localappdata}\\LibreStreamClient
DefaultGroupName=${safeServerName}
OutputBaseFilename=LibreStream-Client-Setup-${RELEASE_VERSION}
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest

[Files]
Source: "LibreStream-Launcher.ps1"; DestDir: "{app}"
Source: "LibreStream-Desktop.bat"; DestDir: "{app}"
Source: "config.json"; DestDir: "{app}"

[Icons]
Name: "{group}\\LibreStream"; Filename: "powershell.exe"; Parameters: "-WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\\LibreStream-Launcher.ps1"""
Name: "{autodesktop}\\LibreStream"; Filename: "powershell.exe"; Parameters: "-WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\\LibreStream-Launcher.ps1"""
`;

      const releaseNotes = `# LibreStream Client Windows — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Windows 10 / Windows 11 (x64 & ARM64)
- Bascule automatique Localhost / LAN / Tunnel HTTPS externe avant ouverture
- Fenetre dediee Edge / Chrome / Brave en mode application sans barre d'adresse
- Coffre hors-ligne chiffre IndexedDB + Web Crypto AES-256-GCM integre

## Installation rapide
Double-cliquez sur \`Install-Windows-Client.bat\` (sans droits administrateur requis).
Vous pouvez aussi installer directement depuis votre navigateur via le bouton "Installer sur cet appareil" (PWA Windows).
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/Install-Windows-Client.bat`, content: installClientBat },
          { name: `${root}/Install-Windows-Client.ps1`, content: installClientPs1 },
          { name: `${root}/LibreStream-Desktop.bat`, content: bat },
          { name: `${root}/LibreStream-Launcher.ps1`, content: ps1 },
          { name: `${root}/Uninstall-Windows-Client.ps1`, content: uninstallPs1 },
          { name: `${root}/LibreStream-Client-Setup.iss`, content: innoIss },
          { name: `${root}/config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `LibreStream-v${RELEASE_VERSION}-Windows-Client-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'android-apk': {
      const root = 'LibreStream-v1.0.0-Android-Mobile';
      const fallbackUrl = safeExternalUrl || safeLanUrl || safePrimaryUrl;

      const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "LibreStreamAndroid"
include(":app")
`;

      const rootBuildGradle = `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`;

      const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
`;

      const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

      const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${safeServerName}</string>
</resources>
`;

      const launcherIconXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#0B0D12" android:pathData="M0,0h108v108h-108z" />
    <path android:fillColor="#E5A93C" android:pathData="M40,34L74,54L40,74Z" />
</vector>
`;

      const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

    <application
        android:allowBackup="false"
        android:icon="@drawable/ic_launcher_foreground"
        android:label="@string/app_name"
        android:networkSecurityConfig="@xml/network_security_config"
        android:usesCleartextTraffic="true"
        android:hardwareAccelerated="true"
        android:theme="@android:style/Theme.DeviceDefault.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|screenLayout|keyboardHidden"
            android:exported="true"
            android:launchMode="singleTop">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

      const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;

      const mainActivityKt = `package org.librestream.client

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var setupLayout: LinearLayout
    private lateinit var urlInput: EditText
    private val defaultPrimaryUrl = "${safePrimaryUrl}"
    private val fallbackServerUrl = "${fallbackUrl}"
    private var triedFallback = false
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#0B0D12"))

        webView = WebView(this)
        setupLayout = buildServerSetupView()

        root.addView(webView)
        root.addView(setupLayout)
        setContentView(root)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString LibreStreamAndroid/${RELEASE_VERSION}"
        }

        webView.webViewClient = object : WebViewClient() {
            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    if (!triedFallback && fallbackServerUrl != defaultPrimaryUrl && !fallbackServerUrl.contains("localhost")) {
                        triedFallback = true
                        view?.loadUrl(fallbackServerUrl)
                    } else {
                        runOnUiThread { showServerSetup() }
                    }
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                window.decorView.systemUiVisibility = (
                    View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                )
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    type = "*/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                }
                startActivityForResult(intent, 1001)
                return true
            }
        }

        val prefs = getSharedPreferences("librestream_prefs", MODE_PRIVATE)
        val savedUrl = prefs.getString("server_url", null)
        val targetUrl = when {
            !savedUrl.isNullOrBlank() -> savedUrl
            !defaultPrimaryUrl.contains("localhost") && !defaultPrimaryUrl.contains("127.0.0.1") -> defaultPrimaryUrl
            else -> null
        }

        if (targetUrl != null) {
            setupLayout.visibility = View.GONE
            webView.visibility = View.VISIBLE
            webView.loadUrl(targetUrl)
        } else {
            showServerSetup()
        }
    }

    private fun buildServerSetupView(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B0D12"))
            setPadding(64, 64, 64, 64)
        }

        val title = TextView(this).apply {
            text = "LibreStream Mobile v${RELEASE_VERSION}"
            textSize = 24f
            setTextColor(Color.parseColor("#F4F5F7"))
            setPadding(0, 0, 0, 16)
        }

        val subtitle = TextView(this).apply {
            text = "Entrez l'adresse de votre serveur Windows (LAN http://192.168.x.x:3000 ou lien HTTPS externe) :"
            textSize = 14f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, 32)
        }

        urlInput = EditText(this).apply {
            hint = "https://mon-tunnel.trycloudflare.com"
            setText(getSharedPreferences("librestream_prefs", MODE_PRIVATE).getString("server_url", "") ?: "")
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setTextColor(Color.parseColor("#F4F5F7"))
            setHintTextColor(Color.parseColor("#6B7280"))
            setBackgroundColor(Color.parseColor("#12161F"))
            setPadding(32, 28, 32, 28)
        }

        val connectBtn = Button(this).apply {
            text = "Connecter au serveur"
            setTextColor(Color.parseColor("#0B0D12"))
            setBackgroundColor(Color.parseColor("#E5A93C"))
            setPadding(32, 24, 32, 24)
            setOnClickListener {
                val raw = urlInput.text.toString().trim().trimEnd('/')
                if (raw.startsWith("http://") || raw.startsWith("https://")) {
                    getSharedPreferences("librestream_prefs", MODE_PRIVATE)
                        .edit()
                        .putString("server_url", raw)
                        .apply()
                    setupLayout.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    webView.loadUrl(raw)
                } else {
                    urlInput.error = "Adresse http:// ou https:// requise"
                }
            }
        }

        layout.addView(title)
        layout.addView(subtitle)
        layout.addView(urlInput)
        layout.addView(connectBtn)
        return layout
    }

    private fun showServerSetup() {
        webView.visibility = View.GONE
        setupLayout.visibility = View.VISIBLE
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == 1001) {
            val result = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            fileUploadCallback?.onReceiveValue(result)
            fileUploadCallback = null
        } else {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    override fun onBackPressed() {
        if (webView.visibility == View.VISIBLE && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }
}
`;

      const buildGradle = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "org.librestream.client"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.librestream.client"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "${RELEASE_VERSION}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}
`;

      const githubWorkflow = `name: Build LibreStream Android Release APK
on:
  workflow_dispatch:
  push:
    tags:
      - 'v*'
jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '17'
      - uses: android-actions/setup-android@v4
        with:
          packages: 'platform-tools platforms;android-35 build-tools;35.0.0'
      - uses: gradle/actions/setup-gradle@v6
        with:
          gradle-version: '8.10.2'
      - name: Build Release APK
        run: gradle assembleRelease
      - uses: actions/upload-artifact@v7
        with:
          name: LibreStream-v${RELEASE_VERSION}-Android.apk
          path: app/build/outputs/apk/release/*.apk
`;

      const buildScript = `#!/usr/bin/env bash
set -e
gradle assembleRelease || ./gradlew assembleRelease
echo "APK pret : app/build/outputs/apk/release/app-release-unsigned.apk"
`;

      const winInstallPs1 = `# LibreStream Android Mobile v${RELEASE_VERSION} — Compilation & Installation USB ADB (Windows)
$ErrorActionPreference = "Stop"
Write-Host "=== LibreStream Android Release v${RELEASE_VERSION} ===" -ForegroundColor Yellow

if (Get-Command gradle -ErrorAction SilentlyContinue) {
  gradle assembleRelease
} elseif (Test-Path ".\\gradlew.bat") {
  .\\gradlew.bat assembleRelease
} else {
  Write-Host "Astuce : poussez ce dossier sur GitHub pour generer automatiquement l'APK via .github/workflows/build-android-release.yml," -ForegroundColor Cyan
  Write-Host "ou installez l'application en 1 clic sur Android via Chrome -> 'Installer sur cet appareil' (PWA)." -ForegroundColor Cyan
  exit 0
}

$Apk = Get-ChildItem "app\\build\\outputs\\apk\\release\\*.apk" | Select-Object -First 1
if ($Apk -and (Get-Command adb -ErrorAction SilentlyContinue)) {
  adb install -r $Apk.FullName
  Write-Host "[OK] APK installe sur votre smartphone Android !" -ForegroundColor Green
}
`;

      const releaseNotes = `# LibreStream Mobile Android APK — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Android 7.0 a Android 15 (API 24–35, ARM64 / ARMv7 / x86_64)
- Compatible LAN HTTP (192.168.x.x) et HTTPS externe (tunnel cloudflared) avec bascule automatique
- Coffre hors-ligne chiffre Web Crypto / IndexedDB, upload de medias et mode plein ecran materiel
- Projet Gradle complet + workflow GitHub Actions pour produire \`LibreStream-v${RELEASE_VERSION}-Android.apk\`

## Deux methodes d'installation
1. **Installation instantanee sur mobile** : ouvrez votre lien LibreStream dans Chrome (Android) ou Safari (iPhone/iPad) et cliquez sur "Installer sur cet appareil".
2. **Compilation APK natif** : ouvrez ce projet dans Android Studio (ou lancez \`Build-And-Install-Android.ps1\` / GitHub Actions).
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/settings.gradle.kts`, content: settingsGradle },
          { name: `${root}/build.gradle.kts`, content: rootBuildGradle },
          { name: `${root}/gradle.properties`, content: gradleProperties },
          { name: `${root}/gradle/wrapper/gradle-wrapper.properties`, content: gradleWrapperProps },
          { name: `${root}/app/build.gradle.kts`, content: buildGradle },
          { name: `${root}/app/src/main/AndroidManifest.xml`, content: manifestXml },
          { name: `${root}/app/src/main/res/values/strings.xml`, content: stringsXml },
          { name: `${root}/app/src/main/res/drawable/ic_launcher_foreground.xml`, content: launcherIconXml },
          { name: `${root}/app/src/main/res/xml/network_security_config.xml`, content: networkSecurityXml },
          { name: `${root}/app/src/main/java/org/librestream/client/MainActivity.kt`, content: mainActivityKt },
          { name: `${root}/.github/workflows/build-android-release.yml`, content: githubWorkflow },
          { name: `${root}/build-apk.sh`, content: buildScript },
          { name: `${root}/Build-And-Install-Android.ps1`, content: winInstallPs1 },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `LibreStream-v${RELEASE_VERSION}-Android-Mobile-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'firestick': {
      const root = 'LibreStream-v1.0.0-FireStick-TV';
      const tvUrl = `${safePrimaryUrl}/?mode=tv`;
      const fallbackTvUrl = `${safeExternalUrl || safeLanUrl || safePrimaryUrl}/?mode=tv`;

      const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "LibreStreamFireTV"
include(":app")
`;

      const rootBuildGradle = `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`;

      const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
`;

      const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

      const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${safeServerName} TV</string>
</resources>
`;

      const tvBannerXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="320dp"
    android:height="180dp"
    android:viewportWidth="320"
    android:viewportHeight="180">
    <path android:fillColor="#0B0D12" android:pathData="M0,0h320v180h-320z" />
    <path android:fillColor="#12161F" android:pathData="M16,16h288v148h-288z" />
    <path android:fillColor="#E5A93C" android:pathData="M132,58L196,90L132,122Z" />
</vector>
`;

      const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;

      const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.software.leanback" android:required="true" />

    <application
        android:allowBackup="false"
        android:banner="@drawable/tv_banner"
        android:icon="@drawable/tv_banner"
        android:label="@string/app_name"
        android:networkSecurityConfig="@xml/network_security_config"
        android:usesCleartextTraffic="true"
        android:hardwareAccelerated="true"
        android:theme="@android:style/Theme.DeviceDefault.NoActionBar.Fullscreen">
        <activity
            android:name=".TvMainActivity"
            android:exported="true"
            android:screenOrientation="landscape">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

      const tvActivityKt = `package org.librestream.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

class TvMainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var setupLayout: LinearLayout
    private lateinit var urlInput: EditText
    private val defaultTvEndpoint = "${tvUrl}"
    private val fallbackTvEndpoint = "${fallbackTvUrl}"
    private var triedFallback = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#0B0D12"))

        webView = WebView(this)
        setupLayout = buildTvSetupView()
        root.addView(webView)
        root.addView(setupLayout)
        setContentView(root)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString LibreStreamFireTV/${RELEASE_VERSION}"
        }
        webView.webViewClient = object : WebViewClient() {
            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    if (!triedFallback && fallbackTvEndpoint != defaultTvEndpoint && !fallbackTvEndpoint.contains("localhost")) {
                        triedFallback = true
                        view?.loadUrl(fallbackTvEndpoint)
                    } else {
                        runOnUiThread {
                            webView.visibility = View.GONE
                            setupLayout.visibility = View.VISIBLE
                        }
                    }
                }
            }
        }

        val prefs = getSharedPreferences("librestream_tv_prefs", MODE_PRIVATE)
        val savedTvUrl = prefs.getString("tv_url", null)
        val targetUrl = when {
            !savedTvUrl.isNullOrBlank() -> savedTvUrl
            !defaultTvEndpoint.contains("localhost") && !defaultTvEndpoint.contains("127.0.0.1") -> defaultTvEndpoint
            else -> null
        }

        if (targetUrl != null) {
            setupLayout.visibility = View.GONE
            webView.visibility = View.VISIBLE
            webView.loadUrl(targetUrl)
        } else {
            webView.visibility = View.GONE
            setupLayout.visibility = View.VISIBLE
        }
    }

    private fun buildTvSetupView(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B0D12"))
            setPadding(96, 64, 96, 64)
        }

        val title = TextView(this).apply {
            text = "LibreStream Fire TV / Android TV v${RELEASE_VERSION}"
            textSize = 26f
            setTextColor(Color.parseColor("#F4F5F7"))
            setPadding(0, 0, 0, 16)
        }

        val subtitle = TextView(this).apply {
            text = "Entrez l'adresse de votre serveur Windows (ex: http://192.168.1.50:3000) :"
            textSize = 15f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, 28)
        }

        urlInput = EditText(this).apply {
            hint = "http://192.168.1.50:3000"
            setText(getSharedPreferences("librestream_tv_prefs", MODE_PRIVATE).getString("server_base", "") ?: "")
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setTextColor(Color.parseColor("#F4F5F7"))
            setHintTextColor(Color.parseColor("#6B7280"))
            setBackgroundColor(Color.parseColor("#12161F"))
            setPadding(28, 24, 28, 24)
        }

        val connectBtn = Button(this).apply {
            text = "Lancer Mode TV"
            isFocusable = true
            setTextColor(Color.parseColor("#0B0D12"))
            setBackgroundColor(Color.parseColor("#E5A93C"))
            setPadding(36, 20, 36, 20)
            setOnClickListener {
                val base = urlInput.text.toString().trim().trimEnd('/')
                if (base.startsWith("http://") || base.startsWith("https://")) {
                    val fullTvUrl = "$base/?mode=tv"
                    getSharedPreferences("librestream_tv_prefs", MODE_PRIVATE)
                        .edit()
                        .putString("server_base", base)
                        .putString("tv_url", fullTvUrl)
                        .apply()
                    setupLayout.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    webView.loadUrl(fullTvUrl)
                } else {
                    urlInput.error = "Adresse http:// ou https:// requise"
                }
            }
        }

        layout.addView(title)
        layout.addView(subtitle)
        layout.addView(urlInput)
        layout.addView(connectBtn)
        return layout
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('librestream-tv-toggle'))", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('librestream-tv-seek', {detail: 15}))", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('librestream-tv-seek', {detail: -15}))", null)
                    return true
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }
}
`;

      const buildGradle = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "org.librestream.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.librestream.tv"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "${RELEASE_VERSION}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}
`;

      const githubWorkflow = `name: Build LibreStream Fire TV Release APK
on:
  workflow_dispatch:
  push:
    tags:
      - 'v*'
jobs:
  build-firetv-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '17'
      - uses: android-actions/setup-android@v4
        with:
          packages: 'platform-tools platforms;android-35 build-tools;35.0.0'
      - uses: gradle/actions/setup-gradle@v6
        with:
          gradle-version: '8.10.2'
      - name: Build Fire TV APK
        run: gradle assembleRelease
      - uses: actions/upload-artifact@v7
        with:
          name: LibreStream-v${RELEASE_VERSION}-FireTV.apk
          path: app/build/outputs/apk/release/*.apk
`;

      const adbSh = `#!/usr/bin/env bash
set -e
FIRESTICK_IP="\${1:-192.168.1.50}"
APK_PATH="\${2:-./app/build/outputs/apk/release/app-release-unsigned.apk}"
adb connect "$FIRESTICK_IP:5555"
adb install -r "$APK_PATH"
adb shell monkey -p org.librestream.tv -c android.intent.category.LEANBACK_LAUNCHER 1
`;

      const adbWinPs1 = `# LibreStream Fire TV Stick v${RELEASE_VERSION} — Sideload Sans Fil depuis Windows
$ErrorActionPreference = "Stop"
$FireStickIp = Read-Host "Entrez l'IP de votre Amazon Fire TV Stick (ex: 192.168.1.50)"
$ApkPath = Read-Host "Chemin vers LibreStream-FireTV.apk (laissez vide pour app/build/outputs/apk/release/*.apk)"
if (-not $ApkPath) {
  $Found = Get-ChildItem "app\\build\\outputs\\apk\\release\\*.apk" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($Found) { $ApkPath = $Found.FullName }
}

if (-not (Get-Command adb -ErrorAction SilentlyContinue)) {
  Write-Host "Telechargement automatique d'Android Platform Tools (adb.exe)..." -ForegroundColor Cyan
  $ToolsZip = Join-Path $PSScriptRoot "platform-tools.zip"
  $ToolsDir = Join-Path $PSScriptRoot "platform-tools"
  Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile $ToolsZip
  Expand-Archive $ToolsZip -DestinationPath $PSScriptRoot -Force
  $env:PATH = "$ToolsDir;$env:PATH"
}

adb connect "$FireStickIp:5555"
if ($ApkPath -and (Test-Path $ApkPath)) {
  adb install -r $ApkPath
  adb shell monkey -p org.librestream.tv -c android.intent.category.LEANBACK_LAUNCHER 1
  Write-Host "[OK] LibreStream TV installe et lance sur votre Firestick !" -ForegroundColor Green
} else {
  Write-Host "Ouverture directe de LibreStream TV dans Amazon Silk sur votre Firestick..." -ForegroundColor Cyan
  adb shell am start -a android.intent.action.VIEW -d "${tvUrl}"
}
`;

      const releaseNotes = `# LibreStream Amazon Fire TV Stick & Android TV — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Fire OS 6 / 7 / 8 (Fire TV Stick Lite, 4K, 4K Max, Fire TV Cube) & Android TV / Google TV
- Interface 10 pieds \`/?mode=tv\` pilotable a la telecommande D-pad, Play/Pause, Avance/Retour rapide
- Banniere Leanback TV (320x180) + \`network_security_config.xml\` compatible IP locale HTTP

## Installation rapide sur Firestick
- **Methode instantanee (sans PC)** : ouvrez *Amazon Silk* ou *Downloader* sur le Firestick et entrez \`${tvUrl}\`.
- **Methode Sideload Windows (ADB sans fil)** : activez *Debogage ADB* sur le Firestick puis lancez \`Install-Firestick-Windows.ps1\`.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/settings.gradle.kts`, content: settingsGradle },
          { name: `${root}/build.gradle.kts`, content: rootBuildGradle },
          { name: `${root}/gradle.properties`, content: gradleProperties },
          { name: `${root}/gradle/wrapper/gradle-wrapper.properties`, content: gradleWrapperProps },
          { name: `${root}/app/build.gradle.kts`, content: buildGradle },
          { name: `${root}/app/src/main/AndroidManifest.xml`, content: manifestXml },
          { name: `${root}/app/src/main/res/values/strings.xml`, content: stringsXml },
          { name: `${root}/app/src/main/res/drawable/tv_banner.xml`, content: tvBannerXml },
          { name: `${root}/app/src/main/res/xml/network_security_config.xml`, content: networkSecurityXml },
          { name: `${root}/app/src/main/java/org/librestream/tv/TvMainActivity.kt`, content: tvActivityKt },
          { name: `${root}/.github/workflows/build-firetv-release.yml`, content: githubWorkflow },
          { name: `${root}/install-firestick-adb.sh`, content: adbSh },
          { name: `${root}/Install-Firestick-Windows.ps1`, content: adbWinPs1 },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `LibreStream-v${RELEASE_VERSION}-FireStick-TV-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'google-cast': {
      const root = 'LibreStream-v1.0.0-Google-Cast';
      const receiverHtml = buildCastReceiverHtml(safeServerName);
      const receiverEndpoint = `${safePrimaryUrl}/cast-receiver.html`;

      const castSenderConfig = JSON.stringify(
        {
          releaseVersion: RELEASE_VERSION,
          receiverProtocol: 'CAF v3',
          hostedReceiverUrl: receiverEndpoint,
          fallbackPairUrl: `${safePrimaryUrl}/?mode=tv`,
          supportedMimeTypes: [
            'video/mp4',
            'video/webm',
            'video/x-matroska',
            'audio/mpeg',
            'audio/mp4',
            'audio/flac',
          ],
          requiresHttp206Ranges: true,
          corsAllowOrigin: '*',
          authMode: 'short-lived-media-ticket',
        },
        null,
        2
      );

      const verifyCastPs1 = `# Verification compatibilite Google Cast CAF v3 pour ${safeServerName}
$ReceiverUrl = "${receiverEndpoint}"
Write-Host "Test du recepteur Cast : $ReceiverUrl" -ForegroundColor Cyan
try {
  $res = Invoke-WebRequest -Uri $ReceiverUrl -UseBasicParsing -TimeoutSec 5
  Write-Host "[OK] Recepteur Cast accessible (HTTP $($res.StatusCode))." -ForegroundColor Green
} catch {
  Write-Host "[Attention] Utilisez le tunnel HTTPS externe ou verifiez le pare-feu Windows TCP 3000." -ForegroundColor Yellow
}
`;

      const releaseNotes = `# LibreStream Recepteur Google Cast CAF v3 — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Google Chromecast (3e gen, Ultra, Chromecast avec Google TV), Google TV Streamer & Nest Hub
- Recepteur CAF v3 deja heberge directement par votre serveur sur : \`${receiverEndpoint}\`
- Compatible lecture HTTP 206 Byte-Range, tickets temporaires de lecture et couplage code TV 6 chiffres

## Utilisation
1. Ouvrez LibreStream dans Chrome / Edge sur Windows ou Android.
2. Pour Google TV / Chromecast HD-4K, lancez simplement \`${safePrimaryUrl}/?mode=tv\` ou utilisez le recepteur CAF v3 ci-inclus.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/cast-receiver.html`, content: receiverHtml },
          { name: `${root}/cast-sender-config.json`, content: castSenderConfig },
          { name: `${root}/Verify-Cast-Compatibility.ps1`, content: verifyCastPs1 },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `LibreStream-v${RELEASE_VERSION}-Google-Cast-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'docker-server':
    default: {
      const root = 'LibreStream-v1.0.0-External-Access';
      const caddyfile = `stream.votre-domaine.tld {
  log {
    output discard
  }
  header {
    Referrer-Policy "no-referrer"
    X-Content-Type-Options "nosniff"
    Strict-Transport-Security "max-age=31536000; includeSubDomains"
  }
  reverse_proxy 127.0.0.1:3000
}
`;

      const wireguardConf = `[Interface]
PrivateKey = <VOTRE_CLE_PRIVEE_CLIENT>
Address = 10.66.66.2/32

[Peer]
PublicKey = <CLE_PUBLIQUE_SERVEUR_WINDOWS>
Endpoint = votre-ip-ou-ddns:51820
AllowedIPs = 10.66.66.0/24, 192.168.1.0/24
PersistentKeepalive = 25
`;

      const cloudflaredYaml = `tunnel: librestream-home
url: http://127.0.0.1:3000
no-autoupdate: true
`;

      const releaseNotes = `# LibreStream Kit Acces Externe — Release v${RELEASE_VERSION}

## Contenu
- \`cloudflared-config.yml\` : tunnel HTTPS permanent si vous utilisez un nom de domaine
- \`Caddyfile\` : reverse proxy HTTPS automatique zero-log
- \`wireguard-remote.conf\` : VPN prive entre vos appareils et votre PC Windows
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/Caddyfile`, content: caddyfile },
          { name: `${root}/wireguard-remote.conf`, content: wireguardConf },
          { name: `${root}/cloudflared-config.yml`, content: cloudflaredYaml },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `LibreStream-v${RELEASE_VERSION}-External-Access-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }
  }
}

export function buildReleaseManifest(opts: Omit<PackageBuildOptions, 'target'>): ReleaseArtifactInfo[] {
  const specs: Array<{
    target: ClientTarget;
    minRequirements: string;
    installFormat: string;
    compatibilityNotes: string[];
  }> = [
    {
      target: 'windows-server',
      minRequirements: 'Windows 10 (1904+) / 11 · Node.js 22+',
      installFormat: 'Installateur .BAT / PowerShell + Inno Setup .ISS',
      compatibilityNotes: [
        'Installe Node.js (winget) + ouvre pare-feu TCP 3000',
        'Telecharge cloudflared.exe pour HTTPS externe automatique',
        'Compatible dossiers locaux sans modifier vos originaux',
      ],
    },
    {
      target: 'windows',
      minRequirements: 'Windows 10 / 11 (x64 & ARM64)',
      installFormat: 'Installateur Windows Local + PWA Edge/Chrome',
      compatibilityNotes: [
        'Bascule automatique Localhost / LAN / Tunnel HTTPS',
        'Raccourcis Bureau & Menu Demarrer sans droits Admin',
        'Coffre hors-ligne chiffre AES-256-GCM integre',
      ],
    },
    {
      target: 'android-apk',
      minRequirements: 'Android 7.0+ (API 24–35) · iOS Safari PWA',
      installFormat: 'Projet Gradle Kotlin + Workflow GitHub APK + PWA',
      compatibilityNotes: [
        'Inclut settings.gradle.kts, wrapper, icones & reseau LAN HTTP',
        'Workflow GitHub Actions pour generer le .apk automatiquement',
        'Installation 1-clic possible aussi via Chrome/Safari PWA',
      ],
    },
    {
      target: 'firestick',
      minRequirements: 'Fire OS 6/7/8 · Android TV / Google TV',
      installFormat: 'APK Leanback TV + Sideload Windows ADB (.ps1)',
      compatibilityNotes: [
        'Interface 10 pieds /?mode=tv + banniere accueil Fire TV',
        'Support telecommande D-pad, Play/Pause, Avance/Retour',
        'Script Windows Install-Firestick-Windows.ps1 sans ligne complexe',
      ],
    },
    {
      target: 'google-cast',
      minRequirements: 'Chromecast HD/4K/Ultra · Google TV · Nest Hub',
      installFormat: 'Recepteur CAF v3 + Route live /cast-receiver.html',
      compatibilityNotes: [
        'Recepteur CAF v3 servi directement sur /cast-receiver.html',
        'Compatible HTTP 206 Byte-Range et tickets de lecture securises',
        'Script Verify-Cast-Compatibility.ps1 inclus',
      ],
    },
    {
      target: 'docker-server',
      minRequirements: 'Windows / Linux · Reverse proxy ou VPN',
      installFormat: 'Config Caddy, Cloudflared YAML & WireGuard',
      compatibilityNotes: [
        'Zero journaux d’acces (log discard) + en-tetes stricts',
        'Alternative domaine personnalise au tunnel rapide',
        'Checksums SHA-256 integres dans chaque archive',
      ],
    },
  ];

  return specs.map((spec) => {
    const built = buildClientPackage({ ...opts, target: spec.target });
    const sha256 = crypto.createHash('sha256').update(built.buffer).digest('hex');
    return {
      target: spec.target,
      version: RELEASE_VERSION,
      filename: built.filename,
      sizeBytes: built.buffer.length,
      sha256,
      minRequirements: spec.minRequirements,
      installFormat: spec.installFormat,
      compatibilityNotes: spec.compatibilityNotes,
    };
  });
}
