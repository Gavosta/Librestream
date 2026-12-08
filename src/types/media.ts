export type MediaCategory =
  | 'Film'
  | 'Séries'
  | 'Musique'
  | 'Documentaire'
  | 'Animation'
  | 'Podcast'
  | 'Personnel';

export type MediaKind = 'video' | 'audio';

export type PrivacyVisibility = 'localhost' | 'lan' | 'external';

export type UserRole = 'admin' | 'viewer';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  status: 'active' | 'suspended';
  createdAt: string;
}

export interface AuthState {
  hasAdmin: boolean;
  requireAuthForMedia: boolean;
  allowSelfRegistration: boolean;
  user: PublicUser | null;
}

export interface TunnelStatus {
  engine: 'cloudflared';
  installed: boolean;
  running: boolean;
  publicUrl: string;
  lastError: string;
}

export interface MediaItem {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  category: MediaCategory;
  mediaKind: MediaKind;
  year: number;
  durationSec: number;
  resolution: string;
  codec: string;
  sizeBytes: number;
  filename: string;
  sourcePath?: string;
  posterUrl: string;
  trailerUrl?: string;
  trailerMediaId?: string;
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  artistName?: string;
  createdAt: string;
  isSample: boolean;
  visibility: PrivacyVisibility;
}

export interface HostFolderEntry {
  id: string;
  path: string;
  label: string;
  defaultCategory: MediaCategory;
  visibility: PrivacyVisibility;
  addedAt: string;
  lastScanCount: number;
  existsOnHost: boolean;
}

export interface NetworkStatus {
  localhostUrl: string;
  lanUrls: string[];
  port: number;
  externalUrl: string;
  externalMode: 'none' | 'auto_tunnel' | 'reverse_proxy' | 'wireguard' | 'tailscale';
  tlsEnabled: boolean;
  serverName: string;
  hostOs: 'windows' | 'linux' | 'macos';
  activeStreams: number;
}

export interface PrivacyConfig {
  zeroTelemetry: boolean;
  disableHistory: boolean;
  stripExifMetadata: boolean;
  pinEnabled: boolean;
  hasPinConfigured: boolean;
  allowExternalAccess: boolean;
  requireAuthForMedia: boolean;
  allowSelfRegistration: boolean;
}

export interface CastSessionState {
  code: string;
  receiversCount: number;
  mediaId: string | null;
  status: 'idle' | 'playing' | 'paused';
  positionSec: number;
  volume: number;
  muted: boolean;
  updatedAt: number;
}

export interface WatchPartyParticipant {
  id: string;
  name: string;
  joinedAt: number;
}

export interface WatchPartyMessage {
  id: string;
  author: string;
  text: string;
  timestamp: number;
}

export interface WatchPartyState {
  roomCode: string;
  mediaId: string | null;
  status: 'playing' | 'paused';
  positionSec: number;
  playbackRate: number;
  updatedBy: string;
  updatedAt: number;
  participants: WatchPartyParticipant[];
  messages: WatchPartyMessage[];
}

export type ClientTarget =
  | 'windows-server'
  | 'windows'
  | 'android-apk'
  | 'firestick'
  | 'google-cast'
  | 'docker-server';

export interface ReleaseArtifactInfo {
  target: ClientTarget;
  version: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  minRequirements: string;
  installFormat: string;
  compatibilityNotes: string[];
}
