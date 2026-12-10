import 'dotenv/config';
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  buildAppleMobileConfig,
  buildCastReceiverHtml,
  buildClientPackage,
  buildReleaseManifest,
  RELEASE_VERSION,
} from './server/packages.ts';
import {
  cacheImageToCoversDir,
  extractExplicitYearFromText,
  parseMediaFilename,
  parseMediaFromPath,
  searchMetadataCandidates,
  type MetadataCandidate,
} from './server/metadataLookup.ts';
import {
  AUDIO_EXTS,
  DEFAULT_TRANSCODE_SETTINGS,
  MEDIA_EXTS,
  VIDEO_EXTS,
  detectTranscodeCapabilities,
  getFfmpegBinaryPath,
  needsBrowserTranscode,
  probeMediaFileAsync,
  serveHlsSegment,
  startOrServeHlsPlaylist,
  streamTranscodedMedia,
  type ClientStreamCapabilities,
} from './server/transcoder.ts';
import {
  ALL_VIDEO_QUALITY_IDS,
  deriveMaxQualityFromAllowed,
  isVideoTranscodeQuality,
  resolveEffectiveVideoQuality,
} from './src/utils/transcodePresets.ts';
import type {
  AdminDashboardStats,
  AdminHistoryEntry,
  AdminPlayOnUserOverview,
  AdminRamStats,
  AdminStorageDirectory,
  AdminStorageDisk,
  AuthState,
  BandwidthSample,
  CastSessionState,
  ClientPermissions,
  ClientTarget,
  ConnectedUserSummary,
  DeviceType,
  FamilyProfile,
  HostFolderEntry,
  HostInviteCode,
  LivePlaybackSession,
  MediaCategory,
  MediaItem,
  MediaKind,
  NetworkStatus,
  PrivacyConfig,
  PrivacyVisibility,
  PublicUser,
  TranscodeAudioCodec,
  TranscodeAudioLayout,
  TranscodeBitDepth,
  TranscodeHardwareMode,
  TranscodeQuality,
  TranscodeSettings,
  TranscodeVideoCodec,
  TunnelStatus,
  UpdateAssetInfo,
  UpdateStatus,
  AdminWatchPartyRoom,
  UserDeviceInfo,
  UserPlayerPreferences,
  UserRole,
  WatchPartyHistoryEntry,
  WatchPartyState,
  WatchProgressEntry,
  WatchlistEntry,
} from './src/types/media.ts';
import {
  extractDirectoryMediaContext,
  formatGenreLabel,
} from './src/utils/mediaOrganization.ts';

const cliPortArg = (() => {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const parsed = Number(process.argv[idx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
})();
const PORT = cliPortArg ?? Number(process.env.PLAYON_PORT || 3000);
const APP_ROOT = (() => {
  if (process.env.PLAYON_HOST_APP_DIR && fs.existsSync(process.env.PLAYON_HOST_APP_DIR)) {
    return path.resolve(process.env.PLAYON_HOST_APP_DIR);
  }
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    if (
      fs.existsSync(path.join(dir, 'package.json')) ||
      fs.existsSync(path.join(dir, 'dist', 'index.html'))
    ) {
      return dir;
    }
  } catch {
    // Fallback to cwd
  }
  return process.cwd();
})();

function isDirWritable(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

const STORAGE_ROOT = (() => {
  if (process.env.PLAYON_STORAGE_DIR) {
    return path.resolve(process.env.PLAYON_STORAGE_DIR);
  }
  const localStorageDir = path.resolve(APP_ROOT, 'media_storage');
  if (isDirWritable(localStorageDir)) {
    return localStorageDir;
  }
  const fallbackBase =
    process.env.LOCALAPPDATA || path.join(os.homedir(), '.playon');
  return path.resolve(fallbackBase, 'PlayOnHostAdmin', 'media_storage');
})();

const SAMPLES_DIR = path.resolve(STORAGE_ROOT, 'samples');
const UPLOADS_DIR = path.resolve(STORAGE_ROOT, 'uploads');
const COVERS_DIR = path.resolve(STORAGE_ROOT, 'covers');
const COVERS_THUMBS_DIR = path.resolve(COVERS_DIR, '.thumbs');
const TRAILERS_DIR = path.resolve(STORAGE_ROOT, 'trailers');
const CATALOG_PATH = path.resolve(STORAGE_ROOT, 'catalog.json');
const SETTINGS_PATH = path.resolve(STORAGE_ROOT, 'settings.json');
const FOLDERS_PATH = path.resolve(STORAGE_ROOT, 'host-folders.json');
const USERS_PATH = path.resolve(STORAGE_ROOT, 'users.json');
const FAMILY_PROFILES_PATH = path.resolve(STORAGE_ROOT, 'family-profiles.json');
const PROGRESS_PATH = path.resolve(STORAGE_ROOT, 'progress.json');
const WATCHLIST_PATH = path.resolve(STORAGE_ROOT, 'watchlist.json');
const PLAYER_PREFS_PATH = path.resolve(STORAGE_ROOT, 'player-preferences.json');
const INVITES_PATH = path.resolve(STORAGE_ROOT, 'host-invites.json');
const DEVICES_PATH = path.resolve(STORAGE_ROOT, 'user-devices.json');
const WATCH_STATS_PATH = path.resolve(STORAGE_ROOT, 'watch-stats.json');
const WATCH_PARTY_HISTORY_PATH = path.resolve(STORAGE_ROOT, 'watch-party-history.json');

fs.mkdirSync(SAMPLES_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(COVERS_DIR, { recursive: true });
fs.mkdirSync(COVERS_THUMBS_DIR, { recursive: true });
fs.mkdirSync(TRAILERS_DIR, { recursive: true });

const COVER_THUMB_WIDTHS = [240, 360, 480, 720, 960] as const;
const knownThumbFiles = new Set<string>();
const inFlightThumbJobs = new Map<string, Promise<string | null>>();
let activeThumbWorkers = 0;
const MAX_CONCURRENT_THUMB_WORKERS = 6;
const thumbWaitQueue: Array<() => void> = [];

function pickCoverThumbBucket(requestedWidth: number): number | null {
  if (!Number.isFinite(requestedWidth) || requestedWidth <= 0) return null;
  for (const w of COVER_THUMB_WIDTHS) {
    if (requestedWidth <= w) return w;
  }
  return COVER_THUMB_WIDTHS[COVER_THUMB_WIDTHS.length - 1];
}

async function acquireThumbSlot(): Promise<void> {
  if (activeThumbWorkers < MAX_CONCURRENT_THUMB_WORKERS) {
    activeThumbWorkers += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    thumbWaitQueue.push(() => {
      activeThumbWorkers += 1;
      resolve();
    });
  });
}

function releaseThumbSlot(): void {
  activeThumbWorkers = Math.max(0, activeThumbWorkers - 1);
  const next = thumbWaitQueue.shift();
  if (next) next();
}

async function getOrCreateCoverThumbnail(
  filename: string,
  srcPath: string,
  requestedWidth: number
): Promise<string | null> {
  const bucket = pickCoverThumbBucket(requestedWidth);
  if (!bucket) return null;
  const thumbName = `${filename}.w${bucket}.jpg`;
  const thumbPath = path.resolve(COVERS_THUMBS_DIR, thumbName);
  if (!thumbPath.startsWith(COVERS_THUMBS_DIR + path.sep)) return null;

  if (knownThumbFiles.has(thumbName) || fs.existsSync(thumbPath)) {
    knownThumbFiles.add(thumbName);
    return thumbPath;
  }

  const srcStat = fs.statSync(srcPath);
  if (srcStat.size <= 45 * 1024 && bucket >= 360) {
    // Already tiny image; serve original directly
    return null;
  }

  const existing = inFlightThumbJobs.get(thumbName);
  if (existing) return existing;

  const ffmpegBin = getFfmpegBinaryPath();
  if (!ffmpegBin) return null;

  const job = (async () => {
    await acquireThumbSlot();
    try {
      if (fs.existsSync(thumbPath)) {
        knownThumbFiles.add(thumbName);
        return thumbPath;
      }
      const tmpThumb = `${thumbPath}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}.jpg`;
      await new Promise<void>((resolve, reject) => {
        execFile(
          ffmpegBin,
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-i',
            srcPath,
            '-vf',
            `scale='min(${bucket},iw)':-2`,
            '-q:v',
            '4',
            '-frames:v',
            '1',
            tmpThumb,
          ],
          { timeout: 5000, windowsHide: true },
          (err) => {
            if (err) reject(err);
            else resolve();
          }
        );
      });
      if (fs.existsSync(tmpThumb)) {
        const tmpStat = fs.statSync(tmpThumb);
        if (tmpStat.size > 0) {
          fs.renameSync(tmpThumb, thumbPath);
          knownThumbFiles.add(thumbName);
          return thumbPath;
        }
        try {
          fs.unlinkSync(tmpThumb);
        } catch {
          // Ignore
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      releaseThumbSlot();
      inFlightThumbJobs.delete(thumbName);
    }
  })();

  inFlightThumbJobs.set(thumbName, job);
  return job;
}

function isPrivateOrUnsafeIp(ipRaw: string): boolean {
  const ip = ipRaw.replace(/^\[|\]$/g, '').toLowerCase();
  if (!ip) return true;
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const mappedV4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (net.isIPv4(mappedV4)) {
    const parts = mappedV4.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    ) {
      return true;
    }
    return false;
  }
  return !net.isIPv6(ip);
}

async function validateSafeExternalImageUrl(rawUrl: string): Promise<URL | null> {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    if (net.isIP(host)) {
      return isPrivateOrUnsafeIp(host) ? null : parsed;
    }
    const resolved = await dns.lookup(host, { all: true }).catch(() => []);
    if (!resolved.length || resolved.some((entry) => isPrivateOrUnsafeIp(entry.address))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function getOrCreateExternalCoverThumbnail(
  rawUrl: string,
  requestedWidth: number
): Promise<{ filePath: string; contentType: string } | null> {
  const bucket = pickCoverThumbBucket(requestedWidth) || 360;
  const urlHash = crypto.createHash('sha1').update(rawUrl).digest('hex').slice(0, 24);
  const thumbName = `ext-${urlHash}.w${bucket}.jpg`;
  const thumbPath = path.resolve(COVERS_THUMBS_DIR, thumbName);
  if (!thumbPath.startsWith(COVERS_THUMBS_DIR + path.sep)) return null;

  if (knownThumbFiles.has(thumbName) || fs.existsSync(thumbPath)) {
    knownThumbFiles.add(thumbName);
    return { filePath: thumbPath, contentType: 'image/jpeg' };
  }

  const rawCachePath = path.resolve(COVERS_THUMBS_DIR, `ext-${urlHash}.raw`);
  if (!rawCachePath.startsWith(COVERS_THUMBS_DIR + path.sep)) return null;

  const existing = inFlightThumbJobs.get(thumbName);
  if (existing) {
    const waited = await existing;
    return waited ? { filePath: waited, contentType: 'image/jpeg' } : null;
  }

  const job = (async () => {
    try {
      const safeUrl = await validateSafeExternalImageUrl(rawUrl);
      if (!safeUrl) return null;

      if (!fs.existsSync(rawCachePath)) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const upstream = await fetch(safeUrl.toString(), {
            signal: controller.signal,
            redirect: 'manual',
            headers: {
              Accept: 'image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8',
              'User-Agent': 'PlayOnMediaCoverCache/1.0',
            },
          });
          if (!upstream.ok) return null;
          const ct = (upstream.headers.get('content-type') || '').toLowerCase();
          if (!ct.startsWith('image/')) return null;
          const contentLen = Number(upstream.headers.get('content-length') || 0);
          if (Number.isFinite(contentLen) && contentLen > 12 * 1024 * 1024) return null;
          const buf = Buffer.from(await upstream.arrayBuffer());
          if (buf.length === 0 || buf.length > 12 * 1024 * 1024) return null;
          const tmpRaw = `${rawCachePath}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
          fs.writeFileSync(tmpRaw, buf);
          fs.renameSync(tmpRaw, rawCachePath);
        } finally {
          clearTimeout(timer);
        }
      }

      const generated = await getOrCreateCoverThumbnail(`ext-${urlHash}`, rawCachePath, bucket);
      return generated || rawCachePath;
    } catch {
      return null;
    } finally {
      inFlightThumbJobs.delete(thumbName);
    }
  })();

  inFlightThumbJobs.set(thumbName, job);
  const finalPath = await job;
  if (!finalPath || !fs.existsSync(finalPath)) return null;
  return { filePath: finalPath, contentType: finalPath.endsWith('.jpg') ? 'image/jpeg' : 'image/webp' };
}

let coverPrewarmActive = false;
async function prewarmCoverThumbnails(): Promise<void> {
  if (coverPrewarmActive) return;
  coverPrewarmActive = true;
  try {
    const catalog = readCatalog();
    const seen = new Set<string>();
    const localFiles: Array<{ filename: string; fullPath: string }> = [];

    for (const item of catalog) {
      for (const candidateUrl of [item.posterUrl, item.backdropUrl]) {
        if (!candidateUrl || !candidateUrl.startsWith('/api/covers/')) continue;
        const filename = candidateUrl.slice('/api/covers/'.length).split('?')[0];
        if (!/^[a-zA-Z0-9_.-]+$/.test(filename) || seen.has(filename)) continue;
        seen.add(filename);
        const fullPath = path.resolve(COVERS_DIR, filename);
        if (!fullPath.startsWith(COVERS_DIR + path.sep) || !fs.existsSync(fullPath)) continue;
        const thumb360 = `${filename}.w360.jpg`;
        if (!knownThumbFiles.has(thumb360) && !fs.existsSync(path.resolve(COVERS_THUMBS_DIR, thumb360))) {
          localFiles.push({ filename, fullPath });
        } else {
          knownThumbFiles.add(thumb360);
        }
      }
    }

    const batch = localFiles.slice(0, 120);
    for (let i = 0; i < batch.length; i += 4) {
      await Promise.all(
        batch.slice(i, i + 4).map((entry) => getOrCreateCoverThumbnail(entry.filename, entry.fullPath, 360))
      );
    }
  } catch {
    // Non-fatal prewarm error
  } finally {
    coverPrewarmActive = false;
  }
}

let catalogRevision = Date.now();

function bumpCatalogRevision(): number {
  catalogRevision = Math.max(catalogRevision + 1, Date.now());
  return catalogRevision;
}

const SESSION_SIGNING_KEY = (() => {
  const fromEnv =
    process.env.PLAYON_SESSION_SECRET || process.env.LIBRESTREAM_SESSION_SECRET;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const secretPath = path.resolve(STORAGE_ROOT, '.session-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
})();

const ALLOWED_CATEGORIES: MediaCategory[] = [
  'Film',
  'Séries',
  'Musique',
  'Documentaire',
  'Animation',
  'Podcast',
  'Personnel',
];

function detectHostOs(): 'windows' | 'linux' | 'macos' {
  const hostOs = process.env.PLAYON_HOST_OS || process.env.LIBRESTREAM_HOST_OS;
  if (hostOs === 'windows' || process.platform === 'win32') {
    return 'windows';
  }
  if (process.platform === 'darwin') return 'macos';
  return 'windows';
}

interface StaticRamHardwareInfo {
  ddrType: string | null;
  speedMhz: number | null;
  moduleCount: number | null;
  installedBytes: number | null;
  moduleSizeSummary: string | null;
}

const SMBIOS_DDR_TYPE_MAP: Record<number, string> = {
  20: 'DDR',
  21: 'DDR2',
  22: 'DDR2 FB-DIMM',
  24: 'DDR3',
  26: 'DDR4',
  27: 'LPDDR',
  28: 'LPDDR2',
  29: 'LPDDR3',
  30: 'LPDDR4',
  34: 'DDR5',
  35: 'LPDDR5',
};

let cachedRamHardwareInfo: StaticRamHardwareInfo | null = null;
let ramHardwareProbePromise: Promise<StaticRamHardwareInfo> | null = null;

function formatModuleSizesSummary(capacitiesBytes: number[]): string | null {
  const valid = capacitiesBytes.filter((b) => Number.isFinite(b) && b > 0);
  if (valid.length === 0) return null;
  const toGbLabel = (bytes: number): string => {
    const gb = bytes / (1024 ** 3);
    if (Math.abs(gb - Math.round(gb)) < 0.08) {
      return `${Math.round(gb)} Go`;
    }
    return `${gb.toFixed(1)} Go`;
  };
  const labels = valid.map(toGbLabel);
  const allEqual = labels.every((lbl) => lbl === labels[0]);
  if (allEqual) {
    return labels.length > 1 ? `${labels.length} × ${labels[0]}` : labels[0];
  }
  return labels.join(' + ');
}

function execFileText(cmd: string, args: string[], timeoutMs = 3500): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        cmd,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(null);
            return;
          }
          resolve(String(stdout).trim());
        }
      );
    } catch {
      resolve(null);
    }
  });
}

async function detectStaticRamHardwareInfo(): Promise<StaticRamHardwareInfo> {
  const empty: StaticRamHardwareInfo = {
    ddrType: null,
    speedMhz: null,
    moduleCount: null,
    installedBytes: null,
    moduleSizeSummary: null,
  };

  if (process.platform === 'win32') {
    const psOut = await execFileText('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,ConfiguredClockSpeed,Speed,SMBIOSMemoryType,MemoryType | ConvertTo-Json -Compress',
    ]);
    if (psOut) {
      try {
        const parsed = JSON.parse(psOut) as
          | Record<string, unknown>
          | Array<Record<string, unknown>>;
        const modules = Array.isArray(parsed) ? parsed : [parsed];
        const capacities: number[] = [];
        let bestSpeed: number | null = null;
        let detectedDdr: string | null = null;

        for (const mod of modules) {
          if (!mod || typeof mod !== 'object') continue;
          const cap = Number(mod.Capacity);
          if (Number.isFinite(cap) && cap > 0) capacities.push(cap);

          const cfgSpeed = Number(mod.ConfiguredClockSpeed);
          const ratedSpeed = Number(mod.Speed);
          const spd =
            Number.isFinite(cfgSpeed) && cfgSpeed > 0
              ? cfgSpeed
              : Number.isFinite(ratedSpeed) && ratedSpeed > 0
                ? ratedSpeed
                : 0;
          if (spd > 0 && (bestSpeed === null || spd > bestSpeed)) {
            bestSpeed = Math.round(spd);
          }

          if (!detectedDdr) {
            const smbiosCode = Number(mod.SMBIOSMemoryType);
            const memTypeCode = Number(mod.MemoryType);
            detectedDdr =
              SMBIOS_DDR_TYPE_MAP[smbiosCode] || SMBIOS_DDR_TYPE_MAP[memTypeCode] || null;
          }
        }

        const installedBytes =
          capacities.length > 0 ? capacities.reduce((sum, v) => sum + v, 0) : null;
        return {
          ddrType: detectedDdr,
          speedMhz: bestSpeed,
          moduleCount: capacities.length > 0 ? capacities.length : null,
          installedBytes,
          moduleSizeSummary: formatModuleSizesSummary(capacities),
        };
      } catch {
        // Fallback below
      }
    }
    return empty;
  }

  if (process.platform === 'darwin') {
    const macOut = await execFileText('system_profiler', ['SPMemoryDataType', '-json']);
    if (macOut) {
      try {
        const parsed = JSON.parse(macOut) as {
          SPMemoryDataType?: Array<{
            dimm_speed?: string;
            dimm_type?: string;
            SPMemoryDataType?: Array<Record<string, unknown>>;
            _items?: Array<Record<string, unknown>>;
          }>;
        };
        const items = parsed.SPMemoryDataType || [];
        let ddrType: string | null = null;
        let speedMhz: number | null = null;
        const capacities: number[] = [];

        const scanEntry = (entry: Record<string, unknown>) => {
          const typeVal = String(entry.dimm_type || '').trim();
          if (!ddrType && /LP?DDR\d?/i.test(typeVal)) {
            ddrType = typeVal.match(/LP?DDR\d?/i)?.[0]?.toUpperCase() || null;
          }
          const speedVal = String(entry.dimm_speed || '').trim();
          const speedMatch = speedVal.match(/(\d{3,5})\s*(MHz|MT\/s)/i);
          if (speedMatch) {
            const parsedSpeed = Number(speedMatch[1]);
            if (Number.isFinite(parsedSpeed) && (speedMhz === null || parsedSpeed > speedMhz)) {
              speedMhz = parsedSpeed;
            }
          }
          const sizeVal = String(entry.dimm_size || '').trim();
          const sizeMatch = sizeVal.match(/(\d+(?:\.\d+)?)\s*GB/i);
          if (sizeMatch) {
            capacities.push(Math.round(Number(sizeMatch[1]) * 1024 ** 3));
          }
        };

        for (const item of items) {
          scanEntry(item as Record<string, unknown>);
          const sub = item._items || item.SPMemoryDataType;
          if (Array.isArray(sub)) {
            for (const s of sub) {
              if (s && typeof s === 'object') scanEntry(s);
            }
          }
        }

        const installedBytes =
          capacities.length > 0 ? capacities.reduce((sum, v) => sum + v, 0) : null;
        return {
          ddrType,
          speedMhz,
          moduleCount: capacities.length > 0 ? capacities.length : null,
          installedBytes,
          moduleSizeSummary: formatModuleSizesSummary(capacities),
        };
      } catch {
        return empty;
      }
    }
    return empty;
  }

  // Linux: try dmidecode -t 17 if permitted without root
  const dmiOut = await execFileText('dmidecode', ['-t', '17'], 2500);
  if (dmiOut) {
    const blocks = dmiOut.split(/Memory Device/i).slice(1);
    const capacities: number[] = [];
    let ddrType: string | null = null;
    let speedMhz: number | null = null;

    for (const block of blocks) {
      const sizeMatch = block.match(/^\s*Size:\s*(\d+)\s*(GB|MB)/im);
      if (!sizeMatch) continue;
      const num = Number(sizeMatch[1]);
      if (!Number.isFinite(num) || num <= 0) continue;
      const bytes =
        sizeMatch[2].toUpperCase() === 'GB' ? num * 1024 ** 3 : num * 1024 ** 2;
      capacities.push(bytes);

      if (!ddrType) {
        const typeMatch = block.match(/^\s*Type:\s*(LP?DDR\d?)/im);
        if (typeMatch) ddrType = typeMatch[1].toUpperCase();
      }
      const cfgSpeedMatch = block.match(
        /^\s*(?:Configured Memory Speed|Speed):\s*(\d+)\s*(?:MT\/s|MHz)/im
      );
      if (cfgSpeedMatch) {
        const spd = Number(cfgSpeedMatch[1]);
        if (Number.isFinite(spd) && spd > 0 && (speedMhz === null || spd > speedMhz)) {
          speedMhz = spd;
        }
      }
    }

    if (capacities.length > 0 || ddrType || speedMhz) {
      return {
        ddrType,
        speedMhz,
        moduleCount: capacities.length > 0 ? capacities.length : null,
        installedBytes:
          capacities.length > 0 ? capacities.reduce((sum, v) => sum + v, 0) : null,
        moduleSizeSummary: formatModuleSizesSummary(capacities),
      };
    }
  }

  return empty;
}

function ensureRamHardwareProbe(): Promise<StaticRamHardwareInfo> {
  if (cachedRamHardwareInfo) return Promise.resolve(cachedRamHardwareInfo);
  if (!ramHardwareProbePromise) {
    ramHardwareProbePromise = detectStaticRamHardwareInfo()
      .then((info) => {
        cachedRamHardwareInfo = info;
        return info;
      })
      .catch(() => {
        const fallback: StaticRamHardwareInfo = {
          ddrType: null,
          speedMhz: null,
          moduleCount: null,
          installedBytes: null,
          moduleSizeSummary: null,
        };
        cachedRamHardwareInfo = fallback;
        return fallback;
      });
  }
  return ramHardwareProbePromise;
}

function readLinuxMeminfo(): { totalBytes: number; availableBytes: number } | null {
  if (process.platform !== 'linux') return null;
  try {
    const raw = fs.readFileSync('/proc/meminfo', 'utf8');
    const totalMatch = raw.match(/^MemTotal:\s+(\d+)\s+kB/m);
    const availMatch = raw.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    if (totalMatch && availMatch) {
      const totalBytes = Number(totalMatch[1]) * 1024;
      const availableBytes = Number(availMatch[1]) * 1024;
      if (Number.isFinite(totalBytes) && totalBytes > 0 && Number.isFinite(availableBytes)) {
        return {
          totalBytes,
          availableBytes: Math.min(totalBytes, Math.max(0, availableBytes)),
        };
      }
    }
  } catch {
    // Ignore /proc/meminfo errors
  }
  return null;
}

async function getLiveRamStats(): Promise<AdminRamStats> {
  const probe = cachedRamHardwareInfo
    ? cachedRamHardwareInfo
    : await Promise.race([
        ensureRamHardwareProbe(),
        new Promise<StaticRamHardwareInfo>((resolve) =>
          setTimeout(
            () =>
              resolve({
                ddrType: null,
                speedMhz: null,
                moduleCount: null,
                installedBytes: null,
                moduleSizeSummary: null,
              }),
            200
          )
        ),
      ]);

  const linuxMem = readLinuxMeminfo();
  const totalBytes = linuxMem ? linuxMem.totalBytes : os.totalmem();
  const freeBytes = linuxMem ? linuxMem.availableBytes : os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPercent =
    totalBytes > 0
      ? Math.min(100, Math.max(0, Number(((usedBytes / totalBytes) * 100).toFixed(1))))
      : 0;

  return {
    totalBytes,
    installedBytes: probe.installedBytes,
    usedBytes,
    freeBytes,
    usedPercent,
    processRssBytes: process.memoryUsage().rss,
    ddrType: probe.ddrType,
    speedMhz: probe.speedMhz,
    moduleCount: probe.moduleCount,
    moduleSizeSummary: probe.moduleSizeSummary,
  };
}

interface DiskHardwareMeta {
  diskType: string;
  hardwareModel: string | null;
  filesystem: string | null;
  volumeLabel: string | null;
  fallbackTotalBytes?: number;
  fallbackFreeBytes?: number;
}

const DISK_HW_CACHE_TTL_MS = 60_000;
let cachedWindowsDiskMap: Map<string, DiskHardwareMeta> | null = null;
let cachedWindowsDiskMapAt = 0;
let windowsDiskMapPromise: Promise<Map<string, DiskHardwareMeta>> | null = null;

const cachedPosixDevMeta = new Map<string, { meta: DiskHardwareMeta; at: number }>();

function classifyWindowsDiskType(
  mediaTypeRaw: string,
  busTypeRaw: string,
  driveTypeRaw: string
): string {
  const mediaType = mediaTypeRaw.trim().toUpperCase();
  const busType = busTypeRaw.trim().toUpperCase();
  const driveType = driveTypeRaw.trim().toUpperCase();

  if (driveType === 'NETWORK' || driveType === 'REMOTE') return 'Réseau (SMB)';
  if (busType === 'NVME') return 'NVMe';
  if (mediaType === 'SSD') {
    if (busType === 'USB') return 'SSD USB';
    if (busType && busType !== 'UNKNOWN' && busType !== 'UNSPECIFIED') return `SSD ${busTypeRaw.trim()}`;
    return 'SSD';
  }
  if (mediaType === 'HDD') {
    if (busType === 'USB') return 'HDD USB';
    return 'HDD';
  }
  if (mediaType === 'SCM') return 'SCM / NVDIMM';
  if (busType === 'USB') return 'Disque USB';
  if (busType === 'SATA' || busType === 'ATAPI') return 'SATA';
  if (busType === 'RAID' || busType === 'SAS') return busType;
  if (driveType === 'REMOVABLE') return 'Amovible';
  return 'Disque local';
}

async function fetchWindowsDiskHardwareMap(): Promise<Map<string, DiskHardwareMeta>> {
  const result = new Map<string, DiskHardwareMeta>();
  if (process.platform !== 'win32') return result;

  const psScript = [
    '$vols = @(Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | Select-Object DriveLetter,FileSystemLabel,FileSystem,DriveType,Size,SizeRemaining);',
    '$parts = @(Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | Select-Object DriveLetter,DiskNumber);',
    '$disks = @(Get-Disk -ErrorAction SilentlyContinue | Select-Object Number,FriendlyName,BusType);',
    '$phys = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | Select-Object FriendlyName,MediaType,BusType);',
    '[PSCustomObject]@{ vols=$vols; parts=$parts; disks=$disks; phys=$phys } | ConvertTo-Json -Depth 4 -Compress',
  ].join(' ');

  const raw = await execFileText(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    4000
  );
  if (!raw) return result;

  try {
    const parsed = JSON.parse(raw) as {
      vols?: Array<Record<string, unknown>>;
      parts?: Array<Record<string, unknown>>;
      disks?: Array<Record<string, unknown>>;
      phys?: Array<Record<string, unknown>>;
    };

    const vols = Array.isArray(parsed.vols) ? parsed.vols : [];
    const parts = Array.isArray(parsed.parts) ? parsed.parts : [];
    const disks = Array.isArray(parsed.disks) ? parsed.disks : [];
    const phys = Array.isArray(parsed.phys) ? parsed.phys : [];

    const diskByNumber = new Map<number, { friendlyName: string; busType: string }>();
    for (const d of disks) {
      const num = Number(d.Number);
      if (Number.isFinite(num)) {
        diskByNumber.set(num, {
          friendlyName: String(d.FriendlyName || '').trim(),
          busType: String(d.BusType || '').trim(),
        });
      }
    }

    const physByName = new Map<string, { mediaType: string; busType: string }>();
    for (const p of phys) {
      const name = String(p.FriendlyName || '').trim().toLowerCase();
      if (name) {
        physByName.set(name, {
          mediaType: String(p.MediaType || '').trim(),
          busType: String(p.BusType || '').trim(),
        });
      }
    }

    const diskNumByLetter = new Map<string, number>();
    for (const p of parts) {
      const letter = String(p.DriveLetter || '').trim().toUpperCase();
      const num = Number(p.DiskNumber);
      if (letter && Number.isFinite(num)) {
        diskNumByLetter.set(letter, num);
      }
    }

    for (const v of vols) {
      const letter = String(v.DriveLetter || '').trim().toUpperCase();
      if (!letter) continue;
      const diskNum = diskNumByLetter.get(letter);
      const disk = diskNum !== undefined ? diskByNumber.get(diskNum) : undefined;
      const physMatch = disk?.friendlyName
        ? physByName.get(disk.friendlyName.toLowerCase())
        : undefined;

      const mediaType = physMatch?.mediaType || '';
      const busType = physMatch?.busType || disk?.busType || '';
      const driveType = String(v.DriveType || '').trim();
      const fsName = String(v.FileSystem || '').trim() || null;
      const label = String(v.FileSystemLabel || '').trim() || null;
      const size = Number(v.Size);
      const remaining = Number(v.SizeRemaining);

      result.set(`${letter}:`, {
        diskType: classifyWindowsDiskType(mediaType, busType, driveType),
        hardwareModel: disk?.friendlyName || null,
        filesystem: fsName,
        volumeLabel: label,
        fallbackTotalBytes: Number.isFinite(size) && size > 0 ? size : undefined,
        fallbackFreeBytes: Number.isFinite(remaining) && remaining >= 0 ? remaining : undefined,
      });
    }
  } catch {
    // Ignore PowerShell parse failure
  }

  return result;
}

function getWindowsDiskHardwareMapCached(): Promise<Map<string, DiskHardwareMeta>> {
  if (process.platform !== 'win32') return Promise.resolve(new Map());
  const now = Date.now();
  if (cachedWindowsDiskMap && now - cachedWindowsDiskMapAt < DISK_HW_CACHE_TTL_MS) {
    return Promise.resolve(cachedWindowsDiskMap);
  }
  if (!windowsDiskMapPromise) {
    windowsDiskMapPromise = fetchWindowsDiskHardwareMap()
      .then((map) => {
        cachedWindowsDiskMap = map;
        cachedWindowsDiskMapAt = Date.now();
        windowsDiskMapPromise = null;
        return map;
      })
      .catch(() => {
        windowsDiskMapPromise = null;
        return cachedWindowsDiskMap || new Map<string, DiskHardwareMeta>();
      });
  }
  return windowsDiskMapPromise;
}

function detectLinuxBlockDeviceMeta(sourceDevice: string, fsType: string): DiskHardwareMeta {
  const cached = cachedPosixDevMeta.get(sourceDevice);
  if (cached && Date.now() - cached.at < DISK_HW_CACHE_TTL_MS) {
    return cached.meta;
  }

  const fsLower = fsType.toLowerCase();
  let diskType = 'Disque local';
  let hardwareModel: string | null = null;

  if (fsLower === 'nfs' || fsLower === 'nfs4' || fsLower === 'cifs' || fsLower === 'smb3' || fsLower.includes('rclone')) {
    diskType = 'Réseau (NAS)';
  } else if (sourceDevice.startsWith('/dev/nvme')) {
    diskType = 'NVMe';
    const match = sourceDevice.match(/^\/dev\/(nvme\d+n\d+)/);
    if (match) {
      try {
        const modelPath = `/sys/block/${match[1]}/device/model`;
        if (fs.existsSync(modelPath)) {
          hardwareModel = fs.readFileSync(modelPath, 'utf8').trim() || null;
        }
      } catch {
        // Ignore sysfs read error
      }
    }
  } else if (sourceDevice.startsWith('/dev/')) {
    const devName = path.basename(sourceDevice);
    const baseBlock = devName.startsWith('mmcblk')
      ? devName.replace(/p\d+$/, '')
      : devName.replace(/\d+$/, '');
    try {
      const rotPath = `/sys/block/${baseBlock}/queue/rotational`;
      if (fs.existsSync(rotPath)) {
        const rot = fs.readFileSync(rotPath, 'utf8').trim();
        if (rot === '0') {
          diskType = devName.startsWith('mmcblk') ? 'eMMC / SSD' : 'SSD';
        } else if (rot === '1') {
          diskType = 'HDD';
        }
      }
      const modelPath = `/sys/block/${baseBlock}/device/model`;
      if (fs.existsSync(modelPath)) {
        hardwareModel = fs.readFileSync(modelPath, 'utf8').trim() || null;
      }
    } catch {
      // Ignore sysfs read error
    }
  } else if (fsLower === 'overlay') {
    diskType = 'Système (Overlay)';
  } else if (fsLower === 'tmpfs') {
    diskType = 'RAM Disk (tmpfs)';
  } else if (fsLower === 'zfs') {
    diskType = 'ZFS Pool';
  }

  const meta: DiskHardwareMeta = {
    diskType,
    hardwareModel,
    filesystem: fsType || null,
    volumeLabel: null,
  };
  cachedPosixDevMeta.set(sourceDevice, { meta, at: Date.now() });
  return meta;
}

async function detectDarwinDiskMeta(sourceDevice: string): Promise<DiskHardwareMeta> {
  const cached = cachedPosixDevMeta.get(sourceDevice);
  if (cached && Date.now() - cached.at < DISK_HW_CACHE_TTL_MS) {
    return cached.meta;
  }

  let diskType = 'Disque local';
  let hardwareModel: string | null = null;
  let filesystem: string | null = null;
  let volumeLabel: string | null = null;

  if (sourceDevice.startsWith('/dev/')) {
    const infoOut = await execFileText('diskutil', ['info', sourceDevice], 2000);
    if (infoOut) {
      const solidMatch = infoOut.match(/Solid State:\s*(Yes|No)/i);
      const protoMatch = infoOut.match(/Protocol:\s*(.+)/i);
      const nameMatch = infoOut.match(/Device \/ Media Name:\s*(.+)/i);
      const fsMatch = infoOut.match(/File System Personality:\s*(.+)/i);
      const volMatch = infoOut.match(/Volume Name:\s*(.+)/i);

      const protocol = protoMatch?.[1]?.trim() || '';
      if (/NVMe|Apple Fabric|PCI-Express/i.test(protocol)) {
        diskType = 'NVMe / Apple SSD';
      } else if (solidMatch?.[1]?.toLowerCase() === 'yes') {
        diskType = protocol ? `SSD ${protocol}` : 'SSD';
      } else if (solidMatch?.[1]?.toLowerCase() === 'no') {
        diskType = 'HDD';
      }
      hardwareModel = nameMatch?.[1]?.trim() || null;
      filesystem = fsMatch?.[1]?.trim() || null;
      volumeLabel = volMatch?.[1]?.trim() || null;
    }
  }

  const meta: DiskHardwareMeta = {
    diskType,
    hardwareModel,
    filesystem,
    volumeLabel,
  };
  cachedPosixDevMeta.set(sourceDevice, { meta, at: Date.now() });
  return meta;
}

function findExistingProbePath(targetPath: string): string | null {
  const isWin = process.platform === 'win32';
  const trimmed = targetPath.trim();
  if (!trimmed) return null;

  if (!isWin && /^[A-Za-z]:[\\/]/.test(trimmed)) {
    return null;
  }

  let current = path.resolve(trimmed);
  for (let depth = 0; depth < 24; depth += 1) {
    try {
      if (fs.existsSync(current)) return current;
    } catch {
      return null;
    }
    const parent = path.dirname(current);
    if (!parent || parent === current) break;
    current = parent;
  }
  return null;
}

function getStatFsSpace(probePath: string): { totalBytes: number; usedBytes: number; freeBytes: number } | null {
  try {
    const st = fs.statfsSync(probePath);
    const bsize = Number(st.bsize);
    const blocks = Number(st.blocks);
    const bfree = Number(st.bfree);
    const bavail = Number(st.bavail);
    if (!Number.isFinite(bsize) || bsize <= 0 || !Number.isFinite(blocks) || blocks <= 0) {
      return null;
    }
    const totalBytes = blocks * bsize;
    const freeBytes = Math.max(0, Math.min(totalBytes, bavail * bsize));
    const usedBytes = Math.max(0, Math.min(totalBytes, (blocks - bfree) * bsize));
    return { totalBytes, usedBytes, freeBytes };
  } catch {
    return null;
  }
}

async function getServerStorageDisks(): Promise<AdminStorageDisk[]> {
  const hostFolders = readHostFolders();
  const catalogItems = readCatalog();

  // Count media items per host folder accurately
  const folderItemCounts = new Map<string, number>();
  for (const item of catalogItems) {
    if (item.sourceFolderId) {
      folderItemCounts.set(
        item.sourceFolderId,
        (folderItemCounts.get(item.sourceFolderId) || 0) + 1
      );
    }
  }

  interface CandidateDir {
    dir: AdminStorageDirectory;
    probePath: string;
    priority: number;
  }

  const candidates: CandidateDir[] = [];
  const seenResolvedPaths = new Set<string>();

  const addCandidate = (dir: AdminStorageDirectory, priority: number) => {
    const probePath = findExistingProbePath(dir.path);
    if (!probePath) return;
    const normKey =
      process.platform === 'win32'
        ? path.resolve(dir.path).toLowerCase()
        : path.resolve(dir.path);
    if (seenResolvedPaths.has(normKey)) return;
    seenResolvedPaths.add(normKey);
    candidates.push({ dir, probePath, priority });
  };

  // Primary PlayOn server storage root
  addCandidate(
    {
      path: STORAGE_ROOT,
      label: 'Stockage serveur PlayOn',
      role: 'server-storage',
      exists: fs.existsSync(STORAGE_ROOT),
    },
    0
  );

  // Configured Windows / Host media folders
  for (const folder of hostFolders) {
    const count = folderItemCounts.get(folder.id) ?? folder.lastScanCount ?? 0;
    addCandidate(
      {
        path: folder.path,
        label: folder.label || path.basename(folder.path) || folder.path,
        role: 'host-folder',
        category: folder.defaultCategory,
        mediaCount: count,
        exists: fs.existsSync(folder.path),
      },
      1
    );
  }

  // Secondary internal dirs only if symlinked to a different volume later
  const secondaryStorageDirs: Array<{ path: string; label: string }> = [
    { path: UPLOADS_DIR, label: 'Téléversements PlayOn' },
    { path: COVERS_DIR, label: 'Jaquettes PlayOn' },
    { path: TRAILERS_DIR, label: 'Bandes-annonces PlayOn' },
  ];

  if (process.platform === 'win32') {
    const winMap = await Promise.race([
      getWindowsDiskHardwareMapCached(),
      new Promise<Map<string, DiskHardwareMeta>>((resolve) =>
        setTimeout(() => resolve(cachedWindowsDiskMap || new Map()), 250)
      ),
    ]);

    const getWinDiskKey = (p: string): { id: string; mountLabel: string } => {
      const resolved = path.resolve(p);
      const uncMatch = resolved.match(/^(\\\\[^\\]+\\[^\\]+)/);
      if (uncMatch) {
        return { id: uncMatch[1].toLowerCase(), mountLabel: `Partage ${uncMatch[1]}` };
      }
      const driveMatch = resolved.match(/^([A-Za-z]:)/);
      const letter = driveMatch ? driveMatch[1].toUpperCase() : 'C:';
      const hw = winMap.get(letter);
      return {
        id: letter,
        mountLabel: hw?.volumeLabel ? `Disque ${letter} · ${hw.volumeLabel}` : `Disque ${letter}`,
      };
    };

    const primaryStorageDiskId = getWinDiskKey(STORAGE_ROOT).id;
    for (const sec of secondaryStorageDirs) {
      if (getWinDiskKey(sec.path).id !== primaryStorageDiskId) {
        addCandidate(
          {
            path: sec.path,
            label: sec.label,
            role: 'server-storage',
            exists: fs.existsSync(sec.path),
          },
          0
        );
      }
    }

    const grouped = new Map<string, { mountLabel: string; probePath: string; dirs: AdminStorageDirectory[] }>();
    for (const c of candidates) {
      const { id, mountLabel } = getWinDiskKey(c.probePath);
      const existing = grouped.get(id);
      if (existing) {
        existing.dirs.push(c.dir);
      } else {
        grouped.set(id, { mountLabel, probePath: c.probePath, dirs: [c.dir] });
      }
    }

    const disks: AdminStorageDisk[] = [];
    for (const [id, group] of grouped.entries()) {
      const hw = winMap.get(id);
      const statSpace = getStatFsSpace(group.probePath);
      const totalBytes = statSpace?.totalBytes ?? hw?.fallbackTotalBytes ?? 0;
      const freeBytes = statSpace?.freeBytes ?? hw?.fallbackFreeBytes ?? 0;
      const usedBytes =
        statSpace?.usedBytes ?? Math.max(0, totalBytes - freeBytes);
      if (totalBytes <= 0) continue;

      const usedPercent = Number(
        Math.min(100, Math.max(0, (usedBytes / totalBytes) * 100)).toFixed(1)
      );
      const freePercent = Number(Math.max(0, 100 - usedPercent).toFixed(1));

      disks.push({
        id,
        mountLabel: group.mountLabel,
        diskType: hw?.diskType || (id.startsWith('\\\\') ? 'Réseau (SMB)' : 'Disque local'),
        hardwareModel: hw?.hardwareModel || null,
        filesystem: hw?.filesystem || 'NTFS',
        totalBytes,
        usedBytes,
        freeBytes,
        usedPercent,
        freePercent,
        directories: group.dirs,
      });
    }

    return disks.sort((a, b) => a.id.localeCompare(b.id));
  }

  // POSIX (Linux / macOS)
  const storageProbe = findExistingProbePath(STORAGE_ROOT);
  const allProbeSet = new Set<string>(candidates.map((c) => c.probePath));
  for (const sec of secondaryStorageDirs) {
    const p = findExistingProbePath(sec.path);
    if (p) allProbeSet.add(p);
  }
  const uniqueProbes = Array.from(allProbeSet);
  if (uniqueProbes.length === 0) return [];

  interface DfRow {
    sourceDevice: string;
    fsType: string;
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    mountPoint: string;
  }

  const dfByProbe = new Map<string, DfRow>();

  const dfArgs =
    process.platform === 'linux'
      ? ['-P', '-T', '-B1', ...uniqueProbes]
      : ['-P', '-k', ...uniqueProbes];
  const dfOut = await execFileText('df', dfArgs, 2500);
  if (dfOut) {
    const lines = dfOut.split(/\r?\n/).slice(1).filter((l) => l.trim().length > 0);
    // df outputs one line per unique probe argument in order
    lines.forEach((line, idx) => {
      const probePath = uniqueProbes[idx];
      if (!probePath) return;
      if (process.platform === 'linux') {
        const m = line.match(/^(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$/);
        if (m) {
          dfByProbe.set(probePath, {
            sourceDevice: m[1],
            fsType: m[2],
            totalBytes: Number(m[3]),
            usedBytes: Number(m[4]),
            freeBytes: Number(m[5]),
            mountPoint: m[6].trim(),
          });
        }
      } else {
        const m = line.match(/^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$/);
        if (m) {
          dfByProbe.set(probePath, {
            sourceDevice: m[1],
            fsType: 'APFS/HFS+',
            totalBytes: Number(m[2]) * 1024,
            usedBytes: Number(m[3]) * 1024,
            freeBytes: Number(m[4]) * 1024,
            mountPoint: m[5].trim(),
          });
        }
      }
    });
  }

  const primaryMount = storageProbe ? dfByProbe.get(storageProbe)?.mountPoint || '/' : '/';
  for (const sec of secondaryStorageDirs) {
    const secProbe = findExistingProbePath(sec.path);
    const secMount = secProbe ? dfByProbe.get(secProbe)?.mountPoint : undefined;
    if (secMount && secMount !== primaryMount) {
      addCandidate(
        {
          path: sec.path,
          label: sec.label,
          role: 'server-storage',
          exists: fs.existsSync(sec.path),
        },
        0
      );
    }
  }

  const grouped = new Map<
    string,
    {
      df: DfRow | null;
      probePath: string;
      dirs: AdminStorageDirectory[];
    }
  >();

  for (const c of candidates) {
    const row = dfByProbe.get(c.probePath) || null;
    const key = row ? `${row.sourceDevice}::${row.mountPoint}` : '/';
    const existing = grouped.get(key);
    if (existing) {
      existing.dirs.push(c.dir);
    } else {
      grouped.set(key, { df: row, probePath: c.probePath, dirs: [c.dir] });
    }
  }

  const disks: AdminStorageDisk[] = [];
  for (const [key, group] of grouped.entries()) {
    const statSpace = getStatFsSpace(group.probePath);
    const totalBytes = statSpace?.totalBytes ?? group.df?.totalBytes ?? 0;
    const freeBytes = statSpace?.freeBytes ?? group.df?.freeBytes ?? 0;
    const usedBytes = statSpace?.usedBytes ?? group.df?.usedBytes ?? Math.max(0, totalBytes - freeBytes);
    if (totalBytes <= 0) continue;

    const usedPercent = Number(
      Math.min(100, Math.max(0, (usedBytes / totalBytes) * 100)).toFixed(1)
    );
    const freePercent = Number(Math.max(0, 100 - usedPercent).toFixed(1));

    const sourceDev = group.df?.sourceDevice || key;
    const fsType = group.df?.fsType || '';
    const mountPoint = group.df?.mountPoint || '/';

    const hwMeta =
      process.platform === 'darwin'
        ? await detectDarwinDiskMeta(sourceDev)
        : detectLinuxBlockDeviceMeta(sourceDev, fsType);

    const mountLabel =
      hwMeta.volumeLabel
        ? `${mountPoint} · ${hwMeta.volumeLabel}`
        : mountPoint === '/'
          ? 'Volume principal (/)'
          : mountPoint;

    disks.push({
      id: key,
      mountLabel,
      diskType: hwMeta.diskType,
      hardwareModel: hwMeta.hardwareModel,
      filesystem: hwMeta.filesystem,
      totalBytes,
      usedBytes,
      freeBytes,
      usedPercent,
      freePercent,
      directories: group.dirs,
    });
  }

  return disks.sort((a, b) => a.mountLabel.localeCompare(b.mountLabel));
}

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  status: 'active' | 'suspended';
  approvalStatus?: 'pending_approval' | 'approved';
  inviteCode?: string;
  inviteCodeId?: string;
  approvedByHost?: boolean;
  adminValidatedByOwner?: boolean;
  parentUserId?: string;
  householdIp?: string;
  householdLocked?: boolean;
  accessDaysLimit?: number | null;
  accessExpiresAt?: string | null;
  allowedCategories?: MediaCategory[] | null;
  allowedMediaIds?: string[] | null;
  permissions?: ClientPermissions | null;
  tokenVersion?: number;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface StoredSettings {
  serverInstanceId: string;
  serverName: string;
  externalUrl: string;
  externalMode: 'none' | 'auto_tunnel' | 'reverse_proxy' | 'wireguard' | 'tailscale';
  tlsEnabled: boolean;
  tunnelToken?: string;
  transcode: TranscodeSettings;
  privacy: {
    zeroTelemetry: boolean;
    disableHistory: boolean;
    stripExifMetadata: boolean;
    pinEnabled: boolean;
    allowExternalAccess: boolean;
    requireAuthForMedia: boolean;
    allowSelfRegistration: boolean;
    requireInviteCode: boolean;
    allowOfflineDownloads: boolean;
    pinSalt: string;
    pinHash: string;
  };
}

const DEFAULT_SETTINGS: StoredSettings = {
  serverInstanceId: '',
  serverName: 'PlayOn',
  externalUrl: '',
  externalMode: 'none',
  tlsEnabled: false,
  tunnelToken: '',
  transcode: { ...DEFAULT_TRANSCODE_SETTINGS },
  privacy: {
    zeroTelemetry: true,
    disableHistory: false,
    stripExifMetadata: true,
    pinEnabled: false,
    allowExternalAccess: true,
    requireAuthForMedia: true,
    allowSelfRegistration: true,
    requireInviteCode: false,
    allowOfflineDownloads: false,
    pinSalt: '',
    pinHash: '',
  },
};

function safeStatSize(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function buildInitialCatalog(): MediaItem[] {
  return [];
}

let catalogCache: { items: MediaItem[]; mtimeMs: number; size: number } | null = null;
let foldersCache: { folders: HostFolderEntry[]; mtimeMs: number; size: number } | null = null;
let settingsCache: { settings: StoredSettings; mtimeMs: number; size: number } | null = null;
let usersCache: { users: StoredUser[]; mtimeMs: number; size: number } | null = null;
const folderExistsCache = new Map<string, { exists: boolean; checkedAt: number }>();
const FOLDER_EXISTS_TTL_MS = 10_000;

function checkFolderExistsCached(rawPath: string): boolean {
  const key = rawPath.trim();
  if (!key) return false;
  const now = Date.now();
  const hit = folderExistsCache.get(key);
  if (hit && now - hit.checkedAt < FOLDER_EXISTS_TTL_MS) {
    return hit.exists;
  }
  let exists = false;
  try {
    exists = fs.existsSync(key) && fs.statSync(key).isDirectory();
  } catch {
    exists = false;
  }
  folderExistsCache.set(key, { exists, checkedAt: now });
  return exists;
}

function readCatalog(): MediaItem[] {
  try {
    if (!fs.existsSync(CATALOG_PATH)) {
      fs.writeFileSync(CATALOG_PATH, '[]', 'utf8');
      const st = fs.statSync(CATALOG_PATH);
      catalogCache = { items: [], mtimeMs: st.mtimeMs, size: st.size };
      return [];
    }
    const stat = fs.statSync(CATALOG_PATH);
    if (catalogCache && catalogCache.mtimeMs === stat.mtimeMs && catalogCache.size === stat.size) {
      return catalogCache.items.map((item) => ({ ...item }));
    }
    const raw = fs.readFileSync(CATALOG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as MediaItem[];
    if (!Array.isArray(parsed)) return [];
    let modified = false;
    const cleaned = parsed
      .filter((item) => {
        const isLegacyDemo =
          item.isSample === true ||
          (typeof item.posterUrl === 'string' &&
            item.posterUrl.startsWith('/src/assets/images/'));
        if (isLegacyDemo) {
          modified = true;
          return false;
        }
        return true;
      })
      .map((item) => {
        const originType: MediaItem['originType'] =
          item.originType || (item.sourcePath ? 'host-folder' : 'upload');
        const sourceLabel =
          item.sourceLabel ||
          (item.sourcePath
            ? path.basename(path.dirname(item.sourcePath)) || 'Dossier hôte'
            : 'Import manuel');
        const derivedGenre =
          !item.genre && item.sourcePath
            ? extractDirectoryMediaContext({
                sourcePath: item.sourcePath,
                title: item.title,
                seriesName: item.seriesName,
                filename: item.filename,
              }).genre
            : item.genre;
        return {
          ...item,
          genre: derivedGenre || undefined,
          mediaKind: item.mediaKind || 'video',
          originType,
          sourceLabel,
        };
      });
    if (modified) {
      fs.writeFileSync(CATALOG_PATH, JSON.stringify(cleaned, null, 2), 'utf8');
      const st = fs.statSync(CATALOG_PATH);
      catalogCache = { items: cleaned, mtimeMs: st.mtimeMs, size: st.size };
    } else {
      catalogCache = { items: cleaned, mtimeMs: stat.mtimeMs, size: stat.size };
    }
    return cleaned.map((item) => ({ ...item }));
  } catch {
    return [];
  }
}

function writeCatalog(items: MediaItem[]): void {
  bumpCatalogRevision();
  const payload = JSON.stringify(items, null, 2);
  fs.writeFileSync(CATALOG_PATH, payload, 'utf8');
  let mtimeMs = Date.now();
  let size = Buffer.byteLength(payload, 'utf8');
  try {
    const st = fs.statSync(CATALOG_PATH);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    // Fallback timestamp
  }
  catalogCache = { items: items.map((item) => ({ ...item })), mtimeMs, size };
  syncProgressAndWatchlistWithCatalog(items);
}

function readHostFolders(): HostFolderEntry[] {
  try {
    if (!fs.existsSync(FOLDERS_PATH)) {
      fs.writeFileSync(FOLDERS_PATH, '[]', 'utf8');
      const st = fs.statSync(FOLDERS_PATH);
      foldersCache = { folders: [], mtimeMs: st.mtimeMs, size: st.size };
      return [];
    }
    const stat = fs.statSync(FOLDERS_PATH);
    if (foldersCache && foldersCache.mtimeMs === stat.mtimeMs && foldersCache.size === stat.size) {
      return foldersCache.folders.map((entry) => ({
        ...entry,
        existsOnHost: checkFolderExistsCached(entry.path),
      }));
    }
    const parsed = JSON.parse(fs.readFileSync(FOLDERS_PATH, 'utf8')) as HostFolderEntry[];
    if (!Array.isArray(parsed)) return [];
    let modified = false;
    const baseFiltered = parsed.filter((entry) => {
      if (entry.id === 'win-samples' || entry.id === 'win-films-preset') {
        modified = true;
        return false;
      }
      return true;
    });
    if (modified) {
      fs.writeFileSync(FOLDERS_PATH, JSON.stringify(baseFiltered, null, 2), 'utf8');
      const st = fs.statSync(FOLDERS_PATH);
      foldersCache = { folders: baseFiltered, mtimeMs: st.mtimeMs, size: st.size };
    } else {
      foldersCache = { folders: baseFiltered, mtimeMs: stat.mtimeMs, size: stat.size };
    }
    return baseFiltered.map((entry) => ({
      ...entry,
      existsOnHost: checkFolderExistsCached(entry.path),
    }));
  } catch {
    return [];
  }
}

function writeHostFolders(folders: HostFolderEntry[]): void {
  bumpCatalogRevision();
  const payload = JSON.stringify(folders, null, 2);
  fs.writeFileSync(FOLDERS_PATH, payload, 'utf8');
  let mtimeMs = Date.now();
  let size = Buffer.byteLength(payload, 'utf8');
  try {
    const st = fs.statSync(FOLDERS_PATH);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    // Fallback timestamp
  }
  foldersCache = { folders: folders.map((f) => ({ ...f })), mtimeMs, size };
}

function readSettings(): StoredSettings {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      const seeded: StoredSettings = {
        ...structuredClone(DEFAULT_SETTINGS),
        serverInstanceId: `srv-${crypto.randomBytes(6).toString('hex')}`,
      };
      fs.writeFileSync(SETTINGS_PATH, JSON.stringify(seeded, null, 2), 'utf8');
      const st = fs.statSync(SETTINGS_PATH);
      settingsCache = {
        settings: structuredClone(seeded),
        mtimeMs: st.mtimeMs,
        size: st.size,
      };
      return seeded;
    }
    const stat = fs.statSync(SETTINGS_PATH);
    if (settingsCache && settingsCache.mtimeMs === stat.mtimeMs && settingsCache.size === stat.size) {
      return structuredClone(settingsCache.settings);
    }
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) as Partial<StoredSettings>;
    const merged: StoredSettings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      serverInstanceId:
        typeof raw.serverInstanceId === 'string' && raw.serverInstanceId.trim()
          ? raw.serverInstanceId.trim()
          : `srv-${crypto.randomBytes(6).toString('hex')}`,
      transcode: {
        ...DEFAULT_TRANSCODE_SETTINGS,
        ...(raw.transcode || {}),
      },
      privacy: {
        ...DEFAULT_SETTINGS.privacy,
        ...(raw.privacy || {}),
      },
    };
    if (!raw.serverInstanceId) {
      fs.writeFileSync(SETTINGS_PATH, JSON.stringify(merged, null, 2), 'utf8');
      const st = fs.statSync(SETTINGS_PATH);
      settingsCache = {
        settings: structuredClone(merged),
        mtimeMs: st.mtimeMs,
        size: st.size,
      };
    } else {
      settingsCache = { settings: structuredClone(merged), mtimeMs: stat.mtimeMs, size: stat.size };
    }
    return merged;
  } catch {
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      serverInstanceId: `srv-${crypto.randomBytes(6).toString('hex')}`,
    };
  }
}

function writeSettings(settings: StoredSettings): void {
  const payload = JSON.stringify(settings, null, 2);
  fs.writeFileSync(SETTINGS_PATH, payload, 'utf8');
  let mtimeMs = Date.now();
  let size = Buffer.byteLength(payload, 'utf8');
  try {
    const st = fs.statSync(SETTINGS_PATH);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    // Fallback timestamp
  }
  settingsCache = { settings: structuredClone(settings), mtimeMs, size };
}

function readUsers(): StoredUser[] {
  try {
    if (!fs.existsSync(USERS_PATH)) {
      fs.writeFileSync(USERS_PATH, '[]', 'utf8');
      const st = fs.statSync(USERS_PATH);
      usersCache = { users: [], mtimeMs: st.mtimeMs, size: st.size };
      return [];
    }
    const stat = fs.statSync(USERS_PATH);
    if (usersCache && usersCache.mtimeMs === stat.mtimeMs && usersCache.size === stat.size) {
      return usersCache.users.map((u) => ({ ...u }));
    }
    const parsed = JSON.parse(fs.readFileSync(USERS_PATH, 'utf8')) as StoredUser[];
    const list = Array.isArray(parsed) ? parsed : [];
    usersCache = { users: list, mtimeMs: stat.mtimeMs, size: stat.size };
    return list.map((u) => ({ ...u }));
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]): void {
  const payload = JSON.stringify(users, null, 2);
  fs.writeFileSync(USERS_PATH, payload, 'utf8');
  let mtimeMs = Date.now();
  let size = Buffer.byteLength(payload, 'utf8');
  try {
    const st = fs.statSync(USERS_PATH);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    // Fallback timestamp
  }
  usersCache = { users: users.map((u) => ({ ...u })), mtimeMs, size };
}

interface StoredFamilyProfile extends FamilyProfile {
  pinSalt?: string;
  pinHash?: string;
}

function toPublicFamilyProfile(p: StoredFamilyProfile): FamilyProfile {
  return {
    id: p.id,
    ownerUserId: p.ownerUserId,
    name: p.name,
    username: p.username || p.linkedUsername,
    avatarColor: p.avatarColor,
    isKids: p.isKids,
    hasPin: Boolean(p.pinHash),
    linkedUsername: p.linkedUsername,
    linkedUserId: p.linkedUserId,
    createdByUserId: p.createdByUserId,
    householdIp: p.householdIp,
    allowedCategories: Array.isArray(p.allowedCategories) ? p.allowedCategories : null,
    createdAt: p.createdAt,
  };
}

function readFamilyProfiles(): StoredFamilyProfile[] {
  try {
    if (!fs.existsSync(FAMILY_PROFILES_PATH)) {
      fs.writeFileSync(FAMILY_PROFILES_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(FAMILY_PROFILES_PATH, 'utf8')) as StoredFamilyProfile[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFamilyProfiles(profiles: StoredFamilyProfile[]): void {
  fs.writeFileSync(FAMILY_PROFILES_PATH, JSON.stringify(profiles, null, 2), 'utf8');
}

function readProgressStore(): Record<string, Record<string, WatchProgressEntry>> {
  try {
    if (!fs.existsSync(PROGRESS_PATH)) {
      fs.writeFileSync(PROGRESS_PATH, '{}', 'utf8');
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(PROGRESS_PATH, 'utf8')) as Record<
      string,
      Record<string, WatchProgressEntry>
    >;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeProgressStore(store: Record<string, Record<string, WatchProgressEntry>>): void {
  fs.writeFileSync(PROGRESS_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function readWatchlistStore(): Record<string, WatchlistEntry[]> {
  try {
    if (!fs.existsSync(WATCHLIST_PATH)) {
      fs.writeFileSync(WATCHLIST_PATH, '{}', 'utf8');
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(WATCHLIST_PATH, 'utf8')) as Record<
      string,
      WatchlistEntry[]
    >;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeWatchlistStore(store: Record<string, WatchlistEntry[]>): void {
  fs.writeFileSync(WATCHLIST_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function syncProgressAndWatchlistWithCatalog(items: MediaItem[]): void {
  const validIds = new Set(items.map((m) => m.id));
  const validSeriesKeys = new Set(
    items.map((m) => (m.seriesName || '').trim().toLowerCase()).filter(Boolean)
  );

  const progStore = readProgressStore();
  let progChanged = false;
  for (const [bucketKey, bucket] of Object.entries(progStore)) {
    if (!bucket || typeof bucket !== 'object') {
      delete progStore[bucketKey];
      progChanged = true;
      continue;
    }
    for (const mediaId of Object.keys(bucket)) {
      if (!validIds.has(mediaId)) {
        delete bucket[mediaId];
        progChanged = true;
      }
    }
    if (Object.keys(bucket).length === 0) {
      delete progStore[bucketKey];
      progChanged = true;
    }
  }
  if (progChanged) {
    writeProgressStore(progStore);
  }

  const wlStore = readWatchlistStore();
  let wlChanged = false;
  for (const [bucketKey, entries] of Object.entries(wlStore)) {
    if (!Array.isArray(entries)) {
      delete wlStore[bucketKey];
      wlChanged = true;
      continue;
    }
    const filtered = entries.filter((entry) => {
      if (validIds.has(entry.mediaId)) return true;
      const sk = (entry.seriesName || '').trim().toLowerCase();
      return Boolean(sk && validSeriesKeys.has(sk));
    });
    if (filtered.length !== entries.length) {
      if (filtered.length > 0) {
        wlStore[bucketKey] = filtered;
      } else {
        delete wlStore[bucketKey];
      }
      wlChanged = true;
    }
  }
  if (wlChanged) {
    writeWatchlistStore(wlStore);
  }
}

function readPlayerPrefsStore(): Record<string, UserPlayerPreferences> {
  try {
    if (!fs.existsSync(PLAYER_PREFS_PATH)) {
      fs.writeFileSync(PLAYER_PREFS_PATH, '{}', 'utf8');
      return {};
    }
    const parsed = JSON.parse(fs.readFileSync(PLAYER_PREFS_PATH, 'utf8')) as Record<
      string,
      UserPlayerPreferences
    >;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePlayerPrefsStore(store: Record<string, UserPlayerPreferences>): void {
  fs.writeFileSync(PLAYER_PREFS_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function sanitizeTrackIndexMap(
  raw: unknown,
  existing?: Record<string, number>
): Record<string, number> | undefined {
  const merged: Record<string, number> = { ...(existing || {}) };
  if (raw && typeof raw === 'object') {
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      const cleanKey = key.trim().slice(0, 120);
      if (cleanKey && typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 64) {
        merged[cleanKey] = val;
      }
    }
  }
  const entries = Object.entries(merged);
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.slice(-120));
}

function sanitizePlayerPreferencesPatch(
  body: Record<string, unknown>,
  existing?: UserPlayerPreferences
): UserPlayerPreferences {
  const next: UserPlayerPreferences = {
    ...(existing || {}),
    updatedAt: Date.now(),
  };

  if (body.videoQuality === null) {
    delete next.videoQuality;
  } else if (isVideoTranscodeQuality(body.videoQuality)) {
    next.videoQuality = body.videoQuality;
  }

  if (body.audioQuality === null) {
    delete next.audioQuality;
  } else if (
    body.audioQuality === 'original' ||
    body.audioQuality === 'audio-lossless' ||
    body.audioQuality === 'audio-aac' ||
    body.audioQuality === 'audio-ac3'
  ) {
    next.audioQuality = body.audioQuality;
  }

  if (body.audioLayout === null) {
    delete next.audioLayout;
  } else if (
    body.audioLayout === 'auto' ||
    body.audioLayout === 'stereo' ||
    body.audioLayout === '5.0' ||
    body.audioLayout === '5.1' ||
    body.audioLayout === 'optic'
  ) {
    next.audioLayout = body.audioLayout;
  }

  if (body.bitDepthMode === null) {
    delete next.bitDepthMode;
  } else if (
    body.bitDepthMode === 'auto' ||
    body.bitDepthMode === '8bit' ||
    body.bitDepthMode === '10bit'
  ) {
    next.bitDepthMode = body.bitDepthMode;
  }

  if (body.preferredAudioLanguage === null) {
    delete next.preferredAudioLanguage;
  } else if (typeof body.preferredAudioLanguage === 'string') {
    const cleaned = body.preferredAudioLanguage.trim().toLowerCase().slice(0, 16);
    if (cleaned) next.preferredAudioLanguage = cleaned;
  }

  if (body.audioTrackByMediaId && typeof body.audioTrackByMediaId === 'object') {
    next.audioTrackByMediaId = sanitizeTrackIndexMap(
      body.audioTrackByMediaId,
      existing?.audioTrackByMediaId
    );
  }

  if (body.audioTrackBySeries && typeof body.audioTrackBySeries === 'object') {
    next.audioTrackBySeries = sanitizeTrackIndexMap(
      body.audioTrackBySeries,
      existing?.audioTrackBySeries
    );
  }

  if (typeof body.volume === 'number' && Number.isFinite(body.volume)) {
    next.volume = Math.max(0, Math.min(1, Number(body.volume.toFixed(2))));
  }

  if (typeof body.muted === 'boolean') {
    next.muted = body.muted;
  }

  if (typeof body.playbackRate === 'number' && Number.isFinite(body.playbackRate)) {
    next.playbackRate = Math.max(0.5, Math.min(2, Number(body.playbackRate.toFixed(2))));
  }

  return next;
}

function isPlaybackAtCredits(positionSec: number, durationSec: number): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false;
  if (!Number.isFinite(positionSec) || positionSec <= 0) return false;
  const ratio = positionSec / durationSec;
  const remaining = durationSec - positionSec;
  if (durationSec >= 3600) {
    return ratio >= 0.91 || remaining <= 240;
  }
  if (durationSec >= 900) {
    return ratio >= 0.92 || remaining <= 90;
  }
  return ratio >= 0.92 || remaining <= 15;
}

function isWatchEntryCompletedServer(
  entry?: WatchProgressEntry | null,
  fallbackDurationSec = 0
): boolean {
  if (!entry) return false;
  if (entry.watched === true) return true;
  if (entry.watched === false) return false;
  const dur = fallbackDurationSec > 0 ? fallbackDurationSec : entry.durationSec || 0;
  return isPlaybackAtCredits(entry.positionSec || 0, dur);
}

function cleanupWatchlistOnMediaWatched(params: {
  bucketKey: string;
  mediaId: string;
  mediaItem?: MediaItem;
  progressBucket: Record<string, WatchProgressEntry>;
  catalog: MediaItem[];
}): boolean {
  const { bucketKey, mediaId, mediaItem, progressBucket, catalog } = params;
  const wlStore = readWatchlistStore();
  const list = wlStore[bucketKey];
  if (!Array.isArray(list) || list.length === 0) return false;

  const targetSeriesKey = (mediaItem?.seriesName || '').trim().toLowerCase();
  const seriesFullyWatched = (() => {
    if (!targetSeriesKey) return false;
    const episodes = catalog.filter(
      (c) => (c.seriesName || '').trim().toLowerCase() === targetSeriesKey
    );
    if (episodes.length === 0) return false;
    return episodes.every((ep) => isWatchEntryCompletedServer(progressBucket[ep.id], ep.durationSec));
  })();

  const nextList = list.filter((entry) => {
    const entrySeriesKey = (entry.seriesName || '').trim().toLowerCase();
    if (entry.mediaId === mediaId && !entrySeriesKey) return false;
    if (entrySeriesKey && targetSeriesKey && entrySeriesKey === targetSeriesKey) {
      if (seriesFullyWatched) return false;
    }
    if (entry.mediaId === mediaId && (!entrySeriesKey || seriesFullyWatched)) return false;
    return true;
  });

  if (nextList.length !== list.length) {
    wlStore[bucketKey] = nextList;
    writeWatchlistStore(wlStore);
    return true;
  }
  return false;
}

interface StoredUserWatchStats {
  totalWatchSeconds: number;
  updatedAt: number;
}

let watchStatsCache: Record<string, StoredUserWatchStats> | null = null;
let lastWatchStatsFlushMs = 0;
const liveWatchTickMap = new Map<
  string,
  { userId: string; lastTickMs: number; status: 'playing' | 'paused' }
>();

function readWatchStats(): Record<string, StoredUserWatchStats> {
  if (watchStatsCache) return watchStatsCache;
  try {
    if (!fs.existsSync(WATCH_STATS_PATH)) {
      fs.writeFileSync(WATCH_STATS_PATH, '{}', 'utf8');
      watchStatsCache = {};
      return watchStatsCache;
    }
    const parsed = JSON.parse(fs.readFileSync(WATCH_STATS_PATH, 'utf8')) as Record<
      string,
      StoredUserWatchStats
    >;
    watchStatsCache = parsed && typeof parsed === 'object' ? parsed : {};
    return watchStatsCache;
  } catch {
    watchStatsCache = {};
    return watchStatsCache;
  }
}

function writeWatchStats(stats: Record<string, StoredUserWatchStats>): void {
  watchStatsCache = stats;
  lastWatchStatsFlushMs = Date.now();
  fs.writeFileSync(WATCH_STATS_PATH, JSON.stringify(stats, null, 2), 'utf8');
}

function recordWatchTimeTick(
  sessionKey: string,
  userId: string,
  status: 'playing' | 'paused',
  stopping = false
): void {
  const now = Date.now();
  const prev = liveWatchTickMap.get(sessionKey);
  const stats = readWatchStats();
  let mutated = false;

  if (prev && prev.status === 'playing') {
    const elapsedSec = Math.floor((now - prev.lastTickMs) / 1000);
    const deltaSec = elapsedSec > 0 && elapsedSec <= 60 ? elapsedSec : 0;
    if (deltaSec > 0) {
      const current = stats[userId]?.totalWatchSeconds || 0;
      stats[userId] = {
        totalWatchSeconds: current + deltaSec,
        updatedAt: now,
      };
      mutated = true;
    }
  }

  if (stopping) {
    liveWatchTickMap.delete(sessionKey);
  } else {
    liveWatchTickMap.set(sessionKey, { userId, lastTickMs: now, status });
  }

  if (mutated && (stopping || now - lastWatchStatsFlushMs >= 15_000)) {
    writeWatchStats(stats);
  }
}

function enrichProgressEntry(
  entry: WatchProgressEntry,
  mediaItem?: MediaItem
): WatchProgressEntry {
  if (!mediaItem) return entry;
  return {
    ...entry,
    title: mediaItem.title || entry.title,
    posterUrl: mediaItem.posterUrl || entry.posterUrl,
    category: mediaItem.category || entry.category,
    mediaKind: mediaItem.mediaKind || entry.mediaKind,
    seriesName: mediaItem.seriesName ?? entry.seriesName,
    seasonNumber: mediaItem.seasonNumber ?? entry.seasonNumber,
    episodeNumber: mediaItem.episodeNumber ?? entry.episodeNumber,
    artistName: mediaItem.artistName ?? entry.artistName,
  };
}

function readInvites(): HostInviteCode[] {
  try {
    if (!fs.existsSync(INVITES_PATH)) {
      fs.writeFileSync(INVITES_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(INVITES_PATH, 'utf8')) as HostInviteCode[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeInvites(invites: HostInviteCode[]): void {
  fs.writeFileSync(INVITES_PATH, JSON.stringify(invites, null, 2), 'utf8');
}

function generateUniqueServerInviteCode(existing: HostInviteCode[]): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const existingSet = new Set(existing.map((i) => i.code.toUpperCase()));
  for (let attempt = 0; attempt < 25; attempt++) {
    let part1 = '';
    let part2 = '';
    for (let i = 0; i < 4; i++) {
      part1 += alphabet[crypto.randomInt(0, alphabet.length)];
      part2 += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    const candidate = `LS-${part1}-${part2}`;
    if (!existingSet.has(candidate)) return candidate;
  }
  return `LS-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function isInviteExpired(invite: HostInviteCode): boolean {
  if (!invite.expiresAt) return false;
  const ts = Date.parse(invite.expiresAt);
  return Number.isFinite(ts) && ts <= Date.now();
}

function readDevices(): UserDeviceInfo[] {
  try {
    if (!fs.existsSync(DEVICES_PATH)) {
      fs.writeFileSync(DEVICES_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(DEVICES_PATH, 'utf8')) as UserDeviceInfo[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeDevices(devices: UserDeviceInfo[]): void {
  fs.writeFileSync(DEVICES_PATH, JSON.stringify(devices, null, 2), 'utf8');
}

function extractClientIp(req: Request): string {
  const remote = (req.socket.remoteAddress || '').replace(/^::ffff:/, '').trim();
  const isTrustedLocalProxy =
    remote === '127.0.0.1' || remote === '::1' || remote === 'localhost';
  if (isTrustedLocalProxy) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim().replace(/^::ffff:/, '').slice(0, 64);
    }
    const fwd = req.headers['x-forwarded-for'];
    const rawFwd = Array.isArray(fwd)
      ? fwd[0]
      : typeof fwd === 'string'
        ? fwd.split(',')[0]
        : '';
    if (rawFwd && rawFwd.trim()) {
      return rawFwd.trim().replace(/^::ffff:/, '').slice(0, 64);
    }
  }
  const direct = (remote || req.ip || '').replace(/^::ffff:/, '').trim();
  return direct.slice(0, 64) || 'local';
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^::ffff:/, '');
  if (!clean || clean === 'local' || clean === 'localhost' || clean === '::1') return true;
  if (clean.startsWith('127.') || clean.startsWith('192.168.') || clean.startsWith('10.')) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)) return true;
  if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true;
  return false;
}

function isSameHouseholdIp(storedIp: string | undefined, currentIp: string): boolean {
  if (!storedIp) return true;
  const a = storedIp.trim().toLowerCase().replace(/^::ffff:/, '');
  const b = currentIp.trim().toLowerCase().replace(/^::ffff:/, '');
  if (!a || !b) return true;
  if (a === b) return true;
  if (isPrivateOrLoopbackIp(a) && isPrivateOrLoopbackIp(b)) return true;
  return false;
}

function isCanClaimInitialOwner(
  req: Request,
  settings: StoredSettings,
  suppliedOwnerPin?: string
): boolean {
  const users = readUsers();
  if (users.some((u) => u.role === 'admin' && u.status === 'active')) {
    return false;
  }
  const envPin = (process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN)?.trim();
  if (envPin || (settings.privacy.pinEnabled && settings.privacy.pinHash)) {
    if (suppliedOwnerPin && verifyPin(suppliedOwnerPin, settings)) {
      return true;
    }
    if (envPin) return false;
  }
  const remote = (req.socket.remoteAddress || '').replace(/^::ffff:/, '').trim();
  const hasForwarded = Boolean(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip']);
  if ((remote === '127.0.0.1' || remote === '::1') && !hasForwarded) {
    return true;
  }
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.split(':')[0] : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer : '';
  const isClientOrTvMode =
    req.query.mode === 'client' ||
    req.query.mode === 'tv' ||
    /[?&]mode=(client|tv)\b/i.test(referer);
  if (/\.run\.app$/i.test(hostHeader) && !isClientOrTvMode) {
    return true;
  }
  return false;
}

function parseDeviceFromRequest(
  req: Request,
  userId: string,
  override?: { deviceId?: string; deviceName?: string; deviceType?: DeviceType }
): {
  deviceId: string;
  deviceName: string;
  deviceType: DeviceType;
  browserOrApp: string;
  osName: string;
  ipAddress: string;
} {
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const ipAddress = extractClientIp(req);

  let osName = 'Inconnu';
  let defaultType: DeviceType = 'web';
  if (/AFT[A-Z0-9]+|FireTV|Silk/i.test(ua)) {
    osName = 'Fire OS (Amazon Fire TV)';
    defaultType = 'firestick';
  } else if (/Android/i.test(ua)) {
    osName = 'Android';
    defaultType = 'android';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    osName = 'iOS / iPadOS';
    defaultType = 'ios';
  } else if (/Windows/i.test(ua)) {
    osName = 'Windows';
    defaultType = 'windows';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    osName = 'macOS';
    defaultType = 'macos';
  } else if (/Linux/i.test(ua)) {
    osName = 'Linux';
    defaultType = 'linux';
  }

  let browserOrApp = 'Navigateur Web';
  if (/PlayOn|LibreStream/i.test(ua)) browserOrApp = 'Client PlayOn';
  else if (/Edg\//i.test(ua)) browserOrApp = 'Microsoft Edge';
  else if (/Firefox\//i.test(ua)) browserOrApp = 'Firefox';
  else if (/Chrome\//i.test(ua)) browserOrApp = 'Chrome';
  else if (/Safari\//i.test(ua)) browserOrApp = 'Safari';
  else if (/curl|node/i.test(ua)) browserOrApp = 'Client API / CLI';

  const headerDeviceId =
    typeof req.headers['x-device-id'] === 'string' ? req.headers['x-device-id'].trim() : '';
  const rawDeviceId = (override?.deviceId || headerDeviceId || '').trim();
  const deviceId = /^[a-zA-Z0-9_-]{4,64}$/.test(rawDeviceId)
    ? rawDeviceId
    : `ua-${crypto
        .createHash('sha256')
        .update(`${userId}:${osName}:${browserOrApp}:${ipAddress}`)
        .digest('hex')
        .slice(0, 12)}`;

  const validTypes: DeviceType[] = [
    'windows',
    'android',
    'firestick',
    'tv',
    'ios',
    'macos',
    'linux',
    'web',
  ];
  const deviceType =
    override?.deviceType && validTypes.includes(override.deviceType)
      ? override.deviceType
      : defaultType;

  const headerDeviceName =
    typeof req.headers['x-device-name'] === 'string'
      ? req.headers['x-device-name'].replace(/[\r\n<>]/g, '').trim()
      : '';
  const cleanOverrideName =
    typeof override?.deviceName === 'string'
      ? override.deviceName.replace(/[\r\n<>]/g, '').trim()
      : '';
  const deviceName = (cleanOverrideName || headerDeviceName || `${osName} · ${browserOrApp}`).slice(
    0,
    64
  );

  return {
    deviceId,
    deviceName,
    deviceType,
    browserOrApp,
    osName,
    ipAddress,
  };
}

function upsertUserDevice(
  req: Request,
  userId: string,
  extras?: {
    deviceId?: string;
    deviceName?: string;
    deviceType?: DeviceType;
    lastMediaTitle?: string;
  }
): UserDeviceInfo {
  const parsed = parseDeviceFromRequest(req, userId, extras);
  const devices = readDevices();
  const nowIso = new Date().toISOString();
  const idx = devices.findIndex((d) => d.userId === userId && d.id === parsed.deviceId);
  if (idx >= 0) {
    const updated: UserDeviceInfo = {
      ...devices[idx],
      deviceName: parsed.deviceName || devices[idx].deviceName,
      deviceType: parsed.deviceType,
      browserOrApp: parsed.browserOrApp,
      osName: parsed.osName,
      ipAddress: parsed.ipAddress,
      lastSeenAt: nowIso,
      lastMediaTitle: extras?.lastMediaTitle || devices[idx].lastMediaTitle,
      isOnline: true,
    };
    devices[idx] = updated;
    writeDevices(devices);
    return updated;
  }
  const created: UserDeviceInfo = {
    id: parsed.deviceId,
    userId,
    deviceName: parsed.deviceName,
    deviceType: parsed.deviceType,
    browserOrApp: parsed.browserOrApp,
    osName: parsed.osName,
    ipAddress: parsed.ipAddress,
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
    lastMediaTitle: extras?.lastMediaTitle,
    isOnline: true,
  };
  devices.push(created);
  writeDevices(devices);
  return created;
}

const livePlaybackSessions = new Map<string, LivePlaybackSession>();

function getActiveLivePlaybackSessions(): LivePlaybackSession[] {
  const now = Date.now();
  const active: LivePlaybackSession[] = [];
  for (const [key, session] of livePlaybackSessions.entries()) {
    if (now - session.updatedAt > 60_000) {
      livePlaybackSessions.delete(key);
    } else {
      active.push(session);
    }
  }
  return active;
}

function compareSemver(a: string, b: string): number {
  const cleanA = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const cleanB = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(cleanA.length, cleanB.length, 3);
  for (let i = 0; i < len; i++) {
    const va = cleanA[i] || 0;
    const vb = cleanB[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function isUserAccessExpired(u: { role: UserRole; accessExpiresAt?: string | null }): boolean {
  if (u.role === 'admin' || !u.accessExpiresAt) return false;
  const expMs = Date.parse(u.accessExpiresAt);
  return Number.isFinite(expMs) && expMs <= Date.now();
}

function sanitizeProfileAllowedCategories(
  raw: unknown,
  parentUser?: PublicUser | null
): MediaCategory[] | null {
  const parentCaps =
    parentUser && parentUser.role !== 'admin' && Array.isArray(parentUser.allowedCategories)
      ? parentUser.allowedCategories
      : null;

  if (raw === null || raw === undefined) {
    return parentCaps ? [...parentCaps] : null;
  }
  if (!Array.isArray(raw)) {
    return parentCaps ? [...parentCaps] : null;
  }
  const valid = Array.from(
    new Set(
      raw.filter(
        (cat): cat is MediaCategory =>
          typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
      )
    )
  );
  if (parentCaps) {
    return valid.filter((cat) => parentCaps.includes(cat));
  }
  return valid;
}

function getActiveProfileForRequest(
  req: Request,
  user: PublicUser | null,
  ticketProfileId?: string
): StoredFamilyProfile | null {
  const headerProfileId =
    typeof req.headers['x-profile-id'] === 'string' ? req.headers['x-profile-id'].trim() : '';
  const queryProfileId =
    typeof req.query.profileId === 'string' ? req.query.profileId.trim() : '';
  const targetId = ticketProfileId || headerProfileId || queryProfileId;
  if (!targetId) return null;
  const ownerUserId = user?.id || 'household';
  const profiles = readFamilyProfiles();
  return profiles.find((p) => p.ownerUserId === ownerUserId && p.id === targetId) || null;
}

function canUserAccessMediaItem(
  user: PublicUser | null,
  item: MediaItem,
  settings: StoredSettings,
  activeProfile?: FamilyProfile | null
): boolean {
  if (
    activeProfile &&
    Array.isArray(activeProfile.allowedCategories) &&
    !activeProfile.allowedCategories.includes(item.category)
  ) {
    return false;
  }
  if (user?.role === 'admin') return true;
  if (settings.privacy.requireAuthForMedia && item.visibility === 'localhost') {
    return false;
  }
  if (user) {
    if (
      Array.isArray(user.allowedCategories) &&
      !user.allowedCategories.includes(item.category)
    ) {
      return false;
    }
    if (
      Array.isArray(user.allowedMediaIds) &&
      !user.allowedMediaIds.includes(item.id)
    ) {
      return false;
    }
  }
  return true;
}

const DEFAULT_CLIENT_PERMISSIONS: ClientPermissions = {
  canWatchMedia: true,
  canDownloadOffline: true,
  canCastTv: true,
  canUseWatchParty: true,
  canManageProfiles: true,
  canChangeTranscode: true,
  canViewHistory: true,
  canSeeDiscover: true,
};

function normalizeClientPermissions(
  input?: Partial<ClientPermissions> | null
): ClientPermissions {
  return {
    canWatchMedia: input?.canWatchMedia !== false,
    canDownloadOffline: input?.canDownloadOffline !== false,
    canCastTv: input?.canCastTv !== false,
    canUseWatchParty: input?.canUseWatchParty !== false,
    canManageProfiles: input?.canManageProfiles !== false,
    canChangeTranscode: input?.canChangeTranscode !== false,
    canViewHistory: input?.canViewHistory !== false,
    canSeeDiscover: input?.canSeeDiscover !== false,
  };
}

function hasClientPermission(
  user: PublicUser | null,
  perm: keyof ClientPermissions
): boolean {
  if (!user || user.role === 'admin') return true;
  if (!user.permissions) return true;
  return user.permissions[perm] !== false;
}

function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    status: u.status,
    approvalStatus: u.approvalStatus || 'approved',
    inviteCode: u.inviteCode,
    inviteCodeId: u.inviteCodeId,
    approvedByHost: u.approvedByHost,
    adminValidatedByOwner: u.adminValidatedByOwner,
    parentUserId: u.parentUserId,
    householdIp: u.householdIp,
    householdLocked: u.householdLocked,
    accessDaysLimit: u.accessDaysLimit ?? null,
    accessExpiresAt: u.accessExpiresAt ?? null,
    allowedCategories: Array.isArray(u.allowedCategories) ? u.allowedCategories : null,
    allowedMediaIds: Array.isArray(u.allowedMediaIds) ? u.allowedMediaIds : null,
    permissions:
      u.role === 'admin'
        ? { ...DEFAULT_CLIENT_PERMISSIONS }
        : normalizeClientPermissions(u.permissions),
    createdAt: u.createdAt,
  };
}

function hashSecret(secret: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifySecret(secret: string, salt: string, expectedHash: string): boolean {
  if (!salt || !expectedHash) return false;
  const { hash } = hashSecret(secret, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

interface TokenClaims {
  sub: string;
  role: UserRole;
  username: string;
  tv?: number;
  exp: number;
}

function createUserToken(user: {
  id: string;
  role: UserRole;
  username: string;
  tokenVersion?: number;
}): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      username: user.username,
      tv: user.tokenVersion ?? 0,
      exp: Date.now() + 1000 * 60 * 60 * 24,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUserToken(token: string | undefined): TokenClaims | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as TokenClaims;
    if (typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

// Media-scoped short-lived stream ticket (so <video src> doesn't carry user Bearer token)
function createMediaStreamTicket(mediaId: string, userId: string, profileId?: string): string {
  const tokenVersion =
    userId === 'pin-admin'
      ? 0
      : readUsers().find((u) => u.id === userId)?.tokenVersion ?? 0;
  const payload = Buffer.from(
    JSON.stringify({
      mid: mediaId,
      sub: userId,
      pid: profileId || undefined,
      tv: tokenVersion,
      exp: Date.now() + 1000 * 60 * 120,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(`stream:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyMediaStreamTicketWithProfile(
  ticket: string | undefined,
  mediaId: string
): { user: PublicUser; profileId?: string } | null {
  if (!ticket) return null;
  const parts = ticket.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(`stream:${payload}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { mid?: string; sub?: string; pid?: string; tv?: number; exp?: number };
    if (decoded.mid !== mediaId || !decoded.sub || !decoded.exp || decoded.exp <= Date.now()) {
      return null;
    }
    if (decoded.sub === 'pin-admin') {
      return {
        user: {
          id: 'pin-admin',
          username: 'admin',
          displayName: 'Hôte Administrateur',
          role: 'admin',
          status: 'active',
          createdAt: new Date().toISOString(),
        },
        profileId: decoded.pid,
      };
    }
    const users = readUsers();
    const user = users.find(
      (u) =>
        u.id === decoded.sub &&
        u.status === 'active' &&
        !isUserAccessExpired(u) &&
        (decoded.tv ?? 0) === (u.tokenVersion ?? 0)
    );
    if (!user) return null;
    return { user: toPublicUser(user), profileId: decoded.pid };
  } catch {
    return null;
  }
}

function verifyMediaStreamTicket(ticket: string | undefined, mediaId: string): PublicUser | null {
  return verifyMediaStreamTicketWithProfile(ticket, mediaId)?.user || null;
}

function parseCookieHeader(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'string') return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const xfProto = req.headers['x-forwarded-proto'];
  if (typeof xfProto === 'string') {
    return xfProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function setSessionCookie(res: Response, req: Request, token: string): void {
  const https = isHttpsRequest(req);
  const parts = [
    `playon_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    https ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=2592000',
  ];
  if (https) {
    parts.push('Secure');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response, req: Request): void {
  const https = isHttpsRequest(req);
  const parts = [
    'playon_session=',
    'Path=/',
    'HttpOnly',
    https ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=0',
  ];
  if (https) {
    parts.push('Secure');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function extractBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookieHeader(req);
  if (cookies.playon_session) {
    return cookies.playon_session.trim();
  }
  return undefined;
}

function getAuthenticatedUser(req: Request): PublicUser | null {
  const claims = verifyUserToken(extractBearerToken(req));
  if (!claims) return null;
  if (claims.sub === 'pin-admin') {
    return {
      id: 'pin-admin',
      username: 'admin',
      displayName: 'Hôte Administrateur',
      role: 'admin',
      status: 'active',
      createdAt: new Date().toISOString(),
    };
  }
  const users = readUsers();
  const found = users.find(
    (u) =>
      u.id === claims.sub &&
      u.status === 'active' &&
      !isUserAccessExpired(u) &&
      (claims.tv ?? 0) === (u.tokenVersion ?? 0)
  );
  if (!found) return null;
  if (found.parentUserId) {
    const parentUser = users.find((u) => u.id === found.parentUserId);
    if (!parentUser || parentUser.status !== 'active' || isUserAccessExpired(parentUser)) {
      return null;
    }
  }
  if (
    found.role !== 'admin' &&
    found.householdLocked &&
    found.householdIp &&
    !isSameHouseholdIp(found.householdIp, extractClientIp(req))
  ) {
    return null;
  }
  return toPublicUser(found);
}

function verifyPin(pin: string, settings: StoredSettings): boolean {
  const envPin = (process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN)?.trim();
  if (envPin) {
    const a = Buffer.from(pin);
    const b = Buffer.from(envPin);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return verifySecret(pin, settings.privacy.pinSalt, settings.privacy.pinHash);
}

function hasAnyAdminConfigured(settings: StoredSettings): boolean {
  const users = readUsers();
  return (
    users.some((u) => u.role === 'admin' && u.status === 'active') ||
    Boolean((process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN)?.trim()) ||
    (settings.privacy.pinEnabled && Boolean(settings.privacy.pinHash))
  );
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const users = readUsers();
  const hasAdminAccount = users.some((u) => u.role === 'admin' && u.status === 'active');
  if (!hasAdminAccount) {
    res.status(401).json({
      error: 'Compte administrateur requis (identifiant et mot de passe).',
    });
    return;
  }
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({
      error: 'Connexion administrateur requise (identifiant et mot de passe).',
    });
    return;
  }
  if (user.role !== 'admin' || user.id === 'pin-admin') {
    res.status(403).json({
      error: 'Accès réservé à un utilisateur Administrateur connecté avec identifiant et mot de passe.',
    });
    return;
  }
  next();
}

function requireMediaViewer(req: Request, res: Response, next: NextFunction): void {
  const settings = readSettings();
  if (!settings.privacy.requireAuthForMedia) {
    next();
    return;
  }
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Connectez-vous ou créez un compte pour accéder aux médias.' });
    return;
  }
  next();
}

function isPathInsideDir(candidatePath: string, rootDir: string): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedRoot = path.resolve(rootDir);
  if (process.platform === 'win32') {
    const c = resolvedCandidate.toLowerCase();
    const r = resolvedRoot.toLowerCase();
    const prefix = r.endsWith(path.sep) ? r : r + path.sep;
    return c === r || c.startsWith(prefix);
  }
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(prefix);
}

function resolveMediaFilePath(item: MediaItem, folders: HostFolderEntry[]): string | null {
  if (item.sourcePath) {
    const resolvedSource = path.resolve(item.sourcePath);
    const inAllowedRoot =
      isPathInsideDir(resolvedSource, UPLOADS_DIR) ||
      folders.some((folder) => isPathInsideDir(resolvedSource, folder.path));
    if (inAllowedRoot && fs.existsSync(resolvedSource)) {
      return resolvedSource;
    }
    return null;
  }

  if (!item.filename || item.filename.includes('\0') || path.isAbsolute(item.filename)) {
    return null;
  }
  const baseDir = item.isSample ? SAMPLES_DIR : UPLOADS_DIR;
  const resolved = path.resolve(baseDir, item.filename);
  if (!isPathInsideDir(resolved, baseDir) || resolved === path.resolve(baseDir)) {
    return null;
  }
  return resolved;
}

function sanitizeEditableFilename(
  rawName: string,
  fallbackExt: string
): { filename?: string; error?: string } {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return { error: 'Le nom du fichier ne peut pas être vide.' };
  }
  if (
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    /[<>:"|?*\x00-\x1f]/.test(trimmed)
  ) {
    return { error: 'Nom de fichier invalide (caractères interdits ou séparateurs de chemin).' };
  }
  const parsedExt = path.extname(trimmed).toLowerCase();
  const finalName = parsedExt ? trimmed : `${trimmed}${fallbackExt}`;
  const finalExt = path.extname(finalName).toLowerCase();
  if (!MEDIA_EXTS.has(finalExt)) {
    return {
      error: `Extension multimédia non prise en charge (${finalExt || 'aucune'}). Conservez ${fallbackExt}.`,
    };
  }
  if (finalName.length > 180) {
    return { error: 'Le nom du fichier dépasse 180 caractères.' };
  }
  return { filename: finalName };
}

function moveFileInPlace(oldPath: string, newPath: string): void {
  const targetDir = path.dirname(newPath);
  fs.mkdirSync(targetDir, { recursive: true });
  try {
    fs.renameSync(oldPath, newPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'EXDEV') throw err;
    const tmpPath = path.resolve(targetDir, `.playon-move-${Date.now()}-${path.basename(newPath)}`);
    try {
      fs.copyFileSync(oldPath, tmpPath);
      fs.renameSync(tmpPath, newPath);
      fs.unlinkSync(oldPath);
    } catch (copyErr) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup error
        }
      }
      throw copyErr;
    }
  }
}

function cleanupReplacedCoverFile(
  oldUrl: string | undefined,
  catalog: MediaItem[],
  excludeId: string
): void {
  if (!oldUrl || !oldUrl.startsWith('/api/covers/')) return;
  const filename = oldUrl.slice('/api/covers/'.length);
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return;
  const stillReferenced = catalog.some(
    (entry) =>
      entry.id !== excludeId &&
      (entry.posterUrl === oldUrl || entry.backdropUrl === oldUrl)
  );
  if (stillReferenced) return;
  const resolved = path.resolve(COVERS_DIR, filename);
  if (resolved.startsWith(COVERS_DIR + path.sep) && fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch {
      // Ignore unlink error
    }
  }
  for (const w of COVER_THUMB_WIDTHS) {
    const thumbName = `${filename}.w${w}.jpg`;
    knownThumbFiles.delete(thumbName);
    const thumbPath = path.resolve(COVERS_THUMBS_DIR, thumbName);
    if (thumbPath.startsWith(COVERS_THUMBS_DIR + path.sep) && fs.existsSync(thumbPath)) {
      try {
        fs.unlinkSync(thumbPath);
      } catch {
        // Ignore
      }
    }
  }
}

interface WindowsSourceSidecar {
  title?: string;
  subtitle?: string;
  description?: string;
  category?: MediaCategory;
  genre?: string;
  year?: number;
  releaseDate?: string;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  artistName?: string;
  actors?: string[];
  visibility?: PrivacyVisibility;
  posterUrl?: string;
  backdropUrl?: string;
  posterLocalFile?: string;
  backdropLocalFile?: string;
  metadataSource?: string;
  updatedAt?: string;
}

function getWindowsSidecarPaths(mediaFilePath: string): {
  metaDir: string;
  baseName: string;
  jsonPath: string;
} {
  const dir = path.dirname(mediaFilePath);
  const baseName = path.basename(mediaFilePath);
  const metaDir = path.join(dir, '.playon-meta');
  return {
    metaDir,
    baseName,
    jsonPath: path.join(metaDir, `${baseName}.json`),
  };
}

function cleanupOldSidecarImages(metaDir: string, prefix: string, keepFileName?: string): void {
  if (!fs.existsSync(metaDir)) return;
  try {
    for (const entry of fs.readdirSync(metaDir)) {
      if (entry.startsWith(prefix) && entry !== keepFileName) {
        try {
          fs.unlinkSync(path.join(metaDir, entry));
        } catch {
          // Ignore old sidecar image unlink error
        }
      }
    }
  } catch {
    // Ignore readdir error
  }
}

function readWindowsSourceSidecar(mediaFilePath: string): WindowsSourceSidecar | null {
  try {
    const { jsonPath } = getWindowsSidecarPaths(mediaFilePath);
    if (!fs.existsSync(jsonPath)) return null;
    const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as WindowsSourceSidecar;
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

function writeWindowsSourceSidecar(
  item: MediaItem,
  folders: HostFolderEntry[],
  opts?: { copyCovers?: boolean }
): void {
  if (item.isSample || item.originType === 'url') return;
  const mediaFilePath = resolveMediaFilePath(item, folders);
  if (!mediaFilePath || !fs.existsSync(mediaFilePath)) return;

  try {
    const { metaDir, baseName, jsonPath } = getWindowsSidecarPaths(mediaFilePath);
    fs.mkdirSync(metaDir, { recursive: true });

    const existing = readWindowsSourceSidecar(mediaFilePath) || {};
    let posterLocalFile = existing.posterLocalFile;
    let backdropLocalFile = existing.backdropLocalFile;

    if (opts?.copyCovers !== false) {
      if (item.posterUrl && item.posterUrl.startsWith('/api/covers/')) {
        const coverName = item.posterUrl.slice('/api/covers/'.length);
        const srcCover = path.resolve(COVERS_DIR, coverName);
        if (srcCover.startsWith(COVERS_DIR + path.sep) && fs.existsSync(srcCover)) {
          const ext = path.extname(coverName) || '.jpg';
          const targetName = `${baseName}.poster${ext}`;
          const destCover = path.join(metaDir, targetName);
          cleanupOldSidecarImages(metaDir, `${baseName}.poster.`, targetName);
          fs.copyFileSync(srcCover, destCover);
          posterLocalFile = targetName;
        }
      } else if (!item.posterUrl) {
        cleanupOldSidecarImages(metaDir, `${baseName}.poster.`);
        posterLocalFile = undefined;
      }

      if (item.backdropUrl && item.backdropUrl.startsWith('/api/covers/')) {
        const bannerName = item.backdropUrl.slice('/api/covers/'.length);
        const srcBanner = path.resolve(COVERS_DIR, bannerName);
        if (srcBanner.startsWith(COVERS_DIR + path.sep) && fs.existsSync(srcBanner)) {
          const ext = path.extname(bannerName) || '.jpg';
          const targetName = `${baseName}.backdrop${ext}`;
          const destBanner = path.join(metaDir, targetName);
          cleanupOldSidecarImages(metaDir, `${baseName}.backdrop.`, targetName);
          fs.copyFileSync(srcBanner, destBanner);
          backdropLocalFile = targetName;
        }
      } else if (!item.backdropUrl) {
        cleanupOldSidecarImages(metaDir, `${baseName}.backdrop.`);
        backdropLocalFile = undefined;
      }
    }

    const payload: WindowsSourceSidecar = {
      title: item.title,
      subtitle: item.subtitle,
      description: item.description,
      category: item.category,
      genre: item.genre,
      year: item.year,
      releaseDate: item.releaseDate,
      seriesName: item.seriesName,
      seasonNumber: item.seasonNumber,
      episodeNumber: item.episodeNumber,
      artistName: item.artistName,
      actors: item.actors,
      visibility: item.visibility,
      posterUrl: item.posterUrl,
      backdropUrl: item.backdropUrl,
      posterLocalFile,
      backdropLocalFile,
      metadataSource: item.metadataSource || 'Manuel',
      updatedAt: new Date().toISOString(),
    };

    const tmpPath = `${jsonPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, jsonPath);
  } catch {
    // Non-fatal if source folder is read-only
  }
}

function ensureCoverFileFromSidecar(
  metaDir: string,
  localFileName: string | undefined,
  currentUrl: string | undefined,
  coverPrefix: string
): string | undefined {
  if (currentUrl && currentUrl.startsWith('/api/covers/')) {
    const existingName = currentUrl.slice('/api/covers/'.length);
    const existingPath = path.resolve(COVERS_DIR, existingName);
    if (existingPath.startsWith(COVERS_DIR + path.sep) && fs.existsSync(existingPath)) {
      return currentUrl;
    }
  }
  if (!localFileName) return currentUrl;
  const sidecarImgPath = path.join(metaDir, localFileName);
  if (!fs.existsSync(sidecarImgPath)) return currentUrl;
  try {
    const ext = path.extname(localFileName) || '.jpg';
    const cachedName = `${coverPrefix}${ext}`;
    const destPath = path.resolve(COVERS_DIR, cachedName);
    if (destPath.startsWith(COVERS_DIR + path.sep)) {
      if (!fs.existsSync(destPath)) {
        fs.copyFileSync(sidecarImgPath, destPath);
      } else {
        const sStat = fs.statSync(sidecarImgPath);
        const dStat = fs.statSync(destPath);
        if (sStat.mtimeMs > dStat.mtimeMs || sStat.size !== dStat.size) {
          fs.copyFileSync(sidecarImgPath, destPath);
        }
      }
      return `/api/covers/${cachedName}`;
    }
  } catch {
    // Ignore copy fallback error
  }
  return currentUrl;
}

function applyWindowsSourceSidecarToItem(item: MediaItem, mediaFilePath: string): MediaItem {
  const sidecar = readWindowsSourceSidecar(mediaFilePath);
  if (!sidecar) return item;

  const { metaDir } = getWindowsSidecarPaths(mediaFilePath);
  const restoredPoster = ensureCoverFileFromSidecar(
    metaDir,
    sidecar.posterLocalFile,
    sidecar.posterUrl || item.posterUrl,
    `${item.id}-poster`
  );
  const restoredBackdrop = ensureCoverFileFromSidecar(
    metaDir,
    sidecar.backdropLocalFile,
    sidecar.backdropUrl || item.backdropUrl,
    `${item.id}-backdrop`
  );

  return {
    ...item,
    title: sidecar.title?.trim() ? sidecar.title.trim() : item.title,
    subtitle: typeof sidecar.subtitle === 'string' ? sidecar.subtitle : item.subtitle,
    description: typeof sidecar.description === 'string' ? sidecar.description : item.description,
    category:
      sidecar.category && ALLOWED_CATEGORIES.includes(sidecar.category)
        ? sidecar.category
        : item.category,
    genre:
      typeof sidecar.genre === 'string'
        ? formatGenreLabel(sidecar.genre) || undefined
        : item.genre,
    year:
      typeof sidecar.year === 'number' && sidecar.year >= 1900 && sidecar.year <= 2100
        ? sidecar.year
        : item.year,
    releaseDate: sidecar.releaseDate ?? item.releaseDate,
    seriesName: sidecar.seriesName ?? item.seriesName,
    seasonNumber: sidecar.seasonNumber ?? item.seasonNumber,
    episodeNumber: sidecar.episodeNumber ?? item.episodeNumber,
    artistName: sidecar.artistName ?? item.artistName,
    actors: Array.isArray(sidecar.actors) ? sidecar.actors : item.actors,
    visibility:
      sidecar.visibility === 'localhost' ||
      sidecar.visibility === 'lan' ||
      sidecar.visibility === 'external'
        ? sidecar.visibility
        : item.visibility,
    posterUrl: restoredPoster ?? item.posterUrl,
    backdropUrl: restoredBackdrop ?? item.backdropUrl,
    metadataSource: sidecar.metadataSource || 'Manuel',
  };
}

function moveWindowsSourceSidecar(oldFilePath: string, newFilePath: string): void {
  try {
    const oldPaths = getWindowsSidecarPaths(oldFilePath);
    const newPaths = getWindowsSidecarPaths(newFilePath);
    if (!fs.existsSync(oldPaths.jsonPath)) return;

    fs.mkdirSync(newPaths.metaDir, { recursive: true });
    const sidecar = readWindowsSourceSidecar(oldFilePath) || {};

    if (sidecar.posterLocalFile) {
      const oldPoster = path.join(oldPaths.metaDir, sidecar.posterLocalFile);
      const ext = path.extname(sidecar.posterLocalFile) || '.jpg';
      const nextPosterName = `${newPaths.baseName}.poster${ext}`;
      if (fs.existsSync(oldPoster)) {
        moveFileInPlace(oldPoster, path.join(newPaths.metaDir, nextPosterName));
        sidecar.posterLocalFile = nextPosterName;
      }
    }
    if (sidecar.backdropLocalFile) {
      const oldBackdrop = path.join(oldPaths.metaDir, sidecar.backdropLocalFile);
      const ext = path.extname(sidecar.backdropLocalFile) || '.jpg';
      const nextBackdropName = `${newPaths.baseName}.backdrop${ext}`;
      if (fs.existsSync(oldBackdrop)) {
        moveFileInPlace(oldBackdrop, path.join(newPaths.metaDir, nextBackdropName));
        sidecar.backdropLocalFile = nextBackdropName;
      }
    }

    fs.writeFileSync(newPaths.jsonPath, JSON.stringify(sidecar, null, 2), 'utf8');
    if (oldPaths.jsonPath !== newPaths.jsonPath && fs.existsSync(oldPaths.jsonPath)) {
      fs.unlinkSync(oldPaths.jsonPath);
    }
  } catch {
    // Non-fatal sidecar move error
  }
}

function deleteWindowsSourceSidecar(mediaFilePath: string): void {
  try {
    const { metaDir, baseName, jsonPath } = getWindowsSidecarPaths(mediaFilePath);
    if (fs.existsSync(jsonPath)) fs.unlinkSync(jsonPath);
    cleanupOldSidecarImages(metaDir, `${baseName}.poster.`);
    cleanupOldSidecarImages(metaDir, `${baseName}.backdrop.`);
  } catch {
    // Ignore sidecar cleanup error
  }
}

function collectMediaFilesRecursive(rootDir: string, maxDepth = 6): string[] {
  const results: string[] = [];
  const skipDirs = new Set([
    '$recycle.bin',
    'system volume information',
    'node_modules',
    'windows',
    'program files',
    'program files (x86)',
  ]);

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.resolve(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name.toLowerCase())) {
          walk(fullPath, depth + 1);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (MEDIA_EXTS.has(ext)) {
          results.push(fullPath);
        }
      }
    }
  };

  walk(rootDir, 0);
  return results;
}

const metadataLookupCooldown = new Map<string, number>();
const METADATA_COOLDOWN_MS = 20 * 60 * 1000;

function isManualMetadataLocked(item: MediaItem): boolean {
  return item.metadataSource === 'Upload local' || item.metadataSource === 'Manuel';
}

function isPlaceholderDescription(desc: string | undefined): boolean {
  if (!desc || !desc.trim()) return true;
  return (
    desc.startsWith('Indexé depuis ') ||
    desc.startsWith('Média hébergé localement')
  );
}

function getExplicitSourceYear(
  item: Pick<MediaItem, 'filename' | 'sourcePath' | 'title'>
): number | undefined {
  const filenameYear = item.filename ? extractExplicitYearFromText(item.filename) : undefined;
  if (filenameYear) return filenameYear;
  if (item.sourcePath) {
    const parentName = path.basename(path.dirname(item.sourcePath));
    const parentYear = extractExplicitYearFromText(parentName);
    if (parentYear) return parentYear;
  }
  return item.title ? extractExplicitYearFromText(item.title) : undefined;
}

function needsYearVerification(
  item: MediaItem,
  currentYear = new Date().getFullYear()
): boolean {
  if (isManualMetadataLocked(item)) return false;
  if (item.isSample || item.originType === 'url') return false;
  if (item.mediaKind === 'audio') return false;
  if (!item.year) return !item.yearVerified;
  if (item.year >= currentYear - 1 && !item.releaseDate && !getExplicitSourceYear(item)) {
    return !item.yearVerified;
  }
  return false;
}

async function applyMetadataCandidateToItem(
  item: MediaItem,
  candidate?: MetadataCandidate,
  opts?: { preserveTitle?: boolean; forceReplaceImages?: boolean }
): Promise<MediaItem> {
  const explicitYear = getExplicitSourceYear(item);
  let chosen = candidate;
  let extraReleaseDate: string | undefined;
  if (!chosen) {
    const query = item.seriesName || item.title;
    const candidates = await searchMetadataCandidates({
      query,
      category: item.category,
      year: explicitYear,
      mediaKind: item.mediaKind,
    });
    chosen = candidates.find((c) => c.posterUrl) || candidates[0];
    extraReleaseDate =
      chosen?.releaseDate || candidates.find((c) => c.releaseDate)?.releaseDate;
  } else {
    extraReleaseDate = chosen.releaseDate;
  }
  if (!chosen) return item;

  const shouldReplacePoster = opts?.forceReplaceImages || !item.posterUrl;
  const shouldReplaceBackdrop = opts?.forceReplaceImages || !item.backdropUrl;

  const [cachedPoster, cachedBackdrop] = await Promise.all([
    shouldReplacePoster && chosen.posterUrl
      ? cacheImageToCoversDir(chosen.posterUrl, `${item.id}-poster`, COVERS_DIR)
      : Promise.resolve(item.posterUrl || ''),
    shouldReplaceBackdrop && (chosen.backdropUrl || chosen.posterUrl)
      ? cacheImageToCoversDir(
          chosen.backdropUrl || chosen.posterUrl,
          `${item.id}-backdrop`,
          COVERS_DIR
        )
      : Promise.resolve(item.backdropUrl || ''),
  ]);

  const finalPoster = cachedPoster || item.posterUrl || '';
  const finalBackdrop = cachedBackdrop || finalPoster || item.backdropUrl;
  const keepTitle = Boolean(opts?.preserveTitle || item.seasonNumber || item.episodeNumber);
  const resolvedReleaseDate = chosen.releaseDate || extraReleaseDate || item.releaseDate;
  const resolvedYear =
    explicitYear ||
    chosen.year ||
    (resolvedReleaseDate ? Number(resolvedReleaseDate.slice(0, 4)) || 0 : 0);

  return {
    ...item,
    title: keepTitle ? item.title : chosen.title || item.title,
    year: resolvedYear,
    releaseDate: resolvedReleaseDate,
    yearVerified: Boolean(resolvedYear > 0 || resolvedReleaseDate),
    category: keepTitle ? item.category : chosen.category || item.category,
    description:
      !keepTitle || isPlaceholderDescription(item.description)
        ? chosen.description || item.description
        : item.description,
    seriesName: item.seriesName || chosen.seriesName,
    actors: chosen.actors?.length ? chosen.actors : item.actors,
    posterUrl: finalPoster,
    backdropUrl: finalBackdrop,
    metadataSource: chosen.source,
  };
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(workers);
}

function normalizeHostFolderPathInput(raw: string): string {
  let trimmed = raw.trim();
  while (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (trimmed.length > 1 && !/^[A-Za-z]:[\\/]$/.test(trimmed)) {
    trimmed = trimmed.replace(/[\\/]+$/, '');
  }
  return trimmed;
}

function normalizeSourcePathKey(filePath: string): string {
  const raw = filePath.trim();
  if (/^[A-Za-z]:[\\/]/.test(raw)) {
    return path.win32.normalize(raw).toLowerCase();
  }
  const resolved = path.resolve(raw);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

const backgroundEnrichState = {
  running: false,
  pendingCount: 0,
  completedCount: 0,
  lastUpdatedAt: 0,
};
const pendingEnrichIds = new Set<string>();
let backgroundEnrichQueued = false;

async function applyMetadataCandidateWithSharedCache(
  item: MediaItem,
  candidateCache: Map<string, Promise<MetadataCandidate | undefined>>,
  coverUrlCache: Map<string, Promise<string>>
): Promise<MediaItem> {
  const query = (item.seriesName || item.title || '').trim();
  if (!query) return item;

  const explicitYear = getExplicitSourceYear(item);
  const queryKey = `${query.toLowerCase()}|${item.category}|${item.seriesName ? '' : explicitYear || ''}|${item.mediaKind}`;
  let candidatePromise = candidateCache.get(queryKey);
  if (!candidatePromise) {
    candidatePromise = searchMetadataCandidates({
      query,
      category: item.category,
      year: item.seriesName ? undefined : explicitYear,
      mediaKind: item.mediaKind,
    })
      .then((candidates) => candidates.find((c) => c.posterUrl) || candidates[0])
      .catch(() => undefined);
    candidateCache.set(queryKey, candidatePromise);
  }
  const chosen = await candidatePromise;
  if (!chosen) return item;

  const getCachedCover = (remoteUrl: string, prefix: string): Promise<string> => {
    if (!remoteUrl) return Promise.resolve('');
    const hit = coverUrlCache.get(remoteUrl);
    if (hit) return hit;
    const p = cacheImageToCoversDir(remoteUrl, prefix, COVERS_DIR).catch(() => '');
    coverUrlCache.set(remoteUrl, p);
    return p;
  };

  const shouldReplacePoster = !item.posterUrl && Boolean(chosen.posterUrl);
  const shouldReplaceBackdrop = !item.backdropUrl && Boolean(chosen.backdropUrl || chosen.posterUrl);

  const [cachedPoster, cachedBackdrop] = await Promise.all([
    shouldReplacePoster
      ? getCachedCover(chosen.posterUrl!, `${item.id}-poster`)
      : Promise.resolve(item.posterUrl || ''),
    shouldReplaceBackdrop
      ? getCachedCover(chosen.backdropUrl || chosen.posterUrl || '', `${item.id}-backdrop`)
      : Promise.resolve(item.backdropUrl || ''),
  ]);

  const finalPoster = cachedPoster || item.posterUrl || '';
  const finalBackdrop = cachedBackdrop || finalPoster || item.backdropUrl;
  const resolvedReleaseDate = chosen.releaseDate || item.releaseDate;
  const resolvedYear =
    explicitYear ||
    chosen.year ||
    (resolvedReleaseDate ? Number(resolvedReleaseDate.slice(0, 4)) || 0 : 0);

  return {
    ...item,
    year: resolvedYear,
    releaseDate: resolvedReleaseDate,
    yearVerified: Boolean(resolvedYear > 0 || resolvedReleaseDate),
    description: isPlaceholderDescription(item.description)
      ? chosen.description || item.description
      : item.description,
    seriesName: item.seriesName || chosen.seriesName,
    actors: chosen.actors?.length ? chosen.actors : item.actors,
    posterUrl: finalPoster,
    backdropUrl: finalBackdrop,
    metadataSource: chosen.source,
  };
}

function flushEnrichedCatalogBatch(updates: Map<string, Partial<MediaItem>>): void {
  if (updates.size === 0) return;
  const latestCatalog = readCatalog();
  let changed = false;
  for (let i = 0; i < latestCatalog.length; i++) {
    const patch = updates.get(latestCatalog[i].id);
    if (!patch) continue;
    const current = latestCatalog[i];
    if (isManualMetadataLocked(current)) {
      const techOnly: Partial<MediaItem> = {};
      if (patch.durationSec !== undefined && !current.durationSec) techOnly.durationSec = patch.durationSec;
      if (patch.resolution !== undefined && (!current.resolution || current.resolution === 'Flux hôte' || current.resolution === 'Source locale')) techOnly.resolution = patch.resolution;
      if (patch.codec !== undefined) techOnly.codec = patch.codec;
      if (patch.videoCodec !== undefined && !current.videoCodec) techOnly.videoCodec = patch.videoCodec;
      if (patch.audioCodec !== undefined && !current.audioCodec) techOnly.audioCodec = patch.audioCodec;
      if (patch.container !== undefined && !current.container) techOnly.container = patch.container;
      if (patch.width !== undefined && !current.width) techOnly.width = patch.width;
      if (patch.height !== undefined && !current.height) techOnly.height = patch.height;
      if (patch.bitrateKbps !== undefined && !current.bitrateKbps) techOnly.bitrateKbps = patch.bitrateKbps;
      if (patch.isLosslessAudio !== undefined && current.isLosslessAudio === undefined) techOnly.isLosslessAudio = patch.isLosslessAudio;
      if (Object.keys(techOnly).length > 0) {
        latestCatalog[i] = { ...current, ...techOnly };
        changed = true;
      }
    } else {
      latestCatalog[i] = { ...current, ...patch };
      changed = true;
    }
  }
  updates.clear();
  if (changed) {
    writeCatalog(latestCatalog);
  }
}

async function runBackgroundEnrichLoop(): Promise<void> {
  if (backgroundEnrichState.running) {
    backgroundEnrichQueued = true;
    return;
  }
  backgroundEnrichState.running = true;
  try {
    do {
      backgroundEnrichQueued = false;
      const targetIds = Array.from(pendingEnrichIds);
      pendingEnrichIds.clear();
      if (targetIds.length === 0) continue;

      const snapshot = readCatalog();
      const targetSet = new Set(targetIds);
      const currentYear = new Date().getFullYear();
      const nowMs = Date.now();

      const targets = snapshot.filter((item) => {
        if (!targetSet.has(item.id)) return false;
        if (item.isSample || item.originType === 'url') return false;
        const needsProbe =
          Boolean(item.sourcePath || item.filename) &&
          (!item.durationSec || (!item.videoCodec && !item.audioCodec));
        const lastFail = metadataLookupCooldown.get(item.id);
        const canLookup =
          !isManualMetadataLocked(item) &&
          (!lastFail || nowMs - lastFail >= METADATA_COOLDOWN_MS) &&
          (!item.posterUrl ||
            !item.backdropUrl ||
            needsYearVerification(item, currentYear));
        return needsProbe || canLookup;
      });

      backgroundEnrichState.pendingCount = targets.length;
      backgroundEnrichState.completedCount = 0;

      const candidateCache = new Map<string, Promise<MetadataCandidate | undefined>>();
      const coverUrlCache = new Map<string, Promise<string>>();
      const pendingPatches = new Map<string, Partial<MediaItem>>();
      const folders = readHostFolders();

      await runWithConcurrency(targets, 4, async (target) => {
        const patch: Partial<MediaItem> = {};
        let workingItem = { ...target };

        const needsProbe =
          !workingItem.durationSec || (!workingItem.videoCodec && !workingItem.audioCodec);
        if (needsProbe) {
          const filePath = resolveMediaFilePath(workingItem, folders);
          if (filePath && fs.existsSync(filePath)) {
            const probed = await probeMediaFileAsync(filePath).catch(() => null);
            if (probed) {
              patch.durationSec = workingItem.durationSec || probed.durationSec;
              patch.resolution = probed.resolution || workingItem.resolution;
              patch.codec = probed.codec || workingItem.codec;
              patch.videoCodec = workingItem.videoCodec || probed.videoCodec;
              patch.audioCodec = workingItem.audioCodec || probed.audioCodec;
              patch.container = workingItem.container || probed.container;
              patch.width = workingItem.width || probed.width;
              patch.height = workingItem.height || probed.height;
              patch.bitrateKbps = workingItem.bitrateKbps || probed.bitrateKbps;
              patch.isLosslessAudio = workingItem.isLosslessAudio ?? probed.isLosslessAudio;
              workingItem = { ...workingItem, ...patch };
            }
          }
        }

        const lastFail = metadataLookupCooldown.get(workingItem.id);
        const canLookup =
          !isManualMetadataLocked(workingItem) &&
          (!lastFail || Date.now() - lastFail >= METADATA_COOLDOWN_MS) &&
          (!workingItem.posterUrl ||
            !workingItem.backdropUrl ||
            needsYearVerification(workingItem, currentYear));

        if (canLookup) {
          try {
            const enriched = await applyMetadataCandidateWithSharedCache(
              workingItem,
              candidateCache,
              coverUrlCache
            );
            const hasYearSignal =
              Boolean(enriched.releaseDate) ||
              (Boolean(enriched.year) && enriched.yearVerified === true);
            if (!enriched.posterUrl && !enriched.backdropUrl && !hasYearSignal) {
              metadataLookupCooldown.set(workingItem.id, Date.now());
              if (
                workingItem.year >= currentYear - 1 &&
                !workingItem.releaseDate &&
                !getExplicitSourceYear(workingItem)
              ) {
                patch.year = 0;
                patch.yearVerified = true;
              }
            } else {
              metadataLookupCooldown.delete(workingItem.id);
              patch.posterUrl = enriched.posterUrl;
              patch.backdropUrl = enriched.backdropUrl;
              patch.description = enriched.description;
              patch.actors = enriched.actors;
              patch.releaseDate = enriched.releaseDate;
              patch.seriesName = enriched.seriesName;
              patch.year = enriched.year;
              patch.yearVerified = enriched.yearVerified ?? true;
              patch.metadataSource = enriched.metadataSource;
            }
          } catch {
            metadataLookupCooldown.set(workingItem.id, Date.now());
          }
        }

        if (Object.keys(patch).length > 0) {
          pendingPatches.set(target.id, patch);
          if (pendingPatches.size >= 10) {
            flushEnrichedCatalogBatch(pendingPatches);
          }
        }
        backgroundEnrichState.completedCount += 1;
        backgroundEnrichState.lastUpdatedAt = Date.now();
      });

      flushEnrichedCatalogBatch(pendingPatches);
    } while (backgroundEnrichQueued || pendingEnrichIds.size > 0);
  } finally {
    backgroundEnrichState.running = false;
    backgroundEnrichState.pendingCount = 0;
    backgroundEnrichState.lastUpdatedAt = Date.now();
  }
}

function scheduleBackgroundSyncEnrich(ids: string[]): void {
  if (ids.length === 0) return;
  for (const id of ids) {
    pendingEnrichIds.add(id);
  }
  setImmediate(() => {
    runBackgroundEnrichLoop().catch(() => {});
  });
}

function scoreCatalogCandidateForDedup(item: MediaItem): number {
  let score = 0;
  if (isManualMetadataLocked(item)) score += 1000;
  if (item.posterUrl) score += 100;
  if (item.backdropUrl) score += 40;
  if (item.genre) score += 20;
  if (!isPlaceholderDescription(item.description)) score += 15;
  if (item.durationSec > 0) score += 10;
  return score;
}

function deduplicateCatalogItems(items: MediaItem[]): { items: MediaItem[]; removed: number } {
  const byId = new Map<string, number>();
  const bySource = new Map<string, number>();
  const deduped: MediaItem[] = [];
  let removed = 0;

  for (const item of items) {
    const idHit = byId.get(item.id);
    if (idHit !== undefined) {
      removed += 1;
      if (scoreCatalogCandidateForDedup(item) > scoreCatalogCandidateForDedup(deduped[idHit])) {
        deduped[idHit] = item;
      }
      continue;
    }
    const sourceKey = item.sourcePath ? normalizeSourcePathKey(item.sourcePath) : '';
    if (sourceKey) {
      const srcHit = bySource.get(sourceKey);
      if (srcHit !== undefined) {
        removed += 1;
        if (scoreCatalogCandidateForDedup(item) > scoreCatalogCandidateForDedup(deduped[srcHit])) {
          byId.delete(deduped[srcHit].id);
          deduped[srcHit] = item;
          byId.set(item.id, srcHit);
        }
        continue;
      }
    }
    const nextIdx = deduped.length;
    deduped.push(item);
    byId.set(item.id, nextIdx);
    if (sourceKey) bySource.set(sourceKey, nextIdx);
  }

  return { items: deduped, removed };
}

async function syncHostFoldersInternal(
  targetFolderId?: string,
  opts?: { skipBackgroundEnrich?: boolean }
): Promise<{
  syncedFolders: number;
  addedCount: number;
  removedCount: number;
  totalCount: number;
  items: MediaItem[];
  folders: HostFolderEntry[];
}> {
  const initialFolders = readHostFolders();
  const targetFolders = targetFolderId
    ? initialFolders.filter((f) => f.id === targetFolderId)
    : initialFolders;

  const existingFolders: HostFolderEntry[] = [];
  for (const folder of targetFolders) {
    const resolved = path.resolve(folder.path);
    let isDir = false;
    try {
      isDir = fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
    } catch {
      isDir = false;
    }
    folderExistsCache.set(folder.path.trim(), { exists: isDir, checkedAt: Date.now() });
    if (isDir) existingFolders.push(folder);
  }

  // Phase 1: fast filesystem scan & immediate atomic merge into latest catalog + folders
  const folderScannedResults = new Map<
    string,
    {
      folder: HostFolderEntry;
      resolvedDir: string;
      files: string[];
      dirMediaCounts: Map<string, number>;
      presentCount: number;
    }
  >();

  for (const folder of existingFolders) {
    const resolvedDir = path.resolve(folder.path);
    const files = collectMediaFilesRecursive(resolvedDir, 6);
    const dirMediaCounts = new Map<string, number>();
    for (const fPath of files) {
      const parent = path.dirname(fPath);
      dirMediaCounts.set(parent, (dirMediaCounts.get(parent) || 0) + 1);
    }
    folderScannedResults.set(folder.id, {
      folder,
      resolvedDir,
      files,
      dirMediaCounts,
      presentCount: files.length,
    });
  }

  const dedupedInitial = deduplicateCatalogItems(readCatalog());
  let catalog = dedupedInitial.items;
  let removedCount = dedupedInitial.removed;
  let updatedExistingCount = 0;

  if (existingFolders.length > 0) {
    const folderPrefixes = existingFolders.map((f) => {
      const resolved = normalizeSourcePathKey(f.path);
      return {
        folder: f,
        prefix: resolved.endsWith(path.sep) ? resolved : resolved + path.sep,
      };
    });

    catalog = catalog.filter((item) => {
      if (!item.sourcePath) return true;
      const normalizedSource = normalizeSourcePathKey(item.sourcePath);
      const belongsToSyncedFolder = folderPrefixes.some((fp) =>
        normalizedSource.startsWith(fp.prefix)
      );
      if (belongsToSyncedFolder && !fs.existsSync(path.resolve(item.sourcePath))) {
        removedCount += 1;
        return false;
      }
      return true;
    });
  }

  const bySourcePath = new Map<string, number>();
  for (let i = 0; i < catalog.length; i++) {
    const sp = catalog[i].sourcePath;
    if (sp) {
      bySourcePath.set(normalizeSourcePathKey(sp), i);
    }
  }

  const newlyAdded: MediaItem[] = [];
  const existingNeedEnrichIds: string[] = [];

  for (const { folder, resolvedDir, files, dirMediaCounts } of folderScannedResults.values()) {
    const prefix = normalizeSourcePathKey(resolvedDir);
    const normalizedPrefix = prefix.endsWith(path.sep) ? prefix : prefix + path.sep;

    for (const fullFilePath of files) {
      const key = normalizeSourcePathKey(fullFilePath);
      if (!key.startsWith(normalizedPrefix)) continue;

      const existingIdx = bySourcePath.get(key);
      if (existingIdx !== undefined) {
        let existingMatch = catalog[existingIdx];
        let touched = false;
        if (
          existingMatch.sourceFolderId !== folder.id ||
          existingMatch.sourceLabel !== folder.label ||
          existingMatch.originType !== 'host-folder'
        ) {
          existingMatch.sourceFolderId = folder.id;
          existingMatch.sourceLabel = folder.label;
          existingMatch.originType = 'host-folder';
          touched = true;
        }
        try {
          const st = fs.statSync(fullFilePath);
          if (st.size !== existingMatch.sizeBytes) {
            existingMatch.sizeBytes = st.size;
            touched = true;
          }
        } catch {
          // Ignore stat error
        }
        // Preserve or restore manual edits stored directly in the Windows source directory
        const withSidecar = applyWindowsSourceSidecarToItem(existingMatch, fullFilePath);
        if (
          withSidecar.title !== existingMatch.title ||
          withSidecar.description !== existingMatch.description ||
          withSidecar.year !== existingMatch.year ||
          withSidecar.genre !== existingMatch.genre ||
          withSidecar.category !== existingMatch.category ||
          withSidecar.posterUrl !== existingMatch.posterUrl ||
          withSidecar.backdropUrl !== existingMatch.backdropUrl
        ) {
          existingMatch = withSidecar;
          catalog[existingIdx] = withSidecar;
          touched = true;
        }
        if (!existingMatch.genre) {
          const dirCtx = extractDirectoryMediaContext({
            sourcePath: fullFilePath,
            rootFolderPath: resolvedDir,
            title: existingMatch.title,
            seriesName: existingMatch.seriesName,
            filename: existingMatch.filename,
          });
          if (dirCtx.genre) {
            existingMatch.genre = dirCtx.genre;
            touched = true;
          }
        }
        if (touched) updatedExistingCount += 1;
        if (
          !existingMatch.durationSec ||
          (!isManualMetadataLocked(existingMatch) &&
            (!existingMatch.posterUrl ||
              !existingMatch.backdropUrl ||
              needsYearVerification(existingMatch)))
        ) {
          existingNeedEnrichIds.push(existingMatch.id);
        }
        continue;
      }

      const filename = path.basename(fullFilePath);
      const ext = path.extname(filename).toLowerCase();
      const mediaKind: MediaKind = AUDIO_EXTS.has(ext) ? 'audio' : 'video';
      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullFilePath);
      } catch {
        continue;
      }

      const siblingCount = dirMediaCounts.get(path.dirname(fullFilePath)) || 1;
      const parsed = parseMediaFromPath(
        fullFilePath,
        resolvedDir,
        folder.defaultCategory,
        mediaKind,
        siblingCount
      );

      const baseItem: MediaItem = {
        id: `host-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        title: parsed.cleanTitle,
        subtitle:
          parsed.seasonNumber && parsed.episodeNumber
            ? `${parsed.seriesName || parsed.cleanTitle} · S${String(parsed.seasonNumber).padStart(2, '0')}E${String(parsed.episodeNumber).padStart(2, '0')}`
            : parsed.artistName
              ? `${parsed.artistName} · ${folder.label}`
              : `${folder.label} · Fichier source intact`,
        description: `Indexé depuis ${folder.label} (${filename}).`,
        category: parsed.detectedCategory || (mediaKind === 'audio' ? 'Musique' : folder.defaultCategory),
        genre: parsed.detectedGenre || undefined,
        mediaKind,
        seriesName: parsed.seriesName,
        artistName: parsed.artistName,
        seasonNumber: parsed.seasonNumber,
        episodeNumber: parsed.episodeNumber,
        year: parsed.year || 0,
        yearVerified: Boolean(parsed.year),
        durationSec: 0,
        resolution: mediaKind === 'audio' ? 'Audio hôte' : 'Flux hôte',
        codec: ext.replace('.', '').toUpperCase(),
        container: ext.replace('.', '').toUpperCase(),
        sizeBytes: stat.size,
        filename,
        sourcePath: fullFilePath,
        sourceFolderId: folder.id,
        sourceLabel: folder.label,
        originType: 'host-folder',
        posterUrl: '',
        createdAt: new Date().toISOString(),
        isSample: false,
        visibility: folder.visibility,
      };
      const item = applyWindowsSourceSidecarToItem(baseItem, fullFilePath);
      newlyAdded.push(item);
      bySourcePath.set(key, -1);
    }
  }

  // Merge newlyAdded into the latest catalog so concurrent edits/uploads are preserved without duplicates
  const latestFolders = readHostFolders();
  for (const scan of folderScannedResults.values()) {
    const fIdx = latestFolders.findIndex((f) => f.id === scan.folder.id);
    if (fIdx >= 0) {
      latestFolders[fIdx] = {
        ...latestFolders[fIdx],
        lastScanCount: scan.presentCount,
        existsOnHost: true,
      };
    }
  }

  let finalCatalog = catalog;
  if (newlyAdded.length > 0) {
    finalCatalog = deduplicateCatalogItems([...newlyAdded.reverse(), ...catalog]).items;
  }

  if (
    newlyAdded.length > 0 ||
    removedCount > 0 ||
    updatedExistingCount > 0 ||
    existingFolders.length > 0
  ) {
    writeCatalog(finalCatalog);
    writeHostFolders(latestFolders);
  }

  if (!opts?.skipBackgroundEnrich) {
    const enrichIds = [...newlyAdded.map((n) => n.id), ...existingNeedEnrichIds];
    if (enrichIds.length > 0) {
      scheduleBackgroundSyncEnrich(enrichIds);
    }
  }

  return {
    syncedFolders: existingFolders.length,
    addedCount: newlyAdded.length,
    removedCount,
    totalCount: finalCatalog.length,
    items: newlyAdded,
    folders: latestFolders,
  };
}

let autoHostSyncInFlight: Promise<{
  synced: boolean;
  addedCount: number;
  removedCount: number;
  totalCount: number;
  version: number;
}> | null = null;
let lastAutoHostSyncAt = 0;
let autoHostSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
const hostFolderWatchers = new Map<string, fs.FSWatcher>();

async function runAutoHostSync(
  _reason: string,
  opts?: { minCooldownMs?: number }
): Promise<{
  synced: boolean;
  addedCount: number;
  removedCount: number;
  totalCount: number;
  version: number;
}> {
  if (autoHostSyncInFlight) {
    return autoHostSyncInFlight;
  }
  const minCooldownMs = opts?.minCooldownMs ?? 0;
  if (minCooldownMs > 0 && Date.now() - lastAutoHostSyncAt < minCooldownMs) {
    return {
      synced: false,
      addedCount: 0,
      removedCount: 0,
      totalCount: readCatalog().length,
      version: catalogRevision,
    };
  }
  const folders = readHostFolders();
  if (folders.length === 0) {
    lastAutoHostSyncAt = Date.now();
    const currentCatalog = readCatalog();
    const verifyIds = currentCatalog
      .filter((c) => needsYearVerification(c))
      .map((c) => c.id);
    if (verifyIds.length > 0) {
      scheduleBackgroundSyncEnrich(verifyIds);
    }
    return {
      synced: false,
      addedCount: 0,
      removedCount: 0,
      totalCount: currentCatalog.length,
      version: catalogRevision,
    };
  }

  autoHostSyncInFlight = (async () => {
    try {
      const res = await syncHostFoldersInternal();
      lastAutoHostSyncAt = Date.now();
      void prewarmCoverThumbnails();
      return {
        synced: true,
        addedCount: res.addedCount,
        removedCount: res.removedCount,
        totalCount: res.totalCount,
        version: catalogRevision,
      };
    } catch {
      return {
        synced: false,
        addedCount: 0,
        removedCount: 0,
        totalCount: readCatalog().length,
        version: catalogRevision,
      };
    } finally {
      autoHostSyncInFlight = null;
    }
  })();

  return autoHostSyncInFlight;
}

function scheduleAutoHostSync(reason: string, delayMs = 1500): void {
  if (autoHostSyncDebounceTimer) {
    clearTimeout(autoHostSyncDebounceTimer);
  }
  autoHostSyncDebounceTimer = setTimeout(() => {
    autoHostSyncDebounceTimer = null;
    void runAutoHostSync(reason);
  }, delayMs);
}

function closeHostFolderWatchers(): void {
  for (const watcher of hostFolderWatchers.values()) {
    try {
      watcher.close();
    } catch {
      // Ignore watcher close error
    }
  }
  hostFolderWatchers.clear();
  if (autoHostSyncDebounceTimer) {
    clearTimeout(autoHostSyncDebounceTimer);
    autoHostSyncDebounceTimer = null;
  }
}

function refreshHostFolderWatchers(): void {
  const folders = readHostFolders();
  const desiredDirs = new Map<string, string>();
  for (const folder of folders) {
    const resolvedDir = path.resolve(folder.path);
    try {
      if (fs.existsSync(resolvedDir) && fs.statSync(resolvedDir).isDirectory()) {
        desiredDirs.set(normalizeSourcePathKey(resolvedDir), resolvedDir);
      }
    } catch {
      // Ignore unreachable directory
    }
  }

  for (const [key, watcher] of hostFolderWatchers.entries()) {
    if (!desiredDirs.has(key)) {
      try {
        watcher.close();
      } catch {
        // Ignore
      }
      hostFolderWatchers.delete(key);
    }
  }

  for (const [key, resolvedDir] of desiredDirs.entries()) {
    if (hostFolderWatchers.has(key)) continue;
    const onFsEvent = (_eventType: string, filename: string | Buffer | null) => {
      const fname = filename ? String(filename) : '';
      const lower = fname.toLowerCase();
      if (
        lower.endsWith('.playon.json') ||
        lower.endsWith('.tmp') ||
        lower.endsWith('.part') ||
        lower.endsWith('.crdownload')
      ) {
        return;
      }
      scheduleAutoHostSync('fs-watch', 1500);
    };
    try {
      const watcher = fs.watch(resolvedDir, { recursive: true, persistent: false }, onFsEvent);
      watcher.on('error', () => {
        try {
          watcher.close();
        } catch {
          // Ignore
        }
        hostFolderWatchers.delete(key);
      });
      hostFolderWatchers.set(key, watcher);
    } catch {
      try {
        const watcher = fs.watch(resolvedDir, { persistent: false }, onFsEvent);
        watcher.on('error', () => {
          try {
            watcher.close();
          } catch {
            // Ignore
          }
          hostFolderWatchers.delete(key);
        });
        hostFolderWatchers.set(key, watcher);
      } catch {
        // Platform does not support watching this folder
      }
    }
  }
}

function getLanUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const candidates: Array<{ address: string; priority: number }> = [];
  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    const lowerName = ifaceName.toLowerCase();
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      const isVirtual =
        /vethernet|wsl|hyper-v|vmware|virtualbox|vbox|docker|loopback|hamachi|radmin/i.test(lowerName);
      const isPrivateLan =
        entry.address.startsWith('192.168.') ||
        entry.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(entry.address);
      const priority = (isVirtual ? 10 : 0) + (isPrivateLan ? 0 : 5);
      candidates.push({ address: entry.address, priority });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return [...new Set(candidates.map((c) => `http://${c.address}:${port}`))];
}

function sanitizeSafeExternalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function getContentTypeForExt(ext: string): string {
  const mimeMap: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.ts': 'video/mp2t',
    '.m2ts': 'video/mp2t',
    '.mts': 'video/mp2t',
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.ogv': 'video/ogg',
    '.3gp': 'video/3gpp',
    '.3g2': 'video/3gpp2',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.m4b': 'audio/mp4',
    '.mka': 'audio/x-matroska',
    '.weba': 'audio/webm',
    '.aac': 'audio/aac',
    '.ac3': 'audio/ac3',
    '.eac3': 'audio/eac3',
    '.dts': 'audio/vnd.dts',
    '.alac': 'audio/mp4',
    '.opus': 'audio/opus',
    '.wma': 'audio/x-ms-wma',
    '.aiff': 'audio/aiff',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
  };
  return mimeMap[ext.toLowerCase()] || 'application/octet-stream';
}

function streamRangeFile(filePath: string, req: Request, res: Response): void {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = getContentTypeForExt(ext);
  const isExplicitDownload = req.query.download === '1';
  const MAX_STREAM_CHUNK_BYTES = 64 * 1024 * 1024; // 64 MB progressive chunks minimize HTTP reopen pauses
  const MAX_EXPLICIT_RANGE_BYTES = 64 * 1024 * 1024;
  const STREAM_READ_BUFFER_BYTES = 1024 * 1024; // 1 MB disk read buffer for smooth high-bitrate reads

  res.socket?.setNoDelay?.(true);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', 'inline');
  // Allow client browser/WebView to keep buffered ranges in its local media cache instead of discarding on seek
  res.setHeader('Cache-Control', 'private, max-age=300');

  if (req.method === 'HEAD') {
    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    res.end();
    return;
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const rawRequestedEnd = match[2] ? Number(match[2]) : fileSize - 1;
    let end = Math.min(rawRequestedEnd, fileSize - 1);

    if (!isExplicitDownload && !match[2] && fileSize > MAX_STREAM_CHUNK_BYTES) {
      end = Math.min(start + MAX_STREAM_CHUNK_BYTES - 1, fileSize - 1);
    } else if (!isExplicitDownload && end - start + 1 > MAX_EXPLICIT_RANGE_BYTES) {
      end = Math.min(start + MAX_EXPLICIT_RANGE_BYTES - 1, fileSize - 1);
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    const stream = fs.createReadStream(filePath, {
      start,
      end,
      highWaterMark: STREAM_READ_BUFFER_BYTES,
    });
    const abortStream = () => {
      if (!stream.destroyed) stream.destroy();
    };
    req.on('aborted', abortStream);
    res.on('close', abortStream);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } else {
    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    const stream = fs.createReadStream(filePath, { highWaterMark: STREAM_READ_BUFFER_BYTES });
    const abortStream = () => {
      if (!stream.destroyed) stream.destroy();
    };
    req.on('aborted', abortStream);
    res.on('close', abortStream);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  }
}

// Automatic External HTTPS Tunnel Manager (cloudflared)
let tunnelProcess: ChildProcess | null = null;
const tunnelState: TunnelStatus = {
  engine: 'cloudflared',
  installed: false,
  running: false,
  publicUrl: '',
  lastError: '',
};

function getWritableCloudflaredBinPath(): string {
  const appBinDir = path.resolve(APP_ROOT, 'bin');
  if (isDirWritable(appBinDir)) {
    return path.join(appBinDir, 'cloudflared.exe');
  }
  const fallbackBase =
    process.env.LOCALAPPDATA || path.join(os.homedir(), '.playon');
  const userBinDir = path.resolve(fallbackBase, 'PlayOnHostAdmin', 'bin');
  fs.mkdirSync(userBinDir, { recursive: true });
  return path.join(userBinDir, 'cloudflared.exe');
}

function findCloudflaredBinary(): string | null {
  const candidates = [
    path.resolve(APP_ROOT, 'bin', 'cloudflared.exe'),
    path.resolve(process.cwd(), 'bin', 'cloudflared.exe'),
    path.resolve(
      process.env.LOCALAPPDATA || path.join(os.homedir(), '.playon'),
      'PlayOnHostAdmin',
      'bin',
      'cloudflared.exe'
    ),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const check = spawnSync(
    process.platform === 'win32' ? 'where' : 'which',
    ['cloudflared'],
    { encoding: 'utf8' }
  );
  if (check.status === 0 && check.stdout.trim()) {
    return check.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

tunnelState.installed = Boolean(findCloudflaredBinary());

let cloudflaredDownloadPromise: Promise<string | null> | null = null;

function ensureWindowsCloudflaredAsync(): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const existing = findCloudflaredBinary();
  if (existing) return Promise.resolve(existing);
  if (cloudflaredDownloadPromise) return cloudflaredDownloadPromise;

  cloudflaredDownloadPromise = (async () => {
    const targetPath = getWritableCloudflaredBinPath();
    const tmpPath = `${targetPath}.downloading`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90_000);
      const res = await fetch(
        'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe',
        { signal: controller.signal, redirect: 'follow' }
      );
      clearTimeout(timer);
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }
      await pipeline(
        Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream),
        fs.createWriteStream(tmpPath)
      );
      fs.renameSync(tmpPath, targetPath);
      tunnelState.installed = true;
      tunnelState.lastError = '';
      return targetPath;
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      tunnelState.lastError = `Téléchargement cloudflared différé (LAN actif) : ${err instanceof Error ? err.message : String(err)}`;
      return null;
    } finally {
      cloudflaredDownloadPromise = null;
    }
  })();

  return cloudflaredDownloadPromise;
}

const CLOUDFLARE_TOKEN_REGEX = /^[A-Za-z0-9_=-]{20,512}$/;

function findTailscaleBinary(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Tailscale\\tailscale.exe',
          'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
        ]
      : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const check = spawnSync(
    process.platform === 'win32' ? 'where' : 'which',
    ['tailscale'],
    { encoding: 'utf8', timeout: 1500 }
  );
  if (check.status === 0 && check.stdout?.trim()) {
    return check.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

function detectTailscaleInfo(): { installed: boolean; funnelUrl: string } {
  const bin = findTailscaleBinary();
  if (!bin) return { installed: false, funnelUrl: '' };
  try {
    const statusRes = spawnSync(bin, ['status', '--json'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    if (statusRes.status !== 0 || !statusRes.stdout) {
      return { installed: true, funnelUrl: '' };
    }
    const parsed = JSON.parse(statusRes.stdout) as {
      BackendState?: string;
      Self?: { DNSName?: string };
    };
    const rawDns = (parsed.Self?.DNSName || '').trim().replace(/\.$/, '');
    if (!rawDns || parsed.BackendState !== 'Running') {
      return { installed: true, funnelUrl: '' };
    }
    const funnelRes = spawnSync(bin, ['funnel', 'status'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    const funnelText = `${funnelRes.stdout || ''}\n${funnelRes.stderr || ''}`;
    if (funnelRes.status === 0 && (funnelText.includes('Funnel on') || funnelText.includes(`:${PORT}`))) {
      return { installed: true, funnelUrl: `https://${rawDns}` };
    }
    return { installed: true, funnelUrl: '' };
  } catch {
    return { installed: true, funnelUrl: '' };
  }
}

function getEffectiveTunnelToken(explicitToken?: string): string {
  const candidate = (
    explicitToken ||
    readSettings().tunnelToken ||
    process.env.PLAYON_TUNNEL_TOKEN ||
    process.env.LIBRESTREAM_TUNNEL_TOKEN ||
    ''
  ).trim();
  return CLOUDFLARE_TOKEN_REGEX.test(candidate) ? candidate : '';
}

function startAutoTunnel(customToken?: string, customPublicUrl?: string): Promise<TunnelStatus> {
  return new Promise((resolve) => {
    const currentSettings = readSettings();
    const cleanedExplicit = typeof customToken === 'string' ? customToken.trim() : '';
    if (cleanedExplicit && CLOUDFLARE_TOKEN_REGEX.test(cleanedExplicit)) {
      currentSettings.tunnelToken = cleanedExplicit;
      currentSettings.externalMode = 'auto_tunnel';
      currentSettings.tlsEnabled = true;
      if (typeof customPublicUrl === 'string' && customPublicUrl.trim()) {
        const safeUrl = sanitizeSafeExternalUrl(customPublicUrl);
        if (safeUrl) currentSettings.externalUrl = safeUrl;
      }
      writeSettings(currentSettings);
    } else if (typeof customPublicUrl === 'string' && customPublicUrl.trim() && currentSettings.tunnelToken) {
      const safeUrl = sanitizeSafeExternalUrl(customPublicUrl);
      if (safeUrl) {
        currentSettings.externalUrl = safeUrl;
        currentSettings.externalMode = 'auto_tunnel';
        currentSettings.tlsEnabled = true;
        writeSettings(currentSettings);
      }
    }

    const validToken = getEffectiveTunnelToken(cleanedExplicit);
    tunnelState.hasToken = Boolean(validToken);
    tunnelState.mode = validToken ? 'named' : 'quick';

    if (tunnelProcess && tunnelState.running) {
      resolve({ ...tunnelState });
      return;
    }

    const bin = findCloudflaredBinary();
    tunnelState.installed = Boolean(bin);
    if (!bin) {
      tunnelState.running = false;
      if (process.platform === 'win32') {
        tunnelState.lastError =
          'Installation en arrière-plan du tunnel HTTPS (cloudflared)… Le serveur local http://localhost:3000 reste actif.';
        void ensureWindowsCloudflaredAsync().then((downloadedBin) => {
          if (downloadedBin) {
            void startAutoTunnel(customToken, customPublicUrl);
          }
        });
      } else {
        tunnelState.lastError =
          'cloudflared non détecté dans cet environnement. Sur Windows, PlayOn-Host-Admin.exe / Start-PlayOn-Server.bat l’installe et le démarre automatiquement sans Tailscale ni WireGuard.';
      }
      resolve({ ...tunnelState });
      return;
    }

    tunnelState.lastError = '';
    tunnelState.publicUrl = validToken ? readSettings().externalUrl : '';
    const args = validToken
      ? ['tunnel', '--no-autoupdate', 'run', '--token', validToken]
      : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`];

    const proc = spawn(bin, args, { shell: false });
    tunnelProcess = proc;
    tunnelState.running = true;

    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve({ ...tunnelState });
      }
    }, 6000);

    const onOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (!validToken) {
        const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
        if (match) {
          tunnelState.publicUrl = match[0];
          const settings = readSettings();
          settings.externalUrl = match[0];
          settings.externalMode = 'auto_tunnel';
          settings.tlsEnabled = true;
          writeSettings(settings);
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            resolve({ ...tunnelState });
          }
        }
      } else if (/Registered tunnel connection/i.test(text) && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ ...tunnelState });
      }
    };

    proc.stdout?.on('data', onOutput);
    proc.stderr?.on('data', onOutput);
    proc.on('error', (err) => {
      tunnelProcess = null;
      tunnelState.running = false;
      tunnelState.lastError = `Erreur tunnel HTTPS : ${err.message}`;
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ ...tunnelState });
      }
    });
    proc.on('exit', () => {
      tunnelProcess = null;
      tunnelState.running = false;
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ ...tunnelState });
      }
    });
  });
}

function stopAutoTunnel(): TunnelStatus {
  if (tunnelProcess) {
    tunnelProcess.kill();
    tunnelProcess = null;
  }
  tunnelState.running = false;
  const hasToken = Boolean(getEffectiveTunnelToken());
  tunnelState.hasToken = hasToken;
  tunnelState.mode = hasToken ? 'named' : 'quick';
  tunnelState.publicUrl = hasToken ? readSettings().externalUrl : '';
  return { ...tunnelState };
}

// Real-time Cast & Firestick TV Pairing
interface CastSessionRecord {
  state: CastSessionState;
  subscribers: Set<Response>;
}
const castSessions = new Map<string, CastSessionRecord>();

function generatePairingCode(): string {
  for (let i = 0; i < 10; i++) {
    const code = String(crypto.randomInt(100000, 999999));
    if (!castSessions.has(code)) return code;
  }
  return String(crypto.randomInt(100000, 999999));
}

function broadcastCastState(record: CastSessionRecord): void {
  const payload = `data: ${JSON.stringify(record.state)}\n\n`;
  for (const res of record.subscribers) {
    res.write(payload);
  }
}

// Real-time Watch Party (Lecture Simultanee)
interface WatchPartyRecord {
  historyId: string;
  state: WatchPartyState;
  mediaLog: string[];
  participantNames: Set<string>;
  subscribers: Set<Response>;
  cleanupTimer?: NodeJS.Timeout;
}
const watchParties = new Map<string, WatchPartyRecord>();

function readWatchPartyHistory(): WatchPartyHistoryEntry[] {
  try {
    if (!fs.existsSync(WATCH_PARTY_HISTORY_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(WATCH_PARTY_HISTORY_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as WatchPartyHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeWatchPartyHistory(entries: WatchPartyHistoryEntry[]): void {
  try {
    fs.writeFileSync(
      WATCH_PARTY_HISTORY_PATH,
      JSON.stringify(entries.slice(0, 100), null, 2),
      'utf8'
    );
  } catch {
    // Ignore write failures
  }
}

function formatWatchPartyMediaLabel(item: MediaItem | undefined): string {
  if (!item) return '';
  if (item.seriesName && item.seriesName.trim()) {
    const s = item.seasonNumber ? `S${item.seasonNumber}` : '';
    const e = item.episodeNumber ? `E${String(item.episodeNumber).padStart(2, '0')}` : '';
    const epTag = s || e ? ` · ${s}${e}` : '';
    return `${item.seriesName.trim()}${epTag} — ${item.title}`;
  }
  return item.title;
}

function normalizeWatchPartyCode(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return '';
  if (/^\d{4}$/.test(trimmed)) return `LS-${trimmed}`;
  const match = trimmed.match(/^LS-?(\d{4})$/);
  if (match) return `LS-${match[1]}`;
  return trimmed;
}

function generateRoomCode(): string {
  for (let i = 0; i < 40; i++) {
    const candidate = `LS-${crypto.randomInt(1000, 9999)}`;
    if (!watchParties.has(candidate)) return candidate;
  }
  return `LS-${crypto.randomInt(1000, 9999)}`;
}

function upsertWatchPartyHistory(record: WatchPartyRecord, status: 'active' | 'ended'): void {
  const settings = readSettings();
  if (settings.privacy?.disableHistory) return;
  const endedAt = status === 'ended' ? Date.now() : null;
  const endRef = endedAt ?? Date.now();
  const entry: WatchPartyHistoryEntry = {
    id: record.historyId,
    roomCode: record.state.roomCode,
    roomName: record.state.roomName,
    createdBy: record.state.createdBy,
    startedAt: record.state.createdAt,
    endedAt,
    durationSec: Math.max(0, Math.round((endRef - record.state.createdAt) / 1000)),
    autoPlayNextEpisode: record.state.autoPlayNextEpisode,
    mediaTitles: [...record.mediaLog],
    participants: Array.from(record.participantNames),
    status,
  };
  const current = readWatchPartyHistory().filter((item) => item.id !== entry.id);
  writeWatchPartyHistory([entry, ...current]);
}

function closeWatchPartyRecord(roomCode: string): void {
  const record = watchParties.get(roomCode);
  if (!record) return;
  if (record.cleanupTimer) {
    clearTimeout(record.cleanupTimer);
    record.cleanupTimer = undefined;
  }
  upsertWatchPartyHistory(record, 'ended');
  for (const res of record.subscribers) {
    try {
      res.end();
    } catch {
      // Ignore closed stream
    }
  }
  record.subscribers.clear();
  watchParties.delete(roomCode);
}

function broadcastWatchParty(record: WatchPartyRecord): void {
  const payload = `data: ${JSON.stringify(record.state)}\n\n`;
  for (const res of record.subscribers) {
    res.write(payload);
  }
}

const SERVER_STARTED_AT = Date.now();
const SERVER_STARTED_ISO = new Date(SERVER_STARTED_AT).toISOString();

let activeStreamsCount = 0;

interface PresenceRecord {
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  deviceName: string;
  deviceType: DeviceType;
  lastSeenAt: number;
}
const activeUserPresence = new Map<string, PresenceRecord>();

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 0;

  // Real-time HTTP/Stream socket bandwidth metering (download = server->client, upload = client->server)
  const trackedSockets = new Map<
    import('node:net').Socket,
    { lastRead: number; lastWritten: number }
  >();
  let pendingUploadDelta = 0;
  let pendingDownloadDelta = 0;
  let totalUploadBytes = 0;
  let totalDownloadBytes = 0;
  let currentUploadBps = 0;
  let currentDownloadBps = 0;
  let peakUploadBytesPerSec = 0;
  let peakDownloadBytesPerSec = 0;
  const bandwidthSamples: BandwidthSample[] = [];

  httpServer.on('connection', (socket) => {
    trackedSockets.set(socket, {
      lastRead: socket.bytesRead,
      lastWritten: socket.bytesWritten,
    });
    socket.on('close', () => {
      const prev = trackedSockets.get(socket);
      if (prev) {
        pendingUploadDelta += Math.max(0, socket.bytesRead - prev.lastRead);
        pendingDownloadDelta += Math.max(0, socket.bytesWritten - prev.lastWritten);
        trackedSockets.delete(socket);
      }
    });
  });

  const bandwidthTimer = setInterval(() => {
    let ulDelta = pendingUploadDelta;
    let dlDelta = pendingDownloadDelta;
    pendingUploadDelta = 0;
    pendingDownloadDelta = 0;

    for (const [socket, state] of trackedSockets.entries()) {
      const readNow = socket.bytesRead;
      const writtenNow = socket.bytesWritten;
      ulDelta += Math.max(0, readNow - state.lastRead);
      dlDelta += Math.max(0, writtenNow - state.lastWritten);
      state.lastRead = readNow;
      state.lastWritten = writtenNow;
    }

    currentUploadBps = ulDelta;
    currentDownloadBps = dlDelta;
    totalUploadBytes += ulDelta;
    totalDownloadBytes += dlDelta;
    if (ulDelta > peakUploadBytesPerSec) peakUploadBytesPerSec = ulDelta;
    if (dlDelta > peakDownloadBytesPerSec) peakDownloadBytesPerSec = dlDelta;

    bandwidthSamples.push({
      ts: Date.now(),
      downloadBytesPerSec: dlDelta,
      uploadBytesPerSec: ulDelta,
    });
    if (bandwidthSamples.length > 30) {
      bandwidthSamples.shift();
    }
  }, 1000);
  bandwidthTimer.unref();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Track authenticated user presence across all API calls
  app.use((req, _res, next) => {
    if (req.path.startsWith('/api/')) {
      const user = getAuthenticatedUser(req);
      if (user && user.id !== 'pin-admin') {
        const parsed = parseDeviceFromRequest(req, user.id);
        activeUserPresence.set(user.id, {
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          role: user.role,
          deviceName: parsed.deviceName,
          deviceType: parsed.deviceType,
          lastSeenAt: Date.now(),
        });
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      ok: true,
      version: RELEASE_VERSION,
      pid: process.pid,
      zeroTelemetry: true,
      hostOs: detectHostOs(),
      startedAt: SERVER_STARTED_AT,
      startedAtIso: SERVER_STARTED_ISO,
    });
  });

  // --- Authentication & Self-Service User Accounts ---
  app.get('/api/auth/me', (req, res) => {
    const settings = readSettings();
    const users = readUsers();
    const hasAdmin = users.some((u) => u.role === 'admin' && u.status === 'active');
    const user = getAuthenticatedUser(req);
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '';
    if (user && bearer) {
      setSessionCookie(res, req, bearer);
    }
    const payload: AuthState = {
      hasAdmin,
      canClaimOwnerAdmin: !hasAdmin && isCanClaimInitialOwner(req, settings),
      clientIp: extractClientIp(req),
      requireAuthForMedia: settings.privacy.requireAuthForMedia,
      allowSelfRegistration: settings.privacy.allowSelfRegistration,
      requireInviteCode: settings.privacy.requireInviteCode,
      serverInstanceId: settings.serverInstanceId,
      user,
    };
    res.json(payload);
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  // One-time Admin bootstrap claim (strictly restricted to the server owner on the host PC or via owner PIN)
  app.post('/api/auth/claim-admin', (req, res) => {
    const users = readUsers();
    if (users.some((u) => u.role === 'admin' && u.status === 'active')) {
      res.status(409).json({
        error: 'Un compte administrateur existe déjà. Seul le propriétaire du serveur peut valider ou ajouter un administrateur.',
      });
      return;
    }

    const settings = readSettings();
    const suppliedOwnerPin = typeof req.body?.ownerPin === 'string' ? req.body.ownerPin.trim() : undefined;
    if (!isCanClaimInitialOwner(req, settings, suppliedOwnerPin)) {
      res.status(403).json({
        error: 'Accès refusé : le compte principal Administrateur doit être créé ou validé uniquement par le propriétaire du serveur.',
      });
      return;
    }

    const username =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 48)
        : username;

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Identifiant invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
      return;
    }

    const clientIp = extractClientIp(req);
    const { salt, hash } = hashSecret(password);
    const adminUser: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'admin',
      status: 'active',
      approvalStatus: 'approved',
      approvedByHost: true,
      adminValidatedByOwner: true,
      householdIp: clientIp,
      salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    };

    users.push(adminUser);
    writeUsers(users);
    upsertUserDevice(req, adminUser.id);

    // Ensure admin also has a ready-to-stream primary profile so no separate viewer account is required
    const profiles = readFamilyProfiles();
    const hasDefaultForAdmin = profiles.some(
      (p) => p.id === 'default' && (p.ownerUserId === adminUser.id || p.ownerUserId === 'household')
    );
    if (!hasDefaultForAdmin) {
      profiles.unshift({
        id: 'default',
        ownerUserId: adminUser.id,
        name: displayName,
        username,
        linkedUsername: username,
        avatarColor: '#FB923C',
        isKids: false,
        allowedCategories: null,
        createdAt: new Date().toISOString(),
      });
      writeFamilyProfiles(profiles);
    }

    // Enable auth gate automatically so external visitors sign up / log in
    settings.privacy.requireAuthForMedia = true;
    settings.privacy.allowSelfRegistration = true;
    writeSettings(settings);

    const token = createUserToken(adminUser);
    setSessionCookie(res, req, token);
    res.status(201).json({
      user: toPublicUser(adminUser),
      token,
      requireAuthForMedia: true,
    });
  });

  // Self-service Viewer Account Creation (with optional or required Server-Bound Unique Code)
  app.post('/api/users/register', (req, res) => {
    const settings = readSettings();
    const rawInviteCode =
      typeof req.body?.inviteCode === 'string' ? req.body.inviteCode.trim().toUpperCase() : '';

    const invites = readInvites();
    let matchedInviteIndex = -1;
    if (rawInviteCode) {
      matchedInviteIndex = invites.findIndex(
        (inv) =>
          inv.code.toUpperCase() === rawInviteCode &&
          inv.serverInstanceId === settings.serverInstanceId &&
          inv.status === 'pending_use' &&
          !isInviteExpired(inv)
      );
      if (matchedInviteIndex === -1) {
        res.status(400).json({
          error: 'Code unique invalide, expiré ou déjà utilisé sur ce serveur.',
        });
        return;
      }
    } else {
      if (!settings.privacy.allowSelfRegistration) {
        res.status(403).json({
          error: 'Entrez un code unique relié à ce serveur fourni par l’hôte Windows.',
        });
        return;
      }
      if (settings.privacy.requireInviteCode) {
        res.status(403).json({
          error: 'Un code unique généré par l’hôte Windows est requis pour créer votre compte.',
        });
        return;
      }
    }

    const username =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 48)
        : username;

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Identifiant invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
      return;
    }

    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (rawPin && (rawPin.length < 4 || rawPin.length > 12)) {
      res.status(400).json({ error: 'Le NIP optionnel doit contenir entre 4 et 12 caractères.' });
      return;
    }

    const users = readUsers();
    if (users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'Cet identifiant est déjà utilisé.' });
      return;
    }

    const matchedInvite = matchedInviteIndex >= 0 ? invites[matchedInviteIndex] : null;
    const nowIso = new Date().toISOString();
    const { salt, hash } = hashSecret(password);
    const inviteDays =
      matchedInvite?.accessDaysLimit && matchedInvite.accessDaysLimit > 0
        ? Math.max(1, Math.min(3650, Math.round(matchedInvite.accessDaysLimit)))
        : null;
    const clientIp = extractClientIp(req);
    const viewer: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'viewer',
      status: 'active',
      approvalStatus: 'approved',
      inviteCode: matchedInvite?.code,
      inviteCodeId: matchedInvite?.id,
      approvedByHost: Boolean(matchedInvite),
      householdIp: clientIp,
      accessDaysLimit: inviteDays,
      accessExpiresAt: inviteDays
        ? new Date(Date.now() + inviteDays * 86_400_000).toISOString()
        : null,
      allowedCategories: Array.isArray(matchedInvite?.allowedCategories)
        ? matchedInvite.allowedCategories
        : null,
      salt,
      passwordHash: hash,
      createdAt: nowIso,
    };
    users.push(viewer);
    writeUsers(users);

    // Transfer redeemed unique code to PlayOn Users tab
    if (matchedInvite && matchedInviteIndex >= 0) {
      invites[matchedInviteIndex] = {
        ...matchedInvite,
        status: 'approved',
        redeemedAt: nowIso,
        approvedAt: nowIso,
        userId: viewer.id,
        username: viewer.username,
        displayName: viewer.displayName,
      };
      writeInvites(invites);
    }

    // Seed the user's primary household profile with chosen username & optional NIP
    const profiles = readFamilyProfiles();
    const pinData = rawPin ? hashSecret(rawPin) : null;
    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : '#E5A93C';
    profiles.push({
      id: 'default',
      ownerUserId: viewer.id,
      name: displayName,
      username,
      avatarColor,
      isKids: false,
      hasPin: Boolean(pinData),
      pinSalt: pinData?.salt,
      pinHash: pinData?.hash,
      linkedUsername: username,
      createdAt: nowIso,
    });
    writeFamilyProfiles(profiles);

    upsertUserDevice(req, viewer.id, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      deviceType: req.body?.deviceType,
    });

    const token = createUserToken(viewer);
    setSessionCookie(res, req, token);
    res.status(201).json({
      user: toPublicUser(viewer),
      token,
      approvedViaCode: matchedInvite?.code || undefined,
    });
  });

  // User Login (Admin or Viewer)
  app.post('/api/auth/login', (req, res) => {
    const username =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Identifiant et mot de passe requis.' });
      return;
    }

    const users = readUsers();
    const user = users.find((u) => u.username === username);
    if (!user || !verifySecret(password, user.salt, user.passwordHash)) {
      res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
      return;
    }
    if (user.approvalStatus === 'pending_approval') {
      res.status(403).json({ error: 'Ce compte est en attente d’approbation par l’hôte Windows.' });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: 'Ce compte a été suspendu par l’administrateur.' });
      return;
    }
    if (isUserAccessExpired(user)) {
      res.status(403).json({
        error: 'La durée d’accès à ce compte a expiré. Contactez l’administrateur.',
      });
      return;
    }
    if (user.parentUserId) {
      const parentUser = users.find((u) => u.id === user.parentUserId);
      if (!parentUser || parentUser.status !== 'active' || isUserAccessExpired(parentUser)) {
        res.status(403).json({
          error: 'Le compte principal du foyer est suspendu ou expiré.',
        });
        return;
      }
    }

    const currentIp = extractClientIp(req);
    if (user.role !== 'admin' && user.householdLocked && user.householdIp) {
      if (!isSameHouseholdIp(user.householdIp, currentIp)) {
        res.status(403).json({
          error:
            'Accès refusé : ce compte famille/enfant est limité au même foyer (même adresse IP).',
        });
        return;
      }
    } else if (!user.householdIp) {
      const idx = users.findIndex((u) => u.id === user.id);
      if (idx >= 0) {
        users[idx] = { ...users[idx], householdIp: currentIp };
        writeUsers(users);
        user.householdIp = currentIp;
      }
    }

    upsertUserDevice(req, user.id, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      deviceType: req.body?.deviceType,
    });

    const token = createUserToken(user);
    setSessionCookie(res, req, token);
    res.json({ user: toPublicUser(user), token });
  });

  // Legacy PIN support (grants admin token if PIN configured)
  app.get('/api/auth/status', (req, res) => {
    const settings = readSettings();
    const adminConfigured = hasAnyAdminConfigured(settings);
    const user = getAuthenticatedUser(req);
    res.json({
      locked: adminConfigured,
      unlocked: !adminConfigured || user?.role === 'admin',
    });
  });

  app.post('/api/auth/verify', (req, res) => {
    const settings = readSettings();
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!pin || pin.length > 32) {
      res.status(400).json({ error: 'Code PIN invalide.' });
      return;
    }
    if (!verifyPin(pin, settings)) {
      res.status(401).json({ error: 'Code PIN incorrect.' });
      return;
    }
    const token = createUserToken({ id: 'pin-admin', role: 'admin', username: 'admin' });
    setSessionCookie(res, req, token);
    res.json({ unlocked: true, token });
  });

  // Admin User Management & Host Approval / Unique Server Codes
  app.get('/api/invites/validate/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const settings = readSettings();
    if (!/^LS-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
      res.json({ valid: false, serverName: settings.serverName });
      return;
    }
    const invites = readInvites();
    const match = invites.find(
      (inv) =>
        inv.code.toUpperCase() === code &&
        inv.serverInstanceId === settings.serverInstanceId &&
        inv.status === 'pending_use' &&
        !isInviteExpired(inv)
    );
    res.json({
      valid: Boolean(match),
      serverName: settings.serverName,
      serverInstanceId: settings.serverInstanceId,
      label: match?.label || undefined,
    });
  });

  app.post('/api/invites/redeem', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ error: 'Connectez-vous pour valider un code unique.' });
      return;
    }
    const code =
      typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    const settings = readSettings();
    const invites = readInvites();
    const idx = invites.findIndex(
      (inv) =>
        inv.code.toUpperCase() === code &&
        inv.serverInstanceId === settings.serverInstanceId &&
        inv.status === 'pending_use' &&
        !isInviteExpired(inv)
    );
    if (idx === -1) {
      res.status(400).json({ error: 'Code unique invalide, expiré ou déjà utilisé.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const updatedInvite: HostInviteCode = {
      ...invites[idx],
      status: 'approved',
      redeemedAt: nowIso,
      approvedAt: nowIso,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
    };
    invites[idx] = updatedInvite;
    writeInvites(invites);

    const users = readUsers();
    const uIdx = users.findIndex((u) => u.id === user.id);
    if (uIdx >= 0) {
      const invDays =
        updatedInvite.accessDaysLimit && updatedInvite.accessDaysLimit > 0
          ? Math.max(1, Math.min(3650, Math.round(updatedInvite.accessDaysLimit)))
          : null;
      users[uIdx] = {
        ...users[uIdx],
        approvalStatus: 'approved',
        approvedByHost: true,
        inviteCode: updatedInvite.code,
        inviteCodeId: updatedInvite.id,
        ...(invDays
          ? {
              accessDaysLimit: invDays,
              accessExpiresAt: new Date(Date.now() + invDays * 86_400_000).toISOString(),
            }
          : {}),
        ...(Array.isArray(updatedInvite.allowedCategories)
          ? { allowedCategories: updatedInvite.allowedCategories }
          : {}),
      };
      writeUsers(users);
    }

    res.json({ invite: updatedInvite, user: uIdx >= 0 ? toPublicUser(users[uIdx]) : user });
  });

  app.get('/api/invites', requireAdmin, (_req, res) => {
    const settings = readSettings();
    const invites = readInvites().filter((i) => i.status !== 'revoked');
    const pendingInvites = invites
      .filter((i) => (i.status === 'pending_use' || i.status === 'pending_approval') && !isInviteExpired(i))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const approvedInvites = invites
      .filter((i) => i.status === 'approved')
      .sort((a, b) => Date.parse(b.approvedAt || b.createdAt) - Date.parse(a.approvedAt || a.createdAt));
    const pendingUsers = readUsers()
      .filter((u) => u.approvalStatus === 'pending_approval')
      .map(toPublicUser);

    res.json({
      serverInstanceId: settings.serverInstanceId,
      serverName: settings.serverName,
      pendingInvites,
      approvedInvites,
      pendingUsers,
    });
  });

  app.post('/api/invites', requireAdmin, (req, res) => {
    const settings = readSettings();
    const invites = readInvites();
    const label =
      typeof req.body?.label === 'string'
        ? req.body.label.replace(/[\r\n<>]/g, '').trim().slice(0, 64)
        : '';
    const expiresHours = Number(req.body?.expiresInHours || 0);
    const expiresAt =
      Number.isFinite(expiresHours) && expiresHours > 0 && expiresHours <= 24 * 365
        ? new Date(Date.now() + expiresHours * 3600 * 1000).toISOString()
        : undefined;

    const rawAccessDays = Number(req.body?.accessDaysLimit);
    const accessDaysLimit =
      req.body?.accessDaysLimit === null || req.body?.accessDaysLimit === 0
        ? null
        : Number.isFinite(rawAccessDays) && rawAccessDays > 0
          ? Math.max(1, Math.min(3650, Math.round(rawAccessDays)))
          : null;

    const allowedCategories = Array.isArray(req.body?.allowedCategories)
      ? Array.from(
          new Set(
            (req.body.allowedCategories as unknown[]).filter(
              (cat): cat is MediaCategory =>
                typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
            )
          )
        )
      : null;

    const invite: HostInviteCode = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      code: generateUniqueServerInviteCode(invites),
      serverInstanceId: settings.serverInstanceId,
      serverName: settings.serverName,
      label: label || 'Invité foyer',
      status: 'pending_use',
      createdAt: new Date().toISOString(),
      expiresAt,
      accessDaysLimit,
      allowedCategories,
    };
    invites.unshift(invite);
    writeInvites(invites);
    res.status(201).json({ invite });
  });

  app.post('/api/invites/:id/approve', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const invites = readInvites();
    const idx = invites.findIndex((i) => i.id === id);
    if (idx >= 0) {
      const nowIso = new Date().toISOString();
      invites[idx] = {
        ...invites[idx],
        status: 'approved',
        approvedAt: nowIso,
      };
      writeInvites(invites);
      if (invites[idx].userId) {
        const users = readUsers();
        const uIdx = users.findIndex((u) => u.id === invites[idx].userId);
        if (uIdx >= 0) {
          users[uIdx] = {
            ...users[uIdx],
            status: 'active',
            approvalStatus: 'approved',
            approvedByHost: true,
          };
          writeUsers(users);
        }
      }
      res.json({ invite: invites[idx] });
      return;
    }

    // Fallback: approve a pending user directly by user id
    const users = readUsers();
    const uIdx = users.findIndex((u) => u.id === id);
    if (uIdx === -1) {
      res.status(404).json({ error: 'Code ou demande introuvable.' });
      return;
    }
    users[uIdx] = {
      ...users[uIdx],
      status: 'active',
      approvalStatus: 'approved',
      approvedByHost: true,
    };
    writeUsers(users);
    catalogRevision = Date.now();
    res.json({ user: toPublicUser(users[uIdx]) });
  });

  app.delete('/api/invites/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const invites = readInvites();
    const idx = invites.findIndex((i) => i.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Code unique introuvable.' });
      return;
    }
    writeInvites(invites.filter((i) => i.id !== id));
    res.json({ deletedId: id });
  });

  // Live Playback Heartbeat & Stop (for Admin "En train d'écouter" + Device tracking)
  app.post('/api/playback/heartbeat', (req, res) => {
    const user = getAuthenticatedUser(req);
    const settings = readSettings();
    if (settings.privacy.requireAuthForMedia && !user) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }

    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) {
      res.status(400).json({ error: 'mediaId invalide.' });
      return;
    }
    const mediaItem = readCatalog().find((m) => m.id === mediaId);
    if (!mediaItem) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }

    const userId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const profiles = readFamilyProfiles();
    const matchedProfile = profiles.find(
      (p) => p.ownerUserId === userId && p.id === profileId
    );
    const profileName =
      matchedProfile?.name ||
      user?.displayName ||
      'Principal';
    const profileUsername = matchedProfile?.username || matchedProfile?.linkedUsername || user?.username;

    const deviceInfo = upsertUserDevice(req, userId, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      deviceType: req.body?.deviceType,
      lastMediaTitle: mediaItem.title,
    });

    const positionSec = Math.max(0, Math.floor(Number(req.body?.positionSec || 0) || 0));
    const durationSec = Math.max(
      0,
      Math.floor(Number(req.body?.durationSec || mediaItem.durationSec || 0) || 0)
    );
    const status: 'playing' | 'paused' = req.body?.status === 'paused' ? 'paused' : 'playing';
    const sessionKey = `${userId}:${profileId}:${deviceInfo.id}`;

    const session: LivePlaybackSession = {
      sessionKey,
      userId,
      profileId,
      profileName,
      profileUsername,
      deviceId: deviceInfo.id,
      deviceName: deviceInfo.deviceName,
      deviceType: deviceInfo.deviceType,
      mediaId: mediaItem.id,
      mediaTitle: mediaItem.title,
      mediaKind: mediaItem.mediaKind,
      posterUrl: mediaItem.posterUrl,
      seriesName: mediaItem.seriesName,
      seasonNumber: mediaItem.seasonNumber,
      episodeNumber: mediaItem.episodeNumber,
      artistName: mediaItem.artistName,
      positionSec,
      durationSec,
      status,
      updatedAt: Date.now(),
    };
    livePlaybackSessions.set(sessionKey, session);
    recordWatchTimeTick(sessionKey, userId, status, false);
    res.json({ ok: true, session });
  });

  app.post('/api/playback/stop', (req, res) => {
    const user = getAuthenticatedUser(req);
    const userId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const parsed = parseDeviceFromRequest(req, userId, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
    });
    const sessionKey = `${userId}:${profileId}:${parsed.deviceId}`;
    recordWatchTimeTick(sessionKey, userId, 'paused', true);
    livePlaybackSessions.delete(sessionKey);
    res.json({ ok: true });
  });

  // Admin: Full PlayOn Users Overview (Invite Code + Household Names + History + Now Playing + Devices)
  app.get('/api/admin/users-overview', requireAdmin, (_req, res) => {
    const settings = readSettings();
    const users = readUsers().filter((u) => u.approvalStatus !== 'pending_approval');
    const invites = readInvites();
    const allProfiles = readFamilyProfiles();
    const progressStore = readProgressStore();
    const catalogMap = new Map(readCatalog().map((item) => [item.id, item]));
    const allDevices = readDevices();
    const watchStats = readWatchStats();
    const activeSessions = getActiveLivePlaybackSessions();
    const nowMs = Date.now();

    const overviews: AdminPlayOnUserOverview[] = users.map((u) => {
      const linkedInvite =
        invites.find((inv) => inv.userId === u.id || (u.inviteCodeId && inv.id === u.inviteCodeId)) ||
        null;

      const userProfiles = allProfiles
        .filter((p) => p.ownerUserId === u.id)
        .map(toPublicFamilyProfile);

      const profileLookup = new Map(userProfiles.map((p) => [p.id, p]));
      const history: AdminHistoryEntry[] = [];
      const bucketPrefix = `${u.id}:`;
      let baselineProgressSec = 0;

      for (const [bucketKey, entriesMap] of Object.entries(progressStore)) {
        if (!bucketKey.startsWith(bucketPrefix)) continue;
        const profId = bucketKey.slice(bucketPrefix.length) || 'default';
        const prof = profileLookup.get(profId);
        for (const [mediaId, entry] of Object.entries(entriesMap || {})) {
          if (!entry || entry.positionSec < 1) continue;
          const mediaItem = catalogMap.get(mediaId);
          if (!mediaItem) continue;
          baselineProgressSec += Math.floor(entry.positionSec);
          const enriched = enrichProgressEntry(entry, mediaItem);
          history.push({
            profileId: profId,
            profileName: prof?.name || u.displayName,
            profileUsername: prof?.username || prof?.linkedUsername || u.username,
            entry: enriched,
          });
        }
      }
      history.sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));

      const trackedWatchSec = watchStats[u.id]?.totalWatchSeconds || 0;
      const totalWatchSeconds = Math.max(trackedWatchSec, baselineProgressSec);

      const nowPlaying = activeSessions.filter((s) => s.userId === u.id);
      const devices = allDevices
        .filter((d) => d.userId === u.id)
        .map((d) => ({
          ...d,
          isOnline:
            nowPlaying.some((s) => s.deviceId === d.id) ||
            nowMs - Date.parse(d.lastSeenAt) < 90_000,
        }))
        .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));

      return {
        user: toPublicUser(u),
        inviteCode: linkedInvite,
        householdProfiles: userProfiles,
        history: history.slice(0, 200),
        historyCount: history.length,
        totalWatchSeconds,
        nowPlaying,
        devices,
      };
    });

    res.json({
      serverInstanceId: settings.serverInstanceId,
      serverName: settings.serverName,
      users: overviews,
    });
  });

  app.get('/api/admin/dashboard', requireAdmin, async (_req, res) => {
    const nowMs = Date.now();
    const uptimeSeconds = Math.max(0, Math.floor((nowMs - SERVER_STARTED_AT) / 1000));
    const uptimeHours = Number(((nowMs - SERVER_STARTED_AT) / 3_600_000).toFixed(2));
    const users = readUsers().filter(
      (u) => u.status === 'active' && u.approvalStatus !== 'pending_approval'
    );
    const userById = new Map(users.map((u) => [u.id, u]));
    const activeSessions = getActiveLivePlaybackSessions();
    const allDevices = readDevices();

    const connectedMap = new Map<string, ConnectedUserSummary>();

    for (const [uid, pres] of activeUserPresence.entries()) {
      if (nowMs - pres.lastSeenAt > 120_000) {
        activeUserPresence.delete(uid);
        continue;
      }
      if (!userById.has(uid)) continue;
      connectedMap.set(uid, {
        userId: pres.userId,
        username: pres.username,
        displayName: pres.displayName,
        role: pres.role,
        deviceName: pres.deviceName,
        deviceType: pres.deviceType,
        lastSeenAt: pres.lastSeenAt,
        isPlaying: false,
      });
    }

    for (const dev of allDevices) {
      const seenMs = Date.parse(dev.lastSeenAt);
      if (!Number.isFinite(seenMs) || nowMs - seenMs > 120_000) continue;
      const u = userById.get(dev.userId);
      if (!u) continue;
      const existing = connectedMap.get(u.id);
      if (!existing || seenMs > existing.lastSeenAt) {
        connectedMap.set(u.id, {
          userId: u.id,
          username: u.username,
          displayName: u.displayName,
          role: u.role,
          deviceName: dev.deviceName,
          deviceType: dev.deviceType,
          lastSeenAt: seenMs,
          isPlaying: existing?.isPlaying || false,
          currentMediaTitle: existing?.currentMediaTitle,
        });
      }
    }

    for (const session of activeSessions) {
      const u = userById.get(session.userId);
      if (!u) continue;
      connectedMap.set(u.id, {
        userId: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        deviceName: session.deviceName,
        deviceType: session.deviceType,
        lastSeenAt: Math.max(session.updatedAt, connectedMap.get(u.id)?.lastSeenAt || 0),
        isPlaying: session.status === 'playing',
        currentMediaTitle: session.mediaTitle,
      });
    }

    const connectedUsers = Array.from(connectedMap.values()).sort(
      (a, b) => b.lastSeenAt - a.lastSeenAt
    );

    const [ram, storageDisks] = await Promise.all([
      getLiveRamStats(),
      getServerStorageDisks(),
    ]);

    const payload: AdminDashboardStats = {
      startedAt: SERVER_STARTED_AT,
      startedAtIso: SERVER_STARTED_ISO,
      uptimeSeconds,
      uptimeHours,
      downloadBytesPerSec: currentDownloadBps,
      uploadBytesPerSec: currentUploadBps,
      peakDownloadBytesPerSec,
      peakUploadBytesPerSec,
      totalDownloadBytes,
      totalUploadBytes,
      connectedUsersCount: connectedUsers.length,
      connectedUsers,
      activeStreams: activeStreamsCount,
      totalRegisteredUsers: users.length,
      samples: bandwidthSamples.slice(-30),
      ram,
      storageDisks,
    };

    res.json(payload);
  });

  app.get('/api/users', requireAdmin, (_req, res) => {
    const users = readUsers();
    res.json({ users: users.map(toPublicUser) });
  });

  app.patch('/api/users/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const users = readUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const target = users[idx];
    const body = (req.body || {}) as Record<string, unknown>;

    if (target.role === 'admin' && body.status === 'suspended') {
      res.status(400).json({ error: 'Impossible de suspendre le compte administrateur.' });
      return;
    }

    const updated: StoredUser = { ...target };

    if (body.role === 'admin' || body.role === 'viewer') {
      if (body.role === 'viewer' && target.role === 'admin') {
        const activeAdmins = users.filter((u) => u.role === 'admin' && u.status === 'active');
        if (activeAdmins.length <= 1) {
          res.status(400).json({
            error: 'Au moins un compte administrateur principal doit rester actif sur le serveur.',
          });
          return;
        }
        updated.role = 'viewer';
        updated.adminValidatedByOwner = false;
        updated.tokenVersion = (updated.tokenVersion ?? 0) + 1;
      } else if (body.role === 'admin') {
        updated.role = 'admin';
        updated.status = 'active';
        updated.approvalStatus = 'approved';
        updated.approvedByHost = true;
        updated.adminValidatedByOwner = true;
        updated.householdLocked = false;
        updated.allowedCategories = null;
        updated.allowedMediaIds = null;
        updated.accessDaysLimit = null;
        updated.accessExpiresAt = null;
        updated.tokenVersion = (updated.tokenVersion ?? 0) + 1;
      }
    }

    if (body.status === 'active' || body.status === 'suspended') {
      updated.status = body.status;
    }

    if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
      const nextPass = body.newPassword;
      if (nextPass.length < 6 || nextPass.length > 128) {
        res.status(400).json({
          error: 'Le nouveau mot de passe doit contenir entre 6 et 128 caractères.',
        });
        return;
      }
      const { salt, hash } = hashSecret(nextPass);
      updated.salt = salt;
      updated.passwordHash = hash;
      updated.tokenVersion = (updated.tokenVersion ?? 0) + 1;
    }

    if (updated.role !== 'admin') {
      if (body.accessDaysLimit === null || body.accessDaysLimit === 0) {
        updated.accessDaysLimit = null;
        updated.accessExpiresAt = null;
      } else if (typeof body.accessDaysLimit === 'number' && Number.isFinite(body.accessDaysLimit)) {
        const days = Math.max(1, Math.min(3650, Math.round(body.accessDaysLimit)));
        updated.accessDaysLimit = days;
        updated.accessExpiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
      } else if (typeof body.adjustDaysDelta === 'number' && Number.isFinite(body.adjustDaysDelta)) {
        const delta = Math.round(body.adjustDaysDelta);
        const nowMs = Date.now();
        const existingExpMs = updated.accessExpiresAt ? Date.parse(updated.accessExpiresAt) : NaN;
        const baseMs =
          Number.isFinite(existingExpMs) && existingExpMs > nowMs ? existingExpMs : nowMs;
        const nextExpMs = baseMs + delta * 86_400_000;
        if (nextExpMs <= nowMs) {
          updated.accessExpiresAt = new Date(nowMs - 1000).toISOString();
          updated.accessDaysLimit = 0;
        } else {
          const clampedExpMs = Math.min(nowMs + 3650 * 86_400_000, nextExpMs);
          updated.accessExpiresAt = new Date(clampedExpMs).toISOString();
          updated.accessDaysLimit = Math.max(1, Math.ceil((clampedExpMs - nowMs) / 86_400_000));
        }
      } else if (body.accessExpiresAt === null) {
        updated.accessDaysLimit = null;
        updated.accessExpiresAt = null;
      } else if (typeof body.accessExpiresAt === 'string' && body.accessExpiresAt.trim()) {
        const parsedMs = Date.parse(body.accessExpiresAt);
        if (!Number.isFinite(parsedMs)) {
          res.status(400).json({ error: 'Date d’expiration invalide.' });
          return;
        }
        updated.accessExpiresAt = new Date(parsedMs).toISOString();
        updated.accessDaysLimit = Math.max(1, Math.ceil((parsedMs - Date.now()) / 86_400_000));
      }

      if (body.allowedCategories === null) {
        updated.allowedCategories = null;
      } else if (Array.isArray(body.allowedCategories)) {
        const validCats = body.allowedCategories.filter(
          (cat): cat is MediaCategory =>
            typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
        );
        updated.allowedCategories = Array.from(new Set(validCats));
      }

      if (body.allowedMediaIds === null) {
        updated.allowedMediaIds = null;
      } else if (Array.isArray(body.allowedMediaIds)) {
        const validIds = body.allowedMediaIds.filter(
          (mid): mid is string => typeof mid === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(mid)
        );
        updated.allowedMediaIds = Array.from(new Set(validIds));
      }

      if (body.permissions === null) {
        updated.permissions = { ...DEFAULT_CLIENT_PERMISSIONS };
      } else if (body.permissions && typeof body.permissions === 'object') {
        const currentPerms = normalizeClientPermissions(updated.permissions);
        const rawPerms = body.permissions as Partial<Record<keyof ClientPermissions, unknown>>;
        updated.permissions = {
          canWatchMedia:
            typeof rawPerms.canWatchMedia === 'boolean'
              ? rawPerms.canWatchMedia
              : currentPerms.canWatchMedia,
          canDownloadOffline:
            typeof rawPerms.canDownloadOffline === 'boolean'
              ? rawPerms.canDownloadOffline
              : currentPerms.canDownloadOffline,
          canCastTv:
            typeof rawPerms.canCastTv === 'boolean' ? rawPerms.canCastTv : currentPerms.canCastTv,
          canUseWatchParty:
            typeof rawPerms.canUseWatchParty === 'boolean'
              ? rawPerms.canUseWatchParty
              : currentPerms.canUseWatchParty,
          canManageProfiles:
            typeof rawPerms.canManageProfiles === 'boolean'
              ? rawPerms.canManageProfiles
              : currentPerms.canManageProfiles,
          canChangeTranscode:
            typeof rawPerms.canChangeTranscode === 'boolean'
              ? rawPerms.canChangeTranscode
              : currentPerms.canChangeTranscode,
          canViewHistory:
            typeof rawPerms.canViewHistory === 'boolean'
              ? rawPerms.canViewHistory
              : currentPerms.canViewHistory,
          canSeeDiscover:
            typeof rawPerms.canSeeDiscover === 'boolean'
              ? rawPerms.canSeeDiscover
              : currentPerms.canSeeDiscover,
        };
      }
    }

    users[idx] = updated;
    writeUsers(users);
    catalogRevision = Date.now();

    if (
      updated.status === 'suspended' ||
      isUserAccessExpired(updated) ||
      updated.permissions?.canWatchMedia === false
    ) {
      for (const [key, session] of livePlaybackSessions.entries()) {
        if (session.userId === id) livePlaybackSessions.delete(key);
      }
    }

    res.json({ user: toPublicUser(updated) });
  });

  app.delete('/api/users/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const users = readUsers();
    const target = users.find((u) => u.id === id);
    if (!target) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    if (target.role === 'admin') {
      res.status(400).json({ error: 'Impossible de supprimer le compte administrateur principal.' });
      return;
    }
    writeUsers(users.filter((u) => u.id !== id));
    writeFamilyProfiles(readFamilyProfiles().filter((p) => p.ownerUserId !== id));
    writeDevices(readDevices().filter((d) => d.userId !== id));
    const prog = readProgressStore();
    let progChanged = false;
    for (const key of Object.keys(prog)) {
      if (key.startsWith(`${id}:`)) {
        delete prog[key];
        progChanged = true;
      }
    }
    if (progChanged) writeProgressStore(prog);
    const stats = readWatchStats();
    if (stats[id]) {
      delete stats[id];
      writeWatchStats(stats);
    }
    for (const [key, session] of livePlaybackSessions.entries()) {
      if (session.userId === id) {
        livePlaybackSessions.delete(key);
        liveWatchTickMap.delete(key);
      }
    }
    catalogRevision = Date.now();
    res.json({ deletedId: id });
  });

  // Admin: Bulk restrict, suspend, reactivate, or remove clients from the server
  app.post('/api/admin/users/bulk-action', requireAdmin, (req, res) => {
    const rawIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
    const targetIds = Array.from(
      new Set(
        rawIds.filter(
          (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v)
        )
      )
    );
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const allowedActions = new Set([
      'suspend',
      'activate',
      'block_playback',
      'allow_playback',
      'limit_days',
      'set_categories',
      'delete',
    ]);
    if (targetIds.length === 0 || !allowedActions.has(action)) {
      res.status(400).json({ error: 'Sélection ou action invalide.' });
      return;
    }

    const users = readUsers();
    const targetSet = new Set(
      users.filter((u) => targetIds.includes(u.id) && u.role !== 'admin').map((u) => u.id)
    );
    if (targetSet.size === 0) {
      res.status(400).json({ error: 'Aucun compte client sélectionnable pour cette action.' });
      return;
    }

    let affectedCount = 0;
    if (action === 'delete') {
      const nextUsers = users.filter((u) => !targetSet.has(u.id));
      affectedCount = users.length - nextUsers.length;
      writeUsers(nextUsers);
      writeFamilyProfiles(readFamilyProfiles().filter((p) => !targetSet.has(p.ownerUserId)));
      writeDevices(readDevices().filter((d) => !targetSet.has(d.userId)));

      const prog = readProgressStore();
      let progChanged = false;
      for (const key of Object.keys(prog)) {
        const uid = key.split(':')[0];
        if (targetSet.has(uid)) {
          delete prog[key];
          progChanged = true;
        }
      }
      if (progChanged) writeProgressStore(prog);

      const stats = readWatchStats();
      let statsChanged = false;
      for (const uid of targetSet) {
        if (stats[uid]) {
          delete stats[uid];
          statsChanged = true;
        }
      }
      if (statsChanged) writeWatchStats(stats);

      for (const [key, session] of livePlaybackSessions.entries()) {
        if (targetSet.has(session.userId)) {
          livePlaybackSessions.delete(key);
          liveWatchTickMap.delete(key);
        }
      }
    } else {
      const daysVal = Number(req.body?.days || 0);
      const boundedDays =
        Number.isFinite(daysVal) && daysVal > 0
          ? Math.max(1, Math.min(3650, Math.round(daysVal)))
          : 0;
      const bulkCategories =
        req.body?.allowedCategories === null
          ? null
          : Array.isArray(req.body?.allowedCategories)
            ? Array.from(
                new Set(
                  (req.body.allowedCategories as unknown[]).filter(
                    (cat): cat is MediaCategory =>
                      typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
                  )
                )
              )
            : null;
      const nextUsers = users.map((u) => {
        if (!targetSet.has(u.id)) return u;
        affectedCount += 1;
        const updated: StoredUser = { ...u };
        if (action === 'suspend') {
          updated.status = 'suspended';
          updated.tokenVersion = (updated.tokenVersion ?? 0) + 1;
        } else if (action === 'activate') {
          updated.status = 'active';
        } else if (action === 'block_playback') {
          const perms = normalizeClientPermissions(updated.permissions);
          updated.permissions = { ...perms, canWatchMedia: false };
        } else if (action === 'allow_playback') {
          const perms = normalizeClientPermissions(updated.permissions);
          updated.permissions = { ...perms, canWatchMedia: true };
        } else if (action === 'limit_days') {
          if (boundedDays === 0) {
            updated.accessDaysLimit = null;
            updated.accessExpiresAt = null;
          } else {
            updated.accessDaysLimit = boundedDays;
            updated.accessExpiresAt = new Date(Date.now() + boundedDays * 86_400_000).toISOString();
          }
        } else if (action === 'set_categories') {
          updated.allowedCategories = bulkCategories;
        }

        if (
          updated.status === 'suspended' ||
          isUserAccessExpired(updated) ||
          updated.permissions?.canWatchMedia === false
        ) {
          for (const [key, session] of livePlaybackSessions.entries()) {
            if (session.userId === updated.id) livePlaybackSessions.delete(key);
          }
        }
        return updated;
      });
      writeUsers(nextUsers);
    }

    catalogRevision = Date.now();
    res.json({ ok: true, action, affectedCount });
  });

  // Admin: Add a family member account directly
  app.post('/api/users/family', requireAdmin, (req, res) => {
    const username =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().toLowerCase()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim().slice(0, 48)
        : username;
    const isKids = Boolean(req.body?.isKids);
    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : '#E5A93C';

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Identifiant invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
      });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
      return;
    }

    const users = readUsers();
    if (users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'Cet identifiant existe déjà.' });
      return;
    }

    const rawDays = Number(req.body?.accessDaysLimit);
    const initialAccessDaysLimit =
      req.body?.accessDaysLimit === null || req.body?.accessDaysLimit === 0
        ? null
        : Number.isFinite(rawDays) && rawDays > 0
          ? Math.max(1, Math.min(3650, Math.round(rawDays)))
          : null;
    const initialAccessExpiresAt = initialAccessDaysLimit
      ? new Date(Date.now() + initialAccessDaysLimit * 86_400_000).toISOString()
      : null;
    const initialAllowedCategories = Array.isArray(req.body?.allowedCategories)
      ? Array.from(
          new Set(
            (req.body.allowedCategories as unknown[]).filter(
              (cat): cat is MediaCategory =>
                typeof cat === 'string' && ALLOWED_CATEGORIES.includes(cat as MediaCategory)
            )
          )
        )
      : null;
    const requestedRole: UserRole = req.body?.role === 'admin' ? 'admin' : 'viewer';
    const initialPermissions =
      req.body?.permissions && typeof req.body.permissions === 'object'
        ? normalizeClientPermissions(req.body.permissions as Partial<ClientPermissions>)
        : undefined;

    const clientIp = extractClientIp(req);
    const { salt, hash } = hashSecret(password);
    const member: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: requestedRole,
      status: 'active',
      approvalStatus: 'approved',
      approvedByHost: true,
      adminValidatedByOwner: requestedRole === 'admin',
      householdIp: clientIp,
      accessDaysLimit: requestedRole === 'admin' ? null : initialAccessDaysLimit,
      accessExpiresAt: requestedRole === 'admin' ? null : initialAccessExpiresAt,
      allowedCategories: requestedRole === 'admin' ? null : initialAllowedCategories,
      ...(requestedRole !== 'admin' && initialPermissions ? { permissions: initialPermissions } : {}),
      salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    };
    users.push(member);
    writeUsers(users);

    // Seed the member's own primary household profile, plus optionally in caller's Family Space
    const caller = getAuthenticatedUser(req);
    const ownerUserId = caller?.id || 'household';
    const ownHouseholdOnly = Boolean(req.body?.ownHouseholdOnly);
    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const pinData = rawPin && rawPin.length >= 4 && rawPin.length <= 12 ? hashSecret(rawPin) : null;
    const profiles = readFamilyProfiles();
    const nowProfileIso = new Date().toISOString();
    const memberOwnProfile: StoredFamilyProfile = {
      id: 'default',
      ownerUserId: member.id,
      name: displayName,
      username,
      avatarColor,
      isKids,
      hasPin: Boolean(pinData),
      pinSalt: pinData?.salt,
      pinHash: pinData?.hash,
      linkedUsername: username,
      linkedUserId: member.id,
      createdByUserId: caller?.id,
      householdIp: clientIp,
      allowedCategories: requestedRole === 'admin' ? null : initialAllowedCategories,
      createdAt: nowProfileIso,
    };
    profiles.push(memberOwnProfile);

    let returnedProfile = memberOwnProfile;
    if (!ownHouseholdOnly && ownerUserId !== member.id) {
      const callerProfile: StoredFamilyProfile = {
        id: `prof-${crypto.randomUUID().slice(0, 8)}`,
        ownerUserId,
        name: displayName,
        username,
        avatarColor,
        isKids,
        hasPin: Boolean(pinData),
        pinSalt: pinData?.salt,
        pinHash: pinData?.hash,
        linkedUsername: username,
        linkedUserId: member.id,
        createdByUserId: caller?.id,
        householdIp: clientIp,
        allowedCategories: requestedRole === 'admin' ? null : initialAllowedCategories,
        createdAt: nowProfileIso,
      };
      profiles.push(callerProfile);
      returnedProfile = callerProfile;
    }
    writeFamilyProfiles(profiles);
    catalogRevision = Date.now();

    res.status(201).json({ user: toPublicUser(member), profile: toPublicFamilyProfile(returnedProfile) });
  });

  // Family Profiles Space (self-service profiles, same-IP household family/child accounts, per-profile category filtering)
  app.get('/api/family/profiles', (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    let mine = all.filter((p) => p.ownerUserId === ownerUserId);

    if (mine.length === 0) {
      const seed: StoredFamilyProfile = {
        id: 'default',
        ownerUserId,
        name: user?.displayName || 'Principal',
        username: user?.username || 'principal',
        avatarColor: '#E5A93C',
        isKids: false,
        hasPin: false,
        linkedUsername: user?.username,
        allowedCategories: user?.role === 'admin' ? null : (user?.allowedCategories ?? null),
        createdAt: new Date().toISOString(),
      };
      all.push(seed);
      writeFamilyProfiles(all);
      mine = [seed];
    }

    res.json({ profiles: mine.map(toPublicFamilyProfile) });
  });

  app.post('/api/family/profiles', (req, res) => {
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    if (settings.privacy.requireAuthForMedia && !user) {
      res.status(401).json({ error: 'Connexion requise pour créer un profil ou ajouter un membre du foyer.' });
      return;
    }
    if (!hasClientPermission(user, 'canManageProfiles')) {
      res.status(403).json({ error: 'La création de profils foyer est désactivée par l’administrateur.' });
      return;
    }

    // Prevent child profiles from creating/elevating profiles on non-admin sessions
    const callerActiveProfile = getActiveProfileForRequest(req, user);
    if (callerActiveProfile?.isKids && user?.role !== 'admin') {
      res.status(403).json({
        error: 'Passez sur un profil parent pour créer ou gérer les comptes famille et enfants.',
      });
      return;
    }

    // Enforce same-household IP for non-admin users when adding family/child accounts
    const currentIp = extractClientIp(req);
    if (user && user.role !== 'admin') {
      const usersList = readUsers();
      const callerIdx = usersList.findIndex((u) => u.id === user.id);
      const callerStored = callerIdx >= 0 ? usersList[callerIdx] : undefined;
      if (callerStored?.parentUserId) {
        res.status(403).json({
          error: 'Seul le compte foyer principal peut ajouter ou gérer les membres du foyer.',
        });
        return;
      }
      if (callerStored?.householdIp && !isSameHouseholdIp(callerStored.householdIp, currentIp)) {
        res.status(403).json({
          error:
            'Ajout refusé : en mode utilisateur, les comptes famille et enfants ne peuvent être ajoutés que sous le même foyer (même adresse IP).',
        });
        return;
      }
      if (callerStored && !callerStored.householdIp) {
        usersList[callerIdx] = { ...callerStored, householdIp: currentIp };
        writeUsers(usersList);
      }
    }

    const ownerUserId = user?.id || 'household';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
    if (!name) {
      res.status(400).json({ error: 'Prénom ou nom du profil requis.' });
      return;
    }

    const rawUsername =
      typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    if (rawUsername && !/^[a-z0-9_.-]{3,32}$/.test(rawUsername)) {
      res.status(400).json({
        error: 'Nom d’utilisateur invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
      });
      return;
    }

    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (rawPin && (rawPin.length < 4 || rawPin.length > 12)) {
      res.status(400).json({
        error: 'Le code NIP optionnel doit contenir entre 4 et 12 caractères.',
      });
      return;
    }

    const isKids = Boolean(req.body?.isKids);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const createAccount = Boolean(req.body?.createAccount) && Boolean(password);
    if (createAccount) {
      if (!user && !settings.privacy.allowSelfRegistration && hasAnyAdminConfigured(settings)) {
        res.status(403).json({ error: 'Connexion requise pour ajouter un compte famille.' });
        return;
      }
      if (!rawUsername) {
        res.status(400).json({ error: 'Choisissez un identifiant (@utilisateur) pour ce compte famille.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
        return;
      }
    }

    const rawCategoriesInput =
      req.body?.allowedCategories === undefined && isKids
        ? ['Animation', 'Film', 'Musique']
        : req.body?.allowedCategories;
    const finalAllowedCategories = sanitizeProfileAllowedCategories(rawCategoriesInput, user);

    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : isKids
          ? '#A855F7'
          : '#38BDF8';

    const all = readFamilyProfiles();
    const mine = all.filter((p) => p.ownerUserId === ownerUserId);
    if (rawUsername && mine.some((p) => (p.username || p.linkedUsername) === rawUsername)) {
      res.status(409).json({ error: 'Ce nom d’utilisateur existe déjà dans ce foyer.' });
      return;
    }

    let linkedUsername: string | undefined;
    let linkedUserId: string | undefined;
    if (createAccount && rawUsername) {
      const users = readUsers();
      if (users.some((u) => u.username === rawUsername)) {
        res.status(409).json({ error: 'Cet identifiant de connexion est déjà utilisé.' });
        return;
      }
      const { salt, hash } = hashSecret(password);
      const subUserId = `usr-${crypto.randomUUID()}`;
      const parentPerms =
        user && user.role !== 'admin'
          ? normalizeClientPermissions(user.permissions)
          : DEFAULT_CLIENT_PERMISSIONS;
      users.push({
        id: subUserId,
        username: rawUsername,
        displayName: name,
        role: 'viewer',
        status: 'active',
        approvalStatus: 'approved',
        approvedByHost: true,
        parentUserId: user?.id,
        householdIp: currentIp,
        householdLocked: false,
        accessDaysLimit: user?.role !== 'admin' ? (user?.accessDaysLimit ?? null) : null,
        accessExpiresAt: user?.role !== 'admin' ? (user?.accessExpiresAt ?? null) : null,
        allowedCategories: finalAllowedCategories,
        permissions: {
          ...parentPerms,
          canManageProfiles: false,
          canSeeDiscover: parentPerms.canSeeDiscover && !isKids,
        },
        salt,
        passwordHash: hash,
        createdAt: new Date().toISOString(),
      });
      writeUsers(users);
      linkedUsername = rawUsername;
      linkedUserId = subUserId;

      // Also create the child/family user's own default profile with the same restrictions
      all.push({
        id: 'default',
        ownerUserId: subUserId,
        name,
        username: rawUsername,
        avatarColor,
        isKids,
        hasPin: false,
        linkedUsername: rawUsername,
        linkedUserId: subUserId,
        createdByUserId: user?.id,
        householdIp: currentIp,
        allowedCategories: finalAllowedCategories,
        createdAt: new Date().toISOString(),
      });
    }

    // Ensure owner default exists first
    if (mine.length === 0) {
      all.push({
        id: 'default',
        ownerUserId,
        name: user?.displayName || 'Principal',
        username: user?.username || 'principal',
        avatarColor: '#E5A93C',
        isKids: false,
        hasPin: false,
        linkedUsername: user?.username,
        allowedCategories: user?.role === 'admin' ? null : (user?.allowedCategories ?? null),
        createdAt: new Date().toISOString(),
      });
    }

    const pinData = rawPin ? hashSecret(rawPin) : null;
    const profile: StoredFamilyProfile = {
      id: `prof-${crypto.randomUUID().slice(0, 8)}`,
      ownerUserId,
      name,
      username: rawUsername || undefined,
      avatarColor,
      isKids,
      hasPin: Boolean(pinData),
      pinSalt: pinData?.salt,
      pinHash: pinData?.hash,
      linkedUsername,
      linkedUserId,
      createdByUserId: user?.id,
      householdIp: currentIp,
      allowedCategories: finalAllowedCategories,
      createdAt: new Date().toISOString(),
    };
    all.push(profile);
    writeFamilyProfiles(all);
    catalogRevision = Date.now();
    res.status(201).json({ profile: toPublicFamilyProfile(profile) });
  });

  app.post('/api/family/profiles/:id/verify-pin', (req, res) => {
    const id = String(req.params.id || '');
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const profile = all.find((p) => p.ownerUserId === ownerUserId && p.id === id);
    if (!profile) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    if (!profile.pinHash || !profile.pinSalt) {
      res.json({ verified: true, profile: toPublicFamilyProfile(profile) });
      return;
    }
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!pin || !verifySecret(pin, profile.pinSalt, profile.pinHash)) {
      res.status(401).json({ error: 'Code NIP incorrect.' });
      return;
    }
    res.json({ verified: true, profile: toPublicFamilyProfile(profile) });
  });

  app.patch('/api/family/profiles/:id', (req, res) => {
    const id = String(req.params.id || '');
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    if (settings.privacy.requireAuthForMedia && !user) {
      res.status(401).json({ error: 'Connexion requise.' });
      return;
    }
    if (!hasClientPermission(user, 'canManageProfiles')) {
      res.status(403).json({ error: 'La modification de profils foyer est désactivée par l’administrateur.' });
      return;
    }

    const callerActiveProfile = getActiveProfileForRequest(req, user);
    if (callerActiveProfile?.isKids && user?.role !== 'admin') {
      res.status(403).json({
        error: 'Passez sur un profil parent pour modifier les profils ou catégories.',
      });
      return;
    }

    const currentIp = extractClientIp(req);
    if (user && user.role !== 'admin') {
      const usersList = readUsers();
      const callerStored = usersList.find((u) => u.id === user.id);
      if (callerStored?.parentUserId) {
        res.status(403).json({
          error: 'Seul le compte foyer principal peut gérer les comptes famille créés.',
        });
        return;
      }
      if (callerStored?.householdIp && !isSameHouseholdIp(callerStored.householdIp, currentIp)) {
        res.status(403).json({
          error:
            'Gestion refusée : vous devez être connecté sous le même foyer (même adresse IP) pour modifier ces comptes.',
        });
        return;
      }
    }

    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const idx = all.findIndex((p) => p.ownerUserId === ownerUserId && p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }

    const current = all[idx];
    const isParentManagingChild =
      Boolean(user && current.ownerUserId === user.id && current.id !== 'default');
    if (current.pinHash && current.pinSalt && user?.role !== 'admin' && !isParentManagingChild) {
      const currentPin = typeof req.body?.currentPin === 'string' ? req.body.currentPin.trim() : '';
      if (!currentPin || !verifySecret(currentPin, current.pinSalt, current.pinHash)) {
        res.status(401).json({ error: 'Entrez le NIP actuel pour modifier ce profil.' });
        return;
      }
    }

    const nextName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim().slice(0, 40)
        : current.name;

    let nextUsername = current.username;
    if (typeof req.body?.username === 'string') {
      const cleaned = req.body.username.trim().toLowerCase();
      if (cleaned && !/^[a-z0-9_.-]{3,32}$/.test(cleaned)) {
        res.status(400).json({
          error: 'Nom d’utilisateur invalide (3 à 32 caractères : lettres, chiffres, . _ -).',
        });
        return;
      }
      if (
        cleaned &&
        all.some(
          (p) =>
            p.ownerUserId === ownerUserId &&
            p.id !== id &&
            (p.username || p.linkedUsername) === cleaned
        )
      ) {
        res.status(409).json({ error: 'Ce nom d’utilisateur est déjà pris dans le foyer.' });
        return;
      }
      nextUsername = cleaned || undefined;
    }

    const nextColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : current.avatarColor;
    const nextKids = typeof req.body?.isKids === 'boolean' ? req.body.isKids : current.isKids;
    const nextAllowedCategories =
      req.body?.allowedCategories !== undefined
        ? sanitizeProfileAllowedCategories(req.body.allowedCategories, user)
        : current.allowedCategories ?? null;

    let pinSalt = current.pinSalt;
    let pinHash = current.pinHash;
    if (req.body?.removePin === true) {
      pinSalt = undefined;
      pinHash = undefined;
    } else if (typeof req.body?.newPin === 'string' && req.body.newPin.trim()) {
      const trimmed = req.body.newPin.trim();
      if (trimmed.length < 4 || trimmed.length > 12) {
        res.status(400).json({ error: 'Le NIP doit contenir entre 4 et 12 caractères.' });
        return;
      }
      const hashed = hashSecret(trimmed);
      pinSalt = hashed.salt;
      pinHash = hashed.hash;
    }

    // Sync allowedCategories and optional newPassword onto linked child/family user account created by caller
    if (current.linkedUserId || current.linkedUsername) {
      const usersList = readUsers();
      const linkedIdx = usersList.findIndex(
        (u) =>
          (current.linkedUserId && u.id === current.linkedUserId) ||
          (u.parentUserId === user?.id && current.linkedUsername && u.username === current.linkedUsername)
      );
      if (linkedIdx >= 0 && usersList[linkedIdx].role !== 'admin') {
        const linkedUser = { ...usersList[linkedIdx] };
        const parentPerms =
          user && user.role !== 'admin'
            ? normalizeClientPermissions(user.permissions)
            : DEFAULT_CLIENT_PERMISSIONS;
        linkedUser.displayName = nextName;
        linkedUser.allowedCategories = nextAllowedCategories;
        linkedUser.permissions = {
          ...normalizeClientPermissions(linkedUser.permissions),
          ...parentPerms,
          canManageProfiles: false,
          canSeeDiscover: parentPerms.canSeeDiscover && !nextKids,
        };
        if (typeof req.body?.newPassword === 'string' && req.body.newPassword.trim()) {
          const nextPass = req.body.newPassword.trim();
          if (nextPass.length < 6 || nextPass.length > 128) {
            res.status(400).json({ error: 'Le mot de passe doit contenir entre 6 et 128 caractères.' });
            return;
          }
          const hashedPass = hashSecret(nextPass);
          linkedUser.salt = hashedPass.salt;
          linkedUser.passwordHash = hashedPass.hash;
          linkedUser.tokenVersion = (linkedUser.tokenVersion ?? 0) + 1;
        }
        usersList[linkedIdx] = linkedUser;
        writeUsers(usersList);

        // Mirror updates onto the linked user's own default profile as well
        const linkedDefaultIdx = all.findIndex(
          (p) => p.ownerUserId === linkedUser.id && p.id === 'default'
        );
        if (linkedDefaultIdx >= 0) {
          all[linkedDefaultIdx] = {
            ...all[linkedDefaultIdx],
            name: nextName,
            avatarColor: nextColor,
            isKids: nextKids,
            allowedCategories: nextAllowedCategories,
          };
        }
      }
    }

    all[idx] = {
      ...current,
      name: nextName,
      username: nextUsername,
      avatarColor: nextColor,
      isKids: nextKids,
      hasPin: Boolean(pinHash),
      pinSalt,
      pinHash,
      allowedCategories: nextAllowedCategories,
    };
    writeFamilyProfiles(all);
    catalogRevision = Date.now();
    res.json({ profile: toPublicFamilyProfile(all[idx]) });
  });

  app.delete('/api/family/profiles/:id', (req, res) => {
    const id = String(req.params.id || '');
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canManageProfiles')) {
      res.status(403).json({ error: 'La suppression de profils foyer est désactivée par l’administrateur.' });
      return;
    }
    const callerActiveProfile = getActiveProfileForRequest(req, user);
    if (callerActiveProfile?.isKids && user?.role !== 'admin') {
      res.status(403).json({
        error: 'Passez sur un profil parent pour supprimer un profil.',
      });
      return;
    }
    const currentIp = extractClientIp(req);
    if (user && user.role !== 'admin') {
      const callerStored = readUsers().find((u) => u.id === user.id);
      if (callerStored?.parentUserId) {
        res.status(403).json({
          error: 'Seul le compte foyer principal peut supprimer des comptes famille.',
        });
        return;
      }
      if (callerStored?.householdIp && !isSameHouseholdIp(callerStored.householdIp, currentIp)) {
        res.status(403).json({
          error: 'Suppression refusée : action autorisée uniquement sous le même foyer (même IP).',
        });
        return;
      }
    }
    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const mine = all.filter((p) => p.ownerUserId === ownerUserId);
    if (mine.length <= 1) {
      res.status(400).json({ error: 'Au moins un profil doit rester actif.' });
      return;
    }
    const target = mine.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    const isParentDeletingSubProfile = Boolean(user && target.ownerUserId === user.id && target.id !== 'default');
    if (target.pinHash && target.pinSalt && user?.role !== 'admin' && !isParentDeletingSubProfile) {
      const suppliedPin =
        typeof req.body?.pin === 'string'
          ? req.body.pin.trim()
          : typeof req.headers['x-profile-pin'] === 'string'
            ? req.headers['x-profile-pin'].trim()
            : '';
      if (!suppliedPin || !verifySecret(suppliedPin, target.pinSalt, target.pinHash)) {
        res.status(401).json({ error: 'Code NIP requis pour supprimer ce profil protégé.' });
        return;
      }
    }
    // Remove linked child/family login account if created by this parent user
    let removedLinkedUserId: string | undefined;
    if (user && (target.linkedUserId || target.linkedUsername)) {
      const usersList = readUsers();
      const linked = usersList.find(
        (u) =>
          u.role !== 'admin' &&
          u.parentUserId === user.id &&
          ((target.linkedUserId && u.id === target.linkedUserId) ||
            (target.linkedUsername && u.username === target.linkedUsername))
      );
      if (linked) {
        removedLinkedUserId = linked.id;
        writeUsers(usersList.filter((u) => u.id !== linked.id));
        for (const [key, session] of livePlaybackSessions.entries()) {
          if (session.userId === linked.id) livePlaybackSessions.delete(key);
        }
      }
    }
    const next = all.filter(
      (p) =>
        !(p.ownerUserId === ownerUserId && p.id === id) &&
        !(removedLinkedUserId && p.ownerUserId === removedLinkedUserId)
    );
    writeFamilyProfiles(next);
    catalogRevision = Date.now();
    res.json({ deletedId: id });
  });

  // Cross-device Watch Progress & Rich Listening History
  app.get('/api/progress', (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!hasClientPermission(user, 'canViewHistory')) {
      res.json({ progress: {} });
      return;
    }
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    const rawBucket = store[bucketKey] || {};
    const catalogMap = new Map(readCatalog().map((item) => [item.id, item]));
    const enrichedBucket: Record<string, WatchProgressEntry> = {};
    let staleRemoved = false;
    for (const [mediaId, entry] of Object.entries(rawBucket)) {
      const catalogItem = catalogMap.get(mediaId);
      if (!catalogItem) {
        delete rawBucket[mediaId];
        staleRemoved = true;
        continue;
      }
      enrichedBucket[mediaId] = enrichProgressEntry(entry, catalogItem);
    }
    if (staleRemoved && store[bucketKey]) {
      if (Object.keys(rawBucket).length === 0) {
        delete store[bucketKey];
      }
      writeProgressStore(store);
    }
    res.json({ progress: enrichedBucket });
  });

  app.post('/api/progress', (req, res) => {
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    const hasExplicitWatched = typeof req.body?.watched === 'boolean';
    if (settings.privacy.disableHistory && !hasExplicitWatched) {
      res.json({ saved: false });
      return;
    }
    if (!hasClientPermission(user, 'canViewHistory') && !hasExplicitWatched) {
      res.json({ saved: false });
      return;
    }
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
    const positionSec = Number(req.body?.positionSec || 0);
    const durationSec = Number(req.body?.durationSec || 0);

    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId) || !Number.isFinite(positionSec)) {
      res.status(400).json({ error: 'Paramètres de progression invalides.' });
      return;
    }

    const catalog = readCatalog();
    const mediaItem = catalog.find((m) => m.id === mediaId);
    if (!mediaItem) {
      res.status(404).json({ error: 'Média retiré de la base de données.' });
      return;
    }
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    if (!store[bucketKey]) store[bucketKey] = {};
    const existing = store[bucketKey][mediaId];
    const safePos = Math.max(0, Math.floor(positionSec));
    const safeDur = Math.max(
      0,
      Math.floor(Number.isFinite(durationSec) && durationSec > 0 ? durationSec : mediaItem.durationSec || existing?.durationSec || 0)
    );
    const reachedCredits = isPlaybackAtCredits(safePos, safeDur);
    const resolvedWatched = hasExplicitWatched
      ? Boolean(req.body.watched)
      : reachedCredits
        ? true
        : existing?.watched;

    const baseEntry: WatchProgressEntry = {
      ...(existing || {}),
      mediaId,
      positionSec: safePos,
      durationSec: safeDur,
      updatedAt: Date.now(),
      ...(typeof resolvedWatched === 'boolean' ? { watched: resolvedWatched } : {}),
    };
    store[bucketKey][mediaId] = enrichProgressEntry(baseEntry, mediaItem);
    writeProgressStore(store);

    let watchlistRemoved = false;
    if (resolvedWatched === true || reachedCredits) {
      watchlistRemoved = cleanupWatchlistOnMediaWatched({
        bucketKey,
        mediaId,
        mediaItem,
        progressBucket: store[bucketKey],
        catalog,
      });
    }

    res.json({ saved: true, entry: store[bucketKey][mediaId], watchlistRemoved });
  });

  app.delete('/api/progress', requireAdmin, (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const mediaId = typeof req.query.mediaId === 'string' ? req.query.mediaId.trim() : '';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    if (store[bucketKey]) {
      if (mediaId) {
        delete store[bucketKey][mediaId];
      } else {
        delete store[bucketKey];
      }
      writeProgressStore(store);
    }
    res.json({ cleared: true });
  });

  // Cross-device Up Next Watchlist ("À visionner prochainement")
  app.get('/api/watchlist', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readWatchlistStore();
    const list = Array.isArray(store[bucketKey]) ? store[bucketKey] : [];
    const catalogMap = new Map(readCatalog().map((m) => [m.id, m]));
    const enriched = list.map((entry) => {
      const m = catalogMap.get(entry.mediaId);
      if (!m) return entry;
      return {
        ...entry,
        title: m.seriesName || m.title || entry.title,
        posterUrl: m.posterUrl || entry.posterUrl,
        category: m.category || entry.category,
        mediaKind: m.mediaKind || entry.mediaKind,
        seriesName: entry.seriesName ?? m.seriesName,
      };
    });
    res.json({ items: enriched });
  });

  app.post('/api/watchlist', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.body?.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.body.profileId)
        ? req.body.profileId
        : 'default';
    const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
    const rawSeries = typeof req.body?.seriesName === 'string' ? req.body.seriesName.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mediaId)) {
      res.status(400).json({ error: 'Identifiant média invalide.' });
      return;
    }
    const mediaItem = readCatalog().find((m) => m.id === mediaId);
    const seriesName = rawSeries || (req.body?.isSeries ? mediaItem?.seriesName : undefined) || undefined;
    const seriesKey = (seriesName || '').trim().toLowerCase();

    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readWatchlistStore();
    const current = Array.isArray(store[bucketKey]) ? store[bucketKey] : [];
    const filtered = current.filter((entry) => {
      const entrySeriesKey = (entry.seriesName || '').trim().toLowerCase();
      if (seriesKey && entrySeriesKey === seriesKey) return false;
      if (!seriesKey && !entrySeriesKey && entry.mediaId === mediaId) return false;
      return true;
    });

    const newEntry: WatchlistEntry = {
      mediaId,
      ...(seriesName ? { seriesName } : {}),
      addedAt: Date.now(),
      title: seriesName || mediaItem?.title,
      posterUrl: mediaItem?.posterUrl,
      category: mediaItem?.category,
      mediaKind: mediaItem?.mediaKind,
    };
    store[bucketKey] = [newEntry, ...filtered];
    writeWatchlistStore(store);
    res.json({ items: store[bucketKey] });
  });

  app.delete('/api/watchlist', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const mediaId = typeof req.query.mediaId === 'string' ? req.query.mediaId.trim() : '';
    const seriesName = typeof req.query.seriesName === 'string' ? req.query.seriesName.trim() : '';
    const seriesKey = seriesName.toLowerCase();

    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readWatchlistStore();
    const current = Array.isArray(store[bucketKey]) ? store[bucketKey] : [];
    const next = current.filter((entry) => {
      const entrySeriesKey = (entry.seriesName || '').trim().toLowerCase();
      if (seriesKey && entrySeriesKey === seriesKey) return false;
      if (mediaId && entry.mediaId === mediaId && (!seriesKey || !entrySeriesKey)) return false;
      return true;
    });
    store[bucketKey] = next;
    writeWatchlistStore(store);
    res.json({ items: next });
  });

  // Cross-device User Player Preferences (Quality, Sound Layout, Audio Track/Language, Bit-Depth, Volume, Speed)
  app.get('/api/preferences/player', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const profileId =
      typeof req.query.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(req.query.profileId)
        ? req.query.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readPlayerPrefsStore();
    res.json({ preferences: store[bucketKey] || null });
  });

  const handleSavePlayerPreferences = (req: Request, res: Response) => {
    const user = getAuthenticatedUser(req);
    const ownerUserId = user?.id || 'household';
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const profileId =
      typeof body.profileId === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(body.profileId)
        ? body.profileId
        : 'default';
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readPlayerPrefsStore();

    if (body.reset === true) {
      delete store[bucketKey];
      writePlayerPrefsStore(store);
      res.json({ saved: true, preferences: null });
      return;
    }

    const existing = store[bucketKey];
    const next = sanitizePlayerPreferencesPatch(body, existing);
    store[bucketKey] = next;
    writePlayerPrefsStore(store);
    res.json({ saved: true, preferences: next });
  };

  app.put('/api/preferences/player', requireMediaViewer, handleSavePlayerPreferences);
  app.post('/api/preferences/player', requireMediaViewer, handleSavePlayerPreferences);

  // --- Media Catalog & Short-lived Stream Tickets ---
  app.get('/api/catalog/version', (_req, res) => {
    const catalog = readCatalog();
    const folders = readHostFolders();
    res.json({
      version: catalogRevision,
      count: catalog.length,
      foldersCount: folders.length,
      backgroundSyncRunning: backgroundEnrichState.running,
      backgroundPendingCount: backgroundEnrichState.pendingCount,
    });
  });

  app.get('/api/media', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    const isAdmin = user?.role === 'admin';
    const settings = readSettings();
    const activeProfile = getActiveProfileForRequest(req, user);
    const etag = `W/"${catalogRevision}-${user?.id || 'anon'}-${isAdmin ? 'adm' : 'usr'}-${activeProfile?.id || 'default'}-${settings.privacy.requireAuthForMedia ? 1 : 0}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    const catalog = readCatalog();
    const visible = catalog.filter((item) =>
      canUserAccessMediaItem(user, item, settings, activeProfile)
    );

    const payload = isAdmin
      ? visible
      : visible.map(({ sourcePath: _sp, sourceLabel: _sl, ...rest }) => rest);

    res.json({ items: payload });
  });

  app.post('/api/catalog/auto-sync', requireMediaViewer, async (_req, res) => {
    const result = await runAutoHostSync('app-launch', { minCooldownMs: 8000 });
    res.json(result);
  });

  app.post('/api/media/:id/stream-ticket', requireMediaViewer, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    const activeProfile = getActiveProfileForRequest(req, user);
    const mediaItem = readCatalog().find((m) => m.id === id);
    if (!mediaItem) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }
    if (!canUserAccessMediaItem(user, mediaItem, settings, activeProfile)) {
      res.status(403).json({ error: 'Accès à ce média non autorisé pour ce profil ou compte.' });
      return;
    }
    if (!hasClientPermission(user, 'canWatchMedia')) {
      res.status(403).json({ error: 'La lecture de médias est désactivée pour votre compte.' });
      return;
    }
    if (!user) {
      res.json({ ticket: '' });
      return;
    }
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '';
    if (bearer) {
      setSessionCookie(res, req, bearer);
    }
    upsertUserDevice(req, user.id, {
      lastMediaTitle: mediaItem?.title,
    });
    const ticket = createMediaStreamTicket(id, user.id, activeProfile?.id);
    res.json({ ticket });
  });

  // Upload media (Admin only once configured) — streamed directly to disk without buffering into RAM
  app.post('/api/media/upload', requireAdmin, async (req, res) => {
    let destPath = '';
    try {
      const rawTitle = decodeURIComponent(String(req.headers['x-media-title'] || ''))
        .replace(/[\r\n<>]/g, '')
        .trim()
        .slice(0, 80);

      const rawFilename = decodeURIComponent(
        String(req.headers['x-media-filename'] || 'media.mp4')
      );
      const ext = path.extname(path.basename(rawFilename)).toLowerCase();
      if (!MEDIA_EXTS.has(ext)) {
        res.status(400).json({
          error:
            'Format non pris en charge. Utilisez MP4, WebM, MOV, M4V, MKV, MP3, M4A, WAV, OGG ou FLAC.',
        });
        return;
      }

      const mediaKind: MediaKind = AUDIO_EXTS.has(ext) ? 'audio' : 'video';

      const rawCategory = decodeURIComponent(
        String(req.headers['x-media-category'] || (mediaKind === 'audio' ? 'Musique' : 'Film'))
      ) as MediaCategory;
      const category = ALLOWED_CATEGORIES.includes(rawCategory)
        ? rawCategory
        : mediaKind === 'audio'
          ? 'Musique'
          : 'Film';

      const rawVisibility = String(
        req.headers['x-media-visibility'] || 'external'
      ) as PrivacyVisibility;
      const visibility: PrivacyVisibility =
        rawVisibility === 'localhost' || rawVisibility === 'lan'
          ? rawVisibility
          : 'external';

      const rawDesc = decodeURIComponent(String(req.headers['x-media-description'] || ''))
        .replace(/[\r\n<>]/g, ' ')
        .trim()
        .slice(0, 400);

      const rawSeries = decodeURIComponent(String(req.headers['x-media-series'] || ''))
        .replace(/[\r\n<>]/g, '')
        .trim()
        .slice(0, 80);

      const rawYear = Number(req.headers['x-media-year'] || 0);
      const parsed = parseMediaFilename(rawFilename, category, mediaKind);
      const hasExplicitUploadYear = Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 2100;
      const year = hasExplicitUploadYear
        ? Math.round(rawYear)
        : parsed.year || 0;

      const id = `media-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const safeDiskName = `${id}${ext}`;
      destPath = path.resolve(UPLOADS_DIR, safeDiskName);
      if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin de destination invalide.' });
        return;
      }

      let bytesWritten = 0;
      const writeStream = fs.createWriteStream(destPath, { highWaterMark: 1024 * 1024 });
      req.on('data', (chunk: Buffer) => {
        bytesWritten += chunk.length;
      });
      await pipeline(req, writeStream);

      if (bytesWritten === 0) {
        try {
          fs.unlinkSync(destPath);
        } catch {
          // Ignore cleanup
        }
        res.status(400).json({ error: 'Fichier média vide ou manquant.' });
        return;
      }

      const newItem: MediaItem = {
        id,
        title: rawTitle || parsed.cleanTitle || path.basename(rawFilename, ext),
        subtitle: rawSeries
          ? `${rawSeries} · Import manuel`
          : `Import manuel · ${ext.replace('.', '').toUpperCase()}`,
        description: rawDesc || 'Média hébergé localement sur votre serveur PlayOn.',
        category: parsed.detectedCategory || category,
        mediaKind,
        seriesName: rawSeries || parsed.seriesName || undefined,
        seasonNumber: parsed.seasonNumber,
        episodeNumber: parsed.episodeNumber,
        year,
        yearVerified: hasExplicitUploadYear || Boolean(parsed.year),
        durationSec: 0,
        resolution: mediaKind === 'audio' ? 'Audio HQ' : 'Source locale',
        codec: ext.replace('.', '').toUpperCase(),
        container: ext.replace('.', '').toUpperCase(),
        sizeBytes: bytesWritten,
        filename: safeDiskName,
        sourceLabel: 'Import manuel',
        originType: 'upload',
        posterUrl: '',
        createdAt: new Date().toISOString(),
        isSample: false,
        visibility,
      };

      const catalog = readCatalog();
      catalog.unshift(newItem);
      writeCatalog(catalog);

      res.status(201).json({ item: newItem });

      // Probe & enrich metadata in background so upload finishes immediately
      if (req.headers['x-media-auto-enrich'] !== '0') {
        scheduleBackgroundSyncEnrich([newItem.id]);
      } else {
        setImmediate(async () => {
          const probed = await probeMediaFileAsync(destPath).catch(() => null);
          if (!probed) return;
          const patch = new Map<string, Partial<MediaItem>>();
          patch.set(newItem.id, {
            durationSec: probed.durationSec,
            resolution: probed.resolution,
            codec: probed.codec,
            videoCodec: probed.videoCodec,
            audioCodec: probed.audioCodec,
            container: probed.container,
            width: probed.width,
            height: probed.height,
            bitrateKbps: probed.bitrateKbps,
            isLosslessAudio: probed.isLosslessAudio,
          });
          flushEnrichedCatalogBatch(patch);
        });
      }
    } catch (err) {
      if (destPath && fs.existsSync(destPath)) {
        try {
          fs.unlinkSync(destPath);
        } catch {
          // Ignore partial file cleanup error
        }
      }
      console.error('Upload error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Erreur lors de l’enregistrement du média.' });
      }
    }
  });

  // Search IMDb / TVMaze / iTunes / Wikipedia metadata candidates (Admin only)
  app.get('/api/metadata/search', requireAdmin, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Terme de recherche requis.' });
      return;
    }
    const rawCat = typeof req.query.category === 'string' ? (req.query.category as MediaCategory) : 'Film';
    const category = ALLOWED_CATEGORIES.includes(rawCat) ? rawCat : 'Film';
    const yearNum = Number(req.query.year);
    const year = Number.isFinite(yearNum) && yearNum >= 1900 && yearNum <= 2100 ? yearNum : undefined;
    const mediaKind: MediaKind = req.query.mediaKind === 'audio' ? 'audio' : 'video';

    const results = await searchMetadataCandidates({ query, category, year, mediaKind });
    res.json({ results });
  });

  // Batch automatic cover, banner & current-year release date enrichment (preserves directory titles & manual overrides)
  app.post('/api/media/auto-enrich', requireAdmin, async (_req, res) => {
    metadataLookupCooldown.clear();
    const catalog = readCatalog();
    const currentYear = new Date().getFullYear();
    const targets = catalog.filter(
      (c) =>
        !c.isSample &&
        c.originType !== 'url' &&
        !isManualMetadataLocked(c) &&
        (!c.posterUrl || !c.backdropUrl || needsYearVerification(c, currentYear))
    );

    let enrichedCount = 0;
    await runWithConcurrency(targets, 4, async (target) => {
      try {
        const updated = await applyMetadataCandidateToItem(target, undefined, {
          preserveTitle: true,
        });
        const hasYearSignal =
          Boolean(updated.releaseDate) ||
          (Boolean(updated.year) && updated.yearVerified === true);
        if (updated.posterUrl || updated.backdropUrl || hasYearSignal) {
          if (
            updated.posterUrl !== target.posterUrl ||
            updated.backdropUrl !== target.backdropUrl ||
            updated.releaseDate !== target.releaseDate ||
            updated.year !== target.year ||
            updated.yearVerified !== target.yearVerified
          ) {
            enrichedCount += 1;
          }
          const idx = catalog.findIndex((c) => c.id === target.id);
          if (idx >= 0) {
            catalog[idx] = updated;
          }
        } else {
          metadataLookupCooldown.set(target.id, Date.now());
          if (
            target.year >= currentYear - 1 &&
            !target.releaseDate &&
            !getExplicitSourceYear(target)
          ) {
            const idx = catalog.findIndex((c) => c.id === target.id);
            if (idx >= 0) {
              catalog[idx] = { ...target, year: 0, yearVerified: true };
              enrichedCount += 1;
            }
          }
        }
      } catch {
        metadataLookupCooldown.set(target.id, Date.now());
      }
    });

    if (enrichedCount > 0) {
      writeCatalog(catalog);
    }

    const remainingMissingCount = catalog.filter(
      (c) => !c.isSample && (!c.posterUrl || !c.backdropUrl)
    ).length;

    res.json({
      checkedCount: targets.length,
      enrichedCount,
      remainingMissingCount,
      version: catalogRevision,
    });
  });

  // Apply metadata candidate (or auto-search) to an existing catalog item (Admin only)
  app.post('/api/media/:id/enrich', requireAdmin, async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const catalog = readCatalog();
    const index = catalog.findIndex((entry) => entry.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }

    const current = catalog[index];
    const body = req.body || {};
    let candidate = body.candidate as MetadataCandidate | undefined;
    if (!candidate) {
      const q =
        typeof body.query === 'string' && body.query.trim()
          ? body.query.trim()
          : current.seriesName || current.title;
      const results = await searchMetadataCandidates({
        query: q,
        category: ALLOWED_CATEGORIES.includes(body.category) ? body.category : current.category,
        year: typeof body.year === 'number' ? body.year : getExplicitSourceYear(current),
        mediaKind: current.mediaKind,
      });
      candidate = results.find((r) => r.posterUrl) || results[0];
    }

    if (!candidate) {
      res.status(404).json({ error: 'Aucune fiche IMDb/TMDB/TVMaze trouvée pour ce titre.' });
      return;
    }

    const updated = await applyMetadataCandidateToItem(current, candidate, {
      preserveTitle: body.preserveTitle === true,
      forceReplaceImages: true,
    });
    catalog[index] = updated;
    writeCatalog(catalog);
    writeWindowsSourceSidecar(updated, readHostFolders(), { copyCovers: true });
    res.json({ item: updated });
  });

  // List allowed target directories for in-place original file editing (Admin only)
  app.get('/api/admin/file-directories', requireAdmin, (_req, res) => {
    const folders = readHostFolders();
    const directories: Array<{
      path: string;
      label: string;
      kind: 'uploads' | 'host-folder';
      folderId?: string;
    }> = [];
    const seen = new Set<string>();
    const addDir = (
      dirPath: string,
      label: string,
      kind: 'uploads' | 'host-folder',
      folderId?: string
    ) => {
      const resolved = path.resolve(dirPath);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) return;
      seen.add(key);
      directories.push({ path: resolved, label, kind, folderId });
    };

    addDir(UPLOADS_DIR, 'Imports serveur (uploads)', 'uploads');
    try {
      for (const entry of fs.readdirSync(UPLOADS_DIR, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          addDir(
            path.join(UPLOADS_DIR, entry.name),
            `Imports serveur / ${entry.name}`,
            'uploads'
          );
        }
      }
    } catch {
      // Ignore read errors
    }

    for (const folder of folders) {
      const resolvedRoot = path.resolve(folder.path);
      if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
        continue;
      }
      addDir(resolvedRoot, `${folder.label} (${resolvedRoot})`, 'host-folder', folder.id);
      try {
        const subdirs = fs
          .readdirSync(resolvedRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
          .slice(0, 25);
        for (const sub of subdirs) {
          addDir(
            path.join(resolvedRoot, sub.name),
            `${folder.label} / ${sub.name}`,
            'host-folder',
            folder.id
          );
        }
      } catch {
        // Ignore subdirectory read error
      }
    }

    res.json({
      uploadsDir: UPLOADS_DIR,
      hostFolders: folders,
      directories,
    });
  });

  // Helper checks for Admin directory management (strictly confined to UPLOADS_DIR & registered host folders)
  const isAllowedMediaDirPath = (candidatePath: string, folders: HostFolderEntry[]): boolean =>
    isPathInsideDir(candidatePath, UPLOADS_DIR) ||
    folders.some((f) => isPathInsideDir(candidatePath, f.path));

  const isProtectedMediaRoot = (candidatePath: string, folders: HostFolderEntry[]): boolean => {
    const resolved = path.resolve(candidatePath);
    const roots = [UPLOADS_DIR, ...folders.map((f) => f.path)].map((r) => path.resolve(r));
    if (process.platform === 'win32') {
      const targetLower = resolved.toLowerCase();
      return roots.some((r) => r.toLowerCase() === targetLower);
    }
    return roots.includes(resolved);
  };

  const sanitizeDirectoryName = (raw: string): { name?: string; error?: string } => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { error: 'Le nom du répertoire ne peut pas être vide.' };
    }
    if (
      trimmed === '.' ||
      trimmed === '..' ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      trimmed.includes('\0') ||
      /[<>:"|?*\x00-\x1f]/.test(trimmed)
    ) {
      return { error: 'Nom de répertoire invalide (caractères interdits ou séparateurs).' };
    }
    if (trimmed.length > 120) {
      return { error: 'Le nom du répertoire dépasse 120 caractères.' };
    }
    return { name: trimmed };
  };

  const moveDirectoryInPlace = (oldDir: string, newDir: string): void => {
    fs.mkdirSync(path.dirname(newDir), { recursive: true });
    try {
      fs.renameSync(oldDir, newDir);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EXDEV') throw err;
      fs.cpSync(oldDir, newDir, { recursive: true });
      fs.rmSync(oldDir, { recursive: true, force: false });
    }
  };

  // List subdirectories & media inside allowed media directories (Admin only)
  app.get('/api/admin/directories/list', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawDir = typeof req.query.dir === 'string' && req.query.dir.trim()
      ? req.query.dir.trim()
      : UPLOADS_DIR;
    const currentDir = path.resolve(rawDir);

    if (!isAllowedMediaDirPath(currentDir, folders)) {
      res.status(403).json({
        error: 'Accès limité aux répertoires médias autorisés (Imports serveur et dossiers hôtes).',
      });
      return;
    }
    if (!fs.existsSync(currentDir) || !fs.statSync(currentDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire introuvable sur le serveur.' });
      return;
    }

    const roots = [
      {
        path: path.resolve(UPLOADS_DIR),
        label: 'Imports serveur (uploads)',
        kind: 'uploads' as const,
      },
      ...folders
        .filter((f) => fs.existsSync(path.resolve(f.path)) && fs.statSync(path.resolve(f.path)).isDirectory())
        .map((f) => ({
          path: path.resolve(f.path),
          label: f.label,
          kind: 'host-folder' as const,
          folderId: f.id,
        })),
    ];

    const catalog = readCatalog();
    const subdirectories: Array<{
      name: string;
      path: string;
      mediaCount: number;
      childFolderCount: number;
    }> = [];

    try {
      const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const d of dirents) {
        if (!d.isDirectory() || d.name.startsWith('.')) continue;
        const subPath = path.resolve(currentDir, d.name);
        let childFolderCount = 0;
        try {
          childFolderCount = fs
            .readdirSync(subPath, { withFileTypes: true })
            .filter((cd) => cd.isDirectory() && !cd.name.startsWith('.')).length;
        } catch {
          childFolderCount = 0;
        }
        const mediaCount = catalog.filter((item) => {
          const itemPath = resolveMediaFilePath(item, folders);
          return Boolean(itemPath && isPathInsideDir(itemPath, subPath));
        }).length;
        subdirectories.push({
          name: d.name,
          path: subPath,
          mediaCount,
          childFolderCount,
        });
      }
      subdirectories.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      // Ignore permission errors
    }

    const mediaItems = catalog.filter((item) => {
      const itemPath = resolveMediaFilePath(item, folders);
      if (!itemPath) return false;
      const itemDir = path.dirname(itemPath);
      return process.platform === 'win32'
        ? itemDir.toLowerCase() === currentDir.toLowerCase()
        : itemDir === currentDir;
    });

    const isRoot = isProtectedMediaRoot(currentDir, folders);
    const parentCandidate = path.dirname(currentDir);
    const parentDir =
      !isRoot && parentCandidate !== currentDir && isAllowedMediaDirPath(parentCandidate, folders)
        ? parentCandidate
        : null;

    res.json({
      currentDir,
      parentDir,
      isRoot,
      roots,
      subdirectories,
      mediaItems,
    });
  });

  // Create a new media subdirectory inside an allowed media root (Admin only)
  app.post('/api/admin/directories', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawParent = typeof req.body?.parentDir === 'string' && req.body.parentDir.trim()
      ? req.body.parentDir.trim()
      : UPLOADS_DIR;
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';

    const parentDir = path.resolve(rawParent);
    if (!isAllowedMediaDirPath(parentDir, folders)) {
      res.status(403).json({
        error: 'Le dossier parent doit se trouver dans les Imports serveur ou un dossier hôte enregistré.',
      });
      return;
    }
    if (!fs.existsSync(parentDir) || !fs.statSync(parentDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire parent introuvable.' });
      return;
    }

    const sanitized = sanitizeDirectoryName(rawName);
    if (!sanitized.name) {
      res.status(400).json({ error: sanitized.error || 'Nom de dossier invalide.' });
      return;
    }

    const newDir = path.resolve(parentDir, sanitized.name);
    if (!isPathInsideDir(newDir, parentDir) || newDir === parentDir) {
      res.status(400).json({ error: 'Chemin de répertoire invalide.' });
      return;
    }
    if (fs.existsSync(newDir)) {
      res.status(409).json({ error: `Le répertoire « ${sanitized.name} » existe déjà.` });
      return;
    }

    try {
      fs.mkdirSync(newDir, { recursive: false });
      res.status(201).json({ directory: newDir, name: sanitized.name });
    } catch (err) {
      res.status(500).json({
        error: `Impossible de créer le répertoire : ${
          err instanceof Error ? err.message : 'erreur système'
        }`,
      });
    }
  });

  // Rename or move a media subdirectory and sync all catalog paths (Admin only)
  app.patch('/api/admin/directories', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawSource = typeof req.body?.sourceDir === 'string' ? req.body.sourceDir.trim() : '';
    const rawNewName = typeof req.body?.newName === 'string' ? req.body.newName.trim() : '';
    const rawTargetParent =
      typeof req.body?.targetParentDir === 'string' && req.body.targetParentDir.trim()
        ? req.body.targetParentDir.trim()
        : '';

    if (!rawSource) {
      res.status(400).json({ error: 'Répertoire source requis.' });
      return;
    }

    const sourceDir = path.resolve(rawSource);
    if (!isAllowedMediaDirPath(sourceDir, folders) || isProtectedMediaRoot(sourceDir, folders)) {
      res.status(403).json({
        error: 'Seuls les sous-répertoires des médias peuvent être renommés ou déplacés (pas la racine principale).',
      });
      return;
    }
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire source introuvable.' });
      return;
    }

    const targetName = rawNewName
      ? sanitizeDirectoryName(rawNewName)
      : { name: path.basename(sourceDir) };
    if (!targetName.name) {
      res.status(400).json({ error: targetName.error || 'Nom de répertoire invalide.' });
      return;
    }

    const targetParent = rawTargetParent ? path.resolve(rawTargetParent) : path.dirname(sourceDir);
    if (!isAllowedMediaDirPath(targetParent, folders)) {
      res.status(403).json({
        error: 'Le répertoire de destination doit rester dans un dossier média autorisé.',
      });
      return;
    }
    if (!fs.existsSync(targetParent) || !fs.statSync(targetParent).isDirectory()) {
      res.status(404).json({ error: 'Répertoire de destination introuvable.' });
      return;
    }

    const destDir = path.resolve(targetParent, targetName.name);
    const sameCaseInsensitive =
      process.platform === 'win32' && destDir.toLowerCase() === sourceDir.toLowerCase();
    const exactSame = destDir === sourceDir;

    if (exactSame) {
      res.json({ directory: destDir, updatedCount: 0 });
      return;
    }

    if (!sameCaseInsensitive && isPathInsideDir(destDir, sourceDir)) {
      res.status(400).json({
        error: 'Impossible de déplacer un répertoire à l’intérieur de lui-même.',
      });
      return;
    }

    if (!sameCaseInsensitive && fs.existsSync(destDir)) {
      res.status(409).json({
        error: `Un dossier ou fichier nommé « ${targetName.name} » existe déjà à destination.`,
      });
      return;
    }

    try {
      moveDirectoryInPlace(sourceDir, destDir);
    } catch (err) {
      res.status(500).json({
        error: `Impossible de déplacer/renommer le répertoire : ${
          err instanceof Error ? err.message : 'erreur système'
        }`,
      });
      return;
    }

    const catalog = readCatalog();
    let updatedCount = 0;
    const nextCatalog = catalog.map((item) => {
      let existingAbs: string | null = null;
      if (item.sourcePath && isPathInsideDir(item.sourcePath, sourceDir)) {
        existingAbs = path.resolve(item.sourcePath);
      } else if (!item.isSample && item.originType === 'upload' && item.filename) {
        const candidate = path.resolve(UPLOADS_DIR, item.filename);
        if (isPathInsideDir(candidate, sourceDir)) existingAbs = candidate;
      }
      if (!existingAbs) return item;

      const relFromOld = path.relative(sourceDir, existingAbs);
      const newAbs = path.resolve(destDir, relFromOld);
      const matchedFolder = folders
        .filter((f) => isPathInsideDir(newAbs, f.path))
        .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)[0];

      updatedCount += 1;
      const movedContext = extractDirectoryMediaContext({
        sourcePath: newAbs,
        rootFolderPath: matchedFolder?.path,
        title: item.title,
        seriesName: item.seriesName,
        filename: path.basename(newAbs),
      });
      if (matchedFolder) {
        return {
          ...item,
          filename: path.basename(newAbs),
          sourcePath: newAbs,
          sourceFolderId: matchedFolder.id,
          sourceLabel: matchedFolder.label,
          genre: movedContext.genre || item.genre,
          originType: 'host-folder' as const,
        };
      }
      if (isPathInsideDir(newAbs, UPLOADS_DIR)) {
        const relFromUploads = path.relative(UPLOADS_DIR, newAbs);
        return {
          ...item,
          filename: relFromUploads,
          sourcePath: relFromUploads.includes(path.sep) ? newAbs : undefined,
          sourceFolderId: undefined,
          sourceLabel:
            path.dirname(relFromUploads) === '.'
              ? 'Import local'
              : `Import local / ${path.dirname(relFromUploads)}`,
          genre: movedContext.genre || item.genre,
          originType: 'upload' as const,
        };
      }
      return {
        ...item,
        filename: path.basename(newAbs),
        sourcePath: newAbs,
        genre: movedContext.genre || item.genre,
      };
    });

    if (updatedCount > 0) {
      writeCatalog(nextCatalog);
    }

    res.json({ directory: destDir, updatedCount });
  });

  // Delete a media subdirectory (empty by default, or recursive when deleteContents=true)
  app.delete('/api/admin/directories', requireAdmin, (req, res) => {
    const folders = readHostFolders();
    const rawDir =
      typeof req.body?.dir === 'string' && req.body.dir.trim()
        ? req.body.dir.trim()
        : typeof req.query.dir === 'string' && req.query.dir.trim()
          ? req.query.dir.trim()
          : '';
    const deleteContents = req.body?.deleteContents === true || req.query.deleteContents === '1';

    if (!rawDir) {
      res.status(400).json({ error: 'Chemin du répertoire requis.' });
      return;
    }

    const targetDir = path.resolve(rawDir);
    if (!isAllowedMediaDirPath(targetDir, folders) || isProtectedMediaRoot(targetDir, folders)) {
      res.status(403).json({
        error: 'Seuls les sous-répertoires créés dans les médias peuvent être supprimés (pas les racines principales).',
      });
      return;
    }
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      res.status(404).json({ error: 'Répertoire introuvable.' });
      return;
    }

    const existingEntries = fs.readdirSync(targetDir);
    if (existingEntries.length > 0 && !deleteContents) {
      res.status(409).json({
        error: 'Ce répertoire n’est pas vide. Confirmez la suppression avec son contenu pour tout effacer.',
        requiresRecursive: true,
        entryCount: existingEntries.length,
      });
      return;
    }

    try {
      if (deleteContents) {
        fs.rmSync(targetDir, { recursive: true, force: false });
      } else {
        fs.rmdirSync(targetDir);
      }
    } catch (err) {
      res.status(500).json({
        error: `Impossible de supprimer le répertoire : ${
          err instanceof Error ? err.message : 'erreur système'
        }`,
      });
      return;
    }

    const catalog = readCatalog();
    const removedItems: MediaItem[] = [];
    const remainingCatalog = catalog.filter((item) => {
      let itemPath: string | null = null;
      if (item.sourcePath) {
        itemPath = path.resolve(item.sourcePath);
      } else if (!item.isSample && item.originType === 'upload' && item.filename) {
        itemPath = path.resolve(UPLOADS_DIR, item.filename);
      }
      if (itemPath && isPathInsideDir(itemPath, targetDir)) {
        removedItems.push(item);
        return false;
      }
      return true;
    });

    if (removedItems.length > 0) {
      for (const removed of removedItems) {
        cleanupReplacedCoverFile(removed.posterUrl, remainingCatalog, removed.id);
        cleanupReplacedCoverFile(removed.backdropUrl, remainingCatalog, removed.id);
      }
      writeCatalog(remainingCatalog);
    }

    res.json({
      deletedDir: targetDir,
      removedMediaCount: removedItems.length,
    });
  });

  // Direct In-Place Original File & Metadata Edit (Admin only, zero copies)
  app.patch('/api/media/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }

    const catalog = readCatalog();
    const index = catalog.findIndex((entry) => entry.id === id);
    if (index === -1) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }

    const current = catalog[index];
    const folders = readHostFolders();
    const body = req.body || {};

    const requestedFilename =
      typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : undefined;
    const requestedDirectory =
      typeof body.directory === 'string' && body.directory.trim() ? body.directory.trim() : undefined;

    let nextFilename = current.filename;
    let nextSourcePath = current.sourcePath;
    let nextSourceFolderId = current.sourceFolderId;
    let nextSourceLabel = current.sourceLabel;
    let nextOriginType = current.originType;
    let nextSizeBytes = current.sizeBytes;
    let fileMoved = false;

    const existingFilePath = resolveMediaFilePath(current, folders);
    const currentBasename = existingFilePath
      ? path.basename(existingFilePath)
      : path.basename(current.filename);
    const currentDir = existingFilePath ? path.dirname(existingFilePath) : null;

    const wantsFilenameChange =
      requestedFilename !== undefined && requestedFilename !== currentBasename;
    const wantsDirectoryChange =
      requestedDirectory !== undefined &&
      (!currentDir || path.resolve(requestedDirectory) !== path.resolve(currentDir));

    if (wantsFilenameChange || wantsDirectoryChange) {
      if (current.isSample) {
        res.status(400).json({
          error: 'Les médias de démonstration intégrés ne peuvent pas être renommés ou déplacés sur le disque.',
        });
        return;
      }
      if (current.originType === 'url') {
        res.status(400).json({
          error: 'Ce média provient d’une URL externe et ne possède pas de fichier local à déplacer.',
        });
        return;
      }
      if (!existingFilePath || !fs.existsSync(existingFilePath)) {
        res.status(404).json({
          error: 'Le fichier original est introuvable sur le disque du serveur.',
        });
        return;
      }

      const fallbackExt = path.extname(existingFilePath) || path.extname(current.filename) || '.mp4';
      const sanitized = sanitizeEditableFilename(
        requestedFilename ?? currentBasename,
        fallbackExt
      );
      if (!sanitized.filename) {
        res.status(400).json({ error: sanitized.error || 'Nom de fichier invalide.' });
        return;
      }

      const targetDir = requestedDirectory
        ? path.resolve(requestedDirectory)
        : path.dirname(existingFilePath);

      const allowedTarget =
        isPathInsideDir(targetDir, UPLOADS_DIR) ||
        folders.some((f) => isPathInsideDir(targetDir, f.path)) ||
        isPathInsideDir(targetDir, path.dirname(existingFilePath));

      if (!allowedTarget) {
        res.status(400).json({
          error:
            'Le répertoire cible doit se trouver dans un dossier hôte enregistré ou dans le dossier d’import du serveur.',
        });
        return;
      }

      const newFilePath = path.resolve(targetDir, sanitized.filename);
      const isExactSamePath =
        process.platform === 'win32'
          ? newFilePath.toLowerCase() === existingFilePath.toLowerCase()
          : newFilePath === existingFilePath;
      const isCaseOnlyRename =
        process.platform === 'win32' &&
        newFilePath.toLowerCase() === existingFilePath.toLowerCase() &&
        newFilePath !== existingFilePath;

      if (!isExactSamePath || isCaseOnlyRename) {
        if (!isCaseOnlyRename && fs.existsSync(newFilePath)) {
          res.status(409).json({
            error: `Un fichier nommé « ${sanitized.filename} » existe déjà dans ce répertoire.`,
          });
          return;
        }
        try {
          moveFileInPlace(existingFilePath, newFilePath);
          moveWindowsSourceSidecar(existingFilePath, newFilePath);
        } catch (err) {
          res.status(500).json({
            error: `Impossible de modifier l’emplacement du fichier original : ${
              err instanceof Error ? err.message : 'erreur système'
            }`,
          });
          return;
        }
        fileMoved = true;
      }

      const matchedFolder = folders
        .filter((f) => isPathInsideDir(newFilePath, f.path))
        .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)[0];

      if (matchedFolder) {
        nextFilename = path.basename(newFilePath);
        nextSourcePath = newFilePath;
        nextSourceFolderId = matchedFolder.id;
        nextSourceLabel = matchedFolder.label;
        nextOriginType = 'host-folder';
      } else if (isPathInsideDir(newFilePath, UPLOADS_DIR)) {
        const relFromUploads = path.relative(UPLOADS_DIR, newFilePath);
        nextFilename = relFromUploads;
        nextSourcePath = relFromUploads.includes(path.sep) ? newFilePath : undefined;
        nextSourceFolderId = undefined;
        nextSourceLabel =
          path.dirname(relFromUploads) === '.'
            ? 'Import local'
            : `Import local / ${path.dirname(relFromUploads)}`;
        nextOriginType = 'upload';
      } else {
        nextFilename = path.basename(newFilePath);
        nextSourcePath = newFilePath;
      }

      try {
        nextSizeBytes = fs.statSync(newFilePath).size;
      } catch {
        // Keep previous size
      }
    }

    const nextTitle =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 100)
        : current.title;

    const nextSubtitle =
      typeof body.subtitle === 'string'
        ? body.subtitle.trim().slice(0, 140)
        : current.subtitle;

    const nextDescription =
      typeof body.description === 'string'
        ? body.description.trim().slice(0, 800)
        : current.description;

    const nextCategory = ALLOWED_CATEGORIES.includes(body.category)
      ? (body.category as MediaCategory)
      : current.category;

    const parsedYear = Number(body.year);
    const nextYear =
      Number.isFinite(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100
        ? Math.round(parsedYear)
        : current.year;

    const nextVisibility: PrivacyVisibility =
      body.visibility === 'localhost' || body.visibility === 'lan' || body.visibility === 'external'
        ? body.visibility
        : current.visibility;

    const nextTrailerMediaId =
      typeof body.trailerMediaId === 'string' ? body.trailerMediaId.trim() : current.trailerMediaId;

    let nextTrailerUrl = current.trailerUrl;
    if (nextTrailerMediaId) {
      nextTrailerUrl = `/api/stream/${encodeURIComponent(nextTrailerMediaId)}`;
    } else if (body.trailerMediaId === '') {
      nextTrailerUrl = current.trailerUrl?.startsWith('/api/trailers/')
        ? current.trailerUrl
        : undefined;
    }

    const nextPosterUrl =
      typeof body.posterUrl === 'string' ? body.posterUrl.trim().slice(0, 500) : current.posterUrl;
    const nextBackdropUrl =
      typeof body.backdropUrl === 'string'
        ? body.backdropUrl.trim().slice(0, 500) || undefined
        : current.backdropUrl;

    if (nextPosterUrl !== current.posterUrl) {
      cleanupReplacedCoverFile(current.posterUrl, catalog, id);
    }
    if (nextBackdropUrl !== current.backdropUrl) {
      cleanupReplacedCoverFile(current.backdropUrl, catalog, id);
    }

    const requestedGenre =
      typeof body.genre === 'string'
        ? formatGenreLabel(body.genre.trim().slice(0, 60)) || undefined
        : fileMoved && nextSourcePath
          ? extractDirectoryMediaContext({
              sourcePath: nextSourcePath,
              title: nextTitle,
              seriesName: current.seriesName,
              filename: nextFilename,
            }).genre || current.genre
          : current.genre;

    const requestedReleaseDate =
      typeof body.releaseDate === 'string'
        ? /^\d{4}-\d{2}-\d{2}/.test(body.releaseDate.trim())
          ? body.releaseDate.trim().slice(0, 10)
          : body.releaseDate.trim() === ''
            ? undefined
            : current.releaseDate
        : current.releaseDate;

    const updated: MediaItem = {
      ...current,
      title: nextTitle,
      subtitle: nextSubtitle,
      description: nextDescription,
      category: nextCategory,
      genre: requestedGenre,
      year: nextYear,
      releaseDate: requestedReleaseDate,
      visibility: nextVisibility,
      filename: nextFilename,
      sourcePath: nextSourcePath,
      sourceFolderId: nextSourceFolderId,
      sourceLabel: nextSourceLabel,
      originType: nextOriginType,
      sizeBytes: nextSizeBytes,
      posterUrl: nextPosterUrl,
      backdropUrl: nextBackdropUrl,
      seriesName:
        typeof body.seriesName === 'string' ? body.seriesName.trim().slice(0, 80) || undefined : current.seriesName,
      collectionName:
        typeof body.collectionName === 'string'
          ? body.collectionName.trim().slice(0, 100) || undefined
          : current.collectionName,
      seasonNumber:
        typeof body.seasonNumber === 'number' && body.seasonNumber > 0
          ? Math.round(body.seasonNumber)
          : body.seasonNumber === null
            ? undefined
            : current.seasonNumber,
      episodeNumber:
        typeof body.episodeNumber === 'number' && body.episodeNumber > 0
          ? Math.round(body.episodeNumber)
          : body.episodeNumber === null
            ? undefined
            : current.episodeNumber,
      artistName:
        typeof body.artistName === 'string' ? body.artistName.trim().slice(0, 80) || undefined : current.artistName,
      actors: Array.isArray(body.actors)
        ? body.actors
            .map((a: unknown) => (typeof a === 'string' ? a.trim().slice(0, 64) : ''))
            .filter(Boolean)
            .slice(0, 30)
        : typeof body.actors === 'string'
          ? body.actors
              .split(',')
              .map((a: string) => a.trim().slice(0, 64))
              .filter(Boolean)
              .slice(0, 30)
          : current.actors,
      trailerMediaId: nextTrailerMediaId || undefined,
      trailerUrl: nextTrailerUrl,
      yearVerified: true,
      metadataSource: 'Manuel',
    };

    catalog[index] = updated;
    writeCatalog(catalog);
    writeWindowsSourceSidecar(updated, folders, { copyCovers: true });
    const resolvedAfter = resolveMediaFilePath(updated, folders);
    res.json({
      item: updated,
      moved: fileMoved,
      currentDirectory: resolvedAfter ? path.dirname(resolvedAfter) : UPLOADS_DIR,
    });
  });

  // Upload custom Cover Art (Admin only, replaces previous local cover without duplicates)
  app.post(
    '/api/media/:id/cover',
    requireAdmin,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
    (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }

      const catalog = readCatalog();
      const index = catalog.findIndex((entry) => entry.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Média introuvable.' });
        return;
      }

      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Image vide.' });
        return;
      }

      const rawName = decodeURIComponent(String(req.headers['x-cover-filename'] || 'cover.jpg'));
      const ext = path.extname(path.basename(rawName)).toLowerCase();
      const allowedImageExts = new Set(['.jpg', '.jpeg', '.png', '.webp']);
      if (!allowedImageExts.has(ext)) {
        res.status(400).json({ error: 'Formats d’affiche autorisés : JPG, PNG, WebP.' });
        return;
      }

      const safeCoverName = `${id}-cover-${Date.now()}${ext}`;
      const destPath = path.resolve(COVERS_DIR, safeCoverName);
      if (!destPath.startsWith(COVERS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin invalide.' });
        return;
      }

      const previousPoster = catalog[index].posterUrl;
      fs.writeFileSync(destPath, body);
      cleanupReplacedCoverFile(previousPoster, catalog, id);
      catalog[index] = {
        ...catalog[index],
        posterUrl: `/api/covers/${safeCoverName}`,
        metadataSource: 'Upload local',
      };
      writeCatalog(catalog);
      writeWindowsSourceSidecar(catalog[index], readHostFolders(), { copyCovers: true });
      res.json({ item: catalog[index] });
    }
  );

  // Upload custom 16:9 Banner / Backdrop (Admin only, replaces previous local banner without duplicates)
  app.post(
    '/api/media/:id/backdrop',
    requireAdmin,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
    (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }

      const catalog = readCatalog();
      const index = catalog.findIndex((entry) => entry.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Média introuvable.' });
        return;
      }

      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Image bannière vide.' });
        return;
      }

      const rawName = decodeURIComponent(String(req.headers['x-backdrop-filename'] || 'backdrop.jpg'));
      const ext = path.extname(path.basename(rawName)).toLowerCase();
      const allowedImageExts = new Set(['.jpg', '.jpeg', '.png', '.webp']);
      if (!allowedImageExts.has(ext)) {
        res.status(400).json({ error: 'Formats de bannière autorisés : JPG, PNG, WebP.' });
        return;
      }

      const safeBannerName = `${id}-backdrop-${Date.now()}${ext}`;
      const destPath = path.resolve(COVERS_DIR, safeBannerName);
      if (!destPath.startsWith(COVERS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin invalide.' });
        return;
      }

      const previousBackdrop = catalog[index].backdropUrl;
      fs.writeFileSync(destPath, body);
      cleanupReplacedCoverFile(previousBackdrop, catalog, id);
      catalog[index] = {
        ...catalog[index],
        backdropUrl: `/api/covers/${safeBannerName}`,
        metadataSource: 'Upload local',
      };
      writeCatalog(catalog);
      writeWindowsSourceSidecar(catalog[index], readHostFolders(), { copyCovers: true });
      res.json({ item: catalog[index] });
    }
  );

  app.get('/api/covers/ext', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || rawUrl.length > 1000) {
      res.status(400).end();
      return;
    }
    const catalog = readCatalog();
    const isCatalogCover = catalog.some(
      (item) => item.posterUrl === rawUrl || item.backdropUrl === rawUrl
    );
    if (!isCatalogCover) {
      res.status(403).end();
      return;
    }
    const reqWidth = typeof req.query.w === 'string' ? Number(req.query.w) : 360;
    const cached = await getOrCreateExternalCoverThumbnail(rawUrl, reqWidth);
    if (!cached) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(cached.filePath);
  });

  app.get('/api/covers/:filename', async (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) {
      res.status(400).end();
      return;
    }
    const resolved = path.resolve(COVERS_DIR, filename);
    if (!resolved.startsWith(COVERS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    const reqWidth = typeof req.query.w === 'string' ? Number(req.query.w) : 0;
    let fileToSend = resolved;
    if (Number.isFinite(reqWidth) && reqWidth > 0) {
      const thumbPath = await getOrCreateCoverThumbnail(filename, resolved, reqWidth);
      if (thumbPath) {
        fileToSend = thumbPath;
      }
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(fileToSend);
  });

  // Upload dedicated Trailer video (Admin only)
  app.post(
    '/api/media/:id/trailer',
    requireAdmin,
    express.raw({ type: ['video/*', 'application/octet-stream'], limit: '150mb' }),
    (req, res) => {
      const id = String(req.params.id || '');
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }

      const catalog = readCatalog();
      const index = catalog.findIndex((entry) => entry.id === id);
      if (index === -1) {
        res.status(404).json({ error: 'Média introuvable.' });
        return;
      }

      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Vidéo bande-annonce vide.' });
        return;
      }

      const rawName = decodeURIComponent(String(req.headers['x-trailer-filename'] || 'trailer.mp4'));
      const ext = path.extname(path.basename(rawName)).toLowerCase();
      if (!VIDEO_EXTS.has(ext)) {
        res.status(400).json({ error: 'Formats bande-annonce : MP4, WebM, MOV, M4V.' });
        return;
      }

      const safeTrailerName = `${id}-trailer-${Date.now()}${ext}`;
      const destPath = path.resolve(TRAILERS_DIR, safeTrailerName);
      if (!destPath.startsWith(TRAILERS_DIR + path.sep)) {
        res.status(400).json({ error: 'Chemin invalide.' });
        return;
      }

      fs.writeFileSync(destPath, body);
      catalog[index] = {
        ...catalog[index],
        trailerUrl: `/api/trailers/${safeTrailerName}`,
        trailerMediaId: undefined,
      };
      writeCatalog(catalog);
      res.json({ item: catalog[index] });
    }
  );

  app.get('/api/trailers/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) {
      res.status(400).end();
      return;
    }
    const resolved = path.resolve(TRAILERS_DIR, filename);
    if (!resolved.startsWith(TRAILERS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    streamRangeFile(resolved, req, res);
  });

  // Delete media from catalog and optionally from disk (Admin only)
  app.delete('/api/media/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const catalog = readCatalog();
    const target = catalog.find((item) => item.id === id);
    if (!target) {
      res.status(404).json({ error: 'Média introuvable.' });
      return;
    }
    if (target.isSample) {
      res.status(400).json({ error: 'Les médias de démonstration intégrés restent protégés.' });
      return;
    }

    const deleteFileRequested =
      req.query.deleteFile === '1' || req.body?.deleteFile === true;
    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(target, folders);
    let fileDeleted = false;

    if (filePath && fs.existsSync(filePath)) {
      const inUploads = isPathInsideDir(filePath, UPLOADS_DIR) && path.resolve(filePath) !== path.resolve(UPLOADS_DIR);
      const inHostFolder = folders.some(
        (f) => isPathInsideDir(filePath, f.path) && path.resolve(filePath) !== path.resolve(f.path)
      );
      if (
        (deleteFileRequested && (inUploads || inHostFolder)) ||
        (!target.sourcePath && target.originType === 'upload' && inUploads)
      ) {
        try {
          fs.unlinkSync(filePath);
          fileDeleted = true;
        } catch (err) {
          res.status(500).json({
            error: `Impossible de supprimer le fichier sur le disque : ${
              err instanceof Error ? err.message : 'erreur système'
            }`,
          });
          return;
        }
      }
    }

    if (fileDeleted && filePath) {
      deleteWindowsSourceSidecar(filePath);
    }

    const nextCatalog = catalog.filter((item) => item.id !== id);
    cleanupReplacedCoverFile(target.posterUrl, nextCatalog, id);
    cleanupReplacedCoverFile(target.backdropUrl, nextCatalog, id);
    writeCatalog(nextCatalog);
    res.json({ deletedId: id, fileDeleted });
  });

  // Probe media duration/codecs on demand so player progress bar always knows exact total duration
  app.get('/api/media/:id/probe', async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid media ID' });
      return;
    }

    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    let ticketProfileId: string | undefined;
    if (!caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketInfo = verifyMediaStreamTicketWithProfile(ticket, id);
      if (ticketInfo) {
        caller = ticketInfo.user;
        ticketProfileId = ticketInfo.profileId;
      } else if (settings.privacy.requireAuthForMedia) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
    } else {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      ticketProfileId = verifyMediaStreamTicketWithProfile(ticket, id)?.profileId;
    }
    const activeProfile = getActiveProfileForRequest(req, caller, ticketProfileId);

    const catalog = readCatalog();
    const itemIndex = catalog.findIndex((entry) => entry.id === id);
    const item = itemIndex >= 0 ? catalog[itemIndex] : undefined;
    if (!item) {
      res.status(404).json({ error: 'Media not found' });
      return;
    }
    if (!canUserAccessMediaItem(caller, item, settings, activeProfile)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    if (item.durationSec > 0 && (item.videoCodec || item.audioCodec) && item.audioTracks !== undefined) {
      res.json({
        durationSec: item.durationSec,
        resolution: item.resolution,
        codec: item.codec,
        videoCodec: item.videoCodec,
        audioCodec: item.audioCodec,
        bitDepth: item.bitDepth,
        audioTracks: item.audioTracks,
      });
      return;
    }

    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(item, folders);
    if (filePath && fs.existsSync(filePath)) {
      const probed = await probeMediaFileAsync(filePath);
      if (probed) {
        item.videoCodec = item.videoCodec || probed.videoCodec;
        item.audioCodec = item.audioCodec || probed.audioCodec;
        item.codec = probed.codec || item.codec;
        item.resolution = probed.resolution || item.resolution;
        item.durationSec = item.durationSec || probed.durationSec;
        item.width = item.width || probed.width;
        item.height = item.height || probed.height;
        item.container = item.container || probed.container;
        item.bitDepth = probed.bitDepth ?? item.bitDepth;
        item.audioTracks = probed.audioTracks;
        try {
          const patch = new Map<string, Partial<MediaItem>>();
          patch.set(item.id, {
            videoCodec: item.videoCodec,
            audioCodec: item.audioCodec,
            codec: item.codec,
            resolution: item.resolution,
            durationSec: item.durationSec,
            width: item.width,
            height: item.height,
            container: item.container,
            bitDepth: item.bitDepth,
            audioTracks: item.audioTracks,
          });
          flushEnrichedCatalogBatch(patch);
        } catch {
          // Ignore non-fatal cache write error
        }
      }
    }

    res.json({
      durationSec: item.durationSec || 0,
      resolution: item.resolution,
      codec: item.codec,
      videoCodec: item.videoCodec,
      audioCodec: item.audioCodec,
      bitDepth: item.bitDepth,
      audioTracks: item.audioTracks || [],
    });
  });

  // Transcoding Capabilities & Hardware Engine Settings (CPU / GPU)
  app.get('/api/transcode/capabilities', (_req, res) => {
    const settings = readSettings();
    res.json({
      capabilities: detectTranscodeCapabilities(),
      settings: settings.transcode,
    });
  });

  app.post('/api/transcode/settings', requireAdmin, (req, res) => {
    const settings = readSettings();
    const body = req.body || {};

    if (body.hardwareMode === 'auto' || body.hardwareMode === 'gpu' || body.hardwareMode === 'cpu') {
      settings.transcode.hardwareMode = body.hardwareMode;
    }
    if (
      body.preferredVideoCodec === 'auto' ||
      body.preferredVideoCodec === 'h264' ||
      body.preferredVideoCodec === 'h265'
    ) {
      settings.transcode.preferredVideoCodec = body.preferredVideoCodec;
    }
    if (
      body.preferredBitDepth === 'auto' ||
      body.preferredBitDepth === '8bit' ||
      body.preferredBitDepth === '10bit'
    ) {
      settings.transcode.preferredBitDepth = body.preferredBitDepth;
    }
    if (
      body.preferredAudioCodec === 'auto' ||
      body.preferredAudioCodec === 'aac' ||
      body.preferredAudioCodec === 'ac3' ||
      body.preferredAudioCodec === 'eac3' ||
      body.preferredAudioCodec === 'mp3' ||
      body.preferredAudioCodec === 'lossless' ||
      body.preferredAudioCodec === 'opus'
    ) {
      settings.transcode.preferredAudioCodec = body.preferredAudioCodec;
    }
    if (
      body.preferredAudioLayout === 'auto' ||
      body.preferredAudioLayout === 'stereo' ||
      body.preferredAudioLayout === '5.0' ||
      body.preferredAudioLayout === '5.1' ||
      body.preferredAudioLayout === 'optic'
    ) {
      settings.transcode.preferredAudioLayout = body.preferredAudioLayout;
    }
    if (
      body.maxQuality === 'original' ||
      body.maxQuality === '4k' ||
      body.maxQuality === '2k' ||
      body.maxQuality === '1080p' ||
      body.maxQuality === '720p' ||
      body.maxQuality === '480p' ||
      body.maxQuality === '328p'
    ) {
      settings.transcode.maxQuality = body.maxQuality;
    }
    if (Array.isArray(body.allowedVideoQualities)) {
      const cleaned = Array.from(
        new Set(body.allowedVideoQualities.filter(isVideoTranscodeQuality))
      );
      if (cleaned.length > 0) {
        settings.transcode.allowedVideoQualities = ALL_VIDEO_QUALITY_IDS.filter((id) =>
          cleaned.includes(id)
        );
        if (!body.maxQuality) {
          settings.transcode.maxQuality = deriveMaxQualityFromAllowed(
            settings.transcode.allowedVideoQualities
          );
        }
      }
    }
    if (
      body.defaultClientQuality === 'auto' ||
      isVideoTranscodeQuality(body.defaultClientQuality)
    ) {
      settings.transcode.defaultClientQuality = body.defaultClientQuality;
    }
    if (typeof body.enableAutoTranscodeForIncompatible === 'boolean') {
      settings.transcode.enableAutoTranscodeForIncompatible =
        body.enableAutoTranscodeForIncompatible;
    }

    writeSettings(settings);
    res.json({
      capabilities: detectTranscodeCapabilities(),
      settings: settings.transcode,
    });
  });

  // Apple Safari / iOS WKWebView Live HLS Playlist & Segment endpoints
  app.get('/api/stream/:id/hls/index.m3u8', async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).send('Invalid media ID');
      return;
    }
    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    let ticketProfileId: string | undefined;
    if (!caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketInfo = verifyMediaStreamTicketWithProfile(ticket, id);
      if (ticketInfo) {
        caller = ticketInfo.user;
        ticketProfileId = ticketInfo.profileId;
      } else if (settings.privacy.requireAuthForMedia) {
        res.status(401).send('Authentication required');
        return;
      }
    } else {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      ticketProfileId = verifyMediaStreamTicketWithProfile(ticket, id)?.profileId;
    }
    const activeProfile = getActiveProfileForRequest(req, caller, ticketProfileId);
    const item = readCatalog().find((entry) => entry.id === id);
    if (!item) {
      res.status(404).send('Media not found');
      return;
    }
    if (!canUserAccessMediaItem(caller, item, settings, activeProfile) || !hasClientPermission(caller, 'canWatchMedia')) {
      res.status(403).send('Forbidden');
      return;
    }
    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(item, folders);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).send('Media file missing');
      return;
    }

    const probed = await probeMediaFileAsync(filePath).catch(() => null);
    const ALLOWED_QUALITIES = new Set<TranscodeQuality>([
      ...ALL_VIDEO_QUALITY_IDS,
      'audio-lossless',
      'audio-aac',
      'audio-ac3',
    ]);
    const rawQ = typeof req.query.quality === 'string' ? req.query.quality : 'original';
    const requestedHlsQuality: TranscodeQuality = ALLOWED_QUALITIES.has(rawQ as TranscodeQuality)
      ? (rawQ as TranscodeQuality)
      : 'original';
    const quality: TranscodeQuality =
      item.mediaKind === 'audio'
        ? requestedHlsQuality
        : resolveEffectiveVideoQuality(requestedHlsQuality, settings.transcode);
    const audioTrackIndex = Math.max(0, Number(req.query.atrack || 0) || 0);
    const rawLayout = typeof req.query.alayout === 'string' ? req.query.alayout : '';
    const audioLayout: TranscodeAudioLayout =
      rawLayout === 'stereo' || rawLayout === '5.0' || rawLayout === '5.1' || rawLayout === 'optic'
        ? rawLayout
        : settings.transcode.preferredAudioLayout || 'auto';
    const rawBdepth = typeof req.query.bdepth === 'string' ? req.query.bdepth : '';
    const bitDepth: TranscodeBitDepth =
      rawBdepth === '8bit' || rawBdepth === '10bit'
        ? rawBdepth
        : settings.transcode.preferredBitDepth || 'auto';
    const startSec =
      typeof req.query.t === 'string' && Number.isFinite(Number(req.query.t))
        ? Math.max(0, Number(req.query.t))
        : 0;
    const forceSafeCpu = req.query.safe === '1';

    const selectedTrack = probed?.audioTracks?.find((t) => t.audioIndex === audioTrackIndex) || probed?.audioTracks?.[0];
    const segParams = new URLSearchParams();
    if (typeof req.query.ticket === 'string' && req.query.ticket) segParams.set('ticket', req.query.ticket);

    await startOrServeHlsPlaylist(
      id,
      {
        filePath,
        mediaKind: item.mediaKind,
        quality,
        videoCodec: settings.transcode.preferredVideoCodec,
        bitDepth,
        audioCodec: settings.transcode.preferredAudioCodec,
        audioLayout,
        audioTrackIndex,
        hardwareMode: settings.transcode.hardwareMode,
        startSec,
        forceSafeCpu,
        sourceVideoCodec: probed?.rawVideoCodec || item.videoCodec,
        sourceAudioCodec: selectedTrack?.codec || probed?.rawAudioCodec || item.audioCodec,
        sourceBitDepth: probed?.bitDepth ?? item.bitDepth,
        sourceAudioChannels: selectedTrack?.channels,
      },
      segParams.toString(),
      res
    );
  });

  app.get('/api/stream/:id/hls/:sessionId/:segment', (req, res) => {
    const id = String(req.params.id || '');
    const sessionId = String(req.params.sessionId || '');
    const segment = String(req.params.segment || '');
    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    if (!caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketUser = verifyMediaStreamTicket(ticket, id);
      if (ticketUser) caller = ticketUser;
      else if (settings.privacy.requireAuthForMedia) {
        res.status(401).end();
        return;
      }
    }
    serveHlsSegment(sessionId, segment, res);
  });

  // HTTP 206 Range Streaming + Real-Time CPU/GPU Transcoding endpoint
  app.all('/api/stream/:id', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Authorization, Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).send('Invalid media ID');
      return;
    }

    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    let ticketProfileId: string | undefined;
    if (!caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketInfo = verifyMediaStreamTicketWithProfile(ticket, id);
      if (ticketInfo) {
        caller = ticketInfo.user;
        ticketProfileId = ticketInfo.profileId;
      } else if (settings.privacy.requireAuthForMedia) {
        res.status(401).send('Authentication required');
        return;
      }
    } else {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      ticketProfileId = verifyMediaStreamTicketWithProfile(ticket, id)?.profileId;
    }
    const activeProfile = getActiveProfileForRequest(req, caller, ticketProfileId);

    const catalog = readCatalog();
    const itemIndex = catalog.findIndex((entry) => entry.id === id);
    const item = itemIndex >= 0 ? catalog[itemIndex] : undefined;
    if (!item) {
      res.status(404).send('Media not found');
      return;
    }
    if (!canUserAccessMediaItem(caller, item, settings, activeProfile)) {
      res.status(403).send('Forbidden');
      return;
    }
    if (!hasClientPermission(caller, 'canWatchMedia')) {
      res.status(403).send('Playback disabled by administrator for this account');
      return;
    }

    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(item, folders);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).send('Media file missing');
      return;
    }

    // Probe unprobed files or missing duration/bitDepth/audioTracks asynchronously
    let probedInfo = null;
    if ((!item.videoCodec && !item.audioCodec) || !item.durationSec || item.audioTracks === undefined || !item.bitDepth) {
      probedInfo = await probeMediaFileAsync(filePath).catch(() => null);
      if (probedInfo) {
        item.videoCodec = item.videoCodec || probedInfo.videoCodec;
        item.audioCodec = item.audioCodec || probedInfo.audioCodec;
        item.codec = probedInfo.codec || item.codec;
        item.resolution = probedInfo.resolution || item.resolution;
        item.durationSec = item.durationSec || probedInfo.durationSec;
        item.width = item.width || probedInfo.width;
        item.height = item.height || probedInfo.height;
        item.container = item.container || probedInfo.container;
        item.bitDepth = probedInfo.bitDepth ?? item.bitDepth;
        item.audioTracks = probedInfo.audioTracks;
        try {
          const patch = new Map<string, Partial<MediaItem>>();
          patch.set(item.id, {
            videoCodec: item.videoCodec,
            audioCodec: item.audioCodec,
            codec: item.codec,
            resolution: item.resolution,
            durationSec: item.durationSec,
            width: item.width,
            height: item.height,
            container: item.container,
            bitDepth: item.bitDepth,
            audioTracks: item.audioTracks,
          });
          flushEnrichedCatalogBatch(patch);
        } catch {
          // Ignore non-fatal cache write error
        }
      }
    }

    if (
      req.query.download === '1' &&
      (!settings.privacy.allowOfflineDownloads || !hasClientPermission(caller, 'canDownloadOffline'))
    ) {
      res.status(403).send('Offline download disabled for this account');
      return;
    }

    const ALLOWED_QUALITIES = new Set<TranscodeQuality>([
      ...ALL_VIDEO_QUALITY_IDS,
      'audio-lossless',
      'audio-aac',
      'audio-ac3',
    ]);
    const rawQuality = typeof req.query.quality === 'string' ? req.query.quality : 'original';
    const requestedQuality: TranscodeQuality = ALLOWED_QUALITIES.has(rawQuality as TranscodeQuality)
      ? (rawQuality as TranscodeQuality)
      : 'original';
    const effectiveQuality: TranscodeQuality =
      item.mediaKind === 'audio'
        ? requestedQuality
        : resolveEffectiveVideoQuality(requestedQuality, settings.transcode);
    const requestedVideoCodec: TranscodeVideoCodec = settings.transcode.preferredVideoCodec;
    const requestedAudioCodec: TranscodeAudioCodec = settings.transcode.preferredAudioCodec;
    const rawBitDepth = typeof req.query.bdepth === 'string' ? req.query.bdepth : '';
    const requestedBitDepth: TranscodeBitDepth =
      rawBitDepth === '8bit' || rawBitDepth === '10bit'
        ? rawBitDepth
        : settings.transcode.preferredBitDepth || 'auto';
    const rawAudioLayout = typeof req.query.alayout === 'string' ? req.query.alayout : '';
    const requestedAudioLayout: TranscodeAudioLayout =
      rawAudioLayout === 'stereo' ||
      rawAudioLayout === '5.0' ||
      rawAudioLayout === '5.1' ||
      rawAudioLayout === 'optic'
        ? rawAudioLayout
        : settings.transcode.preferredAudioLayout || 'auto';
    const audioTrackIndex =
      typeof req.query.atrack === 'string' && Number.isFinite(Number(req.query.atrack))
        ? Math.max(0, Math.floor(Number(req.query.atrack)))
        : 0;
    const requestedHw: TranscodeHardwareMode = settings.transcode.hardwareMode;
    const startSec =
      typeof req.query.t === 'string' && Number.isFinite(Number(req.query.t))
        ? Math.max(0, Number(req.query.t))
        : 0;
    const isOfflineDownload = req.query.download === '1';
    const forceDirect = isOfflineDownload || (req.query.direct === '1' && effectiveQuality === 'original');
    const forceSafeCpu = req.query.safe === '1';

    const clientCaps: ClientStreamCapabilities = {
      supportsHevc8: req.query.hevc === '1',
      supportsHevc10: req.query.hevc10 === '1',
      supportsAc3: req.query.ac3 === '1',
      supportsEac3: req.query.eac3 === '1',
      supportsAv1: req.query.av1 === '1',
    };

    const selectedTrack =
      item.audioTracks?.find((t) => t.audioIndex === audioTrackIndex) || item.audioTracks?.[0];
    const activeAudioCodec = selectedTrack?.codec || probedInfo?.rawAudioCodec || item.audioCodec;
    const activeVideoCodec = probedInfo?.rawVideoCodec || item.videoCodec;
    const activeBitDepth = probedInfo?.bitDepth ?? item.bitDepth;

    const autoTranscodeNeeded =
      !forceDirect &&
      effectiveQuality === 'original' &&
      settings.transcode.enableAutoTranscodeForIncompatible &&
      needsBrowserTranscode(filePath, activeVideoCodec, activeAudioCodec, clientCaps, activeBitDepth);

    const needsTrackSwitchOrLayout =
      audioTrackIndex > 0 ||
      requestedAudioLayout !== 'auto' ||
      requestedBitDepth !== 'auto';

    const shouldTranscode =
      !forceDirect &&
      (forceSafeCpu ||
        effectiveQuality !== 'original' ||
        requestedVideoCodec !== 'auto' ||
        requestedAudioCodec !== 'auto' ||
        needsTrackSwitchOrLayout ||
        autoTranscodeNeeded);

    if (req.method === 'HEAD') {
      if (shouldTranscode) {
        const isAudioOut =
          item.mediaKind === 'audio' ||
          effectiveQuality === 'audio-lossless' ||
          effectiveQuality === 'audio-aac' ||
          effectiveQuality === 'audio-ac3';
        let contentType = isAudioOut ? 'audio/mp4' : 'video/mp4';
        if (isAudioOut && !forceSafeCpu) {
          if (effectiveQuality === 'audio-lossless' || requestedAudioCodec === 'lossless') {
            contentType = 'audio/flac';
          } else if (effectiveQuality === 'audio-ac3' || requestedAudioCodec === 'ac3') {
            contentType = 'audio/ac3';
          } else if (requestedAudioCodec === 'mp3') {
            contentType = 'audio/mpeg';
          } else if (requestedAudioCodec === 'opus') {
            contentType = 'audio/webm';
          }
        }
        res.status(200);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'no-store');
        res.end();
        return;
      }
      streamRangeFile(filePath, req, res);
      return;
    }

    activeStreamsCount += 1;
    let decremented = false;
    const release = () => {
      if (!decremented) {
        decremented = true;
        activeStreamsCount = Math.max(0, activeStreamsCount - 1);
      }
    };
    res.on('close', release);
    res.on('finish', release);

    if (shouldTranscode) {
      const started = streamTranscodedMedia(
        {
          filePath,
          mediaKind: item.mediaKind,
          quality: effectiveQuality,
          videoCodec: requestedVideoCodec,
          bitDepth: requestedBitDepth,
          audioCodec: requestedAudioCodec,
          audioLayout: requestedAudioLayout,
          audioTrackIndex,
          hardwareMode: requestedHw,
          startSec,
          forceSafeCpu,
          sourceVideoCodec: activeVideoCodec,
          sourceAudioCodec: activeAudioCodec,
          sourceBitDepth: activeBitDepth,
          sourceAudioChannels: selectedTrack?.channels,
          clientCaps,
        },
        req,
        res,
        release
      );
      if (started) return;
      if (effectiveQuality !== 'original' || forceSafeCpu) {
        release();
        res.status(503).json({
          error: 'FFmpeg introuvable sur le serveur Hôte pour transcoder ce flux.',
        });
        return;
      }
      res.setHeader('X-PlayOn-Ffmpeg-Missing', '1');
    }

    streamRangeFile(filePath, req, res);
  });

  // Host Folder Browser & Windows Folder Manager (Admin only)
  app.get('/api/host/browse', requireAdmin, (req, res) => {
    const requested = typeof req.query.dir === 'string' && req.query.dir.trim()
      ? req.query.dir.trim()
      : process.cwd();
    const currentDir = path.resolve(requested);
    if (!fs.existsSync(currentDir) || !fs.statSync(currentDir).isDirectory()) {
      res.status(400).json({ error: 'Dossier introuvable sur l’hôte.' });
      return;
    }

    const parentDir = path.dirname(currentDir);
    const entries: Array<{ name: string; path: string }> = [];
    try {
      const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const d of dirents) {
        if (d.isDirectory() && !d.name.startsWith('.')) {
          entries.push({
            name: d.name,
            path: path.join(currentDir, d.name),
          });
        }
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      // Ignore permission denied directories
    }

    res.json({
      currentDir,
      parentDir: parentDir !== currentDir ? parentDir : null,
      entries: entries.slice(0, 60),
      hostOs: detectHostOs(),
    });
  });

  app.get('/api/host/folders', (_req, res) => {
    res.json({ folders: readHostFolders(), hostOs: detectHostOs() });
  });

  app.post('/api/host/folders', requireAdmin, async (req, res) => {
    const body = req.body || {};
    const rawPath =
      typeof body.path === 'string' ? normalizeHostFolderPathInput(body.path) : '';
    if (!rawPath || rawPath.length > 260) {
      res.status(400).json({ error: 'Chemin de dossier Windows/local invalide.' });
      return;
    }

    const label =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 64)
        : path.basename(rawPath) || rawPath;

    const defaultCategory = ALLOWED_CATEGORIES.includes(body.defaultCategory)
      ? (body.defaultCategory as MediaCategory)
      : 'Film';

    const visibility: PrivacyVisibility =
      body.visibility === 'localhost' || body.visibility === 'lan'
        ? body.visibility
        : 'external';

    const folders = readHostFolders();
    const normalizedNewKey = normalizeSourcePathKey(rawPath);
    const existingIdx = folders.findIndex(
      (f) => normalizeSourcePathKey(f.path) === normalizedNewKey
    );

    folderExistsCache.delete(rawPath);
    const existsNow = checkFolderExistsCached(rawPath);

    let targetFolder: HostFolderEntry;
    let statusCode = 201;

    if (existingIdx >= 0) {
      statusCode = 200;
      targetFolder = {
        ...folders[existingIdx],
        path: rawPath,
        label,
        defaultCategory,
        visibility,
        existsOnHost: existsNow,
      };
      folders[existingIdx] = targetFolder;
    } else {
      targetFolder = {
        id: `folder-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        path: rawPath,
        label,
        defaultCategory,
        visibility,
        addedAt: new Date().toISOString(),
        lastScanCount: 0,
        existsOnHost: existsNow,
      };
      folders.push(targetFolder);
    }
    writeHostFolders(folders);
    refreshHostFolderWatchers();

    let addedCount = 0;
    let updatedFolder = targetFolder;
    if (targetFolder.existsOnHost) {
      const syncResult = await syncHostFoldersInternal(targetFolder.id);
      addedCount = syncResult.addedCount;
      updatedFolder = syncResult.folders.find((f) => f.id === targetFolder.id) || targetFolder;
    }

    res.status(statusCode).json({
      folder: updatedFolder,
      addedCount,
      updatedExisting: existingIdx >= 0,
      backgroundSyncRunning: backgroundEnrichState.running,
    });
  });

  app.post('/api/host/folders/:id/scan', requireAdmin, async (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    const idx = folders.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Dossier non enregistré.' });
      return;
    }

    const folder = folders[idx];
    const resolvedDir = path.resolve(folder.path);
    folderExistsCache.delete(folder.path.trim());
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      res.status(400).json({
        error:
          'Ce chemin n’est pas présent sur la machine d’exécution actuelle. Il reste enregistré dans votre profil Hôte.',
      });
      return;
    }

    const result = await syncHostFoldersInternal(id);
    const updatedFolder = result.folders.find((f) => f.id === id) || folders[idx];

    res.json({
      addedCount: result.addedCount,
      removedCount: result.removedCount,
      items: result.items,
      folder: updatedFolder,
      version: catalogRevision,
      backgroundSyncRunning: backgroundEnrichState.running,
    });
  });

  // Global Host Sync endpoint (Phase 1 instant indexing + Phase 2 background ffprobe & IMDb/TVMaze artwork)
  app.post('/api/host/sync', requireAdmin, async (_req, res) => {
    const result = await syncHostFoldersInternal();
    res.json({
      syncedFolders: result.syncedFolders,
      addedCount: result.addedCount,
      removedCount: result.removedCount,
      totalCount: result.totalCount,
      version: catalogRevision,
      backgroundSyncRunning: backgroundEnrichState.running,
    });
  });

  app.get('/api/host/sync/status', (_req, res) => {
    res.json({
      backgroundSyncRunning: backgroundEnrichState.running,
      pendingCount: backgroundEnrichState.pendingCount,
      completedCount: backgroundEnrichState.completedCount,
      lastUpdatedAt: backgroundEnrichState.lastUpdatedAt,
      version: catalogRevision,
    });
  });

  app.patch('/api/host/folders/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    const idx = folders.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Dossier non enregistré.' });
      return;
    }

    const current = folders[idx];
    const body = req.body || {};
    const cleanedBodyPath =
      typeof body.path === 'string' ? normalizeHostFolderPathInput(body.path) : '';
    const nextPath =
      cleanedBodyPath
        ? cleanedBodyPath.slice(0, 260)
        : current.path;
    const nextLabel =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 64)
        : current.label;
    const nextCategory = ALLOWED_CATEGORIES.includes(body.defaultCategory)
      ? (body.defaultCategory as MediaCategory)
      : current.defaultCategory;
    const nextVisibility: PrivacyVisibility =
      body.visibility === 'localhost' || body.visibility === 'lan' || body.visibility === 'external'
        ? body.visibility
        : current.visibility;

    folderExistsCache.delete(current.path.trim());
    folderExistsCache.delete(nextPath.trim());

    const updatedFolder: HostFolderEntry = {
      ...current,
      path: nextPath,
      label: nextLabel,
      defaultCategory: nextCategory,
      visibility: nextVisibility,
      existsOnHost: checkFolderExistsCached(nextPath),
    };
    folders[idx] = updatedFolder;
    writeHostFolders(folders);
    refreshHostFolderWatchers();

    if (
      nextLabel !== current.label ||
      nextCategory !== current.defaultCategory ||
      nextVisibility !== current.visibility
    ) {
      const catalog = readCatalog();
      let changed = false;
      const nextCatalog = catalog.map((item) => {
        if (item.sourceFolderId !== id) return item;
        changed = true;
        return {
          ...item,
          sourceLabel: nextLabel,
          visibility: nextVisibility,
          category:
            nextCategory !== current.defaultCategory &&
            !isManualMetadataLocked(item) &&
            item.mediaKind !== 'audio'
              ? nextCategory
              : item.category,
        };
      });
      if (changed) writeCatalog(nextCatalog);
    }

    res.json({ folder: updatedFolder });
  });

  app.delete('/api/host/folders/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    const target = folders.find((f) => f.id === id);
    if (target) folderExistsCache.delete(target.path.trim());
    writeHostFolders(folders.filter((f) => f.id !== id));
    refreshHostFolderWatchers();
    res.json({ deletedId: id });
  });

  // Automatic External HTTPS Tunnel (cloudflared) & Tailscale Funnel
  app.get('/api/tunnel/status', (_req, res) => {
    tunnelState.installed = Boolean(findCloudflaredBinary());
    const hasToken = Boolean(getEffectiveTunnelToken());
    tunnelState.hasToken = hasToken;
    tunnelState.mode = hasToken ? 'named' : 'quick';
    if (hasToken && !tunnelState.publicUrl) {
      tunnelState.publicUrl = readSettings().externalUrl;
    }
    const tsInfo = detectTailscaleInfo();
    res.json({
      ...tunnelState,
      tailscaleInstalled: tsInfo.installed,
      tailscaleFunnelUrl: tsInfo.funnelUrl,
    });
  });

  app.post('/api/tunnel/start', requireAdmin, async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const publicUrl = typeof req.body?.publicUrl === 'string' ? req.body.publicUrl.trim() : '';
    const clearToken = req.body?.clearToken === true;

    if (clearToken) {
      const settings = readSettings();
      settings.tunnelToken = '';
      writeSettings(settings);
      stopAutoTunnel();
      const status = await startAutoTunnel();
      res.json(status);
      return;
    }

    if (rawToken && !CLOUDFLARE_TOKEN_REGEX.test(rawToken)) {
      res.status(400).json({ error: 'Format de token Cloudflare invalide.' });
      return;
    }

    if (rawToken && tunnelProcess && tunnelState.running) {
      stopAutoTunnel();
    }

    const status = await startAutoTunnel(rawToken || undefined, publicUrl || undefined);
    res.json(status);
  });

  app.post('/api/tunnel/stop', requireAdmin, (_req, res) => {
    const status = stopAutoTunnel();
    res.json(status);
  });

  app.post('/api/tunnel/tailscale-funnel', requireAdmin, (_req, res) => {
    const bin = findTailscaleBinary();
    if (!bin) {
      res.status(400).json({
        error:
          'Tailscale n’est pas encore installé sur ce PC. Téléchargez-le gratuitement sur tailscale.com/download puis connectez-vous.',
      });
      return;
    }

    const statusRes = spawnSync(bin, ['status', '--json'], {
      encoding: 'utf8',
      timeout: 4000,
    });
    if (statusRes.status !== 0 || !statusRes.stdout) {
      res.status(400).json({
        error: 'Tailscale est installé mais pas connecté. Ouvrez Tailscale et connectez-vous d’abord.',
      });
      return;
    }

    let dnsName = '';
    try {
      const parsed = JSON.parse(statusRes.stdout) as {
        BackendState?: string;
        Self?: { DNSName?: string };
      };
      if (parsed.BackendState !== 'Running') {
        res.status(400).json({
          error: 'Tailscale est en pause. Activez la connexion dans l’application Tailscale.',
        });
        return;
      }
      dnsName = (parsed.Self?.DNSName || '').trim().replace(/\.$/, '');
    } catch {
      res.status(500).json({ error: 'Impossible de lire le statut Tailscale.' });
      return;
    }

    if (!dnsName) {
      res.status(400).json({
        error: 'Nom DNS Tailscale (MagicDNS) introuvable. Activez MagicDNS dans la console Tailscale.',
      });
      return;
    }

    const funnelRes = spawnSync(bin, ['funnel', '--bg', String(PORT)], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const combined = `${funnelRes.stdout || ''}\n${funnelRes.stderr || ''}`.trim();
    if (funnelRes.status !== 0) {
      const urlMatch = /https:\/\/login\.tailscale\.com\/[^\s]+/i.exec(combined);
      res.status(400).json({
        error: urlMatch
          ? `Autorisez Funnel une seule fois sur ce lien : ${urlMatch[0]}`
          : combined || 'Impossible d’activer Tailscale Funnel sur le port 3000.',
        consentUrl: urlMatch?.[0] || '',
      });
      return;
    }

    const publicUrl = `https://${dnsName}`;
    if (tunnelProcess && tunnelState.running) {
      stopAutoTunnel();
    }
    const settings = readSettings();
    settings.externalUrl = publicUrl;
    settings.externalMode = 'tailscale';
    settings.tlsEnabled = true;
    writeSettings(settings);

    res.json({
      ok: true,
      publicUrl,
    });
  });

  // Network discovery & external configuration
  app.get('/api/network', (req, res) => {
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    const isAdminUser = user?.role === 'admin';
    const liveTunnelUrl =
      tunnelState.publicUrl && tunnelState.publicUrl.startsWith('https://')
        ? tunnelState.publicUrl
        : '';
    const status: NetworkStatus = {
      localhostUrl: `http://localhost:${PORT}`,
      lanUrls: getLanUrls(PORT),
      port: PORT,
      externalUrl: liveTunnelUrl || settings.externalUrl,
      externalMode:
        !isAdminUser && settings.externalMode === 'reverse_proxy'
          ? 'none'
          : settings.externalMode,
      tlsEnabled: settings.tlsEnabled,
      serverName: settings.serverName,
      hostOs: detectHostOs(),
      activeStreams: activeStreamsCount,
    };
    res.json(status);
  });

  app.post('/api/network', requireAdmin, (req, res) => {
    const settings = readSettings();
    const body = req.body || {};

    if (typeof body.serverName === 'string' && body.serverName.trim()) {
      settings.serverName = body.serverName.trim().slice(0, 48);
    }
    if (typeof body.externalUrl === 'string') {
      settings.externalUrl = sanitizeSafeExternalUrl(body.externalUrl);
    }
    if (
      body.externalMode === 'none' ||
      body.externalMode === 'auto_tunnel' ||
      body.externalMode === 'reverse_proxy' ||
      body.externalMode === 'wireguard' ||
      body.externalMode === 'tailscale'
    ) {
      settings.externalMode = body.externalMode;
    }
    if (typeof body.tlsEnabled === 'boolean') {
      settings.tlsEnabled = body.tlsEnabled;
    }

    writeSettings(settings);
    res.json({
      localhostUrl: `http://localhost:${PORT}`,
      lanUrls: getLanUrls(PORT),
      port: PORT,
      externalUrl: settings.externalUrl,
      externalMode: settings.externalMode,
      tlsEnabled: settings.tlsEnabled,
      serverName: settings.serverName,
      hostOs: detectHostOs(),
      activeStreams: activeStreamsCount,
    } satisfies NetworkStatus);
  });

  // Privacy configuration
  app.get('/api/privacy', (_req, res) => {
    const settings = readSettings();
    const payload: PrivacyConfig = {
      zeroTelemetry: settings.privacy.zeroTelemetry,
      disableHistory: settings.privacy.disableHistory,
      stripExifMetadata: settings.privacy.stripExifMetadata,
      pinEnabled: hasAnyAdminConfigured(settings),
      hasPinConfigured: Boolean(
        settings.privacy.pinHash || process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN
      ),
      allowExternalAccess: settings.privacy.allowExternalAccess,
      requireAuthForMedia: settings.privacy.requireAuthForMedia,
      allowSelfRegistration: settings.privacy.allowSelfRegistration,
      requireInviteCode: Boolean(settings.privacy.requireInviteCode),
      allowOfflineDownloads: Boolean(settings.privacy.allowOfflineDownloads),
    };
    res.json(payload);
  });

  app.post('/api/privacy', requireAdmin, (req, res) => {
    const settings = readSettings();
    const body = req.body || {};

    if (typeof body.zeroTelemetry === 'boolean') {
      settings.privacy.zeroTelemetry = body.zeroTelemetry;
    }
    if (typeof body.disableHistory === 'boolean') {
      settings.privacy.disableHistory = body.disableHistory;
    }
    if (typeof body.stripExifMetadata === 'boolean') {
      settings.privacy.stripExifMetadata = body.stripExifMetadata;
    }
    if (typeof body.allowExternalAccess === 'boolean') {
      settings.privacy.allowExternalAccess = body.allowExternalAccess;
    }
    if (typeof body.requireAuthForMedia === 'boolean') {
      settings.privacy.requireAuthForMedia = body.requireAuthForMedia;
    }
    if (typeof body.allowSelfRegistration === 'boolean') {
      settings.privacy.allowSelfRegistration = body.allowSelfRegistration;
    }
    if (typeof body.requireInviteCode === 'boolean') {
      settings.privacy.requireInviteCode = body.requireInviteCode;
    }
    if (typeof body.allowOfflineDownloads === 'boolean') {
      settings.privacy.allowOfflineDownloads = body.allowOfflineDownloads;
    }

    let issuedToken: string | undefined;
    if (typeof body.newPin === 'string' && body.newPin.trim().length >= 4) {
      const { salt, hash } = hashSecret(body.newPin.trim().slice(0, 32));
      settings.privacy.pinSalt = salt;
      settings.privacy.pinHash = hash;
      settings.privacy.pinEnabled = true;
      issuedToken = createUserToken({ id: 'pin-admin', role: 'admin', username: 'admin' });
    } else if (body.pinEnabled === false) {
      settings.privacy.pinEnabled = false;
    }

    writeSettings(settings);
    const payload: PrivacyConfig = {
      zeroTelemetry: settings.privacy.zeroTelemetry,
      disableHistory: settings.privacy.disableHistory,
      stripExifMetadata: settings.privacy.stripExifMetadata,
      pinEnabled: hasAnyAdminConfigured(settings),
      hasPinConfigured: Boolean(
        settings.privacy.pinHash || process.env.PLAYON_ADMIN_PIN || process.env.LIBRESTREAM_ADMIN_PIN
      ),
      allowExternalAccess: settings.privacy.allowExternalAccess,
      requireAuthForMedia: settings.privacy.requireAuthForMedia,
      allowSelfRegistration: settings.privacy.allowSelfRegistration,
      requireInviteCode: Boolean(settings.privacy.requireInviteCode),
      allowOfflineDownloads: Boolean(settings.privacy.allowOfflineDownloads),
    };
    res.json({ privacy: payload, token: issuedToken });
  });

  // Real-time Cast & Fire TV Stick Pairing
  app.post('/api/cast/session', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const requestedCode =
      typeof req.body?.code === 'string' && /^\d{6}$/.test(req.body.code.trim())
        ? req.body.code.trim()
        : null;

    if (requestedCode && castSessions.has(requestedCode)) {
      res.json(castSessions.get(requestedCode)!.state);
      return;
    }

    const code = requestedCode || generatePairingCode();
    const record: CastSessionRecord = {
      state: {
        code,
        receiversCount: 0,
        mediaId: null,
        status: 'idle',
        positionSec: 0,
        volume: 1,
        muted: false,
        updatedAt: Date.now(),
      },
      subscribers: new Set(),
    };
    castSessions.set(code, record);
    res.status(201).json(record.state);
  });

  app.get('/api/cast/session/:code', (req, res) => {
    const code = String(req.params.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Code à 6 chiffres requis.' });
      return;
    }
    const record = castSessions.get(code);
    if (!record) {
      res.status(404).json({ error: 'Session TV introuvable.' });
      return;
    }
    res.json(record.state);
  });

  app.get('/api/cast/events/:code', (req, res) => {
    const code = String(req.params.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
      res.status(400).end();
      return;
    }
    let record = castSessions.get(code);
    if (!record) {
      record = {
        state: {
          code,
          receiversCount: 0,
          mediaId: null,
          status: 'idle',
          positionSec: 0,
          volume: 1,
          muted: false,
          updatedAt: Date.now(),
        },
        subscribers: new Set(),
      };
      castSessions.set(code, record);
    }

    const isReceiver = req.query.role === 'receiver';
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    record.subscribers.add(res);
    if (isReceiver) {
      record.state.receiversCount += 1;
      record.state.updatedAt = Date.now();
      broadcastCastState(record);
    } else {
      res.write(`data: ${JSON.stringify(record.state)}\n\n`);
    }

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      record!.subscribers.delete(res);
      if (isReceiver) {
        record!.state.receiversCount = Math.max(0, record!.state.receiversCount - 1);
        record!.state.updatedAt = Date.now();
        broadcastCastState(record!);
      }
    });
  });

  app.post('/api/cast/command', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canCastTv')) {
      res.status(403).json({ error: 'La diffusion TV est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Code TV invalide.' });
      return;
    }
    let record = castSessions.get(code);
    if (!record) {
      record = {
        state: {
          code,
          receiversCount: 0,
          mediaId: null,
          status: 'idle',
          positionSec: 0,
          volume: 1,
          muted: false,
          updatedAt: Date.now(),
        },
        subscribers: new Set(),
      };
      castSessions.set(code, record);
    }

    const action = String(body.action || '');
    if (action === 'load' && typeof body.mediaId === 'string') {
      record.state.mediaId = body.mediaId;
      record.state.status = 'playing';
      record.state.positionSec = 0;
    } else if (action === 'play') {
      record.state.status = 'playing';
    } else if (action === 'pause') {
      record.state.status = 'paused';
    } else if (action === 'seek' && typeof body.positionSec === 'number') {
      record.state.positionSec = Math.max(0, body.positionSec);
    } else if (action === 'volume' && typeof body.volume === 'number') {
      record.state.volume = Math.min(1, Math.max(0, body.volume));
    } else if (action === 'mute' && typeof body.muted === 'boolean') {
      record.state.muted = body.muted;
    } else if (action === 'stop') {
      record.state.status = 'idle';
      record.state.mediaId = null;
      record.state.positionSec = 0;
    } else {
      res.status(400).json({ error: 'Commande Cast non reconnue.' });
      return;
    }

    record.state.updatedAt = Date.now();
    broadcastCastState(record);
    res.json(record.state);
  });

  // Synchronized Multi-User Playback (Watch Party)
  app.post('/api/watch-party/create', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const userName =
      typeof body.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 32)
        : caller?.displayName || 'Hôte';
    const roomName =
      typeof body.roomName === 'string' && body.roomName.trim()
        ? body.roomName.trim().slice(0, 48)
        : `Salon de ${userName}`;
    const customCodeRaw = typeof body.customCode === 'string' ? body.customCode.trim() : '';
    let roomCode = '';
    if (customCodeRaw) {
      const digits = customCodeRaw.replace(/\D/g, '');
      if (digits.length !== 4) {
        res.status(400).json({ error: 'Le code personnalisé doit contenir exactement 4 chiffres.' });
        return;
      }
      roomCode = `LS-${digits}`;
      if (watchParties.has(roomCode)) {
        res.status(409).json({ error: `Le code ${digits} est déjà utilisé par un salon actif.` });
        return;
      }
    } else {
      roomCode = generateRoomCode();
    }

    const mediaId = typeof body.mediaId === 'string' && body.mediaId.trim() ? body.mediaId.trim() : null;
    const autoPlayNextEpisode =
      typeof body.autoPlayNextEpisode === 'boolean' ? body.autoPlayNextEpisode : true;
    const participantId = crypto.randomUUID();
    const now = Date.now();
    const catalog = readCatalog();
    const initialItem = mediaId ? catalog.find((m) => m.id === mediaId) : undefined;
    const initialLabel = formatWatchPartyMediaLabel(initialItem);

    const record: WatchPartyRecord = {
      historyId: crypto.randomUUID(),
      state: {
        roomCode,
        roomName,
        mediaId,
        autoPlayNextEpisode,
        createdBy: userName,
        createdAt: now,
        status: 'paused',
        positionSec: 0,
        playbackRate: 1,
        updatedBy: userName,
        updatedAt: now,
        participants: [{ id: participantId, name: userName, joinedAt: now }],
        messages: [],
      },
      mediaLog: initialLabel ? [initialLabel] : [],
      participantNames: new Set([userName]),
      subscribers: new Set(),
    };
    watchParties.set(roomCode, record);
    upsertWatchPartyHistory(record, 'active');
    res.status(201).json({ state: record.state, participantId });
  });

  app.post('/api/watch-party/join', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable. Vérifiez le code à 4 chiffres.' });
      return;
    }
    if (record.cleanupTimer) {
      clearTimeout(record.cleanupTimer);
      record.cleanupTimer = undefined;
    }
    const userName =
      typeof body.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 32)
        : caller?.displayName || `Invité-${crypto.randomInt(10, 99)}`;
    const participantId = crypto.randomUUID();

    record.state.participants.push({
      id: participantId,
      name: userName,
      joinedAt: Date.now(),
    });
    record.participantNames.add(userName);
    record.state.updatedAt = Date.now();
    upsertWatchPartyHistory(record, 'active');
    broadcastWatchParty(record);
    res.json({ state: record.state, participantId });
  });

  app.post('/api/watch-party/leave', (req, res) => {
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const participantId = typeof body.participantId === 'string' ? body.participantId : '';
    const record = watchParties.get(roomCode);
    if (!record) {
      res.json({ ok: true });
      return;
    }
    if (participantId) {
      record.state.participants = record.state.participants.filter((p) => p.id !== participantId);
    }
    if (record.state.participants.length === 0) {
      closeWatchPartyRecord(roomCode);
    } else {
      record.state.updatedAt = Date.now();
      upsertWatchPartyHistory(record, 'active');
      broadcastWatchParty(record);
    }
    res.json({ ok: true });
  });

  app.get('/api/watch-party/events/:roomCode', (req, res) => {
    const roomCode = normalizeWatchPartyCode(String(req.params.roomCode || ''));
    const participantId =
      typeof req.query.participantId === 'string' ? req.query.participantId : '';
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).end();
      return;
    }

    if (record.cleanupTimer) {
      clearTimeout(record.cleanupTimer);
      record.cleanupTimer = undefined;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    record.subscribers.add(res);
    res.write(`data: ${JSON.stringify(record.state)}\n\n`);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      record.subscribers.delete(res);
      if (participantId) {
        record.state.participants = record.state.participants.filter(
          (p) => p.id !== participantId
        );
        record.state.updatedAt = Date.now();
        broadcastWatchParty(record);
      }
      if (record.subscribers.size === 0 && record.state.participants.length === 0) {
        record.cleanupTimer = setTimeout(() => {
          const latest = watchParties.get(roomCode);
          if (latest && latest.subscribers.size === 0 && latest.state.participants.length === 0) {
            closeWatchPartyRecord(roomCode);
          }
        }, 8000);
      }
    });
  });

  app.post('/api/watch-party/sync', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable.' });
      return;
    }

    let historyDirty = false;
    if (typeof body.mediaId === 'string' && body.mediaId.trim()) {
      const nextId = body.mediaId.trim();
      if (record.state.mediaId !== nextId) {
        record.state.mediaId = nextId;
        const item = readCatalog().find((m) => m.id === nextId);
        const label = formatWatchPartyMediaLabel(item);
        if (label && record.mediaLog[record.mediaLog.length - 1] !== label) {
          record.mediaLog.push(label);
        }
        historyDirty = true;
      }
    }
    if (typeof body.autoPlayNextEpisode === 'boolean') {
      record.state.autoPlayNextEpisode = body.autoPlayNextEpisode;
      historyDirty = true;
    }
    if (body.status === 'playing' || body.status === 'paused') {
      record.state.status = body.status;
    }
    if (typeof body.positionSec === 'number' && Number.isFinite(body.positionSec)) {
      record.state.positionSec = Math.max(0, body.positionSec);
    }
    if (typeof body.playbackRate === 'number' && body.playbackRate > 0) {
      record.state.playbackRate = body.playbackRate;
    }
    if (typeof body.updatedBy === 'string' && body.updatedBy.trim()) {
      record.state.updatedBy = body.updatedBy.trim().slice(0, 32);
    }
    record.state.updatedAt = Date.now();
    if (historyDirty) {
      upsertWatchPartyHistory(record, 'active');
    }
    broadcastWatchParty(record);
    res.json(record.state);
  });

  app.post('/api/watch-party/chat', (req, res) => {
    const caller = getAuthenticatedUser(req);
    if (!hasClientPermission(caller, 'canUseWatchParty')) {
      res.status(403).json({ error: 'La lecture simultanée est désactivée pour ce compte.' });
      return;
    }
    const body = req.body || {};
    const roomCode = normalizeWatchPartyCode(
      typeof body.roomCode === 'string' ? body.roomCode : ''
    );
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable.' });
      return;
    }
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 240) : '';
    const author =
      typeof body.author === 'string' && body.author.trim()
        ? body.author.trim().slice(0, 32)
        : 'Spectateur';
    if (!text) {
      res.status(400).json({ error: 'Message vide.' });
      return;
    }
    record.state.messages = [
      ...record.state.messages.slice(-24),
      { id: crypto.randomUUID(), author, text, timestamp: Date.now() },
    ];
    record.state.updatedAt = Date.now();
    broadcastWatchParty(record);
    res.json(record.state);
  });

  app.get('/api/admin/watch-parties', requireAdmin, (_req, res) => {
    const catalogMap = new Map(readCatalog().map((item) => [item.id, item]));
    const now = Date.now();
    const activeRooms: AdminWatchPartyRoom[] = Array.from(watchParties.values()).map((record) => {
      const item = record.state.mediaId ? catalogMap.get(record.state.mediaId) : undefined;
      return {
        ...record.state,
        durationSec: Math.max(0, Math.round((now - record.state.createdAt) / 1000)),
        mediaTitle: item ? formatWatchPartyMediaLabel(item) : 'Aucun média sélectionné',
        mediaKind: item?.mediaKind,
        seriesName: item?.seriesName,
        seasonNumber: item?.seasonNumber,
        episodeNumber: item?.episodeNumber,
      };
    });
    const activeIds = new Set(Array.from(watchParties.values()).map((r) => r.historyId));
    const history = readWatchPartyHistory().map((entry) =>
      activeIds.has(entry.id)
        ? {
            ...entry,
            status: 'active' as const,
            durationSec: Math.max(0, Math.round((now - entry.startedAt) / 1000)),
          }
        : entry
    );
    res.json({ activeRooms, history });
  });

  app.delete('/api/admin/watch-parties/:roomCode', requireAdmin, (req, res) => {
    const roomCode = normalizeWatchPartyCode(String(req.params.roomCode || ''));
    if (!watchParties.has(roomCode)) {
      res.status(404).json({ error: 'Salon introuvable ou déjà fermé.' });
      return;
    }
    closeWatchPartyRecord(roomCode);
    res.json({ ok: true });
  });

  // Live Google Cast CAF v3 Receiver hosted directly on the PlayOn server
  app.get('/cast-receiver.html', (_req, res) => {
    const settings = readSettings();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buildCastReceiverHtml(settings.serverName));
  });

  // GitHub Release Auto-Update Checker & In-App Self-Updater (runs on app open)
  let cachedUpdateCheck: { status: UpdateStatus; fetchedAt: number } | null = null;
  let updateApplyState: {
    state: 'idle' | 'downloading' | 'installing' | 'up_to_date' | 'manual' | 'error';
    progress: number;
    message: string;
    version: string;
    startedAt?: number;
  } = {
    state: 'idle',
    progress: 0,
    message: '',
    version: RELEASE_VERSION,
  };

  async function fetchLatestUpdateStatus(force: boolean): Promise<UpdateStatus> {
    const customRepo = (
      process.env.PLAYON_GITHUB_REPO ||
      process.env.LIBRESTREAM_GITHUB_REPO ||
      ''
    ).trim();
    const githubRepo = customRepo || 'Gavosta/PlayOn';
    const nowMs = Date.now();

    if (
      !force &&
      cachedUpdateCheck &&
      cachedUpdateCheck.status.source === 'github' &&
      cachedUpdateCheck.status.currentVersion === RELEASE_VERSION &&
      nowMs - cachedUpdateCheck.fetchedAt < 45 * 1000
    ) {
      return cachedUpdateCheck.status;
    }

    const fallbackStatus: UpdateStatus = {
      currentVersion: RELEASE_VERSION,
      latestVersion: RELEASE_VERSION,
      hasUpdate: false,
      releaseName: `PlayOn v${RELEASE_VERSION}`,
      releaseNotes: [
        `Nouveautés & correctifs PlayOn v${RELEASE_VERSION} :`,
        '• Synchronisation des répertoires & sauvegarde fiable : ajout instantané, indexation en 2 phases (affichage immédiat puis jaquettes en arrière-plan) et conservation des libellés/catégories.',
        '• Lecture instantanée (« Lire maintenant ») : ouverture immédiate du lecteur sans attente réseau bloquante et lecture directe depuis Host Admin.',
        '• Affichage Dossiers & Séries : étagères dédiées par répertoire, filtre Dossier permanent, regroupement par série et masquage des sections vides.',
        '• Performances transfert & streaming : téléversement disque en streaming avec progression Mo/s, caches catalogue/jaquettes et tampons de lecture 1 Mo.',
        '• Lecture vidéo & audio + Google Play Protect : correctifs complets écran noir/sans son, secours ?safe=1 et APK conforme Play Protect sans REQUEST_INSTALL_PACKAGES.',
        '• Aucune perte de données : vos dossiers, jaquettes, comptes et progressions sont intégralement conservés.',
      ].join('\n'),
      publishedAt: new Date().toISOString(),
      githubRepo,
      githubReleaseUrl: `https://github.com/${githubRepo}/releases`,
      assets: [],
      checkedAt: new Date().toISOString(),
      source: 'local',
    };

    try {
      const fetchLatestRelease = async (repo: string) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          return await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
            signal: controller.signal,
            cache: 'no-store',
            headers: {
              Accept: 'application/vnd.github+json',
              'Cache-Control': 'no-cache',
              Pragma: 'no-cache',
              'User-Agent': `PlayOn/${RELEASE_VERSION}`,
            },
          });
        } finally {
          clearTimeout(timer);
        }
      };

      let ghRes = await fetchLatestRelease(githubRepo);
      if (ghRes.status === 404 && !customRepo) {
        ghRes = await fetchLatestRelease('Gavosta/Librestream');
      }

      if (!ghRes.ok) {
        return cachedUpdateCheck?.status.source === 'github'
          ? cachedUpdateCheck.status
          : fallbackStatus;
      }

      const gh = (await ghRes.json()) as {
        tag_name?: string;
        name?: string;
        body?: string;
        published_at?: string;
        html_url?: string;
        assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
      };

      const latestVersion = (gh.tag_name || RELEASE_VERSION).replace(/^v/i, '');
      const hasUpdate = compareSemver(latestVersion, RELEASE_VERSION) > 0;
      const rawAssets: UpdateAssetInfo[] = (gh.assets || [])
        .filter((a) => Boolean(a.name && a.browser_download_url))
        .map((a) => ({
          name: a.name || 'release-asset',
          size: a.size || 0,
          downloadUrl: a.browser_download_url || '',
        }));
      const nonZipAssets = rawAssets.filter((a) => !a.name.toLowerCase().endsWith('.zip'));
      const hasPlayOnBrandAssets = nonZipAssets.some((a) => /^playon/i.test(a.name));
      const filteredAssets = hasPlayOnBrandAssets
        ? nonZipAssets.filter((a) => !/^librestream/i.test(a.name))
        : nonZipAssets;
      const rankAsset = (name: string) => {
        const brandBonus = /^playon/i.test(name) ? 0 : 10;
        if (/host-admin-setup/i.test(name)) return brandBonus + 1;
        if (/player-setup/i.test(name)) return brandBonus + 2;
        if (/macos.*\.dmg$/i.test(name)) return brandBonus + 3;
        if (/android-mobile\.apk$/i.test(name)) return brandBonus + 4;
        if (/firestick-tv\.apk$/i.test(name)) return brandBonus + 5;
        if (/\.exe$/i.test(name)) return brandBonus + 6;
        if (/\.dmg$/i.test(name)) return brandBonus + 7;
        if (/\.apk$/i.test(name)) return brandBonus + 8;
        return brandBonus + 9;
      };
      const sourceAssets = filteredAssets.length > 0 ? filteredAssets : rawAssets;
      const assets = sourceAssets.sort((a, b) => rankAsset(a.name) - rankAsset(b.name));

      const nextStatus: UpdateStatus = {
        currentVersion: RELEASE_VERSION,
        latestVersion,
        hasUpdate,
        releaseName: gh.name || `PlayOn v${latestVersion}`,
        releaseNotes: gh.body || '',
        publishedAt: gh.published_at || new Date().toISOString(),
        githubRepo,
        githubReleaseUrl: gh.html_url || `https://github.com/${githubRepo}/releases`,
        assets,
        checkedAt: new Date().toISOString(),
        source: 'github',
      };

      cachedUpdateCheck = { status: nextStatus, fetchedAt: nowMs };
      return nextStatus;
    } catch {
      return cachedUpdateCheck?.status.source === 'github'
        ? cachedUpdateCheck.status
        : fallbackStatus;
    }
  }

  app.get('/api/updates/check', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const status = await fetchLatestUpdateStatus(req.query.force === '1');
    const user = getAuthenticatedUser(req);
    const settings = readSettings();
    const isAdminCaller = user?.role === 'admin' || !hasAnyAdminConfigured(settings);
    if (isAdminCaller) {
      res.json({
        ...status,
        hostAppDir: APP_ROOT,
        hostPlatform: process.platform,
        canRemoteApply: process.platform === 'win32',
      });
      return;
    }
    res.json(status);
  });

  app.get('/api/updates/download-asset', async (req, res) => {
    const assetName = String(req.query.name || '').trim();
    if (!assetName) {
      res.status(400).json({ error: 'Nom de fichier manquant.' });
      return;
    }
    const status = await fetchLatestUpdateStatus(req.query.force === '1');
    const asset = status.assets.find((a) => a.name === assetName);
    if (!asset || !asset.downloadUrl) {
      res.status(404).json({ error: 'Fichier de mise à jour introuvable.' });
      return;
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 300_000);
      req.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });
      const dlRes = await fetch(asset.downloadUrl, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
      });
      clearTimeout(timer);
      if (!dlRes.ok || !dlRes.body) {
        res.status(502).json({ error: `Téléchargement GitHub impossible (HTTP ${dlRes.status}).` });
        return;
      }
      const len = dlRes.headers.get('content-length');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${asset.name.replace(/["\r\n]/g, '')}"`);
      if (len) res.setHeader('Content-Length', len);
      await pipeline(Readable.fromWeb(dlRes.body as unknown as import('node:stream/web').ReadableStream), res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: `Échec du téléchargement : ${err instanceof Error ? err.message : 'Erreur réseau'}`,
        });
      }
    }
  });

  const scheduleWindowsInPlaceUpdate = (
    packagePath: string,
    kind: 'exe' | 'zip',
    versionLabel: string
  ) => {
    updateApplyState = {
      state: 'installing',
      progress: 100,
      message: `Suppression de l’ancienne version et application de ${versionLabel} dans le même dossier (${APP_ROOT})...`,
      version: versionLabel,
    };

    const psHelperPath = path.join(os.tmpdir(), 'PlayOn-Apply-Host-Update.ps1');
    const escapedPkg = packagePath.replace(/'/g, "''");
    const escapedAppRoot = APP_ROOT.replace(/'/g, "''");
    const escapedAppRootCmd = APP_ROOT.replace(/"/g, '');
    const innoLogPath = path.join(os.tmpdir(), 'PlayOn-Host-Update-Inno.log').replace(/'/g, "''");
    const helperLogPath = path.join(os.tmpdir(), 'PlayOn-Host-Update.log').replace(/'/g, "''");

    const cleanupOldAppBlock = [
      `$targetDir = '${escapedAppRoot}'`,
      `$pkgPath = '${escapedPkg}'`,
      `$logPath = '${helperLogPath}'`,
      `$innoLogPath = '${innoLogPath}'`,
      `$healthUrl = 'http://127.0.0.1:${PORT}/api/health'`,
      'function Write-UpdLog([string]$msg) { try { Add-Content -LiteralPath $logPath -Value ("[" + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "] " + $msg) -Encoding UTF8 } catch {} }',
      'try { Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue } catch {}',
      'Write-UpdLog ("Demarrage mise a jour silencieuse vers " + $pkgPath + " dans " + $targetDir)',
      'try { Unblock-File -LiteralPath $pkgPath -ErrorAction SilentlyContinue } catch {}',
      'Start-Sleep -Milliseconds 900',
      '$exeQuit = Join-Path $targetDir "PlayOn-Host-Admin.exe"',
      'if (Test-Path -LiteralPath $exeQuit) {',
      '  try {',
      '    $qp = Start-Process -FilePath $exeQuit -ArgumentList "--quit" -WindowStyle Hidden -PassThru -ErrorAction SilentlyContinue',
      '    if ($qp) { $null = $qp.WaitForExit(3000) }',
      '  } catch {}',
      '}',
      `Wait-Process -Id ${process.pid} -Timeout 5 -ErrorAction SilentlyContinue`,
      `Stop-Process -Id ${process.pid} -Force -ErrorAction SilentlyContinue`,
      'for ($w = 0; $w -lt 24; $w++) {',
      '  Get-Process -Name "PlayOn-Host-Admin","PlayOnHostAdmin" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
      '  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.Name -match "^(node|cloudflared|ffmpeg|ffprobe)\\.exe$") -and (($_.ExecutablePath -like "$targetDir\\*") -or ($_.CommandLine -match "PlayOnHostAdmin|server\\.mjs|frag_keyframe|127\\.0\\.0\\.1:3000|localhost:3000")) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
      '  $aliveHost = Get-Process -Name "PlayOn-Host-Admin","PlayOnHostAdmin" -ErrorAction SilentlyContinue',
      '  $aliveAux = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.Name -match "^(node|cloudflared|ffmpeg|ffprobe)\\.exe$") -and (($_.ExecutablePath -like "$targetDir\\*") -or ($_.CommandLine -match "PlayOnHostAdmin|server\\.mjs|frag_keyframe|127\\.0\\.0\\.1:3000|localhost:3000")) }',
      '  if (-not $aliveHost -and -not $aliveAux) { break }',
      '  Start-Sleep -Milliseconds 250',
      '}',
      'try { Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class PlayOnTraySweep { [DllImport(""user32.dll"")] public static extern IntPtr FindWindow(string c, string n); [DllImport(""user32.dll"")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string n); [DllImport(""user32.dll"")] public static extern bool SendNotifyMessage(IntPtr h, uint m, IntPtr w, IntPtr l); public static void Sweep() { IntPtr s = FindWindow(""Shell_TrayWnd"", null); IntPtr tn = s != IntPtr.Zero ? FindWindowEx(s, IntPtr.Zero, ""TrayNotifyWnd"", null) : IntPtr.Zero; IntPtr sp = tn != IntPtr.Zero ? FindWindowEx(tn, IntPtr.Zero, ""SysPager"", null) : IntPtr.Zero; IntPtr tb = sp != IntPtr.Zero ? FindWindowEx(sp, IntPtr.Zero, ""ToolbarWindow32"", null) : IntPtr.Zero; if (tb != IntPtr.Zero) { for (int x=4; x<800; x+=14) for (int y=4; y<64; y+=14) SendNotifyMessage(tb, 0x0200, IntPtr.Zero, new IntPtr((y<<16)|x)); } IntPtr ov = FindWindow(""NotifyIconOverflowWindow"", null); IntPtr otb = ov != IntPtr.Zero ? FindWindowEx(ov, IntPtr.Zero, ""ToolbarWindow32"", null) : IntPtr.Zero; if (otb != IntPtr.Zero) { for (int x=4; x<600; x+=14) for (int y=4; y<400; y+=14) SendNotifyMessage(otb, 0x0200, IntPtr.Zero, new IntPtr((y<<16)|x)); } } }" -ErrorAction SilentlyContinue; [PlayOnTraySweep]::Sweep() } catch {}',
      'Start-Sleep -Milliseconds 700',
      // Remove previous application files cleanly inside the same folder while preserving media_storage & .env
      '$oldItems = @("dist","public","src","server","scripts","releases","server.mjs","server.ts","PlayOn-Host-Admin.exe","PlayOnHostAdmin.cs","Start-PlayOn-Host.bat","Lancer-PlayOn-Host.ps1","Install-Update.bat","package.json","package-lock.json","tsconfig.json","vite.config.ts","index.html","metadata.json","playon.ico")',
      'foreach ($item in $oldItems) {',
      '  $full = Join-Path $targetDir $item',
      '  if (Test-Path -LiteralPath $full) {',
      '    Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue',
      '  }',
      '}',
      // Purge stale browser HTTP/SW caches if a host browser profile exists (cookies & localStorage stay intact)
      'foreach ($subCache in @("Cache","Code Cache","Service Worker\\CacheStorage","Service Worker\\ScriptCache")) {',
      '  $cp = Join-Path (Join-Path $env:LOCALAPPDATA "PlayOnHostAdmin\\BrowserProfile\\Default") $subCache',
      '  if (Test-Path -LiteralPath $cp) { Remove-Item -LiteralPath $cp -Recurse -Force -ErrorAction SilentlyContinue }',
      '}',
    ];

    const relaunchFallbackBlock = [
      'function Test-HostHealth {',
      '  try {',
      '    $r = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop',
      '    return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 300)',
      '  } catch { return $false }',
      '}',
      '$hostUp = $false',
      'for ($i = 0; $i -lt 14; $i++) {',
      '  if (Test-HostHealth) { $hostUp = $true; break }',
      '  Start-Sleep -Milliseconds 900',
      '}',
      'if (-not $hostUp) {',
      '  Write-UpdLog "Serveur non detecte apres installation -> relance automatique"',
      '  $exeLaunch = Join-Path $targetDir "PlayOn-Host-Admin.exe"',
      '  $psLaunch = Join-Path $targetDir "Start-PlayOn-Server.ps1"',
      '  $batLaunch = Join-Path $targetDir "Start-PlayOn-Host.bat"',
      '  $batSrvLaunch = Join-Path $targetDir "Start-PlayOn-Server.bat"',
      '  $nodeBundled = Join-Path $targetDir "bin\\node.exe"',
      '  $entryMjs = Join-Path $targetDir "server.mjs"',
      '  if (Test-Path -LiteralPath $exeLaunch) {',
      '    Start-Process -FilePath $exeLaunch -ArgumentList "--restart --minimized" -WorkingDirectory $targetDir',
      '  } elseif (Test-Path -LiteralPath $psLaunch) {',
      '    Start-Process -FilePath "powershell.exe" -ArgumentList ("-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"" + $psLaunch + "`"") -WorkingDirectory $targetDir -WindowStyle Hidden',
      '  } elseif (Test-Path -LiteralPath $batLaunch) {',
      '    Start-Process -FilePath $batLaunch -WorkingDirectory $targetDir -WindowStyle Hidden',
      '  } elseif (Test-Path -LiteralPath $batSrvLaunch) {',
      '    Start-Process -FilePath $batSrvLaunch -WorkingDirectory $targetDir -WindowStyle Hidden',
      '  } elseif ((Test-Path -LiteralPath $nodeBundled) -and (Test-Path -LiteralPath $entryMjs)) {',
      '    $env:NODE_ENV = "production"',
      `    $env:PORT = "${PORT}"`,
      '    $env:PLAYON_HOST_OS = "windows"',
      '    $env:PLAYON_HOST_APP_DIR = $targetDir',
      '    Start-Process -FilePath $nodeBundled -ArgumentList ("`"" + $entryMjs + "`"") -WorkingDirectory $targetDir -WindowStyle Hidden',
      '  }',
      '} else {',
      '  Write-UpdLog "Serveur Host actif apres mise a jour"',
      '}',
    ];

    const applyBlock =
      kind === 'exe'
        ? [
            `$innoArgs = '/VERYSILENT /SP- /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /LOG="' + $innoLogPath + '" /DIR="${escapedAppRootCmd}"'`,
            'Write-UpdLog ("Execution Inno Setup : " + $innoArgs)',
            '$setupProc = Start-Process -FilePath $pkgPath -ArgumentList $innoArgs -Wait -PassThru -ErrorAction SilentlyContinue',
            'if ($setupProc) { Write-UpdLog ("Inno Setup code sortie : " + $setupProc.ExitCode) }',
            'Remove-Item -LiteralPath $pkgPath -Force -ErrorAction SilentlyContinue',
            ...relaunchFallbackBlock,
          ]
        : [
            '$stageDir = Join-Path $env:TEMP ("PlayOn-Stage-" + [guid]::NewGuid().ToString("N"))',
            'New-Item -ItemType Directory -Path $stageDir -Force | Out-Null',
            'Expand-Archive -LiteralPath $pkgPath -DestinationPath $stageDir -Force',
            '$entries = @(Get-ChildItem -LiteralPath $stageDir -Force)',
            '$srcRoot = if ($entries.Count -eq 1 -and $entries[0].PSIsContainer) { $entries[0].FullName } else { $stageDir }',
            'Get-ChildItem -LiteralPath $srcRoot -Force | Where-Object { @("media_storage",".env",".env.local") -notcontains $_.Name.ToLowerInvariant() } | ForEach-Object {',
            '  $dest = Join-Path $targetDir $_.Name',
            '  Copy-Item -LiteralPath $_.FullName -Destination $dest -Recurse -Force',
            '}',
            'Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue',
            'Remove-Item -LiteralPath $pkgPath -Force -ErrorAction SilentlyContinue',
            ...relaunchFallbackBlock,
          ];

    const psHelperScript = [...cleanupOldAppBlock, ...applyBlock].join('\r\n');
    fs.writeFileSync(psHelperPath, psHelperScript, 'utf8');

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', psHelperPath],
      { detached: true, stdio: 'ignore', windowsHide: true }
    );
    child.unref();

    setTimeout(() => {
      try {
        closeHostFolderWatchers();
      } catch {
        // Ignore watcher close error
      }
      try {
        httpServer.closeAllConnections?.();
        httpServer.close();
      } catch {
        // Ignore HTTP close error
      }
      process.exit(0);
    }, 900);
  };

  let hostRestartPending = false;
  app.post('/api/host/restart', requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (hostRestartPending) {
      res.status(202).json({
        ok: true,
        restarting: true,
        message: 'Redémarrage du serveur Host déjà en cours...',
      });
      return;
    }
    hostRestartPending = true;

    res.status(202).json({
      ok: true,
      restarting: true,
      message: 'Redémarrage du serveur Host déclenché à distance...',
    });

    if (process.platform === 'win32') {
      const psRestartPath = path.join(os.tmpdir(), 'PlayOn-Restart-Host.ps1');
      const escapedAppRoot = APP_ROOT.replace(/'/g, "''");
      const escapedExecPath = process.execPath.replace(/'/g, "''");
      const entryScript = path.resolve(APP_ROOT, fs.existsSync(path.resolve(APP_ROOT, 'server.mjs')) ? 'server.mjs' : 'server.ts').replace(/'/g, "''");

      const psRestartScript = [
        `$targetDir = '${escapedAppRoot}'`,
        'Start-Sleep -Milliseconds 800',
        '$exePath = Join-Path $targetDir "PlayOn-Host-Admin.exe"',
        'if (Test-Path -LiteralPath $exePath) {',
        '  try {',
        '    $qp = Start-Process -FilePath $exePath -ArgumentList "--quit" -WindowStyle Hidden -PassThru -ErrorAction SilentlyContinue',
        '    if ($qp) { $null = $qp.WaitForExit(3500) }',
        '  } catch {}',
        '}',
        `Wait-Process -Id ${process.pid} -Timeout 5 -ErrorAction SilentlyContinue`,
        `Stop-Process -Id ${process.pid} -Force -ErrorAction SilentlyContinue`,
        'Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
        'Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { ($_.Name -match "^(node|cloudflared|ffmpeg|ffprobe)\\.exe$") -and (($_.ExecutablePath -like "$targetDir\\*") -or ($_.CommandLine -match "PlayOnHostAdmin|frag_keyframe|127\\.0\\.0\\.1:3000|localhost:3000")) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
        'Start-Sleep -Milliseconds 600',
        '$psLaunch = Join-Path $targetDir "Start-PlayOn-Server.ps1"',
        '$batLaunch = Join-Path $targetDir "Start-PlayOn-Host.bat"',
        '$batSrvLaunch = Join-Path $targetDir "Start-PlayOn-Server.bat"',
        'if (Test-Path -LiteralPath $exePath) {',
        '  Start-Process -FilePath $exePath -ArgumentList "--restart --minimized" -WorkingDirectory $targetDir',
        '} elseif (Test-Path -LiteralPath $psLaunch) {',
        '  Start-Process -FilePath "powershell.exe" -ArgumentList ("-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"" + $psLaunch + "`"") -WorkingDirectory $targetDir -WindowStyle Hidden',
        '} elseif (Test-Path -LiteralPath $batLaunch) {',
        '  Start-Process -FilePath $batLaunch -WorkingDirectory $targetDir -WindowStyle Hidden',
        '} elseif (Test-Path -LiteralPath $batSrvLaunch) {',
        '  Start-Process -FilePath $batSrvLaunch -WorkingDirectory $targetDir -WindowStyle Hidden',
        '} else {',
        '  $env:NODE_ENV = "production"',
        `  $env:PORT = "${PORT}"`,
        '  $env:PLAYON_HOST_OS = "windows"',
        '  $env:PLAYON_HOST_APP_DIR = $targetDir',
        `  $nodeBin = '${escapedExecPath}'`,
        `  $entryFile = '${entryScript}'`,
        '  Start-Process -FilePath $nodeBin -ArgumentList ("`"" + $entryFile + "`"") -WorkingDirectory $targetDir -WindowStyle Hidden',
        '}',
      ].join('\r\n');

      try {
        fs.writeFileSync(psRestartPath, psRestartScript, 'utf8');
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', psRestartPath],
          { detached: true, stdio: 'ignore', windowsHide: true }
        );
        child.unref();
      } catch {
        // Fallback exit below
      }

      setTimeout(() => {
        try {
          httpServer.closeAllConnections?.();
          httpServer.close();
        } catch {
          // Ignore close error
        }
        process.exit(0);
      }, 450);
      return;
    }

    // Linux / macOS graceful restart
    setTimeout(() => {
      try {
        httpServer.closeAllConnections?.();
        httpServer.close(() => {
          try {
            const args = [...process.execArgv, ...process.argv.slice(1)];
            const child = spawn(process.execPath, args, {
              cwd: process.cwd(),
              env: process.env,
              detached: true,
              stdio: 'ignore',
            });
            child.unref();
          } catch {
            // Ignore respawn error
          }
          process.exit(0);
        });
      } catch {
        process.exit(0);
      }
      setTimeout(() => {
        process.exit(0);
      }, 1500).unref();
    }, 350);
  });

  app.get('/api/updates/apply/status', requireAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(updateApplyState);
  });

  app.post('/api/updates/apply', requireAdmin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const isStaleApply =
      Boolean(updateApplyState.startedAt) && Date.now() - (updateApplyState.startedAt || 0) > 12 * 60 * 1000;
    if (
      !isStaleApply &&
      (updateApplyState.state === 'downloading' || updateApplyState.state === 'installing')
    ) {
      res.json(updateApplyState);
      return;
    }

    const requestedVersion =
      typeof req.body?.targetVersion === 'string'
        ? req.body.targetVersion.trim().replace(/^v/i, '')
        : '';
    const requestedAssetName =
      typeof req.body?.targetAssetName === 'string' ? req.body.targetAssetName.trim() : '';
    const force = req.body?.force === true;

    const cachedStatus =
      cachedUpdateCheck &&
      cachedUpdateCheck.status.source === 'github' &&
      Date.now() - cachedUpdateCheck.fetchedAt < 5 * 60 * 1000
        ? cachedUpdateCheck.status
        : null;

    if (process.platform !== 'win32') {
      const ver = cachedStatus?.latestVersion || requestedVersion || RELEASE_VERSION;
      updateApplyState = {
        state: 'manual',
        progress: 100,
        message: `Mise à jour v${ver} disponible. L’installation silencieuse in-place s’exécute automatiquement lorsque le serveur hôte tourne sur Windows.`,
        version: ver,
      };
      res.json(updateApplyState);
      return;
    }

    if (cachedStatus && !cachedStatus.hasUpdate && !force) {
      updateApplyState = {
        state: 'up_to_date',
        progress: 100,
        message: `Serveur déjà à jour (v${RELEASE_VERSION}). Toutes vos données sont intactes.`,
        version: RELEASE_VERSION,
      };
      res.json(updateApplyState);
      return;
    }

    const initialVersion = cachedStatus?.latestVersion || requestedVersion || RELEASE_VERSION;
    updateApplyState = {
      state: 'downloading',
      progress: 15,
      message: cachedStatus
        ? `Téléchargement silencieux de PlayOn Host v${initialVersion}...`
        : `Préparation du téléchargement de PlayOn Host v${initialVersion}...`,
      version: initialVersion,
      startedAt: Date.now(),
    };
    res.status(202).json(updateApplyState);

    void (async () => {
      const controller = new AbortController();
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const resetIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => controller.abort(), 90_000);
      };
      resetIdleTimer();

      try {
        const status = cachedStatus || (await fetchLatestUpdateStatus(true));
        if (!status.hasUpdate && !force) {
          updateApplyState = {
            state: 'up_to_date',
            progress: 100,
            message: `Serveur déjà à jour (v${RELEASE_VERSION}). Toutes vos données sont intactes.`,
            version: RELEASE_VERSION,
          };
          return;
        }

        const requestedAsset = requestedAssetName
          ? status.assets.find((a) => a.name === requestedAssetName)
          : undefined;
        const hostExeAsset =
          (requestedAsset && /\.exe$/i.test(requestedAsset.name) ? requestedAsset : undefined) ||
          status.assets.find(
            (a) => /host-admin-setup.*\.exe$/i.test(a.name) || (/host/i.test(a.name) && /\.exe$/i.test(a.name))
          );
        const hostZipAsset =
          (requestedAsset && /\.zip$/i.test(requestedAsset.name) ? requestedAsset : undefined) ||
          status.assets.find(
            (a) => /windows-server.*\.zip$/i.test(a.name) || (/host/i.test(a.name) && /\.zip$/i.test(a.name))
          );
        const hostAsset = hostExeAsset || hostZipAsset;
        const pkgKind: 'exe' | 'zip' = hostExeAsset ? 'exe' : 'zip';

        if (!hostAsset || !hostAsset.downloadUrl) {
          updateApplyState = {
            state: 'error',
            progress: 0,
            message: `Installateur Windows introuvable pour la version v${status.latestVersion}.`,
            version: status.latestVersion,
          };
          return;
        }

        updateApplyState = {
          ...updateApplyState,
          state: 'downloading',
          progress: 16,
          message: `Téléchargement silencieux de PlayOn Host v${status.latestVersion}...`,
          version: status.latestVersion,
        };

        const dlRes = await fetch(hostAsset.downloadUrl, {
          signal: controller.signal,
          redirect: 'follow',
          headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
        });
        if (!dlRes.ok || !dlRes.body) {
          throw new Error(`HTTP ${dlRes.status}`);
        }
        const total = Number(dlRes.headers.get('content-length') || hostAsset.size || 0);
        const installerPath = path.join(
          os.tmpdir(),
          `PlayOn-Host-Admin-Setup-${status.latestVersion}.${pkgKind}`
        );
        const tmpPath = `${installerPath}.part`;
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);

        const hasher = crypto.createHash('sha256');
        const out = fs.createWriteStream(tmpPath);
        let received = 0;
        const reader = dlRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          resetIdleTimer();
          if (done) break;
          if (value && value.length > 0) {
            const buf = Buffer.from(value);
            hasher.update(buf);
            if (!out.write(buf)) {
              await new Promise<void>((resolve) => out.once('drain', resolve));
            }
            received += value.length;
            if (total > 0) {
              const pct = Math.max(16, Math.min(95, Math.round((received / total) * 95)));
              updateApplyState = {
                ...updateApplyState,
                state: 'downloading',
                progress: pct,
                message: `Téléchargement de PlayOn Host v${status.latestVersion} (${pct}%)...`,
              };
            }
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.on('finish', resolve);
          out.on('error', reject);
          out.end();
        });

        const actualSha256 = hasher.digest('hex').toLowerCase();
        const stat = fs.statSync(tmpPath);
        if (stat.size < 100_000) {
          fs.unlinkSync(tmpPath);
          throw new Error(`Paquet incomplet (${stat.size} octets).`);
        }
        const fd = fs.openSync(tmpPath, 'r');
        const magic = Buffer.alloc(2);
        try {
          fs.readSync(fd, magic, 0, 2, 0);
        } finally {
          fs.closeSync(fd);
        }
        const validMagic =
          pkgKind === 'exe'
            ? magic[0] === 0x4d && magic[1] === 0x5a
            : magic[0] === 0x50 && magic[1] === 0x4b;
        if (!validMagic) {
          fs.unlinkSync(tmpPath);
          throw new Error(`Fichier téléchargé invalide (format .${pkgKind} attendu).`);
        }

        const sumsAsset = status.assets.find((a) => /sha256sums\.txt$/i.test(a.name));
        if (sumsAsset?.downloadUrl) {
          try {
            const sumRes = await fetch(sumsAsset.downloadUrl, {
              headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
            });
            if (sumRes.ok) {
              const sumText = await sumRes.text();
              const escapedName = hostAsset.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const match = new RegExp(`([a-f0-9]{64})\\s+\\*?${escapedName}`, 'i').exec(sumText);
              if (match && match[1].toLowerCase() !== actualSha256) {
                fs.unlinkSync(tmpPath);
                throw new Error('Empreinte SHA-256 invalide pour le paquet téléchargé.');
              }
            }
          } catch (sumErr) {
            if (sumErr instanceof Error && sumErr.message.includes('SHA-256')) {
              throw sumErr;
            }
          }
        }

        if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);
        fs.renameSync(tmpPath, installerPath);

        scheduleWindowsInPlaceUpdate(installerPath, pkgKind, `v${status.latestVersion}`);
      } catch (err) {
        updateApplyState = {
          state: 'error',
          progress: 0,
          message: `Échec de la mise à jour automatique : ${err instanceof Error ? err.message : 'Erreur réseau'}`,
          version: initialVersion,
        };
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
      }
    })();
  });

  // Remote package upload (.exe or .zip) from Admin tab -> overwrite existing host installation in place
  app.post('/api/updates/apply-upload', requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawName = String(req.headers['x-update-filename'] || req.query.filename || 'PlayOn-Host-Update.exe');
    const lowerName = rawName.toLowerCase();
    const pkgKind: 'exe' | 'zip' | null = lowerName.endsWith('.exe')
      ? 'exe'
      : lowerName.endsWith('.zip')
        ? 'zip'
        : null;

    if (!pkgKind) {
      res.status(400).json({ error: 'Format non pris en charge. Envoyez un fichier .exe ou .zip.' });
      return;
    }

    if (process.platform !== 'win32') {
      res.status(400).json({
        error: `Mise à jour directe Windows indisponible sur ${process.platform}. Exécutez PlayOn Host sur Windows pour appliquer le paquet dans ${APP_ROOT}.`,
      });
      return;
    }

    const targetPkgPath = path.join(os.tmpdir(), `PlayOn-Host-Remote-Upload-${Date.now()}.${pkgKind}`);
    const tmpPath = `${targetPkgPath}.part`;

    try {
      const out = fs.createWriteStream(tmpPath);
      await pipeline(req, out);

      const stat = fs.statSync(tmpPath);
      if (stat.size < 100_000) {
        fs.unlinkSync(tmpPath);
        res.status(400).json({ error: 'Fichier de mise à jour trop petit ou vide.' });
        return;
      }

      const fd = fs.openSync(tmpPath, 'r');
      const magic = Buffer.alloc(2);
      try {
        fs.readSync(fd, magic, 0, 2, 0);
      } finally {
        fs.closeSync(fd);
      }
      const validMagic =
        pkgKind === 'exe'
          ? magic[0] === 0x4d && magic[1] === 0x5a
          : magic[0] === 0x50 && magic[1] === 0x4b;
      if (!validMagic) {
        fs.unlinkSync(tmpPath);
        res.status(400).json({ error: `Signature de fichier .${pkgKind} invalide.` });
        return;
      }

      fs.renameSync(tmpPath, targetPkgPath);
      res.status(202).json({
        state: 'installing',
        progress: 100,
        message: `Paquet reçu. Remplacement des fichiers existants dans ${APP_ROOT} et redémarrage...`,
        version: rawName,
      });
      scheduleWindowsInPlaceUpdate(targetPkgPath, pkgKind, rawName);
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup failure
        }
      }
      if (!res.headersSent) {
        res.status(500).json({
          error: `Échec de réception du paquet : ${err instanceof Error ? err.message : 'Erreur'}`,
        });
      }
    }
  });

  // Versioned Release Manifest with SHA-256 checksums for every platform
  app.get('/api/releases', (req, res) => {
    const settings = readSettings();
    const user = getAuthenticatedUser(req);
    const isAdminUser = user?.role === 'admin' || !hasAnyAdminConfigured(settings);
    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || `http://localhost:${PORT}`;
    const localhostUrl = `http://localhost:${PORT}`;
    const endpointChoice = String(req.query.endpoint || 'lan');

    let primaryUrl = lanUrl;
    if (endpointChoice === 'localhost') {
      primaryUrl = localhostUrl;
    } else if (endpointChoice === 'external' && settings.externalUrl) {
      primaryUrl = settings.externalUrl;
    } else if (typeof req.query.origin === 'string' && req.query.origin.startsWith('http')) {
      primaryUrl = req.query.origin;
    }

    const releases = buildReleaseManifest({
      serverUrl: primaryUrl,
      lanUrl,
      externalUrl: settings.externalUrl,
      serverName: settings.serverName,
      hostFolders: readHostFolders(),
    }).filter((r) => isAdminUser || r.target !== 'docker-server');

    res.json({
      version: RELEASE_VERSION,
      releases,
    });
  });

  // 1-tap Apple Configuration Profile (.mobileconfig) for iPhone & iPad full-screen Home Screen app
  app.get('/api/downloads/apple-ios/mobileconfig', (req, res) => {
    const settings = readSettings();
    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || `http://localhost:${PORT}`;
    const localhostUrl = `http://localhost:${PORT}`;
    const endpointChoice = String(req.query.endpoint || 'lan');

    let primaryUrl = lanUrl;
    if (endpointChoice === 'localhost') {
      primaryUrl = localhostUrl;
    } else if (endpointChoice === 'external' && settings.externalUrl) {
      primaryUrl = settings.externalUrl;
    } else if (typeof req.query.origin === 'string' && req.query.origin.startsWith('http')) {
      primaryUrl = req.query.origin;
    }

    const xml = buildAppleMobileConfig({
      serverUrl: primaryUrl,
      serverName: settings.serverName,
    });

    res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'attachment; filename="PlayOn-iPhone-iPad.mobileconfig"');
    res.send(xml);
  });

  const detectAutoDownloadTarget = (
    uaRaw: string,
    explicitPlatform: string
  ): 'firestick' | 'android-apk' | 'apple-ios' | 'apple-macos' | 'windows' => {
    const p = explicitPlatform.trim().toLowerCase();
    if (p === 'firestick' || p === 'android-tv') return 'firestick';
    if (p === 'android-apk' || p === 'android') return 'android-apk';
    if (p === 'apple-ios' || p === 'ios') return 'apple-ios';
    if (p === 'apple-macos' || p === 'macos') return 'apple-macos';
    if (p === 'windows') return 'windows';

    const ua = uaRaw.toLowerCase();
    if (/\b(aft|firetv|android tv|googletv|bravia|mibox|shield|smarttv|tvwebview)\b/i.test(ua)) {
      return 'firestick';
    }
    if (ua.includes('android')) return 'android-apk';
    if (/\b(iphone|ipad|ipod)\b/i.test(ua)) return 'apple-ios';
    if (ua.includes('macintosh') || ua.includes('mac os x')) return 'apple-macos';
    return 'windows';
  };

  const resolveDownloadServerUrl = (req: Request, settings: StoredSettings): string => {
    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || `http://localhost:${PORT}`;
    const localhostUrl = `http://localhost:${PORT}`;
    const endpointChoice = String(req.query.endpoint || '');
    const explicitServer =
      typeof req.query.server === 'string' ? sanitizeSafeExternalUrl(req.query.server) : '';
    const explicitOrigin =
      typeof req.query.origin === 'string' ? sanitizeSafeExternalUrl(req.query.origin) : '';
    const configuredExternalHttps =
      (settings.externalUrl && settings.externalUrl.startsWith('https://')
        ? sanitizeSafeExternalUrl(settings.externalUrl)
        : '') ||
      (tunnelState.publicUrl && tunnelState.publicUrl.startsWith('https://')
        ? sanitizeSafeExternalUrl(tunnelState.publicUrl)
        : '');

    if (endpointChoice === 'localhost') return localhostUrl;
    if (endpointChoice === 'lan') return lanUrl;
    if (endpointChoice === 'external' && (configuredExternalHttps || settings.externalUrl)) {
      return configuredExternalHttps || settings.externalUrl;
    }
    if (explicitServer && explicitServer.startsWith('https://')) return explicitServer;
    if (configuredExternalHttps) return configuredExternalHttps;
    if (explicitServer) return explicitServer;
    if (explicitOrigin && explicitOrigin.startsWith('https://')) return explicitOrigin;
    const reqHost = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
    if (reqHost && !reqHost.includes('\r') && !reqHost.includes('\n')) {
      const proto =
        req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
      const candidate = sanitizeSafeExternalUrl(`${proto}://${reqHost}`);
      if (candidate) return candidate;
    }
    if (explicitOrigin) return explicitOrigin;
    return settings.externalUrl || lanUrl;
  };

  // Zero-config LAN / Tunnel discovery endpoint for PlayOn mobile, TV & desktop clients
  app.get('/api/discovery', (_req, res) => {
    const settings = readSettings();
    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || '';
    const externalUrl =
      (tunnelState.publicUrl && tunnelState.publicUrl.startsWith('https://')
        ? tunnelState.publicUrl
        : '') ||
      settings.externalUrl ||
      '';
    const preferredUrl =
      (externalUrl.startsWith('https://') ? externalUrl : '') ||
      externalUrl ||
      lanUrl ||
      `http://localhost:${PORT}`;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      app: 'PlayOn',
      version: RELEASE_VERSION,
      serverName: settings.serverName || 'PlayOn',
      port: PORT,
      preferredUrl,
      externalUrl,
      lanUrl,
      lanUrls,
    });
  });

  const escapeHtml = (input: string): string =>
    input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  // Direct OS auto-detected installer download (QR Function 1)
  app.get('/api/downloads/auto', async (req, res) => {
    const settings = readSettings();
    const primaryUrl = resolveDownloadServerUrl(req, settings);
    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || `http://localhost:${PORT}`;
    const target = detectAutoDownloadTarget(
      String(req.headers['user-agent'] || ''),
      String(req.query.platform || '')
    );

    if (target === 'apple-ios') {
      const xml = buildAppleMobileConfig({
        serverUrl: primaryUrl,
        serverName: settings.serverName,
      });
      res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="PlayOn-iPhone-iPad.mobileconfig"'
      );
      res.send(xml);
      return;
    }

    const assetMatcher =
      target === 'android-apk'
        ? /android-mobile\.apk$/i
        : target === 'firestick'
          ? /firestick-tv\.apk$/i
          : target === 'apple-macos'
            ? /macos.*\.dmg$/i
            : /player-setup.*\.exe$/i;

    try {
      const status = await fetchLatestUpdateStatus(false);
      const ghAsset =
        status.assets.find((a) => /^PlayOn-/i.test(a.name) && assetMatcher.test(a.name)) ||
        status.assets.find((a) => assetMatcher.test(a.name));
      if (ghAsset?.downloadUrl) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 300_000);
        req.on('close', () => {
          if (!res.writableEnded) controller.abort();
        });
        const dlRes = await fetch(ghAsset.downloadUrl, {
          signal: controller.signal,
          redirect: 'follow',
          headers: { 'User-Agent': `PlayOn/${RELEASE_VERSION}` },
        });
        clearTimeout(timer);
        if (dlRes.ok && dlRes.body) {
          const len = dlRes.headers.get('content-length');
          const mime = ghAsset.name.toLowerCase().endsWith('.apk')
            ? 'application/vnd.android.package-archive'
            : 'application/octet-stream';
          res.setHeader('Content-Type', mime);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${ghAsset.name.replace(/["\r\n]/g, '')}"`
          );
          if (len) res.setHeader('Content-Length', len);
          await pipeline(
            Readable.fromWeb(dlRes.body as unknown as import('node:stream/web').ReadableStream),
            res
          );
          return;
        }
      }
    } catch {
      // Fall back to local pre-configured client installer pack
    }

    if (res.headersSent) return;
    const pkg = buildClientPackage({
      target,
      serverUrl: primaryUrl,
      lanUrl,
      externalUrl: settings.externalUrl,
      serverName: settings.serverName,
      hostFolders: readHostFolders(),
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
    res.setHeader('Content-Length', String(pkg.buffer.length));
    res.send(pkg.buffer);
  });

  // Smart mobile/desktop QR landing page: auto-detects OS, downloads installer, and pre-links HTTPS server URL
  app.get('/install', (req, res) => {
    const settings = readSettings();
    const serverUrl = resolveDownloadServerUrl(req, settings);
    const lanUrls = getLanUrls(PORT);
    const queryLan =
      typeof req.query.lan === 'string' ? sanitizeSafeExternalUrl(req.query.lan) : '';
    const lanUrl = queryLan || lanUrls[0] || '';
    const isHttps = serverUrl.startsWith('https://');
    const serverLabel = escapeHtml(settings.serverName || 'PlayOn');
    const safeWebHref = escapeHtml(`${serverUrl}/?mode=client&server=${encodeURIComponent(serverUrl)}`);
    const deepLinkParams = new URLSearchParams();
    deepLinkParams.set('server', serverUrl);
    if (lanUrl && lanUrl !== serverUrl) deepLinkParams.set('lan', lanUrl);
    deepLinkParams.set('mode', 'client');
    const deepLinkUrl = `playon://connect?${deepLinkParams.toString()}`;
    const safeDeepLinkHref = escapeHtml(deepLinkUrl);
    const initialPlatform = detectAutoDownloadTarget(
      String(req.headers['user-agent'] || ''),
      String(req.query.platform || '')
    );
    const safeInitialData = JSON.stringify({
      serverUrl,
      lanUrl,
      deepLinkUrl,
      initialPlatform,
      version: RELEASE_VERSION,
    }).replace(/</g, '\\u003c');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>Installer ${serverLabel}</title>
  <style>
    body{margin:0;background:#090B10;color:#F4F5F7;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
    .card{width:100%;max-width:440px;background:#11151E;border:1px solid rgba(255,255,255,.1);border-radius:20px;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
    .badge{display:inline-block;font-size:11px;font-family:ui-monospace,monospace;color:#FDBA74;background:rgba(251,146,60,.14);border:1px solid rgba(251,146,60,.3);padding:4px 10px;border-radius:999px;margin-bottom:10px}
    h1{margin:0 0 16px;font-size:22px;line-height:1.25}
    p{margin:0 0 14px;font-size:13px;color:#9AA3B2;line-height:1.5}
    .btn{display:flex;align-items:center;justify-content:center;width:100%;padding:13px 16px;border-radius:12px;background:linear-gradient(135deg,#FDE047,#FB923C,#FB7185);color:#090B10;font-weight:700;font-size:14px;text-decoration:none;border:none;cursor:pointer;box-sizing:border-box;margin-bottom:10px}
    .btn-sec{display:flex;align-items:center;justify-content:center;width:100%;padding:11px 14px;border-radius:12px;background:#171C28;border:1px solid rgba(255,255,255,.12);color:#F4F5F7;font-weight:600;font-size:13px;text-decoration:none;box-sizing:border-box;cursor:pointer;margin-bottom:8px}
    .btn-link{display:block;text-align:center;font-size:12px;color:#9AA3B2;text-decoration:underline;margin-top:6px}
    .box{background:#090B10;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:12px;margin:14px 0;font-size:12px;color:#D1D5DB}
    .mono{font-family:ui-monospace,monospace;word-break:break-all;color:#FDBA74;font-size:12px}
    .sub-mono{font-family:ui-monospace,monospace;word-break:break-all;color:#9AA3B2;font-size:11px;margin-top:4px}
    ol{margin:6px 0 0;padding-left:18px;color:#9AA3B2;line-height:1.55}
  </style>
</head>
<body>
  <main class="card">
    <span class="badge" id="os-badge">Détection automatique...</span>
    <h1>Installer ${serverLabel}</h1>
    <a class="btn" id="dl-btn" href="#">Télécharger &amp; Installer</a>
    <div class="box">
      <div style="font-weight:600;color:#F4F5F7;margin-bottom:4px">${isHttps ? 'Adresse HTTPS sécurisée du serveur' : 'Adresse locale (HTTP) du serveur'}</div>
      <div class="mono" id="srv-url">${escapeHtml(serverUrl)}</div>
      ${lanUrl && lanUrl !== serverUrl ? `<div class="sub-mono">Repli LAN : ${escapeHtml(lanUrl)}</div>` : ''}
      <ol id="os-steps"></ol>
    </div>
    <a class="btn-sec" id="open-app-btn" href="${safeDeepLinkHref}">Ouvrir PlayOn et lier automatiquement</a>
    <a class="btn-link" href="${safeWebHref}">Ou ouvrir directement dans le navigateur</a>
  </main>
  <script>
    (function(){
      var cfg = ${safeInitialData};
      var ua = navigator.userAgent || '';
      var isIpadDesktop = /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
      var platform = cfg.initialPlatform;
      if (isIpadDesktop) platform = 'apple-ios';
      else if (/\\b(aft|firetv|android tv|googletv|bravia|mibox|shield)\\b/i.test(ua)) platform = 'firestick';
      else if (/android/i.test(ua)) platform = 'android-apk';
      else if (/iphone|ipad|ipod/i.test(ua)) platform = 'apple-ios';
      else if (/macintosh|mac os x/i.test(ua)) platform = 'apple-macos';
      else if (/windows/i.test(ua)) platform = 'windows';

      var labels = {
        'android-apk': { name: 'Android Mobile (.APK)', steps: ['Autorisez l’installation depuis ce navigateur si Android le demande.', 'Ouvrez PlayOn : l’adresse du serveur se configure automatiquement (ou touchez « Ouvrir PlayOn » ci-dessous).'] },
        'firestick': { name: 'Fire TV / Android TV (.APK)', steps: ['Installez le fichier APK téléchargé.', 'Ouvrez PlayOn TV : la détection automatique du serveur se lancera sur le réseau.'] },
        'apple-ios': { name: 'iPhone / iPad (iOS)', steps: ['Ouvrez ce lien dans Safari puis touchez Autoriser.', 'Ouvrez Réglages → Profil téléchargé → Installer.', 'L’application iOS enregistrera automatiquement ce serveur.'] },
        'apple-macos': { name: 'Apple Mac (.DMG)', steps: ['Ouvrez le .dmg et glissez PlayOn dans Applications.', 'Ouvrez PlayOn : l’adresse du serveur est détectée automatiquement.'] },
        'windows': { name: 'Windows PC (.EXE)', steps: ['Exécutez le fichier .exe téléchargé.', 'PlayOn Player détecte automatiquement le serveur puis ouvre le compte du foyer.'] }
      };
      var info = labels[platform] || labels['windows'];
      document.getElementById('os-badge').textContent = info.name;
      var dlUrl = '/api/downloads/auto?platform=' + encodeURIComponent(platform) + '&server=' + encodeURIComponent(cfg.serverUrl);
      var btn = document.getElementById('dl-btn');
      btn.href = dlUrl;
      btn.addEventListener('click', function(){
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(cfg.deepLinkUrl).catch(function(){});
          }
        } catch (e) {}
      });
      var stepsEl = document.getElementById('os-steps');
      info.steps.forEach(function(s){ var li = document.createElement('li'); li.textContent = s; stepsEl.appendChild(li); });
      setTimeout(function(){ window.location.assign(dlUrl); }, 450);
    })();
  </script>
</body>
</html>`);
  });

  // Downloadable Windows, Apple macOS/iOS, Android APK, Firestick & Cast packages
  app.get('/api/downloads/:target', (req, res) => {
    const targetParam = String(req.params.target || '') as ClientTarget;
    const allowedTargets: ClientTarget[] = [
      'windows-server',
      'windows',
      'apple-macos',
      'apple-ios',
      'android-apk',
      'firestick',
      'google-cast',
      'docker-server',
    ];
    if (!allowedTargets.includes(targetParam)) {
      res.status(404).json({ error: 'Cible client inconnue.' });
      return;
    }
    const settings = readSettings();
    if (targetParam === 'docker-server') {
      const user = getAuthenticatedUser(req);
      if (hasAnyAdminConfigured(settings) && user?.role !== 'admin') {
        res.status(403).json({
          error: 'Configuration d’accès externe réservée exclusivement à l’administrateur.',
        });
        return;
      }
    }

    const lanUrls = getLanUrls(PORT);
    const lanUrl = lanUrls[0] || `http://localhost:${PORT}`;
    const localhostUrl = `http://localhost:${PORT}`;
    const endpointChoice = String(req.query.endpoint || 'lan');

    let primaryUrl = lanUrl;
    if (endpointChoice === 'localhost') {
      primaryUrl = localhostUrl;
    } else if (endpointChoice === 'external' && settings.externalUrl) {
      primaryUrl = settings.externalUrl;
    } else if (typeof req.query.origin === 'string' && req.query.origin.startsWith('http')) {
      primaryUrl = req.query.origin;
    }

    const pkg = buildClientPackage({
      target: targetParam,
      serverUrl: primaryUrl,
      lanUrl,
      externalUrl: settings.externalUrl,
      serverName: settings.serverName,
      hostFolders: readHostFolders(),
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
    res.setHeader('Content-Length', String(pkg.buffer.length));
    res.send(pkg.buffer);
  });

  let viteServer: { close: () => Promise<void> } | null = null;
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distDir = fs.existsSync(path.resolve(APP_ROOT, 'dist', 'index.html'))
      ? path.resolve(APP_ROOT, 'dist')
      : path.resolve(process.cwd(), 'dist');
    const srcAssetsDir = fs.existsSync(path.resolve(APP_ROOT, 'src', 'assets'))
      ? path.resolve(APP_ROOT, 'src', 'assets')
      : path.resolve(process.cwd(), 'src', 'assets');
    if (fs.existsSync(srcAssetsDir)) {
      app.use('/src/assets', express.static(srcAssetsDir));
    }
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath).toLowerCase();
          const isHashedBundle = filePath.includes(`${path.sep}assets${path.sep}`) && /\.[a-f0-9]{6,}\./i.test(base);
          if (isHashedBundle) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          }
        },
      })
    );
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  let discoveryUdpSocket: dgram.Socket | null = null;
  const startDiscoveryResponder = () => {
    const discoveryPort = Number(process.env.PLAYON_DISCOVERY_PORT || 3001);
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {
        try {
          sock.close();
        } catch {
          // Ignore UDP close error
        }
        if (discoveryUdpSocket === sock) discoveryUdpSocket = null;
      });
      sock.on('message', (msg, rinfo) => {
        const text = msg.toString('utf8').trim();
        if (!text.startsWith('PLAYON_DISCOVER')) return;
        try {
          const settings = readSettings();
          const lanUrls = getLanUrls(PORT);
          const lanUrl = lanUrls[0] || '';
          const externalUrl =
            (tunnelState.publicUrl && tunnelState.publicUrl.startsWith('https://')
              ? tunnelState.publicUrl
              : '') ||
            settings.externalUrl ||
            '';
          const preferredUrl =
            (externalUrl.startsWith('https://') ? externalUrl : '') ||
            externalUrl ||
            lanUrl ||
            `http://localhost:${PORT}`;
          const payload = Buffer.from(
            JSON.stringify({
              app: 'PlayOn',
              version: RELEASE_VERSION,
              serverName: settings.serverName || 'PlayOn',
              port: PORT,
              preferredUrl,
              externalUrl,
              lanUrl,
            }),
            'utf8'
          );
          sock.send(payload, 0, payload.length, rinfo.port, rinfo.address, () => {});
        } catch {
          // Ignore malformed discovery packet
        }
      });
      sock.bind(discoveryPort, '0.0.0.0', () => {
        try {
          sock.setBroadcast(true);
        } catch {
          // Ignore broadcast option failure
        }
      });
      discoveryUdpSocket = sock;
    } catch {
      // Ignore if UDP discovery port cannot be bound
    }
  };

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    closeHostFolderWatchers();
    if (discoveryUdpSocket) {
      try {
        discoveryUdpSocket.close();
      } catch {
        // Ignore UDP socket close error
      }
      discoveryUdpSocket = null;
    }
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 800);
    forceTimer.unref();

    Promise.resolve()
      .then(async () => {
        try {
          httpServer.closeAllConnections?.();
          await new Promise<void>((resolve) => {
            httpServer.close(() => resolve());
          });
        } catch {
          // Ignore HTTP close errors during shutdown
        }
        if (viteServer) {
          try {
            await viteServer.close();
          } catch {
            // Ignore Vite close errors during shutdown
          }
        }
      })
      .finally(() => {
        clearTimeout(forceTimer);
        console.log(`PlayOn server stopped (${signal})`);
        process.exit(0);
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  const onListening = () => {
    console.log(`PlayOn Windows Host Server active on http://0.0.0.0:${PORT}`);
    startDiscoveryResponder();
    void ensureRamHardwareProbe();
    void getWindowsDiskHardwareMapCached();
    refreshHostFolderWatchers();
    setTimeout(() => {
      void prewarmCoverThumbnails();
    }, 350);
    setTimeout(() => {
      syncProgressAndWatchlistWithCatalog(readCatalog());
      void runAutoHostSync('startup');
    }, 600);
    const bootSettings = readSettings();
    const usingFixedOtherMode =
      (bootSettings.externalMode === 'tailscale' ||
        bootSettings.externalMode === 'reverse_proxy' ||
        bootSettings.externalMode === 'wireguard') &&
      Boolean(bootSettings.externalUrl) &&
      !bootSettings.externalUrl.includes('trycloudflare.com');
    if (
      (process.env.PLAYON_AUTO_TUNNEL || process.env.LIBRESTREAM_AUTO_TUNNEL) === 'true' &&
      (!usingFixedOtherMode || Boolean(getEffectiveTunnelToken()))
    ) {
      startAutoTunnel().catch(() => {});
    }
  };

  const listenHost = process.platform === 'win32' ? undefined : '0.0.0.0';
  const startListening = () => {
    if (listenHost) {
      httpServer.listen(PORT, listenHost, onListening);
    } else {
      httpServer.listen(PORT, onListening);
    }
  };

  let bindRetries = 0;
  const maxBindRetries = 8;
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && bindRetries < maxBindRetries && !shuttingDown) {
      bindRetries += 1;
      console.warn(
        `Port ${PORT} busy (EADDRINUSE), retrying (${bindRetries}/${maxBindRetries})...`
      );
      setTimeout(() => {
        try {
          httpServer.close();
        } catch {
          // Ignore close error before retry
        }
        startListening();
      }, 400);
      return;
    }
    console.error(`PlayOn HTTP server error on port ${PORT}:`, err);
    process.exit(1);
  });

  startListening();
}

startServer().catch((err) => {
  console.error('Failed to start PlayOn server:', err);
  process.exit(1);
});
