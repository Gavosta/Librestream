import 'dotenv/config';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  buildCastReceiverHtml,
  buildClientPackage,
  buildReleaseManifest,
  RELEASE_VERSION,
} from './server/packages.ts';
import {
  AUDIO_EXTS,
  DEFAULT_TRANSCODE_SETTINGS,
  MEDIA_EXTS,
  VIDEO_EXTS,
  detectTranscodeCapabilities,
  needsBrowserTranscode,
  probeMediaFile,
  streamTranscodedMedia,
} from './server/transcoder.ts';
import type {
  AdminHistoryEntry,
  AdminPlayOnUserOverview,
  AuthState,
  CastSessionState,
  ClientTarget,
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
  TranscodeHardwareMode,
  TranscodeQuality,
  TranscodeSettings,
  TranscodeVideoCodec,
  TunnelStatus,
  UpdateAssetInfo,
  UpdateStatus,
  UserDeviceInfo,
  UserRole,
  WatchPartyState,
  WatchProgressEntry,
} from './src/types/media.ts';

const PORT = Number(process.env.PORT || 3000);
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
const TRAILERS_DIR = path.resolve(STORAGE_ROOT, 'trailers');
const CATALOG_PATH = path.resolve(STORAGE_ROOT, 'catalog.json');
const SETTINGS_PATH = path.resolve(STORAGE_ROOT, 'settings.json');
const FOLDERS_PATH = path.resolve(STORAGE_ROOT, 'host-folders.json');
const USERS_PATH = path.resolve(STORAGE_ROOT, 'users.json');
const FAMILY_PROFILES_PATH = path.resolve(STORAGE_ROOT, 'family-profiles.json');
const PROGRESS_PATH = path.resolve(STORAGE_ROOT, 'progress.json');
const INVITES_PATH = path.resolve(STORAGE_ROOT, 'host-invites.json');
const DEVICES_PATH = path.resolve(STORAGE_ROOT, 'user-devices.json');

fs.mkdirSync(SAMPLES_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(COVERS_DIR, { recursive: true });
fs.mkdirSync(TRAILERS_DIR, { recursive: true });

// If STORAGE_ROOT fell back to %LOCALAPPDATA%, seed bundled sample videos if missing
const bundledSamplesDir = path.resolve(APP_ROOT, 'media_storage', 'samples');
if (bundledSamplesDir !== SAMPLES_DIR && fs.existsSync(bundledSamplesDir)) {
  try {
    for (const file of fs.readdirSync(bundledSamplesDir)) {
      const srcFile = path.join(bundledSamplesDir, file);
      const destFile = path.join(SAMPLES_DIR, file);
      if (!fs.existsSync(destFile) && fs.statSync(srcFile).isFile()) {
        fs.copyFileSync(srcFile, destFile);
      }
    }
  } catch {
    // Ignore non-fatal sample copy failures
  }
}

const SESSION_SIGNING_KEY =
  process.env.PLAYON_SESSION_SECRET ||
  process.env.LIBRESTREAM_SESSION_SECRET ||
  crypto.randomBytes(32).toString('hex');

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
  serverName: 'PlayOn Windows Host',
  externalUrl: '',
  externalMode: 'none',
  tlsEnabled: false,
  transcode: { ...DEFAULT_TRANSCODE_SETTINGS },
  privacy: {
    zeroTelemetry: true,
    disableHistory: false,
    stripExifMetadata: true,
    pinEnabled: false,
    allowExternalAccess: true,
    requireAuthForMedia: false,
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
  const now = new Date().toISOString();
  return [
    {
      id: 'fjord-observatory',
      title: 'Observatoire du Fjord',
      subtitle: 'Chronique polaire en autonomie',
      description:
        'Un hiver à enregistrer les variations acoustiques et magnétiques au bord d’un fjord isolé, sans connexion réseau permanente.',
      category: 'Film',
      mediaKind: 'video',
      year: 2026,
      durationSec: 12,
      resolution: '1280×720',
      codec: 'H.264 / AAC',
      sizeBytes: safeStatSize(path.join(SAMPLES_DIR, 'fjord_observatory.mp4')),
      filename: 'fjord_observatory.mp4',
      posterUrl: '/src/assets/images/hero_cinema_backdrop_1796745821724.jpg',
      trailerUrl: '/api/stream/north-atlantic',
      createdAt: now,
      isSample: true,
      visibility: 'external',
    },
    {
      id: 'north-atlantic',
      title: 'Archipel Basaltique',
      subtitle: 'Saison 1 · Épisode 1 — Brume et falaises',
      description:
        'Premier épisode de la série documentaire sur les traversées côtières de l’Atlantique Nord.',
      category: 'Séries',
      mediaKind: 'video',
      seriesName: 'Chroniques Boréales',
      seasonNumber: 1,
      episodeNumber: 1,
      year: 2025,
      durationSec: 12,
      resolution: '1280×720',
      codec: 'H.264 / AAC',
      sizeBytes: safeStatSize(path.join(SAMPLES_DIR, 'north_atlantic.mp4')),
      filename: 'north_atlantic.mp4',
      posterUrl: '/src/assets/images/media_poster_archipelago_1796745821364.jpg',
      createdAt: now,
      isSample: true,
      visibility: 'external',
    },
    {
      id: 'atelier-luthier',
      title: 'Résonances du Jura',
      subtitle: 'Enregistrement acoustique · Master 24-bit',
      description:
        'Session acoustique et captation vidéo dans un atelier de lutherie jurassien, préservée sans compression cloud.',
      category: 'Musique',
      mediaKind: 'video',
      artistName: 'Ensemble Épicéa',
      year: 2025,
      durationSec: 12,
      resolution: '1280×720',
      codec: 'H.264 / AAC',
      sizeBytes: safeStatSize(path.join(SAMPLES_DIR, 'atelier_luthier.mp4')),
      filename: 'atelier_luthier.mp4',
      posterUrl: '/src/assets/images/media_poster_atelier_1796745822335.jpg',
      createdAt: now,
      isSample: true,
      visibility: 'external',
    },
    {
      id: 'deep-cosmos',
      title: 'Poussières d’Étoiles',
      subtitle: 'Imagerie astronomique libre',
      description:
        'Séquence d’observation des piliers moléculaires et nuages interstellaires capturée par télescopes communautaires.',
      category: 'Documentaire',
      mediaKind: 'video',
      year: 2026,
      durationSec: 12,
      resolution: '1280×720',
      codec: 'H.264 / AAC',
      sizeBytes: safeStatSize(path.join(SAMPLES_DIR, 'deep_cosmos.mp4')),
      filename: 'deep_cosmos.mp4',
      posterUrl: '/src/assets/images/media_poster_cosmos_1796745822068.jpg',
      createdAt: now,
      isSample: true,
      visibility: 'external',
    },
    {
      id: 'nocturne-tram',
      title: 'Terminus Pluie',
      subtitle: 'Saison 1 · Épisode 2 — Étude nocturne',
      description:
        'Lumières au sodium, pavés mouillés et passages de tramways tardifs dans une station brutaliste.',
      category: 'Séries',
      mediaKind: 'video',
      seriesName: 'Architectures Silencieuses',
      seasonNumber: 1,
      episodeNumber: 2,
      year: 2024,
      durationSec: 12,
      resolution: '1280×720',
      codec: 'H.264 / AAC',
      sizeBytes: safeStatSize(path.join(SAMPLES_DIR, 'nocturne_tram.mp4')),
      filename: 'nocturne_tram.mp4',
      posterUrl: '/src/assets/images/media_poster_urban_1796745822437.jpg',
      createdAt: now,
      isSample: true,
      visibility: 'lan',
    },
  ];
}

function readCatalog(): MediaItem[] {
  try {
    if (!fs.existsSync(CATALOG_PATH)) {
      const seeded = buildInitialCatalog();
      fs.writeFileSync(CATALOG_PATH, JSON.stringify(seeded, null, 2), 'utf8');
      return seeded;
    }
    const raw = fs.readFileSync(CATALOG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as MediaItem[];
    if (!Array.isArray(parsed)) return buildInitialCatalog();
    return parsed.map((item) => ({
      ...item,
      mediaKind: item.mediaKind || 'video',
    }));
  } catch {
    return buildInitialCatalog();
  }
}

function writeCatalog(items: MediaItem[]): void {
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(items, null, 2), 'utf8');
}

function readHostFolders(): HostFolderEntry[] {
  try {
    if (!fs.existsSync(FOLDERS_PATH)) {
      const initial: HostFolderEntry[] = [
        {
          id: 'win-samples',
          label: 'Médiathèque Locale Intégrée',
          path: SAMPLES_DIR,
          defaultCategory: 'Film',
          visibility: 'external',
          addedAt: new Date().toISOString(),
          lastScanCount: 5,
          existsOnHost: fs.existsSync(SAMPLES_DIR),
        },
        {
          id: 'win-films-preset',
          label: 'Dossier Windows Films (Profil)',
          path: 'D:\\Media\\Films',
          defaultCategory: 'Film',
          visibility: 'external',
          addedAt: new Date().toISOString(),
          lastScanCount: 0,
          existsOnHost: fs.existsSync('D:\\Media\\Films'),
        },
      ];
      fs.writeFileSync(FOLDERS_PATH, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const parsed = JSON.parse(fs.readFileSync(FOLDERS_PATH, 'utf8')) as HostFolderEntry[];
    return Array.isArray(parsed)
      ? parsed.map((entry) => ({
          ...entry,
          existsOnHost: fs.existsSync(entry.path),
        }))
      : [];
  } catch {
    return [];
  }
}

function writeHostFolders(folders: HostFolderEntry[]): void {
  fs.writeFileSync(FOLDERS_PATH, JSON.stringify(folders, null, 2), 'utf8');
}

function readSettings(): StoredSettings {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      const seeded: StoredSettings = {
        ...structuredClone(DEFAULT_SETTINGS),
        serverInstanceId: `srv-${crypto.randomBytes(6).toString('hex')}`,
      };
      fs.writeFileSync(SETTINGS_PATH, JSON.stringify(seeded, null, 2), 'utf8');
      return seeded;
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
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
}

function readUsers(): StoredUser[] {
  try {
    if (!fs.existsSync(USERS_PATH)) {
      fs.writeFileSync(USERS_PATH, '[]', 'utf8');
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(USERS_PATH, 'utf8')) as StoredUser[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]): void {
  fs.writeFileSync(USERS_PATH, JSON.stringify(users, null, 2), 'utf8');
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
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd)
    ? fwd[0]
    : typeof fwd === 'string'
      ? fwd.split(',')[0]
      : req.ip || req.socket.remoteAddress || '';
  return raw.replace(/^::ffff:/, '').trim().slice(0, 64) || 'local';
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
  exp: number;
}

function createUserToken(user: { id: string; role: UserRole; username: string }): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      role: user.role,
      username: user.username,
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
function createMediaStreamTicket(mediaId: string, userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      mid: mediaId,
      sub: userId,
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

function verifyMediaStreamTicket(ticket: string | undefined, mediaId: string): TokenClaims | null {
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
    ) as { mid?: string; sub?: string; exp?: number };
    if (decoded.mid !== mediaId || !decoded.sub || !decoded.exp || decoded.exp <= Date.now()) {
      return null;
    }
    const users = readUsers();
    const user = users.find((u) => u.id === decoded.sub && u.status === 'active');
    if (!user) return null;
    return {
      sub: user.id,
      role: user.role,
      username: user.username,
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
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
  const found = users.find((u) => u.id === claims.sub && u.status === 'active');
  return found ? toPublicUser(found) : null;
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
  const settings = readSettings();
  const adminConfigured = hasAnyAdminConfigured(settings);
  if (!adminConfigured) {
    // Before first admin is claimed, localhost first-run setup remains usable
    next();
    return;
  }
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Connexion administrateur requise.' });
    return;
  }
  if (user.role !== 'admin') {
    res.status(403).json({ error: 'Action réservée à l’hôte administrateur.' });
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

function resolveMediaFilePath(item: MediaItem, folders: HostFolderEntry[]): string | null {
  if (item.sourcePath) {
    const resolvedSource = path.resolve(item.sourcePath);
    const inRegisteredFolder = folders.some((folder) => {
      const folderBase = path.resolve(folder.path);
      return resolvedSource.startsWith(folderBase + path.sep);
    });
    if (inRegisteredFolder && fs.existsSync(resolvedSource)) {
      return resolvedSource;
    }
    return null;
  }

  if (!/^[a-zA-Z0-9_.-]+$/.test(item.filename)) {
    return null;
  }
  const baseDir = item.isSample ? SAMPLES_DIR : UPLOADS_DIR;
  const resolved = path.resolve(baseDir, item.filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

function getLanUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const urls: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return urls;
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
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.ogv': 'video/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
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

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store');

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const requestedEnd = match[2] ? Number(match[2]) : fileSize - 1;
    const end = Math.min(requestedEnd, fileSize - 1);

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } else {
    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    const stream = fs.createReadStream(filePath);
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

function startAutoTunnel(customToken?: string): Promise<TunnelStatus> {
  return new Promise((resolve) => {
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
            void startAutoTunnel(customToken);
          }
        });
      } else {
        tunnelState.lastError =
          'cloudflared non détecté dans cet environnement. Sur Windows, PlayOn-Host-Admin.exe / Start-PlayOn-Server.bat l’installe et le démarre automatiquement sans Tailscale ni WireGuard.';
      }
      resolve({ ...tunnelState });
      return;
    }

    const rawToken = (
      customToken ||
      process.env.PLAYON_TUNNEL_TOKEN ||
      process.env.LIBRESTREAM_TUNNEL_TOKEN ||
      ''
    ).trim();
    const validToken = /^[A-Za-z0-9_=-]{20,512}$/.test(rawToken) ? rawToken : '';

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
  tunnelState.publicUrl = '';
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
  state: WatchPartyState;
  subscribers: Set<Response>;
}
const watchParties = new Map<string, WatchPartyRecord>();

function generateRoomCode(): string {
  return `LS-${crypto.randomInt(1000, 9999)}`;
}

function broadcastWatchParty(record: WatchPartyRecord): void {
  const payload = `data: ${JSON.stringify(record.state)}\n\n`;
  for (const res of record.subscribers) {
    res.write(payload);
  }
}

let activeStreamsCount = 0;

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, zeroTelemetry: true, hostOs: detectHostOs() });
  });

  // --- Authentication & Self-Service User Accounts ---
  app.get('/api/auth/me', (req, res) => {
    const settings = readSettings();
    const users = readUsers();
    const hasAdmin = users.some((u) => u.role === 'admin' && u.status === 'active');
    const user = getAuthenticatedUser(req);
    const payload: AuthState = {
      hasAdmin,
      requireAuthForMedia: settings.privacy.requireAuthForMedia,
      allowSelfRegistration: settings.privacy.allowSelfRegistration,
      requireInviteCode: settings.privacy.requireInviteCode,
      serverInstanceId: settings.serverInstanceId,
      user,
    };
    res.json(payload);
  });

  // One-time Admin bootstrap claim (atomically locks once an admin exists)
  app.post('/api/auth/claim-admin', (req, res) => {
    const users = readUsers();
    if (users.some((u) => u.role === 'admin')) {
      res.status(409).json({ error: 'Un compte administrateur existe déjà sur ce serveur.' });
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

    const { salt, hash } = hashSecret(password);
    const adminUser: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'admin',
      status: 'active',
      approvalStatus: 'approved',
      approvedByHost: true,
      salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    };

    users.push(adminUser);
    writeUsers(users);
    upsertUserDevice(req, adminUser.id);

    // Enable auth gate automatically so external visitors sign up / log in
    const settings = readSettings();
    settings.privacy.requireAuthForMedia = true;
    settings.privacy.allowSelfRegistration = true;
    writeSettings(settings);

    const token = createUserToken(adminUser);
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

    upsertUserDevice(req, user.id, {
      deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined,
      deviceName: typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined,
      deviceType: req.body?.deviceType,
    });

    const token = createUserToken(user);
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
      users[uIdx] = {
        ...users[uIdx],
        approvalStatus: 'approved',
        approvedByHost: true,
        inviteCode: updatedInvite.code,
        inviteCodeId: updatedInvite.id,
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

    const invite: HostInviteCode = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      code: generateUniqueServerInviteCode(invites),
      serverInstanceId: settings.serverInstanceId,
      serverName: settings.serverName,
      label: label || 'Invité foyer',
      status: 'pending_use',
      createdAt: new Date().toISOString(),
      expiresAt,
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

      for (const [bucketKey, entriesMap] of Object.entries(progressStore)) {
        if (!bucketKey.startsWith(bucketPrefix)) continue;
        const profId = bucketKey.slice(bucketPrefix.length) || 'default';
        const prof = profileLookup.get(profId);
        for (const [mediaId, entry] of Object.entries(entriesMap || {})) {
          if (!entry || entry.positionSec < 1) continue;
          const enriched = enrichProgressEntry(entry, catalogMap.get(mediaId));
          history.push({
            profileId: profId,
            profileName: prof?.name || u.displayName,
            profileUsername: prof?.username || prof?.linkedUsername || u.username,
            entry: enriched,
          });
        }
      }
      history.sort((a, b) => (b.entry.updatedAt || 0) - (a.entry.updatedAt || 0));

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
        history: history.slice(0, 50),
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
    if (target.role === 'admin' && req.body?.status === 'suspended') {
      res.status(400).json({ error: 'Impossible de suspendre le compte administrateur.' });
      return;
    }
    if (req.body?.status === 'active' || req.body?.status === 'suspended') {
      users[idx] = { ...target, status: req.body.status };
      writeUsers(users);
    }
    res.json({ user: toPublicUser(users[idx]) });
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
    for (const [key, session] of livePlaybackSessions.entries()) {
      if (session.userId === id) livePlaybackSessions.delete(key);
    }
    res.json({ deletedId: id });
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

    const { salt, hash } = hashSecret(password);
    const member: StoredUser = {
      id: `usr-${crypto.randomUUID()}`,
      username,
      displayName,
      role: 'viewer',
      status: 'active',
      salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
    };
    users.push(member);
    writeUsers(users);

    // Also add to household family profiles so they appear in the family space
    const caller = getAuthenticatedUser(req);
    const ownerUserId = caller?.id || 'household';
    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const pinData = rawPin && rawPin.length >= 4 && rawPin.length <= 12 ? hashSecret(rawPin) : null;
    const profiles = readFamilyProfiles();
    const newProfile: StoredFamilyProfile = {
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
      createdAt: new Date().toISOString(),
    };
    profiles.push(newProfile);
    writeFamilyProfiles(profiles);

    res.status(201).json({ user: toPublicUser(member), profile: toPublicFamilyProfile(newProfile) });
  });

  // Family Profiles Space (self-service profiles, household members, optional NIP per profile)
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

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const createAccount = Boolean(req.body?.createAccount) && Boolean(password);
    if (createAccount) {
      const canCreateUser =
        settings.privacy.allowSelfRegistration || !hasAnyAdminConfigured(settings) || user?.role === 'admin';
      if (!canCreateUser) {
        res.status(403).json({ error: 'La création de compte distant libre est désactivée par l’hôte.' });
        return;
      }
      if (!rawUsername) {
        res.status(400).json({ error: 'Choisissez un nom d’utilisateur pour l’accès distant.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Mot de passe requis (minimum 6 caractères).' });
        return;
      }
    }

    const avatarColor =
      typeof req.body?.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.avatarColor)
        ? req.body.avatarColor
        : '#38BDF8';
    const isKids = Boolean(req.body?.isKids);

    const all = readFamilyProfiles();
    const mine = all.filter((p) => p.ownerUserId === ownerUserId);
    if (rawUsername && mine.some((p) => (p.username || p.linkedUsername) === rawUsername)) {
      res.status(409).json({ error: 'Ce nom d’utilisateur existe déjà dans ce foyer.' });
      return;
    }

    let linkedUsername: string | undefined;
    if (createAccount && rawUsername) {
      const users = readUsers();
      if (users.some((u) => u.username === rawUsername)) {
        res.status(409).json({ error: 'Cet identifiant de connexion est déjà utilisé.' });
        return;
      }
      const { salt, hash } = hashSecret(password);
      users.push({
        id: `usr-${crypto.randomUUID()}`,
        username: rawUsername,
        displayName: name,
        role: 'viewer',
        status: 'active',
        salt,
        passwordHash: hash,
        createdAt: new Date().toISOString(),
      });
      writeUsers(users);
      linkedUsername = rawUsername;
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
      createdAt: new Date().toISOString(),
    };
    all.push(profile);
    writeFamilyProfiles(all);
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

    const ownerUserId = user?.id || 'household';
    const all = readFamilyProfiles();
    const idx = all.findIndex((p) => p.ownerUserId === ownerUserId && p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }

    const current = all[idx];
    if (current.pinHash && current.pinSalt && user?.role !== 'admin') {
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

    all[idx] = {
      ...current,
      name: nextName,
      username: nextUsername,
      avatarColor: nextColor,
      isKids: nextKids,
      hasPin: Boolean(pinHash),
      pinSalt,
      pinHash,
    };
    writeFamilyProfiles(all);
    res.json({ profile: toPublicFamilyProfile(all[idx]) });
  });

  app.delete('/api/family/profiles/:id', (req, res) => {
    const id = String(req.params.id || '');
    const user = getAuthenticatedUser(req);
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
    if (target.pinHash && target.pinSalt && user?.role !== 'admin') {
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
    const next = all.filter((p) => !(p.ownerUserId === ownerUserId && p.id === id));
    writeFamilyProfiles(next);
    res.json({ deletedId: id });
  });

  // Cross-device Watch Progress & Rich Listening History
  app.get('/api/progress', (req, res) => {
    const user = getAuthenticatedUser(req);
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
    for (const [mediaId, entry] of Object.entries(rawBucket)) {
      enrichedBucket[mediaId] = enrichProgressEntry(entry, catalogMap.get(mediaId));
    }
    res.json({ progress: enrichedBucket });
  });

  app.post('/api/progress', (req, res) => {
    const settings = readSettings();
    if (settings.privacy.disableHistory) {
      res.json({ saved: false });
      return;
    }
    const user = getAuthenticatedUser(req);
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

    const mediaItem = readCatalog().find((m) => m.id === mediaId);
    const bucketKey = `${ownerUserId}:${profileId}`;
    const store = readProgressStore();
    if (!store[bucketKey]) store[bucketKey] = {};
    const baseEntry: WatchProgressEntry = {
      mediaId,
      positionSec: Math.max(0, Math.floor(positionSec)),
      durationSec: Math.max(0, Math.floor(Number.isFinite(durationSec) ? durationSec : 0)),
      updatedAt: Date.now(),
    };
    store[bucketKey][mediaId] = enrichProgressEntry(baseEntry, mediaItem);
    writeProgressStore(store);
    res.json({ saved: true, entry: store[bucketKey][mediaId] });
  });

  app.delete('/api/progress', (req, res) => {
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

  // --- Media Catalog & Short-lived Stream Tickets ---
  app.get('/api/media', requireMediaViewer, (req, res) => {
    const user = getAuthenticatedUser(req);
    const settings = readSettings();
    const catalog = readCatalog();

    // If auth gate is active and caller is a viewer (not admin), filter out localhost-only media
    const visible =
      settings.privacy.requireAuthForMedia && user?.role !== 'admin'
        ? catalog.filter((item) => item.visibility !== 'localhost')
        : catalog;

    res.json({ items: visible });
  });

  app.post('/api/media/:id/stream-ticket', requireMediaViewer, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const user = getAuthenticatedUser(req);
    if (!user) {
      res.json({ ticket: '' });
      return;
    }
    const mediaItem = readCatalog().find((m) => m.id === id);
    upsertUserDevice(req, user.id, {
      lastMediaTitle: mediaItem?.title,
    });
    const ticket = createMediaStreamTicket(id, user.id);
    res.json({ ticket });
  });

  // Upload media (Admin only once configured)
  app.post(
    '/api/media/upload',
    requireAdmin,
    express.raw({
      type: ['video/*', 'audio/*', 'application/octet-stream'],
      limit: '250mb',
    }),
    (req, res) => {
      try {
        const body = req.body as Buffer;
        if (!Buffer.isBuffer(body) || body.length === 0) {
          res.status(400).json({ error: 'Fichier média vide ou manquant.' });
          return;
        }

        const rawTitle = decodeURIComponent(
          String(req.headers['x-media-title'] || 'Média personnel')
        )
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

        const rawDesc = decodeURIComponent(
          String(req.headers['x-media-description'] || '')
        )
          .replace(/[\r\n<>]/g, ' ')
          .trim()
          .slice(0, 400);

        const rawSeries = decodeURIComponent(String(req.headers['x-media-series'] || ''))
          .replace(/[\r\n<>]/g, '')
          .trim()
          .slice(0, 80);

        const rawYear = Number(req.headers['x-media-year'] || new Date().getFullYear());
        const year =
          Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 2100
            ? Math.round(rawYear)
            : new Date().getFullYear();

        const id = `media-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        const safeDiskName = `${id}${ext}`;
        const destPath = path.resolve(UPLOADS_DIR, safeDiskName);
        if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
          res.status(400).json({ error: 'Chemin de destination invalide.' });
          return;
        }

        fs.writeFileSync(destPath, body);
        const probed = probeMediaFile(destPath);

        const newItem: MediaItem = {
          id,
          title: rawTitle || path.basename(rawFilename, ext),
          subtitle: rawSeries
            ? `${rawSeries} · Import local`
            : `Source locale · ${ext.replace('.', '').toUpperCase()}`,
          description:
            rawDesc ||
            'Média hébergé localement sur votre serveur PlayOn sans indexation externe.',
          category,
          mediaKind,
          seriesName: rawSeries || undefined,
          year,
          durationSec: probed?.durationSec || 0,
          resolution:
            probed?.resolution || (mediaKind === 'audio' ? 'Audio HQ' : 'Source locale'),
          codec: probed?.codec || ext.replace('.', '').toUpperCase(),
          videoCodec: probed?.videoCodec,
          audioCodec: probed?.audioCodec,
          container: probed?.container || ext.replace('.', '').toUpperCase(),
          width: probed?.width,
          height: probed?.height,
          bitrateKbps: probed?.bitrateKbps,
          isLosslessAudio: probed?.isLosslessAudio,
          sizeBytes: body.length,
          filename: safeDiskName,
          posterUrl: '',
          createdAt: new Date().toISOString(),
          isSample: false,
          visibility,
        };

        const catalog = readCatalog();
        catalog.unshift(newItem);
        writeCatalog(catalog);

        res.status(201).json({ item: newItem });
      } catch (err) {
        console.error('Upload error:', err);
        res.status(500).json({ error: 'Erreur lors de l’enregistrement du média.' });
      }
    }
  );

  // Non-destructive Metadata Overlay Edit (Admin only)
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
    const body = req.body || {};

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

    const updated: MediaItem = {
      ...current,
      title: nextTitle,
      subtitle: nextSubtitle,
      description: nextDescription,
      category: nextCategory,
      year: nextYear,
      visibility: nextVisibility,
      seriesName:
        typeof body.seriesName === 'string' ? body.seriesName.trim().slice(0, 80) || undefined : current.seriesName,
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
      trailerMediaId: nextTrailerMediaId || undefined,
      trailerUrl: nextTrailerUrl,
    };

    catalog[index] = updated;
    writeCatalog(catalog);
    res.json({ item: updated });
  });

  // Upload custom Cover Art (Admin only)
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

      fs.writeFileSync(destPath, body);
      catalog[index] = {
        ...catalog[index],
        posterUrl: `/api/covers/${safeCoverName}`,
      };
      writeCatalog(catalog);
      res.json({ item: catalog[index] });
    }
  );

  app.get('/api/covers/:filename', (req, res) => {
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
    res.sendFile(resolved);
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

  // Delete media from catalog (Admin only)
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

    if (!target.sourcePath) {
      const folders = readHostFolders();
      const filePath = resolveMediaFilePath(target, folders);
      if (filePath && filePath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    writeCatalog(catalog.filter((item) => item.id !== id));
    res.json({ deletedId: id });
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
      body.preferredAudioCodec === 'auto' ||
      body.preferredAudioCodec === 'aac' ||
      body.preferredAudioCodec === 'ac3' ||
      body.preferredAudioCodec === 'lossless' ||
      body.preferredAudioCodec === 'opus'
    ) {
      settings.transcode.preferredAudioCodec = body.preferredAudioCodec;
    }
    if (
      body.maxQuality === 'original' ||
      body.maxQuality === '4k' ||
      body.maxQuality === '2k' ||
      body.maxQuality === '1080p' ||
      body.maxQuality === '720p'
    ) {
      settings.transcode.maxQuality = body.maxQuality;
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

  // HTTP 206 Range Streaming + Real-Time CPU/GPU Transcoding endpoint
  app.get('/api/stream/:id', (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).send('Invalid media ID');
      return;
    }

    const settings = readSettings();
    let caller: PublicUser | null = getAuthenticatedUser(req);
    if (settings.privacy.requireAuthForMedia && !caller) {
      const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
      const ticketClaims = verifyMediaStreamTicket(ticket, id);
      if (!ticketClaims) {
        res.status(401).send('Authentication required');
        return;
      }
      caller = {
        id: ticketClaims.sub,
        username: ticketClaims.username,
        displayName: ticketClaims.username,
        role: ticketClaims.role,
        status: 'active',
        createdAt: '',
      };
    }

    const catalog = readCatalog();
    const item = catalog.find((entry) => entry.id === id);
    if (!item) {
      res.status(404).send('Media not found');
      return;
    }
    if (
      settings.privacy.requireAuthForMedia &&
      item.visibility === 'localhost' &&
      caller?.role !== 'admin'
    ) {
      res.status(403).send('Forbidden');
      return;
    }

    const folders = readHostFolders();
    const filePath = resolveMediaFilePath(item, folders);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).send('Media file missing');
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

    const requestedQuality = (
      typeof req.query.quality === 'string' ? req.query.quality : 'original'
    ) as TranscodeQuality;
    const requestedVideoCodec = (
      typeof req.query.vcodec === 'string'
        ? req.query.vcodec
        : settings.transcode.preferredVideoCodec
    ) as TranscodeVideoCodec;
    const requestedAudioCodec = (
      typeof req.query.acodec === 'string'
        ? req.query.acodec
        : settings.transcode.preferredAudioCodec
    ) as TranscodeAudioCodec;
    const requestedHw = (
      typeof req.query.hw === 'string' ? req.query.hw : settings.transcode.hardwareMode
    ) as TranscodeHardwareMode;
    const startSec =
      typeof req.query.t === 'string' && Number.isFinite(Number(req.query.t))
        ? Math.max(0, Number(req.query.t))
        : 0;
    const forceDirect = req.query.direct === '1' || req.query.download === '1';

    const autoTranscodeNeeded =
      !forceDirect &&
      requestedQuality === 'original' &&
      settings.transcode.enableAutoTranscodeForIncompatible &&
      needsBrowserTranscode(filePath, item.videoCodec, item.audioCodec);

    const shouldTranscode =
      !forceDirect &&
      (requestedQuality !== 'original' ||
        requestedVideoCodec !== 'auto' ||
        requestedAudioCodec !== 'auto' ||
        autoTranscodeNeeded);

    if (shouldTranscode) {
      const effectiveQuality: TranscodeQuality =
        requestedQuality === 'original' && autoTranscodeNeeded
          ? item.mediaKind === 'audio'
            ? 'audio-aac'
            : '1080p'
          : requestedQuality;

      const started = streamTranscodedMedia(
        {
          filePath,
          mediaKind: item.mediaKind,
          quality: effectiveQuality,
          videoCodec: requestedVideoCodec,
          audioCodec: requestedAudioCodec,
          hardwareMode: requestedHw,
          startSec,
        },
        req,
        res,
        release
      );
      if (started) return;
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

  app.post('/api/host/folders', requireAdmin, (req, res) => {
    const body = req.body || {};
    const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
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
    const newFolder: HostFolderEntry = {
      id: `folder-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      path: rawPath,
      label,
      defaultCategory,
      visibility,
      addedAt: new Date().toISOString(),
      lastScanCount: 0,
      existsOnHost: fs.existsSync(rawPath),
    };
    folders.push(newFolder);
    writeHostFolders(folders);
    res.status(201).json({ folder: newFolder });
  });

  app.post('/api/host/folders/:id/scan', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    const idx = folders.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Dossier non enregistré.' });
      return;
    }

    const folder = folders[idx];
    const resolvedDir = path.resolve(folder.path);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      res.status(400).json({
        error:
          'Ce chemin Windows n’est pas présent sur la machine d’exécution actuelle. Il reste enregistré dans votre profil Windows Host.',
      });
      return;
    }

    const catalog = readCatalog();
    const existingSourcePaths = new Set(
      catalog.map((c) => c.sourcePath).filter((p): p is string => Boolean(p))
    );
    const existingSampleFiles = new Set(
      catalog.filter((c) => c.isSample).map((c) => path.join(SAMPLES_DIR, c.filename))
    );

    const addedItems: MediaItem[] = [];
    const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!MEDIA_EXTS.has(ext)) continue;

      const fullFilePath = path.resolve(resolvedDir, entry.name);
      if (!fullFilePath.startsWith(resolvedDir + path.sep)) continue;
      if (existingSourcePaths.has(fullFilePath) || existingSampleFiles.has(fullFilePath)) {
        continue;
      }

      const mediaKind: MediaKind = AUDIO_EXTS.has(ext) ? 'audio' : 'video';
      const stat = fs.statSync(fullFilePath);
      const probed = probeMediaFile(fullFilePath);
      const item: MediaItem = {
        id: `host-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
        title: path.basename(entry.name, ext).replace(/[_-]+/g, ' '),
        subtitle: `${folder.label} · Fichier source intact`,
        description: `Indexé non-destructivement depuis ${folder.path}. Le fichier original n’est ni déplacé ni modifié.`,
        category: mediaKind === 'audio' ? 'Musique' : folder.defaultCategory,
        mediaKind,
        year: new Date(stat.mtimeMs).getFullYear(),
        durationSec: probed?.durationSec || 0,
        resolution:
          probed?.resolution || (mediaKind === 'audio' ? 'Audio hôte' : 'Flux hôte'),
        codec: probed?.codec || ext.replace('.', '').toUpperCase(),
        videoCodec: probed?.videoCodec,
        audioCodec: probed?.audioCodec,
        container: probed?.container || ext.replace('.', '').toUpperCase(),
        width: probed?.width,
        height: probed?.height,
        bitrateKbps: probed?.bitrateKbps,
        isLosslessAudio: probed?.isLosslessAudio,
        sizeBytes: stat.size,
        filename: entry.name,
        sourcePath: fullFilePath,
        posterUrl: '',
        createdAt: new Date().toISOString(),
        isSample: false,
        visibility: folder.visibility,
      };
      addedItems.push(item);
      catalog.unshift(item);
    }

    if (addedItems.length > 0) {
      writeCatalog(catalog);
    }

    folders[idx] = {
      ...folder,
      lastScanCount: addedItems.length,
      existsOnHost: true,
    };
    writeHostFolders(folders);

    res.json({ addedCount: addedItems.length, items: addedItems, folder: folders[idx] });
  });

  app.delete('/api/host/folders/:id', requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const folders = readHostFolders();
    writeHostFolders(folders.filter((f) => f.id !== id));
    res.json({ deletedId: id });
  });

  // Automatic External HTTPS Tunnel (cloudflared)
  app.get('/api/tunnel/status', (_req, res) => {
    tunnelState.installed = Boolean(findCloudflaredBinary());
    res.json({ ...tunnelState });
  });

  app.post('/api/tunnel/start', requireAdmin, async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : undefined;
    const status = await startAutoTunnel(token);
    res.json(status);
  });

  app.post('/api/tunnel/stop', requireAdmin, (_req, res) => {
    const status = stopAutoTunnel();
    res.json(status);
  });

  // Network discovery & external configuration
  app.get('/api/network', (_req, res) => {
    const settings = readSettings();
    const status: NetworkStatus = {
      localhostUrl: `http://localhost:${PORT}`,
      lanUrls: getLanUrls(PORT),
      port: PORT,
      externalUrl: settings.externalUrl,
      externalMode: settings.externalMode,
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
    const body = req.body || {};
    const userName =
      typeof body.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 32)
        : 'Hôte';
    const mediaId = typeof body.mediaId === 'string' ? body.mediaId : null;
    const roomCode = generateRoomCode();
    const participantId = crypto.randomUUID();

    const record: WatchPartyRecord = {
      state: {
        roomCode,
        mediaId,
        status: 'paused',
        positionSec: 0,
        playbackRate: 1,
        updatedBy: userName,
        updatedAt: Date.now(),
        participants: [{ id: participantId, name: userName, joinedAt: Date.now() }],
        messages: [],
      },
      subscribers: new Set(),
    };
    watchParties.set(roomCode, record);
    res.status(201).json({ state: record.state, participantId });
  });

  app.post('/api/watch-party/join', (req, res) => {
    const body = req.body || {};
    const roomCode = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable. Vérifiez le code.' });
      return;
    }
    const userName =
      typeof body.userName === 'string' && body.userName.trim()
        ? body.userName.trim().slice(0, 32)
        : `Invité-${crypto.randomInt(10, 99)}`;
    const participantId = crypto.randomUUID();

    record.state.participants.push({
      id: participantId,
      name: userName,
      joinedAt: Date.now(),
    });
    record.state.updatedAt = Date.now();
    broadcastWatchParty(record);
    res.json({ state: record.state, participantId });
  });

  app.get('/api/watch-party/events/:roomCode', (req, res) => {
    const roomCode = String(req.params.roomCode || '').trim().toUpperCase();
    const participantId =
      typeof req.query.participantId === 'string' ? req.query.participantId : '';
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).end();
      return;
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
    });
  });

  app.post('/api/watch-party/sync', (req, res) => {
    const body = req.body || {};
    const roomCode = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
    const record = watchParties.get(roomCode);
    if (!record) {
      res.status(404).json({ error: 'Salon introuvable.' });
      return;
    }

    if (typeof body.mediaId === 'string') {
      record.state.mediaId = body.mediaId;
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
    broadcastWatchParty(record);
    res.json(record.state);
  });

  app.post('/api/watch-party/chat', (req, res) => {
    const body = req.body || {};
    const roomCode = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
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

  // Live Google Cast CAF v3 Receiver hosted directly on the PlayOn server
  app.get('/cast-receiver.html', (_req, res) => {
    const settings = readSettings();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buildCastReceiverHtml(settings.serverName));
  });

  // GitHub Release Auto-Update Checker (runs on app open)
  let cachedUpdateCheck: { status: UpdateStatus; fetchedAt: number } | null = null;

  app.get('/api/updates/check', async (req, res) => {
    const force = req.query.force === '1';
    const customRepo = (
      process.env.PLAYON_GITHUB_REPO ||
      process.env.LIBRESTREAM_GITHUB_REPO ||
      ''
    ).trim();
    const githubRepo = customRepo || 'Gavosta/PlayOn';
    const nowMs = Date.now();

    if (!force && cachedUpdateCheck && nowMs - cachedUpdateCheck.fetchedAt < 10 * 60 * 1000) {
      res.json(cachedUpdateCheck.status);
      return;
    }

    const fallbackStatus: UpdateStatus = {
      currentVersion: RELEASE_VERSION,
      latestVersion: RELEASE_VERSION,
      hasUpdate: false,
      releaseName: `PlayOn v${RELEASE_VERSION}`,
      releaseNotes:
        'Version à jour. Toutes les applications (Host Admin, Player Windows, Android APK, Fire TV) sont synchronisées.',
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
        const timer = setTimeout(() => controller.abort(), 3500);
        try {
          return await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
            signal: controller.signal,
            headers: {
              Accept: 'application/vnd.github+json',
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
        cachedUpdateCheck = { status: fallbackStatus, fetchedAt: nowMs };
        res.json(fallbackStatus);
        return;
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
        if (/android-mobile\.apk$/i.test(name)) return brandBonus + 3;
        if (/firestick-tv\.apk$/i.test(name)) return brandBonus + 4;
        if (/\.exe$/i.test(name)) return brandBonus + 5;
        if (/\.apk$/i.test(name)) return brandBonus + 6;
        return brandBonus + 7;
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
      res.json(nextStatus);
    } catch {
      cachedUpdateCheck = { status: fallbackStatus, fetchedAt: nowMs };
      res.json(fallbackStatus);
    }
  });

  // Versioned Release Manifest with SHA-256 checksums for every platform
  app.get('/api/releases', (req, res) => {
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

    const releases = buildReleaseManifest({
      serverUrl: primaryUrl,
      lanUrl,
      externalUrl: settings.externalUrl,
      serverName: settings.serverName,
      hostFolders: readHostFolders(),
    });

    res.json({
      version: RELEASE_VERSION,
      releases,
    });
  });

  // Downloadable Windows Host, Windows Client, Android APK, Firestick & Cast packages
  app.get('/api/downloads/:target', (req, res) => {
    const targetParam = String(req.params.target || '') as ClientTarget;
    const allowedTargets: ClientTarget[] = [
      'windows-server',
      'windows',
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
    res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
    res.setHeader('Content-Length', String(pkg.buffer.length));
    res.send(pkg.buffer);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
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
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.on('error', (err) => {
    console.error(`PlayOn HTTP server error on port ${PORT}:`, err);
    process.exit(1);
  });

  const onListening = () => {
    console.log(`PlayOn Windows Host Server active on http://0.0.0.0:${PORT}`);
    if ((process.env.PLAYON_AUTO_TUNNEL || process.env.LIBRESTREAM_AUTO_TUNNEL) === 'true') {
      startAutoTunnel().catch(() => {});
    }
  };

  if (process.platform === 'win32') {
    httpServer.listen(PORT, onListening);
  } else {
    httpServer.listen(PORT, '0.0.0.0', onListening);
  }
}

startServer().catch((err) => {
  console.error('Failed to start PlayOn server:', err);
  process.exit(1);
});
