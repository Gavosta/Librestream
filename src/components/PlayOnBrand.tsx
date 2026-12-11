import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowLeft, KeyRound, Lock, Users } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { FamilyProfile } from '../types/media';

export function PlayOnWordmark({
  size = 'md',
  suffix,
}: {
  size?: 'sm' | 'md' | 'lg';
  suffix?: string;
}) {
  const gradId = useId();
  const textSize =
    size === 'lg'
      ? 'text-[2.1rem]'
      : size === 'sm'
        ? 'text-[1.45rem]'
        : 'text-[1.7rem]';
  const iconSize =
    size === 'lg'
      ? 'w-[29px] h-[33px] -translate-y-[2.5px]'
      : size === 'sm'
        ? 'w-[20px] h-[23px] -translate-y-[1.5px]'
        : 'w-[24px] h-[27px] -translate-y-[2px]';
  const wordGap =
    size === 'lg' ? 'gap-2.5' : size === 'sm' ? 'gap-1.5' : 'gap-2';

  return (
    <span className="inline-flex items-center gap-2.5 select-none bg-transparent">
      <span
        aria-label="PlayOn"
        className={`inline-flex items-center ${wordGap} bg-transparent`}
      >
        <span
          className={`font-display font-bold tracking-tight text-white ${textSize} leading-none`}
        >
          Play
        </span>
        <span className="inline-flex items-center gap-0.5">
          <svg
            viewBox="0 0 64 72"
            aria-hidden="true"
            className={`${iconSize} shrink-0 drop-shadow-[0_0_12px_rgba(251,146,60,0.45)]`}
          >
            <defs>
              <linearGradient
                id={gradId}
                x1="15%"
                y1="0%"
                x2="85%"
                y2="100%"
              >
                <stop offset="0%" stopColor="#FDE047" />
                <stop offset="45%" stopColor="#FB923C" />
                <stop offset="100%" stopColor="#FB7185" />
              </linearGradient>
            </defs>
            <path
              d="M 42.5 23.81 A 21 21 0 1 1 21.5 23.81"
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth="7.5"
              strokeLinecap="round"
            />
            <rect
              x="28.25"
              y="7"
              width="7.5"
              height="19.5"
              rx="3.75"
              fill={`url(#${gradId})`}
            />
            <path
              d="M 27.5 34.2 L 42 42.2 L 27.5 50.2 Z"
              fill={`url(#${gradId})`}
              stroke={`url(#${gradId})`}
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className={`font-display font-bold tracking-tight text-white ${textSize} leading-none`}
          >
            n
          </span>
        </span>
      </span>
      {suffix && (
        <span className="px-2 py-0.5 rounded-md bg-[#FB923C]/12 border border-[#FB923C]/30 text-[10px] font-mono tracking-wider text-[#FDBA74]">
          {suffix}
        </span>
      )}
    </span>
  );
}

export interface PlayOnWelcomeSplashProps {
  open?: boolean;
  ready: boolean;
  subtitle?: string;
  profiles?: FamilyProfile[];
  activeProfileId?: string;
  authToken?: string | null;
  showProfilePicker?: boolean;
  canManageProfiles?: boolean;
  onSelectProfile?: (profile: FamilyProfile) => Promise<void> | void;
  onComplete?: () => void;
  onOpenManageProfiles?: () => void;
}

function resolveProfileUsername(profile: FamilyProfile): string {
  const raw = (profile.username || profile.linkedUsername || profile.name || 'principal').trim();
  return raw || 'principal';
}

export function PlayOnWelcomeSplash({
  open = true,
  ready,
  subtitle = 'Serveur créé par MB',
  profiles = [],
  activeProfileId = 'default',
  authToken = null,
  showProfilePicker = true,
  canManageProfiles = false,
  onSelectProfile,
  onComplete,
  onOpenManageProfiles,
}: PlayOnWelcomeSplashProps) {
  const [introDone, setIntroDone] = useState(false);
  const [stageReady, setStageReady] = useState(false);
  const [enteringProfileId, setEnteringProfileId] = useState<string | null>(null);
  const [pinTarget, setPinTarget] = useState<FamilyProfile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinShakeKey, setPinShakeKey] = useState(0);
  const bubbleRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const autoCompleteFiredRef = useRef(false);

  const prefersReducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const effectiveProfiles = useMemo<FamilyProfile[]>(() => {
    if (profiles.length > 0) return profiles;
    return [
      {
        id: activeProfileId || 'default',
        ownerUserId: 'household',
        name: 'Principal',
        username: 'principal',
        avatarColor: '#FB923C',
        isKids: false,
        hasPin: false,
        createdAt: '',
      },
    ];
  }, [profiles, activeProfileId]);

  useEffect(() => {
    if (!open) {
      setIntroDone(false);
      setEnteringProfileId(null);
      setPinTarget(null);
      setPinInput('');
      setPinError('');
      setPinBusy(false);
      autoCompleteFiredRef.current = false;
      return;
    }
    autoCompleteFiredRef.current = false;
    setIntroDone(false);
    const introDurationMs = prefersReducedMotion ? 200 : 1250;
    const introTimer = window.setTimeout(() => {
      setIntroDone(true);
    }, introDurationMs);

    let soundTimer: number | undefined;
    let collisionAudio: HTMLAudioElement | null = null;
    if (!prefersReducedMotion && typeof Audio !== 'undefined') {
      collisionAudio = new Audio('/assets/aistudio/COD_Zombies_Gobblegum_2e08add1.mp3');
      collisionAudio.preload = 'auto';
      collisionAudio.volume = 0.85;
      collisionAudio.load();
      soundTimer = window.setTimeout(() => {
        if (!collisionAudio) return;
        collisionAudio.currentTime = 0;
        void collisionAudio.play().catch(() => {
          // Ignore browser autoplay restrictions when user hasn't interacted yet
        });
      }, 395);
    }

    return () => {
      window.clearTimeout(introTimer);
      if (soundTimer !== undefined) window.clearTimeout(soundTimer);
      if (collisionAudio) {
        collisionAudio.pause();
        collisionAudio.src = '';
      }
    };
  }, [open, prefersReducedMotion]);

  useEffect(() => {
    if (!open || !ready || !introDone) {
      setStageReady(false);
      return;
    }
    setStageReady(true);
  }, [open, ready, introDone]);

  // If the splash is gating an Auth/Setup screen (where profile picker is hidden), auto-fade smoothly once ready.
  useEffect(() => {
    if (!open || !stageReady || showProfilePicker || autoCompleteFiredRef.current) return;
    autoCompleteFiredRef.current = true;
    const timer = window.setTimeout(() => {
      onComplete?.();
    }, 280);
    return () => window.clearTimeout(timer);
  }, [open, stageReady, showProfilePicker, onComplete]);

  // Focus the currently active profile bubble automatically for instant keyboard / TV remote Enter navigation.
  useEffect(() => {
    if (!open || !stageReady || !showProfilePicker || pinTarget) return;
    const activeIdx = Math.max(
      0,
      effectiveProfiles.findIndex((p) => p.id === activeProfileId)
    );
    const timer = window.setTimeout(() => {
      bubbleRefs.current[activeIdx]?.focus({ preventScroll: true });
    }, 140);
    return () => window.clearTimeout(timer);
  }, [open, stageReady, showProfilePicker, pinTarget, effectiveProfiles, activeProfileId]);

  useEffect(() => {
    if (!pinTarget) return;
    const timer = window.setTimeout(() => {
      pinInputRef.current?.focus({ preventScroll: true });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [pinTarget]);

  const enterAppWithProfile = async (profile: FamilyProfile) => {
    if (enteringProfileId) return;
    setEnteringProfileId(profile.id);
    const minFeedbackDelay = new Promise((resolve) => window.setTimeout(resolve, 180));
    try {
      await Promise.all([
        Promise.resolve(onSelectProfile?.(profile)),
        minFeedbackDelay,
      ]);
    } finally {
      onComplete?.();
    }
  };

  const handleProfileClick = (profile: FamilyProfile) => {
    if (enteringProfileId || pinBusy) return;
    if (profile.hasPin) {
      setPinTarget(profile);
      setPinInput('');
      setPinError('');
      return;
    }
    void enterAppWithProfile(profile);
  };

  const handleSubmitPin = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinTarget || pinBusy || !pinInput.trim()) return;
    setPinBusy(true);
    setPinError('');

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(
        `/api/family/profiles/${encodeURIComponent(pinTarget.id)}/verify-pin`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ pin: pinInput.trim() }),
        }
      );
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        setPinError(errJson.error || 'Code NIP incorrect.');
        setPinShakeKey((k) => k + 1);
        setPinBusy(false);
        return;
      }
      const selected = pinTarget;
      setPinBusy(false);
      await enterAppWithProfile(selected);
    } catch {
      setPinError('Impossible de vérifier le code NIP pour le moment.');
      setPinShakeKey((k) => k + 1);
      setPinBusy(false);
    }
  };

  const handleBubbleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (index + 1) % effectiveProfiles.length;
      bubbleRefs.current[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (index - 1 + effectiveProfiles.length) % effectiveProfiles.length;
      bubbleRefs.current[prev]?.focus();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="playon-welcome-splash"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.04 }}
          transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && pinTarget && !pinBusy) {
              setPinTarget(null);
              setPinInput('');
              setPinError('');
            }
          }}
          className="fixed inset-0 z-[100] bg-[#090B10] flex flex-col items-center justify-center pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto select-none"
          aria-label="Écran d’accueil PlayOn"
        >
          <div className="relative w-full max-w-2xl flex flex-col items-center">
            <motion.div
              layout
              transition={{ type: 'spring', stiffness: 240, damping: 28 }}
              className="relative w-full max-w-xl flex flex-col items-center gap-3.5 sm:gap-4"
            >
              {/* Ambient warm radial glow */}
              <motion.div
                aria-hidden="true"
                initial={{ opacity: 0.3, scale: 0.8 }}
                animate={{
                  opacity: stageReady ? 0.9 : [0.35, 1, 0.85],
                  scale: stageReady ? 1.05 : [0.85, 1.24, 1.05],
                }}
                transition={
                  stageReady
                    ? { duration: 0.55, ease: [0.22, 1, 0.36, 1] }
                    : { duration: 1.2, ease: 'easeOut' }
                }
                className="absolute -inset-20 rounded-full bg-[radial-gradient(circle,rgba(251,146,60,0.32)_0%,rgba(251,113,133,0.16)_45%,transparent_72%)] blur-2xl pointer-events-none"
              />

              {/* Animated Play + On luminous collision lockup */}
              <div
                aria-label="PlayOn"
                className="relative flex items-center justify-center gap-4 sm:gap-7 py-4 px-4"
              >
                {/* Center collision burst, anamorphic flare, dual shockwaves & sparks */}
                {!prefersReducedMotion && (
                  <>
                    {/* Core luminous starburst */}
                    <motion.span
                      aria-hidden="true"
                      initial={{ opacity: 0, scale: 0.15 }}
                      animate={{
                        opacity: [0, 0, 1, 0.5, 0],
                        scale: [0.15, 0.3, 1.85, 1.3, 0.95],
                      }}
                      transition={{
                        times: [0, 0.3, 0.4, 0.68, 1],
                        duration: 1.15,
                        ease: 'easeOut',
                      }}
                      className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 sm:w-64 sm:h-64 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.98)_0%,rgba(253,224,71,0.82)_26%,rgba(251,146,60,0.5)_52%,rgba(251,113,133,0.22)_68%,transparent_78%)] blur-md"
                    />
                    {/* Anamorphic horizontal light streak */}
                    <motion.span
                      aria-hidden="true"
                      initial={{ opacity: 0, scaleX: 0.1 }}
                      animate={{
                        opacity: [0, 0, 0.95, 0.35, 0],
                        scaleX: [0.1, 0.2, 1.35, 1.6, 1.8],
                      }}
                      transition={{
                        times: [0, 0.32, 0.41, 0.66, 1],
                        duration: 1.1,
                        ease: 'easeOut',
                      }}
                      className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-72 sm:w-[28rem] h-[3.5px] rounded-full bg-gradient-to-r from-transparent via-[#FDE047] to-transparent shadow-[0_0_24px_rgba(253,224,71,0.95)] blur-[0.5px]"
                    />
                    {/* Primary gold shockwave ring */}
                    <motion.span
                      aria-hidden="true"
                      initial={{ opacity: 0, scale: 0.2 }}
                      animate={{
                        opacity: [0, 0, 0.9, 0],
                        scale: [0.2, 0.25, 2.1, 3.1],
                      }}
                      transition={{
                        times: [0, 0.33, 0.43, 0.95],
                        duration: 1.1,
                        ease: 'easeOut',
                      }}
                      className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-28 h-28 sm:w-32 sm:h-32 rounded-full border-2 border-[#FDE047]/85 shadow-[0_0_28px_rgba(251,146,60,0.85)]"
                    />
                    {/* Secondary coral shockwave ring */}
                    <motion.span
                      aria-hidden="true"
                      initial={{ opacity: 0, scale: 0.2 }}
                      animate={{
                        opacity: [0, 0, 0.75, 0],
                        scale: [0.2, 0.25, 1.8, 3.4],
                      }}
                      transition={{
                        times: [0, 0.37, 0.49, 1],
                        duration: 1.15,
                        ease: 'easeOut',
                      }}
                      className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-28 h-28 sm:w-32 sm:h-32 rounded-full border border-[#FB7185]/80 shadow-[0_0_24px_rgba(251,113,133,0.75)]"
                    />
                    {/* Radial collision sparks */}
                    {[
                      { dx: -64, dy: -54, color: '#FDE047' },
                      { dx: 66, dy: -50, color: '#FB923C' },
                      { dx: -76, dy: 40, color: '#FB7185' },
                      { dx: 74, dy: 44, color: '#FDE047' },
                      { dx: 0, dy: -72, color: '#FFFFFF' },
                      { dx: 4, dy: 68, color: '#FB923C' },
                    ].map((spark, sIdx) => (
                      <motion.span
                        key={sIdx}
                        aria-hidden="true"
                        initial={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                        animate={{
                          opacity: [0, 0, 1, 0],
                          x: [0, 0, spark.dx * 0.75, spark.dx * 1.2],
                          y: [0, 0, spark.dy * 0.75, spark.dy * 1.2],
                          scale: [0.4, 0.5, 1.3, 0.2],
                        }}
                        transition={{
                          times: [0, 0.35, 0.48, 0.95],
                          duration: 1.1,
                          ease: 'easeOut',
                        }}
                        style={{
                          backgroundColor: spark.color,
                          boxShadow: `0 0 12px ${spark.color}`,
                        }}
                        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full"
                      />
                    ))}
                  </>
                )}

                {/* Left word: Play */}
                <motion.span
                  initial={prefersReducedMotion ? false : { x: -112, opacity: 0, scale: 0.9 }}
                  animate={
                    prefersReducedMotion
                      ? { x: 0, opacity: 1, scale: 1 }
                      : {
                          x: [-112, 30, -14, 0],
                          opacity: [0, 1, 1, 1],
                          scale: [0.9, 1.08, 0.98, 1],
                        }
                  }
                  transition={
                    prefersReducedMotion
                      ? { duration: 0.2 }
                      : { times: [0, 0.38, 0.68, 1], duration: 1.08, ease: [0.22, 1, 0.36, 1] }
                  }
                  className="relative font-display font-bold tracking-tight text-white text-[3.75rem] sm:text-[5.25rem] leading-none drop-shadow-[0_6px_28px_rgba(255,255,255,0.28)]"
                >
                  Play
                </motion.span>

                {/* Right word: On (power-play O + n) */}
                <motion.span
                  initial={prefersReducedMotion ? false : { x: 112, opacity: 0, scale: 0.9 }}
                  animate={
                    prefersReducedMotion
                      ? { x: 0, opacity: 1, scale: 1 }
                      : {
                          x: [112, -30, 14, 0],
                          opacity: [0, 1, 1, 1],
                          scale: [0.9, 1.08, 0.98, 1],
                        }
                  }
                  transition={
                    prefersReducedMotion
                      ? { duration: 0.2 }
                      : { times: [0, 0.38, 0.68, 1], duration: 1.08, ease: [0.22, 1, 0.36, 1] }
                  }
                  className="relative inline-flex items-center gap-1"
                >
                  <motion.svg
                    viewBox="0 0 64 72"
                    aria-hidden="true"
                    animate={
                      prefersReducedMotion
                        ? undefined
                        : {
                            filter: [
                              'drop-shadow(0 0 12px rgba(251,146,60,0.45))',
                              'drop-shadow(0 0 36px rgba(253,224,71,0.98))',
                              'drop-shadow(0 0 24px rgba(251,146,60,0.72))',
                            ],
                          }
                    }
                    transition={{ times: [0, 0.42, 1], duration: 1.15 }}
                    className="w-[52px] h-[58px] sm:w-[72px] sm:h-[80px] -translate-y-[5px] shrink-0"
                  >
                    <defs>
                      <linearGradient
                        id="playon-splash-power-grad"
                        x1="15%"
                        y1="0%"
                        x2="85%"
                        y2="100%"
                      >
                        <stop offset="0%" stopColor="#FDE047" />
                        <stop offset="45%" stopColor="#FB923C" />
                        <stop offset="100%" stopColor="#FB7185" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M 42.5 23.81 A 21 21 0 1 1 21.5 23.81"
                      fill="none"
                      stroke="url(#playon-splash-power-grad)"
                      strokeWidth="7.5"
                      strokeLinecap="round"
                    />
                    <rect
                      x="28.25"
                      y="7"
                      width="7.5"
                      height="19.5"
                      rx="3.75"
                      fill="url(#playon-splash-power-grad)"
                    />
                    <path
                      d="M 27.5 34.2 L 42 42.2 L 27.5 50.2 Z"
                      fill="url(#playon-splash-power-grad)"
                      stroke="url(#playon-splash-power-grad)"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                    />
                  </motion.svg>
                  <span className="font-display font-bold tracking-tight text-white text-[3.75rem] sm:text-[5.25rem] leading-none drop-shadow-[0_6px_28px_rgba(255,255,255,0.28)]">
                    n
                  </span>
                </motion.span>
              </div>

              <p className="relative text-[10px] sm:text-[11px] font-mono tracking-widest uppercase text-[#9AA3B2] text-center">
                {subtitle}
              </p>

              {/* Progress Track directly above the profile bubbles */}
              <div className="relative w-36 sm:w-44 h-1 rounded-full bg-white/10 overflow-hidden mt-0.5">
                <motion.div
                  className="h-full rounded-full playon-gradient-bar"
                  initial={{ width: '12%' }}
                  animate={{
                    width: ready && introDone ? '100%' : ['18%', '76%', '64%', '88%'],
                    opacity: stageReady && showProfilePicker ? 0.5 : 1,
                  }}
                  transition={
                    ready && introDone
                      ? { duration: 0.35, ease: [0.22, 1, 0.36, 1] }
                      : { duration: 1.25, repeat: Infinity, ease: 'easeInOut' }
                  }
                />
              </div>
            </motion.div>

            {/* Profile Selection Zone directly beneath the loading bar */}
            <div className="w-full mt-5 sm:mt-8 min-h-[168px] sm:min-h-[216px] flex flex-col items-center justify-start">
              <AnimatePresence mode="wait">
                {!stageReady ? (
                  <motion.div
                    key="splash-loading-label"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.2 }}
                    className="pt-2 text-xs text-[#9AA3B2]/80 tracking-wide"
                  >
                    Préparation de votre espace…
                  </motion.div>
                ) : showProfilePicker ? (
                  pinTarget ? (
                    <motion.form
                      key={`pin-prompt-${pinTarget.id}-${pinShakeKey}`}
                      onSubmit={handleSubmitPin}
                      initial={{ opacity: 0, y: 12, scale: 0.96 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        scale: 1,
                        x: pinShakeKey > 0 ? [0, -7, 7, -5, 5, 0] : 0,
                      }}
                      exit={{ opacity: 0, y: -8, scale: 0.97 }}
                      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                      className="w-full max-w-xs flex flex-col items-center gap-3.5 rounded-2xl bg-[#11151E]/95 border border-white/10 p-5 shadow-2xl"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <div
                          className="w-16 h-16 rounded-full flex items-center justify-center text-xl font-display font-bold text-[#090B10] ring-2 ring-[#FB923C] shadow-lg"
                          style={{ backgroundColor: pinTarget.avatarColor || '#FB923C' }}
                        >
                          {resolveProfileUsername(pinTarget).slice(0, 1).toUpperCase()}
                        </div>
                        <div className="text-center">
                          <p className="text-sm font-semibold text-[#F4F5F7]">
                            {resolveProfileUsername(pinTarget)}
                          </p>
                          <p className="text-[11px] text-[#9AA3B2] flex items-center justify-center gap-1 mt-0.5">
                            <KeyRound className="w-3 h-3 text-[#FB923C]" />
                            <span>Profil verrouillé par code NIP</span>
                          </p>
                        </div>
                      </div>

                      <input
                        ref={pinInputRef}
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        value={pinInput}
                        onChange={(e) => {
                          setPinInput(e.target.value);
                          if (pinError) setPinError('');
                        }}
                        placeholder="Code NIP"
                        aria-label={`Code NIP pour ${resolveProfileUsername(pinTarget)}`}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#090B10] border border-white/15 focus:border-[#FB923C] focus:outline-none text-center text-sm tracking-[0.28em] font-mono text-[#F4F5F7] placeholder:tracking-normal placeholder:font-sans placeholder:text-[#6B7280]"
                      />

                      {pinError && (
                        <p className="text-xs text-[#FB7185] text-center">{pinError}</p>
                      )}

                      <div className="w-full flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={pinBusy}
                          onClick={() => {
                            setPinTarget(null);
                            setPinInput('');
                            setPinError('');
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#171C28] border border-white/10 text-xs font-medium text-[#D1D5DB] hover:text-[#F4F5F7] cursor-pointer min-h-[42px]"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Retour</span>
                        </button>
                        <button
                          type="submit"
                          disabled={pinBusy || !pinInput.trim()}
                          className="flex-1 py-2.5 px-4 rounded-xl playon-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer min-h-[42px]"
                        >
                          {pinBusy ? 'Vérification…' : 'Continuer'}
                        </button>
                      </div>
                    </motion.form>
                  ) : (
                    <motion.div
                      key="profile-bubbles-stage"
                      initial={{ opacity: 0, y: 14, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -10, scale: 0.97 }}
                      transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                      className="w-full flex flex-col items-center gap-5"
                    >
                      <p className="text-xs sm:text-sm font-medium text-[#9AA3B2] tracking-wide">
                        Qui regarde ?
                      </p>

                      <div
                        className="flex flex-wrap items-start justify-center gap-5 sm:gap-7 max-w-2xl px-2"
                        role="list"
                        aria-label="Sélection du profil utilisateur"
                      >
                        {effectiveProfiles.map((profile, idx) => {
                          const usernameLabel = resolveProfileUsername(profile);
                          const initialLetter = usernameLabel.slice(0, 1).toUpperCase();
                          const isEntering = enteringProfileId === profile.id;
                          const isLastActive = profile.id === activeProfileId;
                          const color = profile.avatarColor || '#FB923C';

                          return (
                            <motion.button
                              key={profile.id}
                              ref={(el) => {
                                bubbleRefs.current[idx] = el;
                              }}
                              type="button"
                              role="listitem"
                              disabled={Boolean(enteringProfileId)}
                              onClick={() => handleProfileClick(profile)}
                              onKeyDown={(e) => handleBubbleKeyDown(e, idx)}
                              initial={{ opacity: 0, y: 14, scale: 0.88 }}
                              animate={{
                                opacity: enteringProfileId && !isEntering ? 0.35 : 1,
                                y: 0,
                                scale: isEntering ? 1.08 : 1,
                              }}
                              transition={{
                                delay: enteringProfileId ? 0 : idx * 0.055,
                                duration: 0.3,
                                ease: [0.22, 1, 0.36, 1],
                              }}
                              whileHover={enteringProfileId ? undefined : { y: -4, scale: 1.06 }}
                              whileTap={enteringProfileId ? undefined : { scale: 0.95 }}
                              className="group relative flex flex-col items-center min-w-[78px] sm:min-w-[96px] focus:outline-none cursor-pointer disabled:cursor-default"
                            >
                              <span className="relative flex items-center justify-center">
                                {isEntering && (
                                  <span
                                    aria-hidden="true"
                                    className="absolute -inset-2 rounded-full playon-gradient-bg opacity-65 blur-md animate-pulse"
                                  />
                                )}
                                <span
                                  className={`relative w-16 h-16 sm:w-20 sm:h-20 rounded-full flex items-center justify-center transition-all duration-200 shadow-[inset_0_2px_8px_rgba(255,255,255,0.32),0_12px_26px_-10px_rgba(0,0,0,0.85)] ${
                                    isEntering
                                      ? 'ring-[3px] ring-[#FDE047]'
                                      : isLastActive
                                        ? 'ring-2 ring-white/75 group-hover:ring-[#FB923C] group-focus-visible:ring-[#FB923C]'
                                        : 'ring-2 ring-white/15 group-hover:ring-[#FB923C] group-focus-visible:ring-[#FB923C]'
                                  }`}
                                  style={{ backgroundColor: color }}
                                >
                                  <span className="font-display text-xl sm:text-2xl font-bold text-[#090B10]">
                                    {initialLetter}
                                  </span>
                                </span>
                                {profile.hasPin && (
                                  <span
                                    title="Profil protégé par NIP"
                                    className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[#11151E] border border-white/25 flex items-center justify-center shadow-md"
                                  >
                                    <Lock className="w-3 h-3 text-[#FDBA74]" />
                                  </span>
                                )}
                              </span>

                              <span className="mt-2.5 text-xs sm:text-sm font-semibold text-[#F4F5F7] group-hover:text-[#FDBA74] group-focus-visible:text-[#FDBA74] transition-colors max-w-[96px] sm:max-w-[116px] truncate">
                                {usernameLabel}
                              </span>

                              {profile.isKids && (
                                <span className="text-[10px] text-[#9AA3B2] mt-0.5">
                                  Enfant
                                </span>
                              )}
                            </motion.button>
                          );
                        })}
                      </div>

                      {canManageProfiles && onOpenManageProfiles && (
                        <button
                          type="button"
                          onClick={() => {
                            onComplete?.();
                            onOpenManageProfiles();
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-[#9AA3B2] hover:text-[#FDBA74] hover:bg-white/[0.04] transition-colors cursor-pointer min-h-[38px]"
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span>Gérer les profils</span>
                        </button>
                      )}
                    </motion.div>
                  )
                ) : null}
              </AnimatePresence>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

