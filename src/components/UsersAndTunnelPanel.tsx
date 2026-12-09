import { useEffect, useState } from 'react';
import { Check, Copy, Globe, Play, Square } from 'lucide-react';
import type { NetworkStatus, TunnelStatus } from '../types/media';

interface UsersAndTunnelPanelProps {
  authToken: string | null;
  network: NetworkStatus | null;
  onTunnelUpdated: () => Promise<void>;
}

export function UsersAndTunnelPanel({
  authToken,
  network,
  onTunnelUpdated,
}: UsersAndTunnelPanelProps) {
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [tunnelTokenInput, setTunnelTokenInput] = useState('');
  const [showTokenInput, setShowTokenInput] = useState(false);

  useEffect(() => {
    fetch('/api/tunnel/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: TunnelStatus | null) => {
        if (data) setTunnel(data);
      })
      .catch(() => {});
  }, [authToken]);

  const handleStartTunnel = async () => {
    setTunnelBusy(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/tunnel/start', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          token: tunnelTokenInput.trim() || undefined,
        }),
      });
      if (res.ok) {
        const next = (await res.json()) as TunnelStatus;
        setTunnel(next);
        await onTunnelUpdated();
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleStopTunnel = async () => {
    setTunnelBusy(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/tunnel/stop', { method: 'POST', headers });
      if (res.ok) {
        setTunnel((await res.json()) as TunnelStatus);
      }
    } finally {
      setTunnelBusy(false);
    }
  };

  const shareUrl =
    tunnel?.publicUrl || network?.externalUrl || window.location.origin;

  const copyShareLink = () => {
    navigator.clipboard?.writeText(shareUrl).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
  };

  return (
    <section className="bg-[#11151E] border border-white/[0.08] rounded-2xl p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#FB923C]" />
            <h2 className="text-lg font-semibold text-[#F4F5F7]">
              Tunnel HTTPS Distant (Sans VPN / Sans ouverture de port)
            </h2>
          </div>
          <p className="text-xs text-[#9AA3B2] leading-relaxed max-w-3xl">
            Donne un accès sécurisé TLS 1.3 aux lecteurs Windows (.exe) et Mobile (.apk) hors du réseau local, avec tickets temporaires signés HMAC.
          </p>
        </div>

        <span
          className={`text-xs font-medium whitespace-nowrap shrink-0 ${
            tunnel?.running ? 'text-[#22C55E]' : 'text-[#9AA3B2]'
          }`}
        >
          {tunnel?.running ? '● Tunnel TLS 1.3 actif' : '○ En veille'}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-7 flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#090B10] border border-white/[0.06]">
          <div className="min-w-0">
            <p className="text-[11px] text-[#9AA3B2]">Adresse HTTPS pour vos appareils distants</p>
            <code className="text-xs sm:text-sm font-mono text-[#FDBA74] truncate block mt-0.5">
              {shareUrl}
            </code>
          </div>
          <button
            type="button"
            onClick={copyShareLink}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171C28] text-xs font-medium text-[#F4F5F7] hover:text-[#FDBA74] shrink-0 cursor-pointer"
          >
            {copiedInvite ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                <span>Copié</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copier</span>
              </>
            )}
          </button>
        </div>

        <div className="lg:col-span-5 flex flex-wrap items-center lg:justify-end gap-2.5">
          {tunnel?.running ? (
            <button
              type="button"
              disabled={tunnelBusy}
              onClick={handleStopTunnel}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171C28] border border-[#EF4444]/30 text-xs font-semibold text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Arrêter le tunnel</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={tunnelBusy}
              onClick={handleStartTunnel}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl playon-btn-primary text-xs cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{tunnelBusy ? 'Démarrage...' : 'Démarrer le tunnel HTTPS'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowTokenInput((v) => !v)}
            className="px-3 py-2 rounded-xl bg-[#090B10] border border-white/10 text-xs text-[#9AA3B2] hover:text-[#F4F5F7] cursor-pointer whitespace-nowrap"
          >
            {showTokenInput ? 'Masquer token' : 'Domaine fixe (Token)'}
          </button>
        </div>
      </div>

      {showTokenInput && (
        <div className="pt-2 border-t border-white/[0.06] space-y-1.5 max-w-xl">
          <label htmlFor="tunnel-token" className="block text-[11px] text-[#9AA3B2]">
            Token Cloudflare Tunnel nommé (optionnel pour conserver une URL fixe)
          </label>
          <input
            id="tunnel-token"
            type="password"
            value={tunnelTokenInput}
            onChange={(e) => setTunnelTokenInput(e.target.value)}
            placeholder="Laissez vide pour un lien HTTPS instantané automatique"
            className="w-full px-3.5 py-2 rounded-lg bg-[#090B10] border border-white/10 text-xs font-mono text-[#F4F5F7] focus:outline-none focus:border-[#FB923C]"
          />
        </div>
      )}

      {tunnel?.lastError && (
        <p className="text-xs text-[#EF4444]">{tunnel.lastError}</p>
      )}
    </section>
  );
}
