import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { buildZipBuffer } from './zipBuilder.ts';
import type { ClientTarget, HostFolderEntry, ReleaseArtifactInfo } from '../src/types/media.ts';

export const RELEASE_VERSION = '1.1.39';
const [verMaj = 1, verMin = 0, verPat = 0] = RELEASE_VERSION.split('.').map(
  (part) => parseInt(part, 10) || 0
);
export const RELEASE_VERSION_CODE = Math.max(1, verMaj * 10000 + verMin * 100 + verPat);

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
    serverName.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 48) || 'PlayOn';

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="referrer" content="no-referrer" />
  <title>${safeServerName} — Google Cast Receiver v${RELEASE_VERSION}</title>
  <script src="https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js"></script>
  <style>
    :root {
      --bg: #090B10;
      --surface: #11151E;
      --accent: #FB923C;
      --text: #F4F5F7;
      --muted: #9AA3B2;
    }
    html, body {
      margin: 0;
      width: 100%;
      height: 100dvh;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      overflow: hidden;
    }
    cast-media-player {
      display: block;
      width: 100vw;
      height: 100dvh;
      --theme-hue: 25deg;
      --progress-color: var(--accent);
      --background-image: none;
      --background-color: var(--bg);
      --splash-image: none;
      --logo-image: none;
    }
    .po-watermark {
      position: fixed;
      top: max(20px, 4vh);
      left: max(24px, 4vw);
      z-index: 20;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 14px;
      border-radius: 12px;
      background: rgba(17, 21, 30, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .po-dot {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: linear-gradient(180deg, #FDE047 0%, #FB923C 55%, #FB7185 100%);
    }
  </style>
</head>
<body>
  <div class="po-watermark">
    <span class="po-dot"></span>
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

export function buildAppleMobileConfig(opts: {
  serverUrl: string;
  serverName: string;
}): string {
  const safeUrl = sanitizeSafeUrl(opts.serverUrl, 'http://localhost:3000');
  const clientUrl = `${safeUrl}/?mode=client`;
  const safeName =
    opts.serverName.replace(/[<>&"']/g, '').replace(/[^a-zA-Z0-9 _.-]/g, '').trim().slice(0, 40) ||
    'PlayOn';

  const hashHex = crypto.createHash('sha256').update(clientUrl).digest('hex');
  const formatUuid = (hex: string) =>
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`.toUpperCase();
  const rootUuid = formatUuid(hashHex);
  const clipUuid = formatUuid(crypto.createHash('sha256').update(`clip:${clientUrl}`).digest('hex'));

  let iconBase64 = '';
  const iconCandidates = [
    path.resolve(process.cwd(), 'public', 'apple-touch-icon.png'),
    path.resolve(process.cwd(), 'public', 'pwa-512x512.png'),
    path.resolve(process.cwd(), 'dist', 'apple-touch-icon.png'),
  ];
  for (const candidate of iconCandidates) {
    try {
      if (fs.existsSync(candidate)) {
        iconBase64 = fs.readFileSync(candidate).toString('base64');
        break;
      }
    } catch {
      // Ignore read error
    }
  }

  const wrappedIconLines = iconBase64
    ? `      <key>Icon</key>\n      <data>\n${iconBase64.replace(/(.{1,76})/g, '      $1\n')}      </data>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
${wrappedIconLines}
      <key>IgnoreManifestScope</key>
      <false/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>PlayOn</string>
      <key>PayloadDescription</key>
      <string>Raccourci plein ecran PlayOn vers ${safeName}</string>
      <key>PayloadDisplayName</key>
      <string>PlayOn Client</string>
      <key>PayloadIdentifier</key>
      <string>org.playon.webclip.${hashHex.slice(0, 8)}</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>${clipUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${clientUrl}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Ajoute l'application PlayOn directement sur l'ecran d'accueil de votre iPhone ou iPad (sans App Store).</string>
  <key>PayloadDisplayName</key>
  <string>PlayOn — ${safeName}</string>
  <key>PayloadIdentifier</key>
  <string>org.playon.profile.${hashHex.slice(0, 8)}</string>
  <key>PayloadOrganization</key>
  <string>${safeName}</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${rootUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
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
    opts.serverName.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 48) || 'PlayOn';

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
      const root = `PlayOn-v${RELEASE_VERSION}-Windows-Host`;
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

      const hostAdminCs = `using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PlayOnHostAdmin
{
    class TimeoutWebClient : WebClient
    {
        private readonly int timeoutMs;
        public TimeoutWebClient(int timeoutMs) { this.timeoutMs = timeoutMs; }
        protected override WebRequest GetWebRequest(Uri address)
        {
            var req = base.GetWebRequest(address);
            if (req != null) req.Timeout = timeoutMs;
            return req;
        }
    }

    static class Program
    {
        private const string AutoStartRegPath = @"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string AutoStartValueName = "PlayOnHostAdmin";
        private static bool userClickedClose = false;

        class HostAdminForm : Form
        {
            private const int WM_CLOSE = 0x0010;
            private const int WM_QUERYENDSESSION = 0x0011;
            private const int WM_ENDSESSION = 0x0016;
            private const int WM_SYSCOMMAND = 0x0112;
            private const int SC_CLOSE = 0xF060;

            protected override void SetVisibleCore(bool value)
            {
                if (!allowMainWindowVisible)
                {
                    if (!IsHandleCreated) CreateHandle();
                    value = false;
                }
                base.SetVisibleCore(value);
            }

            protected override void WndProc(ref Message m)
            {
                if (m.Msg == WM_QUERYENDSESSION)
                {
                    forceExit = true;
                    DisposeTrayIcon();
                    if (!attachedExisting) StopServer();
                    ReleaseSingleInstanceMutex();
                    m.Result = new IntPtr(1);
                    return;
                }
                if (m.Msg == WM_ENDSESSION)
                {
                    if (m.WParam != IntPtr.Zero)
                    {
                        forceExit = true;
                        QuitCompletely();
                    }
                    m.Result = IntPtr.Zero;
                    return;
                }
                if (m.Msg == WM_SYSCOMMAND && ((m.WParam.ToInt64() & 0xFFF0) == SC_CLOSE))
                {
                    userClickedClose = true;
                    try
                    {
                        base.WndProc(ref m);
                    }
                    finally
                    {
                        userClickedClose = false;
                    }
                    return;
                }
                if (m.Msg == WM_CLOSE)
                {
                    if (!userClickedClose)
                    {
                        forceExit = true;
                    }
                }
                base.WndProc(ref m);
            }
        }

        private static Form mainForm;
        private static Process serverProc;
        private static Label statusLabel;
        private static LinkLabel updateLink;
        private static LinkLabel logsLink;
        private static Button openAdminBtn;
        private static Button stopBtn;
        private static CheckBox autoStartCheck;
        private static TextBox urlBox;
        private static NotifyIcon trayIcon;
        private static ToolStripMenuItem trayAutoStartItem;
        private static ToolStripMenuItem trayUpdateItem;
        private static System.Windows.Forms.Timer pollTimer;
        private static string releaseDownloadUrl = "https://github.com/Gavosta/PlayOn/releases";
        private static string hostSetupDownloadUrl = "";
        private static string hostSetupAssetName = "";
        private static string latestHostVersion = "";
        private static string logFilePath;
        private static readonly object logLock = new object();
        private static string lastErrorLine = "";
        private static bool updateChecked = false;
        private static bool isUpdating = false;
        private static bool serverReady = false;
        private static bool isStopping = false;
        private static bool forceExit = false;
        private static bool balloonShown = false;
        private static bool triedDirectFallback = false;
        private static bool attachedExisting = false;
        private static bool startMinimized = false;
        private static bool allowMainWindowVisible = true;
        private static bool isRestarting = false;
        private static int checkInFlight = 0;
        private const string QuitSignalName = @"Local\\PlayOnHostAdmin_QuitSignal";
        private static EventWaitHandle quitSignalHandle;
        private static volatile bool shuttingDownAll = false;
        private static Mutex singleInstanceMutex;
        private static bool startedInBackground = false;

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        private const int SW_RESTORE = 9;

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool SendNotifyMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        private const uint WM_MOUSEMOVE = 0x0200;

        static void SweepToolbarRect(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            RECT r;
            if (!GetClientRect(hwnd, out r)) return;
            if (r.Right <= 0 || r.Bottom <= 0 || r.Right > 4096 || r.Bottom > 2048) return;
            for (int x = 4; x < r.Right; x += 12)
            {
                for (int y = 4; y < r.Bottom; y += 12)
                {
                    IntPtr lParam = new IntPtr((y << 16) | (x & 0xFFFF));
                    SendNotifyMessage(hwnd, WM_MOUSEMOVE, IntPtr.Zero, lParam);
                }
            }
        }

        static void RefreshNotificationArea()
        {
            try
            {
                IntPtr shellTray = FindWindow("Shell_TrayWnd", null);
                if (shellTray != IntPtr.Zero)
                {
                    IntPtr trayNotify = FindWindowEx(shellTray, IntPtr.Zero, "TrayNotifyWnd", null);
                    if (trayNotify != IntPtr.Zero)
                    {
                        IntPtr sysPager = FindWindowEx(trayNotify, IntPtr.Zero, "SysPager", null);
                        IntPtr toolbar = FindWindowEx(sysPager != IntPtr.Zero ? sysPager : trayNotify, IntPtr.Zero, "ToolbarWindow32", null);
                        SweepToolbarRect(toolbar);
                    }
                }
                IntPtr overflow = FindWindow("NotifyIconOverflowWindow", null);
                if (overflow != IntPtr.Zero)
                {
                    IntPtr overflowToolbar = FindWindowEx(overflow, IntPtr.Zero, "ToolbarWindow32", null);
                    SweepToolbarRect(overflowToolbar);
                }
            }
            catch { }
        }

        static void DisposeTrayIcon()
        {
            try
            {
                if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed && mainForm.InvokeRequired)
                {
                    mainForm.Invoke((Action)(() => DisposeTrayIcon()));
                    return;
                }
                if (trayIcon != null)
                {
                    try { trayIcon.Visible = false; } catch { }
                    try { trayIcon.Icon = null; } catch { }
                    try { trayIcon.Dispose(); } catch { }
                    trayIcon = null;
                }
                try { Application.DoEvents(); } catch { }
            }
            catch { }
            RefreshNotificationArea();
        }

        static void SignalRunningInstancesAndWait(int waitMs)
        {
            try
            {
                using (var existingSignal = EventWaitHandle.OpenExisting(QuitSignalName))
                {
                    existingSignal.Set();
                }
            }
            catch { }

            int selfPid = Process.GetCurrentProcess().Id;
            string[] procNames = new string[] { "PlayOn-Host-Admin", "PlayOnHostAdmin" };
            int waited = 0;
            while (waited < waitMs)
            {
                bool anyOther = false;
                try
                {
                    foreach (var procName in procNames)
                    {
                        foreach (var p in Process.GetProcessesByName(procName))
                        {
                            if (p.Id != selfPid && !p.HasExited)
                            {
                                anyOther = true;
                                break;
                            }
                        }
                        if (anyOther) break;
                    }
                }
                catch { }
                if (!anyOther) break;
                Thread.Sleep(150);
                waited += 150;
            }

            try
            {
                foreach (var procName in procNames)
                {
                    foreach (var p in Process.GetProcessesByName(procName))
                    {
                        if (p.Id != selfPid && !p.HasExited)
                        {
                            try { p.Kill(); p.WaitForExit(2000); } catch { }
                        }
                    }
                }
            }
            catch { }
            RefreshNotificationArea();
        }

        static void StartQuitSignalListener()
        {
            try
            {
                bool created;
                quitSignalHandle = new EventWaitHandle(false, EventResetMode.ManualReset, QuitSignalName, out created);
                var t = new Thread(() => {
                    try
                    {
                        while (!shuttingDownAll)
                        {
                            if (quitSignalHandle.WaitOne(400))
                            {
                                if (shuttingDownAll) break;
                                if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                                {
                                    try { mainForm.BeginInvoke((Action)(() => QuitCompletely())); }
                                    catch { QuitCompletely(); }
                                }
                                else
                                {
                                    QuitCompletely();
                                }
                                break;
                            }
                        }
                    }
                    catch { }
                });
                t.IsBackground = true;
                t.Start();
            }
            catch { }
        }

        [STAThread]
        static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072 | (SecurityProtocolType)12288; } catch { try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072; } catch { } }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool quitRequested = false;
            bool restartRequested = false;
            foreach (var arg in args)
            {
                if (string.Equals(arg, "--minimized", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(arg, "--background", StringComparison.OrdinalIgnoreCase))
                {
                    startMinimized = true;
                    startedInBackground = true;
                }
                else if (string.Equals(arg, "--quit", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--stop", StringComparison.OrdinalIgnoreCase))
                {
                    quitRequested = true;
                }
                else if (string.Equals(arg, "--restart", StringComparison.OrdinalIgnoreCase))
                {
                    restartRequested = true;
                }
            }

            if (quitRequested)
            {
                SignalRunningInstancesAndWait(2500);
                KillAuxiliaryHostProcesses();
                RefreshNotificationArea();
                return;
            }

            if (restartRequested)
            {
                SignalRunningInstancesAndWait(2500);
                KillAuxiliaryHostProcesses();
                RefreshNotificationArea();
                Thread.Sleep(300);
            }

            bool createdNew = false;
            try
            {
                singleInstanceMutex = new Mutex(true, @"Local\\PlayOnHostAdminSingleInstance", out createdNew);
                if (!createdNew)
                {
                    try { createdNew = singleInstanceMutex.WaitOne(1200, false); } catch { createdNew = false; }
                }
            }
            catch { createdNew = true; }
            if (!createdNew)
            {
                if (ProbeHealthUrlSync("http://localhost:3000/api/health"))
                {
                    OpenAdminBrowser("http://localhost:3000/?mode=host");
                }
                else if (ProbeHealthSync())
                {
                    OpenAdminBrowser("http://127.0.0.1:3000/?mode=host");
                }
                return;
            }

            RefreshNotificationArea();
            StartQuitSignalListener();
            Application.ApplicationExit += (s, e) => { DisposeTrayIcon(); };
            AppDomain.CurrentDomain.ProcessExit += (s, e) => { DisposeTrayIcon(); };
            SystemEvents.SessionEnding += (s, e) => {
                forceExit = true;
                DisposeTrayIcon();
                if (!attachedExisting) StopServer();
                ReleaseSingleInstanceMutex();
            };

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string logsDir = Path.Combine(baseDir, "logs");
            try { Directory.CreateDirectory(logsDir); } catch { }
            logFilePath = Path.Combine(logsDir, "host-server.log");
            try { File.WriteAllText(logFilePath, "=== PlayOn Host Admin v${RELEASE_VERSION} (" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + ") ===\\r\\n", Encoding.UTF8); } catch { }

            Rectangle workArea = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.WorkingArea : new Rectangle(0, 0, 1280, 720);
            mainForm = new HostAdminForm();
            mainForm.Text = "${safeServerName} — Host Admin v${RELEASE_VERSION}";
            mainForm.AutoScaleMode = AutoScaleMode.Dpi;
            mainForm.Size = new Size(Math.Min(560, Math.Max(440, workArea.Width - 32)), Math.Min(430, Math.Max(360, workArea.Height - 48)));
            mainForm.StartPosition = FormStartPosition.CenterScreen;
            mainForm.BackColor = Color.FromArgb(9, 11, 16);
            mainForm.ForeColor = Color.FromArgb(244, 245, 247);
            mainForm.FormBorderStyle = FormBorderStyle.FixedDialog;
            mainForm.MaximizeBox = false;
            mainForm.ShowInTaskbar = true;

            Icon appIcon = null;
            try
            {
                string icoPath = Path.Combine(baseDir, "playon.ico");
                if (File.Exists(icoPath)) appIcon = new Icon(icoPath);
            }
            catch { }
            if (appIcon == null)
            {
                try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            }
            if (appIcon != null) mainForm.Icon = appIcon;

            var title = new Label();
            title.Text = "PlayOn Host Admin";
            title.Font = new Font("Segoe UI", 16, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(251, 146, 60);
            title.Location = new Point(24, 20);
            title.AutoSize = true;

            updateLink = new LinkLabel();
            updateLink.Text = "v${RELEASE_VERSION} · Verification M.A.J...";
            updateLink.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
            updateLink.LinkColor = Color.FromArgb(154, 163, 178);
            updateLink.Location = new Point(290, 26);
            updateLink.Size = new Size(240, 22);
            updateLink.TextAlign = ContentAlignment.TopRight;
            updateLink.Click += (s, e) => {
                if (!string.IsNullOrEmpty(hostSetupDownloadUrl))
                {
                    DownloadAndInstallHostUpdateAsync();
                }
                else
                {
                    CheckAndInstallHostUpdateAsync(true);
                }
            };

            statusLabel = new Label();
            statusLabel.Text = "Demarrage du serveur hote et du tunnel HTTPS securise...";
            statusLabel.Font = new Font("Segoe UI", 9.5f);
            statusLabel.ForeColor = Color.FromArgb(244, 245, 247);
            statusLabel.Location = new Point(24, 60);
            statusLabel.Size = new Size(500, 40);

            var urlLbl = new Label();
            urlLbl.Text = "Adresse d'acces securisee (LAN / HTTPS externe sans VPN) :";
            urlLbl.Font = new Font("Segoe UI", 9f);
            urlLbl.ForeColor = Color.FromArgb(154, 163, 178);
            urlLbl.Location = new Point(24, 108);
            urlLbl.AutoSize = true;

            urlBox = new TextBox();
            urlBox.ReadOnly = true;
            urlBox.Text = "http://localhost:3000";
            urlBox.BackColor = Color.FromArgb(17, 21, 30);
            urlBox.ForeColor = Color.FromArgb(244, 245, 247);
            urlBox.Font = new Font("Consolas", 10f);
            urlBox.Location = new Point(24, 132);
            urlBox.Size = new Size(410, 28);

            var copyBtn = new Button();
            copyBtn.Text = "Copier";
            copyBtn.Location = new Point(442, 131);
            copyBtn.Size = new Size(80, 28);
            copyBtn.BackColor = Color.FromArgb(23, 28, 40);
            copyBtn.ForeColor = Color.White;
            copyBtn.FlatStyle = FlatStyle.Flat;
            copyBtn.Click += (s, e) => {
                try { Clipboard.SetText(urlBox.Text); } catch { }
            };

            openAdminBtn = new Button();
            openAdminBtn.Text = "Demarrage du serveur...";
            openAdminBtn.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            openAdminBtn.Location = new Point(24, 182);
            openAdminBtn.Size = new Size(252, 42);
            openAdminBtn.BackColor = Color.FromArgb(251, 146, 60);
            openAdminBtn.ForeColor = Color.FromArgb(9, 11, 16);
            openAdminBtn.FlatStyle = FlatStyle.Flat;
            openAdminBtn.Enabled = false;
            openAdminBtn.Click += (s, e) => OpenAdminConsoleFromUi();

            stopBtn = new Button();
            stopBtn.Text = "Arreter le serveur";
            stopBtn.Location = new Point(292, 182);
            stopBtn.Size = new Size(230, 42);
            stopBtn.BackColor = Color.FromArgb(23, 28, 40);
            stopBtn.ForeColor = Color.FromArgb(239, 68, 68);
            stopBtn.FlatStyle = FlatStyle.Flat;
            stopBtn.Click += (s, e) => {
                if (!serverReady && (serverProc == null || serverProc.HasExited))
                {
                    triedDirectFallback = false;
                    lastErrorLine = "";
                    statusLabel.ForeColor = Color.FromArgb(244, 245, 247);
                    statusLabel.Text = "Nouvelle tentative de demarrage du serveur hote...";
                    stopBtn.Text = "Arreter le serveur";
                    stopBtn.ForeColor = Color.FromArgb(239, 68, 68);
                    StartServerProcess();
                }
                else
                {
                    QuitCompletely();
                }
            };

            autoStartCheck = new CheckBox();
            autoStartCheck.Text = "Demarrer automatiquement avec Windows (en arriere-plan)";
            autoStartCheck.Font = new Font("Segoe UI", 9f);
            autoStartCheck.ForeColor = Color.FromArgb(244, 245, 247);
            autoStartCheck.Location = new Point(24, 238);
            autoStartCheck.AutoSize = true;
            autoStartCheck.Checked = IsAutoStartEnabled();
            autoStartCheck.CheckedChanged += (s, e) => {
                SetAutoStartEnabled(autoStartCheck.Checked);
                if (trayAutoStartItem != null) trayAutoStartItem.Checked = autoStartCheck.Checked;
            };

            var note = new Label();
            note.Text = "Fermer la fenetre reduit PlayOn dans la barre des taches Windows pour rester actif en arriere-plan.";
            note.ForeColor = Color.FromArgb(154, 163, 178);
            note.Font = new Font("Segoe UI", 8.5f);
            note.Location = new Point(24, 272);
            note.Size = new Size(500, 38);

            logsLink = new LinkLabel();
            logsLink.Text = "Ouvrir le journal serveur (logs\\\\host-server.log)";
            logsLink.Font = new Font("Segoe UI", 8.5f);
            logsLink.LinkColor = Color.FromArgb(253, 186, 116);
            logsLink.Location = new Point(24, 322);
            logsLink.AutoSize = true;
            logsLink.Click += (s, e) => {
                try
                {
                    if (File.Exists(logFilePath)) Process.Start(new ProcessStartInfo(logFilePath) { UseShellExecute = true });
                }
                catch { }
            };

            mainForm.Controls.AddRange(new Control[] { title, updateLink, statusLabel, urlLbl, urlBox, copyBtn, openAdminBtn, stopBtn, autoStartCheck, note, logsLink });

            // System Tray Icon & Context Menu
            var trayMenu = new ContextMenuStrip();
            var openAppItem = new ToolStripMenuItem("Ouvrir l'application PlayOn");
            openAppItem.Font = new Font(openAppItem.Font, FontStyle.Bold);
            openAppItem.Click += (s, e) => OpenApplicationFromTray();
            var openWinItem = new ToolStripMenuItem("Afficher la fenetre PlayOn Host");
            openWinItem.Click += (s, e) => ShowMainWindow();
            var restartItem = new ToolStripMenuItem("Redemarrer le serveur PlayOn");
            restartItem.Click += (s, e) => RestartServerAsync();
            var restartAppItem = new ToolStripMenuItem("Redemarrer l'application Host");
            restartAppItem.Click += (s, e) => RestartHostAppCleanly();
            trayAutoStartItem = new ToolStripMenuItem("Demarrer automatiquement avec Windows");
            trayAutoStartItem.Checked = autoStartCheck.Checked;
            trayAutoStartItem.Click += (s, e) => {
                bool next = !IsAutoStartEnabled();
                SetAutoStartEnabled(next);
                autoStartCheck.Checked = next;
                trayAutoStartItem.Checked = next;
            };
            trayUpdateItem = new ToolStripMenuItem("Verifier / installer mise a jour...");
            trayUpdateItem.Enabled = true;
            trayUpdateItem.Click += (s, e) => {
                if (!string.IsNullOrEmpty(hostSetupDownloadUrl))
                {
                    DownloadAndInstallHostUpdateAsync();
                }
                else
                {
                    CheckAndInstallHostUpdateAsync(true);
                }
            };
            var quitItem = new ToolStripMenuItem("Eteindre PlayOn");
            quitItem.Click += (s, e) => QuitCompletely();
            trayMenu.Items.AddRange(new ToolStripItem[] {
                openAppItem,
                openWinItem,
                new ToolStripSeparator(),
                restartItem,
                restartAppItem,
                trayUpdateItem,
                trayAutoStartItem,
                new ToolStripSeparator(),
                quitItem
            });

            trayIcon = new NotifyIcon();
            trayIcon.Icon = appIcon ?? SystemIcons.Application;
            trayIcon.Text = "PlayOn Host Admin";
            trayIcon.ContextMenuStrip = trayMenu;
            trayIcon.Visible = true;
            trayIcon.MouseDoubleClick += (s, e) => {
                if (e.Button == MouseButtons.Left) OpenApplicationFromTray();
            };

            allowMainWindowVisible = !startMinimized;

            string runningVer = "";
            int runningPid = 0;
            if (ProbeHealthInfoSync(out runningVer, out runningPid))
            {
                if (string.Equals(runningVer, "${RELEASE_VERSION}", StringComparison.OrdinalIgnoreCase))
                {
                    attachedExisting = true;
                    SetServerReadyState("Serveur Hote v${RELEASE_VERSION} deja actif sur http://localhost:3000.");
                }
                else
                {
                    AppendLog("[Upgrade] Ancien serveur detecte (" + (string.IsNullOrEmpty(runningVer) ? "version inconnue" : "v" + runningVer) + ", PID " + runningPid + ") -> remplacement par v${RELEASE_VERSION}...");
                    KillProcessTreeByPid(runningPid);
                    Thread.Sleep(900);
                    StartServerProcess();
                }
            }
            else
            {
                StartServerProcess();
            }

            pollTimer = new System.Windows.Forms.Timer();
            pollTimer.Interval = 1500;
            pollTimer.Tick += (s, e) => RefreshStatusAsync();
            pollTimer.Start();

            mainForm.FormClosing += (s, e) => {
                bool fromUserCloseBtn = userClickedClose;
                userClickedClose = false;
                if (!forceExit && fromUserCloseBtn && e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true;
                    allowMainWindowVisible = false;
                    mainForm.Hide();
                    if (!balloonShown && trayIcon != null)
                    {
                        balloonShown = true;
                        trayIcon.ShowBalloonTip(2500, "PlayOn Host Admin", "Le serveur continue en arriere-plan dans la barre des taches Windows.", ToolTipIcon.Info);
                    }
                    return;
                }
                forceExit = true;
                try { if (pollTimer != null) { pollTimer.Stop(); pollTimer.Dispose(); } } catch { }
                DisposeTrayIcon();
                if (!attachedExisting) StopServer();
                KillAuxiliaryHostProcesses();
                ReleaseSingleInstanceMutex();
                RefreshNotificationArea();
            };
            Application.Run(mainForm);
        }

        static void ShowMainWindow()
        {
            if (mainForm == null || mainForm.IsDisposed) return;
            Rectangle wa = Screen.FromControl(mainForm).WorkingArea;
            int w = Math.Min(560, Math.Max(440, wa.Width - 32));
            int h = Math.Min(430, Math.Max(360, wa.Height - 48));
            allowMainWindowVisible = true;
            mainForm.Opacity = 1;
            mainForm.ShowInTaskbar = true;
            mainForm.WindowState = FormWindowState.Normal;
            mainForm.Size = new Size(w, h);
            mainForm.Location = new Point(wa.Left + Math.Max(0, (wa.Width - w) / 2), wa.Top + Math.Max(0, (wa.Height - h) / 2));
            mainForm.Show();
            try { ShowWindow(mainForm.Handle, SW_RESTORE); } catch { }
            mainForm.BringToFront();
            mainForm.Activate();
            try { SetForegroundWindow(mainForm.Handle); } catch { }
        }

        static void OpenApplicationFromTray()
        {
            if (ProbeHealthUrlSync("http://localhost:3000/api/health"))
            {
                OpenAdminBrowser("http://localhost:3000/?mode=host");
            }
            else if (serverReady || ProbeHealthSync())
            {
                OpenAdminBrowser("http://127.0.0.1:3000/?mode=host");
            }
            else
            {
                ShowMainWindow();
            }
        }

        static void RestartServerAsync()
        {
            if (isRestarting || isUpdating) return;
            isRestarting = true;
            AppendLog("[Restart] Redemarrage du serveur PlayOn demande depuis la barre des taches...");
            if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
            {
                mainForm.BeginInvoke((Action)(() => {
                    serverReady = false;
                    openAdminBtn.Enabled = false;
                    openAdminBtn.Text = "Redemarrage...";
                    statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
                    statusLabel.Text = "Redemarrage du serveur hote PlayOn en cours...";
                }));
            }
            if (trayIcon != null)
            {
                try { trayIcon.ShowBalloonTip(1800, "PlayOn Host Admin", "Redemarrage du serveur PlayOn en cours...", ToolTipIcon.Info); } catch { }
            }
            ThreadPool.QueueUserWorkItem(_ => {
                try
                {
                    StopServer();
                    string ver;
                    int existingPid;
                    if (ProbeHealthInfoSync(out ver, out existingPid) && existingPid > 0)
                    {
                        KillProcessTreeByPid(existingPid);
                    }
                    Thread.Sleep(800);
                    attachedExisting = false;
                    triedDirectFallback = false;
                    lastErrorLine = "";
                    StartServerProcess();
                }
                catch (Exception ex)
                {
                    AppendLog("[Restart-ERR] " + ex.Message);
                }
                finally
                {
                    isRestarting = false;
                }
            });
        }

        static void ReleaseSingleInstanceMutex()
        {
            try
            {
                if (singleInstanceMutex != null)
                {
                    singleInstanceMutex.ReleaseMutex();
                    singleInstanceMutex.Dispose();
                    singleInstanceMutex = null;
                }
            }
            catch { }
        }

        static void KillAuxiliaryHostProcesses()
        {
            try
            {
                string baseDirClean = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\').Replace("'", "''");
                string ps = "-NoProfile -WindowStyle Hidden -Command \\"Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(node|cloudflared|ffmpeg|ffprobe)[.]exe$' -and (($_.ExecutablePath -and $_.ExecutablePath.StartsWith('" + baseDirClean + "', [StringComparison]::OrdinalIgnoreCase)) -or ($_.CommandLine -match 'PlayOnHostAdmin|server[.]mjs|localhost:3000|127[.]0[.]0[.]1:3000|frag_keyframe')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\\"";
                var psi = new ProcessStartInfo("powershell.exe", ps);
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                var proc = Process.Start(psi);
                if (proc != null) proc.WaitForExit(3500);
            }
            catch { }
        }

        static void QuitCompletely()
        {
            if (shuttingDownAll) return;
            shuttingDownAll = true;
            forceExit = true;
            try { if (pollTimer != null) { pollTimer.Stop(); pollTimer.Dispose(); } } catch { }
            try { if (quitSignalHandle != null) { quitSignalHandle.Set(); quitSignalHandle.Dispose(); quitSignalHandle = null; } } catch { }
            DisposeTrayIcon();
            StopServer();
            string ver;
            int existingPid;
            if (ProbeHealthInfoSync(out ver, out existingPid) && existingPid > 0)
            {
                KillProcessTreeByPid(existingPid);
            }
            KillAuxiliaryHostProcesses();
            ReleaseSingleInstanceMutex();
            RefreshNotificationArea();
            try { if (mainForm != null && !mainForm.IsDisposed) mainForm.Close(); } catch { }
            try { Application.Exit(); } catch { }
            Environment.Exit(0);
        }

        static void RestartHostAppCleanly()
        {
            if (shuttingDownAll || isUpdating) return;
            shuttingDownAll = true;
            forceExit = true;
            try { if (pollTimer != null) { pollTimer.Stop(); pollTimer.Dispose(); } } catch { }
            try { if (quitSignalHandle != null) { quitSignalHandle.Set(); quitSignalHandle.Dispose(); quitSignalHandle = null; } } catch { }
            DisposeTrayIcon();
            StopServer();
            string ver;
            int existingPid;
            if (ProbeHealthInfoSync(out ver, out existingPid) && existingPid > 0)
            {
                KillProcessTreeByPid(existingPid);
            }
            KillAuxiliaryHostProcesses();
            ReleaseSingleInstanceMutex();
            RefreshNotificationArea();
            try
            {
                string exePath = Application.ExecutablePath;
                string extraArg = startedInBackground ? " --minimized" : "";
                var psi = new ProcessStartInfo(
                    "cmd.exe",
                    "/c ping -n 2 127.0.0.1 >nul & start \\"\\" \\"" + exePath + "\\"" + extraArg
                );
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }
            try { if (mainForm != null && !mainForm.IsDisposed) mainForm.Close(); } catch { }
            try { Application.Exit(); } catch { }
            Environment.Exit(0);
        }

        static void OpenAdminConsoleFromUi()
        {
            if (ProbeHealthUrlSync("http://localhost:3000/api/health"))
            {
                OpenAdminBrowser("http://localhost:3000/?mode=host");
            }
            else if (serverReady || ProbeHealthSync())
            {
                OpenAdminBrowser("http://127.0.0.1:3000/?mode=host");
            }
            else
            {
                MessageBox.Show("Le serveur PlayOn demarre encore ou a rencontre une erreur. Consultez les logs pour plus de details.", "PlayOn Host Admin");
            }
        }

        static bool IsAutoStartEnabled()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, false))
                {
                    return key != null && key.GetValue(AutoStartValueName) != null;
                }
            }
            catch { return false; }
        }

        static void SetAutoStartEnabled(bool enable)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        key.SetValue(AutoStartValueName, "\\"" + Application.ExecutablePath + "\\" --minimized");
                    }
                    else
                    {
                        key.DeleteValue(AutoStartValueName, false);
                    }
                }
            }
            catch { }
        }

        static void AppendLog(string line)
        {
            if (string.IsNullOrEmpty(line)) return;
            lock (logLock)
            {
                try { File.AppendAllText(logFilePath, line + "\\r\\n", Encoding.UTF8); } catch { }
            }
        }

        static bool ProbeHealthUrlSync(string healthUrl)
        {
            try
            {
                using (var wc = new TimeoutWebClient(600))
                {
                    string h = wc.DownloadString(healthUrl);
                    return h.IndexOf("ok", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        static bool ProbeHealthInfoSync(out string version, out int pid)
        {
            version = "";
            pid = 0;
            try
            {
                using (var wc = new TimeoutWebClient(800))
                {
                    string h = wc.DownloadString("http://127.0.0.1:3000/api/health");
                    if (h.IndexOf("ok", StringComparison.OrdinalIgnoreCase) < 0) return false;
                    version = ExtractJsonString(h, "version");
                    pid = ExtractJsonInt(h, "pid");
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        static bool ProbeHealthSync()
        {
            string v;
            int p;
            return ProbeHealthInfoSync(out v, out p);
        }

        static int ExtractJsonInt(string json, string key)
        {
            string token = "\\"" + key + "\\":";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return 0;
            int start = idx + token.Length;
            while (start < json.Length && json[start] == ' ') start++;
            int end = start;
            while (end < json.Length && char.IsDigit(json[end])) end++;
            int val = 0;
            if (end > start) int.TryParse(json.Substring(start, end - start), out val);
            return val;
        }

        static void KillProcessTreeByPid(int pid)
        {
            if (pid <= 0) return;
            try
            {
                var tk = new ProcessStartInfo("taskkill.exe", "/T /F /PID " + pid);
                tk.UseShellExecute = false;
                tk.CreateNoWindow = true;
                var p = Process.Start(tk);
                if (p != null) p.WaitForExit(3500);
            }
            catch { }
        }

        static void SetServerReadyState(string message)
        {
            serverReady = true;
            statusLabel.ForeColor = Color.FromArgb(34, 197, 94);
            statusLabel.Text = message;
            openAdminBtn.Enabled = true;
            openAdminBtn.Text = "Ouvrir Console Admin Hote";
            stopBtn.Text = "Arreter le serveur";
            stopBtn.ForeColor = Color.FromArgb(239, 68, 68);
        }

        static void StartServerProcess()
        {
            try
            {
                isStopping = false;
                if (TryStartNodeDirect(false))
                {
                    return;
                }

                string baseDir = AppDomain.CurrentDomain.BaseDirectory;
                string psScript = Path.Combine(baseDir, "Start-PlayOn-Server.ps1");
                if (File.Exists(psScript))
                {
                    var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"" + psScript + "\\"");
                    psi.WorkingDirectory = baseDir;
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.RedirectStandardOutput = true;
                    psi.RedirectStandardError = true;
                    psi.StandardOutputEncoding = Encoding.UTF8;
                    psi.StandardErrorEncoding = Encoding.UTF8;
                    serverProc = new Process();
                    serverProc.StartInfo = psi;
                    serverProc.OutputDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data); };
                    serverProc.ErrorDataReceived += (s, e) => {
                        if (!string.IsNullOrEmpty(e.Data))
                        {
                            lastErrorLine = e.Data;
                            AppendLog("[PS-ERR] " + e.Data);
                        }
                    };
                    serverProc.Start();
                    serverProc.BeginOutputReadLine();
                    serverProc.BeginErrorReadLine();
                }
                else
                {
                    TryStartNodeDirect(true);
                }
            }
            catch (Exception ex)
            {
                AppendLog("[Launcher-ERR] " + ex.Message);
                TryStartNodeDirect(true);
            }
        }

        static bool TryStartNodeDirect(bool isRetryFallback)
        {
            if (isRetryFallback && triedDirectFallback) return false;
            if (isRetryFallback) triedDirectFallback = true;
            try
            {
                string baseDir = AppDomain.CurrentDomain.BaseDirectory;
                string bundledNode = Path.Combine(baseDir, "bin\\\\node.exe");
                string nodeExe = File.Exists(bundledNode) ? bundledNode : FindSystemNode();
                string entryMjs = Path.Combine(baseDir, "server.mjs");
                string entryTs = Path.Combine(baseDir, "server.ts");
                string args = File.Exists(entryMjs)
                    ? "\\"" + entryMjs + "\\""
                    : (File.Exists(entryTs) && Directory.Exists(Path.Combine(baseDir, "node_modules")) ? "--experimental-strip-types \\"" + entryTs + "\\"" : "");

                if (string.IsNullOrEmpty(nodeExe) || string.IsNullOrEmpty(args))
                {
                    if (isRetryFallback) AppendLog("[Fallback] Node.js ou server.mjs introuvable.");
                    return false;
                }

                AppendLog((isRetryFallback ? "[Fallback] " : "[Direct] ") + "Lancement serveur : " + nodeExe + " " + args);
                var psi = new ProcessStartInfo(nodeExe, args);
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.EnvironmentVariables["NODE_ENV"] = "production";
                psi.EnvironmentVariables["PORT"] = "3000";
                psi.EnvironmentVariables["PLAYON_HOST_OS"] = "windows";
                psi.EnvironmentVariables["PLAYON_AUTO_TUNNEL"] = "true";
                psi.EnvironmentVariables["PLAYON_HOST_APP_DIR"] = baseDir.TrimEnd('\\\\');

                serverProc = new Process();
                serverProc.StartInfo = psi;
                serverProc.OutputDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data); };
                serverProc.ErrorDataReceived += (s, e) => {
                    if (!string.IsNullOrEmpty(e.Data))
                    {
                        lastErrorLine = e.Data;
                        AppendLog("[NODE-ERR] " + e.Data);
                    }
                };
                serverProc.Start();
                serverProc.BeginOutputReadLine();
                serverProc.BeginErrorReadLine();
                return true;
            }
            catch (Exception ex)
            {
                lastErrorLine = ex.Message;
                AppendLog("[Direct-ERR] " + ex.Message);
                return false;
            }
        }

        static string FindSystemNode()
        {
            string[] candidates = new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs\\\\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs\\\\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs\\\\nodejs\\\\node.exe")
            };
            foreach (var c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return "";
        }

        static void RefreshStatusAsync()
        {
            if (Interlocked.Exchange(ref checkInFlight, 1) == 1) return;
            ThreadPool.QueueUserWorkItem(_ => {
                try
                {
                if (!isUpdating && !isStopping && !isRestarting && !serverReady && (serverProc == null || serverProc.HasExited))
                    {
                        int exitCode = serverProc != null ? serverProc.ExitCode : -1;
                        if (!triedDirectFallback && TryStartNodeDirect(true))
                        {
                            return;
                        }
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                                string detail = string.IsNullOrEmpty(lastErrorLine) ? ("code " + exitCode) : lastErrorLine;
                                if (detail.Length > 95) detail = detail.Substring(0, 95) + "...";
                                statusLabel.Text = "Echec demarrage serveur (" + detail + "). Ouvrez les logs ci-dessous.";
                                openAdminBtn.Enabled = false;
                                openAdminBtn.Text = "Serveur arrete";
                                stopBtn.Text = "Relancer le serveur";
                                stopBtn.ForeColor = Color.FromArgb(251, 146, 60);
                            }));
                        }
                        return;
                    }

                    if (!ProbeHealthSync())
                    {
                        return;
                    }

                    string ext = "";
                    try
                    {
                        using (var wc = new TimeoutWebClient(1200))
                        {
                            string netJson = wc.DownloadString("http://127.0.0.1:3000/api/network");
                            ext = ExtractJsonString(netJson, "externalUrl");
                        }
                    }
                    catch { }

                    if (!updateChecked)
                    {
                        CheckAndInstallHostUpdateSync(false);
                    }

                    if (!mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                    mainForm.BeginInvoke((Action)(() => {
                        if (!isUpdating)
                        {
                            if (!string.IsNullOrEmpty(ext))
                            {
                                urlBox.Text = ext;
                                SetServerReadyState("Serveur Hote v${RELEASE_VERSION} actif · Tunnel HTTPS TLS 1.3 pret.");
                            }
                            else
                            {
                                SetServerReadyState("Serveur Hote v${RELEASE_VERSION} actif sur http://localhost:3000 (LAN & Local).");
                            }
                        }
                    }));
                }
                catch { }
                finally
                {
                    Interlocked.Exchange(ref checkInFlight, 0);
                }
            });
        }

        static void CheckAndInstallHostUpdateAsync(bool triggerInstallIfFound)
        {
            if (isUpdating) return;
            updateLink.Enabled = false;
            updateLink.Text = "Verification GitHub...";
            ThreadPool.QueueUserWorkItem(_ => CheckAndInstallHostUpdateSync(triggerInstallIfFound));
        }

        static void CheckAndInstallHostUpdateSync(bool triggerInstallIfFound)
        {
            string updLatest = "";
            string updGhUrl = "";
            string setupAssetUrl = "";
            string updSource = "";
            bool hasUpdate = false;
            bool fetchedUpdate = false;

            try
            {
                using (var wc = new TimeoutWebClient(8000))
                {
                    wc.Headers.Add("User-Agent", "PlayOnHostAdmin/${RELEASE_VERSION}");
                    string updJson = "";
                    try { updJson = wc.DownloadString("http://127.0.0.1:3000/api/updates/check?force=1"); } catch { updJson = ""; }
                    updSource = ExtractJsonString(updJson, "source");
                    if (!string.Equals(updSource, "github", StringComparison.OrdinalIgnoreCase))
                    {
                        updJson = wc.DownloadString("https://api.github.com/repos/Gavosta/PlayOn/releases/latest");
                        updSource = "github";
                    }
                    updLatest = ExtractJsonString(updJson, "latestVersion");
                    if (string.IsNullOrEmpty(updLatest))
                    {
                        updLatest = ExtractJsonString(updJson, "tag_name").TrimStart('v', 'V');
                    }
                    updGhUrl = ExtractJsonString(updJson, "githubReleaseUrl");
                    if (string.IsNullOrEmpty(updGhUrl)) updGhUrl = ExtractJsonString(updJson, "html_url");
                    setupAssetUrl = ExtractAssetDownloadUrl(updJson, "PlayOn-Host-Admin-Setup-");
                    hasUpdate = !string.IsNullOrEmpty(updLatest) &&
                        (updJson.IndexOf("\\"hasUpdate\\":true", StringComparison.OrdinalIgnoreCase) >= 0 || CompareSemver(updLatest, "${RELEASE_VERSION}") > 0);
                    fetchedUpdate = string.Equals(updSource, "github", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(updLatest);
                }
            }
            catch { }

            if (mainForm == null || !mainForm.IsHandleCreated || mainForm.IsDisposed) return;
            mainForm.BeginInvoke((Action)(() => {
                updateLink.Enabled = true;
                if (fetchedUpdate)
                {
                    updateChecked = true;
                    if (!string.IsNullOrEmpty(updGhUrl)) releaseDownloadUrl = updGhUrl;
                    if (!string.IsNullOrEmpty(setupAssetUrl))
                    {
                        hostSetupDownloadUrl = setupAssetUrl;
                        hostSetupAssetName = ExtractAssetFilename(setupAssetUrl);
                    }
                    latestHostVersion = updLatest;
                }

                if (fetchedUpdate && hasUpdate && !string.IsNullOrEmpty(hostSetupDownloadUrl))
                {
                    updateLink.Text = "Installer M.A.J v" + updLatest + " (direct)";
                    updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    if (trayUpdateItem != null)
                    {
                        trayUpdateItem.Text = "Installer mise a jour v" + updLatest + " (donnees conservees)";
                        trayUpdateItem.Enabled = true;
                    }
                    if (triggerInstallIfFound)
                    {
                        DownloadAndInstallHostUpdateAsync();
                    }
                }
                else if (fetchedUpdate && hasUpdate)
                {
                    updateLink.Text = "M.A.J dispo : v" + updLatest;
                    updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    if (triggerInstallIfFound)
                    {
                        MessageBox.Show("Mise a jour v" + updLatest + " disponible sur GitHub, mais le fichier .exe est encore en cours de publication. Reessayez dans un instant.", "PlayOn Host Admin");
                    }
                }
                else if (fetchedUpdate)
                {
                    updateLink.Text = "v${RELEASE_VERSION} · A jour";
                    updateLink.LinkColor = Color.FromArgb(34, 197, 94);
                    if (trayUpdateItem != null) trayUpdateItem.Text = "PlayOn v${RELEASE_VERSION} a jour (re-verifier)";
                    if (triggerInstallIfFound)
                    {
                        MessageBox.Show("PlayOn Host Admin v${RELEASE_VERSION} est deja a jour (derniere version GitHub : v" + updLatest + ").", "PlayOn Host Admin");
                    }
                }
                else
                {
                    updateLink.Text = "v${RELEASE_VERSION} · Verifier M.A.J";
                    updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    if (triggerInstallIfFound)
                    {
                        MessageBox.Show("Impossible de contacter GitHub pour verifier les mises a jour. Verifiez votre connexion Internet.", "PlayOn Host Admin");
                    }
                }
            }));
        }

        static int CompareSemver(string a, string b)
        {
            var pa = (a ?? "0").Split('.');
            var pb = (b ?? "0").Split('.');
            int len = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < len; i++)
            {
                int va = 0;
                int vb = 0;
                if (i < pa.Length) int.TryParse(pa[i], out va);
                if (i < pb.Length) int.TryParse(pb[i], out vb);
                if (va != vb) return va.CompareTo(vb);
            }
            return 0;
        }

        static void DownloadAndInstallHostUpdateAsync()
        {
            if (isUpdating || string.IsNullOrEmpty(hostSetupDownloadUrl)) return;
            isUpdating = true;
            ShowMainWindow();
            updateLink.Enabled = false;
            if (trayUpdateItem != null) trayUpdateItem.Enabled = false;
            updateLink.Text = "Telechargement...";
            statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
            statusLabel.Text = "Telechargement direct de la mise a jour v" + latestHostVersion + " (donnees conservees)...";

            string tmpExe = Path.Combine(Path.GetTempPath(), "PlayOn-Host-Admin-Update.exe");
            StartHostSetupDownload(hostSetupDownloadUrl, tmpExe, true);
        }

        static void StartHostSetupDownload(string downloadUrl, string tmpExe, bool allowLocalFallback)
        {
            try
            {
                if (File.Exists(tmpExe)) File.Delete(tmpExe);
                var wc = new TimeoutWebClient(120000);
                wc.Headers.Add("User-Agent", "PlayOnHostAdmin/${RELEASE_VERSION}");
                wc.DownloadProgressChanged += (s, ev) => {
                    if (!mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                    mainForm.BeginInvoke((Action)(() => {
                        statusLabel.Text = "Telechargement mise a jour v" + latestHostVersion + " : " + ev.ProgressPercentage + "%...";
                    }));
                };
                wc.DownloadFileCompleted += (s, ev) => {
                    wc.Dispose();
                    if (ev.Error != null)
                    {
                        if (allowLocalFallback && !string.IsNullOrEmpty(hostSetupAssetName))
                        {
                            string localProxy = "http://127.0.0.1:3000/api/updates/download-asset?name=" + Uri.EscapeDataString(hostSetupAssetName);
                            AppendLog("[Update] Bascule sur le relais serveur local : " + localProxy);
                            StartHostSetupDownload(localProxy, tmpExe, false);
                            return;
                        }
                        isUpdating = false;
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.Text = "Reessayer M.A.J v" + latestHostVersion;
                                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                                statusLabel.Text = "Echec telechargement M.A.J : " + ev.Error.Message;
                            }));
                        }
                        return;
                    }
                    try
                    {
                        var fi = new FileInfo(tmpExe);
                        if (!fi.Exists || fi.Length < 500000)
                        {
                            throw new Exception("Installateur Windows incomplet (" + (fi.Exists ? fi.Length.ToString() : "0") + " octets).");
                        }
                        byte[] header = new byte[2];
                        using (var fs = File.OpenRead(tmpExe))
                        {
                            if (fs.Read(header, 0, 2) < 2 || header[0] != 0x4D || header[1] != 0x5A)
                            {
                                throw new Exception("Fichier telecharge invalide (en-tete PE manquant).");
                            }
                        }
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                if (pollTimer != null) pollTimer.Stop();
                                statusLabel.ForeColor = Color.FromArgb(34, 197, 94);
                                statusLabel.Text = "Installation v" + latestHostVersion + " en cours (vos donnees sont intactes)...";
                            }));
                        }
                        shuttingDownAll = true;
                        forceExit = true;
                        try { if (pollTimer != null) { pollTimer.Stop(); pollTimer.Dispose(); } } catch { }
                        DisposeTrayIcon();
                        string verCheck;
                        int existingPid;
                        if (ProbeHealthInfoSync(out verCheck, out existingPid) && existingPid > 0)
                        {
                            KillProcessTreeByPid(existingPid);
                        }
                        if (!attachedExisting) StopServer();
                        KillAuxiliaryHostProcesses();
                        ReleaseSingleInstanceMutex();
                        RefreshNotificationArea();

                        string installDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\');
                        string escDir = installDir.Replace("'", "''");
                        string escTmp = tmpExe.Replace("'", "''");
                        string psLaunch =
                            "$dir = '" + escDir + "'; " +
                            "$pkg = '" + escTmp + "'; " +
                            "for ($w = 0; $w -lt 25; $w++) { " +
                            "  Get-Process -Name 'PlayOn-Host-Admin','PlayOnHostAdmin' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; " +
                            "  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.Name -match '^(node|cloudflared|ffmpeg|ffprobe)[.]exe$') -and (($_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) -or ($_.CommandLine -match 'PlayOnHostAdmin|server[.]mjs|localhost:3000|127[.]0[.]0[.]1:3000|frag_keyframe')) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; " +
                            "  $left = Get-Process -Name 'PlayOn-Host-Admin','PlayOnHostAdmin' -ErrorAction SilentlyContinue; " +
                            "  if (-not $left) { break }; " +
                            "  Start-Sleep -Milliseconds 250; " +
                            "}; " +
                            "try { Unblock-File -LiteralPath $pkg -ErrorAction SilentlyContinue } catch {}; " +
                            "foreach ($subCache in @('Cache','Code Cache','Service Worker\\\\CacheStorage','Service Worker\\\\ScriptCache')) { $cp = Join-Path (Join-Path $env:LOCALAPPDATA 'PlayOnHostAdmin\\\\BrowserProfile\\\\Default') $subCache; if (Test-Path -LiteralPath $cp) { Remove-Item -LiteralPath $cp -Recurse -Force -ErrorAction SilentlyContinue } }; " +
                            "$innoLog = Join-Path $env:TEMP 'PlayOn-Host-Update-Inno.log'; " +
                            "$innoArgs = '/VERYSILENT /SP- /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /LOG=\\"' + $innoLog + '\\" /DIR=\\"' + $dir + '\\"'; " +
                            "Start-Process -FilePath $pkg -ArgumentList $innoArgs -Wait -ErrorAction SilentlyContinue; " +
                            "Remove-Item -LiteralPath $pkg -Force -ErrorAction SilentlyContinue; " +
                            "$up = $false; for ($i=0; $i -lt 14; $i++) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop; if ($r.StatusCode -eq 200) { $up = $true; break } } catch {}; Start-Sleep -Milliseconds 900 }; " +
                            "if (-not $up) { $exe = Join-Path $dir 'PlayOn-Host-Admin.exe'; if (Test-Path -LiteralPath $exe) { Start-Process -FilePath $exe -ArgumentList '--restart --minimized' -WorkingDirectory $dir } }";
                        string psEncoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(psLaunch));
                        var delayPsi = new ProcessStartInfo(
                            "powershell.exe",
                            "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand " + psEncoded
                        );
                        delayPsi.UseShellExecute = false;
                        delayPsi.CreateNoWindow = true;
                        delayPsi.WindowStyle = ProcessWindowStyle.Hidden;
                        Process.Start(delayPsi);
                        try { Application.Exit(); } catch { }
                        Environment.Exit(0);
                    }
                    catch (Exception ex)
                    {
                        isUpdating = false;
                        AppendLog("[Update-ERR] " + ex.Message);
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.Text = "Reessayer M.A.J v" + latestHostVersion;
                                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                                statusLabel.Text = "Erreur installation M.A.J : " + ex.Message;
                            }));
                        }
                    }
                };
                wc.DownloadFileAsync(new Uri(downloadUrl), tmpExe);
            }
            catch (Exception ex)
            {
                if (allowLocalFallback && !string.IsNullOrEmpty(hostSetupAssetName))
                {
                    string localProxy = "http://127.0.0.1:3000/api/updates/download-asset?name=" + Uri.EscapeDataString(hostSetupAssetName);
                    StartHostSetupDownload(localProxy, tmpExe, false);
                    return;
                }
                isUpdating = false;
                updateLink.Enabled = true;
                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                statusLabel.Text = "Erreur mise a jour : " + ex.Message;
            }
        }

        static string ExtractAssetFilename(string url)
        {
            if (string.IsNullOrEmpty(url)) return "";
            try
            {
                var uri = new Uri(url);
                string query = uri.Query ?? "";
                int nameIdx = query.IndexOf("name=", StringComparison.OrdinalIgnoreCase);
                if (nameIdx >= 0)
                {
                    string val = query.Substring(nameIdx + 5);
                    int amp = val.IndexOf('&');
                    if (amp >= 0) val = val.Substring(0, amp);
                    return Uri.UnescapeDataString(val);
                }
                string[] segs = uri.AbsolutePath.Split('/');
                return segs.Length > 0 ? Uri.UnescapeDataString(segs[segs.Length - 1]) : "";
            }
            catch
            {
                int slash = url.LastIndexOf('/');
                return slash >= 0 && slash + 1 < url.Length ? url.Substring(slash + 1) : "";
            }
        }

        static string ExtractAssetDownloadUrl(string json, string assetPrefix)
        {
            string[] keys = new string[] { "\\"downloadUrl\\":\\"", "\\"browser_download_url\\":\\"" };
            foreach (var key in keys)
            {
                int pos = 0;
                while (pos < json.Length)
                {
                    int urlIdx = json.IndexOf(key, pos, StringComparison.Ordinal);
                    if (urlIdx < 0) break;
                    int start = urlIdx + key.Length;
                    int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
                    if (end <= start) break;
                    string candidate = json.Substring(start, end - start);
                    if (candidate.IndexOf(assetPrefix, StringComparison.OrdinalIgnoreCase) >= 0 &&
                        candidate.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                    {
                        return candidate;
                    }
                    pos = end + 1;
                }
            }
            return "";
        }

        static string ExtractJsonString(string json, string key)
        {
            string token = "\\"" + key + "\\":\\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return "";
            int start = idx + token.Length;
            int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
            return end > start ? json.Substring(start, end - start) : "";
        }

        static void OpenAdminBrowser(string targetUrl)
        {
            string[] candidates = new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\\\Edge\\\\Application\\\\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft\\\\Edge\\\\Application\\\\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google\\\\Chrome\\\\Application\\\\chrome.exe")
            };
            foreach (var b in candidates)
            {
                if (File.Exists(b))
                {
                    Process.Start(b, "--app=" + targetUrl + " --window-size=1360,860 --no-first-run");
                    return;
                }
            }
            Process.Start(new ProcessStartInfo(targetUrl) { UseShellExecute = true });
        }

        static void StopServer()
        {
            isStopping = true;
            try
            {
                if (serverProc != null && !serverProc.HasExited)
                {
                    try
                    {
                        var tk = new ProcessStartInfo("taskkill.exe", "/T /F /PID " + serverProc.Id);
                        tk.UseShellExecute = false;
                        tk.CreateNoWindow = true;
                        var p = Process.Start(tk);
                        if (p != null) p.WaitForExit(3000);
                    }
                    catch { }
                    try { if (!serverProc.HasExited) serverProc.Kill(); } catch { }
                }
            }
            catch { }
        }
    }
}
`;

      const buildHostExeBat = `@echo off
title Compilation PlayOn-Host-Admin.exe
set CSC=%SystemRoot%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe
if not exist "%CSC%" set CSC=%SystemRoot%\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe
if exist "%~dp0playon.ico" (
  "%CSC%" /target:winexe /win32icon:"%~dp0playon.ico" /out:"%~dp0PlayOn-Host-Admin.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "%~dp0PlayOnHostAdmin.cs"
) else (
  "%CSC%" /target:winexe /out:"%~dp0PlayOn-Host-Admin.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "%~dp0PlayOnHostAdmin.cs"
)
if %errorlevel%==0 (
  echo [OK] PlayOn-Host-Admin.exe cree avec succes !
) else (
  echo [Erreur] Impossible de compiler PlayOn-Host-Admin.exe
)
`;

      const installHostPs1 = `# PlayOn v${RELEASE_VERSION} — Installateur Serveur Hote Windows (Admin uniquement)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Write-Host "=== Installation PlayOn Host Admin v${RELEASE_VERSION} ===" -ForegroundColor Yellow

$BundledNode = Join-Path $PSScriptRoot "bin\\node.exe"
if (-not (Test-Path $BundledNode) -and -not (Get-Command node -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Node.js 22 LTS absent -> installation automatique via winget..." -ForegroundColor Cyan
    winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
  } else {
    Write-Host "Installez Node.js 22+ depuis https://nodejs.org/ puis relancez Install-Windows-Host.bat" -ForegroundColor Red
    exit 1
  }
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Installation de FFmpeg (transcodage H.265/H.264/MKV/AVI/AC3/FLAC CPU+GPU)..." -ForegroundColor Cyan
    try { winget install --id Gyan.FFmpeg --exact --accept-package-agreements --accept-source-agreements } catch {}
  }
}

$ExePath = Join-Path $PSScriptRoot "PlayOn-Host-Admin.exe"
if (-not (Test-Path $ExePath) -and (Test-Path (Join-Path $PSScriptRoot "Build-Host-Admin-Exe.bat"))) {
  cmd /c (Join-Path $PSScriptRoot "Build-Host-Admin-Exe.bat")
}

try {
  New-NetFirewallRule -DisplayName "PlayOn Serveur Media (Port 3000)" \`
    -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
  New-NetFirewallRule -DisplayName "PlayOn Decouverte Auto (UDP 3001)" \`
    -Direction Inbound -Protocol UDP -LocalPort 3001 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
  Write-Host "[OK] Pare-feu Windows ouvert sur le reseau prive (TCP 3000 + UDP 3001)." -ForegroundColor Green
} catch {
  Write-Host "[Info] Executez en Administrateur si vous souhaitez ouvrir le pare-feu automatiquement." -ForegroundColor DarkYellow
}

$WshShell = New-Object -ComObject WScript.Shell
$Desktop = [Environment]::GetFolderPath("Desktop")
$StartMenu = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"
$IcoPath = Join-Path $PSScriptRoot "playon.ico"
foreach ($dir in @($Desktop, $StartMenu)) {
  Remove-Item (Join-Path $dir "LibreStream Host Admin.lnk") -Force -ErrorAction SilentlyContinue
  $Shortcut = $WshShell.CreateShortcut((Join-Path $dir "PlayOn Host Admin.lnk"))
  if (Test-Path $ExePath) {
    $Shortcut.TargetPath = $ExePath
    $Shortcut.IconLocation = "$ExePath,0"
  } else {
    $Shortcut.TargetPath = "powershell.exe"
    $Shortcut.Arguments = "-ExecutionPolicy Bypass -File \`"$PSScriptRoot\\Start-PlayOn-Server.ps1\`""
    if (Test-Path $IcoPath) { $Shortcut.IconLocation = "$IcoPath,0" }
  }
  $Shortcut.WorkingDirectory = $PSScriptRoot
  $Shortcut.Description = "PlayOn Host Admin - Gerer le serveur et le tunnel HTTPS"
  $Shortcut.Save()
}

Write-Host "[OK] Raccourcis Bureau & Menu Demarrer crees (PlayOn Host Admin)." -ForegroundColor Green
if (Test-Path $ExePath) {
  Start-Process $ExePath
} else {
  & "$PSScriptRoot\\Start-PlayOn-Server.ps1"
}
`;

      const installHostBat = `@echo off
title Installation PlayOn Host Admin Windows v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0Install-Windows-Host.ps1"
pause
`;

      const startPs1 = `# PlayOn Serveur Hote Windows v${RELEASE_VERSION}
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13 } catch { try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {} }
Set-Location $PSScriptRoot

$LogsDir = Join-Path $PSScriptRoot "logs"
New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
$BinDir = Join-Path $PSScriptRoot "bin"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

Write-Host "=== PlayOn Serveur Hote Windows v${RELEASE_VERSION} ===" -ForegroundColor Yellow

$env:NODE_ENV = "production"
$env:PORT = "3000"
$env:PLAYON_HOST_OS = "windows"
$env:PLAYON_AUTO_TUNNEL = "true"
$env:PLAYON_HOST_APP_DIR = $PSScriptRoot

# Recherche fiable de Node.js (embarque -> PATH -> emplacements standards -> telechargement portable)
$NodeExe = $null
$ProgFilesX86 = [Environment]::GetFolderPath("ProgramFilesX86")
$LocalAppData = [Environment]::GetFolderPath("LocalApplicationData")
$NodeCandidates = @(
  (Join-Path $BinDir "node.exe"),
  (Join-Path $env:ProgramFiles "nodejs\\node.exe"),
  (Join-Path $ProgFilesX86 "nodejs\\node.exe"),
  (Join-Path $LocalAppData "Programs\\nodejs\\node.exe")
)
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($NodeCmd -and $NodeCmd.Source) {
  $NodeExe = $NodeCmd.Source
}
if (-not $NodeExe) {
  $NodeExe = $NodeCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}

if (-not $NodeExe) {
  Write-Host "Node.js absent : telechargement automatique du binaire portable Node.js 22..." -ForegroundColor Cyan
  $NodeArch = if ([Environment]::Is64BitOperatingSystem) { "win-x64" } else { "win-x86" }
  $NodeVer = "v22.14.0"
  $NodeZipUrl = "https://nodejs.org/dist/$NodeVer/node-$NodeVer-$NodeArch.zip"
  $NodeZipPath = Join-Path $BinDir "node-portable.zip"
  $NodeExtractDir = Join-Path $BinDir "node-extract"
  try {
    Invoke-WebRequest -Uri $NodeZipUrl -OutFile $NodeZipPath -UseBasicParsing -TimeoutSec 120
    Expand-Archive -Path $NodeZipPath -DestinationPath $NodeExtractDir -Force
    $ExtractedNode = Get-ChildItem -Path $NodeExtractDir -Filter "node.exe" -Recurse | Select-Object -First 1
    if ($ExtractedNode) {
      Copy-Item $ExtractedNode.FullName (Join-Path $BinDir "node.exe") -Force
      $NodeExe = Join-Path $BinDir "node.exe"
      Write-Host "[OK] Node.js portable pret." -ForegroundColor Green
    }
    Remove-Item $NodeZipPath -Force -ErrorAction SilentlyContinue
    Remove-Item $NodeExtractDir -Recurse -Force -ErrorAction SilentlyContinue
  } catch {
    Write-Error "Impossible d'installer Node.js automatiquement : $_"
    exit 1
  }
}

if (-not $NodeExe -or -not (Test-Path $NodeExe)) {
  Write-Error "Node.js 22+ introuvable. Installez Node.js depuis https://nodejs.org/"
  exit 1
}

$NodeDir = Split-Path $NodeExe -Parent
$env:PATH = "$BinDir;$NodeDir;$env:PATH"

$BundleEntry = Join-Path $PSScriptRoot "server.mjs"
$TsEntry = Join-Path $PSScriptRoot "server.ts"

if (Test-Path $BundleEntry) {
  Write-Host "Demarrage rapide PlayOn (bundle production) sur http://localhost:3000/?mode=host" -ForegroundColor Green
  & $NodeExe $BundleEntry
  exit $LASTEXITCODE
}

if (-not (Test-Path (Join-Path $PSScriptRoot "node_modules"))) {
  Write-Host "Installation des dependances locales..." -ForegroundColor Cyan
  $NpmCmd = Join-Path $NodeDir "npm.cmd"
  if (Test-Path $NpmCmd) {
    & $NpmCmd install --omit=dev
  } else {
    npm install --omit=dev
  }
}

if (-not (Test-Path (Join-Path $PSScriptRoot "dist"))) {
  Write-Host "Compilation de l'interface web..." -ForegroundColor Cyan
  $NpmCmd = Join-Path $NodeDir "npm.cmd"
  if (Test-Path $NpmCmd) {
    & $NpmCmd run build
  } else {
    npm run build
  }
}

$TsxCli = Join-Path $PSScriptRoot "node_modules\\tsx\\dist\\cli.mjs"
if (Test-Path $TsxCli) {
  & $NodeExe $TsxCli $TsEntry
  exit $LASTEXITCODE
}

& $NodeExe --experimental-strip-types $TsEntry
exit $LASTEXITCODE
`;

      const startBat = `@echo off
title PlayOn Host Admin Server
powershell -ExecutionPolicy Bypass -File "%~dp0Start-PlayOn-Server.ps1"
pause
`;

      const firewallPs1 = `New-NetFirewallRule -DisplayName "PlayOn Serveur Media (Port 3000)" \`
  -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow
New-NetFirewallRule -DisplayName "PlayOn Decouverte Auto (UDP 3001)" \`
  -Direction Inbound -Protocol UDP -LocalPort 3001 -Profile Private -Action Allow
Write-Host "Regles pare-feu Windows ajoutees pour le profil Reseau Prive (TCP 3000 + UDP 3001)." -ForegroundColor Green
`;

      const startupPs1 = `$WshShell = New-Object -ComObject WScript.Shell
$Startup = [Environment]::GetFolderPath("Startup")
$Shortcut = $WshShell.CreateShortcut("$Startup\\PlayOn-Host-Admin.lnk")
$Shortcut.TargetPath = "powershell.exe"
$Shortcut.Arguments = "-WindowStyle Minimized -ExecutionPolicy Bypass -File \`"$PSScriptRoot\\Start-PlayOn-Server.ps1\`""
$Shortcut.WorkingDirectory = $PSScriptRoot
$Shortcut.Save()
Write-Host "Demarrage automatique configure dans : $Startup"
`;

      const innoIss = `; Script Inno Setup 6 — Genere PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe
[Setup]
AppId={{B4A1E9D2-7C34-4F8A-9E12-6D5C8A2B3F10}}
AppName=PlayOn Host Admin
AppVerName=PlayOn Host Admin
AppVersion=${RELEASE_VERSION}
UninstallDisplayName=PlayOn Host Admin
AppPublisher=PlayOn Open Source
AppPublisherURL=https://github.com/Gavosta/PlayOn
AppSupportURL=https://github.com/Gavosta/PlayOn/releases
AppUpdatesURL=https://github.com/Gavosta/PlayOn/releases
VersionInfoVersion=${RELEASE_VERSION}.0
VersionInfoCompany=PlayOn Open Source
VersionInfoDescription=PlayOn Host Admin Media Server Setup
VersionInfoProductName=PlayOn Host Admin
VersionInfoProductVersion=${RELEASE_VERSION}.0
VersionInfoCopyright=PlayOn Open Source
DefaultDirName={localappdata}\\PlayOnHostAdmin
UsePreviousAppDir=yes
DefaultGroupName=PlayOn Host Admin
UsePreviousGroup=yes
OutputBaseFilename=PlayOn-Host-Admin-Setup-${RELEASE_VERSION}
SetupIconFile=playon.ico
UninstallDisplayIcon={app}\\PlayOn-Host-Admin.exe
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
DirExistsWarning=no
DisableReadyPage=yes
CloseApplications=force
CloseApplicationsFilter=*.exe
RestartApplications=no

[Tasks]
Name: "autostart"; Description: "Demarrer automatiquement PlayOn Host Admin avec Windows (en arriere-plan)"

[Files]
Source: "*"; DestDir: "{app}"; Flags: ignoreversion overwritereadonly recursesubdirs createallsubdirs

[InstallDelete]
Type: filesandordirs; Name: "{app}\\dist"
Type: filesandordirs; Name: "{app}\\public"
Type: files; Name: "{app}\\server.mjs"
Type: files; Name: "{app}\\PlayOn-Host-Admin.exe"
Type: files; Name: "{app}\\PlayOnHostAdmin.cs"
Type: files; Name: "{app}\\Start-PlayOn-Host.bat"
Type: files; Name: "{app}\\Lancer-PlayOn-Host.ps1"
Type: files; Name: "{autodesktop}\\LibreStream Host Admin.lnk"
Type: files; Name: "{userdesktop}\\LibreStream Host Admin.lnk"
Type: files; Name: "{userprograms}\\LibreStream Host Admin.lnk"
Type: files; Name: "{autoprograms}\\LibreStream Host Admin.lnk"
Type: files; Name: "{userprograms}\\LibreStream Host Admin\\LibreStream Host Admin.lnk"
Type: files; Name: "{userstartup}\\LibreStream-Host-Admin.lnk"

[Icons]
Name: "{group}\\PlayOn Host Admin"; Filename: "{app}\\PlayOn-Host-Admin.exe"; IconFilename: "{app}\\playon.ico"
Name: "{autodesktop}\\PlayOn Host Admin"; Filename: "{app}\\PlayOn-Host-Admin.exe"; IconFilename: "{app}\\playon.ico"

[Registry]
Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\Run"; ValueType: string; ValueName: "PlayOnHostAdmin"; ValueData: """{app}\\PlayOn-Host-Admin.exe"" --minimized"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\\PlayOn-Host-Admin.exe"; Parameters: "--restart"; Description: "Lancer PlayOn Host Admin"; Flags: nowait postinstall skipifsilent
Filename: "{app}\\PlayOn-Host-Admin.exe"; Parameters: "--restart --minimized"; Flags: nowait skipifnotsilent

[Code]
procedure StopRunningPlayOnHost(const KnownDir: String);
var
  ResultCode: Integer;
  PsScript: String;
  PsFile: String;
  CleanDir: String;
begin
  CleanDir := KnownDir;
  if CleanDir <> '' then
    CleanDir := RemoveBackslashUnlessRoot(CleanDir);
  if (CleanDir <> '') and FileExists(CleanDir + '\\PlayOn-Host-Admin.exe') then
    Exec(CleanDir + '\\PlayOn-Host-Admin.exe', '--quit', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

  Exec('taskkill.exe', '/F /IM PlayOn-Host-Admin.exe /T', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('taskkill.exe', '/F /IM PlayOnHostAdmin.exe /T', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

  PsFile := ExpandConstant('{tmp}\\stop-playon-host.ps1');
  StringChangeEx(CleanDir, '''', '''''', True);
  PsScript :=
    '$dir = ''' + CleanDir + '''' + #13#10 +
    'Get-Process -Name "PlayOn-Host-Admin","PlayOnHostAdmin" -ErrorAction SilentlyContinue | ForEach-Object {' + #13#10 +
    '  try {' + #13#10 +
    '    $exeDir = Split-Path $_.Path -Parent' + #13#10 +
    '    if ($exeDir -and (Test-Path -LiteralPath $_.Path)) { $null = (Start-Process -FilePath $_.Path -ArgumentList "--quit" -WindowStyle Hidden -PassThru -ErrorAction SilentlyContinue).WaitForExit(1800) }' + #13#10 +
    '  } catch {}' + #13#10 +
    '}' + #13#10 +
    'for ($i = 0; $i -lt 24; $i++) {' + #13#10 +
    '  Get-Process -Name "PlayOn-Host-Admin","PlayOnHostAdmin" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue' + #13#10 +
    '  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.Name -match "^(node|cloudflared|ffmpeg|ffprobe)\\.exe$") -and (($dir -ne "" -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) -or ($_.CommandLine -match "PlayOnHostAdmin|server\\.mjs|localhost:3000|127\\.0\\.0\\.1:3000|frag_keyframe")) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }' + #13#10 +
    '  $alive = Get-Process -Name "PlayOn-Host-Admin","PlayOnHostAdmin" -ErrorAction SilentlyContinue' + #13#10 +
    '  $childAlive = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.Name -match "^(node|cloudflared|ffmpeg|ffprobe)\\.exe$") -and (($dir -ne "" -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) -or ($_.CommandLine -match "PlayOnHostAdmin|server\\.mjs|localhost:3000|127\\.0\\.0\\.1:3000|frag_keyframe")) }' + #13#10 +
    '  if (-not $alive -and -not $childAlive) { break }' + #13#10 +
    '  Start-Sleep -Milliseconds 250' + #13#10 +
    '}' + #13#10 +
    'try {' + #13#10 +
    '  Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class PlayOnTrayClean { [DllImport(""user32.dll"")] public static extern IntPtr FindWindow(string c, string n); [DllImport(""user32.dll"")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string n); [DllImport(""user32.dll"")] public static extern bool SendNotifyMessage(IntPtr h, uint m, IntPtr w, IntPtr l); public static void Sweep() { IntPtr s = FindWindow(""Shell_TrayWnd"", null); IntPtr tn = s != IntPtr.Zero ? FindWindowEx(s, IntPtr.Zero, ""TrayNotifyWnd"", null) : IntPtr.Zero; IntPtr sp = tn != IntPtr.Zero ? FindWindowEx(tn, IntPtr.Zero, ""SysPager"", null) : IntPtr.Zero; IntPtr tb = sp != IntPtr.Zero ? FindWindowEx(sp, IntPtr.Zero, ""ToolbarWindow32"", null) : IntPtr.Zero; if (tb != IntPtr.Zero) { for (int x=4; x<800; x+=14) for (int y=4; y<64; y+=14) SendNotifyMessage(tb, 0x0200, IntPtr.Zero, new IntPtr((y<<16)|x)); } IntPtr ov = FindWindow(""NotifyIconOverflowWindow"", null); IntPtr otb = ov != IntPtr.Zero ? FindWindowEx(ov, IntPtr.Zero, ""ToolbarWindow32"", null) : IntPtr.Zero; if (otb != IntPtr.Zero) { for (int x=4; x<600; x+=14) for (int y=4; y<400; y+=14) SendNotifyMessage(otb, 0x0200, IntPtr.Zero, new IntPtr((y<<16)|x)); } } }" -ErrorAction SilentlyContinue' + #13#10 +
    '  [PlayOnTrayClean]::Sweep()' + #13#10 +
    '} catch {}' + #13#10;

  if SaveStringToFile(PsFile, PsScript, False) then
    Exec('powershell.exe', '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + PsFile + '"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(500);
end;

function InitializeSetup(): Boolean;
var
  PrevDir: String;
begin
  Result := True;
  PrevDir := '';
  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{B4A1E9D2-7C34-4F8A-9E12-6D5C8A2B3F10}_is1', 'InstallLocation', PrevDir) then
    PrevDir := ExpandConstant('{localappdata}\\PlayOnHostAdmin');
  StopRunningPlayOnHost(PrevDir);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  StopRunningPlayOnHost(ExpandConstant('{app}'));
end;
`;

      const releaseNotes = `# PlayOn Host Admin Windows (.exe) — Release v${RELEASE_VERSION}

## Nouveautes & correctifs v${RELEASE_VERSION}
- **Mise a jour silencieuse fiabilisee** : fermeture ordonnee de Node.js, FFmpeg, FFprobe et Cloudflared + liberation du verrou avant lancement d'Inno Setup, avec bascule sur le relais serveur local si GitHub echoue.
- **Lecture & transcodage vidéo/audio corriges** : detection automatique des flux 10-bit/HDR/High 10, bascule GPU -> CPU avant envoi HTTP si le materiel echoue, timestamps frag-MP4 alignes et audio 48 kHz stable.

## Application 1 : Serveur Hote & Administration Uniquement
- Executable Windows dedie (\`PlayOn-Host-Admin.exe\` / \`PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe\`)
- Interface Admin \`/?mode=host\` : gestion des dossiers Windows, transcodage CPU/GPU (H.265, H.264, MKV, AVI, Lossless FLAC, AAC, AC3), comptes utilisateurs
- Tunnel HTTPS securise automatique (TLS 1.3 via \`cloudflared\`) sans Tailscale, sans WireGuard et sans ouvrir de port routeur

## Garder une URL HTTPS fixe a vie (option recommandee via Tailscale Funnel gratuit)
1. Installez Tailscale sur le PC hote (\`tailscale.com/download\`), connectez-vous puis allez sur \`https://login.tailscale.com/admin/dns\`.
2. Descendez tout en bas de la page DNS et cliquez sur **Enable HTTPS** (verifiez que **MagicDNS** est actif).
3. Ouvrez **Windows PowerShell** et executez :
   \`tailscale funnel --bg 3000\`
   (Si un lien \`https://login.tailscale.com/...\` s'affiche la premiere fois, ouvrez-le pour autoriser Funnel puis relancez la commande.)
   - Verifier l'URL plus tard : \`tailscale funnel status\`
   - Desactiver si besoin : \`tailscale funnel --https=443 off\`
4. Dans PlayOn -> **Reseau**, choisissez **Optionnel : Reseau maille Tailscale**, collez l'URL \`https://....ts.net\`, cochez **Certificat TLS / HTTPS actif** et cliquez sur **Enregistrer**.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/PlayOnHostAdmin.cs`, content: hostAdminCs },
          { name: `${root}/Build-Host-Admin-Exe.bat`, content: buildHostExeBat },
          { name: `${root}/Install-Windows-Host.bat`, content: installHostBat },
          { name: `${root}/Install-Windows-Host.ps1`, content: installHostPs1 },
          { name: `${root}/Start-PlayOn-Server.bat`, content: startBat },
          { name: `${root}/Start-PlayOn-Server.ps1`, content: startPs1 },
          { name: `${root}/Open-Windows-Firewall.ps1`, content: firewallPs1 },
          { name: `${root}/Enable-AutoStart.ps1`, content: startupPs1 },
          { name: `${root}/PlayOn-Host-Setup.iss`, content: innoIss },
          { name: `${root}/host-folders.json`, content: foldersJson },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-Windows-Host-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'windows': {
      const root = `PlayOn-v${RELEASE_VERSION}-Windows-Client`;

      const playerCs = `using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PlayOnPlayer
{
    class TimeoutWebClient : WebClient
    {
        private readonly int timeoutMs;
        public TimeoutWebClient(int timeoutMs) { this.timeoutMs = timeoutMs; }
        protected override WebRequest GetWebRequest(Uri address)
        {
            var req = base.GetWebRequest(address);
            if (req != null) req.Timeout = timeoutMs;
            return req;
        }
    }

    static class Program
    {
        private const string AutoStartRegPath = @"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string AutoStartValueName = "PlayOnPlayer";
        private static bool userClickedClose = false;

        class PlayerForm : Form
        {
            private const int WM_CLOSE = 0x0010;
            private const int WM_QUERYENDSESSION = 0x0011;
            private const int WM_ENDSESSION = 0x0016;
            private const int WM_SYSCOMMAND = 0x0112;
            private const int SC_CLOSE = 0xF060;

            protected override void SetVisibleCore(bool value)
            {
                if (!allowMainWindowVisible)
                {
                    if (!IsHandleCreated) CreateHandle();
                    value = false;
                }
                base.SetVisibleCore(value);
            }

            protected override void WndProc(ref Message m)
            {
                if (m.Msg == WM_QUERYENDSESSION)
                {
                    forceExit = true;
                    DisposeTrayIcon();
                    ReleasePlayerMutex();
                    m.Result = new IntPtr(1);
                    return;
                }
                if (m.Msg == WM_ENDSESSION)
                {
                    if (m.WParam != IntPtr.Zero)
                    {
                        forceExit = true;
                        QuitPlayerCompletely();
                    }
                    m.Result = IntPtr.Zero;
                    return;
                }
                if (m.Msg == WM_SYSCOMMAND && ((m.WParam.ToInt64() & 0xFFF0) == SC_CLOSE))
                {
                    userClickedClose = true;
                    try
                    {
                        base.WndProc(ref m);
                    }
                    finally
                    {
                        userClickedClose = false;
                    }
                    return;
                }
                if (m.Msg == WM_CLOSE)
                {
                    if (!userClickedClose)
                    {
                        forceExit = true;
                    }
                }
                base.WndProc(ref m);
            }
        }
        private static string releaseUrl = "https://github.com/Gavosta/PlayOn/releases";
        private static string playerSetupDownloadUrl = "";
        private static string playerSetupAssetName = "";
        private static string latestPlayerVersion = "";
        private static Form mainForm;
        private static Label subtitleLabel;
        private static TextBox urlInput;
        private static CheckBox autoStartCheck;
        private static LinkLabel updateLink;
        private static NotifyIcon trayIcon;
        private static ToolStripMenuItem trayAutoStartItem;
        private static ToolStripMenuItem trayUpdateItem;
        private static string urlFile;
        private static bool forceExit = false;
        private static bool balloonShown = false;
        private static bool startMinimized = false;
        private static bool allowMainWindowVisible = true;
        private static bool forceConfigure = false;
        private static bool isUpdating = false;
        private const string PlayerQuitSignalName = @"Local\\PlayOnPlayer_QuitSignal";
        private static EventWaitHandle playerQuitSignal;
        private static volatile bool playerShuttingDown = false;
        private static bool startedInBackground = false;
        private static Mutex playerMutex;

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        private const int SW_RESTORE = 9;

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool SendNotifyMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        private const uint WM_MOUSEMOVE = 0x0200;

        static void SweepToolbarRect(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            RECT r;
            if (!GetClientRect(hwnd, out r)) return;
            if (r.Right <= 0 || r.Bottom <= 0 || r.Right > 4096 || r.Bottom > 2048) return;
            for (int x = 4; x < r.Right; x += 12)
            {
                for (int y = 4; y < r.Bottom; y += 12)
                {
                    IntPtr lParam = new IntPtr((y << 16) | (x & 0xFFFF));
                    SendNotifyMessage(hwnd, WM_MOUSEMOVE, IntPtr.Zero, lParam);
                }
            }
        }

        static void RefreshNotificationArea()
        {
            try
            {
                IntPtr shellTray = FindWindow("Shell_TrayWnd", null);
                if (shellTray != IntPtr.Zero)
                {
                    IntPtr trayNotify = FindWindowEx(shellTray, IntPtr.Zero, "TrayNotifyWnd", null);
                    if (trayNotify != IntPtr.Zero)
                    {
                        IntPtr sysPager = FindWindowEx(trayNotify, IntPtr.Zero, "SysPager", null);
                        IntPtr toolbar = FindWindowEx(sysPager != IntPtr.Zero ? sysPager : trayNotify, IntPtr.Zero, "ToolbarWindow32", null);
                        SweepToolbarRect(toolbar);
                    }
                }
                IntPtr overflow = FindWindow("NotifyIconOverflowWindow", null);
                if (overflow != IntPtr.Zero)
                {
                    IntPtr overflowToolbar = FindWindowEx(overflow, IntPtr.Zero, "ToolbarWindow32", null);
                    SweepToolbarRect(overflowToolbar);
                }
            }
            catch { }
        }

        static void DisposeTrayIcon()
        {
            try
            {
                if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed && mainForm.InvokeRequired)
                {
                    mainForm.Invoke((Action)(() => DisposeTrayIcon()));
                    return;
                }
                if (trayIcon != null)
                {
                    try { trayIcon.Visible = false; } catch { }
                    try { trayIcon.Icon = null; } catch { }
                    try { trayIcon.Dispose(); } catch { }
                    trayIcon = null;
                }
                try { Application.DoEvents(); } catch { }
            }
            catch { }
            RefreshNotificationArea();
        }

        static void SignalRunningPlayersAndWait(int waitMs)
        {
            try
            {
                using (var existing = EventWaitHandle.OpenExisting(PlayerQuitSignalName))
                {
                    existing.Set();
                }
            }
            catch { }

            int selfPid = Process.GetCurrentProcess().Id;
            string[] procNames = new string[] { "PlayOn-Player", "PlayOnPlayer" };
            int waited = 0;
            while (waited < waitMs)
            {
                bool anyOther = false;
                try
                {
                    foreach (var procName in procNames)
                    {
                        foreach (var p in Process.GetProcessesByName(procName))
                        {
                            if (p.Id != selfPid && !p.HasExited)
                            {
                                anyOther = true;
                                break;
                            }
                        }
                        if (anyOther) break;
                    }
                }
                catch { }
                if (!anyOther) break;
                Thread.Sleep(150);
                waited += 150;
            }

            try
            {
                foreach (var procName in procNames)
                {
                    foreach (var p in Process.GetProcessesByName(procName))
                    {
                        if (p.Id != selfPid && !p.HasExited)
                        {
                            try { p.Kill(); p.WaitForExit(1500); } catch { }
                        }
                    }
                }
            }
            catch { }
            ClosePlayOnBrowserProfileWindows();
            RefreshNotificationArea();
        }

        static void ClosePlayOnBrowserProfileWindows()
        {
            try
            {
                string ps = "-NoProfile -WindowStyle Hidden -Command \\"Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(msedge|chrome|brave)[.]exe$' -and $_.CommandLine -like '*PlayOnPlayer*BrowserProfile*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\\"";
                var psi = new ProcessStartInfo("powershell.exe", ps);
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                var proc = Process.Start(psi);
                if (proc != null) proc.WaitForExit(3000);
            }
            catch { }
        }

        static void StartPlayerQuitListener()
        {
            try
            {
                bool created;
                playerQuitSignal = new EventWaitHandle(false, EventResetMode.ManualReset, PlayerQuitSignalName, out created);
                var t = new Thread(() => {
                    try
                    {
                        while (!playerShuttingDown)
                        {
                            if (playerQuitSignal.WaitOne(400))
                            {
                                if (playerShuttingDown) break;
                                if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                                {
                                    try { mainForm.BeginInvoke((Action)(() => QuitPlayerCompletely())); }
                                    catch { QuitPlayerCompletely(); }
                                }
                                else
                                {
                                    QuitPlayerCompletely();
                                }
                                break;
                            }
                        }
                    }
                    catch { }
                });
                t.IsBackground = true;
                t.Start();
            }
            catch { }
        }

        static void QuitPlayerCompletely()
        {
            if (playerShuttingDown) return;
            playerShuttingDown = true;
            forceExit = true;
            try { if (playerQuitSignal != null) { playerQuitSignal.Set(); playerQuitSignal.Dispose(); playerQuitSignal = null; } } catch { }
            DisposeTrayIcon();
            ReleasePlayerMutex();
            RefreshNotificationArea();
            try { if (mainForm != null && !mainForm.IsDisposed) mainForm.Close(); } catch { }
            try { Application.Exit(); } catch { }
            Environment.Exit(0);
        }

        static void RestartPlayerCleanly()
        {
            if (playerShuttingDown || isUpdating) return;
            playerShuttingDown = true;
            forceExit = true;
            try { if (playerQuitSignal != null) { playerQuitSignal.Set(); playerQuitSignal.Dispose(); playerQuitSignal = null; } } catch { }
            DisposeTrayIcon();
            ReleasePlayerMutex();
            RefreshNotificationArea();
            try
            {
                string exePath = Application.ExecutablePath;
                string extraArg = startedInBackground ? " --minimized" : "";
                var psi = new ProcessStartInfo(
                    "cmd.exe",
                    "/c ping -n 2 127.0.0.1 >nul & start \\"\\" \\"" + exePath + "\\"" + extraArg
                );
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }
            try { if (mainForm != null && !mainForm.IsDisposed) mainForm.Close(); } catch { }
            try { Application.Exit(); } catch { }
            Environment.Exit(0);
        }

        [STAThread]
        static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072 | (SecurityProtocolType)12288; } catch { try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072; } catch { } }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool quitRequested = false;
            bool restartRequested = false;
            foreach (var arg in args)
            {
                if (string.Equals(arg, "--minimized", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(arg, "--background", StringComparison.OrdinalIgnoreCase))
                {
                    startMinimized = true;
                    startedInBackground = true;
                }
                else if (string.Equals(arg, "--configure", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--setup", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--show", StringComparison.OrdinalIgnoreCase))
                {
                    forceConfigure = true;
                }
                else if (string.Equals(arg, "--quit", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--stop", StringComparison.OrdinalIgnoreCase))
                {
                    quitRequested = true;
                }
                else if (string.Equals(arg, "--restart", StringComparison.OrdinalIgnoreCase))
                {
                    restartRequested = true;
                }
            }

            if (quitRequested)
            {
                SignalRunningPlayersAndWait(2500);
                RefreshNotificationArea();
                return;
            }

            if (restartRequested)
            {
                SignalRunningPlayersAndWait(2500);
                RefreshNotificationArea();
                Thread.Sleep(250);
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PlayOnPlayer");
            Directory.CreateDirectory(appData);
            urlFile = Path.Combine(appData, "server.txt");
            EnsureCleanBrowserCacheForVersion();

            string defaultUrl = "${safeExternalUrl || safeLanUrl || safePrimaryUrl}";
            string argDeepLinkUrl = "";
            foreach (var rawArg in args)
            {
                if (!string.IsNullOrEmpty(rawArg) && rawArg.StartsWith("playon://", StringComparison.OrdinalIgnoreCase))
                {
                    string parsedArgUrl = NormalizeScannedOrPastedUrl(rawArg);
                    if (parsedArgUrl.StartsWith("http://") || parsedArgUrl.StartsWith("https://"))
                    {
                        argDeepLinkUrl = parsedArgUrl;
                        break;
                    }
                }
            }

            string savedFileUrl = "";
            try
            {
                if (File.Exists(urlFile))
                {
                    string rawSaved = File.ReadAllText(urlFile).Trim();
                    string normSaved = NormalizeScannedOrPastedUrl(rawSaved);
                    if (normSaved.StartsWith("http://") || normSaved.StartsWith("https://"))
                    {
                        savedFileUrl = normSaved;
                    }
                }
            }
            catch { }

            string currentUrl = !string.IsNullOrEmpty(argDeepLinkUrl)
                ? argDeepLinkUrl
                : (!string.IsNullOrEmpty(savedFileUrl) ? savedFileUrl : defaultUrl);
            if (!string.IsNullOrEmpty(argDeepLinkUrl))
            {
                try { File.WriteAllText(urlFile, argDeepLinkUrl); } catch { }
            }
            if (string.IsNullOrEmpty(currentUrl)) currentUrl = defaultUrl;

            bool hasConfiguredServer =
                !string.IsNullOrEmpty(argDeepLinkUrl) ||
                !string.IsNullOrEmpty(savedFileUrl) ||
                (!string.IsNullOrEmpty(currentUrl) &&
                 (currentUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                  (currentUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                   currentUrl.IndexOf("localhost", StringComparison.OrdinalIgnoreCase) < 0 &&
                   currentUrl.IndexOf("127.0.0.1", StringComparison.OrdinalIgnoreCase) < 0)));

            if (hasConfiguredServer && string.IsNullOrEmpty(savedFileUrl) && !string.IsNullOrEmpty(currentUrl))
            {
                try { File.WriteAllText(urlFile, currentUrl); } catch { }
            }

            bool createdNew = false;
            try
            {
                playerMutex = new Mutex(true, @"Local\\PlayOnPlayerSingleInstance", out createdNew);
                if (!createdNew)
                {
                    try { createdNew = playerMutex.WaitOne(1200, false); } catch { createdNew = false; }
                }
            }
            catch { createdNew = true; }
            if (!createdNew)
            {
                string resolvedExisting = ResolveBestServerUrl(currentUrl);
                if (!string.IsNullOrEmpty(resolvedExisting) && (resolvedExisting.StartsWith("http://") || resolvedExisting.StartsWith("https://")))
                {
                    try { File.WriteAllText(urlFile, resolvedExisting); } catch { }
                    LaunchClientApp(AppendClientVersionParams(resolvedExisting));
                }
                return;
            }

            RefreshNotificationArea();
            StartPlayerQuitListener();
            Application.ApplicationExit += (s, e) => { DisposeTrayIcon(); };
            AppDomain.CurrentDomain.ProcessExit += (s, e) => { DisposeTrayIcon(); };
            SystemEvents.SessionEnding += (s, e) => {
                forceExit = true;
                DisposeTrayIcon();
                ReleasePlayerMutex();
            };

            Rectangle workArea = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.WorkingArea : new Rectangle(0, 0, 1280, 720);
            mainForm = new PlayerForm();
            mainForm.Text = "${safeServerName} Player v${RELEASE_VERSION}";
            mainForm.AutoScaleMode = AutoScaleMode.Dpi;
            mainForm.Size = new Size(Math.Min(520, Math.Max(420, workArea.Width - 32)), Math.Min(355, Math.Max(310, workArea.Height - 48)));
            mainForm.StartPosition = FormStartPosition.CenterScreen;
            mainForm.BackColor = Color.FromArgb(9, 11, 16);
            mainForm.ForeColor = Color.FromArgb(244, 245, 247);
            mainForm.FormBorderStyle = FormBorderStyle.FixedDialog;
            mainForm.MaximizeBox = false;
            mainForm.ShowInTaskbar = true;

            Icon appIcon = null;
            try
            {
                string icoPath = Path.Combine(baseDir, "playon.ico");
                if (File.Exists(icoPath)) appIcon = new Icon(icoPath);
            }
            catch { }
            if (appIcon == null)
            {
                try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            }
            if (appIcon != null) mainForm.Icon = appIcon;

            var title = new Label();
            title.Text = "PlayOn Player — Streaming Distant";
            title.Font = new Font("Segoe UI", 14, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(251, 146, 60);
            title.Location = new Point(24, 20);
            title.AutoSize = true;

            var subtitle = new Label();
            subtitle.UseMnemonic = false;
            subtitle.Text = "Films, Series & Musique a distance (HTTPS securise sans VPN) :";
            subtitle.Font = new Font("Segoe UI", 9.5f);
            subtitle.ForeColor = Color.FromArgb(154, 163, 178);
            subtitle.Location = new Point(24, 56);
            subtitle.AutoSize = true;
            subtitleLabel = subtitle;

            urlInput = new TextBox();
            urlInput.Text = currentUrl;
            urlInput.BackColor = Color.FromArgb(17, 21, 30);
            urlInput.ForeColor = Color.FromArgb(244, 245, 247);
            urlInput.Font = new Font("Consolas", 10.5f);
            urlInput.Location = new Point(24, 88);
            urlInput.Size = new Size(455, 30);

            var launchBtn = new Button();
            launchBtn.Text = "Lancer le Lecteur Distant";
            launchBtn.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            launchBtn.Location = new Point(24, 134);
            launchBtn.Size = new Size(455, 42);
            launchBtn.BackColor = Color.FromArgb(251, 146, 60);
            launchBtn.ForeColor = Color.FromArgb(9, 11, 16);
            launchBtn.FlatStyle = FlatStyle.Flat;
            launchBtn.Click += (s, e) => OpenConfiguredClient();

            autoStartCheck = new CheckBox();
            autoStartCheck.Text = "Demarrer automatiquement avec Windows (en arriere-plan)";
            autoStartCheck.Font = new Font("Segoe UI", 9f);
            autoStartCheck.ForeColor = Color.FromArgb(244, 245, 247);
            autoStartCheck.Location = new Point(24, 192);
            autoStartCheck.AutoSize = true;
            autoStartCheck.Checked = IsAutoStartEnabled();
            autoStartCheck.CheckedChanged += (s, e) => {
                SetAutoStartEnabled(autoStartCheck.Checked);
                if (trayAutoStartItem != null) trayAutoStartItem.Checked = autoStartCheck.Checked;
            };

            var bgNote = new Label();
            bgNote.Text = "L'icone PlayOn reste accessible dans la barre des taches Windows pour relancer le lecteur rapidement.";
            bgNote.Font = new Font("Segoe UI", 8.2f);
            bgNote.ForeColor = Color.FromArgb(154, 163, 178);
            bgNote.Location = new Point(24, 222);
            bgNote.Size = new Size(455, 34);

            updateLink = new LinkLabel();
            updateLink.Text = "Version v${RELEASE_VERSION} · Verification mises a jour...";
            updateLink.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
            updateLink.LinkColor = Color.FromArgb(154, 163, 178);
            updateLink.Location = new Point(24, 262);
            updateLink.Size = new Size(455, 26);
            updateLink.Click += (s, e) => {
                if (!string.IsNullOrEmpty(playerSetupDownloadUrl))
                {
                    DownloadAndInstallPlayerUpdateAsync();
                }
                else
                {
                    CheckAndInstallPlayerUpdateAsync(true);
                }
            };

            var trayMenu = new ContextMenuStrip();
            var openClientItem = new ToolStripMenuItem("Ouvrir l'application PlayOn");
            openClientItem.Font = new Font(openClientItem.Font, FontStyle.Bold);
            openClientItem.Click += (s, e) => OpenConfiguredClient();
            var openSettingsItem = new ToolStripMenuItem("Configurer l'adresse serveur");
            openSettingsItem.Click += (s, e) => ShowMainWindow();
            var restartPlayerItem = new ToolStripMenuItem("Redemarrer PlayOn Player");
            restartPlayerItem.Click += (s, e) => RestartPlayerCleanly();
            trayUpdateItem = new ToolStripMenuItem("Verifier / installer mise a jour...");
            trayUpdateItem.Enabled = true;
            trayUpdateItem.Click += (s, e) => {
                if (!string.IsNullOrEmpty(playerSetupDownloadUrl))
                {
                    DownloadAndInstallPlayerUpdateAsync();
                }
                else
                {
                    CheckAndInstallPlayerUpdateAsync(true);
                }
            };
            trayAutoStartItem = new ToolStripMenuItem("Demarrer automatiquement avec Windows");
            trayAutoStartItem.Checked = autoStartCheck.Checked;
            trayAutoStartItem.Click += (s, e) => {
                bool next = !IsAutoStartEnabled();
                SetAutoStartEnabled(next);
                autoStartCheck.Checked = next;
                trayAutoStartItem.Checked = next;
            };
            var quitItem = new ToolStripMenuItem("Eteindre PlayOn Player");
            quitItem.Click += (s, e) => QuitPlayerCompletely();
            trayMenu.Items.AddRange(new ToolStripItem[] {
                openClientItem,
                openSettingsItem,
                new ToolStripSeparator(),
                restartPlayerItem,
                trayUpdateItem,
                trayAutoStartItem,
                new ToolStripSeparator(),
                quitItem
            });

            trayIcon = new NotifyIcon();
            trayIcon.Icon = appIcon ?? SystemIcons.Application;
            trayIcon.Text = "PlayOn Player v${RELEASE_VERSION}";
            trayIcon.ContextMenuStrip = trayMenu;
            trayIcon.Visible = true;
            trayIcon.MouseDoubleClick += (s, e) => {
                if (e.Button == MouseButtons.Left) OpenConfiguredClient();
            };

            bool skipSetupWindow = hasConfiguredServer && !forceConfigure;
            allowMainWindowVisible = !startMinimized && !skipSetupWindow;

            bool bootActionsDone = false;
            Action runBootActions = () => {
                if (bootActionsDone) return;
                bootActionsDone = true;
                if (!string.IsNullOrEmpty(argDeepLinkUrl) || (skipSetupWindow && !startMinimized))
                {
                    OpenConfiguredClient();
                }
                else if (!skipSetupWindow && !startMinimized)
                {
                    bool needsDiscovery = !File.Exists(urlFile) && (
                        currentUrl.IndexOf("localhost", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        currentUrl.IndexOf("127.0.0.1", StringComparison.OrdinalIgnoreCase) >= 0
                    );
                    if (needsDiscovery)
                    {
                        AutoDiscoverAndConnectAsync(true);
                    }
                }
                CheckAndInstallPlayerUpdateAsync(false);
            };

            mainForm.Load += (s, e) => runBootActions();
            if (!allowMainWindowVisible)
            {
                EventHandler onFirstIdle = null;
                onFirstIdle = (s, e) => {
                    Application.Idle -= onFirstIdle;
                    runBootActions();
                };
                Application.Idle += onFirstIdle;
            }

            mainForm.FormClosing += (s, e) => {
                bool fromUserCloseBtn = userClickedClose;
                userClickedClose = false;
                if (!forceExit && fromUserCloseBtn && e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true;
                    allowMainWindowVisible = false;
                    mainForm.Hide();
                    if (!balloonShown && trayIcon != null)
                    {
                        balloonShown = true;
                        trayIcon.ShowBalloonTip(2200, "PlayOn Player", "PlayOn Player reste accessible dans la barre des taches Windows.", ToolTipIcon.Info);
                    }
                    return;
                }
                forceExit = true;
                DisposeTrayIcon();
                ReleasePlayerMutex();
                RefreshNotificationArea();
            };

            mainForm.Controls.AddRange(new Control[] { title, subtitle, urlInput, launchBtn, autoStartCheck, bgNote, updateLink });
            Application.Run(mainForm);
        }

        static void ShowMainWindow()
        {
            if (mainForm == null || mainForm.IsDisposed) return;
            Rectangle wa = Screen.FromControl(mainForm).WorkingArea;
            int w = Math.Min(520, Math.Max(420, wa.Width - 32));
            int h = Math.Min(355, Math.Max(310, wa.Height - 48));
            allowMainWindowVisible = true;
            mainForm.Opacity = 1;
            mainForm.ShowInTaskbar = true;
            mainForm.WindowState = FormWindowState.Normal;
            mainForm.Size = new Size(w, h);
            mainForm.Location = new Point(wa.Left + Math.Max(0, (wa.Width - w) / 2), wa.Top + Math.Max(0, (wa.Height - h) / 2));
            mainForm.Show();
            try { ShowWindow(mainForm.Handle, SW_RESTORE); } catch { }
            mainForm.BringToFront();
            mainForm.Activate();
            try { SetForegroundWindow(mainForm.Handle); } catch { }
        }

        static string AppendClientVersionParams(string baseUrl)
        {
            string clean = (baseUrl ?? "").Trim().TrimEnd('/');
            string result = clean.IndexOf("mode=client", StringComparison.OrdinalIgnoreCase) >= 0
                ? clean
                : clean + "/?mode=client";
            string sep = result.IndexOf('?') >= 0 ? "&" : "?";
            if (result.IndexOf("clientVer=", StringComparison.OrdinalIgnoreCase) < 0)
            {
                result += sep + "clientVer=${RELEASE_VERSION}&clientPlatform=windows-player";
            }
            return result;
        }

        static void EnsureCleanBrowserCacheForVersion()
        {
            try
            {
                string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PlayOnPlayer");
                string verMarker = Path.Combine(appData, "last_version.txt");
                string prevVer = File.Exists(verMarker) ? File.ReadAllText(verMarker).Trim() : "";
                if (!string.Equals(prevVer, "${RELEASE_VERSION}", StringComparison.OrdinalIgnoreCase))
                {
                    ClosePlayOnBrowserProfileWindows();
                    string defaultProfile = Path.Combine(appData, "BrowserProfile", "Default");
                    string[] cacheDirs = new string[] {
                        "Cache",
                        "Code Cache",
                        "GPUCache",
                        "DawnGraphiteCache",
                        "DawnWebGPUCache",
                        Path.Combine("Service Worker", "CacheStorage"),
                        Path.Combine("Service Worker", "ScriptCache")
                    };
                    foreach (var rel in cacheDirs)
                    {
                        string full = Path.Combine(defaultProfile, rel);
                        try
                        {
                            if (Directory.Exists(full)) Directory.Delete(full, true);
                        }
                        catch { }
                    }
                    File.WriteAllText(verMarker, "${RELEASE_VERSION}");
                }
            }
            catch { }
        }

        static string NormalizeScannedOrPastedUrl(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
            string cleaned = raw.Trim();
            try
            {
                if (cleaned.StartsWith("playon://", StringComparison.OrdinalIgnoreCase) || cleaned.Contains("server=http"))
                {
                    int idx = cleaned.IndexOf("server=", StringComparison.OrdinalIgnoreCase);
                    if (idx >= 0)
                    {
                        string sub = cleaned.Substring(idx + 7);
                        int amp = sub.IndexOf('&');
                        if (amp >= 0) sub = sub.Substring(0, amp);
                        cleaned = Uri.UnescapeDataString(sub).Trim();
                    }
                }
                Uri u = new Uri(cleaned);
                if (u.Scheme == "http" || u.Scheme == "https")
                {
                    return (u.GetLeftPart(UriPartial.Authority)).TrimEnd('/');
                }
            }
            catch { }
            return cleaned.TrimEnd('/');
        }

        static void OpenConfiguredClient()
        {
            string target = NormalizeScannedOrPastedUrl(urlInput.Text);
            if (!target.StartsWith("http://") && !target.StartsWith("https://"))
            {
                ShowMainWindow();
                MessageBox.Show("Entrez une adresse http:// ou https:// valide.", "PlayOn Player");
                return;
            }
            urlInput.Text = target;
            string resolved = ResolveBestServerUrl(target);
            if (!string.IsNullOrEmpty(resolved))
            {
                target = resolved;
                if (urlInput != null && !string.Equals(urlInput.Text.Trim().TrimEnd('/'), target, StringComparison.OrdinalIgnoreCase))
                {
                    urlInput.Text = target;
                }
            }
            try { File.WriteAllText(urlFile, target); } catch { }
            EnsureCleanBrowserCacheForVersion();
            LaunchClientApp(AppendClientVersionParams(target));
            allowMainWindowVisible = false;
            mainForm.Hide();
        }

        static bool IsAutoStartEnabled()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, false))
                {
                    return key != null && key.GetValue(AutoStartValueName) != null;
                }
            }
            catch { return false; }
        }

        static void SetAutoStartEnabled(bool enable)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        key.SetValue(AutoStartValueName, "\\"" + Application.ExecutablePath + "\\" --minimized");
                    }
                    else
                    {
                        key.DeleteValue(AutoStartValueName, false);
                    }
                }
            }
            catch { }
        }

        static void CheckAndInstallPlayerUpdateAsync(bool triggerInstallIfFound)
        {
            if (isUpdating) return;
            if (triggerInstallIfFound)
            {
                updateLink.Enabled = false;
                updateLink.Text = "Verification GitHub...";
            }
            string checkTarget = urlInput != null ? urlInput.Text.Trim().TrimEnd('/') : "";
            ThreadPool.QueueUserWorkItem(_ => {
                string latest = "";
                string ghUrl = "";
                string setupUrl = "";
                bool fetched = false;
                bool hasUpdate = false;
                try
                {
                    using (var wc = new TimeoutWebClient(8000))
                    {
                        wc.Headers.Add("User-Agent", "PlayOnPlayer/${RELEASE_VERSION}");
                        string json = "";
                        if (checkTarget.StartsWith("http"))
                        {
                            try { json = wc.DownloadString(checkTarget + "/api/updates/check?force=1"); } catch { json = ""; }
                        }
                        if (string.IsNullOrEmpty(json) || !string.Equals(ExtractJsonString(json, "source"), "github", StringComparison.OrdinalIgnoreCase))
                        {
                            json = wc.DownloadString("https://api.github.com/repos/Gavosta/PlayOn/releases/latest");
                        }
                        latest = ExtractJsonString(json, "latestVersion");
                        if (string.IsNullOrEmpty(latest))
                        {
                            latest = ExtractJsonString(json, "tag_name").TrimStart('v', 'V');
                        }
                        ghUrl = ExtractJsonString(json, "githubReleaseUrl");
                        if (string.IsNullOrEmpty(ghUrl)) ghUrl = ExtractJsonString(json, "html_url");
                        setupUrl = ExtractAssetDownloadUrl(json, "PlayOn-Player-Setup-");
                        hasUpdate = !string.IsNullOrEmpty(latest) && CompareSemver(latest, "${RELEASE_VERSION}") > 0;
                        fetched = !string.IsNullOrEmpty(latest);
                    }
                }
                catch { }

                if (mainForm == null || !mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                mainForm.BeginInvoke((Action)(() => {
                    updateLink.Enabled = true;
                    if (!string.IsNullOrEmpty(ghUrl)) releaseUrl = ghUrl;
                    if (!string.IsNullOrEmpty(setupUrl))
                    {
                        playerSetupDownloadUrl = setupUrl;
                        playerSetupAssetName = ExtractAssetFilename(setupUrl);
                    }
                    if (!string.IsNullOrEmpty(latest)) latestPlayerVersion = latest;

                    if (fetched && hasUpdate && !string.IsNullOrEmpty(playerSetupDownloadUrl))
                    {
                        updateLink.Text = "Installer la mise a jour v" + latest + " (direct, donnees conservees)";
                        updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                        if (trayUpdateItem != null)
                        {
                            trayUpdateItem.Text = "Installer M.A.J v" + latest + " (direct)";
                            trayUpdateItem.Enabled = true;
                        }
                        if (triggerInstallIfFound) DownloadAndInstallPlayerUpdateAsync();
                    }
                    else if (fetched && hasUpdate)
                    {
                        updateLink.Text = "M.A.J v" + latest + " disponible sur GitHub";
                        updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                        if (triggerInstallIfFound)
                        {
                            MessageBox.Show("Mise a jour v" + latest + " detectee, mais l'installateur est encore en cours de generation.", "PlayOn Player");
                        }
                    }
                    else if (fetched)
                    {
                        updateLink.Text = "PlayOn Player v${RELEASE_VERSION} · A jour";
                        updateLink.LinkColor = Color.FromArgb(34, 197, 94);
                        if (trayUpdateItem != null) trayUpdateItem.Text = "PlayOn Player v${RELEASE_VERSION} a jour (re-verifier)";
                        if (triggerInstallIfFound)
                        {
                            MessageBox.Show("PlayOn Player v${RELEASE_VERSION} est deja a jour (derniere version GitHub : v" + latest + ").", "PlayOn Player");
                        }
                    }
                    else if (triggerInstallIfFound)
                    {
                        updateLink.Text = "PlayOn Player v${RELEASE_VERSION} · Verifier M.A.J";
                        MessageBox.Show("Impossible de verifier la mise a jour sur GitHub. Verifiez votre connexion Internet.", "PlayOn Player");
                    }
                }));
            });
        }

        static void ReleasePlayerMutex()
        {
            try
            {
                if (playerMutex != null)
                {
                    playerMutex.ReleaseMutex();
                    playerMutex.Dispose();
                    playerMutex = null;
                }
            }
            catch { }
        }

        static void DownloadAndInstallPlayerUpdateAsync()
        {
            if (isUpdating || string.IsNullOrEmpty(playerSetupDownloadUrl)) return;
            isUpdating = true;
            ShowMainWindow();
            updateLink.Enabled = false;
            if (trayUpdateItem != null) trayUpdateItem.Enabled = false;
            updateLink.Text = "Telechargement mise a jour v" + latestPlayerVersion + "...";

            string tmpExe = Path.Combine(Path.GetTempPath(), "PlayOn-Player-Update.exe");
            StartPlayerSetupDownload(playerSetupDownloadUrl, tmpExe, true);
        }

        static void StartPlayerSetupDownload(string downloadUrl, string tmpExe, bool allowServerFallback)
        {
            try
            {
                if (File.Exists(tmpExe)) File.Delete(tmpExe);
                var wc = new TimeoutWebClient(120000);
                wc.Headers.Add("User-Agent", "PlayOnPlayer/${RELEASE_VERSION}");
                wc.DownloadProgressChanged += (s, ev) => {
                    if (!mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                    mainForm.BeginInvoke((Action)(() => {
                        updateLink.Text = "Telechargement v" + latestPlayerVersion + " : " + ev.ProgressPercentage + "% (donnees conservees)...";
                    }));
                };
                wc.DownloadFileCompleted += (s, ev) => {
                    wc.Dispose();
                    if (ev.Error != null)
                    {
                        string serverBase = urlInput != null ? urlInput.Text.Trim().TrimEnd('/') : "";
                        if (allowServerFallback && serverBase.StartsWith("http") && !string.IsNullOrEmpty(playerSetupAssetName))
                        {
                            string proxyUrl = serverBase + "/api/updates/download-asset?name=" + Uri.EscapeDataString(playerSetupAssetName);
                            StartPlayerSetupDownload(proxyUrl, tmpExe, false);
                            return;
                        }
                        isUpdating = false;
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.LinkColor = Color.FromArgb(239, 68, 68);
                                updateLink.Text = "Echec telechargement M.A.J — Cliquer pour reessayer";
                            }));
                        }
                        return;
                    }
                    try
                    {
                        var fi = new FileInfo(tmpExe);
                        if (!fi.Exists || fi.Length < 200000)
                        {
                            throw new Exception("Installateur Player incomplet.");
                        }
                        byte[] header = new byte[2];
                        using (var fs = File.OpenRead(tmpExe))
                        {
                            if (fs.Read(header, 0, 2) < 2 || header[0] != 0x4D || header[1] != 0x5A)
                            {
                                throw new Exception("Fichier telecharge invalide.");
                            }
                        }
                        playerShuttingDown = true;
                        forceExit = true;
                        DisposeTrayIcon();
                        ReleasePlayerMutex();
                        RefreshNotificationArea();

                        string installDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\').Replace("'", "''");
                        string escTmp = tmpExe.Replace("'", "''");
                        string psLaunch =
                            "$dir = '" + installDir + "'; " +
                            "$pkg = '" + escTmp + "'; " +
                            "for ($w = 0; $w -lt 25; $w++) { " +
                            "  Get-Process -Name 'PlayOn-Player','PlayOnPlayer' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; " +
                            "  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(msedge|chrome|brave)[.]exe$' -and $_.CommandLine -like '*PlayOnPlayer*BrowserProfile*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; " +
                            "  $leftP = Get-Process -Name 'PlayOn-Player','PlayOnPlayer' -ErrorAction SilentlyContinue; " +
                            "  if (-not $leftP) { break }; " +
                            "  Start-Sleep -Milliseconds 250; " +
                            "}; " +
                            "foreach ($subCache in @('Cache','Code Cache','GPUCache','DawnGraphiteCache','DawnWebGPUCache','Service Worker\\\\CacheStorage','Service Worker\\\\ScriptCache')) { $cp = Join-Path (Join-Path $env:LOCALAPPDATA 'PlayOnPlayer\\\\BrowserProfile\\\\Default') $subCache; if (Test-Path -LiteralPath $cp) { Remove-Item -LiteralPath $cp -Recurse -Force -ErrorAction SilentlyContinue } }; " +
                            "try { Unblock-File -LiteralPath $pkg -ErrorAction SilentlyContinue } catch {}; " +
                            "$innoLog = Join-Path $env:TEMP 'PlayOn-Player-Update-Inno.log'; " +
                            "$innoArgs = '/VERYSILENT /SP- /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /LOG=\\"' + $innoLog + '\\" /DIR=\\"' + $dir + '\\"'; " +
                            "Start-Process -FilePath $pkg -ArgumentList $innoArgs -Wait -ErrorAction SilentlyContinue; " +
                            "Remove-Item -LiteralPath $pkg -Force -ErrorAction SilentlyContinue; " +
                            "Start-Sleep -Milliseconds 600; " +
                            "if (-not (Get-Process -Name 'PlayOn-Player' -ErrorAction SilentlyContinue)) { $exe = Join-Path $dir 'PlayOn-Player.exe'; if (Test-Path -LiteralPath $exe) { Start-Process -FilePath $exe -ArgumentList '--restart' -WorkingDirectory $dir } }";
                        string psEncoded = Convert.ToBase64String(System.Text.Encoding.Unicode.GetBytes(psLaunch));
                        var delayPsi = new ProcessStartInfo(
                            "powershell.exe",
                            "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand " + psEncoded
                        );
                        delayPsi.UseShellExecute = false;
                        delayPsi.CreateNoWindow = true;
                        delayPsi.WindowStyle = ProcessWindowStyle.Hidden;
                        Process.Start(delayPsi);
                        try { Application.Exit(); } catch { }
                        Environment.Exit(0);
                    }
                    catch (Exception ex)
                    {
                        isUpdating = false;
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.LinkColor = Color.FromArgb(239, 68, 68);
                                updateLink.Text = "Echec M.A.J (" + ex.Message + ") — Reessayer";
                            }));
                        }
                    }
                };
                wc.DownloadFileAsync(new Uri(downloadUrl), tmpExe);
            }
            catch
            {
                string serverBase = urlInput != null ? urlInput.Text.Trim().TrimEnd('/') : "";
                if (allowServerFallback && serverBase.StartsWith("http") && !string.IsNullOrEmpty(playerSetupAssetName))
                {
                    string proxyUrl = serverBase + "/api/updates/download-asset?name=" + Uri.EscapeDataString(playerSetupAssetName);
                    StartPlayerSetupDownload(proxyUrl, tmpExe, false);
                    return;
                }
                isUpdating = false;
                updateLink.Enabled = true;
                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
            }
        }

        static string ExtractAssetFilename(string url)
        {
            if (string.IsNullOrEmpty(url)) return "";
            try
            {
                var uri = new Uri(url);
                string query = uri.Query ?? "";
                int nameIdx = query.IndexOf("name=", StringComparison.OrdinalIgnoreCase);
                if (nameIdx >= 0)
                {
                    string val = query.Substring(nameIdx + 5);
                    int amp = val.IndexOf('&');
                    if (amp >= 0) val = val.Substring(0, amp);
                    return Uri.UnescapeDataString(val);
                }
                string[] segs = uri.AbsolutePath.Split('/');
                return segs.Length > 0 ? Uri.UnescapeDataString(segs[segs.Length - 1]) : "";
            }
            catch
            {
                int slash = url.LastIndexOf('/');
                return slash >= 0 && slash + 1 < url.Length ? url.Substring(slash + 1) : "";
            }
        }

        static int CompareSemver(string a, string b)
        {
            var pa = (a ?? "0").Split('.');
            var pb = (b ?? "0").Split('.');
            int len = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < len; i++)
            {
                int va = 0;
                int vb = 0;
                if (i < pa.Length) int.TryParse(pa[i], out va);
                if (i < pb.Length) int.TryParse(pb[i], out vb);
                if (va != vb) return va.CompareTo(vb);
            }
            return 0;
        }

        static string ExtractAssetDownloadUrl(string json, string assetPrefix)
        {
            string[] keys = new string[] { "\\"downloadUrl\\":\\"", "\\"browser_download_url\\":\\"" };
            foreach (var key in keys)
            {
                int pos = 0;
                while (pos < json.Length)
                {
                    int urlIdx = json.IndexOf(key, pos, StringComparison.Ordinal);
                    if (urlIdx < 0) break;
                    int start = urlIdx + key.Length;
                    int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
                    if (end <= start) break;
                    string candidate = json.Substring(start, end - start);
                    if (candidate.IndexOf(assetPrefix, StringComparison.OrdinalIgnoreCase) >= 0 &&
                        candidate.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                    {
                        return candidate;
                    }
                    pos = end + 1;
                }
            }
            return "";
        }

        static string ExtractJsonString(string json, string key)
        {
            string token = "\\"" + key + "\\":\\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return "";
            int start = idx + token.Length;
            int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
            return end > start ? json.Substring(start, end - start) : "";
        }

        static bool IsServerHealthy(string baseUrl)
        {
            if (string.IsNullOrEmpty(baseUrl)) return false;
            try
            {
                using (var wc = new TimeoutWebClient(1400))
                {
                    string h = wc.DownloadString(baseUrl.TrimEnd('/') + "/api/health");
                    return h.IndexOf("ok", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        static string ResolveBestServerUrl(string preferredUrl)
        {
            string cleanPreferred = (preferredUrl ?? "").Trim().TrimEnd('/');
            if (IsServerHealthy(cleanPreferred)) return cleanPreferred;

            var candidates = new System.Collections.Generic.List<string>();
            try
            {
                string cfgPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "config.json");
                if (File.Exists(cfgPath))
                {
                    string cfg = File.ReadAllText(cfgPath);
                    string[] keys = new string[] { "externalUrl", "primaryUrl", "lanUrl", "localhostUrl" };
                    foreach (var k in keys)
                    {
                        string v = ExtractJsonString(cfg, k).Trim().TrimEnd('/');
                        if (!string.IsNullOrEmpty(v) && (v.StartsWith("http://") || v.StartsWith("https://")))
                        {
                            candidates.Add(v);
                        }
                    }
                }
            }
            catch { }

            string[] embeddedDefaults = new string[] {
                "${safeExternalUrl}",
                "${safePrimaryUrl}",
                "${safeLanUrl}",
                "http://localhost:3000"
            };
            foreach (var d in embeddedDefaults)
            {
                string cleanD = (d ?? "").Trim().TrimEnd('/');
                if (!string.IsNullOrEmpty(cleanD) && (cleanD.StartsWith("http://") || cleanD.StartsWith("https://")))
                {
                    candidates.Add(cleanD);
                }
            }

            foreach (var c in candidates)
            {
                if (string.Equals(c, cleanPreferred, StringComparison.OrdinalIgnoreCase)) continue;
                if (IsServerHealthy(c)) return c;
            }
            string discovered = DiscoverPlayOnServerUrl();
            if (!string.IsNullOrEmpty(discovered)) return discovered;
            return cleanPreferred;
        }

        static string ExtractPlayOnUrlFromDiscoveryJson(string json)
        {
            if (string.IsNullOrEmpty(json) || json.IndexOf("\\"PlayOn\\"", StringComparison.OrdinalIgnoreCase) < 0) return "";
            string pref = ExtractJsonString(json, "preferredUrl").Trim().TrimEnd('/');
            if (pref.StartsWith("https://") || pref.StartsWith("http://")) return pref;
            string ext = ExtractJsonString(json, "externalUrl").Trim().TrimEnd('/');
            if (ext.StartsWith("https://") || ext.StartsWith("http://")) return ext;
            string lan = ExtractJsonString(json, "lanUrl").Trim().TrimEnd('/');
            if (lan.StartsWith("http://") || lan.StartsWith("https://")) return lan;
            return "";
        }

        static string DiscoverPlayOnServerUrl()
        {
            var subnetPrefixes = new System.Collections.Generic.List<string>();
            var selfIps = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var broadcasts = new System.Collections.Generic.List<string>();
            broadcasts.Add("255.255.255.255");

            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    var ipProps = ni.GetIPProperties();
                    if (ipProps == null) continue;
                    foreach (var ua in ipProps.UnicastAddresses)
                    {
                        if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                        string ip = ua.Address.ToString();
                        if (ip.StartsWith("127.") || ip.StartsWith("169.254.")) continue;
                        selfIps.Add(ip);
                        string[] oct = ip.Split('.');
                        if (oct.Length == 4)
                        {
                            string prefix = oct[0] + "." + oct[1] + "." + oct[2];
                            if (!subnetPrefixes.Contains(prefix)) subnetPrefixes.Add(prefix);
                            string bcast = prefix + ".255";
                            if (!broadcasts.Contains(bcast)) broadcasts.Add(bcast);
                        }
                    }
                }
            }
            catch { }

            try
            {
                using (var udp = new UdpClient(0))
                {
                    udp.EnableBroadcast = true;
                    udp.Client.ReceiveTimeout = 900;
                    byte[] req = Encoding.UTF8.GetBytes("PLAYON_DISCOVER_V1");
                    foreach (var bcast in broadcasts)
                    {
                        try { udp.Send(req, req.Length, bcast, 3001); } catch { }
                    }
                    var sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < 1100)
                    {
                        try
                        {
                            IPEndPoint remote = new IPEndPoint(IPAddress.Any, 0);
                            byte[] resp = udp.Receive(ref remote);
                            string text = Encoding.UTF8.GetString(resp);
                            string parsed = ExtractPlayOnUrlFromDiscoveryJson(text);
                            if (!string.IsNullOrEmpty(parsed)) return parsed;
                        }
                        catch { break; }
                    }
                }
            }
            catch { }

            if (subnetPrefixes.Count == 0) return "";
            object syncLock = new object();
            string foundUrl = "";
            var targets = new System.Collections.Generic.List<string>();
            foreach (var prefix in subnetPrefixes)
            {
                for (int i = 1; i <= 254; i++)
                {
                    string ip = prefix + "." + i;
                    if (!selfIps.Contains(ip)) targets.Add(ip);
                }
            }
            if (targets.Count == 0) return "";
            int idx = -1;
            int workers = Math.Min(40, targets.Count);
            var doneEvent = new ManualResetEvent(false);
            int remaining = workers;

            for (int w = 0; w < workers; w++)
            {
                ThreadPool.QueueUserWorkItem(_ => {
                    try
                    {
                        while (string.IsNullOrEmpty(foundUrl))
                        {
                            int next = Interlocked.Increment(ref idx);
                            if (next >= targets.Count) break;
                            string host = targets[next];
                            try
                            {
                                using (var wc = new TimeoutWebClient(380))
                                {
                                    string json = wc.DownloadString("http://" + host + ":3000/api/discovery");
                                    string candidate = ExtractPlayOnUrlFromDiscoveryJson(json);
                                    if (!string.IsNullOrEmpty(candidate))
                                    {
                                        lock (syncLock)
                                        {
                                            if (string.IsNullOrEmpty(foundUrl)) foundUrl = candidate;
                                        }
                                        break;
                                    }
                                }
                            }
                            catch { }
                        }
                    }
                    finally
                    {
                        if (Interlocked.Decrement(ref remaining) == 0)
                        {
                            try { doneEvent.Set(); } catch { }
                        }
                    }
                });
            }
            doneEvent.WaitOne(1800);
            try { doneEvent.Close(); } catch { }
            return foundUrl;
        }

        static void AutoDiscoverAndConnectAsync(bool autoOpenClient)
        {
            if (subtitleLabel != null && !subtitleLabel.IsDisposed)
            {
                subtitleLabel.Text = "Recherche automatique du serveur PlayOn sur le reseau...";
            }
            ThreadPool.QueueUserWorkItem(_ => {
                string found = DiscoverPlayOnServerUrl();
                if (string.IsNullOrEmpty(found))
                {
                    try
                    {
                        if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            string clip = "";
                            mainForm.Invoke((Action)(() => {
                                try
                                {
                                    if (Clipboard.ContainsText()) clip = Clipboard.GetText();
                                }
                                catch { }
                            }));
                            string parsedClip = NormalizeScannedOrPastedUrl(clip);
                            if (parsedClip.StartsWith("http://") || parsedClip.StartsWith("https://"))
                            {
                                if (IsServerHealthy(parsedClip)) found = parsedClip;
                            }
                        }
                    }
                    catch { }
                }
                if (mainForm == null || !mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                mainForm.BeginInvoke((Action)(() => {
                    if (subtitleLabel != null && !subtitleLabel.IsDisposed)
                    {
                        subtitleLabel.Text = "Films, Series & Musique a distance (HTTPS securise sans VPN) :";
                    }
                    if (!string.IsNullOrEmpty(found))
                    {
                        if (urlInput != null && !urlInput.IsDisposed) urlInput.Text = found;
                        try { File.WriteAllText(urlFile, found); } catch { }
                        if (autoOpenClient) OpenConfiguredClient();
                    }
                }));
            });
        }

        static void LaunchClientApp(string clientUrl)
        {
            string browserProfileDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "PlayOnPlayer",
                "BrowserProfile"
            );
            try { Directory.CreateDirectory(browserProfileDir); } catch { }

            string[] candidates = new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft\\\\Edge\\\\Application\\\\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft\\\\Edge\\\\Application\\\\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google\\\\Chrome\\\\Application\\\\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google\\\\Chrome\\\\Application\\\\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "BraveSoftware\\\\Brave-Browser\\\\Application\\\\brave.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BraveSoftware\\\\Brave-Browser\\\\Application\\\\brave.exe")
            };
            foreach (var b in candidates)
            {
                if (File.Exists(b))
                {
                    string browserArgs = "--app=\\"" + clientUrl + "\\" --user-data-dir=\\"" + browserProfileDir + "\\" --autoplay-policy=no-user-gesture-required --disable-features=PreloadMediaEngagementData --window-size=1360,860 --disable-background-networking --no-first-run";
                    Process.Start(b, browserArgs);
                    return;
                }
            }
            Process.Start(new ProcessStartInfo(clientUrl) { UseShellExecute = true });
        }
    }
}
`;

      const buildPlayerExeBat = `@echo off
title Compilation PlayOn-Player.exe
set CSC=%SystemRoot%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe
if not exist "%CSC%" set CSC=%SystemRoot%\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe
if exist "%~dp0playon.ico" (
  "%CSC%" /target:winexe /win32icon:"%~dp0playon.ico" /out:"%~dp0PlayOn-Player.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "%~dp0PlayOnPlayer.cs"
) else (
  "%CSC%" /target:winexe /out:"%~dp0PlayOn-Player.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "%~dp0PlayOnPlayer.cs"
)
if %errorlevel%==0 (
  echo [OK] PlayOn-Player.exe cree avec succes !
) else (
  echo [Erreur] Impossible de compiler PlayOn-Player.exe
)
`;

      const installClientPs1 = `# PlayOn Player Client Windows v${RELEASE_VERSION} — Installateur Local
$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "PlayOnPlayer"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Copy-Item "$PSScriptRoot\\PlayOn-Launcher.ps1" $InstallDir -Force
Copy-Item "$PSScriptRoot\\PlayOn-Desktop.bat" $InstallDir -Force
Copy-Item "$PSScriptRoot\\config.json" $InstallDir -Force
Copy-Item "$PSScriptRoot\\Uninstall-Windows-Client.ps1" $InstallDir -Force
if (Test-Path "$PSScriptRoot\\playon.ico") {
  Copy-Item "$PSScriptRoot\\playon.ico" $InstallDir -Force
}
if (Test-Path "$PSScriptRoot\\PlayOnPlayer.cs") {
  Copy-Item "$PSScriptRoot\\PlayOnPlayer.cs" $InstallDir -Force
  Copy-Item "$PSScriptRoot\\Build-Player-Exe.bat" $InstallDir -Force
}
if (Test-Path "$PSScriptRoot\\PlayOn-Player.exe") {
  Copy-Item "$PSScriptRoot\\PlayOn-Player.exe" $InstallDir -Force
} else {
  cmd /c "$InstallDir\\Build-Player-Exe.bat"
}

$ExePath = Join-Path $InstallDir "PlayOn-Player.exe"
$IcoPath = Join-Path $InstallDir "playon.ico"
$WshShell = New-Object -ComObject WScript.Shell
$Desktop = [Environment]::GetFolderPath("Desktop")
$StartMenu = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"

foreach ($dir in @($Desktop, $StartMenu)) {
  $Shortcut = $WshShell.CreateShortcut((Join-Path $dir "PlayOn Player.lnk"))
  if (Test-Path $ExePath) {
    $Shortcut.TargetPath = $ExePath
    $Shortcut.IconLocation = "$ExePath,0"
  } else {
    $Shortcut.TargetPath = "powershell.exe"
    $Shortcut.Arguments = "-WindowStyle Hidden -ExecutionPolicy Bypass -File \`"$InstallDir\\PlayOn-Launcher.ps1\`""
    if (Test-Path $IcoPath) { $Shortcut.IconLocation = "$IcoPath,0" }
  }
  $Shortcut.WorkingDirectory = $InstallDir
  $Shortcut.Description = "PlayOn Player v${RELEASE_VERSION} - Films, Series & Musique a distance"
  $Shortcut.Save()
}

Write-Host "[OK] PlayOn Player installe dans : $InstallDir" -ForegroundColor Green
if (Test-Path $ExePath) {
  Start-Process $ExePath
} else {
  & "$InstallDir\\PlayOn-Launcher.ps1"
}
`;

      const installClientBat = `@echo off
title Installation PlayOn Player Windows v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0Install-Windows-Client.ps1"
`;

      const uninstallPs1 = `$InstallDir = Join-Path $env:LOCALAPPDATA "PlayOnPlayer"
$DesktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "PlayOn Player.lnk"
$StartLnk = Join-Path (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs") "PlayOn Player.lnk"
Remove-Item $DesktopLnk -Force -ErrorAction SilentlyContinue
Remove-Item $StartLnk -Force -ErrorAction SilentlyContinue
Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "PlayOn Player desinstalle proprement." -ForegroundColor Yellow
`;

      const ps1 = `# PlayOn Windows Player Launcher v${RELEASE_VERSION} (Zero Telemetry)
$ErrorActionPreference = "Stop"
$ConfigPath = Join-Path $PSScriptRoot "config.json"
$Config = Get-Content $ConfigPath -Raw | ConvertFrom-Json

# Selection intelligente : Tunnel HTTPS externe -> LAN -> Localhost
$Candidates = @($Config.externalUrl, $Config.primaryUrl, $Config.lanUrl, $Config.localhostUrl) | Where-Object { $_ } | Select-Object -Unique
$TargetUrl = $Config.primaryUrl
foreach ($url in $Candidates) {
  try {
    $null = Invoke-WebRequest -Uri "$url/api/health" -TimeoutSec 2 -UseBasicParsing
    $TargetUrl = $url
    break
  } catch {}
}

$ClientUrl = "$TargetUrl/?mode=client&clientVer=${RELEASE_VERSION}&clientPlatform=windows-player"
$ProfileDir = Join-Path $env:LOCALAPPDATA "PlayOnPlayer\\BrowserProfile"
New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null
$BrowserCandidates = @(
  "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles(x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",
  "$env:ProgramFiles(x86)\\Google\\Chrome\\Application\\chrome.exe",
  "$env:ProgramFiles\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"
)

$Browser = $BrowserCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($Browser) {
  Start-Process -FilePath $Browser -ArgumentList "--app=$ClientUrl", "--user-data-dir=$ProfileDir", "--autoplay-policy=no-user-gesture-required", "--disable-features=PreloadMediaEngagementData", "--window-size=1360,860", "--disable-background-networking", "--no-first-run"
} else {
  Start-Process $ClientUrl
}
`;

      const bat = `@echo off
title PlayOn Player v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0PlayOn-Launcher.ps1"
`;

      const innoIss = `; Script Inno Setup 6 — Genere PlayOn-Player-Setup-${RELEASE_VERSION}.exe
[Setup]
AppId={{C7D2F0E3-8B45-4A9B-8F23-7E6D9B3C4A21}}
AppName=PlayOn Player
AppVerName=PlayOn Player
AppVersion=${RELEASE_VERSION}
UninstallDisplayName=PlayOn Player
AppPublisher=PlayOn Open Source
AppPublisherURL=https://github.com/Gavosta/PlayOn
AppSupportURL=https://github.com/Gavosta/PlayOn/releases
AppUpdatesURL=https://github.com/Gavosta/PlayOn/releases
VersionInfoVersion=${RELEASE_VERSION}.0
VersionInfoCompany=PlayOn Open Source
VersionInfoDescription=PlayOn Player Client Setup
VersionInfoProductName=PlayOn Player
VersionInfoProductVersion=${RELEASE_VERSION}.0
VersionInfoCopyright=PlayOn Open Source
DefaultDirName={localappdata}\\PlayOnPlayer
UsePreviousAppDir=yes
DefaultGroupName=PlayOn Player
UsePreviousGroup=yes
OutputBaseFilename=PlayOn-Player-Setup-${RELEASE_VERSION}
SetupIconFile=playon.ico
UninstallDisplayIcon={app}\\PlayOn-Player.exe
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
DirExistsWarning=no
DisableReadyPage=yes
CloseApplications=force
CloseApplicationsFilter=*.exe
RestartApplications=no

[Tasks]
Name: "autostart"; Description: "Demarrer automatiquement PlayOn Player avec Windows (en arriere-plan)"

[Files]
Source: "*"; DestDir: "{app}"; Flags: ignoreversion overwritereadonly recursesubdirs createallsubdirs

[InstallDelete]
Type: files; Name: "{app}\\PlayOn-Player.exe"
Type: files; Name: "{app}\\PlayOn-Launcher.ps1"
Type: files; Name: "{app}\\PlayOnPlayer.cs"

[Icons]
Name: "{group}\\PlayOn Player"; Filename: "{app}\\PlayOn-Player.exe"; IconFilename: "{app}\\playon.ico"
Name: "{autodesktop}\\PlayOn Player"; Filename: "{app}\\PlayOn-Player.exe"; IconFilename: "{app}\\playon.ico"

[Registry]
Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\Run"; ValueType: string; ValueName: "PlayOnPlayer"; ValueData: """{app}\\PlayOn-Player.exe"" --minimized"; Flags: uninsdeletevalue; Tasks: autostart
Root: HKCU; Subkey: "Software\\Classes\\playon"; ValueType: string; ValueData: "URL:PlayOn Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\\Classes\\playon"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\\Classes\\playon\\shell\\open\\command"; ValueType: string; ValueData: """{app}\\PlayOn-Player.exe"" ""%1"""

[Run]
Filename: "{app}\\PlayOn-Player.exe"; Parameters: "--restart"; Description: "Lancer PlayOn Player"; Flags: nowait postinstall skipifsilent
Filename: "{app}\\PlayOn-Player.exe"; Parameters: "--restart"; Flags: nowait skipifnotsilent

[Code]
procedure StopRunningPlayOnPlayer(const KnownDir: String);
var
  ResultCode: Integer;
  PsScript: String;
  PsFile: String;
  CleanDir: String;
begin
  CleanDir := KnownDir;
  if CleanDir <> '' then
    CleanDir := RemoveBackslashUnlessRoot(CleanDir);
  if (CleanDir <> '') and FileExists(CleanDir + '\\PlayOn-Player.exe') then
    Exec(CleanDir + '\\PlayOn-Player.exe', '--quit', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

  Exec('taskkill.exe', '/F /IM PlayOn-Player.exe /T', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('taskkill.exe', '/F /IM PlayOnPlayer.exe /T', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);

  PsFile := ExpandConstant('{tmp}\\stop-playon-player.ps1');
  PsScript :=
    'Get-Process -Name "PlayOn-Player","PlayOnPlayer" -ErrorAction SilentlyContinue | ForEach-Object {' + #13#10 +
    '  try {' + #13#10 +
    '    if ($_.Path -and (Test-Path -LiteralPath $_.Path)) { $null = (Start-Process -FilePath $_.Path -ArgumentList "--quit" -WindowStyle Hidden -PassThru -ErrorAction SilentlyContinue).WaitForExit(1500) }' + #13#10 +
    '  } catch {}' + #13#10 +
    '}' + #13#10 +
    'for ($i = 0; $i -lt 24; $i++) {' + #13#10 +
    '  Get-Process -Name "PlayOn-Player","PlayOnPlayer" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue' + #13#10 +
    '  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "^(msedge|chrome|brave)\\.exe$" -and $_.CommandLine -like "*PlayOnPlayer*BrowserProfile*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }' + #13#10 +
    '  $aliveP = Get-Process -Name "PlayOn-Player","PlayOnPlayer" -ErrorAction SilentlyContinue' + #13#10 +
    '  $aliveB = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "^(msedge|chrome|brave)\\.exe$" -and $_.CommandLine -like "*PlayOnPlayer*BrowserProfile*" }' + #13#10 +
    '  if (-not $aliveP -and -not $aliveB) { break }' + #13#10 +
    '  Start-Sleep -Milliseconds 250' + #13#10 +
    '}' + #13#10 +
    'foreach ($subCache in @("Cache","Code Cache","GPUCache","DawnGraphiteCache","DawnWebGPUCache","Service Worker\\CacheStorage","Service Worker\\ScriptCache")) {' + #13#10 +
    '  $cp = Join-Path (Join-Path $env:LOCALAPPDATA "PlayOnPlayer\\BrowserProfile\\Default") $subCache' + #13#10 +
    '  if (Test-Path -LiteralPath $cp) { Remove-Item -LiteralPath $cp -Recurse -Force -ErrorAction SilentlyContinue }' + #13#10 +
    '}' + #13#10 +
    'try {' + #13#10 +
    '  Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class PlayOnPlayerTraySweep { [DllImport(""user32.dll"")] public static extern IntPtr FindWindow(string c, string n); [DllImport(""user32.dll"")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string n); [DllImport(""user32.dll"")] public static extern bool SendNotifyMessage(IntPtr h, uint m, IntPtr w, IntPtr l); public static void Sweep() { IntPtr s = FindWindow(""Shell_TrayWnd"", null); IntPtr tn = s != IntPtr.Zero ? FindWindowEx(s, IntPtr.Zero, ""TrayNotifyWnd"", null) : IntPtr.Zero; IntPtr sp = tn != IntPtr.Zero ? FindWindowEx(tn, IntPtr.Zero, ""SysPager"", null) : IntPtr.Zero; IntPtr tb = sp != IntPtr.Zero ? FindWindowEx(sp, IntPtr.Zero, ""ToolbarWindow32"", null) : IntPtr.Zero; if (tb != IntPtr.Zero) { for (int x=4; x<800; x+=14) for (int y=4; y<64; y+=14) SendNotifyMessage(tb, 0x0200, IntPtr.Zero, new IntPtr((y<<16)|x)); } IntPtr ov = FindWindow(""NotifyIconOverflowWindow"", null); IntPtr otb = ov != IntPtr.Zero ? FindWindowEx(ov, IntPtr.Zero, ""ToolbarWindow32"", null) : IntPtr.Zero; if (otb != IntPtr.Zero) { for (int x=4; x<600; x+=14) for (int y=4; y<400; y+=14) SendNotifyMessage(otb, 0x0200, IntPtr.Zero, new IntPtr((y<<16)|x)); } } }" -ErrorAction SilentlyContinue' + #13#10 +
    '  [PlayOnPlayerTraySweep]::Sweep()' + #13#10 +
    '} catch {}' + #13#10;

  if SaveStringToFile(PsFile, PsScript, False) then
    Exec('powershell.exe', '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + PsFile + '"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(400);
end;

function InitializeSetup(): Boolean;
var
  PrevDir: String;
begin
  Result := True;
  PrevDir := '';
  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{C7D2F0E3-8B45-4A9B-8F23-7E6D9B3C4A21}_is1', 'InstallLocation', PrevDir) then
    PrevDir := ExpandConstant('{localappdata}\\PlayOnPlayer');
  StopRunningPlayOnPlayer(PrevDir);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  StopRunningPlayOnPlayer(ExpandConstant('{app}'));
end;
`;

      const releaseNotes = `# PlayOn Player Client Windows (.exe) — Release v${RELEASE_VERSION}

## Nouveautes & correctifs v${RELEASE_VERSION}
- **Mise a jour in-app corrigee** : liberation propre du verrou avant lancement de \`PlayOn-Player-Setup-${RELEASE_VERSION}.exe\` et bascule automatique sur le relais serveur local en cas de souci GitHub.
- **Lecture video amelioree** : detection automatique d'ecran noir ou de flux muet avec repli progressif vers un transcodage serveur compatible.

## Application 2 : Lecteur Distant Films, Series & Musique
- Executable Windows dedie (\`PlayOn-Player.exe\` / \`PlayOn-Player-Setup-${RELEASE_VERSION}.exe\`)
- Ouvre directement l'interface lecteur distant \`/?mode=client\` (carousels Films, Series, Musique, qualite 720p/1080p/2K/4K, coffre hors-ligne)
- Connexion securisee HTTPS sans Tailscale ni WireGuard
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/PlayOnPlayer.cs`, content: playerCs },
          { name: `${root}/Build-Player-Exe.bat`, content: buildPlayerExeBat },
          { name: `${root}/Install-Windows-Client.bat`, content: installClientBat },
          { name: `${root}/Install-Windows-Client.ps1`, content: installClientPs1 },
          { name: `${root}/PlayOn-Desktop.bat`, content: bat },
          { name: `${root}/PlayOn-Launcher.ps1`, content: ps1 },
          { name: `${root}/Uninstall-Windows-Client.ps1`, content: uninstallPs1 },
          { name: `${root}/PlayOn-Client-Setup.iss`, content: innoIss },
          { name: `${root}/config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-Windows-Client-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'apple-macos': {
      const root = `PlayOn-v${RELEASE_VERSION}-macOS-Client`;
      const defaultServer = safeExternalUrl || safeLanUrl || safePrimaryUrl;
      const escapedPlistUrl = defaultServer.replace(/[<>&"']/g, '');

      const macSwift = `import Cocoa
import WebKit

final class PlayOnMacDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate, WKScriptMessageHandler, URLSessionDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var activeServerBaseUrl: String = ""
    private var activeServerHost: String?
    private var downloadSession: URLSession?
    private var activeDownloadVersion: String = "${RELEASE_VERSION}"
    private var activeDownloadAssetName: String = ""
    private var activeDownloadFallbackUsed: Bool = false
    private let serverDefaultsKey = "PlayOnServerBaseUrl"
    private let fallbackDefaultsKey = "PlayOnFallbackServerBaseUrl"
    private var hasHandledInitialUrl = false
    private let defaultServerUrl: String = {
        if let infoVal = Bundle.main.object(forInfoDictionaryKey: "PlayOnDefaultServerUrl") as? String {
            let trimmed = infoVal.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") {
                return trimmed
            }
        }
        return "${defaultServer}"
    }()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .darkAqua)
        setupMenuBar()
        setupWindow()

        if hasHandledInitialUrl { return }
        let saved = (UserDefaults.standard.string(forKey: serverDefaultsKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if saved.hasPrefix("http://") || saved.hasPrefix("https://") {
            loadServer(baseUrl: saved)
        } else if defaultServerUrl.hasPrefix("https://") || (!defaultServerUrl.contains("localhost") && !defaultServerUrl.contains("127.0.0.1")) {
            UserDefaults.standard.set(defaultServerUrl, forKey: serverDefaultsKey)
            loadServer(baseUrl: defaultServerUrl)
        } else {
            startAutoDiscoveryFlow()
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            if let extracted = extractServerTuple(from: url) {
                hasHandledInitialUrl = true
                UserDefaults.standard.set(extracted.primary, forKey: serverDefaultsKey)
                if let lan = extracted.lan, !lan.isEmpty, lan != extracted.primary {
                    UserDefaults.standard.set(lan, forKey: fallbackDefaultsKey)
                }
                if webView != nil {
                    loadServer(baseUrl: extracted.primary)
                }
                return
            }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            window.makeKeyAndOrderFront(nil)
        }
        return true
    }

    private func setupWindow() {
        let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let width = min(screenFrame.width - 32, min(1360, max(920, screenFrame.width * 0.86)))
        let height = min(screenFrame.height - 32, min(880, max(640, screenFrame.height * 0.86)))
        let originX = screenFrame.midX - width / 2.0
        let originY = screenFrame.midY - height / 2.0

        window = NSWindow(
            contentRect: NSRect(x: originX, y: originY, width: width, height: height),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "PlayOn Player"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(red: 0.035, green: 0.043, blue: 0.063, alpha: 1.0)
        window.minSize = NSSize(width: 960, height: 640)
        window.delegate = self

        let config = WKWebViewConfiguration()
        config.allowsAirPlayForMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "PlayOnMac/${RELEASE_VERSION}"

        let bridgeScriptSource = """
        (function(){
          if (window.PlayOnNative && window.PlayOnNative._mac) return;
          window.PlayOnNative = {
            _mac: true,
            isSupported: function(){ return true; },
            getAppVersion: function(){ return '${RELEASE_VERSION}'; },
            getPlatform: function(){ return 'macos'; },
            installUpdate: function(url, version){
              try {
                window.webkit.messageHandlers.playonNative.postMessage({ action: 'installUpdate', url: String(url || ''), version: String(version || '') });
                return true;
              } catch (e) { return false; }
            },
            openDownloadUrl: function(url){
              try {
                window.webkit.messageHandlers.playonNative.postMessage({ action: 'openDownloadUrl', url: String(url || '') });
                return true;
              } catch (e) { return false; }
            }
          };
        })();
        """
        let userScript = WKUserScript(source: bridgeScriptSource, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(userScript)
        config.userContentController.add(self, name: "playonNative")

        webView = WKWebView(frame: window.contentView?.bounds ?? .zero, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.allowsBackForwardNavigationGestures = true
        webView.pageZoom = 1.0
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func setupMenuBar() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "A propos de PlayOn Player", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        let serverItem = NSMenuItem(title: "Changer l'adresse du serveur...", action: #selector(changeServerMenuAction), keyEquivalent: "S")
        serverItem.keyEquivalentModifierMask = [.command, .shift]
        appMenu.addItem(serverItem)
        let reloadItem = NSMenuItem(title: "Actualiser", action: #selector(reloadMenuAction), keyEquivalent: "r")
        appMenu.addItem(reloadItem)
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Masquer PlayOn Player", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quitter PlayOn Player", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "Presentation")
        let fullItem = NSMenuItem(title: "Plein ecran", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullItem.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fullItem)
        viewMenuItem.submenu = viewMenu

        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Fenetre")
        windowMenu.addItem(withTitle: "Reduire", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenuItem.submenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    @objc private func changeServerMenuAction() {
        let current = UserDefaults.standard.string(forKey: serverDefaultsKey) ?? defaultServerUrl
        promptForServerUrl(initial: current, isFirstRun: false)
    }

    @objc private func reloadMenuAction() {
        let current = UserDefaults.standard.string(forKey: serverDefaultsKey) ?? defaultServerUrl
        loadServer(baseUrl: current)
    }

    private func normalizeServerUrl(_ raw: String) -> String {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasSuffix("/") {
            trimmed.removeLast()
        }
        return trimmed
    }

    private func loadServer(baseUrl: String) {
        let clean = normalizeServerUrl(baseUrl)
        activeServerBaseUrl = clean
        activeServerHost = URL(string: clean)?.host?.lowercased()
        let targetString = clean.contains("mode=") ? clean : clean + "/?mode=client"
        guard let url = URL(string: targetString) else {
            promptForServerUrl(initial: defaultServerUrl, isFirstRun: false)
            return
        }
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        webView.load(request)
    }

    private func isTrustedDownloadUrl(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else {
            return false
        }
        if scheme == "https" && (host == "github.com" || host.hasSuffix(".githubusercontent.com")) {
            return true
        }
        return (scheme == "http" || scheme == "https") && activeServerHost != nil && host == activeServerHost
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        let urlStr = (body["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let versionStr = (body["version"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if action == "installUpdate" {
            startInAppDmgUpdate(urlString: urlStr, version: versionStr.isEmpty ? "${RELEASE_VERSION}" : versionStr)
        } else if action == "openDownloadUrl", let target = URL(string: urlStr), isTrustedDownloadUrl(target) {
            NSWorkspace.shared.open(target)
        }
    }

    private func startInAppDmgUpdate(urlString: String, version: String) {
        guard let url = URL(string: urlString), isTrustedDownloadUrl(url) else {
            dispatchUpdateEvent(status: "error", progress: 0, message: "Adresse de telechargement macOS invalide.")
            return
        }
        activeDownloadVersion = version.isEmpty ? "${RELEASE_VERSION}" : version
        activeDownloadAssetName = extractAssetFilename(url: url)
        activeDownloadFallbackUsed = false
        beginDmgDownloadTask(url: url)
    }

    private func beginDmgDownloadTask(url: URL) {
        dispatchUpdateEvent(status: "downloading", progress: 8, message: "Telechargement de PlayOn macOS v" + activeDownloadVersion + "...")
        if downloadSession == nil {
            let cfg = URLSessionConfiguration.default
            cfg.timeoutIntervalForRequest = 30
            cfg.timeoutIntervalForResource = 300
            downloadSession = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
        }
        var req = URLRequest(url: url)
        req.setValue("PlayOnMac/${RELEASE_VERSION}", forHTTPHeaderField: "User-Agent")
        downloadSession?.downloadTask(with: req).resume()
    }

    private func extractAssetFilename(url: URL) -> String {
        if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let qName = comps.queryItems?.first(where: { $0.name == "name" })?.value,
           !qName.isEmpty {
            return qName
        }
        return url.lastPathComponent
    }

    private func dispatchUpdateEvent(status: String, progress: Int, message: String) {
        let safeMsg = message
            .replacingOccurrences(of: "\\\\", with: "\\\\\\\\")
            .replacingOccurrences(of: "'", with: "\\\\'")
            .replacingOccurrences(of: "\\r", with: " ")
            .replacingOccurrences(of: "\\n", with: " ")
        let js = "window.dispatchEvent(new CustomEvent('playon-native-update-progress',{detail:{status:'" + status + "',progress:" + String(progress) + ",message:'" + safeMsg + "'}}));"
        DispatchQueue.main.async {
            self.webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        let pct: Int
        if totalBytesExpectedToWrite > 0 {
            pct = min(92, max(10, Int((Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)) * 84.0) + 8))
        } else {
            pct = 45
        }
        dispatchUpdateEvent(status: "downloading", progress: pct, message: "Telechargement macOS v" + activeDownloadVersion + " : " + String(pct) + "%...")
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        if let httpResp = downloadTask.response as? HTTPURLResponse, !(200...299).contains(httpResp.statusCode) {
            retryOrFailDmgDownload(reason: "HTTP " + String(httpResp.statusCode))
            return
        }
        let fm = FileManager.default
        let downloadsDir = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first ?? fm.temporaryDirectory
        let fileName = activeDownloadAssetName.lowercased().hasSuffix(".dmg")
            ? activeDownloadAssetName
            : ("PlayOn-v" + activeDownloadVersion + "-macOS-Player.dmg")
        let destUrl = downloadsDir.appendingPathComponent(fileName)
        do {
            let attrs = try fm.attributesOfItem(atPath: location.path)
            let size = (attrs[.size] as? NSNumber)?.int64Value ?? 0
            if size < 100_000 {
                retryOrFailDmgDownload(reason: "Fichier DMG incomplet")
                return
            }
            if fm.fileExists(atPath: destUrl.path) {
                try fm.removeItem(at: destUrl)
            }
            try fm.moveItem(at: location, to: destUrl)
            DispatchQueue.main.async {
                self.dispatchUpdateEvent(status: "installing", progress: 100, message: "DMG telecharge dans Telechargements et ouvert : glissez PlayOn Player dans Applications.")
                NSWorkspace.shared.open(destUrl)
            }
        } catch {
            retryOrFailDmgDownload(reason: error.localizedDescription)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let err = error {
            retryOrFailDmgDownload(reason: err.localizedDescription)
        }
    }

    private func retryOrFailDmgDownload(reason: String) {
        if !activeDownloadFallbackUsed,
           !activeServerBaseUrl.isEmpty,
           !activeDownloadAssetName.isEmpty,
           let encoded = activeDownloadAssetName.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
           let proxyUrl = URL(string: activeServerBaseUrl + "/api/updates/download-asset?name=" + encoded) {
            activeDownloadFallbackUsed = true
            beginDmgDownloadTask(url: proxyUrl)
            return
        }
        dispatchUpdateEvent(status: "error", progress: 0, message: "Echec telechargement macOS (" + reason + ").")
    }

    private func promptForServerUrl(initial: String, isFirstRun: Bool) {
        let alert = NSAlert()
        alert.messageText = isFirstRun ? "Bienvenue sur PlayOn Player (Mac)" : "Adresse du serveur PlayOn"
        alert.informativeText = "Entrez l'adresse HTTPS ou reseau local (LAN) de votre serveur PlayOn :"
        alert.alertStyle = .informational
        alert.addButton(withTitle: "Se connecter")
        alert.addButton(withTitle: isFirstRun ? "Utiliser par defaut" : "Annuler")

        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 360, height: 26))
        input.stringValue = initial
        input.placeholderString = "https://mon-serveur.ts.net"
        alert.accessoryView = input
        alert.window.initialFirstResponder = input

        let response = alert.runModal()
        if response == .alertFirstButtonReturn {
            let entered = normalizeServerUrl(input.stringValue)
            if entered.hasPrefix("http://") || entered.hasPrefix("https://") {
                UserDefaults.standard.set(entered, forKey: serverDefaultsKey)
                loadServer(baseUrl: entered)
            } else {
                promptForServerUrl(initial: initial, isFirstRun: isFirstRun)
            }
        } else if isFirstRun {
            loadServer(baseUrl: initial)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let targetUrl = navigationAction.request.url {
            let lower = targetUrl.absoluteString.lowercased()
            if lower.contains(".dmg") || lower.contains("/api/updates/download-asset") {
                startInAppDmgUpdate(urlString: targetUrl.absoluteString, version: "${RELEASE_VERSION}")
            } else {
                NSWorkspace.shared.open(targetUrl)
            }
        }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() {
            if scheme == "playon-action" {
                let host = (url.host ?? "").lowercased()
                if host == "change-server" {
                    DispatchQueue.main.async { self.changeServerMenuAction() }
                } else if host == "retry" {
                    DispatchQueue.main.async { self.reloadMenuAction() }
                }
                decisionHandler(.cancel)
                return
            }
            let lower = url.absoluteString.lowercased()
            if (lower.hasSuffix(".dmg") || lower.contains("/api/updates/download-asset")) && isTrustedDownloadUrl(url) {
                startInAppDmgUpdate(urlString: url.absoluteString, version: "${RELEASE_VERSION}")
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showOfflineScreen(message: error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        if nsErr.code == NSURLErrorCancelled { return }
        showOfflineScreen(message: error.localizedDescription)
    }

    private func showOfflineScreen(message: String) {
        let current = UserDefaults.standard.string(forKey: serverDefaultsKey) ?? defaultServerUrl
        let safeMsg = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let safeUrl = current
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = "<!doctype html><html lang='fr'><head><meta charset='utf-8' /><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090B10;color:#F4F5F7;font-family:-apple-system,BlinkMacSystemFont,sans-serif}.card{max-width:460px;padding:32px;border-radius:20px;background:#11151E;border:1px solid rgba(255,255,255,0.1);text-align:center}h1{margin:0 0 8px;font-size:20px;color:#FB923C}p{margin:8px 0;font-size:13px;color:#9AA3B2;line-height:1.5}code{display:block;margin:12px 0;padding:10px;border-radius:10px;background:#090B10;color:#FDBA74;font-size:12px;word-break:break-all}.actions{display:flex;gap:10px;justify-content:center;margin-top:20px}a{padding:10px 16px;border-radius:10px;font-size:13px;font-weight:600;text-decoration:none}.primary{background:linear-gradient(135deg,#FDE047,#FB923C,#FB7185);color:#090B10}.secondary{background:#171C28;color:#F4F5F7;border:1px solid rgba(255,255,255,0.12)}</style></head><body><div class='card'><h1>Serveur PlayOn inaccessible</h1><p>Impossible de joindre le serveur configure :</p><code>" + safeUrl + "</code><p>" + safeMsg + "</p><div class='actions'><a class='primary' href='playon-action://retry'>Reessayer</a><a class='secondary' href='playon-action://change-server'>Changer l&#39;adresse</a></div></div></body></html>"
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func showDiscoveryLoadingScreen() {
        let html = "<!doctype html><html lang='fr'><head><meta charset='utf-8' /><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090B10;color:#F4F5F7;font-family:-apple-system,BlinkMacSystemFont,sans-serif}.card{max-width:440px;padding:32px;border-radius:20px;background:#11151E;border:1px solid rgba(255,255,255,0.1);text-align:center}h1{margin:0 0 8px;font-size:20px;color:#FB923C}p{margin:8px 0;font-size:13px;color:#9AA3B2;line-height:1.5}</style></head><body><div class='card'><h1>Recherche automatique du serveur...</h1><p>PlayOn recherche automatiquement votre serveur sur le reseau local et HTTPS.</p></div></body></html>"
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func extractServerTuple(from url: URL) -> (primary: String, lan: String?)? {
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        if let rawServer = comps.queryItems?.first(where: { $0.name == "server" })?.value {
            let clean = normalizeServerUrl(rawServer)
            if clean.hasPrefix("http://") || clean.hasPrefix("https://") {
                let rawLan = comps.queryItems?.first(where: { $0.name == "lan" })?.value
                let cleanLan = rawLan.map { normalizeServerUrl($0) }
                return (clean, cleanLan)
            }
        }
        return nil
    }

    private func startAutoDiscoveryFlow() {
        showDiscoveryLoadingScreen()
        DispatchQueue.global(qos: .userInitiated).async {
            let found = self.discoverServerOnLan()
            var clipFound: (primary: String, lan: String?)? = nil
            if found == nil {
                DispatchQueue.main.sync {
                    if let clipStr = NSPasteboard.general.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines),
                       let clipUrl = URL(string: clipStr) {
                        clipFound = self.extractServerTuple(from: clipUrl)
                    }
                }
            }
            let finalMatch = found ?? clipFound
            DispatchQueue.main.async {
                if let match = finalMatch {
                    UserDefaults.standard.set(match.primary, forKey: self.serverDefaultsKey)
                    if let lan = match.lan, !lan.isEmpty, lan != match.primary {
                        UserDefaults.standard.set(lan, forKey: self.fallbackDefaultsKey)
                    }
                    self.loadServer(baseUrl: match.primary)
                } else {
                    self.promptForServerUrl(initial: self.defaultServerUrl, isFirstRun: true)
                }
            }
        }
    }

    private func localIPv4Addresses() -> [String] {
        var ips: [String] = []
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        if getifaddrs(&ifaddr) == 0, let first = ifaddr {
            var ptr: UnsafeMutablePointer<ifaddrs>? = first
            while let current = ptr {
                let flags = Int32(current.pointee.ifa_flags)
                if (flags & (IFF_UP | IFF_RUNNING)) != 0 && (flags & IFF_LOOPBACK) == 0,
                   let addr = current.pointee.ifa_addr,
                   addr.pointee.sa_family == UInt8(AF_INET) {
                    var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                    if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                        let ip = String(cString: host)
                        if !ip.hasPrefix("127.") && !ip.hasPrefix("169.254.") {
                            ips.append(ip)
                        }
                    }
                }
                ptr = current.pointee.ifa_next
            }
            freeifaddrs(ifaddr)
        }
        return Array(Set(ips))
    }

    private func parseDiscoveryJson(data: Data) -> (primary: String, lan: String?)? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (obj["app"] as? String) == "PlayOn" else { return nil }
        let pref = normalizeServerUrl(obj["preferredUrl"] as? String ?? "")
        let ext = normalizeServerUrl(obj["externalUrl"] as? String ?? "")
        let lan = normalizeServerUrl(obj["lanUrl"] as? String ?? "")
        let best = !pref.isEmpty ? pref : (!ext.isEmpty ? ext : lan)
        if best.hasPrefix("http://") || best.hasPrefix("https://") {
            return (best, lan.isEmpty ? nil : lan)
        }
        return nil
    }

    private func discoverServerOnLan() -> (primary: String, lan: String?)? {
        let localIps = localIPv4Addresses()
        let sock = Darwin.socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        if sock >= 0 {
            defer { Darwin.close(sock) }
            var broadcastEnable: Int32 = 1
            Darwin.setsockopt(sock, SOL_SOCKET, SO_BROADCAST, &broadcastEnable, socklen_t(MemoryLayout<Int32>.size))
            var tv = timeval(tv_sec: 0, tv_usec: 400000)
            Darwin.setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

            var bcastTargets = ["255.255.255.255"]
            for ip in localIps {
                let parts = ip.split(separator: ".")
                if parts.count == 4 {
                    bcastTargets.append(String(parts[0]) + "." + String(parts[1]) + "." + String(parts[2]) + ".255")
                }
            }
            let payload = Array("PLAYON_DISCOVER_V1".utf8)
            for targetIp in Set(bcastTargets) {
                var addr = sockaddr_in()
                addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
                addr.sin_family = sa_family_t(AF_INET)
                addr.sin_port = UInt16(3001).bigEndian
                if inet_pton(AF_INET, targetIp, &addr.sin_addr) == 1 {
                    _ = withUnsafePointer(to: &addr) {
                        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { ptr in
                            payload.withUnsafeBytes { raw in
                                Darwin.sendto(sock, raw.baseAddress, raw.count, 0, ptr, socklen_t(MemoryLayout<sockaddr_in>.size))
                            }
                        }
                    }
                }
            }
            var buf = [UInt8](repeating: 0, count: 4096)
            for _ in 0..<2 {
                let n = buf.withUnsafeMutableBytes { raw in
                    Darwin.recv(sock, raw.baseAddress, raw.count, 0)
                }
                if n > 0 {
                    if let parsed = parseDiscoveryJson(data: Data(buf.prefix(n))) {
                        return parsed
                    }
                }
            }
        }

        var prefixes: [String] = []
        for ip in localIps {
            let parts = ip.split(separator: ".")
            if parts.count == 4 {
                let prefix = String(parts[0]) + "." + String(parts[1]) + "." + String(parts[2])
                if !prefixes.contains(prefix) { prefixes.append(prefix) }
            }
        }
        if prefixes.isEmpty { return nil }

        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 0.45
        cfg.timeoutIntervalForResource = 0.6
        cfg.httpMaximumConnectionsPerHost = 1
        let probeSession = URLSession(configuration: cfg)
        let lock = NSLock()
        let group = DispatchGroup()
        var found: (primary: String, lan: String?)? = nil
        let sem = DispatchSemaphore(value: 36)

        for prefix in prefixes {
            for hostNum in 1...254 {
                lock.lock()
                let alreadyFound = found != nil
                lock.unlock()
                if alreadyFound { break }
                let candidateIp = prefix + "." + String(hostNum)
                if localIps.contains(candidateIp) { continue }
                guard let url = URL(string: "http://" + candidateIp + ":3000/api/discovery") else { continue }
                sem.wait()
                group.enter()
                probeSession.dataTask(with: url) { data, _, _ in
                    defer {
                        sem.signal()
                        group.leave()
                    }
                    if let d = data, let parsed = self.parseDiscoveryJson(data: d) {
                        lock.lock()
                        if found == nil { found = parsed }
                        lock.unlock()
                    }
                }.resume()
            }
        }
        _ = group.wait(timeout: .now() + 2.0)
        probeSession.invalidateAndCancel()
        return found
    }
}

let app = NSApplication.shared
let delegate = PlayOnMacDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
`;

      const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>fr</string>
  <key>CFBundleDisplayName</key>
  <string>PlayOn Player</string>
  <key>CFBundleExecutable</key>
  <string>PlayOnPlayer</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>org.playon.player.mac</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>PlayOn Player</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${RELEASE_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${RELEASE_VERSION_CODE}</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsArbitraryLoads</key>
    <true/>
  </dict>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>org.playon.player.mac</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>playon</string>
      </array>
    </dict>
  </array>
  <key>PlayOnDefaultServerUrl</key>
  <string>${escapedPlistUrl}</string>
</dict>
</plist>
`;

      const buildDmgSh = `#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="\${1:-$SCRIPT_DIR/out-mac}"
APP_NAME="PlayOn Player.app"
APP_DIR="$OUT_DIR/$APP_NAME"
DMG_NAME="PlayOn-v${RELEASE_VERSION}-macOS-Player.dmg"

rm -rf "$APP_DIR" "$OUT_DIR/stage"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"

echo "[1/4] Compilation binaire Universal macOS (Apple Silicon + Intel)..."
swiftc -O -target arm64-apple-macos12.0 "$SCRIPT_DIR/PlayOnPlayerMac.swift" -framework Cocoa -framework WebKit -o "$OUT_DIR/PlayOnPlayer-arm64"
swiftc -O -target x86_64-apple-macos12.0 "$SCRIPT_DIR/PlayOnPlayerMac.swift" -framework Cocoa -framework WebKit -o "$OUT_DIR/PlayOnPlayer-x86_64"
lipo -create -output "$APP_DIR/Contents/MacOS/PlayOnPlayer" "$OUT_DIR/PlayOnPlayer-arm64" "$OUT_DIR/PlayOnPlayer-x86_64"
rm -f "$OUT_DIR/PlayOnPlayer-arm64" "$OUT_DIR/PlayOnPlayer-x86_64"
chmod +x "$APP_DIR/Contents/MacOS/PlayOnPlayer"

cp "$SCRIPT_DIR/Info.plist" "$APP_DIR/Contents/Info.plist"

if [ -f "$SCRIPT_DIR/app-icon.png" ]; then
  echo "[2/4] Generation AppIcon.icns..."
  ICONSET="$OUT_DIR/AppIcon.iconset"
  mkdir -p "$ICONSET"
  for sz in 16 32 128 256 512; do
    sips -z $sz $sz "$SCRIPT_DIR/app-icon.png" --out "$ICONSET/icon_\${sz}x\${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z $sz2 $sz2 "$SCRIPT_DIR/app-icon.png" --out "$ICONSET/icon_\${sz}x\${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$APP_DIR/Contents/Resources/AppIcon.icns"
  rm -rf "$ICONSET"
fi

echo "[3/4] Signature ad-hoc..."
codesign --force --deep --sign - "$APP_DIR"

echo "[4/4] Creation du DMG macOS..."
mkdir -p "$OUT_DIR/stage"
cp -R "$APP_DIR" "$OUT_DIR/stage/"
ln -s /Applications "$OUT_DIR/stage/Applications"
rm -f "$OUT_DIR/$DMG_NAME"
hdiutil create -volname "PlayOn Player v${RELEASE_VERSION}" -srcfolder "$OUT_DIR/stage" -ov -format UDZO "$OUT_DIR/$DMG_NAME"
rm -rf "$OUT_DIR/stage" "$APP_DIR"
echo "DMG pret : $OUT_DIR/$DMG_NAME"
`;

      const installMacCommand = `#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DEST="/Applications/PlayOn Player.app"
CLIENT_URL="${defaultServer}/?mode=client"

echo "================================================="
echo "  PlayOn Player v${RELEASE_VERSION} — Installation macOS"
echo "================================================="
echo ""

if ! command -v swiftc >/dev/null 2>&1; then
  echo "Outils Xcode Command Line non detectes. Ouverture de l'application dans votre navigateur..."
  open "$CLIENT_URL"
  echo "Astuce : dans Safari, cliquez sur Fichier -> Ajouter au Dock pour installer PlayOn sur votre Mac."
  exit 0
fi

echo "[1/3] Compilation native pour ce Mac (${defaultServer})..."
TMP_BUILD="$(mktemp -d)"
mkdir -p "$TMP_BUILD/PlayOn Player.app/Contents/MacOS" "$TMP_BUILD/PlayOn Player.app/Contents/Resources"
swiftc -O "$SCRIPT_DIR/PlayOnPlayerMac.swift" -framework Cocoa -framework WebKit -o "$TMP_BUILD/PlayOn Player.app/Contents/MacOS/PlayOnPlayer"
cp "$SCRIPT_DIR/Info.plist" "$TMP_BUILD/PlayOn Player.app/Contents/Info.plist"
chmod +x "$TMP_BUILD/PlayOn Player.app/Contents/MacOS/PlayOnPlayer"
codesign --force --deep --sign - "$TMP_BUILD/PlayOn Player.app" >/dev/null 2>&1 || true

echo "[2/3] Installation dans /Applications/PlayOn Player.app..."
rm -rf "$APP_DEST" 2>/dev/null || true
if mv "$TMP_BUILD/PlayOn Player.app" "$APP_DEST" 2>/dev/null; then
  xattr -cr "$APP_DEST" >/dev/null 2>&1 || true
  echo "[3/3] Lancement de PlayOn Player..."
  open "$APP_DEST"
else
  USER_APPS="$HOME/Applications"
  mkdir -p "$USER_APPS"
  rm -rf "$USER_APPS/PlayOn Player.app"
  mv "$TMP_BUILD/PlayOn Player.app" "$USER_APPS/PlayOn Player.app"
  xattr -cr "$USER_APPS/PlayOn Player.app" >/dev/null 2>&1 || true
  echo "[3/3] Lancement depuis ~/Applications/PlayOn Player.app..."
  open "$USER_APPS/PlayOn Player.app"
fi
rm -rf "$TMP_BUILD"
`;

      const releaseNotes = `# PlayOn Player Apple macOS (iMac & MacBook) — Release v${RELEASE_VERSION}

## Nouveautes & correctifs v${RELEASE_VERSION}
- **Mises a jour integrees (.dmg)** : pont natif \`window.PlayOnNative\`, barre de progression en direct et ouverture automatique du fichier \`.dmg\` dans Telechargements.
- **Lecture Safari / WebKit amelioree** : gestion optimale des plages HTTP 206 et bascule automatique si un flux video n'affiche pas d'image.

## Compatibilite verifiee
- macOS 12 Monterey, macOS 13 Ventura, macOS 14 Sonoma, macOS 15 Sequoia (Apple Silicon M1–M4 & Intel x86_64)
- Fenetre native WebKit sombre avec AirPlay, Picture-in-Picture et lecture plein ecran
- Connexion directe LAN ou HTTPS externe sans VPN (menu \`PlayOn -> Changer l'adresse du serveur...\`)

## Installation sur iMac / MacBook
- **Via GitHub Release (.dmg)** : ouvrez \`PlayOn-v${RELEASE_VERSION}-macOS-Player.dmg\`, glissez **PlayOn Player** dans **Applications**. Au premier lancement, faites clic droit -> **Ouvrir** (ou **Reglages Systeme -> Confidentialite et securite -> Ouvrir quand meme**).
- **Via Assistant local (.zip)** : double-cliquez sur \`Install-PlayOn-Mac.command\`.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/PlayOnPlayerMac.swift`, content: macSwift },
          { name: `${root}/Info.plist`, content: infoPlist },
          { name: `${root}/build-macos-dmg.sh`, content: buildDmgSh },
          { name: `${root}/Install-PlayOn-Mac.command`, content: installMacCommand },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-macOS-Client-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'apple-ios': {
      const root = `PlayOn-v${RELEASE_VERSION}-iPhone-iPad`;
      const defaultServer = safeExternalUrl || safeLanUrl || safePrimaryUrl;
      const mobileConfig = buildAppleMobileConfig({
        serverUrl: defaultServer,
        serverName: safeServerName,
      });

      const iosSwift = `import SwiftUI
import WebKit

@main
struct PlayOnIOSApp: App {
    @AppStorage("PlayOnServerUrl") private var serverUrl: String = "${defaultServer}"
    @State private var showServerPrompt = false
    @State private var draftUrl = ""

    var body: some Scene {
        WindowGroup {
            GeometryReader { geo in
                ZStack(alignment: .bottomLeading) {
                    PlayOnWebContainer(urlString: serverUrl)
                        .ignoresSafeArea()
                        .background(Color(red: 0.035, green: 0.043, blue: 0.063))

                    Button {
                        draftUrl = serverUrl
                        showServerPrompt = true
                    } label: {
                        Image(systemName: "gearshape.fill")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundColor(.white.opacity(0.78))
                            .padding(9)
                            .background(Color(red: 0.07, green: 0.08, blue: 0.12).opacity(0.85))
                            .overlay(
                                Circle()
                                    .stroke(Color.white.opacity(0.12), lineWidth: 1)
                            )
                            .clipShape(Circle())
                    }
                    .accessibilityLabel("Configurer l'adresse du serveur")
                    .padding(.leading, max(14, geo.safeAreaInsets.leading + 10))
                    .padding(.bottom, max(68, geo.safeAreaInsets.bottom + 62))
                }
            }
            .preferredColorScheme(.dark)
            .alert("Adresse du serveur PlayOn", isPresented: $showServerPrompt) {
                TextField("https://mon-serveur.ts.net", text: $draftUrl)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Enregistrer") {
                    let cleaned = draftUrl.trimmingCharacters(in: .whitespacesAndNewlines)
                    if cleaned.hasPrefix("http://") || cleaned.hasPrefix("https://") {
                        serverUrl = cleaned.hasSuffix("/") ? String(cleaned.dropLast()) : cleaned
                    }
                }
                Button("Annuler", role: .cancel) {}
            }
        }
    }
}

struct PlayOnWebContainer: UIViewRepresentable {
    let urlString: String

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.allowsAirPlayForMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "PlayOnIOS/${RELEASE_VERSION}"

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.035, green: 0.043, blue: 0.063, alpha: 1.0)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        let clean = urlString.hasSuffix("/") ? String(urlString.dropLast()) : urlString
        let target = clean.contains("mode=") ? clean : clean + "/?mode=client"
        guard let url = URL(string: target), webView.url?.absoluteString != target else { return }
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        webView.load(request)
    }
}
`;

      const iosInfoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDisplayName</key>
  <string>PlayOn</string>
  <key>CFBundleIdentifier</key>
  <string>org.playon.ios</string>
  <key>CFBundleShortVersionString</key>
  <string>${RELEASE_VERSION}</string>
  <key>UILaunchScreen</key>
  <dict>
    <key>UIColorName</key>
    <string>Black</string>
  </dict>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsArbitraryLoads</key>
    <true/>
  </dict>
</dict>
</plist>
`;

      const releaseNotes = `# PlayOn iPhone & iPad (iOS / iPadOS) — Release v${RELEASE_VERSION}

> Important : utilisez obligatoirement **Safari** sur iPhone ou iPad (Apple bloque l'installation des profils dans Chrome/Firefox sur iOS).

## Option A — Profil Apple pre-configure (.mobileconfig) — Sans App Store ni PC
Ce profil cree directement l'icone PlayOn en plein ecran deja liee a \`${defaultServer}/?mode=client\`.

1. Ouvrez **Safari** sur votre iPhone ou iPad et connectez-vous a PlayOn (\`${defaultServer}\`).
2. Allez dans l'onglet **Applications** -> carte **Apple iPhone & iPad** -> appuyez sur **Profil iOS (.mobileconfig)** (ou envoyez \`PlayOn-iPhone-iPad.mobileconfig\` via AirDrop/Fichiers).
3. Quand iOS demande l'autorisation de telecharger le profil, touchez **Autoriser**, puis **Fermer**.
4. Ouvrez **Reglages** sur l'iPhone/iPad -> touchez **Profil telecharge** en haut (ou **Reglages -> General -> VPN et gestion de l'appareil -> PlayOn**).
5. Touchez **Installer** en haut a droite, saisissez votre code iPhone/iPad si demande, confirmez **Installer**, puis touchez **OK**.
6. L'icone **PlayOn** apparait sur votre ecran d'accueil en plein ecran.

## Option B — Ajout rapide Safari (sans passer par Reglages)
1. Ouvrez \`${defaultServer}/?mode=client\` dans **Safari**.
2. Touchez le bouton **Partager** (carre avec fleche vers le haut) -> **Sur l'ecran d'accueil** -> **Ajouter**.

## Option C — Compilation native Xcode (Optionnel)
- Utilisez \`PlayOnIOSApp.swift\` et \`Info.plist\` dans un projet SwiftUI iOS App (iOS 15+).
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/PlayOn-iPhone-iPad.mobileconfig`, content: mobileConfig },
          { name: `${root}/PlayOnIOSApp.swift`, content: iosSwift },
          { name: `${root}/Info.plist`, content: iosInfoPlist },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-iPhone-iPad-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'android-apk': {
      const root = `PlayOn-v${RELEASE_VERSION}-Android-Mobile`;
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
rootProject.name = "PlayOnAndroid"
include(":app")
`;

      const rootBuildGradle = `plugins {
    id("com.android.application") version "9.1.0" apply false
}
`;

      const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
`;

      const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-9.9.3-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

      const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${safeServerName}</string>
</resources>
`;

      const stylesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="PlayOnMobileTheme" parent="@android:style/Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">#090B10</item>
        <item name="android:statusBarColor">#090B10</item>
        <item name="android:navigationBarColor">#090B10</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
</resources>
`;

      const stylesV35Xml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="PlayOnMobileTheme" parent="@android:style/Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">#090B10</item>
        <item name="android:statusBarColor">#090B10</item>
        <item name="android:navigationBarColor">#090B10</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>
    </style>
</resources>
`;

      const launcherIconXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#0B0D12" android:pathData="M0,0h108v108h-108z" />
    <path android:pathData="M54,18v16M37,30a26,26 0,1 0,34,0" android:strokeWidth="8" android:strokeLineCap="round" android:fillColor="#00000000">
        <aapt:attr name="android:strokeColor">
            <gradient android:startX="54" android:startY="18" android:endX="54" android:endY="86" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="0.55" android:color="#FB923C" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:pathData="M48,46L68,57L48,68Z">
        <aapt:attr name="android:fillColor">
            <gradient android:startX="48" android:startY="46" android:endX="68" android:endY="68" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
</vector>
`;

      const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />

    <application
        android:allowBackup="false"
        android:icon="@drawable/ic_launcher_foreground"
        android:label="@string/app_name"
        android:networkSecurityConfig="@xml/network_security_config"
        android:hardwareAccelerated="true"
        android:theme="@style/PlayOnMobileTheme">
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|screenLayout|keyboardHidden"
            android:exported="true"
            android:launchMode="singleTop"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="playon" />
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

      const mainActivityKt = `package org.playon.client

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class MainActivity : Activity() {
    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var setupLayout: ScrollView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var urlInput: EditText
    private lateinit var discoveryProgress: ProgressBar
    private lateinit var statusLabel: TextView
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private val defaultPrimaryUrl = "${safePrimaryUrl}"
    private val fallbackServerUrl = "${fallbackUrl}"
    private var triedFallback = false
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var activeServerHost: String? = null
    private var lastLoadedUrl: String? = null
    private var isImmersivePlayer = false
    private var backInvokedCallback: OnBackInvokedCallback? = null
    private var isDiscovering = false
    private var hasAutoConnected = false
    private var clipboardChecked = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = Color.parseColor("#090B10")
        window.navigationBarColor = Color.parseColor("#090B10")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(true)
        }

        root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#090B10"))
        root.setOnApplyWindowInsetsListener { view, insets ->
            if (customView != null || isImmersivePlayer) {
                view.setPadding(0, 0, 0, 0)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(
                    WindowInsets.Type.statusBars() or
                    WindowInsets.Type.navigationBars() or
                    WindowInsets.Type.displayCutout()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            } else {
                @Suppress("DEPRECATION")
                view.setPadding(
                    insets.systemWindowInsetLeft,
                    insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight,
                    insets.systemWindowInsetBottom
                )
            }
            insets
        }

        webView = WebView(this)
        webView.setBackgroundColor(Color.parseColor("#090B10"))
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        setupLayout = buildServerSetupView()
        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            isClickable = true
            isFocusable = true
            visibility = View.GONE
        }

        root.addView(webView)
        root.addView(setupLayout)
        root.addView(fullscreenContainer)
        setContentView(root)
        ensureLightStatusIcons()
        root.post { root.requestApplyInsets() }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val cb = OnBackInvokedCallback { handleBackNavigation() }
            backInvokedCallback = cb
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                cb
            )
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString PlayOnAndroid/${RELEASE_VERSION}"
        }
        webView.addJavascriptInterface(PlayOnNativeBridge(), "PlayOnNative")

        webView.setDownloadListener { url, _, _, _, _ ->
            if (url.isNullOrBlank()) return@setDownloadListener
            if (isTrustedDownloadUrl(url)) {
                openExternalUrl(url)
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true
                if (scheme != "http" && scheme != "https") return true
                val host = uri.host?.lowercase() ?: ""
                val isServerHost = activeServerHost != null && host == activeServerHost
                val pathLower = uri.path?.lowercase() ?: ""
                val queryAssetLower = try { uri.getQueryParameter("name")?.lowercase() ?: "" } catch (_: Exception) { "" }
                val isDirectAsset =
                    pathLower.endsWith(".apk") ||
                    pathLower.endsWith(".exe") ||
                    pathLower.endsWith(".zip") ||
                    pathLower.endsWith(".dmg") ||
                    (pathLower.contains("/api/updates/download-asset") && queryAssetLower.isNotEmpty())
                if (isDirectAsset || (!isServerHost && host.isNotEmpty() && host != "localhost" && host != "127.0.0.1")) {
                    if (isTrustedDownloadUrl(uri.toString()) || !isServerHost) {
                        openExternalUrl(uri.toString())
                    }
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    handleConnectionFailureFallback()
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 502) {
                    handleConnectionFailureFallback()
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                runOnUiThread {
                    exitCustomFullscreen()
                    val reloadTarget = lastLoadedUrl
                    if (!reloadTarget.isNullOrBlank()) {
                        webView.reload()
                    } else {
                        showServerSetup()
                    }
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.removeAllViews()
                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )

                val closePillBg = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dp(22).toFloat()
                    setColor(Color.parseColor("#CC090B10"))
                    setStroke(dp(1), Color.parseColor("#66FFFFFF"))
                }
                val nativeCloseBtn = Button(this@MainActivity).apply {
                    text = "✕  Fermer"
                    textSize = 13f
                    isAllCaps = false
                    setTextColor(Color.parseColor("#F4F5F7"))
                    background = closePillBg
                    setPadding(dp(18), dp(8), dp(18), dp(8))
                    setOnClickListener { exitCustomFullscreen() }
                }
                val closeParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    dp(42),
                    Gravity.TOP or Gravity.CENTER_HORIZONTAL
                ).apply {
                    topMargin = dp(36)
                }
                fullscreenContainer.addView(nativeCloseBtn, closeParams)
                nativeCloseBtn.bringToFront()

                webView.visibility = View.GONE
                fullscreenContainer.visibility = View.VISIBLE
                applyImmersiveMode(true)
            }

            override fun onHideCustomView() {
                exitCustomFullscreen()
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = request.origin?.host?.lowercase()
                if (activeServerHost == null || originHost != activeServerHost) {
                    runOnUiThread { request.deny() }
                    return
                }
                val allowed = request.resources.filter {
                    it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID
                }.toTypedArray()
                runOnUiThread {
                    if (allowed.isNotEmpty()) request.grant(allowed) else request.deny()
                }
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

        if (handleIncomingDeepLink(intent)) {
            return
        }

        val prefs = getSharedPreferences("playon_prefs", MODE_PRIVATE)
        val cachedVerCode = prefs.getInt("last_version_code", 0)
        if (cachedVerCode != ${RELEASE_VERSION_CODE}) {
            webView.clearCache(true)
            prefs.edit().putInt("last_version_code", ${RELEASE_VERSION_CODE}).apply()
        }
        val savedUrl = prefs.getString("server_url", null)
        val targetUrl = when {
            !savedUrl.isNullOrBlank() -> savedUrl
            !defaultPrimaryUrl.contains("localhost") && !defaultPrimaryUrl.contains("127.0.0.1") -> defaultPrimaryUrl
            else -> null
        }

        if (targetUrl != null) {
            hasAutoConnected = true
            setupLayout.visibility = View.GONE
            webView.visibility = View.VISIBLE
            val normalizedTarget = if (targetUrl.contains("mode=client")) targetUrl else targetUrl.trimEnd('/') + "/?mode=client"
            loadServerUrl(normalizedTarget)
        } else {
            showServerSetup()
            startAutoDiscovery()
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingDeepLink(intent)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && !hasAutoConnected && !isDiscovering && !clipboardChecked && setupLayout.visibility == View.VISIBLE) {
            tryConnectFromClipboard()
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback?.let {
                try { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) } catch (_: Exception) {}
            }
        }
        super.onDestroy()
    }

    private fun applyImmersiveMode(enabled: Boolean) {
        isImmersivePlayer = enabled
        if (enabled) {
            root.setPadding(0, 0, 0, 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                window.setDecorFitsSystemWindows(false)
                window.insetsController?.let { ctrl ->
                    ctrl.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    ctrl.hide(WindowInsets.Type.systemBars())
                }
            } else {
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility = (
                    View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                )
            }
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                window.setDecorFitsSystemWindows(true)
                window.insetsController?.show(WindowInsets.Type.systemBars())
            } else {
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
            }
            ensureLightStatusIcons()
            root.requestApplyInsets()
        }
    }

    private fun exitCustomFullscreen() {
        val hadCustom = customView != null || fullscreenContainer.visibility == View.VISIBLE
        if (!hadCustom) return
        fullscreenContainer.removeAllViews()
        fullscreenContainer.visibility = View.GONE
        webView.visibility = View.VISIBLE
        customView = null
        try {
            customViewCallback?.onCustomViewHidden()
        } catch (_: Exception) {
        }
        customViewCallback = null
        applyImmersiveMode(false)
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-native-fullscreen-exit'))", null)
    }

    private fun handleBackNavigation() {
        if (customView != null || fullscreenContainer.visibility == View.VISIBLE) {
            exitCustomFullscreen()
            return
        }
        if (setupLayout.visibility == View.VISIBLE) {
            finish()
            return
        }
        if (webView.visibility == View.VISIBLE) {
            webView.evaluateJavascript("(function(){ try { if (window.__playonHandleBack) return window.__playonHandleBack() ? '1' : '0'; } catch(e) {} return '0'; })()") { raw ->
                runOnUiThread {
                    val handled = raw != null && raw.contains("1")
                    if (handled) return@runOnUiThread
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        moveTaskToBack(true)
                    }
                }
            }
        } else {
            moveTaskToBack(true)
        }
    }

    private fun loadServerUrl(url: String) {
        lastLoadedUrl = url
        val parsed = try { Uri.parse(url) } catch (_: Exception) { null }
        activeServerHost = parsed?.host?.lowercase()
        webView.loadUrl(url)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun buildServerSetupView(): ScrollView {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#090B10"))
        }

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090B10"))
            setPadding(dp(24), dp(32), dp(24), dp(32))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                minOf(resources.displayMetrics.widthPixels - dp(48), dp(460)),
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val title = TextView(this).apply {
            text = "PlayOn Mobile v${RELEASE_VERSION}"
            textSize = 22f
            setTextColor(Color.parseColor("#F4F5F7"))
            setPadding(0, 0, 0, dp(8))
        }

        val subtitle = TextView(this).apply {
            text = "Connexion automatique au serveur PlayOn sur votre reseau ou via lien HTTPS :"
            textSize = 14f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, dp(12))
        }

        val statusRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(14))
        }
        discoveryProgress = ProgressBar(this).apply {
            isIndeterminate = true
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(dp(20), dp(20)).apply {
                rightMargin = dp(10)
            }
        }
        statusLabel = TextView(this).apply {
            text = ""
            textSize = 13f
            setTextColor(Color.parseColor("#FDBA74"))
        }
        statusRow.addView(discoveryProgress)
        statusRow.addView(statusLabel)

        urlInput = EditText(this).apply {
            hint = "https://mon-tunnel.trycloudflare.com"
            setText(getSharedPreferences("playon_prefs", MODE_PRIVATE).getString("server_url", "") ?: "")
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setTextColor(Color.parseColor("#F4F5F7"))
            setHintTextColor(Color.parseColor("#6B7280"))
            setBackgroundColor(Color.parseColor("#11151E"))
            setPadding(dp(14), dp(14), dp(14), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(14)
            }
        }

        val connectBtn = Button(this).apply {
            text = "Connecter au serveur"
            setTextColor(Color.parseColor("#090B10"))
            setBackgroundColor(Color.parseColor("#FB923C"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(10)
            }
            setOnClickListener {
                val raw = urlInput.text.toString().trim()
                val extracted = sanitizeBaseUrl(raw)
                val lanOpt = extractLanFromInput(raw)
                if (extracted != null) {
                    saveAndLoadServer(extracted, lanOpt)
                } else {
                    urlInput.error = "Adresse http:// ou https:// requise"
                }
            }
        }

        val autoScanBtn = Button(this).apply {
            text = "Rechercher automatiquement sur le Wi-Fi"
            isAllCaps = false
            setTextColor(Color.parseColor("#F4F5F7"))
            setBackgroundColor(Color.parseColor("#171C28"))
            setPadding(dp(16), dp(12), dp(16), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener {
                clipboardChecked = false
                startAutoDiscovery()
            }
        }

        card.addView(title)
        card.addView(subtitle)
        card.addView(statusRow)
        card.addView(urlInput)
        card.addView(connectBtn)
        card.addView(autoScanBtn)
        outer.addView(card)
        scroll.addView(outer)
        return scroll
    }

    private fun showServerSetup() {
        webView.visibility = View.GONE
        setupLayout.visibility = View.VISIBLE
    }

    private fun sanitizeBaseUrl(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        var candidate = raw.trim()
        try {
            val uri = Uri.parse(candidate)
            val srv = uri.getQueryParameter("server")
            if (!srv.isNullOrBlank() && (srv.startsWith("http://") || srv.startsWith("https://"))) {
                candidate = srv.trim()
            }
        } catch (_: Exception) {}
        if (!candidate.startsWith("http://") && !candidate.startsWith("https://")) return null
        val parsed = try { Uri.parse(candidate) } catch (_: Exception) { null }
        val scheme = parsed?.scheme?.lowercase()
        val auth = parsed?.authority
        return if (!scheme.isNullOrBlank() && !auth.isNullOrBlank()) {
            scheme + "://" + auth
        } else {
            candidate.substringBefore("?").trimEnd('/')
        }
    }

    private fun extractLanFromInput(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        return try {
            val uri = Uri.parse(raw.trim())
            val lan = uri.getQueryParameter("lan")
            if (!lan.isNullOrBlank()) sanitizeBaseUrl(lan) else null
        } catch (_: Exception) { null }
    }

    private fun saveAndLoadServer(primaryRaw: String, lanFallbackRaw: String?) {
        val cleanBase = sanitizeBaseUrl(primaryRaw) ?: return
        val cleanLan = sanitizeBaseUrl(lanFallbackRaw)
        val editor = getSharedPreferences("playon_prefs", MODE_PRIVATE).edit()
        editor.putString("server_url", cleanBase)
        if (!cleanLan.isNullOrBlank() && cleanLan != cleanBase) {
            editor.putString("fallback_server_url", cleanLan)
        }
        editor.apply()
        hasAutoConnected = true
        triedFallback = false
        urlInput.setText(cleanBase)
        setupLayout.visibility = View.GONE
        webView.visibility = View.VISIBLE
        loadServerUrl(cleanBase + "/?mode=client")
    }

    private fun handleIncomingDeepLink(incomingIntent: Intent?): Boolean {
        val data = incomingIntent?.data ?: return false
        val srv = sanitizeBaseUrl(data.toString()) ?: return false
        val lan = extractLanFromInput(data.toString())
        saveAndLoadServer(srv, lan)
        return true
    }

    private fun handleConnectionFailureFallback() {
        val prefs = getSharedPreferences("playon_prefs", MODE_PRIVATE)
        val savedFallback = sanitizeBaseUrl(prefs.getString("fallback_server_url", null))
        val candidateFallback = when {
            !savedFallback.isNullOrBlank() && !savedFallback.contains("localhost") -> savedFallback
            !fallbackServerUrl.contains("localhost") && fallbackServerUrl != defaultPrimaryUrl -> fallbackServerUrl.trimEnd('/')
            else -> null
        }
        if (!triedFallback && candidateFallback != null && (lastLoadedUrl == null || !lastLoadedUrl!!.startsWith(candidateFallback))) {
            triedFallback = true
            val fb = candidateFallback + "/?mode=client"
            loadServerUrl(fb)
            Thread {
                val refreshed = fetchDiscoveryFromBase(candidateFallback)
                if (refreshed != null && !refreshed.first.isNullOrBlank() && refreshed.first != candidateFallback) {
                    prefs.edit().putString("server_url", refreshed.first).apply()
                }
            }.start()
        } else {
            runOnUiThread {
                showServerSetup()
                if (!hasAutoConnected) startAutoDiscovery()
            }
        }
    }

    private fun tryConnectFromClipboard(): Boolean {
        clipboardChecked = true
        return try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
            if (!cm.hasPrimaryClip()) return false
            val clipText = cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()?.trim() ?: return false
            if (!clipText.startsWith("playon://") && !clipText.contains("server=http")) return false
            val srv = sanitizeBaseUrl(clipText) ?: return false
            val lan = extractLanFromInput(clipText)
            saveAndLoadServer(srv, lan)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun parseDiscoveryJson(body: String): Pair<String?, String?>? {
        return try {
            val obj = JSONObject(body)
            if (!"PlayOn".equals(obj.optString("app"), ignoreCase = true)) return null
            val pref = sanitizeBaseUrl(obj.optString("preferredUrl"))
            val ext = sanitizeBaseUrl(obj.optString("externalUrl"))
            val lan = sanitizeBaseUrl(obj.optString("lanUrl"))
            val best = pref ?: ext ?: lan ?: return null
            Pair(best, lan)
        } catch (_: Exception) {
            null
        }
    }

    private fun fetchDiscoveryFromBase(baseUrl: String): Pair<String?, String?>? {
        var conn: HttpURLConnection? = null
        return try {
            val u = URL(baseUrl.trimEnd('/') + "/api/discovery")
            conn = (u.openConnection() as HttpURLConnection).apply {
                connectTimeout = 360
                readTimeout = 450
                requestMethod = "GET"
            }
            if (conn.responseCode == 200) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                parseDiscoveryJson(body)
            } else null
        } catch (_: Exception) {
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    private fun startAutoDiscovery() {
        if (isDiscovering) return
        isDiscovering = true
        runOnUiThread {
            discoveryProgress.visibility = View.VISIBLE
            statusLabel.text = "Recherche automatique de votre serveur PlayOn..."
        }
        Thread {
            var match: Pair<String?, String?>? = null
            val localIps = mutableListOf<String>()
            val broadcastTargets = linkedSetOf("255.255.255.255")
            val prefixes = linkedSetOf<String>()
            try {
                val ifaces = NetworkInterface.getNetworkInterfaces()
                while (ifaces != null && ifaces.hasMoreElements()) {
                    val ni = ifaces.nextElement()
                    if (!ni.isUp || ni.isLoopback) continue
                    for (ia in ni.interfaceAddresses) {
                        val addr = ia.address
                        if (addr is Inet4Address && !addr.isLoopbackAddress && !addr.isLinkLocalAddress) {
                            val ip = addr.hostAddress ?: continue
                            localIps.add(ip)
                            val parts = ip.split(".")
                            if (parts.size == 4) {
                                val prefix = parts[0] + "." + parts[1] + "." + parts[2]
                                prefixes.add(prefix)
                                broadcastTargets.add(prefix + ".255")
                            }
                            ia.broadcast?.hostAddress?.let { broadcastTargets.add(it) }
                        }
                    }
                }
            } catch (_: Exception) {}

            try {
                DatagramSocket().use { sock ->
                    sock.broadcast = true
                    sock.soTimeout = 350
                    val reqBytes = "PLAYON_DISCOVER_V1".toByteArray(Charsets.UTF_8)
                    for (target in broadcastTargets) {
                        try {
                            val inet = InetAddress.getByName(target)
                            sock.send(DatagramPacket(reqBytes, reqBytes.size, inet, 3001))
                        } catch (_: Exception) {}
                    }
                    val buf = ByteArray(4096)
                    val deadline = System.currentTimeMillis() + 950L
                    while (match == null && System.currentTimeMillis() < deadline) {
                        try {
                            val pkt = DatagramPacket(buf, buf.size)
                            sock.receive(pkt)
                            val txt = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                            match = parseDiscoveryJson(txt)
                        } catch (_: Exception) {
                            break
                        }
                    }
                }
            } catch (_: Exception) {}

            if (match == null && prefixes.isNotEmpty()) {
                val winner = AtomicReference<Pair<String?, String?>?>(null)
                val pool = Executors.newFixedThreadPool(44)
                for (prefix in prefixes) {
                    for (hostNum in 1..254) {
                        val ip = prefix + "." + hostNum
                        if (localIps.contains(ip)) continue
                        pool.submit {
                            if (winner.get() != null) return@submit
                            val res = fetchDiscoveryFromBase("http://" + ip + ":3000")
                            if (res != null) winner.compareAndSet(null, res)
                        }
                    }
                }
                pool.shutdown()
                try {
                    val waitEnd = System.currentTimeMillis() + 1600L
                    while (winner.get() == null && !pool.isTerminated && System.currentTimeMillis() < waitEnd) {
                        Thread.sleep(60)
                    }
                } catch (_: Exception) {}
                pool.shutdownNow()
                match = winner.get()
            }

            runOnUiThread {
                isDiscovering = false
                discoveryProgress.visibility = View.GONE
                val foundPrimary = match?.first
                if (!foundPrimary.isNullOrBlank()) {
                    saveAndLoadServer(foundPrimary, match?.second)
                } else if (!tryConnectFromClipboard()) {
                    statusLabel.text = "Serveur introuvable sur ce Wi-Fi. Touchez « Ouvrir PlayOn » sur la page QR ou entrez le lien ci-dessous."
                }
            }
        }.start()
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

    private fun isTrustedDownloadUrl(url: String): Boolean {
        val uri = try { Uri.parse(url) } catch (_: Exception) { return false }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (scheme == "https" && (host == "github.com" || host.endsWith(".githubusercontent.com"))) {
            return true
        }
        return (scheme == "http" || scheme == "https") && activeServerHost != null && host == activeServerHost
    }

    private fun openExternalUrl(url: String): Boolean {
        return try {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    inner class PlayOnNativeBridge {
        @JavascriptInterface
        fun isSupported(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String = "${RELEASE_VERSION}"

        @JavascriptInterface
        fun getPlatform(): String = "android"

        @JavascriptInterface
        fun openDownloadUrl(downloadUrl: String): Boolean {
            if (!isTrustedDownloadUrl(downloadUrl)) return false
            return openExternalUrl(downloadUrl)
        }

        @JavascriptInterface
        fun setFullscreen(enabled: Boolean) {
            runOnUiThread { applyImmersiveMode(enabled) }
        }
    }

    private fun ensureLightStatusIcons() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.insetsController?.setSystemBarsAppearance(
                0,
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            @Suppress("DEPRECATION")
            var flags = window.decorView.systemUiVisibility
            @Suppress("DEPRECATION")
            flags = flags and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = flags
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        handleBackNavigation()
    }
}
`;

      const buildGradle = `plugins {
    id("com.android.application")
}

android {
    namespace = "org.playon.client"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.playon.client"
        minSdk = 24
        targetSdk = 35
        versionCode = ${RELEASE_VERSION_CODE}
        versionName = "${RELEASE_VERSION}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isDebuggable = false
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
`;

      const githubWorkflow = `name: Build PlayOn Android Release APK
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
          gradle-version: 'current'
      - name: Build Release APK
        run: gradle assembleRelease
      - uses: actions/upload-artifact@v7
        with:
          name: PlayOn-v${RELEASE_VERSION}-Android.apk
          path: app/build/outputs/apk/release/*.apk
`;

      const buildScript = `#!/usr/bin/env bash
set -e
gradle assembleRelease || ./gradlew assembleRelease
echo "APK pret : app/build/outputs/apk/release/app-release-unsigned.apk"
`;

      const winInstallPs1 = `# PlayOn Android Mobile v${RELEASE_VERSION} — Compilation & Installation USB ADB (Windows)
$ErrorActionPreference = "Stop"
Write-Host "=== PlayOn Android Release v${RELEASE_VERSION} ===" -ForegroundColor Yellow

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

      const releaseNotes = `# PlayOn Mobile Android APK — Release v${RELEASE_VERSION}

## Nouveautes & correctifs v${RELEASE_VERSION}
- **Conformite Google Play Protect** : suppression de la permission \`REQUEST_INSTALL_PACKAGES\`, du \`ContentProvider\` APK interne et du code de telechargement APK embarque qui declenchaient l'alerte Play Protect ; les mises a jour deleguent proprement le telechargement au navigateur Android.
- **Lecture video & audio stabilisee** : suppression de la bascule prematuree sur \`videoWidth === 0\`, \`preload="auto"\`, balise \`<audio>\` dediee et secours CPU H.264/AAC fiable sans ecran noir ni perte de son.

## Compatibilite verifiee
- Android 7.0 a Android 15 (API 24–35, ARM64 / ARMv7 / x86_64)
- Compatible LAN HTTP (192.168.x.x) et HTTPS externe (tunnel cloudflared) avec bascule automatique
- Coffre hors-ligne chiffre Web Crypto / IndexedDB, upload de medias et mode plein ecran materiel
- Projet Gradle complet + workflow GitHub Actions pour produire \`PlayOn-v${RELEASE_VERSION}-Android.apk\`

## Deux methodes d'installation
1. **Installation instantanee sur mobile** : ouvrez votre lien PlayOn dans Chrome (Android) ou Safari (iPhone/iPad) et cliquez sur "Installer sur cet appareil".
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
          { name: `${root}/app/src/main/res/values/styles.xml`, content: stylesXml },
          { name: `${root}/app/src/main/res/values-v35/styles.xml`, content: stylesV35Xml },
          { name: `${root}/app/src/main/res/drawable/ic_launcher_foreground.xml`, content: launcherIconXml },
          { name: `${root}/app/src/main/res/xml/network_security_config.xml`, content: networkSecurityXml },
          { name: `${root}/app/src/main/java/org/playon/client/MainActivity.kt`, content: mainActivityKt },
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
        filename: `PlayOn-v${RELEASE_VERSION}-Android-Mobile-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'firestick': {
      const root = `PlayOn-v${RELEASE_VERSION}-FireStick-TV`;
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
rootProject.name = "PlayOnFireTV"
include(":app")
`;

      const rootBuildGradle = `plugins {
    id("com.android.application") version "9.1.0" apply false
}
`;

      const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
`;

      const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-9.9.3-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

      const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${safeServerName} TV</string>
</resources>
`;

      const tvBannerXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="320dp"
    android:height="180dp"
    android:viewportWidth="320"
    android:viewportHeight="180">
    <path android:fillColor="#0B0D12" android:pathData="M0,0h320v180h-320z" />
    <path android:fillColor="#12161F" android:pathData="M16,16h288v148h-288z" />
    <path android:pathData="M160,44v20M139,58a30,30 0,1 0,42,0" android:strokeWidth="9" android:strokeLineCap="round" android:fillColor="#00000000">
        <aapt:attr name="android:strokeColor">
            <gradient android:startX="160" android:startY="44" android:endX="160" android:endY="122" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="0.55" android:color="#FB923C" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:fillColor="#FB923C" android:pathData="M153,77L176,90L153,103Z" />
</vector>
`;

      const tvIconXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#0B0D12" android:pathData="M0,0h108v108h-108z" />
    <path android:pathData="M54,18v16M37,30a26,26 0,1 0,34,0" android:strokeWidth="8" android:strokeLineCap="round" android:fillColor="#00000000">
        <aapt:attr name="android:strokeColor">
            <gradient android:startX="54" android:startY="18" android:endX="54" android:endY="86" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="0.55" android:color="#FB923C" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:fillColor="#FB923C" android:pathData="M48,46L68,57L48,68Z" />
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
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />

    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.software.leanback" android:required="true" />

    <application
        android:allowBackup="false"
        android:banner="@drawable/tv_banner"
        android:icon="@drawable/ic_launcher_foreground"
        android:label="@string/app_name"
        android:networkSecurityConfig="@xml/network_security_config"
        android:hardwareAccelerated="true"
        android:theme="@android:style/Theme.DeviceDefault.NoActionBar.Fullscreen">
        <activity
            android:name=".TvMainActivity"
            android:exported="true"
            android:launchMode="singleTop"
            android:screenOrientation="landscape">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="playon" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

      const tvActivityKt = `package org.playon.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

class TvMainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var setupLayout: LinearLayout
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var urlInput: EditText
    private lateinit var discoveryProgress: ProgressBar
    private lateinit var statusLabel: TextView
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var backInvokedCallback: OnBackInvokedCallback? = null
    private var lastLoadedUrl: String? = null
    private val defaultTvEndpoint = "${tvUrl}"
    private val fallbackTvEndpoint = "${fallbackTvUrl}"
    private var triedFallback = false
    private var activeServerHost: String? = null
    private var isDiscovering = false
    private var hasAutoConnected = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#0B0D12"))

        webView = WebView(this)
        webView.setBackgroundColor(Color.parseColor("#0B0D12"))
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        setupLayout = buildTvSetupView()
        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            isClickable = true
            isFocusable = true
            visibility = View.GONE
        }
        root.addView(webView)
        root.addView(setupLayout)
        root.addView(fullscreenContainer)
        setContentView(root)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val cb = OnBackInvokedCallback { handleTvBackNavigation() }
            backInvokedCallback = cb
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                cb
            )
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
        CookieManager.getInstance().flush()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString PlayOnFireTV/${RELEASE_VERSION}"
        }
        webView.addJavascriptInterface(PlayOnNativeBridge(), "PlayOnNative")
        webView.setDownloadListener { url, _, _, _, _ ->
            if (url.isNullOrBlank()) return@setDownloadListener
            if (isTrustedDownloadUrl(url)) {
                openExternalUrl(url)
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.removeAllViews()
                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )

                val closePillBg = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dp(22).toFloat()
                    setColor(Color.parseColor("#CC090B10"))
                    setStroke(dp(1), Color.parseColor("#66FFFFFF"))
                }
                val nativeCloseBtn = Button(this@TvMainActivity).apply {
                    text = "✕  Fermer"
                    textSize = 13f
                    isAllCaps = false
                    isFocusable = true
                    setTextColor(Color.parseColor("#F4F5F7"))
                    background = closePillBg
                    setPadding(dp(18), dp(8), dp(18), dp(8))
                    setOnClickListener { exitCustomFullscreen() }
                }
                val closeParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    dp(42),
                    Gravity.TOP or Gravity.CENTER_HORIZONTAL
                ).apply {
                    topMargin = dp(28)
                }
                fullscreenContainer.addView(nativeCloseBtn, closeParams)
                nativeCloseBtn.bringToFront()

                webView.visibility = View.GONE
                fullscreenContainer.visibility = View.VISIBLE
            }

            override fun onHideCustomView() {
                exitCustomFullscreen()
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = request.origin?.host?.lowercase()
                if (activeServerHost == null || originHost != activeServerHost) {
                    runOnUiThread { request.deny() }
                    return
                }
                val allowed = request.resources.filter {
                    it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID
                }.toTypedArray()
                runOnUiThread {
                    if (allowed.isNotEmpty()) request.grant(allowed) else request.deny()
                }
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true
                if (scheme != "http" && scheme != "https") return true
                val host = uri.host?.lowercase() ?: ""
                val isServerHost = activeServerHost != null && host == activeServerHost
                val pathLower = uri.path?.lowercase() ?: ""
                val queryAssetLower = try { uri.getQueryParameter("name")?.lowercase() ?: "" } catch (_: Exception) { "" }
                val isDirectAsset =
                    pathLower.endsWith(".apk") ||
                    pathLower.endsWith(".exe") ||
                    pathLower.endsWith(".zip") ||
                    pathLower.endsWith(".dmg") ||
                    (pathLower.contains("/api/updates/download-asset") && queryAssetLower.isNotEmpty())
                if (isDirectAsset || (!isServerHost && host.isNotEmpty() && host != "localhost" && host != "127.0.0.1")) {
                    if (isTrustedDownloadUrl(uri.toString()) || !isServerHost) {
                        openExternalUrl(uri.toString())
                    }
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    handleTvConnectionFailureFallback()
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 502) {
                    handleTvConnectionFailureFallback()
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                runOnUiThread {
                    exitCustomFullscreen()
                    val reloadTarget = lastLoadedUrl
                    if (!reloadTarget.isNullOrBlank()) {
                        webView.reload()
                    } else {
                        webView.visibility = View.GONE
                        setupLayout.visibility = View.VISIBLE
                    }
                }
                return true
            }
        }

        if (handleTvDeepLink(intent)) {
            return
        }

        val prefs = getSharedPreferences("playon_tv_prefs", MODE_PRIVATE)
        val cachedVerCode = prefs.getInt("last_version_code", 0)
        if (cachedVerCode != ${RELEASE_VERSION_CODE}) {
            webView.clearCache(true)
            prefs.edit().putInt("last_version_code", ${RELEASE_VERSION_CODE}).apply()
        }
        val savedTvUrl = prefs.getString("tv_url", null)
        val rawTargetUrl = when {
            !savedTvUrl.isNullOrBlank() -> savedTvUrl
            !defaultTvEndpoint.contains("localhost") && !defaultTvEndpoint.contains("127.0.0.1") -> defaultTvEndpoint
            else -> null
        }
        val targetUrl = rawTargetUrl?.let { u ->
            if (u.contains("mode=tv")) u else u.trimEnd('/') + "/?mode=tv"
        }

        if (targetUrl != null) {
            hasAutoConnected = true
            setupLayout.visibility = View.GONE
            webView.visibility = View.VISIBLE
            loadTvUrl(targetUrl)
        } else {
            webView.visibility = View.GONE
            setupLayout.visibility = View.VISIBLE
            startTvAutoDiscovery()
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleTvDeepLink(intent)
    }

    private fun exitCustomFullscreen() {
        val hadCustom = customView != null || fullscreenContainer.visibility == View.VISIBLE
        if (!hadCustom) return
        fullscreenContainer.removeAllViews()
        fullscreenContainer.visibility = View.GONE
        webView.visibility = View.VISIBLE
        customView = null
        try {
            customViewCallback?.onCustomViewHidden()
        } catch (_: Exception) {
        }
        customViewCallback = null
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-native-fullscreen-exit'))", null)
    }

    private fun handleTvBackNavigation() {
        if (customView != null || fullscreenContainer.visibility == View.VISIBLE) {
            exitCustomFullscreen()
            return
        }
        if (setupLayout.visibility == View.VISIBLE) {
            finish()
            return
        }
        if (webView.visibility == View.VISIBLE) {
            webView.evaluateJavascript("(function(){ try { if (window.__playonHandleBack) return window.__playonHandleBack() ? '1' : '0'; } catch(e) {} return '0'; })()") { raw ->
                runOnUiThread {
                    val handled = raw != null && raw.contains("1")
                    if (!handled) {
                        if (webView.canGoBack()) webView.goBack() else finish()
                    }
                }
            }
        } else {
            finish()
        }
    }

    private fun loadTvUrl(url: String) {
        lastLoadedUrl = url
        val parsed = try { Uri.parse(url) } catch (_: Exception) { null }
        activeServerHost = parsed?.host?.lowercase()
        webView.loadUrl(url)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun buildTvSetupView(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090B10"))
            setPadding(dp(48), dp(32), dp(48), dp(32))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                minOf(resources.displayMetrics.widthPixels - dp(96), dp(620)),
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val title = TextView(this).apply {
            text = "PlayOn Fire TV / Android TV v${RELEASE_VERSION}"
            textSize = 24f
            setTextColor(Color.parseColor("#F4F5F7"))
            setPadding(0, 0, 0, dp(10))
        }

        val subtitle = TextView(this).apply {
            text = "Detection automatique sur votre reseau local (ou entrez l'adresse manuellement) :"
            textSize = 15f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, dp(12))
        }

        val statusRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(14))
        }
        discoveryProgress = ProgressBar(this).apply {
            isIndeterminate = true
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(dp(22), dp(22)).apply {
                rightMargin = dp(10)
            }
        }
        statusLabel = TextView(this).apply {
            text = ""
            textSize = 14f
            setTextColor(Color.parseColor("#FDBA74"))
        }
        statusRow.addView(discoveryProgress)
        statusRow.addView(statusLabel)

        urlInput = EditText(this).apply {
            hint = "http://192.168.1.50:3000"
            setText(getSharedPreferences("playon_tv_prefs", MODE_PRIVATE).getString("server_base", "") ?: "")
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            isFocusable = true
            setTextColor(Color.parseColor("#F4F5F7"))
            setHintTextColor(Color.parseColor("#6B7280"))
            setBackgroundColor(Color.parseColor("#11151E"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(16)
            }
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#1A2233" else "#11151E"))
            }
        }

        val connectBtn = Button(this).apply {
            text = "Lancer Mode TV"
            isFocusable = true
            setTextColor(Color.parseColor("#090B10"))
            setBackgroundColor(Color.parseColor("#FB923C"))
            setPadding(dp(24), dp(14), dp(24), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(12)
            }
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#FDE047" else "#FB923C"))
            }
            setOnClickListener {
                val raw = urlInput.text.toString().trim()
                val base = sanitizeTvBaseUrl(raw)
                val lanOpt = extractTvLanFromInput(raw)
                if (base != null) {
                    saveAndLoadTvServer(base, lanOpt)
                } else {
                    urlInput.error = "Adresse http:// ou https:// requise"
                }
            }
        }

        val scanBtn = Button(this).apply {
            text = "Rechercher automatiquement le serveur"
            isFocusable = true
            isAllCaps = false
            setTextColor(Color.parseColor("#F4F5F7"))
            setBackgroundColor(Color.parseColor("#171C28"))
            setPadding(dp(24), dp(12), dp(24), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#263044" else "#171C28"))
            }
            setOnClickListener {
                startTvAutoDiscovery()
            }
        }

        card.addView(title)
        card.addView(subtitle)
        card.addView(statusRow)
        card.addView(urlInput)
        card.addView(connectBtn)
        card.addView(scanBtn)
        layout.addView(card)
        return layout
    }

    private fun sanitizeTvBaseUrl(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        var candidate = raw.trim()
        try {
            val uri = Uri.parse(candidate)
            val srv = uri.getQueryParameter("server")
            if (!srv.isNullOrBlank() && (srv.startsWith("http://") || srv.startsWith("https://"))) {
                candidate = srv.trim()
            }
        } catch (_: Exception) {}
        if (!candidate.startsWith("http://") && !candidate.startsWith("https://")) return null
        val parsed = try { Uri.parse(candidate) } catch (_: Exception) { null }
        val scheme = parsed?.scheme?.lowercase()
        val auth = parsed?.authority
        return if (!scheme.isNullOrBlank() && !auth.isNullOrBlank()) {
            scheme + "://" + auth
        } else {
            candidate.substringBefore("?").trimEnd('/')
        }
    }

    private fun extractTvLanFromInput(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        return try {
            val uri = Uri.parse(raw.trim())
            val lan = uri.getQueryParameter("lan")
            if (!lan.isNullOrBlank()) sanitizeTvBaseUrl(lan) else null
        } catch (_: Exception) { null }
    }

    private fun saveAndLoadTvServer(primaryRaw: String, lanFallbackRaw: String?) {
        val base = sanitizeTvBaseUrl(primaryRaw) ?: return
        val cleanLan = sanitizeTvBaseUrl(lanFallbackRaw)
        val fullTvUrl = base + "/?mode=tv"
        val editor = getSharedPreferences("playon_tv_prefs", MODE_PRIVATE).edit()
        editor.putString("server_base", base)
        editor.putString("tv_url", fullTvUrl)
        if (!cleanLan.isNullOrBlank() && cleanLan != base) {
            editor.putString("fallback_tv_url", cleanLan + "/?mode=tv")
        }
        editor.apply()
        hasAutoConnected = true
        triedFallback = false
        urlInput.setText(base)
        setupLayout.visibility = View.GONE
        webView.visibility = View.VISIBLE
        loadTvUrl(fullTvUrl)
    }

    private fun handleTvDeepLink(incomingIntent: Intent?): Boolean {
        val data = incomingIntent?.data ?: return false
        val srv = sanitizeTvBaseUrl(data.toString()) ?: return false
        val lan = extractTvLanFromInput(data.toString())
        saveAndLoadTvServer(srv, lan)
        return true
    }

    private fun handleTvConnectionFailureFallback() {
        val prefs = getSharedPreferences("playon_tv_prefs", MODE_PRIVATE)
        val savedFallback = prefs.getString("fallback_tv_url", null)
        val candidate = when {
            !savedFallback.isNullOrBlank() && !savedFallback.contains("localhost") -> savedFallback
            fallbackTvEndpoint != defaultTvEndpoint && !fallbackTvEndpoint.contains("localhost") -> fallbackTvEndpoint
            else -> null
        }
        if (!triedFallback && candidate != null && candidate != lastLoadedUrl) {
            triedFallback = true
            loadTvUrl(candidate)
        } else {
            runOnUiThread {
                webView.visibility = View.GONE
                setupLayout.visibility = View.VISIBLE
                if (!hasAutoConnected) startTvAutoDiscovery()
            }
        }
    }

    private fun parseTvDiscoveryJson(body: String): Pair<String?, String?>? {
        return try {
            val obj = JSONObject(body)
            if (!"PlayOn".equals(obj.optString("app"), ignoreCase = true)) return null
            val lan = sanitizeTvBaseUrl(obj.optString("lanUrl"))
            val pref = sanitizeTvBaseUrl(obj.optString("preferredUrl"))
            val ext = sanitizeTvBaseUrl(obj.optString("externalUrl"))
            val best = lan ?: pref ?: ext ?: return null
            Pair(best, pref ?: ext)
        } catch (_: Exception) {
            null
        }
    }

    private fun fetchTvDiscoveryFromBase(baseUrl: String): Pair<String?, String?>? {
        var conn: HttpURLConnection? = null
        return try {
            val u = URL(baseUrl.trimEnd('/') + "/api/discovery")
            conn = (u.openConnection() as HttpURLConnection).apply {
                connectTimeout = 360
                readTimeout = 450
                requestMethod = "GET"
            }
            if (conn.responseCode == 200) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                parseTvDiscoveryJson(body)
            } else null
        } catch (_: Exception) {
            null
        } finally {
            try { conn?.disconnect() } catch (_: Exception) {}
        }
    }

    private fun startTvAutoDiscovery() {
        if (isDiscovering) return
        isDiscovering = true
        runOnUiThread {
            discoveryProgress.visibility = View.VISIBLE
            statusLabel.text = "Recherche automatique du serveur PlayOn sur le reseau..."
        }
        Thread {
            var match: Pair<String?, String?>? = null
            val localIps = mutableListOf<String>()
            val broadcastTargets = linkedSetOf("255.255.255.255")
            val prefixes = linkedSetOf<String>()
            try {
                val ifaces = NetworkInterface.getNetworkInterfaces()
                while (ifaces != null && ifaces.hasMoreElements()) {
                    val ni = ifaces.nextElement()
                    if (!ni.isUp || ni.isLoopback) continue
                    for (ia in ni.interfaceAddresses) {
                        val addr = ia.address
                        if (addr is Inet4Address && !addr.isLoopbackAddress && !addr.isLinkLocalAddress) {
                            val ip = addr.hostAddress ?: continue
                            localIps.add(ip)
                            val parts = ip.split(".")
                            if (parts.size == 4) {
                                val prefix = parts[0] + "." + parts[1] + "." + parts[2]
                                prefixes.add(prefix)
                                broadcastTargets.add(prefix + ".255")
                            }
                            ia.broadcast?.hostAddress?.let { broadcastTargets.add(it) }
                        }
                    }
                }
            } catch (_: Exception) {}

            try {
                DatagramSocket().use { sock ->
                    sock.broadcast = true
                    sock.soTimeout = 350
                    val reqBytes = "PLAYON_DISCOVER_V1".toByteArray(Charsets.UTF_8)
                    for (target in broadcastTargets) {
                        try {
                            val inet = InetAddress.getByName(target)
                            sock.send(DatagramPacket(reqBytes, reqBytes.size, inet, 3001))
                        } catch (_: Exception) {}
                    }
                    val buf = ByteArray(4096)
                    val deadline = System.currentTimeMillis() + 950L
                    while (match == null && System.currentTimeMillis() < deadline) {
                        try {
                            val pkt = DatagramPacket(buf, buf.size)
                            sock.receive(pkt)
                            val txt = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                            match = parseTvDiscoveryJson(txt)
                        } catch (_: Exception) {
                            break
                        }
                    }
                }
            } catch (_: Exception) {}

            if (match == null && prefixes.isNotEmpty()) {
                val winner = AtomicReference<Pair<String?, String?>?>(null)
                val pool = Executors.newFixedThreadPool(44)
                for (prefix in prefixes) {
                    for (hostNum in 1..254) {
                        val ip = prefix + "." + hostNum
                        if (localIps.contains(ip)) continue
                        pool.submit {
                            if (winner.get() != null) return@submit
                            val res = fetchTvDiscoveryFromBase("http://" + ip + ":3000")
                            if (res != null) winner.compareAndSet(null, res)
                        }
                    }
                }
                pool.shutdown()
                try {
                    val waitEnd = System.currentTimeMillis() + 1600L
                    while (winner.get() == null && !pool.isTerminated && System.currentTimeMillis() < waitEnd) {
                        Thread.sleep(60)
                    }
                } catch (_: Exception) {}
                pool.shutdownNow()
                match = winner.get()
            }

            runOnUiThread {
                isDiscovering = false
                discoveryProgress.visibility = View.GONE
                val foundPrimary = match?.first
                if (!foundPrimary.isNullOrBlank()) {
                    saveAndLoadTvServer(foundPrimary, match?.second)
                } else {
                    statusLabel.text = "Serveur introuvable automatiquement. Entrez l'adresse http://192.168.x.x:3000 ci-dessous."
                }
            }
        }.start()
    }

    private fun isTrustedDownloadUrl(url: String): Boolean {
        val uri = try { Uri.parse(url) } catch (_: Exception) { return false }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (scheme == "https" && (host == "github.com" || host.endsWith(".githubusercontent.com"))) {
            return true
        }
        return (scheme == "http" || scheme == "https") && activeServerHost != null && host == activeServerHost
    }

    private fun openExternalUrl(url: String): Boolean {
        return try {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    inner class PlayOnNativeBridge {
        @JavascriptInterface
        fun isSupported(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String = "${RELEASE_VERSION}"

        @JavascriptInterface
        fun getPlatform(): String = "firetv"

        @JavascriptInterface
        fun openDownloadUrl(downloadUrl: String): Boolean {
            if (!isTrustedDownloadUrl(downloadUrl)) return false
            return openExternalUrl(downloadUrl)
        }

        @JavascriptInterface
        fun setFullscreen(enabled: Boolean) {
            // Fire TV window is already fullscreen
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback?.let {
                try { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) } catch (_: Exception) {}
            }
        }
        super.onDestroy()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_BACK -> {
                    handleTvBackNavigation()
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                KeyEvent.KEYCODE_MEDIA_PLAY,
                KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-tv-toggle'))", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_STOP -> {
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-tv-stop'))", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-tv-seek', {detail: 15}))", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-tv-seek', {detail: -15}))", null)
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
}

android {
    namespace = "org.playon.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.playon.tv"
        minSdk = 24
        targetSdk = 35
        versionCode = ${RELEASE_VERSION_CODE}
        versionName = "${RELEASE_VERSION}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isDebuggable = false
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
`;

      const githubWorkflow = `name: Build PlayOn Fire TV Release APK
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
          gradle-version: 'current'
      - name: Build Fire TV APK
        run: gradle assembleRelease
      - uses: actions/upload-artifact@v7
        with:
          name: PlayOn-v${RELEASE_VERSION}-FireTV.apk
          path: app/build/outputs/apk/release/*.apk
`;

      const adbSh = `#!/usr/bin/env bash
set -e
FIRESTICK_IP="\${1:-192.168.1.50}"
APK_PATH="\${2:-./app/build/outputs/apk/release/app-release-unsigned.apk}"
adb connect "$FIRESTICK_IP:5555"
adb install -r "$APK_PATH"
adb shell monkey -p org.playon.tv -c android.intent.category.LEANBACK_LAUNCHER 1
`;

      const adbWinPs1 = `# PlayOn Fire TV Stick v${RELEASE_VERSION} — Sideload Sans Fil depuis Windows
$ErrorActionPreference = "Stop"
$FireStickIp = Read-Host "Entrez l'IP de votre Amazon Fire TV Stick (ex: 192.168.1.50)"
$ApkPath = Read-Host "Chemin vers PlayOn-FireTV.apk (laissez vide pour app/build/outputs/apk/release/*.apk)"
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
  adb shell monkey -p org.playon.tv -c android.intent.category.LEANBACK_LAUNCHER 1
  Write-Host "[OK] PlayOn TV installe et lance sur votre Firestick !" -ForegroundColor Green
} else {
  Write-Host "Ouverture directe de PlayOn TV dans Amazon Silk sur votre Firestick..." -ForegroundColor Cyan
  adb shell am start -a android.intent.action.VIEW -d "${tvUrl}"
}
`;

      const releaseNotes = `# PlayOn Amazon Fire TV Stick & Android TV — Release v${RELEASE_VERSION}

## Nouveautes & correctifs v${RELEASE_VERSION}
- **Conformite Google Play Protect / Fire OS** : suppression de \`REQUEST_INSTALL_PACKAGES\`, du \`ContentProvider\` APK et du code d'installation embarque ; les mises a jour deleguent le telechargement au navigateur systeme.
- **Lecture TV sans ecran noir ni perte de son** : suppression de la bascule prematuree sur \`videoWidth === 0\`, \`preload="auto"\` et secours CPU H.264/AAC fiable sur lecteur TV.

## Compatibilite verifiee
- Fire OS 6 / 7 / 8 (Fire TV Stick Lite, 4K, 4K Max, Fire TV Cube) & Android TV / Google TV
- Interface 10 pieds \`/?mode=tv\` pilotable a la telecommande D-pad, Play/Pause, Avance/Retour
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
          { name: `${root}/app/src/main/res/drawable/ic_launcher_foreground.xml`, content: tvIconXml },
          { name: `${root}/app/src/main/res/xml/network_security_config.xml`, content: networkSecurityXml },
          { name: `${root}/app/src/main/java/org/playon/tv/TvMainActivity.kt`, content: tvActivityKt },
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
        filename: `PlayOn-v${RELEASE_VERSION}-FireStick-TV-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'google-cast': {
      const root = `PlayOn-v${RELEASE_VERSION}-Google-Cast`;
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

      const releaseNotes = `# PlayOn Recepteur Google Cast CAF v3 — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Google Chromecast (3e gen, Ultra, Chromecast avec Google TV), Google TV Streamer & Nest Hub
- Recepteur CAF v3 deja heberge directement par votre serveur sur : \`${receiverEndpoint}\`
- Compatible lecture HTTP 206 Byte-Range, tickets temporaires de lecture et couplage code TV 6 chiffres

## Utilisation
1. Ouvrez PlayOn dans Chrome / Edge sur Windows ou Android.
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
        filename: `PlayOn-v${RELEASE_VERSION}-Google-Cast-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'docker-server':
    default: {
      const root = `PlayOn-v${RELEASE_VERSION}-External-Access`;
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

      const cloudflaredYaml = `tunnel: playon-home
url: http://127.0.0.1:3000
no-autoupdate: true
`;

      const releaseNotes = `# PlayOn Kit Acces Externe — Release v${RELEASE_VERSION}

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
        filename: `PlayOn-v${RELEASE_VERSION}-External-Access-Release.zip`,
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
      minRequirements: 'Windows 10 (1904+) / 11 · Node.js 22+ · FFmpeg',
      installFormat: 'PlayOn-Host-Admin.exe + Setup .EXE (.iss)',
      compatibilityNotes: [
        'App 1 Hote Admin uniquement (/?mode=host) : dossiers, comptes, transcodage',
        'Transcodage CPU/GPU (H.265, H.264, MKV, AVI, FLAC Lossless, AAC, AC3)',
        'Tunnel HTTPS TLS 1.3 automatique sans Tailscale ni WireGuard',
      ],
    },
    {
      target: 'windows',
      minRequirements: 'Windows 10 / 11 (x64 & ARM64)',
      installFormat: 'PlayOn-Player.exe + Setup .EXE (.iss)',
      compatibilityNotes: [
        'App 2 Lecteur Distant (/?mode=client) : Series, Films & Musique a distance',
        'Connexion HTTPS directe sans Tailscale / WireGuard + choix qualite 720p-4K',
        'Coffre hors-ligne chiffre AES-256-GCM integre',
      ],
    },
    {
      target: 'apple-macos',
      minRequirements: 'macOS 12+ (iMac, MacBook Apple Silicon M1–M4 & Intel)',
      installFormat: `PlayOn-v${RELEASE_VERSION}-macOS-Player.dmg + Install-PlayOn-Mac.command`,
      compatibilityNotes: [
        'Application native macOS WebKit sombre avec AirPlay & Picture-in-Picture',
        'Pre-configuree pour votre serveur LAN ou HTTPS distant sans VPN',
        'Menu Barre Mac pour changer d’adresse serveur a tout moment',
      ],
    },
    {
      target: 'apple-ios',
      minRequirements: 'iPhone & iPad (iOS 15+ / iPadOS 15+)',
      installFormat: 'Profil Apple (.mobileconfig) + Safari PWA + Projet SwiftUI Xcode',
      compatibilityNotes: [
        'Installation plein ecran sans App Store via profil .mobileconfig ou Safari',
        'Compatible AirPlay, Picture-in-Picture et lecture audio en arriere-plan',
        'Inclut le projet source SwiftUI (PlayOnIOSApp.swift) pour Xcode',
      ],
    },
    {
      target: 'android-apk',
      minRequirements: 'Android 7.0+ (API 24–35) · iOS Safari PWA',
      installFormat: `PlayOn-v${RELEASE_VERSION}-Android-Mobile.apk + Projet Gradle`,
      compatibilityNotes: [
        'Interface mobile type Plex (/?mode=client) avec carrousels & barre basse',
        'Connexion HTTPS distante securisee sans VPN + lecture 720p/1080p/2K/4K/Lossless',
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
      minRequirements: 'Windows / Linux · Reverse proxy HTTPS sans VPN',
      installFormat: 'Config Cloudflared YAML & Caddy zero-log',
      compatibilityNotes: [
        'Acces externe HTTPS sans Tailscale / WireGuard ni port routeur',
        'Zero journaux d’acces (log discard) + en-tetes stricts',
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
