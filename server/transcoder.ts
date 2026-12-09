import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import type {
  HardwareAccelEngine,
  TranscodeAudioCodec,
  TranscodeCapabilities,
  TranscodeHardwareMode,
  TranscodeQuality,
  TranscodeSettings,
  TranscodeVideoCodec,
} from '../src/types/media.ts';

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
  const localBin = path.resolve(process.cwd(), 'bin', exeName);
  if (fs.existsSync(localBin)) return localBin;

  const envVar = name === 'ffmpeg' ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  if (envVar && fs.existsSync(envVar)) return envVar;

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

    const parsed = JSON.parse(res.stdout) as {
      format?: { duration?: string; bit_rate?: string; format_name?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;
    };

    const streams = parsed.streams || [];
    const vStream = streams.find((s) => s.codec_type === 'video');
    const aStream = streams.find((s) => s.codec_type === 'audio');

    const durationSec = Math.max(0, Math.round(Number(parsed.format?.duration || 0)));
    const bitrateKbps = parsed.format?.bit_rate
      ? Math.round(Number(parsed.format.bit_rate) / 1000)
      : undefined;

    const vName = normalizeCodecDisplay(vStream?.codec_name);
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

export function needsBrowserTranscode(
  filePath: string,
  videoCodec?: string,
  audioCodec?: string
): boolean {
  const ext = path.extname(filePath).toLowerCase();
  // AVI, MKV, TS, WMV, FLV or AC3/DTS/HEVC often need transcoding or remuxing for universal browser playback
  if (['.avi', '.ts', '.m2ts', '.wmv', '.flv', '.mkv', '.ac3', '.eac3', '.dts', '.wma'].includes(ext)) {
    return true;
  }
  const ac = (audioCodec || '').toLowerCase();
  if (ac.includes('ac3') || ac.includes('dts')) return true;
  const vc = (videoCodec || '').toLowerCase();
  if (vc.includes('mpeg4') || vc.includes('msmpeg') || vc.includes('wmv')) return true;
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
}

function getScaleFilter(quality: TranscodeQuality): { filter?: string; videoBitrate: string } {
  switch (quality) {
    case '4k':
      return { filter: "scale='min(3840,iw)':-2", videoBitrate: '20M' };
    case '2k':
      return { filter: "scale='min(2560,iw)':-2", videoBitrate: '12M' };
    case '1080p':
      return { filter: "scale='min(1920,iw)':-2", videoBitrate: '6M' };
    case '720p':
      return { filter: "scale='min(1280,iw)':-2", videoBitrate: '3M' };
    default:
      return { videoBitrate: '8M' };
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
    vfArgs.push('-vf', `scale=${scaleFilter.replace(/^scale=/, '')},format=yuv420p`);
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
          '-b:v',
          videoBitrate,
          '-maxrate',
          videoBitrate,
          '-bufsize',
          '16M',
          ...(wantHevc ? ['-tag:v', 'hvc1'] : []),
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
          '-b:v',
          videoBitrate,
          ...(wantHevc ? ['-tag:v', 'hvc1'] : []),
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
          '-b:v',
          videoBitrate,
          ...(wantHevc ? ['-tag:v', 'hvc1'] : []),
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
          '-b:v',
          videoBitrate,
          ...(wantHevc ? ['-tag:v', 'hvc1'] : []),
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
      '-preset',
      'veryfast',
      '-tune',
      'zerolatency',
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

  const inputArgs: string[] = ['-hide_banner', '-loglevel', 'error'];
  if (opts.startSec && opts.startSec > 0) {
    inputArgs.push('-ss', String(opts.startSec));
  }
  inputArgs.push('-i', opts.filePath);

  if (isAudioStream) {
    let audioArgs: string[];
    let contentType = 'audio/mp4';

    if (opts.quality === 'audio-lossless' || opts.audioCodec === 'lossless') {
      audioArgs = ['-vn', '-c:a', 'flac', '-compression_level', '5', '-f', 'flac'];
      contentType = 'audio/flac';
    } else if (opts.quality === 'audio-ac3' || opts.audioCodec === 'ac3') {
      audioArgs = ['-vn', '-c:a', 'ac3', '-b:a', '448k', '-f', 'ac3'];
      contentType = 'audio/ac3';
    } else if (opts.audioCodec === 'opus') {
      audioArgs = ['-vn', '-c:a', 'libopus', '-b:a', '192k', '-f', 'webm'];
      contentType = 'audio/webm';
    } else {
      audioArgs = [
        '-vn',
        '-c:a',
        'aac',
        '-b:a',
        '320k',
        '-f',
        'mp4',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
      ];
      contentType = 'audio/mp4';
    }

    res.status(200);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-LibreStream-Transcode', 'audio-cpu');

    const proc = spawn(ffmpegBin, [...inputArgs, ...audioArgs, 'pipe:1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.stdout.pipe(res);

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (!proc.killed) proc.kill('SIGKILL');
      onDone?.();
    };
    req.on('close', cleanup);
    proc.on('exit', () => {
      if (!res.writableEnded) res.end();
      onDone?.();
    });
    return true;
  }

  // Video Transcoding (H.264 / H.265, 720p / 1080p / 2K / 4K, CPU or GPU)
  const { filter, videoBitrate } = getScaleFilter(opts.quality);
  const { args: videoArgs, engineUsed } = selectVideoEncoderArgs(
    opts.videoCodec,
    opts.hardwareMode,
    caps,
    videoBitrate,
    filter
  );

  // Fragmented MP4 requires AAC, AC3, E-AC3, or Opus/FLAC; default to AAC for browser compatibility unless AC3/FLAC requested
  let audioArgs: string[];
  if (opts.audioCodec === 'ac3') {
    audioArgs = ['-c:a', 'ac3', '-b:a', '448k'];
  } else if (opts.audioCodec === 'lossless') {
    audioArgs = ['-c:a', 'flac', '-strict', '-2'];
  } else if (opts.audioCodec === 'opus') {
    audioArgs = ['-c:a', 'libopus', '-b:a', '192k'];
  } else {
    audioArgs = ['-c:a', 'aac', '-ac', '2', '-b:a', '256k'];
  }

  const outputArgs = [
    ...videoArgs,
    ...audioArgs,
    '-f',
    'mp4',
    '-movflags',
    'frag_keyframe+empty_moov+default_base_moof',
    'pipe:1',
  ];

  res.status(200);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'X-LibreStream-Transcode',
    `${engineUsed}-${opts.videoCodec === 'h265' ? 'h265' : 'h264'}-${opts.quality}`
  );

  const proc = spawn(ffmpegBin, [...inputArgs, ...outputArgs], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.pipe(res);

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (!proc.killed) proc.kill('SIGKILL');
    onDone?.();
  };
  req.on('close', cleanup);
  proc.on('exit', () => {
    if (!res.writableEnded) res.end();
    onDone?.();
  });
  return true;
}
