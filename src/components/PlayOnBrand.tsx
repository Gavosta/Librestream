import { useEffect, useState } from 'react';

export function PlayOnWordmark({
  size = 'md',
  suffix,
}: {
  size?: 'sm' | 'md' | 'lg';
  suffix?: string;
}) {
  const iconDim =
    size === 'lg' ? 'w-9 h-9' : size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';
  const textClass =
    size === 'lg'
      ? 'text-2xl'
      : size === 'sm'
        ? 'text-lg'
        : 'text-xl';

  return (
    <span className="inline-flex items-center gap-2 select-none">
      <img
        src="/playon-icon.png"
        alt=""
        className={`${iconDim} rounded-lg object-cover shrink-0`}
      />
      <span className={`font-display ${textClass} font-bold tracking-tight text-[#F4F5F7]`}>
        Play
        <span className="bg-gradient-to-b from-[#FDE047] via-[#FB923C] to-[#FB7185] bg-clip-text text-transparent">
          O
        </span>
        n
      </span>
      {suffix && (
        <span className="px-2 py-0.5 rounded bg-[#E5A93C]/15 border border-[#E5A93C]/30 text-[11px] font-mono text-[#E5A93C]">
          {suffix}
        </span>
      )}
    </span>
  );
}

export function PlayOnWelcomeSplash({
  ready,
  subtitle = 'Streaming privé · Windows · Mobile · TV',
}: {
  ready: boolean;
  subtitle?: string;
}) {
  const [visible, setVisible] = useState(true);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const fadeTimer = window.setTimeout(() => setFading(true), 650);
    const hideTimer = window.setTimeout(() => setVisible(false), 1100);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [ready]);

  if (!visible) return null;

  return (
    <div
      onClick={() => {
        setFading(true);
        window.setTimeout(() => setVisible(false), 250);
      }}
      className={`fixed inset-0 z-[100] bg-[#0B0D12] flex flex-col items-center justify-center p-6 transition-opacity duration-500 cursor-pointer ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      aria-label="Écran d’accueil PlayOn"
    >
      <div className="w-full max-w-md flex flex-col items-center gap-4">
        <img
          src="/playon-welcome.png"
          alt="PlayOn"
          className="w-full max-w-sm rounded-2xl object-contain"
        />
        <p className="text-xs font-mono tracking-wider uppercase text-[#9AA3B2]">
          {subtitle}
        </p>
        <div className="w-28 h-1 rounded-full bg-white/10 overflow-hidden mt-1">
          <div className="h-full w-2/3 rounded-full bg-gradient-to-r from-[#FDE047] via-[#FB923C] to-[#FB7185] animate-pulse" />
        </div>
      </div>
    </div>
  );
}
