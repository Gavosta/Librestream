import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';

const execFileAsync = promisify(execFile);
import type {
  HardwareAccelEngine,
  TranscodeAudioCodec,
  TranscodeCapabilities,
  TranscodeHardwareMode,
  TranscodeQuality,
  TranscodeSettings,
  TranscodeVideoCodec,
} from '../src/types/media.ts';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const MODULE_ROOT = path.resolve(MODULE_DIR, '..');

export const VIDEO_EXTS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
  '.mkv',
  '.avi',
  '.ts',
  '.m2ts',
  '.wmv',
  '.flv',
  '.ogv',
  '.divx',
  '.vob',
  '.mpg',
  '.mpeg',
]);

export const AUDIO_EXTS = new Set([
  '.mp3',
  '.m4a',
  '.wav',
  '.ogg',
  '.flac',
  '.aac',
  '.ac3',
  '.eac3',
  '.dts',
  '.alac',
  '.opus',
  '.wma',
  '.aiff',
]);

export const MEDIA_EXTS = new Set([...VIDEO_EXTS, ...AUDIO_EXTS]);

export const DEFAULT_TRANSCODE_SETTINGS: TranscodeSettings = {
  hardwareMode: 'auto',
  preferredVideoCodec: 'auto',
  preferredAudioCodec: 'auto',
  maxQuality: 'original',
  enableAutoTranscodeForIncompatible: true,
};

function findBinary(name: string): string | null {
  const exeName = process.platform === 'win32' ? `${name}.exe` : name;
  const envVar = name === 'ffmpeg' ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  const candidates = [
    envVar || '',
    path.resolve(process.cwd(), 'bin', exeName),
    path.resolve(MODULE_DIR, 'bin', exeName),
    path.resolve(MODULE_ROOT, 'bin', exeName),
    process.env.PLAYON_HOST_APP_DIR
      ? path.resolve(process.env.PLAYON_HOST_APP_DIR, 'bin', exeName)
      : '',
    process.platform === 'win32'
      ? path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'PlayOnHostAdmin',
          'bin',
          exeName
        )
      : '',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  const check = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {
    encoding: 'utf8',
  });
  if (check.status === 0 && check.stdout.trim()) {
    return check.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

let cachedCapabilities: TranscodeCapabilities | null = null;

function testEncoderWorks(ffmpegBin: string, encoder: string, extraArgs: string[] = []): boolean {
  try {
    const res = spawnSync(
      ffmpegBin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=128x128:d=0.1',
        ...extraArgs,
        '-frames:v',
        '1',
        '-c:v',
        encoder,
        '-f',
        'null',
        '-',
      ],
      { timeout: 4000, encoding: 'utf8' }
    );
    return res.status === 0;
  } catch {
    return false;
  }
}

export function detectTranscodeCapabilities(forceRefresh = false): TranscodeCapabilities {
  if (cachedCapabilities && !forceRefresh) return cachedCapabilities;

  const ffmpegBin = findBinary('ffmpeg');
  const ffprobeBin = findBinary('ffprobe');
  const availableEngines: HardwareAccelEngine[] = [];
  let gpuLabel = 'Aucun GPU matériel détecté (CPU actif)';

  if (ffmpegBin) {
    const encOut = spawnSync(ffmpegBin, ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
      timeout: 3000,
    });
    const encoderText = encOut.stdout || '';

    if (encoderText.includes('h264_nvenc') && testEncoderWorks(ffmpegBin, 'h264_nvenc')) {
      availableEngines.push('nvenc');
      gpuLabel = 'NVIDIA NVENC (H.264 / H.265 Hardware)';
    }
    if (encoderText.includes('h264_qsv') && testEncoderWorks(ffmpegBin, 'h264_qsv')) {
      availableEngines.push('qsv');
      if (availableEngines.length === 1) gpuLabel = 'Intel Quick Sync Video (QSV)';
    }
    if (encoderText.includes('h264_amf') && testEncoderWorks(ffmpegBin, 'h264_amf')) {
      availableEngines.push('amf');
      if (availableEngines.length === 1) gpuLabel = 'AMD Radeon AMF (VCE/VCN)';
    }
    if (
      encoderText.includes('h264_vaapi') &&
      fs.existsSync('/dev/dri/renderD128') &&
      testEncoderWorks(ffmpegBin, 'h264_vaapi', [
        '-vaapi_device',
        '/dev/dri/renderD128',
        '-vf',
        'format=nv12,hwupload',
      ])
    ) {
      availableEngines.push('vaapi');
      if (availableEngines.length === 1) gpuLabel = 'VA-API Hardware GPU';
    }

    availableEngines.push('cpu');
  }

  const activeEngine: HardwareAccelEngine = availableEngines[0] || 'cpu';
  const gpuDetected = availableEngines.some((e) => e !== 'cpu');

  cachedCapabilities = {
    ffmpegInstalled: Boolean(ffmpegBin),
    ffprobeInstalled: Boolean(ffprobeBin),
    activeEngine,
    availableEngines,
    gpuDetected,
    gpuLabel,
    supportedContainers: ['MP4', 'MKV', 'AVI', 'MOV', 'WebM', 'TS/M2TS'],
    supportedVideoCodecs: ['H.264 (AVC)', 'H.265 (HEVC)', 'VP9', 'AV1', 'MPEG-4 / XviD'],
    supportedAudioCodecs: [
      'FLAC (Lossless)',
      'ALAC (Lossless)',
      'WAV / PCM',
      'AAC',
      'AC3 (Dolby Digital)',
      'E-AC3',
      'DTS',
      'Opus',
      'MP3',
    ],
    supportedResolutions: [
      { id: 'original', label: 'Original (Direct Play)', detail: 'Sans transcodage · Qualité source' },
      { id: '4k', label: '4K Ultra HD (2160p)', detail: '3840×2160 · ~20 Mbps' },
      { id: '2k', label: '2K QHD (1440p)', detail: '2560×1440 · ~12 Mbps' },
      { id: '1080p', label: 'Full HD (1080p)', detail: '1920×1080 · ~6 Mbps' },
      { id: '720p', label: 'HD (720p)', detail: '1280×720 · ~3 Mbps' },
      { id: 'audio-lossless', label: 'Audio Lossless (FLAC)', detail: 'Compression sans perte 24-bit/16-bit' },
      { id: 'audio-aac', label: 'Audio AAC (320 kbps)', detail: 'Compatibilité universelle' },
      { id: 'audio-ac3', label: 'Audio AC3 (448 kbps)', detail: 'Dolby Digital Surround' },
    ],
  };

  return cachedCapabilities;
}

export interface ProbedMediaInfo {
  durationSec: number;
  width?: number;
  height?: number;
  resolution: string;
  codec: string;
  videoCodec?: string;
  audioCodec?: string;
  container: string;
  bitrateKbps?: number;
  isLosslessAudio: boolean;
}

function formatResolutionTag(width?: number, height?: number, isAudioOnly = false): string {
  if (isAudioOnly) return 'Audio HQ';
  if (!width || !height) return 'Source locale';
  const maxDim = Math.max(width, height);
  if (maxDim >= 3800 || height >= 2100) return `${width}×${height} (4K)`;
  if (maxDim >= 2500 || height >= 1400) return `${width}×${height} (2K)`;
  if (maxDim >= 1900 || height >= 1060) return `${width}×${height} (1080p)`;
  if (maxDim >= 1260 || height >= 700) return `${width}×${height} (720p)`;
  return `${width}×${height}`;
}

function normalizeCodecDisplay(raw?: string): string {
  if (!raw) return '';
  const c = raw.toLowerCase();
  if (c === 'hevc' || c === 'h265') return 'H.265';
  if (c === 'h264' || c === 'avc1') return 'H.264';
  if (c === 'aac') return 'AAC';
  if (c === 'ac3') return 'AC3';
  if (c === 'eac3') return 'E-AC3';
  if (c === 'dts' || c === 'dca') return 'DTS';
  if (c === 'flac') return 'FLAC';
  if (c === 'alac') return 'ALAC';
  if (c.startsWith('pcm_')) return 'PCM Lossless';
  return c.toUpperCase();
}

function parseFfprobeOutput(stdout: string, ext: string): ProbedMediaInfo | null {
  try {
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string; bit_rate?: string; format_name?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        profile?: string;
        pix_fmt?: string;
        bits_per_raw_sample?: string;
        width?: number;
        height?: number;
        disposition?: { attached_pic?: number };
      }>;
    };

    const streams = parsed.streams || [];
    const vStream =
      streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic) ||
      streams.find((s) => s.codec_type === 'video');
    const aStream = streams.find((s) => s.codec_type === 'audio');

    const durationSec = Math.max(0, Math.round(Number(parsed.format?.duration || 0)));
    const bitrateKbps = parsed.format?.bit_rate
      ? Math.round(Number(parsed.format.bit_rate) / 1000)
      : undefined;

    let vName = normalizeCodecDisplay(vStream?.codec_name);
    if (vStream && vName) {
      const pixFmt = (vStream.pix_fmt || '').toLowerCase();
      const vProfile = (vStream.profile || '').toLowerCase();
      const bitDepth = Number(vStream.bits_per_raw_sample || 0);
      const isTenBitOrExotic =
        bitDepth >= 10 ||
        /10le|10be|12le|12be|p010|yuv422|yuv444/.test(pixFmt) ||
        /high 10|main 10|4:2:2|4:4:4/.test(vProfile);
      if (isTenBitOrExotic && !vName.includes('10-bit')) {
        vName = `${vName} (10-bit)`;
      }
    }

    const aName = normalizeCodecDisplay(aStream?.codec_name);
    const rawAudio = (aStream?.codec_name || '').toLowerCase();
    const isLosslessAudio =
      rawAudio === 'flac' || rawAudio === 'alac' || rawAudio.startsWith('pcm_');

    const isAudioOnly = !vStream;
    const resolution = isAudioOnly
      ? isLosslessAudio
        ? 'Audio Lossless'
        : 'Audio HQ'
      : formatResolutionTag(vStream?.width, vStream?.height, false);

    const codecParts = [vName, aName].filter(Boolean);
    const codec = codecParts.length > 0 ? codecParts.join(' / ') : ext;

    return {
      durationSec,
      width: vStream?.width,
      height: vStream?.height,
      resolution,
      codec,
      videoCodec: vName || undefined,
      audioCodec: aName || undefined,
      container: ext || 'MEDIA',
      bitrateKbps,
      isLosslessAudio,
    };
  } catch {
    return null;
  }
}

export function probeMediaFile(filePath: string): ProbedMediaInfo | null {
  const ffprobeBin = findBinary('ffprobe');
  const ext = path.extname(filePath).toLowerCase().replace('.', '').toUpperCase();
  if (!ffprobeBin) return null;

  try {
    const res = spawnSync(
      ffprobeBin,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { encoding: 'utf8', timeout: 6000 }
    );
    if (res.status !== 0 || !res.stdout) return null;
    return parseFfprobeOutput(res.stdout, ext);
  } catch {
    return null;
  }
}

const inFlightProbeMap = new Map<string, Promise<ProbedMediaInfo | null>>();
const recentProbeCache = new Map<string, { info: ProbedMediaInfo | null; cachedAt: number }>();
const PROBE_CACHE_TTL_MS = 5 * 60 * 1000;

export async function probeMediaFileAsync(filePath: string): Promise<ProbedMediaInfo | null> {
  const ffprobeBin = findBinary('ffprobe');
  const ext = path.extname(filePath).toLowerCase().replace('.', '').toUpperCase();
  if (!ffprobeBin) return null;

  const now = Date.now();
  const cached = recentProbeCache.get(filePath);
  if (cached && now - cached.cachedAt < PROBE_CACHE_TTL_MS) {
    return cached.info;
  }

  const existing = inFlightProbeMap.get(filePath);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    try {
      const { stdout } = await execFileAsync(
        ffprobeBin,
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          filePath,
        ],
        { encoding: 'utf8', timeout: 6000, maxBuffer: 2 * 1024 * 1024 }
      );
      const parsed = stdout ? parseFfprobeOutput(stdout, ext) : null;
      if (recentProbeCache.size > 500) {
        const firstKey = recentProbeCache.keys().next().value;
        if (firstKey) recentProbeCache.delete(firstKey);
      }
      recentProbeCache.set(filePath, { info: parsed, cachedAt: Date.now() });
      return parsed;
    } catch {
      return null;
    } finally {
      inFlightProbeMap.delete(filePath);
    }
  })();

  inFlightProbeMap.set(filePath, promise);
  return promise;
}

export function needsBrowserTranscode(
  filePath: string,
  videoCodec?: string,
  audioCodec?: string
): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (
    [
      '.avi',
      '.ts',
      '.m2ts',
      '.wmv',
      '.flv',
      '.mkv',
      '.divx',
      '.vob',
      '.mpg',
      '.mpeg',
      '.ac3',
      '.eac3',
      '.dts',
      '.wma',
    ].includes(ext)
  ) {
    return true;
  }
  const ac = (audioCodec || '').toLowerCase();
  if (
    ac.includes('ac3') ||
    ac.includes('e-ac3') ||
    ac.includes('eac3') ||
    ac.includes('dts') ||
    ac.includes('truehd') ||
    ac.includes('mlp') ||
    ac.includes('wma') ||
    ac.includes('pcm') ||
    ac.includes('vorbis') ||
    ac.includes('mp2') ||
    ac.includes('alac')
  ) {
    return true;
  }
  const vc = (videoCodec || '').toLowerCase();
  if (
    vc.includes('hevc') ||
    vc.includes('h.265') ||
    vc.includes('h265') ||
    vc.includes('10-bit') ||
    vc.includes('10bit') ||
    vc.includes('high 10') ||
    vc.includes('main 10') ||
    vc.includes('yuv420p10') ||
    vc.includes('yuv422') ||
    vc.includes('yuv444') ||
    vc.includes('av1') ||
    vc.includes('theora') ||
    vc.includes('h263') ||
    vc.includes('mjpeg') ||
    vc.includes('mpeg4') ||
    vc.includes('mpeg2') ||
    vc.includes('mpeg1') ||
    vc.includes('msmpeg') ||
    vc.includes('wmv') ||
    vc.includes('vc1') ||
    vc.includes('vp6') ||
    vc.includes('xvid') ||
    vc.includes('divx')
  ) {
    return true;
  }
  return false;
}

export interface TranscodeStreamOptions {
  filePath: string;
  mediaKind: 'video' | 'audio';
  quality: TranscodeQuality;
  videoCodec: TranscodeVideoCodec;
  audioCodec: TranscodeAudioCodec;
  hardwareMode: TranscodeHardwareMode;
  startSec?: number;
  forceSafeCpu?: boolean;
}

function getScaleFilter(quality: TranscodeQuality): { filter?: string; videoBitrate: string } {
  switch (quality) {
    case '4k':
      return { filter: "scale='trunc(min(3840,iw)/2)*2':-2,setsar=1", videoBitrate: '20M' };
    case '2k':
      return { filter: "scale='trunc(min(2560,iw)/2)*2':-2,setsar=1", videoBitrate: '12M' };
    case '1080p':
      return { filter: "scale='trunc(min(1920,iw)/2)*2':-2,setsar=1", videoBitrate: '6M' };
    case '720p':
      return { filter: "scale='trunc(min(1280,iw)/2)*2':-2,setsar=1", videoBitrate: '3M' };
    default:
      return { filter: "scale='trunc(iw/2)*2':'trunc(ih/2)*2',setsar=1", videoBitrate: '8M' };
  }
}

function selectVideoEncoderArgs(
  targetCodec: TranscodeVideoCodec,
  hardwareMode: TranscodeHardwareMode,
  caps: TranscodeCapabilities,
  videoBitrate: string,
  scaleFilter?: string
): { args: string[]; engineUsed: HardwareAccelEngine } {
  const wantHevc = targetCodec === 'h265';
  const allowGpu = hardwareMode !== 'cpu' && caps.gpuDetected;
  const preferredGpu = caps.availableEngines.find((e) => e !== 'cpu');

  const vfArgs: string[] = [];
  if (allowGpu && preferredGpu === 'vaapi') {
    const chain = scaleFilter ? `${scaleFilter},format=nv12,hwupload` : 'format=nv12,hwupload';
    vfArgs.push('-vaapi_device', '/dev/dri/renderD128', '-vf', chain);
  } else if (scaleFilter) {
    vfArgs.push('-vf', `${scaleFilter},format=yuv420p`);
  } else {
    vfArgs.push('-pix_fmt', 'yuv420p');
  }

  if (allowGpu && preferredGpu) {
    if (preferredGpu === 'nvenc') {
      return {
        engineUsed: 'nvenc',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_nvenc' : 'h264_nvenc',
          '-preset',
          'p4',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high', '-level', '4.1']),
          '-b:v',
          videoBitrate,
          '-maxrate',
          videoBitrate,
          '-bufsize',
          '16M',
        ],
      };
    }
    if (preferredGpu === 'qsv') {
      return {
        engineUsed: 'qsv',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_qsv' : 'h264_qsv',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high', '-level', '4.1']),
          '-b:v',
          videoBitrate,
        ],
      };
    }
    if (preferredGpu === 'amf') {
      return {
        engineUsed: 'amf',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_amf' : 'h264_amf',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high', '-level', '4.1']),
          '-b:v',
          videoBitrate,
        ],
      };
    }
    if (preferredGpu === 'vaapi') {
      return {
        engineUsed: 'vaapi',
        args: [
          ...vfArgs,
          '-c:v',
          wantHevc ? 'hevc_vaapi' : 'h264_vaapi',
          '-g',
          '48',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : []),
          '-b:v',
          videoBitrate,
        ],
      };
    }
  }

  // CPU software encoding (libx264 / libx265)
  if (wantHevc) {
    return {
      engineUsed: 'cpu',
      args: [
        ...vfArgs,
        '-c:v',
        'libx265',
        '-preset',
        'veryfast',
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0',
        '-crf',
        '23',
        '-maxrate',
        videoBitrate,
        '-bufsize',
        '16M',
        '-tag:v',
        'hvc1',
      ],
    };
  }

  return {
    engineUsed: 'cpu',
    args: [
      ...vfArgs,
      '-c:v',
      'libx264',
      '-profile:v',
      'high',
      '-level',
      '4.1',
      '-preset',
      'veryfast',
      '-tune',
      'zerolatency',
      '-g',
      '48',
      '-keyint_min',
      '48',
      '-sc_threshold',
      '0',
      '-crf',
      '21',
      '-maxrate',
      videoBitrate,
      '-bufsize',
      '12M',
    ],
  };
}

export function streamTranscodedMedia(
  opts: TranscodeStreamOptions,
  req: Request,
  res: Response,
  onDone?: () => void
): boolean {
  const ffmpegBin = findBinary('ffmpeg');
  if (!ffmpegBin) {
    return false;
  }

  const caps = detectTranscodeCapabilities();
  const isAudioStream =
    opts.mediaKind === 'audio' ||
    opts.quality === 'audio-lossless' ||
    opts.quality === 'audio-aac' ||
    opts.quality === 'audio-ac3';

  const buildInputArgs = () => {
    const args: string[] = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-analyzeduration',
      '2M',
      '-probesize',
      '2M',
      '-fflags',
      '+genpts+discardcorrupt+nobuffer',
    ];
    if (opts.startSec && opts.startSec > 0) {
      args.push('-ss', String(opts.startSec));
    }
    args.push('-i', opts.filePath, '-sn', '-dn');
    return args;
  };

  if (isAudioStream) {
    let audioArgs: string[];
    let contentType = 'audio/mp4';

    if (!opts.forceSafeCpu && (opts.quality === 'audio-lossless' || opts.audioCodec === 'lossless')) {
      audioArgs = ['-vn', '-map', '0:a:0?', '-c:a', 'flac', '-compression_level', '5', '-f', 'flac'];
      contentType = 'audio/flac';
    } else if (!opts.forceSafeCpu && (opts.quality === 'audio-ac3' || opts.audioCodec === 'ac3')) {
      audioArgs = ['-vn', '-map', '0:a:0?', '-c:a', 'ac3', '-ar', '48000', '-b:a', '448k', '-f', 'ac3'];
      contentType = 'audio/ac3';
    } else if (!opts.forceSafeCpu && opts.audioCodec === 'opus') {
      audioArgs = ['-vn', '-map', '0:a:0?', '-c:a', 'libopus', '-ar', '48000', '-b:a', '192k', '-f', 'webm'];
      contentType = 'audio/webm';
    } else {
      audioArgs = [
        '-vn',
        '-map',
        '0:a:0?',
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-ar',
        '48000',
        '-b:a',
        '320k',
        '-avoid_negative_ts',
        'make_zero',
        '-f',
        'mp4',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
      ];
      contentType = 'audio/mp4';
    }

    const proc = spawn(ffmpegBin, [...buildInputArgs(), ...audioArgs, 'pipe:1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let headersSent = false;
    let closed = false;
    let doneCalled = false;
    const finishOnce = () => {
      if (doneCalled) return;
      doneCalled = true;
      onDone?.();
    };
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (!proc.killed) proc.kill('SIGKILL');
      finishOnce();
    };

    let stderrText = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 2000) stderrText += chunk.toString('utf8');
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      if (closed || res.destroyed || res.writableEnded) return;
      if (!headersSent) {
        headersSent = true;
        res.status(200);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-PlayOn-Transcode', opts.forceSafeCpu ? 'audio-safe-cpu' : 'audio-cpu');
      }
      if (!res.write(chunk)) {
        proc.stdout.pause();
        res.once('drain', () => proc.stdout.resume());
      }
    });

    req.on('aborted', cleanup);
    res.on('close', cleanup);
    proc.on('exit', (code) => {
      if (!headersSent && !closed && !res.headersSent) {
        res.status(500).json({
          error: stderrText.trim() || `Échec transcodage audio (code ${code ?? -1}).`,
        });
      } else if (!res.writableEnded) {
        res.end();
      }
      finishOnce();
    });
    return true;
  }

  let currentProc: ReturnType<typeof spawn> | null = null;
  let closed = false;
  let doneCalled = false;
  const finishOnce = () => {
    if (doneCalled) return;
    doneCalled = true;
    onDone?.();
  };
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (currentProc && !currentProc.killed) currentProc.kill('SIGKILL');
    finishOnce();
  };
  req.on('aborted', cleanup);
  res.on('close', cleanup);

  const launchVideoTranscode = (forceSafeCpuFallback: boolean) => {
    if (closed) return;
    const targetVideoCodec: TranscodeVideoCodec = forceSafeCpuFallback ? 'h264' : opts.videoCodec;
    const targetAudioCodec: TranscodeAudioCodec = forceSafeCpuFallback ? 'aac' : opts.audioCodec;
    const targetHwMode: TranscodeHardwareMode = forceSafeCpuFallback ? 'cpu' : opts.hardwareMode;

    const { filter, videoBitrate } = getScaleFilter(opts.quality);
    const { args: videoArgs, engineUsed } = selectVideoEncoderArgs(
      targetVideoCodec,
      targetHwMode,
      caps,
      videoBitrate,
      filter
    );

    let audioArgs: string[];
    if (targetAudioCodec === 'ac3') {
      audioArgs = ['-c:a', 'ac3', '-ar', '48000', '-b:a', '448k'];
    } else if (targetAudioCodec === 'lossless') {
      audioArgs = ['-c:a', 'flac', '-strict', '-2'];
    } else if (targetAudioCodec === 'opus') {
      audioArgs = ['-c:a', 'libopus', '-ar', '48000', '-b:a', '192k'];
    } else {
      audioArgs = ['-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '256k'];
    }

    const outputArgs = [
      '-map',
      '0:V:0?',
      '-map',
      '0:a:0?',
      ...videoArgs,
      ...audioArgs,
      '-avoid_negative_ts',
      'make_zero',
      '-max_muxing_queue_size',
      '1024',
      '-f',
      'mp4',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1',
    ];

    const proc = spawn(ffmpegBin, [...buildInputArgs(), ...outputArgs], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    currentProc = proc;

    const alreadyCpuSafe =
      forceSafeCpuFallback ||
      (engineUsed === 'cpu' && targetVideoCodec !== 'h265' && targetAudioCodec !== 'ac3');

    let headersSent = false;
    let stderrText = '';
    const preflightChunks: Buffer[] = [];
    let preflightBytes = 0;

    const flushHeadersAndWrite = (chunksToSend: Buffer[]) => {
      if (closed) return;
      if (!headersSent) {
        headersSent = true;
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', 'inline');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader(
          'X-PlayOn-Transcode',
          `${engineUsed}-${targetVideoCodec === 'h265' ? 'h265' : 'h264'}-${opts.quality}`
        );
      }
      for (const buf of chunksToSend) {
        if (!res.write(buf)) {
          proc.stdout?.pause();
          res.once('drain', () => proc.stdout?.resume());
        }
      }
    };

    // Wait up to 1.5s if non-CPU fallback needs time to buffer first real media frames before committing headers
    const preflightFlushTimer = !alreadyCpuSafe
      ? setTimeout(() => {
          if (!closed && !headersSent && preflightBytes >= 4096) {
            const buffered = preflightChunks.splice(0, preflightChunks.length);
            flushHeadersAndWrite(buffered);
          }
        }, 1500)
      : null;

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (stderrText.length < 2500) stderrText += chunk.toString('utf8');
    });

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (closed) return;
      if (headersSent) {
        flushHeadersAndWrite([chunk]);
        return;
      }
      // Buffer tiny ftyp header on GPU/non-safe attempts so a crash on frame 1 still allows CPU fallback
      if (!alreadyCpuSafe) {
        preflightChunks.push(chunk);
        preflightBytes += chunk.length;
        if (preflightBytes >= 16384) {
          if (preflightFlushTimer) clearTimeout(preflightFlushTimer);
          const buffered = preflightChunks.splice(0, preflightChunks.length);
          flushHeadersAndWrite(buffered);
        }
        return;
      }
      flushHeadersAndWrite([chunk]);
    });

    proc.on('exit', (code) => {
      if (preflightFlushTimer) clearTimeout(preflightFlushTimer);
      if (closed) {
        finishOnce();
        return;
      }
      if (!headersSent && !alreadyCpuSafe) {
        launchVideoTranscode(true);
        return;
      }
      if (!headersSent && preflightChunks.length > 0 && preflightBytes >= 1024 && code === 0) {
        flushHeadersAndWrite(preflightChunks.splice(0, preflightChunks.length));
      }
      if (!headersSent && !res.headersSent) {
        res.status(500).json({
          error: stderrText.trim() || `Échec transcodage vidéo (code ${code ?? -1}).`,
        });
      } else if (!res.writableEnded) {
        res.end();
      }
      finishOnce();
    });

    proc.on('error', () => {
      if (preflightFlushTimer) clearTimeout(preflightFlushTimer);
      if (!closed && !headersSent && !forceSafeCpuFallback) {
        launchVideoTranscode(true);
      } else if (!res.writableEnded) {
        if (!res.headersSent) res.status(500).json({ error: 'FFmpeg execution error.' });
        else res.end();
        finishOnce();
      }
    });
  };

  launchVideoTranscode(Boolean(opts.forceSafeCpu));
  return true;
}
