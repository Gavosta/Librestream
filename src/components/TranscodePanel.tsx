import { useEffect, useState } from 'react';
import { Cpu, Film, Music, Zap } from 'lucide-react';
import type {
  TranscodeAudioCodec,
  TranscodeAudioLayout,
  TranscodeBitDepth,
  TranscodeCapabilities,
  TranscodeHardwareMode,
  TranscodeSettings,
  TranscodeVideoCodec,
} from '../types/media';

interface TranscodePanelProps {
  authToken: string | null;
}

export function TranscodePanel({ authToken }: TranscodePanelProps) {
  const [capabilities, setCapabilities] = useState<TranscodeCapabilities | null>(null);
  const [settings, setSettings] = useState<TranscodeSettings>({
    hardwareMode: 'auto',
    preferredVideoCodec: 'auto',
    preferredBitDepth: 'auto',
    preferredAudioCodec: 'auto',
    preferredAudioLayout: 'auto',
    maxQuality: 'original',
    enableAutoTranscodeForIncompatible: true,
  });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    fetch('/api/transcode/capabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            capabilities?: TranscodeCapabilities;
            settings?: TranscodeSettings;
          } | null
        ) => {
          if (data?.capabilities) setCapabilities(data.capabilities);
          if (data?.settings) setSettings(data.settings);
        }
      )
      .catch(() => {});
  }, []);

  const updateSettings = async (patch: Partial<TranscodeSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    setSaving(true);
    setFeedback('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/transcode/settings', {
        method: 'POST',
        headers,
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          capabilities: TranscodeCapabilities;
          settings: TranscodeSettings;
        };
        setCapabilities(data.capabilities);
        setSettings(data.settings);
        setFeedback('Paramètres de transcodage enregistrés.');
      } else {
        setFeedback('Connexion Hôte Admin requise pour modifier le transcodage.');
      }
    } catch {
      setFeedback('Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-5 h-5 text-[#FB923C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Moteur de Transcodage CPU / GPU &amp; Codecs
            </h2>
          </div>
          <p className="text-xs text-[#9AA3B2]">
            Compatibilité universelle 8-bit &amp; 10-bit : H.265 / HEVC, H.264, MP4, MKV, MP3, AVI, Audio 2.0 Duo, Surround 5.0 / 5.1, Optique S/PDIF (AC3 / E-AC3 / DTS) &amp; Lossless FLAC.
          </p>
        </div>

        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#090B10] border border-white/[0.08] text-xs shrink-0">
          <Zap
            className={`w-3.5 h-3.5 ${
              capabilities?.gpuDetected ? 'text-[#22C55E]' : 'text-[#FB923C]'
            }`}
          />
          <span className="font-mono text-[#F4F5F7]">
            {capabilities?.ffmpegInstalled
              ? capabilities.gpuDetected
                ? `GPU: ${capabilities.activeEngine.toUpperCase()}`
                : 'CPU: libx264 / libx265'
              : 'FFmpeg non détecté'}
          </span>
        </div>
      </div>

      {capabilities && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5">
            <p className="text-xs font-medium text-[#9AA3B2] flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-[#FB923C]" />
              <span>Accélération matérielle</span>
            </p>
            <p className="text-xs font-semibold text-[#F4F5F7]">{capabilities.gpuLabel}</p>
            <p className="text-xs text-[#6B7280]">
              Moteurs : {capabilities.availableEngines.map((e) => e.toUpperCase()).join(' · ')}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5">
            <p className="text-xs font-medium text-[#9AA3B2] flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5 text-[#FB923C]" />
              <span>Conteneurs &amp; Vidéo (8/10-bit)</span>
            </p>
            <p className="text-xs font-semibold text-[#F4F5F7]">
              {capabilities.supportedContainers.join(' · ')}
            </p>
            <p className="text-xs text-[#6B7280]">
              {capabilities.supportedVideoCodecs.join(' · ')}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#090B10] border border-white/[0.06] space-y-1.5">
            <p className="text-xs font-medium text-[#9AA3B2] flex items-center gap-1.5">
              <Music className="w-3.5 h-3.5 text-[#FB923C]" />
              <span>Audio Optique · 5.0 · Duo · Lossless</span>
            </p>
            <p className="text-xs font-semibold text-[#F4F5F7]">
              AAC Duo 2.0 · 5.0 · 5.1 · AC3 Optique · E-AC3 · DTS · MP3 · FLAC
            </p>
            <p className="text-xs text-[#6B7280]">
              Commutation multi-pistes (Duo VF/VO) &amp; conversion temps réel
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="space-y-1.5">
          <label htmlFor="tc-hw" className="block text-xs text-[#9AA3B2]">
            Processeur de transcodage
          </label>
          <select
            id="tc-hw"
            disabled={saving}
            value={settings.hardwareMode}
            onChange={(e) =>
              updateSettings({ hardwareMode: e.target.value as TranscodeHardwareMode })
            }
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          >
            <option value="auto">Auto (GPU si dispo, sinon CPU)</option>
            <option value="gpu">GPU Matériel (NVENC / QSV / AMF)</option>
            <option value="cpu">CPU Logiciel (libx264 / libx265)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="tc-vcodec" className="block text-xs text-[#9AA3B2]">
            Codec vidéo par défaut
          </label>
          <select
            id="tc-vcodec"
            disabled={saving}
            value={settings.preferredVideoCodec}
            onChange={(e) =>
              updateSettings({ preferredVideoCodec: e.target.value as TranscodeVideoCodec })
            }
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          >
            <option value="auto">Auto (Direct Play / Remux / H.264)</option>
            <option value="h264">H.264 / AVC (Compatibilité universelle)</option>
            <option value="h265">H.265 / HEVC (4K / HDR / Bande passante optimisée)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="tc-bdepth" className="block text-xs text-[#9AA3B2]">
            Profondeur vidéo (Bit-depth)
          </label>
          <select
            id="tc-bdepth"
            disabled={saving}
            value={settings.preferredBitDepth || 'auto'}
            onChange={(e) =>
              updateSettings({ preferredBitDepth: e.target.value as TranscodeBitDepth })
            }
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          >
            <option value="auto">Auto (Source / 8-bit si non supporté)</option>
            <option value="8bit">8-bit (Compatibilité max Navigateurs &amp; Mobile)</option>
            <option value="10bit">10-bit (HEVC Main10 · Dégradés HDR)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="tc-acodec" className="block text-xs text-[#9AA3B2]">
            Codec audio par défaut
          </label>
          <select
            id="tc-acodec"
            disabled={saving}
            value={settings.preferredAudioCodec}
            onChange={(e) =>
              updateSettings({ preferredAudioCodec: e.target.value as TranscodeAudioCodec })
            }
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          >
            <option value="auto">Auto (Source / AAC compatible)</option>
            <option value="aac">AAC (2.0 Duo / 5.0 / 5.1)</option>
            <option value="ac3">AC3 Dolby Digital (Optique S/PDIF)</option>
            <option value="eac3">E-AC3 Dolby Digital+</option>
            <option value="mp3">MP3 (MPEG Layer 3 · 320 kbps)</option>
            <option value="lossless">Lossless FLAC (Sans perte)</option>
            <option value="opus">Opus (192–320 kbps)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="tc-alayout" className="block text-xs text-[#9AA3B2]">
            Sortie canaux &amp; Version Optique
          </label>
          <select
            id="tc-alayout"
            disabled={saving}
            value={settings.preferredAudioLayout || 'auto'}
            onChange={(e) =>
              updateSettings({ preferredAudioLayout: e.target.value as TranscodeAudioLayout })
            }
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          >
            <option value="auto">Auto (Adapté à l’appareil)</option>
            <option value="stereo">Stéréo / Duo (2.0)</option>
            <option value="5.0">Surround 5.0</option>
            <option value="5.1">Surround 5.1</option>
            <option value="optic">Version Optique S/PDIF (AC3 5.1)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="tc-maxq" className="block text-xs text-[#9AA3B2]">
            Plafond de résolution distante
          </label>
          <select
            id="tc-maxq"
            disabled={saving}
            value={settings.maxQuality}
            onChange={(e) =>
              updateSettings({
                maxQuality: e.target.value as TranscodeSettings['maxQuality'],
              })
            }
            className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          >
            <option value="original">Illimité (Original / 4K)</option>
            <option value="4k">4K Ultra HD (2160p)</option>
            <option value="2k">2K QHD (1440p)</option>
            <option value="1080p">Full HD (1080p)</option>
            <option value="720p">HD (720p)</option>
          </select>
        </div>
      </div>

      <label className="flex items-start justify-between gap-4 pt-3 border-t border-white/[0.06] cursor-pointer">
        <div>
          <p className="text-sm font-medium text-[#F4F5F7]">
            Remux &amp; transcodage automatique (MKV, H.265 8/10-bit, AVI, AC3 / DTS / 5.0)
          </p>
          <p className="text-xs text-[#9AA3B2]">
            Copie instantanément la vidéo sans perte CPU lorsque compatible et convertit à la volée uniquement les pistes non prises en charge par l’appareil.
          </p>
        </div>
        <input
          type="checkbox"
          disabled={saving}
          checked={settings.enableAutoTranscodeForIncompatible}
          onChange={(e) =>
            updateSettings({ enableAutoTranscodeForIncompatible: e.target.checked })
          }
          className="accent-[#FB923C] w-4 h-4 mt-1 shrink-0"
        />
      </label>

      {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
    </div>
  );
}
