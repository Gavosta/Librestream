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
    <span className="inline-flex items-center gap-2.5 select-none">
      <span className="relative shrink-0 rounded-lg p-[1px] playon-gradient-bg shadow-[0_0_16px_-4px_rgba(251,146,60,0.45)]">
        <img
          src="/playon-icon.png"
          alt=""
          className={`${iconDim} rounded-[7px] object-cover block bg-[#090B10]`}
        />
      </span>
      <span className={`font-display ${textClass} font-bold tracking-tight text-[#F4F5F7]`}>
        Play
        <span className="playon-text-gradient">O</span>
        n
      </span>
      {suffix && (
        <span className="px-2 py-0.5 rounded-md bg-[#FB923C]/12 border border-[#FB923C]/30 text-[10px] font-mono tracking-wider text-[#FDBA74]">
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
    const fadeTimer = window.setTimeout(() => setFading(true), 420);
    const hideTimer = window.setTimeout(() => setVisible(false), 780);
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
        window.setTimeout(() => setVisible(false), 220);
      }}
      className={`fixed inset-0 z-[100] bg-[#090B10] flex flex-col items-center justify-center p-6 transition-opacity duration-350 cursor-pointer ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      aria-label="Écran d’accueil PlayOn"
    >
      <div className="relative w-full max-w-md flex flex-col items-center gap-4">
        <div
          aria-hidden="true"
          className="absolute -inset-8 rounded-full bg-[radial-gradient(circle,rgba(251,146,60,0.18)_0%,rgba(251,113,133,0.08)_45%,transparent_72%)] blur-2xl pointer-events-none"
        />
        <img
          src="/playon-welcome.png"
          alt="PlayOn"
          className="relative w-full max-w-sm rounded-2xl object-contain shadow-2xl"
        />
        <p className="relative text-[11px] font-mono tracking-widest uppercase text-[#9AA3B2]">
          {subtitle}
        </p>
        <div className="relative w-32 h-1 rounded-full bg-white/10 overflow-hidden mt-0.5">
          <div className="h-full w-3/4 rounded-full playon-gradient-bar" />
        </div>
      </div>
    </div>
  );
}
