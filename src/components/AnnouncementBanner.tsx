import { useEffect, useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import type { AdminAnnouncement } from '../types/media';

interface AnnouncementBannerProps {
  authToken: string | null;
}

export function AnnouncementBanner({ authToken }: AnnouncementBannerProps) {
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const headers = authToken ? { Authorization: `Bearer ${authToken}` } : undefined;
        const response = await fetch('/api/announcements', {
          headers,
          cache: 'no-store',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as { announcements: AdminAnnouncement[] };
        if (active) {
          setAnnouncements(data.announcements);
          setNowMs(Date.now());
        }
      } catch {
        // Ignore transient network errors during background polling
      }
    };

    void load();
    const intervalId = window.setInterval(() => void load(), 10_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [authToken]);

  useEffect(() => {
    if (!announcements.some((item) => item.expiresAt !== null)) return;
    const tickId = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(tickId);
  }, [announcements]);

  const visibleAnnouncements = announcements.filter(
    (announcement) =>
      !dismissedIds.has(announcement.id) &&
      (announcement.expiresAt === null || announcement.expiresAt > nowMs)
  );
  if (visibleAnnouncements.length === 0) return null;

  return (
    <aside
      aria-label="Annonces PlayOn"
      className="fixed left-[max(0.75rem,env(safe-area-inset-left))] top-[max(0.75rem,env(safe-area-inset-top))] z-[70] flex w-[min(26rem,calc(100vw-1.5rem))] flex-col gap-2"
    >
      {visibleAnnouncements.slice(0, 3).map((announcement) => (
        <div
          key={announcement.id}
          className="flex items-start gap-3 rounded-xl border border-[#FB923C]/55 bg-[#101010]/95 px-4 py-3.5 text-white shadow-[0_12px_42px_rgba(0,0,0,0.65)] backdrop-blur-md"
        >
          <div className="mt-0.5 shrink-0 rounded-lg bg-[#FB923C] p-1.5 text-[#090B10]">
            <Megaphone className="h-4 w-4" />
          </div>
          <p className="min-w-0 flex-1 break-words text-sm font-semibold leading-relaxed tracking-[0.01em]">
            {announcement.message}
          </p>
          <button
            type="button"
            onClick={() =>
              setDismissedIds((current) => new Set([...current, announcement.id]))
            }
            aria-label="Masquer cette annonce"
            className="-mr-1 -mt-1 shrink-0 rounded-lg p-1.5 text-white/75 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </aside>
  );
}
